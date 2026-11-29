import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { FOCUS_CLASS, SANS, TEXT, TEXT_MUTED, ringVar, useIntakeInk } from "./intakeTheme.js";
import { hexToRgbString } from "../../lib/theme.js";
import { Glyph } from "../ui/Icons.jsx";
import { useIsMobile } from "../../hooks/useIsMobile.js";

// ─── The wait while the record is written: "Your words, gathered" ────────────
// The student's own answers from the conversation arrive one at a time, large
// in the accent under the question that drew them out, then settle into a
// list beneath, newest first. The left holds the title and a stage line.
//
// What the screen really knows: the transcript being sent to extraction (lines
// starting "Interviewer:" and "Student:") and which channel it came from. Only
// "Student:" turns are ever shown as the student's words; the interviewer's
// words appear only as the small question above an answer. Nothing sorts or
// labels an answer, because nothing here knows which activity it is about.
//
// There is no progress signal: extraction is one request (about 20 seconds,
// sometimes much longer). The stages and the bar are paced by time, the last
// stage never fills, and past LONG_WAIT_S a note says it is taking longer.

const GROUND = "#f2f0ea";
const PAPER = "#fbfaf7";
const GROUND_ART = [
  "radial-gradient(ellipse 46% 60% at 74% 38%, rgba(214, 210, 243, 0.34) 0%, rgba(214, 210, 243, 0) 70%)",
  "radial-gradient(ellipse 40% 46% at 92% 96%, rgba(247, 211, 218, 0.30) 0%, rgba(247, 211, 218, 0) 70%)",
  GROUND,
].join(", ");
const HAIR_WARM = "rgba(20, 20, 19, 0.08)";
const WINDOW_RADIUS = 28;
const PHONE_WINDOW_RADIUS = 24;
const PILL = 999;
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

const TITLE = "Writing up your record";
const SUB = "Turning what you told us into the record your advisor works from. This takes about 20 seconds.";
const STAGES = ["Reading the conversation", "Writing up each activity", "Finding what connects them", "Noting what's missing"];
const STAGE_AT = [0, 0.25, 0.5, 0.75];          // on the paced scale below, which never reaches 1
const LONG_WAIT_S = 35;                          // past this, say it is taking longer than usual
const LONG_NOTE = "Taking longer than usual. It's still going, so keep this page open.";

// The words' timing, in seconds. Each answer fades in (IN), is held large for a
// reading time, then settles into the list (SETTLE) as the next one arrives.
// The last answer stays large for as long as the wait lasts.
const FIRST_AT = 0.4;
const IN = 0.75;
const SETTLE = 0.95;
const HOLD_MIN = 1.8;
const HOLD_MAX = 5;
const ARRIVE_BUDGET = 15.5;                      // try to have the last answer in by about here
const LARGE_LINES = { desk: 5, phone: 6 };       // long answers are clamped, never overflow
const SMALL_LINES = 6;
const ASK_LINES = { desk: 2, phone: 3 };         // a longer question keeps its end, where the question is

// Pseudo-elements, keyframes and the reduced-motion and still rules. Layout and
// sizes stay inline; the accent comes in through --ob-pr-accent on the root.
const PR_CSS = `
.ob-pr-q { position: absolute; left: 0; top: 0; margin: 0; will-change: transform, opacity; opacity: 0; visibility: hidden; --sg: 0; --hl: 0; }
.ob-pr-q::before { content: ""; position: absolute; left: 0; right: 0; top: calc(var(--half, 18px) * -1); height: 1px; background: rgba(20, 20, 19, 0.1); opacity: var(--hl); }
.ob-pr-ask { margin: 0; font-size: 0.95rem; font-weight: 500; line-height: 1.5; color: ${TEXT_MUTED}; text-wrap: balance;
  display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.ob-pr-say { position: relative; margin: 0; font-weight: 500; line-height: 1.5; color: ${TEXT}; text-wrap: pretty; }
.ob-pr-say::before { content: ""; position: absolute; left: 0; top: 0.2em; bottom: 0.2em; width: 2px; border-radius: 2px; background: var(--ob-pr-accent); opacity: var(--sg); }
.ob-pr-say > b { position: absolute; right: calc(100% - var(--ob-pr-qx, 12px)); top: -0.02em; font-weight: 800; color: var(--ob-pr-accent);
  font-size: 1.5em; line-height: 1; font-family: 'Raleway', sans-serif; opacity: calc(1 - var(--sg)); }
.ob-pr-say > span { display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.ob-pr-measure { visibility: hidden !important; opacity: 0 !important; pointer-events: none; }
.ob-pr-spin { animation: ob-pr-turn 1.1s linear infinite; transform-origin: 50% 50%; }
.ob-pr-name { animation: ob-pr-in .35s ${EASE} both; }
@keyframes ob-pr-turn { to { transform: rotate(360deg); } }
@keyframes ob-pr-in { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .ob-pr-spin, .ob-pr-name { animation: none; }
}
html.ob-still .ob-pr-root *, html.ob-still .ob-pr-root *::before { animation: none !important; transition: none !important; }
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-ob-pr]")) {
  const el = document.createElement("style");
  el.dataset.obPr = "";
  el.textContent = PR_CSS;
  document.head.appendChild(el);
}

/** A media query as state: matchMedia plus a change listener. */
function useMedia(query) {
  const [on, setOn] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const handler = (e) => setOn(e.matches);
    setOn(mql.matches);
    mql.addEventListener("change", handler);
    return () => mql.removeEventListener("change", handler);
  }, [query]);
  return on;
}

// ─── Reading the transcript ──────────────────────────────────────────────────

const SPEAKER = /^\s*(Interviewer|Student)\s*:\s?(.*)$/;

/** The transcript as turns, in order. A line with no speaker prefix continues
 *  the turn above it (a typed answer can hold line breaks); lines before the
 *  first prefix belong to nobody and are dropped. */
export function parseTranscript(text) {
  const turns = [];
  for (const line of String(text || "").replace(/\r\n?/g, "\n").split("\n")) {
    const m = line.match(SPEAKER);
    if (m) turns.push({ who: m[1] === "Student" ? "student" : "interviewer", text: m[2] });
    else if (turns.length) turns[turns.length - 1].text += "\n" + line;
  }
  return turns
    .map((t) => ({ who: t.who, text: t.text.replace(/\s+/g, " ").trim() }))
    .filter((t) => t.text);
}

// A full stop after these is not the end of a sentence ("Dr. Smith", "J. Lee").
const ABBREV = /(?:^|[\s(])(?:dr|mr|mrs|ms|mx|prof|st|jr|sr|vs|e\.g|i\.e|u\.s)\.$/i;
const INITIAL = /(?:^|[\s(])[A-Z]\.$/;

/** Sentences, in order. A split needs a terminator and then a space, so "3.5"
 *  stays whole, an abbreviation joins the sentence it belongs to, and the text
 *  after the last terminator (a question typed without one) is its own part. */
export function sentencesOf(text) {
  const out = [];
  for (const raw of String(text || "").split(/(?<=[.?!\u2026]["'\u2019\u201d)\]]*)\s+/)) {
    const part = raw.trim();
    if (!part) continue;
    const prev = out[out.length - 1];
    if (prev && (ABBREV.test(prev) || INITIAL.test(prev))) out[out.length - 1] = `${prev} ${part}`;
    else out.push(part);
  }
  return out;
}

/** The question an answer was given to: the interviewer's last sentence with a
 *  question mark (or the last sentence, for "tell me about ..."), with the one
 *  before it when it is too short to stand alone. Fitting it to its lines,
 *  keeping the end, happens at layout (fitAsk). */
export function askOf(text) {
  const parts = sentencesOf(text);
  if (!parts.length) return "";
  let at = parts.length - 1;
  for (let k = parts.length - 1; k >= 0; k--) if (parts[k].includes("?")) { at = k; break; }
  let ask = parts[at];
  if (ask.length < 40 && at > 0) ask = `${parts[at - 1]} ${ask}`;
  // A runaway turn: keep the last 400 characters from a word start; fitAsk trims the rest.
  if (ask.length > 400) {
    const tail = ask.slice(-400);
    const sp = tail.indexOf(" ");
    ask = sp > 0 && sp < 40 ? tail.slice(sp + 1) : tail;
  }
  return ask;
}

/** Cut a clamped question from the front, a word at a time, until it fits its
 *  lines, so the end (the question itself) is what shows. Edits the text node
 *  React rendered, so React keeps its reference. Returns the text it settled on. */
function fitAsk(el, full) {
  const node = el && el.firstChild;
  if (!node || node.nodeType !== 3) return full;
  node.nodeValue = full;
  const fits = () => el.scrollHeight <= el.clientHeight + 1;
  if (fits()) return full;
  const words = full.split(" ");
  let lo = 1, hi = words.length - 1;             // the smallest cut that fits
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    node.nodeValue = "\u2026" + words.slice(mid).join(" ");
    if (fits()) hi = mid; else lo = mid + 1;
  }
  node.nodeValue = "\u2026" + words.slice(lo).join(" ");
  return node.nodeValue;
}

const hasWords = (s) => /[\p{L}\p{N}]/u.test(s);

/** The student's answers in conversation order, each with the question just
 *  before it. Student turns in a row (a voice answer split in two) are one
 *  answer; a student turn with no letters or digits is no answer. */
export function gatherAnswers(transcript) {
  const turns = parseTranscript(transcript);
  const pairs = [];
  turns.forEach((t, i) => {
    if (t.who !== "student" || !hasWords(t.text)) return;
    // The turn before, looking past any without words (a "..." from either side).
    let j = i - 1;
    while (j >= 0 && !hasWords(turns[j].text)) j--;
    const prev = turns[j];
    if (prev && prev.who === "student" && pairs.length) {
      pairs[pairs.length - 1].say += " " + t.text;
      return;
    }
    pairs.push({ ask: prev && prev.who === "interviewer" ? askOf(prev.text) : "", say: t.text });
  });
  return pairs;
}

/** When each answer arrives, is fully in, starts to settle and has settled,
 *  in seconds. Holds follow reading time, squeezed (never below HOLD_MIN) so
 *  the last answer usually lands inside the usual wait. The last never settles. */
function schedule(pairs) {
  const words = pairs.map((p) => p.say.split(" ").length);
  const holds = words.map((w) => Math.min(HOLD_MAX, Math.max(HOLD_MIN, 1.4 + w * 0.11)));
  const fixed = Math.max(0, pairs.length - 1) * (IN + SETTLE);
  const held = holds.slice(0, -1).reduce((a, b) => a + b, 0);
  const squeeze = held > 0 ? Math.min(1, Math.max(0, ARRIVE_BUDGET - FIRST_AT - fixed) / held) : 1;
  let a = FIRST_AT;
  return pairs.map((_, i) => {
    const last = i === pairs.length - 1;
    const inEnd = a + IN;
    const s = last ? Infinity : inEnd + Math.max(HOLD_MIN, holds[i] * squeeze);
    const d = s + SETTLE;
    const row = { a, inEnd, s, d };
    a = d;
    return row;
  });
}

// ─── Pacing ─────────────────────────────────────────────────────────────────

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const ease = (x) => { x = clamp01(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const easeOut = (x) => 1 - Math.pow(1 - clamp01(x), 3);
const lerp = (a, b, u) => a + (b - a) * u;

/** Seconds to the paced scale: steady to 0.8 over the usual 18 seconds, then
 *  easing toward 0.98 without ever getting there. */
const pacedAt = (e) => (e < 18 ? (e / 18) * 0.8 : 0.8 + 0.18 * (1 - Math.exp(-(e - 18) / 6)));
const stageAt = (t) => STAGE_AT.reduce((at, from, i) => (t >= from ? i : at), 0);

/** How full each segment is: a finished stage is full, the current one fills
 *  as it runs, and the last eases toward about 70% and never fills. */
function segAmounts(t, si) {
  return STAGE_AT.map((start, k) => {
    if (k < si) return 1;
    if (k > si) return 0;
    const last = k === STAGE_AT.length - 1;
    const end = last ? 1 : STAGE_AT[k + 1];
    const u = clamp01((t - start) / (end - start));
    return last ? (0.7 * (1 - Math.exp(-3 * u))) / (1 - Math.exp(-3)) : 0.12 + 0.88 * u;
  });
}

const rgbOf = (hex) => hexToRgbString(hex).split(",").map(Number);
/** The bottom fade of the answers window, px. */
const fadeOf = (oneCol, compact) => (!oneCol ? 96 : compact ? 40 : 64);

// ─── The screen ─────────────────────────────────────────────────────────────

/**
 * @param transcript  the text sent to extraction ("Interviewer: ..." / "Student: ..." lines)
 * @param channel     "voice" | "text"
 * @param freezeAt    harness only: draw one still frame this many seconds into the wait
 * @param startAt     harness only: start the live wait this many seconds in
 */
export default function ProcessingScreen({ transcript = "", channel = "voice", freezeAt = null, startAt = 0 }) {
  const ink = useIntakeInk();
  const A = hexToRgbString(ink.accent);
  const reduce = !!useReducedMotion();
  const oneCol = useIsMobile(981);                      // 980px or narrower: one column
  const tall = useMedia("(min-height: 600px)");
  const fill = oneCol && tall;                          // the window takes the rest of the screen
  const roomy = useMedia("(min-height: 720px)");
  const compact = oneCol && !roomy;                     // a short phone: tighter window, no sub once the wait runs long
  const voice = channel !== "text";

  const pairs = useMemo(() => gatherAnswers(transcript), [transcript]);
  const sched = useMemo(() => schedule(pairs), [pairs]);

  const [stage, setStage] = useState(() => stageAt(pacedAt(freezeAt ?? startAt)));
  const [long, setLong] = useState(() => (freezeAt ?? startAt) >= LONG_WAIT_S);

  const bodyRef = useRef(null);
  const segRefs = useRef([]);
  const itemRefs = useRef([]);
  const measureRefs = useRef([]);
  const sizesRef = useRef(null);
  const drawRef = useRef(null);

  // The arriving answer's colour: the readable accent, a touch deeper (the
  // mock's arriving blue sits darker than its button blue); settled, it is ink.
  const fromRgb = rgbOf(ink.text).map((c) => Math.round(c * 0.78));
  const toRgb = rgbOf(TEXT);

  // ── Sizes, measured from the real text at the current width ──
  const measure = () => {
    const body = bodyRef.current;
    if (!body || !body.clientWidth) return;
    const M = {
      phone: oneCol,
      small: oneCol ? 16 : 16.8,          // settled answer, px (1.05rem on desktop)
      large: oneCol ? (compact ? 20 : 22) : 30, // arriving answer, px
      gap: oneCol ? 28 : 36,              // between settled answers; the hairline sits in the middle
      air: oneCol ? 28 : 44,              // between the arriving answer and the list, plus AIR_PER_LINE below
      padX: oneCol ? 20 : 52,
      top: oneCol ? (compact ? 16 : 22) : 68, // the arriving answer sits in the top third
    };
    M.w = Math.max(120, body.clientWidth - M.padX * 2);
    // The arriving answer, question included, must fit above the bottom fade
    // for the whole wait, so a short window clamps it to fewer lines.
    const room = body.clientHeight - M.top - fadeOf(oneCol, compact) - 4;
    const maxLines = oneCol ? LARGE_LINES.phone : LARGE_LINES.desk;
    M.hSmall = []; M.hLarge = []; M.largeLines = []; M.airs = [];
    measureRefs.current.forEach((m, i) => {
      if (!m) return;
      m.style.width = M.w + "px";
      const ask = m.querySelector(".ob-pr-ask");
      if (ask) {
        const shown = fitAsk(ask, pairs[i].ask);
        const twin = itemRefs.current[i]?.querySelector(".ob-pr-ask");
        if (twin?.firstChild?.nodeType === 3) twin.firstChild.nodeValue = shown;
      }
      const span = m.querySelector(".ob-pr-say > span");
      const say = m.querySelector(".ob-pr-say");
      say.style.fontSize = M.small + "px"; say.style.lineHeight = "1.55"; span.style.webkitLineClamp = String(SMALL_LINES);
      M.hSmall[i] = m.offsetHeight;
      say.style.fontSize = M.large + "px"; say.style.lineHeight = "1.36";
      let lines = maxLines;
      span.style.webkitLineClamp = String(lines);
      while (room > 0 && m.offsetHeight > room && lines > 2) span.style.webkitLineClamp = String(--lines);
      M.largeLines[i] = lines;
      M.hLarge[i] = m.offsetHeight;
      // The picked mock measured the large answer at line height 1.5 but drew it
      // at 1.36, so its gap under the answer grows by that difference per line.
      const lineH = M.large * 1.36;
      M.airs[i] = M.air + Math.round(say.offsetHeight / lineH) * M.large * (1.5 - 1.36);
    });
    itemRefs.current.forEach((q) => { if (q) { q.style.width = M.w + "px"; q.style.setProperty("--half", M.gap / 2 + "px"); } });
    sizesRef.current = M;
  };

  // ── One frame at e seconds into the wait ──
  drawRef.current = (e) => {
    const t = pacedAt(e);
    const si = stageAt(t);
    segAmounts(t, si).forEach((amt, k) => {
      const b = segRefs.current[k];
      if (b) b.style.width = (amt * 100).toFixed(1) + "%";
    });
    setStage((prev) => (prev === si ? prev : si));
    setLong((prev) => (prev === e >= LONG_WAIT_S ? prev : e >= LONG_WAIT_S));

    const M = sizesRef.current;
    if (!M || !pairs.length) return;
    // Under reduced motion nothing travels: an answer fades in where it lands
    // and the list steps rather than slides.
    // Reduced motion steps an answer into the list at the instant the next one
    // appears (s.d is the next one's a), so the list never jumps up and back.
    const sigma = sched.map((s) => (!Number.isFinite(s.s) ? 0 : reduce ? (e >= s.d ? 1 : 0) : ease((e - s.s) / (s.d - s.s))));
    const fade = sched.map((s) => easeOut((e - s.a) / (s.inEnd - s.a)));
    const inAmt = reduce ? sched.map((s) => (e >= s.a ? 1 : 0)) : fade;
    // The list starts directly beneath whatever is arriving, newest first.
    let pileTop = M.top;
    sched.forEach((_, f) => {
      const w = inAmt[f] * (1 - sigma[f]);
      if (w > 0) pileTop += (M.hLarge[f] + M.airs[f]) * w;
    });
    const slotY = [];
    let y = pileTop;
    for (let j = sched.length - 1; j >= 0; j--) {
      if (sigma[j] <= 0) continue;
      slotY[j] = y;
      y += (M.hSmall[j] + M.gap) * sigma[j];
    }
    itemRefs.current.forEach((q, i) => {
      if (!q) return;
      const s = sched[i];
      if (e < s.a) { q.style.opacity = "0"; q.style.visibility = "hidden"; return; }
      q.style.visibility = "visible";
      const uIn = inAmt[i];
      const sg = sigma[i];
      const creep = Number.isFinite(s.s) ? clamp01((e - s.inEnd) / (s.s - s.inEnd)) : clamp01((e - s.inEnd) / 4);
      const drift = reduce ? 0 : (1 - uIn) * (M.phone ? 18 : 30) - creep * 4;
      const fy = M.top + drift;
      const py = sg > 0 ? lerp(fy, slotY[i], sg) : fy;
      const blur = reduce ? 0 : (1 - uIn) * 8;
      q.style.transform = `translate(${M.padX}px, ${py.toFixed(1)}px)`;
      q.style.opacity = fade[i].toFixed(3);
      q.style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : "none";
      q.style.setProperty("--sg", sg.toFixed(3));
      // A hairline above a settled answer once a newer one has settled over it.
      let above = 0;
      for (let k = i + 1; k < sched.length; k++) above = Math.max(above, sigma[k]);
      q.style.setProperty("--hl", (sg * above).toFixed(3));
      const say = q.querySelector(".ob-pr-say");
      const span = say.lastChild;
      say.style.fontSize = lerp(M.large, M.small, sg).toFixed(2) + "px";
      say.style.color = `rgb(${fromRgb.map((c, n) => Math.round(lerp(c, toRgb[n], sg))).join(",")})`;
      say.style.fontWeight = sg < 0.5 ? "600" : "500";
      say.style.lineHeight = lerp(1.36, 1.55, sg).toFixed(3);
      say.style.letterSpacing = lerp(-0.018, -0.004, sg).toFixed(4) + "em";
      span.style.webkitLineClamp = String(sg < 0.5 ? M.largeLines[i] : SMALL_LINES);
      q.style.zIndex = sg < 1 ? "2" : "1";
    });
  };

  // Measure before paint, again once the fonts land, and on every resize.
  useLayoutEffect(() => {
    measure();
    const body = bodyRef.current;
    let ro;
    if (body && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => measure());
      ro.observe(body);
    }
    if (document.fonts?.ready) document.fonts.ready.then(() => measure());
    return () => ro?.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairs, oneCol, compact]);

  // The clock: one frame per animation frame, or one still frame.
  useEffect(() => {
    if (freezeAt != null) {
      let raf = requestAnimationFrame(function still() {
        drawRef.current(freezeAt);
        raf = requestAnimationFrame(still);   // keeps a resize or late font measured
      });
      return () => cancelAnimationFrame(raf);
    }
    const start = performance.now() - startAt * 1000;
    let raf = requestAnimationFrame(function frame(now) {
      drawRef.current(Math.max(0, (now - start) / 1000));
      raf = requestAnimationFrame(frame);
    });
    return () => cancelAnimationFrame(raf);
  }, [freezeAt, startAt]);

  // ── Layout ──
  const padX = oneCol ? 20 : "clamp(24px, 5vw, 80px)";
  const logo = 34;
  const spin = oneCol ? 24 : 28;
  const fromLabel = voice ? "From your call" : "From your chat";

  const brand = (
    <div style={{
      display: "flex", alignItems: "center", gap: 10, zIndex: 3,
      ...(oneCol ? { gridRow: 1 } : { position: "absolute", top: 30, left: padX }),
    }}>
      <img src="/favicon.png" alt="" width={logo} height={logo} style={{ width: logo, height: logo, borderRadius: "50%", display: "block" }} />
      <span style={{ fontFamily: SANS, fontWeight: 700, fontSize: "1.15rem", letterSpacing: "-0.03em", color: ink.text }}>mentorable</span>
    </div>
  );

  const left = (
    <section role="status" aria-live="polite" style={{ alignSelf: oneCol ? "start" : "center", minWidth: 0 }}>
      <h1 style={{
        margin: 0, fontFamily: SANS, fontWeight: 800, color: TEXT, textWrap: "balance",
        fontSize: oneCol ? "clamp(2.05rem, 8.6vw, 3rem)" : "clamp(2.6rem, 4.6vw, 4.25rem)", lineHeight: 1.02, letterSpacing: "-0.035em",
      }}>
        {TITLE}
      </h1>
      {!(compact && long) && (
        // On a short phone the note below takes the sub's place once the wait runs long.
        <p style={{
          margin: oneCol ? "12px 0 0" : "22px 0 0", maxWidth: 390, textWrap: "pretty", fontFamily: SANS, fontWeight: 500, color: TEXT_MUTED,
          fontSize: oneCol ? "1rem" : "1.12rem", lineHeight: oneCol ? 1.55 : 1.65,
        }}>
          {SUB}
        </p>
      )}

      <div style={{ position: "relative", margin: oneCol ? (compact && long ? "14px 0 0" : "18px 0 0") : "40px 0 0", display: "flex", flexDirection: "column", gap: oneCol ? 10 : 14 }}>
        <div style={{
          display: "flex", alignItems: "center", gap: oneCol ? 10 : 14, minHeight: oneCol ? 26 : 32,
          fontFamily: SANS, fontWeight: 700, fontSize: oneCol ? "1.08rem" : "1.3rem", letterSpacing: "-0.015em", color: TEXT,
        }}>
          <svg className="ob-pr-spin" width={spin} height={spin} viewBox="0 0 28 28" fill="none" aria-hidden="true" style={{ flex: "none" }}>
            <circle cx="14" cy="14" r="10.5" stroke={`rgba(${A},0.16)`} strokeWidth="2.4" />
            <path d="M14 3.5a10.5 10.5 0 0 1 10.5 10.5" stroke={ink.text} strokeWidth="2.4" strokeLinecap="round" />
          </svg>
          <span key={stage} className="ob-pr-name">{STAGES[stage]}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: oneCol ? 12 : 14, paddingLeft: oneCol ? 0 : 42 }}>
          <div aria-hidden="true" style={{
            display: "grid", gridTemplateColumns: `repeat(${STAGES.length}, 1fr)`, gap: oneCol ? 5 : 6,
            ...(oneCol ? { flex: 1 } : { width: 240 }),
          }}>
            {STAGES.map((name, k) => (
              <i key={name} style={{ display: "block", height: oneCol ? 5 : 4, borderRadius: 4, background: `rgba(${A},0.13)`, overflow: "hidden" }}>
                <b ref={(el) => { segRefs.current[k] = el; }}
                  style={{ display: "block", height: "100%", width: 0, borderRadius: 4, background: ink.accent }} />
              </i>
            ))}
          </div>
          <span style={{ fontFamily: SANS, fontWeight: 600, fontSize: "0.95rem", color: TEXT_MUTED, whiteSpace: "nowrap" }}>
            {stage + 1} of {STAGES.length}
          </span>
        </div>
        {long && (
          // On desktop it hangs under the bar so the centred column does not jump when it appears.
          <p className="ob-pr-name" style={{
            display: "flex", alignItems: "flex-start", gap: 10, paddingLeft: oneCol ? 0 : 42, maxWidth: 432,
            ...(oneCol ? { margin: "2px 0 0" } : { position: "absolute", top: "100%", left: 0, margin: "18px 0 0" }),
            fontFamily: SANS, fontWeight: 500, fontSize: "0.95rem", lineHeight: 1.5, color: TEXT_MUTED,
          }}>
            <Glyph kind="clock" size={18} style={{ flex: "none", marginTop: 2, color: TEXT_MUTED }} />
            <span>{LONG_NOTE}</span>
          </p>
        )}
      </div>
    </section>
  );

  const empty = pairs.length === 0;
  const windowEl = (
    <section style={{ minWidth: 0, ...(oneCol ? { display: "flex", flexDirection: "column", minHeight: 0, ...(fill ? { height: "100%" } : {}) } : {}) }}>
      <div style={{
        position: "relative", borderRadius: oneCol ? PHONE_WINDOW_RADIUS : WINDOW_RADIUS, background: PAPER,
        display: "flex", flexDirection: "column", overflow: "hidden", isolation: "isolate",
        boxShadow: `inset 0 1px 0 rgba(255,255,255,0.9), 0 0 0 1px rgba(${A},0.07), 0 2px 4px rgba(20,20,19,0.04), 0 14px 32px -8px rgba(${A},0.14), 0 48px 96px -24px rgba(${A},0.22)`,
        ...(oneCol
          ? (fill ? { height: "100%", minHeight: 0, flex: 1 } : { height: 460 })
          : { height: "min(820px, calc(100vh - 56px))", minHeight: 560 }),
      }}>
        <div style={{
          flex: "none", height: oneCol ? 56 : 64, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16,
          padding: oneCol ? "0 12px 0 20px" : "0 18px 0 28px", borderBottom: `1px solid ${HAIR_WARM}`,
        }}>
          <strong style={{ fontFamily: SANS, fontSize: "1.02rem", fontWeight: 700, letterSpacing: "-0.01em", color: TEXT }}>In your words</strong>
          <span style={{
            display: "inline-flex", alignItems: "center", gap: 8, height: 36, padding: "0 14px 0 12px", borderRadius: PILL,
            background: `rgba(${A},0.07)`, fontFamily: SANS, fontSize: "0.92rem", fontWeight: 600, color: TEXT_MUTED, whiteSpace: "nowrap",
          }}>
            <Glyph kind={voice ? "mic" : "chat"} size={17} style={{ color: ink.text, flex: "none" }} />
            <span>{fromLabel}</span>
          </span>
        </div>

        <div ref={bodyRef}
          aria-label={voice ? "What you said in the call" : "What you wrote in the chat"} role="region"
          style={{
            position: "relative", flex: 1, minHeight: 0, overflow: "hidden", background: PAPER,
            ...(empty ? {} : {
              WebkitMaskImage: `linear-gradient(180deg, #000 calc(100% - ${fadeOf(oneCol, compact)}px), transparent 100%)`,
              maskImage: `linear-gradient(180deg, #000 calc(100% - ${fadeOf(oneCol, compact)}px), transparent 100%)`,
            }),
          }}>
          {empty ? <EmptyNote voice={voice} A={A} ink={ink} phone={oneCol} /> : (
            <>
              {pairs.map((p, i) => (
                <Answer key={`q${i}`} pair={p} phone={oneCol} innerRef={(el) => { itemRefs.current[i] = el; }} />
              ))}
              {pairs.map((p, i) => (
                <Answer key={`m${i}`} pair={p} phone={oneCol} measuring innerRef={(el) => { measureRefs.current[i] = el; }} />
              ))}
            </>
          )}
        </div>
      </div>
    </section>
  );

  return (
    <motion.div className={`ob-pr-root ${FOCUS_CLASS}`}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      style={{
        flex: 1, minHeight: "100vh", ...(fill ? { height: "100dvh", minHeight: 0 } : {}),
        background: GROUND_ART, fontFamily: SANS, color: TEXT, overflowX: "clip",
        ...ringVar(ink), "--ob-pr-accent": ink.accent, "--ob-pr-qx": oneCol ? "9px" : "12px",
      }}>
      <main style={{
        position: "relative", maxWidth: 1340, margin: "0 auto", boxSizing: "border-box", display: "grid",
        ...(oneCol
          ? {
            gridTemplateColumns: "minmax(0, 1fr)", alignItems: "start", rowGap: 20, padding: "22px 20px 20px",
            ...(fill ? { gridTemplateRows: "auto auto minmax(0, 1fr)", height: "100%" } : { minHeight: "100vh" }),
          }
          : {
            gridTemplateColumns: "minmax(0, 400px) minmax(0, 1fr)", columnGap: "clamp(40px, 6vw, 104px)", alignItems: "center",
            minHeight: "100vh", padding: `28px ${padX}`,
          }),
      }}>
        {brand}
        {left}
        {windowEl}
      </main>
    </motion.div>
  );
}

/** One answer and the question before it. Its place, size and colour are set
 *  frame by frame; the measuring copy has the same box and is never seen. */
function Answer({ pair, phone, measuring = false, innerRef }) {
  const pad = phone ? 14 : 18;
  return (
    <figure ref={innerRef} className={measuring ? "ob-pr-q ob-pr-measure" : "ob-pr-q"} aria-hidden={measuring || undefined}>
      {pair.ask && (
        <p className="ob-pr-ask" style={{
          paddingLeft: pad, marginBottom: phone ? 6 : 8, WebkitLineClamp: phone ? ASK_LINES.phone : ASK_LINES.desk,
          ...(phone ? { textWrap: "pretty" } : {}),
        }}>{pair.ask}</p>
      )}
      <blockquote className="ob-pr-say" style={{ paddingLeft: pad }}>
        <b aria-hidden="true">“</b>
        <span>{pair.say}</span>
      </blockquote>
    </figure>
  );
}

/** Nothing the student said reached the transcript: the call connected and
 *  ended before they spoke, or the chat ended before an answer. */
function EmptyNote({ voice, A, ink, phone }) {
  return (
    <div style={{
      height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center",
      padding: phone ? "24px 22px" : "40px 64px", gap: 14,
    }}>
      <span aria-hidden="true" style={{
        width: 56, height: 56, borderRadius: "50%", display: "grid", placeItems: "center", background: `rgba(${A},0.07)`, color: ink.text,
      }}>
        <Glyph kind={voice ? "mic" : "chat"} size={26} />
      </span>
      <p style={{ margin: 0, fontFamily: SANS, fontWeight: 700, fontSize: "1.3rem", letterSpacing: "-0.015em", color: TEXT }}>
        {voice ? "We didn't catch any answers" : "No answers to gather"}
      </p>
      <p style={{ margin: 0, maxWidth: 400, fontFamily: SANS, fontWeight: 500, fontSize: "1rem", lineHeight: 1.6, color: TEXT_MUTED, textWrap: "pretty" }}>
        {voice
          ? "The call ended before anything you said came through. You can add the details yourself on the next screen."
          : "The chat ended before you wrote an answer. You can add the details yourself on the next screen."}
      </p>
    </div>
  );
}
