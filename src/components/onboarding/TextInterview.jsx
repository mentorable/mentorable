import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { sectionsFromRecord } from "./RecordPanel.jsx";
import {
  AMBER_BG, AMBER_TEXT, DANGER, FOCUS_CLASS, SANS, TEXT, TEXT_MUTED, WHITE, ringVar, useIntakeInk,
} from "./intakeTheme.js";
import { AMBER_EDGE, AMBER_LINE, DANGER_BG, DANGER_LINE } from "../ui/tokens.js";
import { hexToRgbString } from "../../lib/theme.js";
import { ArrowGlyph, Glyph } from "../ui/Icons.jsx";
import { streamInterview } from "./text/interviewStream.js";

// ─── The typed interview: a plain chat ───────────────────────────────────────
// The advisor's questions come in as bubbles on the left, the student's answers
// sit on the right, and the answer box stays at the bottom of one white window,
// the way any messaging app works. A slim panel beside it keeps the title, the
// answer count against the cap, the student's own list, and the wrap-up button.
// On a phone the window comes first and the panel follows below.
//
// The behaviour is the old interview's, unchanged: the server writes each
// question (POST /onboarding/interview, streamed), 12 answers is the cap, and
// the transcript handed to onFinish keeps its "Interviewer:" / "Student:" lines.

// The interviewer is prompted to wrap by ~9 exchanges; this is the hard stop.
const MAX_EXCHANGES = 12;
const LOW_AT = 3;   // answers left at which the count turns amber

const GROUND = "#f4f1ea";            // the form's warm paper, so the flow reads as one
const HAIR = "rgba(20, 20, 19, 0.07)";
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const STAGE_RADIUS = 28;
const PHONE_STAGE_RADIUS = 24;
const SIDE_RADIUS = 26;
const BOX_RADIUS = 22;
const PHONE_BOX_RADIUS = 18;
const PILL = 999;
const SIDE_W = 372;
const COMPACT_SIDE_W = 340;

const TITLE = "Tell us more about what you do";
const SUB_A = "Quick questions about the activities and awards you listed.";
const SUB_B = "Short answers are fine.";
const PLACEHOLDER = "Type your answer…";
const WRAP_TITLE_EMPTY = "Answer at least one question first";
const WRAP_TITLE = "We'll write it up, and you can check it before anything is saved";
const BOX_GROUND = "#f4f3ef";

const SR = {
  position: "absolute", width: 1, height: 1, margin: -1, padding: 0, overflow: "hidden",
  clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0,
};

// States, placeholders, keyframes and the timeline's thread: what cannot be
// inline. Accent colours come in through --ob-tx-a ("r,g,b"), --ob-tx-ink (the
// readable accent) and --ob-tx-accent (the raw accent), set on the root.
const TX_CSS = `
.ob-tx-box { background: ${BOX_GROUND}; border: 1.5px solid transparent; transition: border-color .2s, box-shadow .2s, background-color .2s; }
.ob-tx-box:focus-within { background: ${WHITE}; border-color: var(--ob-tx-ink); box-shadow: 0 0 0 4px rgba(var(--ob-tx-a), 0.14); }
.ob-tx-text { border: 0; outline: none; background: transparent; resize: none; }
.ob-tx-text::placeholder { color: ${TEXT_MUTED}; font-weight: 500; opacity: 1; }
.ob-tx-text[readonly] { opacity: 0.62; cursor: default; }
/* index.css pins phone fields to 16px against iOS zoom; this one is larger, which zoom allows too. */
@media (max-width: 768px) { .ob-tx-root .ob-tx-text { font-size: 1.06rem !important; } }
.ob-tx-msg { animation: ob-tx-in .45s ${EASE} both; }
@keyframes ob-tx-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
.ob-tx-caret { display: inline-block; width: 2px; height: 0.95em; margin-left: 3px; vertical-align: -0.12em; border-radius: 2px;
  background: var(--ob-tx-accent); animation: ob-tx-blink 1s steps(2, start) infinite; }
@keyframes ob-tx-blink { to { visibility: hidden; } }
.ob-tx-dots i { display: inline-block; width: 7px; height: 7px; margin: 0 2px; border-radius: 50%; background: var(--ob-tx-accent); opacity: 0.35;
  animation: ob-tx-dot 1.2s ease-in-out infinite; }
.ob-tx-dots i:nth-child(2) { animation-delay: .18s; }
.ob-tx-dots i:nth-child(3) { animation-delay: .36s; }
@keyframes ob-tx-dot { 40% { opacity: 1; transform: translateY(-3px); } }
.ob-tx-primary { cursor: pointer; box-shadow: 0 6px 24px rgba(var(--ob-tx-a), 0.35); transition: transform .25s ${EASE}, box-shadow .25s ${EASE}, background .3s; }
.ob-tx-primary:hover:not(:disabled) { transform: scale(1.04); box-shadow: 0 14px 40px rgba(var(--ob-tx-a), 0.45); }
.ob-tx-primary:active:not(:disabled) { transform: scale(0.97); }
.ob-tx-primary:disabled { opacity: 0.5; cursor: not-allowed; box-shadow: none; }
.ob-tx-send { cursor: pointer; transition: transform .2s ${EASE}, background .2s, color .2s, opacity .2s; }
.ob-tx-send:hover:not(:disabled) { transform: scale(1.06); }
.ob-tx-send:active:not(:disabled) { transform: scale(0.96); }
.ob-tx-send:disabled { cursor: default; }
.ob-tx-quiet { cursor: pointer; background: transparent; color: ${TEXT_MUTED}; transition: background .2s, color .2s; }
.ob-tx-quiet:hover:not(:disabled) { background: rgba(var(--ob-tx-a), 0.06); color: var(--ob-tx-ink); }
.ob-tx-quiet:disabled { opacity: 0.5; cursor: not-allowed; }
.ob-tx-topwrap { color: var(--ob-tx-ink); background: none; cursor: pointer; }
.ob-tx-topwrap:disabled { color: ${TEXT_MUTED}; opacity: 0.6; cursor: not-allowed; }
.ob-tx-retry { cursor: pointer; background: ${WHITE}; transition: background .2s; }
.ob-tx-retry:hover:not(:disabled) { background: rgba(255, 255, 255, 0.6); }
.ob-tx-retry:disabled { opacity: 0.5; cursor: not-allowed; }
.ob-tx-log { scrollbar-width: thin; }
.ob-tx-list > summary { list-style: none; cursor: pointer; }
.ob-tx-list > summary::-webkit-details-marker { display: none; }
.ob-tx-chev { transition: transform .25s ${EASE}; }
.ob-tx-list[open] .ob-tx-chev { transform: rotate(180deg); }
@media (prefers-reduced-motion: reduce) {
  .ob-tx-root *, .ob-tx-root *::before, .ob-tx-root *::after { transition: none !important; }
  .ob-tx-msg, .ob-tx-caret, .ob-tx-dots i { animation: none; }
  .ob-tx-primary:hover:not(:disabled), .ob-tx-primary:active:not(:disabled), .ob-tx-send:hover:not(:disabled), .ob-tx-send:active:not(:disabled) { transform: none; }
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

/** "6 activities, 3 awards", leaving out a kind with none. */
function listSummary(nAct, nAwd) {
  const parts = [];
  if (nAct) parts.push(`${nAct} ${nAct === 1 ? "activity" : "activities"}`);
  if (nAwd) parts.push(`${nAwd} ${nAwd === 1 ? "award" : "awards"}`);
  return parts.join(", ");
}

/** One message in the chat. The advisor's sit on the left with the avatar, the
 *  student's on the right in the accent. While a reply streams, the bubble shows
 *  three dots until the first word, then the words with a caret after the last. */
function Bubble({ role, text, streaming, phone, ink, A }) {
  const mine = role === "user";
  const imgSize = phone ? 30 : 36;
  const body = (text || "").split(/\n\s*\n+/).map((x) => x.trim()).filter(Boolean);
  return (
    <div className="ob-tx-msg" style={{
      display: "flex", alignItems: "flex-end", gap: phone ? 9 : 12, justifyContent: mine ? "flex-end" : "flex-start",
    }}>
      {!mine && (
        <img src="/favicon.png" alt="" width={imgSize} height={imgSize}
          style={{ width: imgSize, height: imgSize, borderRadius: "50%", flex: "none", display: "block" }} />
      )}
      <div style={{
        maxWidth: mine ? (phone ? "84%" : "74%") : (phone ? "84%" : "78%"), minWidth: 0, boxSizing: "border-box",
        padding: phone ? "12px 16px" : "15px 22px", fontFamily: SANS, fontWeight: 500, letterSpacing: "-0.005em",
        fontSize: phone ? "1.04rem" : "1.18rem", lineHeight: 1.5, overflowWrap: "anywhere",
        ...(mine
          ? { background: ink.button.bg, color: ink.button.fg, borderRadius: phone ? "20px 20px 6px 20px" : "24px 24px 8px 24px", whiteSpace: "pre-line" }
          : { background: `rgba(${A},0.07)`, color: TEXT, borderRadius: phone ? "20px 20px 20px 6px" : "24px 24px 24px 8px" }),
      }}>
        {body.length === 0 && streaming ? (
          <span className="ob-tx-dots" aria-hidden="true"><i /><i /><i /></span>
        ) : body.map((para, i) => (
          <span key={i} style={{ display: "block", marginTop: i ? "0.6em" : 0 }}>
            {para}
            {streaming && i === body.length - 1 && <span className="ob-tx-caret" aria-hidden="true" />}
          </span>
        ))}
      </div>
    </div>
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
  const [listOpen, setListOpen] = useState(() => !(initialMessages || []).some((m) => m.role === "user"));

  const messagesRef = useRef(messages);
  const lastHistoryRef = useRef([]);   // what to resend if a request drops
  const streamRef = useRef(stream);
  const startedRef = useRef(false);
  const finishedRef = useRef(false);
  const listTouchedRef = useRef(false);
  const textRef = useRef(null);
  const logRef = useRef(null);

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
  const shown = messages.filter((m, i) => m.content.trim() || (streaming && i === messages.length - 1));
  let qIndex = -1;
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "assistant") { qIndex = i; break; }
  const qNumber = Math.max(1, messages.slice(0, qIndex + 1).filter((m) => m.role === "assistant").length);

  const sections = record ? sectionsFromRecord(record) : [];
  const actItems = (sections.find((s) => s.key === "activities")?.items || []).map((it) => (typeof it === "string" ? it : it.text));
  const awdItems = (sections.find((s) => s.key === "awards")?.items || []).map((it) => (typeof it === "string" ? it : it.text));
  const listed = [...actItems, ...awdItems].filter(Boolean);

  // Keep the newest message in view: the log scrolls itself, never the page.
  useLayoutEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, problem, ended, phone]);

  // The box grows with what is typed, up to a few lines.
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, phone ? 120 : 148)}px`;
  }, [draft, phone, ended]);

  const wrapDisabled = streaming || exchanges === 0 || finishing;
  const sendDisabled = !draft.trim() || streaming || ended || finishing || waiting;

  // ── Pieces ─────────────────────────────────────────────────────────────────
  const primaryPill = {
    border: 0, borderRadius: PILL, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8,
    whiteSpace: "nowrap", fontFamily: SANS, fontWeight: 600, background: ink.button.bg, color: ink.button.fg,
  };

  const problemText = stoppedEmpty
    ? `You've used up the typed interview, so there's nothing to write up from it.${onBack ? " You can go back and choose another way." : ""}`
    : problem?.text;
  const problemRow = problem && (
    <div role={problem.tone === "error" ? "alert" : "status"} style={{
      display: "flex", alignItems: "center", gap: 14, flexWrap: phone ? "wrap" : "nowrap",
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
    <div className="ob-tx-msg" style={{
      padding: phone ? "16px 18px" : "20px 24px", borderRadius: phone ? PHONE_BOX_RADIUS : BOX_RADIUS,
      background: `rgba(${A},0.05)`, border: `1.5px solid rgba(${A},0.12)`, display: "flex", alignItems: "center", gap: 16,
    }}>
      <span style={{ color: ink.text, flex: "none", display: "flex" }}><Glyph kind="checkCircle" size={phone ? 24 : 28} /></span>
      <span>
        <span style={{ display: "block", fontFamily: SANS, fontWeight: 700, fontSize: phone ? "1.05rem" : "1.2rem", color: TEXT, lineHeight: 1.3 }}>
          That's everything we need.
        </span>
        <span style={{ display: "block", marginTop: 4, fontFamily: SANS, fontWeight: 500, fontSize: "0.95rem", color: TEXT_MUTED, lineHeight: 1.5 }}>
          When you're ready, we'll write up your record for you to check.
        </span>
      </span>
    </div>
  );

  const stage = (
    <section aria-label="The conversation" style={{
      position: "relative", display: "flex", flexDirection: "column", minHeight: 0, minWidth: 0, background: WHITE,
      borderRadius: phone ? PHONE_STAGE_RADIUS : STAGE_RADIUS,
      ...(phone ? { height: "calc(100dvh - 88px)", minHeight: 440 } : null),
      boxShadow: `inset 0 1px 0 rgba(255,255,255,0.9), 0 0 0 1px rgba(${A},0.06), 0 2px 4px rgba(20,20,19,0.04), 0 18px 44px -12px rgba(${A},0.16)`,
    }}>
      <div style={{
        display: "flex", alignItems: "center", gap: 12, minHeight: 44, flex: "none",
        padding: phone ? "14px 18px 12px" : "20px 32px 16px", borderBottom: `1px solid ${HAIR}`,
      }}>
        <img src="/favicon.png" alt="" width={phone ? 32 : 38} height={phone ? 32 : 38}
          style={{ width: phone ? 32 : 38, height: phone ? 32 : 38, borderRadius: "50%", display: "block", flex: "none" }} />
        <span style={{ fontFamily: SANS, fontWeight: 700, fontSize: "1.02rem", letterSpacing: "-0.01em", color: TEXT }}>Mentorable</span>
        <span style={{
          display: "inline-flex", alignItems: "center", height: 32, padding: "0 13px", borderRadius: PILL,
          background: `rgba(${A},0.07)`, color: ink.onSoft, fontFamily: SANS, fontWeight: 700, fontSize: "0.92rem", whiteSpace: "nowrap",
        }}>
          {atLimit && !streaming ? "Finished" : stopped ? "Limit reached" : `Question ${qNumber}`}
        </span>
      </div>

      <div ref={logRef} role="log" aria-live="polite" aria-label="Messages" className="ob-tx-log" style={{
        flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column", gap: phone ? 14 : 18,
        padding: phone ? "18px 16px" : "28px 32px",
      }}>
        {shown.length === 0 && !problem && (
          <Bubble role="assistant" text="" streaming phone={phone} ink={ink} A={A} />
        )}
        {shown.map((m, i) => (
          <Bubble key={i} role={m.role} text={m.content} streaming={streaming && i === shown.length - 1 && m.role === "assistant"}
            phone={phone} ink={ink} A={A} />
        ))}
        {atLimit && endNote}
        {problemRow}
      </div>

      <div style={{ flex: "none", padding: phone ? "10px 14px 14px" : "14px 28px 24px" }}>
        {ended ? (
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            {stoppedEmpty ? (onBack && (
              <button type="button" onClick={onBack} className={`ob-tx-primary ${FOCUS_CLASS}`}
                style={{ ...primaryPill, minHeight: 52, padding: "0 28px 0 24px", fontSize: "1rem" }}>
                <ArrowGlyph size={18} style={{ transform: "rotate(180deg)" }} />Back to the choices
              </button>
            )) : (
              <button type="button" onClick={finish} disabled={wrapDisabled} className={`ob-tx-primary ${FOCUS_CLASS}`}
                style={{ ...primaryPill, minHeight: 52, padding: "0 22px 0 24px", fontSize: "1rem" }}>
                See what we found<ArrowGlyph size={18} />
              </button>
            )}
          </div>
        ) : (
          <>
            <label htmlFor="ob-tx-answer" style={SR}>Your answer</label>
            <div className="ob-tx-box" style={{
              display: "flex", alignItems: "flex-end", gap: 12,
              padding: phone ? "8px 8px 8px 16px" : "10px 10px 10px 24px", borderRadius: phone ? PHONE_BOX_RADIUS : BOX_RADIUS,
            }}>
              <textarea id="ob-tx-answer" ref={textRef} className="ob-tx-text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
                }}
                placeholder={PLACEHOLDER}
                readOnly={streaming || waiting || finishing || qIndex < 0}
                aria-describedby={phone ? undefined : "ob-tx-keys"}
                rows={1}
                style={{
                  flex: 1, minWidth: 0, boxSizing: "border-box", color: TEXT, fontFamily: SANS, fontWeight: 500,
                  letterSpacing: "-0.005em", lineHeight: 1.5, margin: 0,
                  padding: phone ? "9px 0" : "10px 0", fontSize: phone ? "1.06rem" : "1.18rem", maxHeight: phone ? 120 : 148,
                }}
              />
              <button type="button" onClick={submit} disabled={sendDisabled} aria-label="Send" className={`ob-tx-send ${FOCUS_CLASS}`}
                style={{
                  flex: "none", width: phone ? 44 : 46, height: phone ? 44 : 46, border: 0, borderRadius: "50%", display: "grid", placeItems: "center",
                  background: sendDisabled ? WHITE : ink.button.bg, color: sendDisabled ? ink.text : ink.button.fg,
                  opacity: sendDisabled ? 0.85 : 1,
                }}>
                <Glyph kind="arrowUp" size={20} />
              </button>
            </div>
            <p id="ob-tx-keys" style={{
              margin: "10px 6px 0", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontFamily: SANS, fontWeight: 500,
              fontSize: "0.92rem", color: TEXT_MUTED,
            }}>
              {phone ? SUB_B : <><Kbd>Enter</Kbd> to send<span style={{ width: 4 }} /><Kbd>Shift</Kbd><Kbd>Enter</Kbd> for a new line</>}
            </p>
          </>
        )}
      </div>
    </section>
  );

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
    <aside aria-label="About this interview" style={{
      display: "flex", flexDirection: "column", minHeight: 0, minWidth: 0, background: WHITE, border: `1px solid ${HAIR}`,
      borderRadius: phone ? 24 : SIDE_RADIUS, padding: phone ? "20px 18px 16px" : "26px 24px 22px", alignSelf: "start",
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

      {listed.length > 0 && (
        <details className="ob-tx-list" open={listOpen}
          onToggle={(e) => { const o = e.currentTarget.open; if (o !== listOpen) { listTouchedRef.current = true; setListOpen(o); } }}
          style={{ marginTop: phone ? 14 : 8, borderBottom: phone ? undefined : `1px solid ${HAIR}` }}>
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

      {!phone && !ended && (
        <button type="button" onClick={finish} disabled={wrapDisabled}
          title={exchanges === 0 ? WRAP_TITLE_EMPTY : WRAP_TITLE}
          className={`ob-tx-quiet ${FOCUS_CLASS}`}
          style={{
            marginTop: 14, minHeight: 50, padding: "0 20px", border: 0, borderRadius: PILL, fontFamily: SANS, fontWeight: 600,
            fontSize: "0.95rem", whiteSpace: "nowrap", alignSelf: "flex-start",
          }}>
          I'm done, wrap up
        </button>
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
          // The window takes what the page leaves, 600 to 860px. A zero basis, so a long chat never grows it.
          gridTemplateRows: "minmax(0, 1fr)", gap: 22, flex: "1 1 0px", minHeight: 600, maxHeight: 860,
        }}>
          {stage}
          {side}
        </main>
      </div>
    </div>
  );
}
