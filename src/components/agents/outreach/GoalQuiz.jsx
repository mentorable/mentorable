import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowGlyph, Glyph } from "../Icons.jsx";
import Mascot from "../Mascot.jsx";
import {
  FOCUS_CLASS, RADIUS, SANS, TEXT, TEXT_MID, TEXT_MUTED, WHITE, ringVar, useAgentInk,
} from "../agentUi.js";
import { Button, Counter, SR_ONLY } from "./flowUi.jsx";
import { GOAL_MAX, GOAL_MIN } from "./options.js";
import { useIsMobile } from "../../../hooks/useIsMobile.js";

// "Help me figure it out": the question card. A few taps turn into a goal
// sentence for the goal box, written here in code (no model call, nothing
// searched, nothing spent). "Use this goal" fills the box and the student
// still presses Find people themselves.
//
// A centred card over a dimmed page, one question at a time: who, what for,
// what field, where, and (for an organisation) who there gets the email.
// A modal dialog: focus stays inside, Escape closes, and focus goes back to
// the link that opened it, or to the goal box after "Use this goal". Tab,
// Enter and the arrow keys all work; no key hints are shown.
//
// The answers live with the caller (WhoStep), so closing and reopening keeps
// them. They also set the ask above the goal box, where they say one, and, for
// an organisation, the person or inbox toggle on the Pick step.

export const FIELD_MAX = 80;
export const PLACE_MAX = 60;

const WHO = [
  { key: "lab", label: "A professor or lab", icon: "flask" },
  { key: "startup", label: "A startup", icon: "rocket" },
  { key: "company", label: "A company", icon: "building" },
  { key: "nonprofit", label: "A nonprofit or organization", icon: "heart" },
  { key: "local", label: "A local business", icon: "shop" },
  { key: "pro", label: "A professional in a field", icon: "person" },
];
/** The kinds of place where the student can choose a person or the team inbox. */
const ORGS = new Set(["startup", "company", "nonprofit", "local"]);

const HOPE = [
  { key: "research", label: "A research opportunity", icon: "search", ask: "research" },
  { key: "internship", label: "An internship or summer job", icon: "case", ask: "shadow" },
  { key: "chat", label: "A short chat to learn about their work", icon: "chat", ask: "call" },
  { key: "advice", label: "Advice or mentorship", icon: "compass", ask: "call" },
  { key: "unsure", label: "I'm not sure yet", icon: "question", ask: null },
];

// `pre`: how the field reads in front of a noun ("an environmental nonprofit").
const FIELDS = [
  { label: "Biology", pre: "biology" },
  { label: "Computer science", pre: "computer science" },
  { label: "Engineering", pre: "engineering" },
  { label: "Medicine and health", pre: "medical" },
  { label: "Environment", pre: "environmental" },
  { label: "Business", pre: "business" },
  { label: "Psychology", pre: "psychology" },
  { label: "Art and design", pre: "art and design" },
  { label: "Law and policy", pre: "law and policy" },
  { label: "Education", pre: "education" },
];

const WHERE = [
  { key: "near", label: "Near me", icon: "pin", hint: "Close enough to visit" },
  { key: "state", label: "Anywhere in my state", icon: "map", hint: "Within a drive or a train ride" },
  { key: "anywhere", label: "Anywhere", icon: "globe", hint: "Remote is fine" },
];

const REACH = [
  { key: "person", label: "A specific person", icon: "person", hint: "Someone named who works there" },
  { key: "inbox", label: "Their team inbox", icon: "inbox", hint: "A shared address on their own site" },
  { key: "suggest", label: "Let Beaker suggest", icon: "sparkle", hint: "Beaker picks for each place and says why" },
];

export const EMPTY_ANSWERS = { who: null, hope: null, field: "", fieldUnsure: false, where: null, place: "", reach: null };

// ── The sentence ─────────────────────────────────────────────────────────────

const an = (word) => (/^[aeiou]/i.test(word) ? "an" : "a");
const tidy = (s) => String(s || "").replace(/\s+/g, " ").trim().replace(/[.,;:!?]+$/, "");

/** The field as the student gave it: { pre, topic }, or null when unsure. */
function fieldOf(a) {
  if (a.fieldUnsure) return null;
  const typed = tidy(a.field).slice(0, FIELD_MAX);
  if (!typed) return null;
  const chip = FIELDS.find((f) => f.label.toLowerCase() === typed.toLowerCase());
  if (chip) return { pre: chip.pre, topic: chip.label.toLowerCase(), short: true };
  // A typed field reads well in front of the noun only while it is short.
  const words = typed.split(" ").length;
  return { pre: typed, topic: typed, short: words <= 4 };
}

function whoPhrase(a) {
  const f = fieldOf(a);
  const before = (noun) => {
    if (!f) return `${an(noun)} ${noun}`;
    if (f.short) return `${an(f.pre)} ${f.pre} ${noun}`;
    return `${an(noun)} ${noun} working in ${f.topic}`;
  };
  switch (a.who) {
    case "lab": return before("professor or lab");
    case "startup": return before("startup");
    case "company": return before("company");
    case "nonprofit": return before("nonprofit or organization");
    case "local": return f ? (f.short ? `a local ${f.pre} business` : `a local business working in ${f.topic}`) : "a local business";
    case "pro": return f ? `a professional in ${f.topic}` : "a working professional";
    default: return f ? `someone working in ${f.topic}` : "someone";
  }
}

// The page reads no profile, so a place comes only from what the student types.
function wherePhrase(a) {
  const place = tidy(a.place).slice(0, PLACE_MAX);
  // "Near me" with no town typed says nothing: Beaker has no location to read.
  if (a.where === "near") return place ? `near ${place}` : "";
  if (a.where === "state") return place ? `in ${place}` : "in my state";
  if (a.where === "anywhere") return a.who === "local" ? "" : "anywhere, including remote";
  return "";
}

const HOPE_PHRASE = {
  research: "who might offer a research opportunity to a high school student",
  internship: "who might have an internship or summer job for a high school student",
  chat: "who would be open to a short chat with a high school student about their work",
  advice: "who could give a high school student advice or mentorship",
  unsure: "who would be open to hearing from a high school student",
};

/** The goal sentence, built from the answers in code. */
export function goalFrom(a) {
  const where = wherePhrase(a);
  const hope = HOPE_PHRASE[a.hope] || HOPE_PHRASE.unsure;
  const text = `${whoPhrase(a)}${where ? ` ${where},` : ""} ${hope}.`;
  return (text.charAt(0).toUpperCase() + text.slice(1)).slice(0, GOAL_MAX);
}

/** The ask these answers point to ("call", "shadow", "research"), or null. */
export const askFrom = (a) => HOPE.find((h) => h.key === a.hope)?.ask || null;

/** The answer to "What are you hoping for?" an ask already gives, so the card
 *  opens with it picked. An answer that means the same ask stays. */
export const withAsk = (a, ask) => (!ask || askFrom(a) === ask ? a : { ...a, hope: HOPE.find((h) => h.ask === ask)?.key || a.hope });

/** The Pick step's default for an organisation: "person", "inbox", or null
 *  (Beaker's own suggestion). */
export const reachFrom = (a) => (ORGS.has(a.who) && (a.reach === "person" || a.reach === "inbox") ? a.reach : null);

const stepsFor = (a) => ["who", "hope", "field", "where", ...(ORGS.has(a.who) ? ["reach"] : []), "goal"];

// ── Look ─────────────────────────────────────────────────────────────────────

const PAPER = "#fffdf8";
const PAPER_EDGE = "#e9e0d2";
const INK_LINE = "#d9d0c2";
// A faint paper grain, low enough that text on it stays as crisp as on white.
const GRAIN = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 0.45 0 0 0 0 0.36 0 0 0 0 0.24 0 0 0 0.05 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`;

const TILE_CLASS = "gq-tile";
const CHIP_CLASS = "gq-chip";
const FIELD_CLASS = "gq-field";
const QUIZ_CSS = `
.${TILE_CLASS} { transition: border-color 0.15s, box-shadow 0.15s, transform 0.15s, background-color 0.15s; }
.${TILE_CLASS}:hover { border-color: #cdbfa9; box-shadow: 0 1px 0 rgba(80,60,30,0.08), 0 6px 14px rgba(80,60,30,0.09); }
.${TILE_CLASS}:has(input:checked):hover { border-color: var(--gq-on); }
.${TILE_CLASS}:has(input:focus-visible) { outline: 3px solid var(--ag-ring, #1d4ed8); outline-offset: 2px; }
.${CHIP_CLASS} { transition: border-color 0.15s, background-color 0.15s; }
.${CHIP_CLASS}:hover { border-color: #b9ab95; }
.${FIELD_CLASS}:focus { outline: 3px solid var(--ag-ring, #1d4ed8); outline-offset: 1px; }
.${FIELD_CLASS}::placeholder { color: ${TEXT_MUTED}; opacity: 1; }
@media (prefers-reduced-motion: reduce) { .${TILE_CLASS}, .${CHIP_CLASS} { transition: none; } }
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-goal-quiz]")) {
  const el = document.createElement("style");
  el.dataset.goalQuiz = "";
  el.textContent = QUIZ_CSS;
  document.head.appendChild(el);
}

// The few marks the shared glyph set does not have, in the same line style.
const EXTRA = {
  building: "M5 21V4.8a.8.8 0 0 1 .8-.8h8.4a.8.8 0 0 1 .8.8V21M15 9.5h3.2a.8.8 0 0 1 .8.8V21M3 21h18M8.5 8h3M8.5 12h3M8.5 16h3",
  heart: "M12 19.5s-7-4.3-7-9.6A3.9 3.9 0 0 1 12 7.6a3.9 3.9 0 0 1 7 2.3c0 5.3-7 9.6-7 9.6z",
  shop: "M4.5 10.5V20h15v-9.5M3.5 9.6 5.2 4h13.6l1.7 5.6a2.7 2.7 0 0 1-5.4.4 2.7 2.7 0 0 1-5.4 0 2.7 2.7 0 0 1-5.4 0zM10 20v-5h4v5",
  case: "M4 8h16v11H4zM9 8V5.5h6V8M4 13h16",
  pin: "M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11zM12 12.3a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6z",
  map: "M9 4.5 3.5 6.5v13L9 17.5l6 2 5.5-2v-13L15 6.5zM9 4.5v13M15 6.5v13",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.5 12h17M12 3c2.6 2.8 2.6 15.2 0 18M12 3c-2.6 2.8-2.6 15.2 0 18",
  inbox: "M3.5 13.5 6 5h12l2.5 8.5V19h-17zM3.5 13.5H9a3 3 0 0 0 6 0h5.5",
};

function Icon({ kind, size = 22 }) {
  if (!EXTRA[kind]) return <Glyph kind={kind} size={size} />;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"
      style={{ display: "block", flexShrink: 0 }}>
      <path d={EXTRA[kind]} />
    </svg>
  );
}

/** A faint cancellation mark in the card's corner: the one postal flourish. */
function Postmark() {
  return (
    <svg aria-hidden="true" focusable="false" width="150" height="76" viewBox="0 0 150 76"
      style={{ position: "absolute", top: 8, right: 58, pointerEvents: "none", opacity: 0.6 }}>
      <g fill="none" stroke="#dccfbb" strokeWidth="1.6">
        <circle cx="38" cy="38" r="27" />
        <circle cx="38" cy="38" r="20" />
        <path d="M72 24c8-5 15 5 23 0s15-5 23 0 15 5 23 0M72 38c8-5 15 5 23 0s15-5 23 0 15 5 23 0M72 52c8-5 15 5 23 0s15-5 23 0 15 5 23 0" />
      </g>
      <g fill="#d3c5ae">
        <rect x="27" y="35" width="22" height="2" rx="1" />
        <rect x="31" y="40" width="14" height="2" rx="1" />
      </g>
    </svg>
  );
}

const FOCUSABLE = [
  "a[href]", "button:not([disabled])", "textarea:not([disabled])", "input:not([disabled])",
  "select:not([disabled])", "[tabindex]:not([tabindex='-1'])",
].join(",");

// ── Pieces ───────────────────────────────────────────────────────────────────

/** One answer: a radio dressed as a big paper tile. `row`: icon beside the
 *  words; otherwise the icon sits on top. */
function Tile({ name, option, on, onPick, row }) {
  const ink = useAgentInk();
  return (
    <label className={TILE_CLASS}
      style={{ position: "relative", display: "flex", flexDirection: row ? "row" : "column",
        alignItems: row ? "center" : "flex-start", gap: row ? 14 : 12, minHeight: row ? 60 : 112, minWidth: 0,
        padding: row ? "10px 44px 10px 14px" : "16px 16px 14px", boxSizing: "border-box", cursor: "pointer",
        borderRadius: RADIUS.control + 2, background: on ? ink.softer : WHITE,
        border: `2px solid ${on ? ink.ring : PAPER_EDGE}`, "--gq-on": ink.ring,
        boxShadow: on ? "0 1px 0 rgba(80,60,30,0.06)" : "0 1px 0 rgba(80,60,30,0.07), 0 2px 6px rgba(80,60,30,0.05)" }}>
      <input type="radio" name={name} value={option.key} checked={on} onChange={() => onPick(option.key)}
        style={SR_ONLY} />
      <span aria-hidden="true" style={{ display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
        width: 42, height: 42, borderRadius: 12, background: on ? ink.soft : "#f6f1e8",
        color: on ? ink.onSoft : TEXT_MID }}>
        <Icon kind={option.icon} />
      </span>
      <span style={{ minWidth: 0 }}>
        <span style={{ display: "block", fontFamily: SANS, fontWeight: 700, fontSize: "1.02rem", color: TEXT,
          lineHeight: 1.35 }}>
          {option.label}
        </span>
        {option.hint && (
          <span style={{ display: "block", marginTop: 3, fontFamily: SANS, fontWeight: 500, fontSize: "0.92rem",
            color: TEXT_MUTED, lineHeight: 1.45 }}>
            {option.hint}
          </span>
        )}
      </span>
      <span aria-hidden="true" style={{ position: "absolute", top: row ? "50%" : 12, right: 12,
        transform: row ? "translateY(-50%)" : undefined, width: 22, height: 22, borderRadius: 99, boxSizing: "border-box",
        display: "flex", alignItems: "center", justifyContent: "center",
        background: on ? ink.button.bg : "transparent", color: ink.button.fg,
        border: on ? "none" : `2px solid ${INK_LINE}` }}>
        {on && <Glyph kind="check" size={14} />}
      </span>
    </label>
  );
}

function Tiles({ name, options, value, onPick, labelledBy, columns, row }) {
  return (
    <div role="radiogroup" aria-labelledby={labelledBy}
      style={{ display: "grid", gridTemplateColumns: columns, gap: 10 }}>
      {options.map((o) => (
        <Tile key={o.key} name={name} option={o} on={value === o.key} onPick={onPick} row={row} />
      ))}
    </div>
  );
}

function Dots({ count, at }) {
  const ink = useAgentInk();
  const reduce = useReducedMotion();
  return (
    <div aria-hidden="true" style={{ display: "flex", alignItems: "center", gap: 7 }}>
      {Array.from({ length: count }, (_, i) => {
        const done = i < at;
        const now = i === at;
        return (
          <span key={i} style={{ height: 9, width: now ? 26 : 9, borderRadius: 99, boxSizing: "border-box",
            background: done || now ? ink.button.bg : "transparent",
            border: done || now ? "none" : `2px solid #c8bca9`,
            opacity: done ? 0.55 : 1, transition: reduce ? "none" : "width 0.2s" }} />
        );
      })}
    </div>
  );
}

function FieldChips({ answers, onAnswers }) {
  const ink = useAgentInk();
  const typed = tidy(answers.field).toLowerCase();
  const chip = (key, label, on, onClick, quiet = false) => (
    <button key={key} type="button" className={`${FOCUS_CLASS} ${CHIP_CLASS}`} aria-pressed={on} onClick={onClick}
      style={{ minHeight: 44, padding: "8px 15px", borderRadius: RADIUS.pill, cursor: "pointer", boxSizing: "border-box",
        fontFamily: SANS, fontSize: "0.97rem", fontWeight: 700, lineHeight: 1.2,
        color: on ? ink.onSoft : TEXT_MID, background: on ? ink.soft : quiet ? "transparent" : WHITE,
        border: on ? `2px solid ${ink.ring}` : `1.5px ${quiet ? "dashed" : "solid"} ${quiet ? "#b9ab95" : PAPER_EDGE}`,
        display: "inline-flex", alignItems: "center", gap: 6 }}>
      {on && <Glyph kind="check" size={14} />}
      {label}
    </button>
  );
  return (
    <div role="group" aria-label="Broad fields" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
      {FIELDS.map((f) => {
        const on = !answers.fieldUnsure && typed === f.label.toLowerCase();
        return chip(f.label, f.label, on, () => onAnswers({ field: on ? "" : f.label, fieldUnsure: false }));
      })}
      {chip("unsure", "I'm not sure yet", answers.fieldUnsure,
        () => onAnswers({ fieldUnsure: !answers.fieldUnsure, field: "" }), true)}
    </div>
  );
}

// ── The card ─────────────────────────────────────────────────────────────────

/**
 * answers / onAnswers(patch): the quiz's answers (EMPTY_ANSWERS's shape),
 * kept by the caller. onUse({ goal, ask, reach }): "Use this goal".
 * onClose(): Escape, the close button or the backdrop. goalField: a ref to
 * the goal box, where focus goes after "Use this goal".
 */
export default function GoalQuiz({ answers, onAnswers, onUse, onClose, goalField }) {
  const ink = useAgentInk();
  const reduce = useReducedMotion();
  const phone = useIsMobile(640);
  const panel = useRef(null);
  const body = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const returnTo = useRef(null);      // set to the goal box by "Use this goal"

  const steps = stepsFor(answers);
  const [at, setAt] = useState(0);
  const [dir, setDir] = useState(1);
  const [nudge, setNudge] = useState("");
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState("");
  const step = steps[Math.min(at, steps.length - 1)];
  const questions = steps.length - 1;
  const qNo = Math.min(at, questions - 1) + 1;

  // Focus in on open, back to the opener (or the goal box) on close. The
  // opener is read on the first render: the first question's ref moves focus
  // into the card before any effect runs.
  const [opener] = useState(() => (typeof document !== "undefined" ? document.activeElement : null));
  useEffect(() => {
    return () => {
      const to = returnTo.current || opener;
      if (to && document.contains(to)) to.focus?.({ preventScroll: false });
    };
  }, [opener]);

  // Escape closes; Tab stays inside the card.
  useEffect(() => {
    const onKey = (e) => {
      const el = panel.current;
      if (!el) return;
      if (e.key === "Escape") { e.stopPropagation(); closeRef.current?.(); return; }
      if (e.key !== "Tab") return;
      const items = [...el.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null || n === document.activeElement);
      if (!items.length) { e.preventDefault(); el.focus(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      const inside = el.contains(document.activeElement);
      if (!inside || (e.shiftKey && (document.activeElement === first || document.activeElement === el))) {
        e.preventDefault();
        (inside ? last : first).focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Each question: back to its top, and focus on its answer (the chosen tile,
  // else the first; the box on the typed steps), so the question is read out
  // with it. Run from the incoming question's own ref, once it has mounted:
  // AnimatePresence keeps the old question until its exit ends, and focusing
  // inside that one would drop focus to the page when it unmounts.
  const stepRef = useCallback((el) => {
    if (!el) return;
    if (body.current) body.current.scrollTop = 0;
    const target = el.querySelector("input[type=radio]:checked") || el.querySelector("input[type=radio]")
      || el.querySelector("textarea, input");
    target?.focus?.({ preventScroll: true });
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  const answered = {
    who: !!answers.who, hope: !!answers.hope, field: answers.fieldUnsure || !!tidy(answers.field),
    where: !!answers.where, reach: !!answers.reach, goal: true,
  }[step];

  const go = (to) => {
    setNudge("");
    setDir(to > at ? 1 : -1);
    if (steps[to] === "goal") { setDraft(goalFrom(answers)); setDraftError(""); }
    setAt(to);
  };

  const next = () => {
    if (step === "goal") { use(); return; }
    if (!answered) {
      setNudge(step === "field" ? "Type a field, tap one, or choose I'm not sure yet." : "Pick one to go on.");
      return;
    }
    go(Math.min(at + 1, steps.length - 1));
  };
  const back = () => { if (at > 0) go(at - 1); };

  const use = () => {
    const goal = draft.replace(/\s+/g, " ").trim();
    if (goal.length < GOAL_MIN) { setDraftError(`Keep at least ${GOAL_MIN} characters, so Beaker knows what to look for.`); return; }
    if (goal.length > GOAL_MAX) { setDraftError(`Keep it under ${GOAL_MAX} characters.`); return; }
    returnTo.current = goalField?.current || null;
    onUse?.({ goal, ask: askFrom(answers), reach: reachFrom(answers) });
  };

  const pick = (key) => (value) => { setNudge(""); onAnswers({ [key]: value }); };

  // stopPropagation: React sends a submit up the component tree, and the
  // caller may sit inside a form of its own.
  const onSubmit = (e) => { e.preventDefault(); e.stopPropagation(); next(); };
  const onKeyDown = (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    const t = e.target;
    if (t.type === "radio" || t.tagName === "TEXTAREA") { e.preventDefault(); next(); }
  };

  const headingId = "gq-q";
  const sr = step === "goal" ? "Last step. " : `Question ${qNo} of ${questions}. `;
  const wide = phone ? "1fr" : "repeat(3, minmax(0, 1fr))";
  const twoUp = phone ? "repeat(2, minmax(0, 1fr))" : "repeat(3, minmax(0, 1fr))";

  const question = (children, hint) => (
    <div style={{ marginBottom: 18 }}>
      <h3 id={headingId} style={{ margin: 0, fontFamily: SANS, fontWeight: 800, color: TEXT, letterSpacing: "-0.02em",
        fontSize: phone ? "1.45rem" : "1.7rem", lineHeight: 1.2 }}>
        <span style={SR_ONLY}>{sr}</span>{children}
      </h3>
      {hint && (
        <p style={{ margin: "6px 0 0", fontFamily: SANS, fontSize: "1rem", color: TEXT_MUTED, lineHeight: 1.5 }}>{hint}</p>
      )}
    </div>
  );

  const content = {
    who: (
      <>
        {question("Who would you like to reach?", "Pick the kind of place. Beaker finds the real people.")}
        <Tiles name="gq-who" options={WHO} value={answers.who} onPick={pick("who")} labelledBy={headingId} columns={twoUp} />
      </>
    ),
    hope: (
      <>
        {question("What are you hoping for?", "This sets what your emails ask for.")}
        <Tiles name="gq-hope" options={HOPE} value={answers.hope} onPick={pick("hope")} labelledBy={headingId}
          columns="1fr" row />
      </>
    ),
    field: (
      <>
        {question("What field or topic?", "Type your own, or tap a broad one.")}
        <input className={FIELD_CLASS} aria-labelledby={headingId} aria-describedby="gq-field-count"
          value={answers.field} maxLength={FIELD_MAX} autoComplete="off"
          placeholder="Marine biology, robotics, public health"
          onChange={(e) => { setNudge(""); onAnswers({ field: e.target.value, fieldUnsure: false }); }}
          style={{ width: "100%", boxSizing: "border-box", minHeight: 52, padding: "12px 14px", fontFamily: SANS,
            fontSize: "1.08rem", fontWeight: 600, color: TEXT, background: WHITE, borderRadius: RADIUS.control,
            border: `1.5px solid ${PAPER_EDGE}`, boxShadow: "0 1px 0 rgba(80,60,30,0.06) inset" }} />
        <div style={{ display: "flex", justifyContent: "flex-end", margin: "4px 0 14px" }}>
          <Counter id="gq-field-count" n={answers.field.length} max={FIELD_MAX} />
        </div>
        <FieldChips answers={answers} onAnswers={(p) => { setNudge(""); onAnswers(p); }} />
      </>
    ),
    where: (
      <>
        {question("Where should they be?")}
        <Tiles name="gq-where" options={WHERE} value={answers.where} onPick={pick("where")} labelledBy={headingId}
          columns={wide} row={phone} />
        {(answers.where === "near" || answers.where === "state") && (
          <div style={{ marginTop: 16 }}>
            <label htmlFor="gq-place" style={{ display: "block", fontFamily: SANS, fontWeight: 700, fontSize: "1rem",
              color: TEXT, marginBottom: 2 }}>
              {answers.where === "near" ? "Your town or city" : "Your state"}
              <span style={{ fontWeight: 600, color: TEXT_MUTED }}> (optional)</span>
            </label>
            <p id="gq-place-hint" style={{ margin: "0 0 8px", fontFamily: SANS, fontSize: "0.93rem", color: TEXT_MUTED,
              lineHeight: 1.5 }}>
              So Beaker knows where to look.
            </p>
            <input id="gq-place" className={FIELD_CLASS} aria-describedby="gq-place-hint" value={answers.place}
              maxLength={PLACE_MAX} autoComplete="off"
              placeholder={answers.where === "near" ? "Tampa, Florida" : "Florida"}
              onChange={(e) => onAnswers({ place: e.target.value })}
              style={{ width: "100%", maxWidth: 360, boxSizing: "border-box", minHeight: 48, padding: "11px 14px",
                fontFamily: SANS, fontSize: "1.02rem", fontWeight: 600, color: TEXT, background: WHITE,
                borderRadius: RADIUS.control, border: `1.5px solid ${PAPER_EDGE}` }} />
          </div>
        )}
      </>
    ),
    reach: (
      <>
        {question("Who there should get your email?", "For each place on your list. You can switch any of them when you pick.")}
        <Tiles name="gq-reach" options={REACH} value={answers.reach} onPick={pick("reach")} labelledBy={headingId}
          columns={wide} row={phone} />
      </>
    ),
    goal: (
      <>
        {question("Here's your goal",
          "Change anything you like. It goes in your goal box, and nothing is searched until you press Find people.")}
        <div style={{ position: "relative" }}>
          <textarea className={FIELD_CLASS} aria-labelledby={headingId}
            aria-describedby={`gq-goal-count${draftError ? " gq-goal-error" : ""}`} aria-invalid={!!draftError}
            value={draft} maxLength={GOAL_MAX} rows={phone ? 5 : 4}
            onChange={(e) => { setDraft(e.target.value); setDraftError(""); }}
            style={{ display: "block", width: "100%", boxSizing: "border-box", resize: "vertical", minHeight: 132,
              padding: "6px 16px 8px 52px", fontFamily: SANS, fontSize: "1.12rem", fontWeight: 600, color: TEXT,
              lineHeight: "32px", borderRadius: RADIUS.control, border: `1.5px solid ${PAPER_EDGE}`,
              // Writing paper: a margin rule and faint lines under each line of text.
              backgroundColor: WHITE,
              backgroundImage: "linear-gradient(90deg, transparent 37px, #e8b0a4 37px, #e8b0a4 38.5px, transparent 38.5px), repeating-linear-gradient(180deg, transparent 0, transparent 30px, #d6e1ee 30px, #d6e1ee 31px, transparent 31px, transparent 32px)",
              backgroundSize: "100% 100%, 100% 32px", backgroundRepeat: "no-repeat, repeat",
              backgroundAttachment: "local" }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginTop: 6 }}>
          <span id="gq-goal-error" role={draftError ? "alert" : undefined}
            style={{ fontFamily: SANS, fontSize: "0.95rem", fontWeight: 700, color: "#b42318", lineHeight: 1.45 }}>
            {draftError}
          </span>
          <Counter id="gq-goal-count" n={draft.length} max={GOAL_MAX} />
        </div>
      </>
    ),
  }[step];

  const from = reduce ? { opacity: 0 } : { opacity: 0, y: 18, scale: 0.98 };
  const to = reduce ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: reduce ? 0 : 0.18 }} onClick={() => onClose?.()}
      style={{ position: "fixed", inset: 0, zIndex: 420, background: "rgba(28,24,18,0.52)", display: "flex",
        // Anchored near the top, so the card grows downward from question to
        // question instead of jumping around the middle of the screen.
        alignItems: "flex-start", justifyContent: "center", boxSizing: "border-box",
        padding: phone ? "max(12px, 4vh) 12px 12px" : "max(24px, 11vh) 1.5rem 1.5rem",
        ...ringVar(ink) }}>
      <motion.div ref={panel} role="dialog" aria-modal="true" aria-labelledby="gq-title" tabIndex={-1}
        initial={from} animate={to} exit={from}
        transition={reduce ? { duration: 0 } : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        onClick={(e) => e.stopPropagation()}
        style={{ position: "relative", width: "100%", maxWidth: 660,
          maxHeight: phone ? "calc(100vh - max(12px, 4vh) - 12px)" : "calc(100vh - max(24px, 11vh) - 1.5rem)",
          display: "flex", flexDirection: "column", outline: "none", boxSizing: "border-box", fontFamily: SANS,
          color: TEXT, borderRadius: RADIUS.dialog + 2, overflow: "hidden",
          background: `${GRAIN}, ${PAPER}`, border: `1px solid ${PAPER_EDGE}`,
          boxShadow: "0 2px 0 rgba(255,255,255,0.7) inset, 0 30px 70px rgba(20,14,6,0.32), 0 6px 18px rgba(20,14,6,0.14)" }}>
        <form onSubmit={onSubmit} onKeyDown={onKeyDown} noValidate
          style={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}>
          {!phone && <Postmark />}
          <header style={{ position: "relative", display: "flex", alignItems: "center", gap: 12,
            padding: phone ? "12px 10px 0 16px" : "16px 14px 0 24px" }}>
            <span aria-hidden="true" style={{ display: "flex", flexShrink: 0, width: 40, height: 40, borderRadius: 10,
              background: "#f3ecdf", border: `1px solid ${PAPER_EDGE}`, alignItems: "center", justifyContent: "center",
              overflow: "hidden" }}>
              <Mascot state="idle" size={34} title="" animate={false} />
            </span>
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 7 }}>
              <h2 id="gq-title" style={{ margin: 0, fontFamily: SANS, fontWeight: 800, fontSize: "0.98rem",
                color: TEXT_MID, lineHeight: 1.2 }}>
                Help me figure it out
              </h2>
              <Dots count={questions} at={step === "goal" ? questions : at} />
            </div>
            <button type="button" className={FOCUS_CLASS} onClick={() => onClose?.()} aria-label="Close"
              style={{ flexShrink: 0, width: 44, height: 44, border: "none", background: "none", cursor: "pointer",
                color: TEXT_MID, borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Glyph kind="close" size={20} />
            </button>
          </header>

          <div ref={body} style={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden",
            padding: phone ? "18px 16px 18px" : "22px 24px 22px" }}>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={step} ref={stepRef}
                initial={reduce ? false : { opacity: 0, x: dir * 22 }} animate={{ opacity: 1, x: 0 }}
                exit={reduce ? { opacity: 1 } : { opacity: 0, x: dir * -22 }}
                transition={{ duration: reduce ? 0 : 0.16, ease: "easeOut" }}>
                {content}
              </motion.div>
            </AnimatePresence>
          </div>

          <footer style={{ flexShrink: 0, padding: phone ? "10px 16px 14px" : "14px 24px 18px",
            borderTop: `1.5px dashed ${INK_LINE}`, background: "rgba(250,245,236,0.85)" }}>
            <p aria-live="polite" style={{ margin: nudge ? "0 0 8px" : 0, fontFamily: SANS, fontSize: "0.95rem",
              fontWeight: 700, color: TEXT_MID, lineHeight: 1.4, textAlign: "right" }}>
              {nudge}
            </p>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              {at > 0 ? (
                <Button kind="quiet" onClick={back} style={{ marginLeft: -8 }}>
                  <ArrowGlyph size={16} style={{ transform: "scaleX(-1)" }} />
                  Back
                </Button>
              ) : <span />}
              <Button kind="primary" type="submit" style={{ minWidth: phone ? 0 : 168 }}>
                {step === "goal" ? "Use this goal" : "Continue"}
                <ArrowGlyph size={16} />
              </Button>
            </div>
          </footer>
        </form>
      </motion.div>
    </motion.div>
  );
}
