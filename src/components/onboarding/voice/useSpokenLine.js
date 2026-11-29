// The voice call's timing and mode logic, in one place.
//
// The ElevenLabs SDK (@elevenlabs/react 0.14.2 over @elevenlabs/client 0.15.1)
// tells us, per audio chunk, which characters it holds and when each is said
// (`onAudioAlignment`, optional), that the chunk was kept (`onAudio`, after an
// interruption a stale chunk gets the alignment but never the audio), whether
// audio is queued or playing (`onModeChange`: "speaking" / "listening"), the
// advisor's whole turn as text (`onMessage`, role agent), the student's turn
// once it is final (`onMessage`, role user) and interruptions.
//
// `useSpokenLine` turns those into the line the advisor is saying right now
// and the word being said, on one of two clocks:
//   - with alignment, the playback clock: each chunk plays when it arrives (or
//     right after the one before it) plus a small output delay, and every
//     character has its own time inside the chunk;
//   - without it, an estimate from the text, timed on the turn's speaking time
//     (seconds the SDK said "speaking"), so it pauses whenever playback drains.
//
// Everything lives in one mutable model in a ref: nothing here causes a React
// render. Every handler keeps one identity for the life of the component and
// reads only refs, because `useConversation` captures the callbacks once, when
// the session starts. See .claude/ONBOARDING_REDESIGN_SPEC.md, section 6.

import { useEffect, useRef, useState } from "react";

// ── Constants (tunable after a real call) ───────────────────────────────────
/** Seconds between a chunk reaching the SDK and its sound: the playback worklet plus the hidden <audio>. */
export const AUDIO_LEAD = 0.12;
/** A drain ("listening") held this long, with nothing queued, ends the advisor's turn. */
export const TURN_GAP = 0.6;
/** With no alignment on a turn's first chunk, start estimating this long after the turn opened. */
export const FALLBACK_WAIT = 0.4;
/** "Agent" mode rides this long after "speaking" ends; while the turn is still open (a drain under TURN_GAP) it rides the whole gap. */
export const AGENT_HOLD = 0.3;
/** "Thinking" lasts at most this long after the student's final transcript. */
export const THINK_MAX = 8;
/** Input level above which the student counts as talking (mirrors OnboardingPage's SPEAKING_VOLUME_THRESHOLD). */
export const SPEAKING_LEVEL = 0.02;
/** The student counts as talking for this long after the level last crossed SPEAKING_LEVEL. */
export const TALK_HOLD = 0.5;
/** A line longer than this is cut, at a comma when there is one late enough. */
export const LINE_MAX_WORDS = 14;
/** What the line says during the student's turn. */
export const LISTENING_LINE = "I'm listening, go ahead.";

const RATE = 1;                         // the estimate's speaking pace (1 = the mock's ~165 words a minute)
const SENTENCE_END = /[.?!]["')\]]*$/;
const CLAUSE_END = /[,;:]$/;
const WHITESPACE = /\s/;
const DEV = (() => { try { return !!import.meta.env?.DEV; } catch { return false; } })();

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const defaultNow = () => performance.now() / 1000;

/** A raw SDK volume (mean of the analyser's bins / 255) as 0..1 for the screen. */
export function levelOf(raw, kind) {
  const v = Number.isFinite(raw) ? raw : 0;
  return kind === "out" ? Math.pow(clamp01(v / 0.22), 0.85) : clamp01(v / 0.35);
}

/** The estimate: each word lasts by its letters, with a breath after punctuation
 *  (the mock's OB.timeline). Times start at 0 on the speaking axis. */
export function estimateWords(text) {
  const out = [];
  if (typeof text !== "string") return out;
  let t = 0;
  for (const w of text.split(/\s+/)) {
    if (!w) continue;
    const letters = (w.match(/[A-Za-z0-9]/g) || []).length;
    const dur = (0.16 + letters * 0.045) * RATE;
    out.push({ text: w, start: t, end: t + dur });
    t += dur;
    t += /[.?!]$/.test(w) ? 0.38 : /[,;:]$/.test(w) ? 0.18 : 0.03;
  }
  return out;
}

/** Cut a turn's words into lines: after a sentence end; a line that reaches
 *  LINE_MAX_WORDS without one ends at its last clause end if that is at least
 *  the fifth word, else at the 14th word. Returns [{ words, closed }]: every
 *  line but the last is closed; the last is closed when the turn is, or when it
 *  ends a sentence with a settled word (`lastIsSettled`). */
export function splitLines(words, closed, lastIsSettled = true) {
  const lines = [];
  let cur = [];
  for (let i = 0; i < words.length; i++) {
    cur.push(words[i]);
    if (SENTENCE_END.test(words[i].text)) { lines.push(cur); cur = []; continue; }
    if (cur.length >= LINE_MAX_WORDS) {
      let cut = -1;
      for (let k = cur.length - 1; k >= 4; k--) if (CLAUSE_END.test(cur[k].text)) { cut = k; break; }
      if (cut < 0) cut = LINE_MAX_WORDS - 1;
      lines.push(cur.slice(0, cut + 1));
      cur = cur.slice(cut + 1);
    }
  }
  if (cur.length) lines.push(cur);
  return lines.map((ws, i) => {
    const last = i === lines.length - 1;
    const endsSentence = SENTENCE_END.test(ws[ws.length - 1].text);
    return { words: ws, closed: !last || closed || (endsSentence && lastIsSettled) };
  });
}

// ── The model (plain JS, no React: testable without a call) ────────────────
function emptyModel() {
  return {
    turnSeq: 0,
    turn: null,               // the current or most recent advisor turn
    pending: null,            // an alignment waiting for its chunk's onAudio
    pendingText: null,        // an agent message the next turn takes
    alignmentAbsent: false,   // a turn closed with audio and no alignment: estimate at once
    rawMode: "listening",
    lastSpeakingEndAt: -Infinity,
    firstAudioAt: null,
    userFinalAt: null,
  };
}

function newTurn(m, t) {
  const turn = {
    id: ++m.turnSeq,
    opened: t,
    audioChunks: 0,
    aligned: false,
    estimated: false,
    text: null,
    words: [],
    carry: null,
    queueEnd: 0,
    speakIntervals: m.rawMode === "speaking" ? [[t, null]] : [],
    closed: false,
    closedAt: 0,
    lastEnd: 0,
    lines: [],                // frozen line objects, by index
    linesKey: "",
  };
  if (m.pendingText != null) { turn.text = m.pendingText; m.pendingText = null; }
  m.turn = turn;
  return turn;
}

function speakingTime(turn, now) {
  let s = 0;
  for (const [from, to] of turn.speakIntervals) {
    const a = Math.max(from, turn.opened);
    const b = Math.min(to == null ? now : to, now);
    if (b > a) s += b - a;
  }
  return s;
}

function lastWordEnd(turn) {
  if (turn.carry) return turn.carry.end;
  const w = turn.words[turn.words.length - 1];
  return w ? w.end : 0;
}

/**
 * The spoken line's model, with no React. `useSpokenLine` wraps one of these
 * in a ref; harnesses and tests may use it directly.
 */
export function createSpokenLine({ now: nowFn } = {}) {
  let clock = typeof nowFn === "function" ? nowFn : defaultNow;
  let m = emptyModel();
  let loggedAlign = false, loggedEstimate = false;

  const now = () => clock();

  function closeTurn(turn, t) {
    if (!turn || turn.closed) return;
    if (turn.carry) { turn.words.push(turn.carry); turn.carry = null; }
    turn.closed = true;
    turn.closedAt = t;
    const open = turn.speakIntervals[turn.speakIntervals.length - 1];
    if (open && open[1] == null) open[1] = t;
    turn.lastEnd = lastWordEnd(turn);
    if (turn.audioChunks > 0 && !turn.aligned) m.alignmentAbsent = true;
  }

  // "Listening" held for TURN_GAP with nothing queued after now ends the turn.
  function maybeClose(t) {
    const turn = m.turn;
    if (!turn || turn.closed || m.rawMode !== "listening") return;
    if (m.lastSpeakingEndAt < turn.opened) return;
    const at = m.lastSpeakingEndAt + TURN_GAP;
    if (t >= at && turn.queueEnd <= t) closeTurn(turn, Math.max(at, turn.queueEnd));
  }

  function estimate(turn) {
    turn.estimated = true;
    turn.words = estimateWords(turn.text).map((w) => ({ text: w.text, start: w.start + AUDIO_LEAD, end: w.end + AUDIO_LEAD }));
    turn.carry = null;
    if (DEV && !loggedEstimate) { loggedEstimate = true; console.info("[spoken] no alignment, estimating"); }
  }

  function maybeEstimate(turn, t) {
    if (turn.aligned || turn.estimated || turn.text == null) return;
    if (m.alignmentAbsent || t - turn.opened >= FALLBACK_WAIT) estimate(turn);
  }

  function axisNow(turn, t) {
    return turn.aligned ? t : speakingTime(turn, t);
  }

  function commitAlignment(turn, a, t) {
    const chars = a.chars, starts = a.char_start_times_ms, durs = a.char_durations_ms;
    let dur = 0;
    for (let i = 0; i < chars.length; i++) {
      const e = ((+starts[i] || 0) + (+durs[i] || 0)) / 1000;
      if (e > dur) dur = e;
    }
    const start = Math.max(t + AUDIO_LEAD, turn.queueEnd);
    turn.queueEnd = start + dur;
    for (let i = 0; i < chars.length; i++) {
      const ch = String(chars[i] ?? "");
      const abs = start + (+starts[i] || 0) / 1000;
      if (!ch || WHITESPACE.test(ch)) {
        if (turn.carry) { turn.words.push(turn.carry); turn.carry = null; }
        continue;
      }
      if (!turn.carry) turn.carry = { text: "", start: abs, end: abs };
      turn.carry.text += ch;
      turn.carry.end = abs + (+durs[i] || 0) / 1000;
    }
    turn.aligned = true;
  }

  function validAlignment(a) {
    return a && Array.isArray(a.chars) && Array.isArray(a.char_start_times_ms) && Array.isArray(a.char_durations_ms)
      && a.chars.length === a.char_start_times_ms.length && a.chars.length === a.char_durations_ms.length;
  }

  // Each handler swallows its own errors: a throw inside an SDK callback would break the SDK's message loop.
  const guard = (name, fn) => (arg) => {
    try { fn(arg); } catch (e) { if (DEV) console.warn(`[spoken] ${name} failed`, e); }
  };

  const handlers = Object.freeze({
    onModeChange: guard("onModeChange", (e) => {
      const mode = e && e.mode;
      const t = now();
      if (mode === "speaking") {
        if (m.rawMode === "speaking") return;
        maybeClose(t);
        m.rawMode = "speaking";
        m.userFinalAt = null;
        const turn = m.turn;
        if (!turn || turn.closed) newTurn(m, t);
        else turn.speakIntervals.push([t, null]);
      } else if (mode === "listening") {
        if (m.rawMode !== "speaking") return;
        m.rawMode = "listening";
        m.lastSpeakingEndAt = t;
        const turn = m.turn;
        if (turn && !turn.closed) {
          const open = turn.speakIntervals[turn.speakIntervals.length - 1];
          if (open && open[1] == null) open[1] = t;
        }
      }
    }),

    onAudioAlignment: guard("onAudioAlignment", (a) => {
      // Replaces an earlier pending one: that chunk was stale and dropped.
      m.pending = validAlignment(a) ? a : null;
    }),

    onAudio: guard("onAudio", () => {
      const t = now();
      maybeClose(t);
      if (m.firstAudioAt == null) m.firstAudioAt = t;
      let turn = m.turn;
      if (!turn || turn.closed) turn = newTurn(m, t);
      turn.audioChunks++;
      const a = m.pending;
      m.pending = null;
      if (a) {
        m.alignmentAbsent = false;
        if (DEV && !loggedAlign) { loggedAlign = true; console.info("[spoken] alignment arrived"); }
        if (!turn.estimated) commitAlignment(turn, a, t);   // an estimated turn never goes back
      }
    }),

    onMessage: guard("onMessage", (msg) => {
      if (!msg) return;
      const role = msg.role ?? (msg.source === "ai" ? "agent" : "user");
      const text = msg.message ?? msg.text;
      if (role === "agent") {
        if (typeof text !== "string" || !text.trim()) return;
        const turn = m.turn;
        if (turn && !turn.closed && turn.text == null) turn.text = text;
        else m.pendingText = text;
      } else {
        const t = now();
        m.userFinalAt = t;
        if (m.turn && !m.turn.closed) closeTurn(m.turn, t);
      }
    }),

    onInterruption: guard("onInterruption", () => {
      const t = now();
      m.pending = null;
      const turn = m.turn;
      if (!turn || turn.closed) return;
      if (!turn.aligned && !turn.estimated && turn.text != null) estimate(turn);
      const at = axisNow(turn, t);
      turn.words = turn.words.filter((w) => w.start <= at);
      if (turn.carry && turn.carry.start > at) turn.carry = null;
      closeTurn(turn, t);
    }),
  });

  // Frozen line objects, kept identical while their words do not change.
  function linesOf(turn) {
    const carry = turn.carry;
    const key = turn.words.length + "|" + (carry ? carry.text + "@" + carry.end : "") + "|" + turn.closed;
    if (key === turn.linesKey) return turn.lines;
    turn.linesKey = key;
    const all = carry ? turn.words.concat([carry]) : turn.words;
    const groups = splitLines(all, turn.closed, !carry);
    const axis = turn.aligned ? "audio" : "speaking";
    const next = groups.map((g, i) => {
      const prev = turn.lines[i];
      const lastW = g.words[g.words.length - 1];
      if (prev && prev.closed === g.closed && prev.words.length === g.words.length) {
        const pl = prev.words[prev.words.length - 1];
        if (pl.text === lastW.text && pl.end === lastW.end && prev.words[0].start === g.words[0].start) return prev;
      }
      return Object.freeze({
        id: `${turn.id}:${i}`,
        rev: prev ? prev.rev + 1 : 0,
        words: Object.freeze(g.words.map((w) => Object.freeze({ text: w.text, start: w.start, end: w.end }))),
        closed: g.closed,
        axis,
      });
    });
    turn.lines = next;
    return next;
  }

  const EMPTY = Object.freeze({ line: null, wordIndex: -1, wordProgress: 0, lineEnded: false, t: 0 });

  function sample(nowSec) {
    try {
      const t = nowSec == null ? now() : nowSec;
      maybeClose(t);
      const turn = m.turn;
      if (!turn) return EMPTY;
      maybeEstimate(turn, t);
      if (!turn.aligned && !turn.estimated) return EMPTY;
      const a = axisNow(turn, t);
      const lt = turn.closed ? Math.max(a, turn.lastEnd + (t - turn.closedAt)) : a;
      const lines = linesOf(turn);
      let line = null;
      for (let i = 0; i < lines.length; i++) { if (lines[i].words[0].start <= lt) line = lines[i]; else break; }
      if (!line) return { line: null, wordIndex: -1, wordProgress: 0, lineEnded: false, t: lt };
      const words = line.words;
      let wi = -1;
      for (let i = 0; i < words.length; i++) { if (words[i].start <= lt) wi = i; else break; }
      const w = words[Math.max(0, wi)];
      const wordProgress = wi < 0 ? 0 : clamp01((lt - w.start) / Math.max(0.01, w.end - w.start));
      const lineEnded = line.closed && lt > words[words.length - 1].end;
      return { line, wordIndex: wi, wordProgress, lineEnded, t: lt };
    } catch (e) {
      if (DEV) console.warn("[spoken] sample failed", e);
      return EMPTY;
    }
  }

  function signals() {
    const t = now();
    maybeClose(t);
    const speaking = m.rawMode === "speaking";
    // The advisor's turn and the mode agree: a drain shorter than TURN_GAP (or
    // audio still queued) leaves the turn open, and so the mode stays "agent".
    // Only a turn that has drained at least once counts, so a turn opened by
    // audio that never reported "speaking" cannot hold the mode forever.
    const turn = m.turn;
    const turnOpen = !!(turn && !turn.closed && m.lastSpeakingEndAt >= turn.opened);
    return {
      now: t,
      speaking,
      agentSpeaking: speaking || turnOpen || t - m.lastSpeakingEndAt < AGENT_HOLD,
      firstAudioAt: m.firstAudioAt,
      userFinalAt: m.userFinalAt,
    };
  }

  function reset() { m = emptyModel(); }

  /** Sizes of everything the model holds, for leak checks. */
  function debug() {
    const turn = m.turn;
    return {
      turnId: turn ? turn.id : 0,
      words: turn ? turn.words.length + (turn.carry ? 1 : 0) : 0,
      lines: turn ? turn.lines.length : 0,
      intervals: turn ? turn.speakIntervals.length : 0,
      aligned: !!(turn && turn.aligned),
      estimated: !!(turn && turn.estimated),
      closed: !!(turn && turn.closed),
      alignmentAbsent: m.alignmentAbsent,
      pendingText: m.pendingText != null,
      rawMode: m.rawMode,
    };
  }

  return { handlers, sample, signals, reset, debug, setNow: (fn) => { clock = typeof fn === "function" ? fn : defaultNow; } };
}

/**
 * The hook: one spoken-line model for the life of the component. Every member
 * it returns is stable. `now` (seconds) is injectable for the harness.
 */
export function useSpokenLine({ now } = {}) {
  const nowRef = useRef(now);
  nowRef.current = now;
  const ref = useRef(null);
  if (!ref.current) {
    const core = createSpokenLine({ now: () => (nowRef.current ? nowRef.current() : defaultNow()) });
    ref.current = Object.freeze({
      handlers: core.handlers,
      sample: core.sample,
      signals: core.signals,
      reset: core.reset,
      debug: core.debug,
    });
  }
  return ref.current;
}

/** The call's mode from the real signals. Pure. */
export function deriveMode({ phase, loading, signals, inputVolume, lastTalkAt, now }) {
  if (phase !== "live") return loading ? "connecting" : "idle";
  const s = signals || {};
  const t = now ?? s.now ?? 0;
  const talking = inputVolume > SPEAKING_LEVEL || t - (lastTalkAt ?? -Infinity) < TALK_HOLD;
  if (s.agentSpeaking) return "agent";
  if (s.firstAudioAt == null && !talking) return "connecting";
  if (s.userFinalAt != null && t - s.userFinalAt < THINK_MAX && !talking) return "thinking";
  return "user";
}

/** The mode as React state: on mount, on every phase or loading change, and every 80ms while live. */
export function useCallMode({ phase, loading, spoken, getInputVolume }) {
  const getRef = useRef(getInputVolume);
  getRef.current = getInputVolume;
  const lastTalkRef = useRef(-Infinity);
  const evaluate = () => {
    const signals = spoken.signals();
    let vol = 0;
    try { vol = Number(getRef.current ? getRef.current() : 0) || 0; } catch { vol = 0; }
    if (vol > SPEAKING_LEVEL) lastTalkRef.current = signals.now;
    return deriveMode({ phase, loading, signals, inputVolume: vol, lastTalkAt: lastTalkRef.current, now: signals.now });
  };
  const [mode, setMode] = useState(evaluate);

  useEffect(() => {
    if (phase !== "live") lastTalkRef.current = -Infinity;
    const tick = () => {
      const next = evaluate();
      setMode((cur) => (cur === next ? cur : next));
    };
    tick();
    if (phase !== "live") return undefined;
    const id = setInterval(tick, 80);
    return () => clearInterval(id);
    // evaluate reads refs and the current phase/loading; spoken is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, loading, spoken]);

  return mode;
}
