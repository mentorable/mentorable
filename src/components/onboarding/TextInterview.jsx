import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { sectionsFromRecord } from "./RecordPanel.jsx";
import {
  AMBER_BG, AMBER_TEXT, DANGER, FOCUS_CLASS, SANS, TEXT, TEXT_MUTED, WHITE, ringVar, useIntakeInk,
} from "./intakeTheme.js";
import { AMBER_EDGE, AMBER_LINE, DANGER_BG, DANGER_LINE } from "../ui/tokens.js";
import { hexToRgbString } from "../../lib/theme.js";
import { ArrowGlyph, Glyph } from "../ui/Icons.jsx";
import { streamInterview } from "./text/interviewStream.js";

// ─── The typed interview: "One question, big" ────────────────────────────────
// The question being asked now sits in large type with a roomy answer box right
// under it, in one white window that owns the left two thirds. Everything
// already said folds into a slim timeline in a panel on the right, with the
// answer count against the cap and the student's own list folded away under it.
// On a phone the window comes first and the story so far follows below.
//
// The behaviour is the old chat's, unchanged: the server writes each question
// (POST /onboarding/interview, streamed), 12 answers is the cap, and the
// transcript handed to onFinish keeps its "Interviewer:" / "Student:" lines.

// The interviewer is prompted to wrap by ~9 exchanges; this is the hard stop.
const MAX_EXCHANGES = 12;
const LOW_AT = 3;   // answers left at which the count turns amber

const GROUND = "#f4f1ea";            // the form's warm paper, so the flow reads as one
const HAIR = "rgba(20, 20, 19, 0.07)";
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const EASE_ARR = [0.22, 1, 0.36, 1];
const STAGE_RADIUS = 28;
const PHONE_STAGE_RADIUS = 24;
const SIDE_RADIUS = 26;
const BOX_RADIUS = 22;
const PHONE_BOX_RADIUS = 18;
const PAIR_RADIUS = 14;
const PILL = 999;
const SIDE_W = 372;
const COMPACT_SIDE_W = 340;

const TITLE = "Tell us more about what you do";
const SUB_A = "Quick questions about the activities and awards you listed.";
const SUB_B = "Short answers are fine.";
const PLACEHOLDER = "Type your answer…";
const EMPTY_LINE = "Your answers collect here as you go, one line each, so the question stays in front of you.";
const WRAP_TITLE_EMPTY = "Answer at least one question first";
const WRAP_TITLE = "We'll write it up, and you can check it before anything is saved";
const STOPPED_LINE = "That's the end of the typed questions.";

const SR = {
  position: "absolute", width: 1, height: 1, margin: -1, padding: 0, overflow: "hidden",
  clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0,
};

// States, placeholders, keyframes and the timeline's thread: what cannot be
// inline. Accent colours come in through --ob-tx-a ("r,g,b"), --ob-tx-ink (the
// readable accent) and --ob-tx-accent (the raw accent), set on the root.
const TX_CSS = `
.ob-tx-text { border: 1.5px solid rgba(var(--ob-tx-a), 0.18); transition: border-color .2s, box-shadow .2s, opacity .2s; }
.ob-tx-text:focus { outline: none; border-color: var(--ob-tx-ink); box-shadow: 0 0 0 4px rgba(var(--ob-tx-a), 0.14); }
.ob-tx-text::placeholder { color: ${TEXT_MUTED}; font-weight: 500; opacity: 1; }
.ob-tx-text[readonly] { opacity: 0.62; cursor: default; }
/* Read-only while a question streams: it keeps focus (so a phone keyboard stays up), but shows no ring and no caret. */
.ob-tx-text[readonly]:focus { box-shadow: none; border-color: rgba(var(--ob-tx-a), 0.18); caret-color: transparent; }
/* index.css pins phone fields to 16px against iOS zoom; this one is larger, which zoom allows too. */
@media (max-width: 768px) { .ob-tx-root .ob-tx-text { font-size: 1.12rem !important; } }
.ob-tx-q { transition: font-size .3s ${EASE}; }
.ob-tx-w { animation: ob-tx-new .5s ${EASE} both; }
@keyframes ob-tx-new { from { color: var(--ob-tx-ink); } to { color: ${TEXT}; } }
.ob-tx-caret { display: inline-block; width: 3px; height: 0.86em; margin-left: 4px; vertical-align: -0.08em; border-radius: 2px;
  background: var(--ob-tx-accent); animation: ob-tx-blink 1s steps(2, start) infinite; }
@keyframes ob-tx-blink { to { visibility: hidden; } }
.ob-tx-beat { animation: ob-tx-beat 1.4s ease-in-out infinite; }
@keyframes ob-tx-beat { 50% { box-shadow: 0 0 0 7px rgba(var(--ob-tx-a), 0.04); } }
.ob-tx-primary { cursor: pointer; box-shadow: 0 6px 24px rgba(var(--ob-tx-a), 0.35); transition: transform .25s ${EASE}, box-shadow .25s ${EASE}, background .3s; }
.ob-tx-primary:hover:not(:disabled) { transform: scale(1.04); box-shadow: 0 14px 40px rgba(var(--ob-tx-a), 0.45); }
.ob-tx-primary:active:not(:disabled) { transform: scale(0.97); }
.ob-tx-primary:disabled { opacity: 0.5; cursor: not-allowed; box-shadow: none; }
.ob-tx-quiet { cursor: pointer; background: transparent; color: ${TEXT_MUTED}; transition: background .2s, color .2s; }
.ob-tx-quiet:hover:not(:disabled) { background: rgba(var(--ob-tx-a), 0.06); color: var(--ob-tx-ink); }
.ob-tx-quiet:disabled { opacity: 0.5; cursor: not-allowed; }
.ob-tx-topwrap { color: var(--ob-tx-ink); background: none; cursor: pointer; }
.ob-tx-topwrap:disabled { color: ${TEXT_MUTED}; opacity: 0.6; cursor: not-allowed; }
.ob-tx-link { cursor: pointer; }
.ob-tx-link:hover { text-decoration: underline; text-underline-offset: 3px; }
.ob-tx-retry { cursor: pointer; background: ${WHITE}; transition: background .2s; }
.ob-tx-retry:hover:not(:disabled) { background: rgba(255, 255, 255, 0.6); }
.ob-tx-retry:disabled { opacity: 0.5; cursor: not-allowed; }
.ob-tx-li { position: relative; padding-left: 30px; }
.ob-tx-li::before { content: ""; position: absolute; left: 8px; top: 0; bottom: 0; width: 2px; border-radius: 2px; background: rgba(var(--ob-tx-a), 0.14); }
.ob-tx-li:first-child::before { top: 18px; }
.ob-tx-li.ob-tx-now::before { bottom: auto; height: 20px; }
.ob-tx-dot { position: absolute; left: 3px; top: 15px; width: 12px; height: 12px; border-radius: 50%; box-sizing: border-box;
  background: ${WHITE}; border: 2px solid var(--ob-tx-accent); }
.ob-tx-now .ob-tx-dot { background: var(--ob-tx-accent); box-shadow: 0 0 0 5px rgba(var(--ob-tx-a), 0.16); }
.ob-tx-pair { cursor: pointer; min-height: 44px; background: transparent; color: inherit; transition: background .2s; }
.ob-tx-pair:hover, .ob-tx-pair[aria-expanded="true"] { background: rgba(var(--ob-tx-a), 0.05); }
.ob-tx-clamp1, .ob-tx-clamp2 { display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden; }
.ob-tx-clamp1 { -webkit-line-clamp: 1; }
.ob-tx-clamp2 { -webkit-line-clamp: 2; }
.ob-tx-pair[aria-expanded="true"] .ob-tx-clamp1, .ob-tx-pair[aria-expanded="true"] .ob-tx-clamp2 { display: block; -webkit-line-clamp: unset; }
.ob-tx-li[data-folded] .ob-tx-pair { padding-bottom: 8px !important; }
.ob-tx-li[data-folded] .ob-tx-pair[aria-expanded="false"] .ob-tx-a { display: none; }
.ob-tx-li[data-folded] .ob-tx-dot { width: 10px; height: 10px; left: 4px; border-color: rgba(var(--ob-tx-a), 0.45); }
.ob-tx-tl { scrollbar-width: thin; }
.ob-tx-list > summary { list-style: none; cursor: pointer; }
.ob-tx-list > summary::-webkit-details-marker { display: none; }
.ob-tx-chev { transition: transform .25s ${EASE}; }
.ob-tx-list[open] .ob-tx-chev { transform: rotate(180deg); }
@media (prefers-reduced-motion: reduce) {
  .ob-tx-root *, .ob-tx-root *::before, .ob-tx-root *::after { transition: none !important; }
  .ob-tx-w, .ob-tx-caret, .ob-tx-beat { animation: none; }
  .ob-tx-primary:hover:not(:disabled), .ob-tx-primary:active:not(:disabled) { transform: none; }
}
html.ob-still .ob-tx-root *, html.ob-still .ob-tx-root *::before, html.ob-still .ob-tx-root *::after { transition: none !important; animation: none !important; }
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-ob-tx]")) {
  const el = document.createElement("style");
  el.dataset.obTx = "";
  el.textContent = TX_CSS;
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

/** The big question's size. The mock's scale holds for a question of about
 *  twenty words; a longer one steps down so the answer box keeps its room. */
function questionType(text, phone) {
  const n = (text || "").length;
  if (phone) {
    if (n <= 110) return { fontSize: "1.88rem", lineHeight: 1.14, letterSpacing: "-0.026em", maxWidth: "15.5em" };
    if (n <= 200) return { fontSize: "1.6rem", lineHeight: 1.16, letterSpacing: "-0.022em", maxWidth: "none" };
    return { fontSize: "1.35rem", lineHeight: 1.22, letterSpacing: "-0.018em", maxWidth: "none" };
  }
  if (n <= 120) return { fontSize: "clamp(2.3rem, 4vw, 3.9rem)", lineHeight: 1.06, letterSpacing: "-0.034em", maxWidth: "15.5em" };
  if (n <= 200) return { fontSize: "clamp(2rem, 3.2vw, 3.1rem)", lineHeight: 1.08, letterSpacing: "-0.03em", maxWidth: "17em" };
  if (n <= 300) return { fontSize: "clamp(1.7rem, 2.5vw, 2.4rem)", lineHeight: 1.12, letterSpacing: "-0.025em", maxWidth: "21em" };
  return { fontSize: "clamp(1.45rem, 1.9vw, 1.85rem)", lineHeight: 1.18, letterSpacing: "-0.02em", maxWidth: "26em" };
}

/** "6 activities, 3 awards", leaving out a kind with none. */
function listSummary(nAct, nAwd) {
  const parts = [];
  if (nAct) parts.push(`${nAct} ${nAct === 1 ? "activity" : "activities"}`);
  if (nAwd) parts.push(`${nAwd} ${nAwd === 1 ? "award" : "awards"}`);
  return parts.join(", ");
}

/** The question in big type. While it streams, each word arrives in the accent
 *  and settles to ink, with a caret after the last one. Paragraph breaks in the
 *  reply stay, as a small gap. */
function BigQuestion({ text, streaming, reduce, style }) {
  const paras = (text || "").split(/\n\s*\n+/).map((p) => p.trim()).filter(Boolean);
  let w = 0;
  return (
    <h1 className="ob-tx-q" style={{
      margin: 0, fontFamily: SANS, fontWeight: 800, color: TEXT, textWrap: "balance", overflowWrap: "anywhere", ...style,
    }}>
      {paras.map((p, pi) => (
        <span key={pi} style={{ display: "block", marginTop: pi ? "0.3em" : 0 }}>
          {p.split(/\s+/).map((word, i, arr) => {
            const k = w++;
            return (
              <span key={k}>
                <span className={streaming && !reduce ? "ob-tx-w" : undefined}>{word}</span>
                {i < arr.length - 1 ? " " : ""}
              </span>
            );
          })}
          {streaming && pi === paras.length - 1 && <span className="ob-tx-caret" aria-hidden="true" />}
        </span>
      ))}
      {streaming && paras.length === 0 && <span className="ob-tx-caret" aria-hidden="true" style={{ marginLeft: 0 }} />}
    </h1>
  );
}

function Chevron({ size = 18 }) {
  return (
    <svg className="ob-tx-chev" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ display: "block", flex: "none" }}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function Kbd({ children }) {
  return (
    <kbd style={{
      display: "inline-flex", alignItems: "center", height: 26, padding: "0 8px", borderRadius: 7, background: WHITE,
      border: "1px solid rgba(20, 20, 19, 0.12)", boxShadow: "0 1px 0 rgba(20, 20, 19, 0.08)",
      fontFamily: SANS, fontWeight: 700, fontSize: "0.9rem", color: TEXT,
    }}>{children}</kbd>
  );
}

/**
 * Props:
 *  - onFinish(transcriptText, exchanges): the student wrapped up. The transcript
 *    is every non-empty line as "Interviewer: ..." / "Student: ...", joined by a
 *    blank line (extraction parses exactly this).
 *  - record: the saved rows (fetchStudentRecord), for the "Your list" disclosure.
 *    Null when that read failed; the disclosure then hides.
 *  - isMobile: accepted for the page's sake; the layout follows its own
 *    breakpoint (820px, the mock's).
 *  - stream(history, onText): optional, defaults to streamInterview. A harness
 *    passes a fake so nothing reaches the backend.
 *  - initialMessages: optional, harness only. A conversation to open on; if it
 *    ends on a student line, that line is sent at once. The page passes nothing.
 *  - onBack(): optional. Shown only when the server's limit stops the interview
 *    before a single answer (nothing to write up), as "Back to the choices".
 *    Without it that state just explains, with no dead button.
 *
 * The root fills its parent (width 100%, flex 1): mount it in a flex row with
 * no padding, inside a page at least 100vh tall, or the warm ground stops short.
 */
export default function TextInterview({ onFinish, record, isMobile, stream = streamInterview, initialMessages, onBack }) {
  void isMobile;
  const ink = useIntakeInk();
  const A = hexToRgbString(ink.accent);
  const reduce = useReducedMotion();
  const phone = useMedia("(max-width: 820px)");
  const compact = useMedia("(max-width: 1180px)");

  const [messages, setMessages] = useState(() =>
    (initialMessages || []).filter((m) => String(m.content || "").trim()).map((m) => ({ role: m.role, content: m.content })));
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState(false);
  // What went wrong with the last request, if anything:
  // { tone: "error" | "amber", text, retry, ended }.
  const [problem, setProblem] = useState(null);
  const [finishing, setFinishing] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [open, setOpen] = useState(() => new Set());   // expanded timeline pairs
  const [allOpen, setAllOpen] = useState(false);
  const [listOpen, setListOpen] = useState(() => !(initialMessages || []).some((m) => m.role === "user"));
  const [scrolled, setScrolled] = useState(false);
  const [fitTick, setFitTick] = useState(0);

  const messagesRef = useRef(messages);
  const lastHistoryRef = useRef([]);   // what to resend if a request drops
  const streamRef = useRef(stream);
  const startedRef = useRef(false);
  const finishedRef = useRef(false);
  const listTouchedRef = useRef(false);
  const textRef = useRef(null);
  const tlRef = useRef(null);
  const errRef = useRef(null);
  // The error row's height. The answer box gives that much up while the row
  // shows, so the question and the box stay where they were.
  const [errH, setErrH] = useState(0);

  useEffect(() => { messagesRef.current = messages; }, [messages]);
  useEffect(() => { streamRef.current = stream; }, [stream]);

  const exchanges = messages.filter((m) => m.role === "user").length;
  const atLimit = exchanges >= MAX_EXCHANGES;
  const ended = atLimit || !!problem?.ended;
  // The server's limit stopped it (not the 12-answer cap): the last question on
  // screen may already be answered, so the window says so instead.
  const stopped = !atLimit && !!problem?.ended;
  const stoppedEmpty = stopped && exchanges === 0;   // stopped before any answer: nothing to write up
  const left = MAX_EXCHANGES - exchanges;
  const low = left <= LOW_AT && left > 0 && !problem?.ended;

  const send = useCallback(async (history) => {
    lastHistoryRef.current = history;
    setProblem(null);
    setAnnounce("");
    setStreaming(true);
    setMessages((m) => [...m, { role: "assistant", content: "" }]);
    try {
      const reply = await streamRef.current(history, (soFar) => {
        setMessages((m) => {
          const copy = [...m];
          copy[copy.length - 1] = { role: "assistant", content: soFar };
          return copy;
        });
      });
      setMessages((m) => {
        const copy = [...m];
        copy[copy.length - 1] = { role: "assistant", content: reply };
        return copy;
      });
      setAnnounce(String(reply || "").trim());
    } catch (err) {
      console.error("[TextInterview]", err);
      setMessages((m) => m.slice(0, -1));
      // Kept in this component rather than raised to the parent: sending the
      // error up swapped this screen for the generic error phase, which
      // unmounted the conversation, so one dropped request cost the student
      // every exchange so far. A retry here resends the same history.
      const code = err?.code || null;
      if (code === "LIMIT" || code === "TURN_CAP" || code === "HTTP_429") {
        const noAnswers = !history.some((m) => m.role === "user");
        setProblem({
          tone: "amber", retry: false, ended: true,
          text: noAnswers
            ? "You've used up the typed interview, so there's nothing to write up from it."
            : code === "HTTP_429" ? "You have reached the limit for this conversation. Continue to your summary." : (err.message || "You have reached the limit for this conversation. Continue to your summary."),
        });
      } else if (code === "TOO_LONG") {
        // Resending can never work, so the answer goes back in the box to shorten.
        const sent = history[history.length - 1];
        if (sent?.role === "user") {
          setMessages(history.slice(0, -1));
          setDraft(sent.content);
        }
        setProblem({ tone: "amber", retry: false, text: err.message });
      } else if (code === "NO_ITEMS") {
        setProblem({ tone: "error", retry: false, text: err.message });
      } else {
        setProblem({
          tone: "error", retry: true,
          text: history.length === 0
            ? "The first question didn't come through."
            : "That didn't go through. Your answers are still here.",
        });
      }
    } finally {
      setStreaming(false);
    }
  }, []);

  // Open the interview: ask for the first question, or, when a conversation was
  // handed in ending on the student's line, the reply to it. A ref, not state,
  // so React's double-run of effects in development cannot ask twice.
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    const m = messagesRef.current;
    if (m.length === 0) send([]);
    else if (m[m.length - 1].role === "user") send(m);
  }, [send]);

  // The keyboard stays in the answer box on a desktop: on arrival, and after
  // each question lands. (The box is read-only while one streams, never
  // disabled, so focus is not lost on a phone either.)
  useEffect(() => {
    if (phone || streaming || ended) return;
    textRef.current?.focus({ preventScroll: true });
  }, [phone, streaming, ended]);

  const submit = () => {
    const text = draft.trim();
    if (!text || streaming || ended || finishedRef.current) return;
    const next = [...messagesRef.current, { role: "user", content: text }];
    setMessages(next);
    setDraft("");
    if (!listTouchedRef.current) setListOpen(false);
    send(next);
  };

  const finish = () => {
    if (finishedRef.current || streaming || exchanges === 0) return;
    finishedRef.current = true;
    setFinishing(true);
    const transcript = messagesRef.current
      .filter((m) => m.content.trim())
      .map((m) => `${m.role === "user" ? "Student" : "Interviewer"}: ${m.content.trim()}`)
      .join("\n\n");
    onFinish(transcript, exchanges);
  };

  // ── What the window shows ──────────────────────────────────────────────────
  const last = messages[messages.length - 1];
  const waiting = !streaming && last?.role === "user";   // an answer sent, no reply (an error)
  let qIndex = -1;
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "assistant") { qIndex = i; break; }
  const question = qIndex >= 0 ? messages[qIndex].content : "";
  const qNumber = Math.max(1, messages.slice(0, qIndex + 1).filter((m) => m.role === "assistant").length);
  const asked = messages.filter((m) => m.role === "assistant" && m.content.trim()).length;

  // Earlier questions with their answers, oldest first.
  const pairs = useMemo(() => {
    const out = [];
    for (let i = 0; i < messages.length - 1; i++) {
      if (messages[i].role === "assistant" && messages[i + 1].role === "user" && messages[i].content.trim()) {
        out.push({ q: messages[i].content.trim(), a: messages[i + 1].content.trim(), key: i });
        i++;
      }
    }
    return out;
  }, [messages]);

  const sections = record ? sectionsFromRecord(record) : [];
  const actItems = (sections.find((s) => s.key === "activities")?.items || []).map((it) => (typeof it === "string" ? it : it.text));
  const awdItems = (sections.find((s) => s.key === "awards")?.items || []).map((it) => (typeof it === "string" ? it : it.text));
  const listed = [...actItems, ...awdItems].filter(Boolean);

  // ── The timeline: when it runs out of room, older pairs fold to their
  // question line, oldest first; if it still overflows, it scrolls to the
  // newest end, on a whole pair. Folding is a data attribute React never sets,
  // so a render cannot undo it; this effect resets it each time. ──
  useEffect(() => {
    const onResize = () => setFitTick((t) => t + 1);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  useLayoutEffect(() => {
    const tl = tlRef.current;
    if (!tl) return;
    const items = [...tl.querySelectorAll("[data-pair]")];
    items.forEach((li) => li.removeAttribute("data-folded"));
    tl.style.paddingBottom = "";
    tl.scrollTop = 0;
    if (phone) { setScrolled(false); return; }
    for (let i = 0; i < items.length - 1 && tl.scrollHeight > tl.clientHeight + 1; i++) items[i].setAttribute("data-folded", "");
    if (tl.scrollHeight > tl.clientHeight + 1) {
      const want = tl.scrollHeight - tl.clientHeight;
      let top = 0;
      for (const li of tl.children) { if (li.offsetTop >= want) { top = li.offsetTop; break; } }
      if (top > want) tl.style.paddingBottom = `${6 + top - want}px`;
      tl.scrollTop = top || want;
    }
    setScrolled(tl.scrollTop > 4);
  }, [pairs.length, streaming, waiting, ended, phone, listOpen, fitTick]);

  const togglePair = (k) => setOpen((s) => {
    const n = new Set(s);
    if (n.has(k)) n.delete(k); else n.add(k);
    return n;
  });
  const toggleAll = () => {
    const next = !allOpen;
    setAllOpen(next);
    setOpen(next ? new Set(pairs.map((p) => p.key)) : new Set());
  };

  useLayoutEffect(() => {
    const h = errRef.current ? errRef.current.offsetHeight + 14 : 0;
    setErrH((old) => (old === h ? old : h));
  }, [problem, phone, ended]);

  const wrapDisabled = streaming || exchanges === 0 || finishing;
  const sendDisabled = !draft.trim() || streaming || ended || finishing;
  const qType = questionType(question, phone);

  // When the student sends an answer, the question they answered lifts away
  // (0.38s) before the next one streams into its place. Tracked during render
  // so no frame shows the empty new question first.
  const [qShown, setQShown] = useState(qIndex);
  const [leaving, setLeaving] = useState(null);
  if (qShown !== qIndex) {
    setQShown(qIndex);
    const prevText = qShown >= 0 && qIndex > qShown ? (messages[qShown]?.content || "").trim() : "";
    setLeaving(prevText && !reduce ? { text: prevText, key: qShown } : null);
  }
  useEffect(() => {
    if (!leaving) return undefined;
    const t = setTimeout(() => setLeaving(null), 380);
    return () => clearTimeout(t);
  }, [leaving]);

  // ── Pieces ─────────────────────────────────────────────────────────────────
  const primaryPill = {
    border: 0, borderRadius: PILL, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8,
    whiteSpace: "nowrap", fontFamily: SANS, fontWeight: 600, background: ink.button.bg, color: ink.button.fg,
  };

  const problemText = stoppedEmpty
    ? `You've used up the typed interview, so there's nothing to write up from it.${onBack ? " You can go back and choose another way." : ""}`
    : problem?.text;
  const problemRow = problem && (
    <div ref={errRef} role={problem.tone === "error" ? "alert" : "status"} style={{
      display: "flex", alignItems: "center", gap: 14, marginTop: ended && !atLimit ? (phone ? 22 : 38) : 14, flexWrap: phone ? "wrap" : "nowrap",
      padding: problem.retry ? "8px 8px 8px 18px" : "12px 18px", borderRadius: 16,
      background: problem.tone === "error" ? DANGER_BG : AMBER_BG,
      border: `1px solid ${problem.tone === "error" ? DANGER_LINE : AMBER_LINE}`,
      color: problem.tone === "error" ? DANGER : AMBER_TEXT, fontFamily: SANS, fontWeight: 600, fontSize: "0.95rem", lineHeight: 1.45,
    }}>
      <Glyph kind="alert" size={20} style={{ flex: "none" }} />
      <span style={{ flex: 1, minWidth: phone ? "60%" : 0 }}>{problemText}</span>
      {problem.retry && (
        <button type="button" onClick={() => send(lastHistoryRef.current)} disabled={streaming}
          className={`ob-tx-retry ${FOCUS_CLASS}`} style={{
            flex: "none", minHeight: 44, padding: "0 18px", borderRadius: PILL,
            border: `1px solid ${DANGER_LINE}`, color: DANGER, fontFamily: SANS, fontWeight: 700, fontSize: "0.92rem",
          }}>
          Try again
        </button>
      )}
    </div>
  );

  const endNote = (
    <div style={{
      marginTop: phone ? 22 : 38, padding: phone ? "18px 18px" : "26px 28px", borderRadius: phone ? PHONE_BOX_RADIUS : BOX_RADIUS,
      background: `rgba(${A},0.05)`, border: `1.5px solid rgba(${A},0.12)`, display: "flex", alignItems: "center", gap: 16,
    }}>
      <span style={{ color: ink.text, flex: "none", display: "flex" }}><Glyph kind="checkCircle" size={phone ? 24 : 28} /></span>
      <span>
        <span style={{ display: "block", fontFamily: SANS, fontWeight: 700, fontSize: phone ? "1.1rem" : "1.3rem", color: TEXT, lineHeight: 1.3 }}>
          That's everything we need.
        </span>
        <span style={{ display: "block", marginTop: 4, fontFamily: SANS, fontWeight: 500, fontSize: "0.95rem", color: TEXT_MUTED, lineHeight: 1.5 }}>
          When you're ready, we'll write up your record for you to check.
        </span>
      </span>
    </div>
  );

  const stage = (
    <section aria-label="The question" style={{
      position: "relative", display: "flex", flexDirection: "column", minHeight: 0, minWidth: 0, background: WHITE,
      borderRadius: phone ? PHONE_STAGE_RADIUS : STAGE_RADIUS,
      padding: phone ? 18 : compact ? "26px 30px 28px" : "30px 40px 34px",
      boxShadow: `inset 0 1px 0 rgba(255,255,255,0.9), 0 0 0 1px rgba(${A},0.06), 0 2px 4px rgba(20,20,19,0.04), 0 18px 44px -12px rgba(${A},0.16)`,
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, minHeight: 44 }}>
        <img src="/favicon.png" alt="" width={phone ? 32 : 38} height={phone ? 32 : 38}
          style={{ width: phone ? 32 : 38, height: phone ? 32 : 38, borderRadius: "50%", display: "block", flex: "none" }} />
        <span style={{ fontFamily: SANS, fontWeight: 700, fontSize: "1.02rem", letterSpacing: "-0.01em", color: TEXT }}>Mentorable</span>
        <span style={{
          display: "inline-flex", alignItems: "center", height: 32, padding: "0 13px", borderRadius: PILL,
          background: `rgba(${A},0.07)`, color: ink.onSoft, fontFamily: SANS, fontWeight: 700, fontSize: "0.92rem", whiteSpace: "nowrap",
        }}>
          {atLimit && qIndex === messages.length - 1 && !streaming ? "Finished" : stopped ? "Limit reached" : `Question ${qNumber}`}
        </span>
        {streaming && (
          <span role="status" style={{
            marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 9, fontFamily: SANS, fontWeight: 600,
            fontSize: "0.95rem", color: TEXT_MUTED, whiteSpace: "nowrap",
          }}>
            <i className="ob-tx-beat" style={{
              width: 8, height: 8, borderRadius: "50%", background: ink.accent, boxShadow: `0 0 0 4px rgba(${A},0.14)`, flex: "none",
            }} />
            <span style={phone ? SR : undefined}>{exchanges === 0 ? "Writing the first question" : "Writing the next question"}</span>
          </span>
        )}
      </div>

      <div style={{
        flex: phone ? "none" : 1, minHeight: 0, display: "flex", flexDirection: "column", justifyContent: phone ? "flex-start" : "center",
        padding: phone ? "22px 0 0" : "18px 6px 26px", margin: phone ? 0 : "0 -6px", overflowY: phone ? "visible" : "auto",
      }}>
        {leaving ? (
          <motion.div key={`out-${leaving.key}`} aria-hidden="true"
            initial={{ opacity: 1, y: 0 }} animate={{ opacity: 0, y: -14 }} transition={{ duration: 0.38, ease: EASE_ARR }}>
            <BigQuestion text={leaving.text} streaming={false} reduce style={questionType(leaving.text, phone)} />
          </motion.div>
        ) : stopped ? (
          <h1 style={{ margin: 0, fontFamily: SANS, fontWeight: 800, color: TEXT, textWrap: "balance", ...questionType(STOPPED_LINE, phone) }}>
            {STOPPED_LINE}
          </h1>
        ) : question || streaming ? (
          <BigQuestion key={qIndex} text={question} streaming={streaming} reduce={reduce} style={qType} />
        ) : (
          <h1 style={{ margin: 0, fontFamily: SANS, fontWeight: 800, color: TEXT_MUTED, ...questionType("x".repeat(150), phone) }}>
            Your first question will appear here.
          </h1>
        )}
        <div aria-live="polite" style={SR}>{announce}</div>

        {ended ? (atLimit ? endNote : null) : (
          <>
            <label htmlFor="ob-tx-answer" style={SR}>Your answer</label>
            <textarea id="ob-tx-answer" ref={textRef} className="ob-tx-text"
              value={waiting ? last.content : draft}
              onChange={(e) => { if (!waiting) setDraft(e.target.value); }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
              }}
              placeholder={PLACEHOLDER}
              readOnly={streaming || waiting || finishing || qIndex < 0}
              aria-describedby={phone ? undefined : "ob-tx-keys"}
              rows={4}
              style={{
                display: "block", width: "100%", boxSizing: "border-box", resize: "none", background: WHITE, color: TEXT,
                fontFamily: SANS, fontWeight: 500, letterSpacing: "-0.005em", lineHeight: 1.6,
                ...(phone
                  ? { flex: "none", height: 168, minHeight: 0, marginTop: 22, padding: "16px 18px", borderRadius: PHONE_BOX_RADIUS, fontSize: "1.12rem" }
                  : { flex: "1 1 auto", minHeight: 176, maxHeight: Math.max(176, 300 - (problem ? errH : 0)), marginTop: 38, padding: "24px 28px", borderRadius: BOX_RADIUS, fontSize: "1.42rem" }),
              }}
            />
          </>
        )}
        {problemRow}
      </div>

      <div style={{
        display: "flex", alignItems: "center", gap: 12,
        ...(phone ? { paddingTop: 14, marginTop: 14 } : { paddingTop: 18, borderTop: `1px solid ${HAIR}` }),
      }}>
        {phone ? (
          <span style={{ fontFamily: SANS, fontWeight: 500, fontSize: "0.92rem", color: TEXT_MUTED }}>
            {ended ? `${exchanges} of ${MAX_EXCHANGES} answered` : SUB_B}
          </span>
        ) : ended ? null : (
          <span id="ob-tx-keys" style={{
            display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontFamily: SANS, fontWeight: 500,
            fontSize: "0.92rem", color: TEXT_MUTED,
          }}>
            <Kbd>Enter</Kbd> to send<span style={{ width: 4 }} /><Kbd>Shift</Kbd><Kbd>Enter</Kbd> for a new line
          </span>
        )}
        {stoppedEmpty ? (onBack && (
          <button type="button" onClick={onBack} className={`ob-tx-primary ${FOCUS_CLASS}`}
            style={{ ...primaryPill, marginLeft: "auto", minHeight: 52, padding: phone ? "0 24px 0 20px" : "0 28px 0 24px", fontSize: "1rem" }}>
            <ArrowGlyph size={18} style={{ transform: "rotate(180deg)" }} />Back to the choices
          </button>
        )) : !phone && (
          <button type="button" onClick={finish} disabled={wrapDisabled}
            title={exchanges === 0 ? WRAP_TITLE_EMPTY : WRAP_TITLE}
            className={`${ended ? "ob-tx-primary" : "ob-tx-quiet"} ${FOCUS_CLASS}`}
            style={ended
              ? { ...primaryPill, marginLeft: "auto", minHeight: 52, padding: "0 26px 0 28px", fontSize: "1rem" }
              : {
                  marginLeft: "auto", minHeight: 50, padding: "0 20px", border: 0, borderRadius: PILL, fontFamily: SANS, fontWeight: 600, fontSize: "0.92rem", whiteSpace: "nowrap",
                }}>
            {ended ? <>See what we found<ArrowGlyph size={18} /></> : "I'm done, wrap up"}
          </button>
        )}
        {(!ended || phone) && !stoppedEmpty && (
          ended ? (
            <button type="button" onClick={finish} disabled={wrapDisabled} className={`ob-tx-primary ${FOCUS_CLASS}`}
              style={{ ...primaryPill, marginLeft: "auto", minHeight: 52, padding: "0 22px 0 24px", fontSize: "1rem" }}>
              See what we found<ArrowGlyph size={18} />
            </button>
          ) : (
            <button type="button" onClick={submit} disabled={sendDisabled} className={`ob-tx-primary ${FOCUS_CLASS}`}
              style={{ ...primaryPill, marginLeft: phone ? "auto" : 0, minHeight: 52, padding: "0 26px 0 28px", fontSize: "1rem" }}>
              Send<ArrowGlyph size={18} />
            </button>
          )
        )}
      </div>
    </section>
  );

  // The "now" row closing the timeline.
  let nowLine;
  if (streaming) nowLine = <>Question {qNumber} <span style={{ fontWeight: 500, color: TEXT_MUTED }}>on its way</span></>;
  else if (ended) nowLine = atLimit
    ? <>All {MAX_EXCHANGES} answered</>
    : <>Ready to wrap up</>;
  else if (waiting) nowLine = <>Question {asked + 1} <span style={{ fontWeight: 500, color: TEXT_MUTED }}>didn't come through</span></>;
  else nowLine = <>Question {qNumber} <span style={{ fontWeight: 500, color: TEXT_MUTED }}>waiting for your answer</span></>;

  const ticks = Array.from({ length: MAX_EXCHANGES }, (_, i) => {
    const on = i < exchanges;
    const now = i === exchanges && !streaming && !ended;
    return (
      <i key={i} style={{
        height: 6, borderRadius: PILL, transition: `background .4s ${EASE}`,
        background: on ? (low ? AMBER_EDGE : ink.accent) : now ? `rgba(${A},0.35)` : "rgba(20, 20, 19, 0.09)",
      }} />
    );
  });

  const side = (
    <aside aria-label="The conversation so far" style={{
      display: "flex", flexDirection: "column", minHeight: 0, minWidth: 0, background: WHITE, border: `1px solid ${HAIR}`,
      borderRadius: phone ? 24 : SIDE_RADIUS, padding: phone ? "20px 18px 16px" : "26px 24px 22px",
      boxShadow: `0 1px 2px rgba(20,20,19,0.04), 0 14px 44px rgba(${A},0.07)`,
    }}>
      <h2 style={{
        margin: 0, fontFamily: SANS, fontWeight: 800, fontSize: phone ? "1.25rem" : "1.42rem", lineHeight: 1.2,
        letterSpacing: "-0.022em", color: TEXT, textWrap: "balance",
      }}>
        {TITLE}
      </h2>
      <p style={{ margin: "8px 0 0", fontFamily: SANS, fontWeight: 500, fontSize: "0.95rem", lineHeight: 1.55, color: TEXT_MUTED }}>
        {phone ? SUB_A : `${SUB_A} ${SUB_B}`}
      </p>

      {!phone && (
        <div style={{
          display: "flex", alignItems: "center", gap: 14, marginTop: 18, paddingBottom: 20, borderBottom: `1px solid ${HAIR}`,
        }}>
          <span style={{
            flex: "none", fontFamily: SANS, fontWeight: 600, fontSize: "0.95rem", whiteSpace: "nowrap",
            color: low ? AMBER_TEXT : TEXT_MUTED,
          }}>
            <b style={{ fontWeight: 800, color: low ? AMBER_TEXT : TEXT }}>{exchanges}</b> of {MAX_EXCHANGES} answers{low ? `, ${left} left` : ""}
          </span>
          <span aria-hidden="true" style={{ flex: 1, display: "grid", gridTemplateColumns: `repeat(${MAX_EXCHANGES}, 1fr)`, gap: 4 }}>
            {ticks}
          </span>
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", margin: phone ? "16px 2px 6px" : "18px 2px 6px" }}>
        <h3 style={{ margin: 0, fontFamily: SANS, fontWeight: 700, fontSize: "1.02rem", color: TEXT }}>So far</h3>
        {pairs.length >= 2 && (
          <button type="button" onClick={toggleAll} className={`ob-tx-link ${FOCUS_CLASS}`} style={{
            border: 0, background: "none", minHeight: 44, padding: "0 6px", margin: "-10px -6px", borderRadius: 8,
            fontFamily: SANS, fontWeight: 600, fontSize: "0.92rem", color: ink.text,
          }}>
            {allOpen ? "Fold up" : "Open all"}
          </button>
        )}
      </div>

      <ol ref={tlRef} className="ob-tx-tl" onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)} style={{
        position: "relative", listStyle: "none", margin: "0 -10px", padding: "4px 10px 6px",
        ...(phone ? { flex: "none", overflow: "visible" } : { flex: 1, minHeight: 0, overflowY: "auto" }),
        ...(scrolled && !phone ? {
          WebkitMaskImage: "linear-gradient(to bottom, transparent 0, #000 18px)",
          maskImage: "linear-gradient(to bottom, transparent 0, #000 18px)",
        } : null),
      }}>
        {pairs.length === 0 ? (
          <li>
            <p style={{
              margin: "2px 2px 0", fontFamily: SANS, fontWeight: 500, fontSize: "0.95rem", lineHeight: 1.55, color: TEXT_MUTED,
              textWrap: "pretty",
            }}>
              {EMPTY_LINE}
            </p>
          </li>
        ) : (
          <>
            <AnimatePresence initial={false}>
              {pairs.map((p) => {
                const expanded = open.has(p.key);
                return (
                  <motion.li key={p.key} data-pair="" className="ob-tx-li"
                    initial={reduce ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.6, ease: EASE_ARR }}>
                    <span className="ob-tx-dot" />
                    <button type="button" aria-expanded={expanded} onClick={() => togglePair(p.key)}
                      className={`ob-tx-pair ${FOCUS_CLASS}`} style={{
                        display: "block", textAlign: "left", border: 0, padding: "9px 12px 11px",
                        margin: "0 0 4px -12px", width: "calc(100% + 12px)", borderRadius: PAIR_RADIUS, fontFamily: SANS,
                      }}>
                      <span className="ob-tx-clamp1" style={{ fontWeight: 600, fontSize: "0.92rem", lineHeight: 1.5, color: TEXT_MUTED }}>
                        {p.q}
                      </span>
                      <span className="ob-tx-clamp2 ob-tx-a" style={{
                        marginTop: 3, fontWeight: 600, fontSize: "1rem", lineHeight: 1.5, color: TEXT, whiteSpace: "pre-line",
                      }}>
                        {p.a}
                      </span>
                    </button>
                  </motion.li>
                );
              })}
            </AnimatePresence>
            <li className="ob-tx-li ob-tx-now">
              <span className="ob-tx-dot" />
              <div style={{ padding: "10px 0 4px", fontFamily: SANS, fontWeight: 700, fontSize: "0.98rem", color: ink.text }}>
                {nowLine}
              </div>
            </li>
          </>
        )}
      </ol>

      {listed.length > 0 && (
        <details className="ob-tx-list" open={listOpen}
          onToggle={(e) => { const o = e.currentTarget.open; if (o !== listOpen) { listTouchedRef.current = true; setListOpen(o); } }}
          style={{ marginTop: 10, borderTop: `1px solid ${HAIR}` }}>
          <summary className={FOCUS_CLASS} style={{
            display: "flex", alignItems: "center", gap: 10, minHeight: 48, borderRadius: 12,
            fontFamily: SANS, fontWeight: 600, fontSize: "0.95rem", color: TEXT_MUTED,
          }}>
            <span style={{ color: ink.text, display: "flex", flex: "none" }}><Glyph kind="lines" size={18} /></span>
            <span>Your list: {listSummary(actItems.length, awdItems.length)}</span>
            <span style={{ marginLeft: "auto", color: TEXT_MUTED, display: "flex" }}><Chevron /></span>
          </summary>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, padding: "2px 0 12px" }}>
            {listed.map((name, i) => (
              <span key={`${name}-${i}`} style={{
                display: "inline-flex", alignItems: "center", minHeight: 34, padding: "0 14px", borderRadius: PILL,
                background: `rgba(${A},0.06)`, border: `1px solid rgba(${A},0.18)`, color: ink.onSoft,
                fontFamily: SANS, fontWeight: 600, fontSize: "0.92rem", lineHeight: 1.3, maxWidth: "100%", overflowWrap: "anywhere",
              }}>
                {name}
              </span>
            ))}
          </div>
        </details>
      )}
    </aside>
  );

  return (
    <div className="ob-tx-root" style={{
      flex: "1 1 auto", width: "100%", minWidth: 0, display: "flex", flexDirection: "column", background: GROUND, fontFamily: SANS, color: TEXT, overflowX: "clip",
      ...ringVar(ink), "--ob-tx-a": A, "--ob-tx-ink": ink.text, "--ob-tx-accent": ink.accent,
    }}>
      <div style={{
        width: "100%", maxWidth: 1296, margin: "0 auto", boxSizing: "border-box", display: "flex", flexDirection: "column",
        flex: "1 1 auto",
        padding: phone ? "12px 16px 28px" : compact ? "18px 24px 22px" : "22px 40px 26px",
      }}>
        <header style={{
          display: "flex", alignItems: "center", gap: 10, height: phone ? 44 : 46, marginBottom: phone ? 10 : 18,
          padding: phone ? 0 : "0 4px",
        }}>
          <img src="/favicon.png" alt="" width={phone ? 30 : 34} height={phone ? 30 : 34}
            style={{ width: phone ? 30 : 34, height: phone ? 30 : 34, borderRadius: "50%", display: "block" }} />
          <span style={{ fontFamily: SANS, fontWeight: 700, fontSize: phone ? "1.15rem" : "1.2rem", letterSpacing: "-0.03em", color: ink.text }}>
            mentorable
          </span>
          {phone && (
            <>
              <span style={{
                marginLeft: "auto", display: "inline-flex", alignItems: "baseline", gap: 5, height: 34, lineHeight: "34px",
                padding: "0 13px", borderRadius: PILL, background: WHITE, border: `1px solid ${HAIR}`, fontFamily: SANS,
                fontWeight: 600, fontSize: "0.92rem", color: low ? AMBER_TEXT : TEXT_MUTED, whiteSpace: "nowrap",
              }}>
                <b style={{ fontWeight: 800, color: low ? AMBER_TEXT : TEXT }}>{exchanges}</b> of {MAX_EXCHANGES}
                <span style={SR}> answers</span>
              </span>
              {!ended && <button type="button" onClick={finish} disabled={wrapDisabled}
                title={exchanges === 0 ? WRAP_TITLE_EMPTY : WRAP_TITLE}
                className={`ob-tx-topwrap ${FOCUS_CLASS}`} style={{
                  display: "inline-flex", alignItems: "center", minHeight: 44, padding: "0 12px", marginRight: -8, border: 0,
                  borderRadius: PILL, fontFamily: SANS, fontWeight: 700, fontSize: "0.95rem",
                }}>
                Wrap up
              </button>}
            </>
          )}
        </header>

        <main style={phone ? { display: "flex", flexDirection: "column", gap: 14 } : {
          display: "grid", gridTemplateColumns: `minmax(0, 1fr) ${compact ? COMPACT_SIDE_W : SIDE_W}px`,
          // The window takes what the page leaves, 600 to 860px (it was a fixed clamp on 100vh, which a
          // wrapper's padding pushed past the window). A zero basis, so a long timeline never grows it.
          gridTemplateRows: "minmax(0, 1fr)", gap: 22, flex: "1 1 0px", minHeight: 600, maxHeight: 860,
        }}>
          {stage}
          {side}
        </main>
      </div>
    </div>
  );
}
