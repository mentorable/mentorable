import { useState, useEffect, useRef, useCallback } from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import {
  FOCUS_CLASS, SANS, TEXT, TEXT_MUTED, WHITE, ringVar, useIntakeInk,
} from "./intakeTheme.js";
import { Glyph, ArrowGlyph } from "../ui/Icons.jsx";
import Spinner from "../common/Spinner.jsx";
import { useIsMobile } from "../../hooks/useIsMobile.js";
import { contrastRatio, darken, hexToRgbString } from "../../lib/theme.js";

// The five-step form, "Rail and tiles": a rail of five stations down the left
// (across the top on a phone), each step's questions as a grid of white tiles
// on warm paper, and one bar along the bottom with Back, where the student is,
// and Continue. The look is the owner's pick from the onboarding mock-ups
// (.claude/mockups/onboarding-options/sets/form/d.html); the contract it keeps
// is .claude/ONBOARDING_REDESIGN_SPEC.md, section 3.

const GPA_SCALES = [
  { value: "4.0",      label: "4.0 scale" },
  { value: "5.0",      label: "5.0 scale" },
  { value: "100",      label: "100 point" },
  { value: "other",    label: "Other" },
  { value: "not_used", label: "My school doesn't use GPA" },
];

// The order the level pills show in. The values are the ones saveIntakeForm reads.
const COURSE_LEVELS = [
  { value: "regular",         label: "Regular" },
  { value: "honors",          label: "Honors" },
  { value: "ap",              label: "AP" },
  { value: "ib",              label: "IB" },
  { value: "dual_enrollment", label: "Dual enrollment" },
];

const TESTS = [
  { value: "sat",  label: "SAT" },
  { value: "act",  label: "ACT" },
  { value: "none", label: "Not yet" },
];

const GPA_OUT_OF = { "4.0": "out of 4.0", "5.0": "out of 5.0", "100": "out of 100" };

const currentYear = new Date().getFullYear();
const GRAD_YEARS = Array.from({ length: 6 }, (_, i) => currentYear + i);
const GRADES = [9, 10, 11, 12];

// ─── Tokens (this file's own; section 2 of the spec) ─────────────────────────
const FORM_GROUND = "#f4f1ea";
const FORM_ROW = "#f8f6f1";

/** The added rows' fill: the accent taken darker than the Continue button,
 *  until white text on it reads at 7:1 (amber and sky need more darkening). */
function rowFill(accent) {
  let amt = 0.38;
  let c = darken(accent, amt);
  while (contrastRatio("#ffffff", c) < 7 && amt < 0.8) { amt += 0.05; c = darken(accent, amt); }
  return c;
}
const HAIR = "rgba(20,20,19,0.07)";
const EASE = [0.22, 1, 0.36, 1];
const EASE_CSS = "cubic-bezier(0.22, 1, 0.36, 1)";
const RAIL_W = 272;
const BENTO_H = "clamp(548px, calc(100vh - 324px), 620px)";
const R_RAIL = 26, R_TILE = 24, R_INPUT = 14, R_BIG = 18, R_ROW = 14;
const TODO_TILE = "#f3f0e9";
const TODO_ICON = "#77736b";
const SR = {
  position: "absolute", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden",
  clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0,
};
const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/**
 * Split whatever the student typed or pasted into separate items.
 *
 * This is the fix for the most confusing thing about the first version: with an
 * Enter-only input, typing "debate, robotics, track" produced one nonsense entry.
 * Now commas and newlines split, so the natural mistake just works.
 */
function splitEntries(raw) {
  return String(raw || "")
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * What a list holds once the text still sitting in its box is counted. A student
 * who types an entry and goes straight to Continue has still told us about it, so
 * Add is a shortcut and never a requirement. Each returns `items` untouched
 * when the box is empty.
 */
function addNames(items, draft, max) {
  const merged = [...items];
  for (const e of splitEntries(draft)) {
    if (max != null && merged.length >= max) break;
    if (!merged.some((i) => i.toLowerCase() === e.toLowerCase())) merged.push(e);
  }
  return merged;
}
const addCourses = (items, draft) => [...items, ...splitEntries(draft).map((name) => ({ name, level: null }))];
const addAps = (items, draft) => [...items, ...splitEntries(draft).map((subject) => ({ subject, score: null }))];

// What each box feeds: the field it fills and how its text joins the list.
const DRAFT_FIELDS = {
  courses:    (items, draft) => addCourses(items, draft),
  aps:        (items, draft) => addAps(items, draft),
  activities: (items, draft) => addNames(items, draft, 15),
  awards:     (items, draft) => addNames(items, draft, 15),
  majors:     (items, draft) => addNames(items, draft, 6),
  colleges:   (items, draft) => addNames(items, draft, 20),
};

function withDrafts(values, drafts) {
  const patch = {};
  for (const [field, join] of Object.entries(DRAFT_FIELDS)) {
    if (splitEntries(drafts[field]).length) patch[field] = join(values[field] || [], drafts[field]);
  }
  return { ...values, ...patch };
}

/** Keys that survive a removal: a name, plus which copy of it this is (courses
 *  and AP exams may repeat a name; the other lists cannot). */
function rowKeys(labels) {
  const seen = {};
  return labels.map((l) => {
    const k = String(l).toLowerCase();
    seen[k] = (seen[k] || 0) + 1;
    return `${k}#${seen[k]}`;
  });
}

/** A media query as state (matchMedia plus a change listener). */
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

// ─── The stylesheet: only what cannot be inline (states, placeholders, keyframes) ─
// Colours come from CSS variables the root sets from the student's accent:
// --ob-f-a (the accent as "r,g,b"), --ob-f-accent, --ob-f-text (readable on
// white) and --ob-f-btn (a fill that white reads on).
const FORM_CSS = `
.ob-f-input { width: 100%; background: #fff; color: ${TEXT}; border: 1.5px solid rgba(var(--ob-f-a), 0.18); font-family: ${SANS}; box-sizing: border-box; transition: border-color .2s, box-shadow .2s; }
.ob-f-input:focus { outline: none; border-color: var(--ob-f-accent); box-shadow: 0 0 0 4px rgba(var(--ob-f-a), 0.14); }
.ob-f-input::placeholder { color: #8f8a82; font-weight: 400; letter-spacing: 0; opacity: 1; }
.ob-f-input:disabled { cursor: not-allowed; }
@media (max-width: 768px) { input.ob-f-input { font-size: var(--ob-f-fs) !important; } }
.ob-f-pill { background: #fff; color: ${TEXT_MUTED}; border: 1.5px solid rgba(var(--ob-f-a), 0.18); cursor: pointer; transition: all .2s ${EASE_CSS}; }
.ob-f-pill:hover:not([aria-pressed="true"]) { border-color: var(--ob-f-accent); color: var(--ob-f-text); }
.ob-f-pill[aria-pressed="true"] { background: var(--ob-f-btn); border-color: var(--ob-f-btn); color: #fff; box-shadow: none; }
.ob-f-station { background: none; cursor: pointer; transition: background .2s, color .2s; }
.ob-f-station:disabled { cursor: default; }
.ob-f-station:hover:not(:disabled):not([aria-current]) { background: rgba(20,20,19,0.04); }
.ob-f-row { background: var(--ob-f-row); color: #fff; border: 1.5px solid #141413; transition: background .18s, border-color .18s, box-shadow .18s; }
.ob-f-course:hover, .ob-f-course:focus-within { box-shadow: inset 0 0 0 999px rgba(255,255,255,0.07); }
.ob-f-x { background: none; color: #fff; cursor: pointer; transition: background .15s, color .15s; }
.ob-f-x:hover { background: rgba(255,255,255,0.16); color: #fff; }
.ob-f-row .ob-f-seg-pill { color: rgba(255,255,255,0.82); }
.ob-f-row .ob-f-seg:hover:not([aria-pressed="true"]) .ob-f-seg-pill { background: rgba(255,255,255,0.16); color: #fff; }
.ob-f-row .ob-f-seg[aria-pressed="true"] .ob-f-seg-pill { background: #fff; color: var(--ob-f-row); }
.ob-f-seg { flex: none; height: 44px; padding: 0; border: 0; background: none; cursor: pointer; display: inline-flex; align-items: center; font-family: ${SANS}; max-width: 170px; transition: max-width .26s ${EASE_CSS}, opacity .2s; }
.ob-f-seg-pill { display: inline-flex; align-items: center; justify-content: center; height: 34px; min-width: 46px; padding: 0 11px; border-radius: 999px; font-weight: 600; font-size: 0.9rem; color: ${TEXT_MUTED}; white-space: nowrap; transition: background .18s, color .18s, box-shadow .18s, padding .26s ${EASE_CSS}, min-width .26s ${EASE_CSS}; }
.ob-f-seg:hover:not([aria-pressed="true"]) .ob-f-seg-pill { background: rgba(var(--ob-f-a), 0.10); color: var(--ob-f-text); }
.ob-f-seg[aria-pressed="true"] .ob-f-seg-pill { background: var(--ob-f-btn); color: #fff; }
.ob-f-seg:focus-visible { outline: none; }
.ob-f-seg:focus-visible .ob-f-seg-pill { outline: 3px solid var(--ag-ring, #1d4ed8); outline-offset: 1px; }
.ob-f-score-big .ob-f-seg-pill { height: 44px; min-width: 44px; }
.ob-f-unset { display: none; }
.ob-f-course:not(:hover):not(:focus-within) .ob-f-lv .ob-f-seg[aria-pressed="false"] { max-width: 0; opacity: 0; overflow: hidden; }
.ob-f-course:not(:hover):not(:focus-within) .ob-f-lv .ob-f-seg[aria-pressed="false"] .ob-f-seg-pill { min-width: 0; padding: 0; }
.ob-f-course:not(:hover):not(:focus-within) .ob-f-lv.is-unset .ob-f-unset { display: inline-flex; }
.ob-f-select { cursor: pointer; transition: border-color .2s; }
.ob-f-select:focus-visible { outline: 3px solid var(--ag-ring, #1d4ed8); outline-offset: 2px; }
.ob-f-add { cursor: pointer; transition: background .2s, color .2s, box-shadow .2s, transform .2s ${EASE_CSS}; }
.ob-f-add:disabled { cursor: not-allowed; }
.ob-f-add:not(:disabled):hover { transform: scale(1.04); }
.ob-f-primary { cursor: pointer; transition: transform .25s ${EASE_CSS}, box-shadow .25s ${EASE_CSS}, background .3s; }
.ob-f-primary:not(:disabled):hover { transform: scale(1.03); box-shadow: 0 3px 10px rgba(var(--ob-f-a), 0.22); }
.ob-f-primary:not(:disabled):active { transform: scale(0.97); }
.ob-f-primary:disabled { opacity: 0.5; cursor: not-allowed; box-shadow: none; }
.ob-f-quiet { background: transparent; color: ${TEXT_MUTED}; cursor: pointer; transition: background .2s, color .2s; }
.ob-f-quiet:hover:not(:disabled) { background: rgba(var(--ob-f-a), 0.06); color: var(--ob-f-text); }
.ob-f-quiet:disabled { opacity: 0.5; cursor: not-allowed; }
.ob-f-title:focus { outline: none; }
html.ob-still .ob-f-input, html.ob-still .ob-f-pill, html.ob-still .ob-f-seg, html.ob-still .ob-f-seg-pill, html.ob-still .ob-f-add, html.ob-still .ob-f-primary { transition: none; }
@media (prefers-reduced-motion: reduce) {
  .ob-f-input, .ob-f-pill, .ob-f-station, .ob-f-seg, .ob-f-seg-pill, .ob-f-add, .ob-f-primary, .ob-f-quiet, .ob-f-row { transition: none; }
  .ob-f-add:not(:disabled):hover, .ob-f-primary:not(:disabled):hover, .ob-f-primary:not(:disabled):active { transform: none; }
}
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-ob-form]")) {
  const el = document.createElement("style");
  el.dataset.obForm = "";
  el.textContent = FORM_CSS;
  document.head.appendChild(el);
}

// ─── The draft in localStorage ──────────────────────────────────────────────

/**
 * Autosave to localStorage so an accidental refresh mid-form doesn't wipe
 * everything the student has typed.
 *
 * Deliberately local rather than a per-keystroke DB write: this is a draft,
 * not a record, and the real save happens once on submit. Keyed by user id so
 * a shared browser never restores someone else's answers.
 */
const DRAFT_PREFIX = "mentorable_intake_form:";

export function draftKey(userId) {
  return `${DRAFT_PREFIX}${userId || "anon"}`;
}

function loadDraft(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;   // private mode, cleared storage, or corrupt JSON
  }
}

export function clearDraft(userId) {
  try { localStorage.removeItem(draftKey(userId)); } catch { /* nothing to do */ }
}

export const EMPTY_INTAKE = {
  fullName: "", graduationYear: null, gradeLevel: null, state: "",
  gpaUnweighted: "", gpaWeighted: "", gpaScale: null,
  testType: null, sat: { total: "", rw: "", math: "" }, act: { composite: "" },
  aps: [], courses: [], activities: [], awards: [], majors: [], colleges: [],
};

const STEPS = [
  { id: "identity",  icon: "person",  title: "Let's start with the basics" },
  { id: "academics", icon: "book",    title: "Your grades and classes" },
  { id: "testing",   icon: "pencil",  title: "Any test scores?" },
  { id: "record",    icon: "medal",   title: "What you've been doing" },
  { id: "direction", icon: "compass", title: "Where you're headed" },
];
const LAST = STEPS.length - 1;
const validStep = (n) => Number.isInteger(n) && n >= 0 && n <= LAST;

// ─── Small pieces ─────────────────────────────────────────────────────────────

/** "Where are you based? (optional)": the "(optional)" in a lighter weight. */
function Optional() {
  return <span style={{ fontWeight: 500, color: TEXT_MUTED, letterSpacing: 0 }}> (optional)</span>;
}

function TileHead({ id, children, count, hasHint, flush, phone, htmlFor }) {
  const ink = useIntakeInk();
  const A = hexToRgbString(ink.accent);
  const hStyle = {
    margin: 0, fontFamily: SANS, fontWeight: 700, fontSize: phone ? "1.12rem" : "1.2rem",
    lineHeight: 1.3, letterSpacing: "-0.01em", color: TEXT,
  };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, margin: flush ? 0 : `0 0 ${hasHint ? 4 : 14}px` }}>
      <h2 id={id} style={hStyle}>
        {htmlFor ? <label htmlFor={htmlFor} style={{ cursor: "text" }}>{children}</label> : children}
      </h2>
      {count > 0 && (
        <span style={{
          flex: "none", minWidth: 28, height: 26, padding: "0 9px", borderRadius: 999, display: "inline-grid", placeItems: "center",
          background: `rgba(${A},0.10)`, color: ink.text, fontFamily: SANS, fontWeight: 700, fontSize: "0.95rem", boxSizing: "border-box",
        }}>{count}</span>
      )}
    </div>
  );
}

function Hint({ children, style }) {
  return (
    <p style={{ margin: "0 0 14px", fontFamily: SANS, fontSize: "0.95rem", lineHeight: 1.5, color: TEXT_MUTED, ...style }}>
      {children}
    </p>
  );
}

/** A tile: white, rounded, on the warm ground. Enters with a small rise on a step change. */
function Tile({ index, animateIn, phone, style, children, off }) {
  return (
    <motion.section
      initial={animateIn ? { opacity: 0, y: 14 } : false}
      animate={{ opacity: off ? 0.55 : 1, y: 0 }}
      transition={{ duration: 0.5, ease: EASE, delay: animateIn ? index * 0.06 : 0 }}
      style={{
        minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column", boxSizing: "border-box",
        padding: phone ? "20px 18px" : "24px 26px 26px", background: WHITE, border: `1px solid ${HAIR}`,
        borderRadius: phone ? 22 : R_TILE,
        boxShadow: "0 1px 2px rgba(20,20,19,0.03), 0 10px 32px rgba(var(--ob-f-a),0.06)",
        ...style,
      }}>
      {children}
    </motion.section>
  );
}

/** A group of choice pills on a grid. Pressing the chosen pill clears it. */
function Pills({ options, value, onChange, labelledBy, cols, big, phone }) {
  const odd = options.length % cols === 1;
  return (
    <div role="group" aria-labelledby={labelledBy}
      style={{ display: "grid", gap: big ? 10 : 8, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {options.map((o, i) => {
        const on = value === o.value;
        return (
          <button key={String(o.value)} type="button" aria-pressed={on}
            className={`ob-f-pill ${FOCUS_CLASS}`}
            onClick={() => onChange(on ? null : o.value)}
            style={{
              gridColumn: odd && i === options.length - 1 ? "1 / -1" : undefined,
              minHeight: big ? (phone ? 56 : 62) : 46, padding: "0 10px", borderRadius: big ? R_BIG : 999,
              fontFamily: SANS, fontWeight: big ? 700 : 600, fontSize: big ? (phone ? "1.15rem" : "1.3rem") : "1rem",
              boxSizing: "border-box",
            }}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** A text input in one of the form's sizes. `fs` also beats the app's 16px phone rule. */
function TextInput({ size = "base", phone, style, ...rest }) {
  const S = {
    base: { minHeight: 52, padding: "0 18px", borderRadius: R_INPUT, fontSize: "1.05rem", fontWeight: 500 },
    // Name, place and scores: a little larger than a list box, never display type.
    big: { minHeight: 58, padding: "0 18px", borderRadius: R_INPUT, fontSize: "1.2rem", fontWeight: 600 },
    mid: { minHeight: 58, padding: "0 18px", borderRadius: R_INPUT, fontSize: "1.2rem", fontWeight: 600 },
    num: { minHeight: 58, padding: "0 18px", borderRadius: R_INPUT, fontSize: "1.25rem", fontWeight: 700 },
  }[size];
  return (
    <input type="text" autoComplete="off" className="ob-f-input"
      style={{ ...S, "--ob-f-fs": S.fontSize, ...style }} {...rest} />
  );
}

/** A labelled field: a real <label>, the input, and what the number is out of. */
function Field({ id, label, optional, suffix, hideSuffix, size = "num", phone, ...input }) {
  const showSuffix = suffix && !hideSuffix;
  return (
    <div style={{ minWidth: 0 }}>
      <label htmlFor={id} style={{ display: "block", fontFamily: SANS, fontWeight: 700, fontSize: "1rem", color: TEXT, margin: "0 0 8px" }}>
        {label}{optional && <Optional />}
      </label>
      <div style={{ position: "relative" }}>
        <TextInput id={id} size={size} phone={phone} {...input}
          style={showSuffix ? { paddingRight: phone ? 100 : 108 } : undefined} />
        {showSuffix && (
          <span aria-hidden="true" style={{
            position: "absolute", right: 18, top: "50%", transform: "translateY(-50%)", pointerEvents: "none",
            fontFamily: SANS, fontWeight: 600, fontSize: "0.95rem", color: TEXT_MUTED,
          }}>{suffix}</span>
        )}
      </div>
    </div>
  );
}

/** Two fields side by side once there is room for a row (stacked windows and phones). */
function Pair({ stacked, phone, gap, children }) {
  return (
    <div style={{
      display: "grid", gap: phone ? 10 : gap ?? 16, alignItems: stacked ? "end" : undefined,
      gridTemplateColumns: stacked ? "repeat(2, minmax(0, 1fr))" : undefined,
    }}>{children}</div>
  );
}

const Kbd = ({ children, style }) => (
  <kbd style={{
    display: "inline-flex", alignItems: "center", justifyContent: "center", minWidth: 30, height: 28, padding: "0 8px",
    borderRadius: 8, background: WHITE, border: "1px solid rgba(20,20,19,0.12)", borderBottomWidth: 2, boxSizing: "border-box",
    fontFamily: SANS, fontWeight: 700, fontSize: "0.9rem", color: TEXT, ...style,
  }}>{children}</kbd>
);

/** The list builder's box: Enter or Add puts the entry in the list underneath. */
function Composer({ value, onChange, onAdd, placeholder, disabled, labelledBy, phone }) {
  const ink = useIntakeInk();
  const A = hexToRgbString(ink.accent);
  const has = !disabled && value.trim().length > 0;
  return (
    <>
      <div style={{ position: "relative" }}>
        <TextInput value={value} disabled={disabled} placeholder={placeholder} aria-labelledby={labelledBy}
          spellCheck={false} enterKeyHint="done" phone={phone}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onAdd(); } }}
          style={{ minHeight: phone ? 56 : 54, paddingRight: has && !phone ? 176 : 104, opacity: disabled ? 0.6 : 1 }} />
        <span style={{ position: "absolute", right: 7, top: "50%", transform: "translateY(-50%)", display: "flex", alignItems: "center", gap: 8 }}>
          {has && !phone && (
            <kbd aria-hidden="true" style={{
              display: "inline-flex", alignItems: "center", height: 28, padding: "0 9px", borderRadius: 9, boxSizing: "border-box",
              border: `1px solid rgba(${A},0.18)`, borderBottomWidth: 2, background: WHITE,
              fontFamily: SANS, fontWeight: 600, fontSize: "0.9rem", color: TEXT_MUTED,
            }}>Enter</kbd>
          )}
          <button type="button" onClick={onAdd} disabled={!has} className={`ob-f-add ${FOCUS_CLASS}`}
            style={{
              height: 44, padding: "0 16px 0 11px", border: 0, borderRadius: 999, display: "inline-flex", alignItems: "center", gap: 5,
              fontFamily: SANS, fontWeight: 700, fontSize: "0.95rem",
              background: has ? ink.button.bg : `rgba(${A},0.10)`, color: has ? ink.button.fg : TEXT_MUTED,
              boxShadow: "none",
            }}>
            <Glyph kind="plus" size={17} />Add
          </button>
        </span>
      </div>
      {has && (
        <p style={{ fontFamily: SANS, fontSize: "0.92rem", fontWeight: 600, color: ink.text, margin: "8px 0 0" }}>
          Press Enter or click Add. Pressing “Continue” at the bottom adds it too.
        </p>
      )}
    </>
  );
}

/** One entry in a list: its name, an optional control (level, score), and remove.
 *  On a phone a row with a control wraps: name and remove, then the control. */
function Row({ label, children, onRemove, phone, course, control, wrapControl }) {
  // A row's control drops to a second line on the phone, and wherever the
  // caller says the row is too narrow to hold it beside the name.
  const wrap = control && (phone || wrapControl);
  const reduced = useReducedMotion();
  return (
    <motion.li
      initial={reduced ? false : { opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.28, ease: EASE }}
      className={`ob-f-row${course ? " ob-f-course" : ""}`}
      style={{
        display: "flex", alignItems: "center", gap: 10, minHeight: 50, boxSizing: "border-box",
        padding: `0 5px ${wrap ? 6 : 0}px ${phone ? 14 : 16}px`, borderRadius: R_ROW, minWidth: 0,
        flexWrap: wrap ? "wrap" : undefined,
      }}>
      <span title={label} style={{
        flex: wrap ? "1 1 calc(100% - 60px)" : 1, minWidth: 0, fontFamily: SANS, fontWeight: 600, fontSize: "1rem", color: "#fff",
        ...(phone || wrap
          ? { whiteSpace: "normal", overflowWrap: "break-word", padding: "10px 0", lineHeight: 1.3 }
          : { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }),
      }}>{label}</span>
      {wrap ? null : children}
      <button type="button" onClick={onRemove} aria-label={`Remove ${label}`} className={`ob-f-x ${FOCUS_CLASS}`}
        style={{ flex: "none", width: 44, height: 44, border: 0, borderRadius: 12, display: "grid", placeItems: "center" }}>
        <Glyph kind="close" size={16} />
      </button>
      {wrap ? <div style={{ flexBasis: "100%", display: "flex" }}>{children}</div> : null}
    </motion.li>
  );
}

/** A course's level: five pills that fold to the chosen one until the row is hovered or entered. */
function LevelPills({ level, onChange, name }) {
  return (
    <div role="group" aria-label={`Level for ${name}`} className={`ob-f-lv${level ? "" : " is-unset"}`}
      style={{ flex: "none", display: "flex", alignItems: "center", gap: 2 }}>
      <span aria-hidden="true" className="ob-f-unset" style={{
        height: 34, padding: "0 13px", borderRadius: 999, alignItems: "center", boxSizing: "border-box",
        border: "1.5px dashed rgba(255,255,255,0.45)", fontFamily: SANS, fontWeight: 600, fontSize: "0.9rem",
        color: "rgba(255,255,255,0.85)", whiteSpace: "nowrap",
      }}>Set level</span>
      {COURSE_LEVELS.map((l) => {
        const on = level === l.value;
        return (
          <button key={l.value} type="button" aria-pressed={on} className="ob-f-seg"
            onClick={() => onChange(on ? null : l.value)}>
            <span className="ob-f-seg-pill">{l.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** A course's level as a menu, for windows too narrow for the pills. */
function LevelSelect({ level, onChange }) {
  const ink = useIntakeInk();
  const A = hexToRgbString(ink.accent);
  const chevron = `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${ink.text}' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'><polyline points='6 9 12 15 18 9'/></svg>`,
  )}")`;
  return (
    <select aria-label="Level" value={level || ""} className="ob-f-select"
      onChange={(e) => onChange(e.target.value || null)}
      style={{
        flex: "none", height: 44, padding: "0 32px 0 13px", border: `1.5px solid rgba(${A},0.18)`, borderRadius: 12,
        background: `${WHITE} ${chevron} right 10px center / 15px no-repeat`, WebkitAppearance: "none", appearance: "none",
        fontFamily: SANS, fontWeight: 700, fontSize: "0.95rem", color: level ? ink.text : TEXT_MUTED,
      }}>
      <option value="">Level</option>
      {COURSE_LEVELS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
    </select>
  );
}

function ScorePills({ score, onChange, subject, phone }) {
  return (
    <div role="group" aria-label={`Score for ${subject}`}
      className={phone ? "ob-f-score-big" : undefined}
      style={{ flex: "none", display: "flex", alignItems: "center", gap: 2 }}>
      {[1, 2, 3, 4, 5].map((n) => {
        const on = score === n;
        return (
          <button key={n} type="button" aria-pressed={on} className="ob-f-seg"
            onClick={() => onChange(on ? null : n)}>
            <span className="ob-f-seg-pill">{n}</span>
          </button>
        );
      })}
    </div>
  );
}

function Empty() {
  return (
    <li style={{
      gridColumn: "1 / -1", minHeight: 50, display: "flex", alignItems: "center", padding: "0 16px", boxSizing: "border-box",
      border: "1.5px dashed rgba(20,20,19,0.14)", borderRadius: R_ROW, fontFamily: SANS, fontSize: "0.95rem", color: TEXT_MUTED,
    }}>Nothing added yet</li>
  );
}

function FootNote({ children }) {
  const ink = useIntakeInk();
  const A = hexToRgbString(ink.accent);
  return (
    <p style={{
      marginTop: "auto", marginBottom: 0, paddingTop: 16, display: "flex", alignItems: "center", gap: 12,
      fontFamily: SANS, fontSize: "0.95rem", lineHeight: 1.45, color: TEXT_MUTED,
    }}>
      <span style={{ flex: "none", width: 34, height: 34, borderRadius: 11, display: "grid", placeItems: "center", background: `rgba(${A},0.06)`, color: ink.text }}>
        <Glyph kind="info" size={18} />
      </span>
      <span>{children}</span>
    </p>
  );
}
const B = ({ children }) => <b style={{ fontWeight: 700, color: TEXT }}>{children}</b>;

/**
 * A list tile's insides: heading with count, hint, the box, and the entries.
 * `kind` is "names" (activities, awards, majors, colleges), "courses" or "aps".
 */
function ListBuilder({ id, heading, optional, hint, kind, items, onChange, max, placeholder, cols, draft, setDraft, phone, wide, wrapControls }) {
  const atMax = max != null && items.length >= max;
  const add = () => {
    if (!splitEntries(draft).length || atMax) return;
    if (kind === "courses") onChange(addCourses(items, draft));
    else if (kind === "aps") onChange(addAps(items, draft));
    else onChange(addNames(items, draft, max));
    setDraft("");
  };
  const labels = items.map((it) => (kind === "courses" ? it.name : kind === "aps" ? it.subject : it));
  const keys = rowKeys(labels);
  const patch = (i, p) => onChange(items.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const remove = (i) => onChange(items.filter((_, j) => j !== i));
  const twoCols = cols === 2 && !phone;
  return (
    <>
      <TileHead id={id} count={items.length} hasHint phone={phone}>{heading}{optional && <Optional />}</TileHead>
      <Hint>{hint}</Hint>
      <Composer value={draft} onChange={setDraft} onAdd={add} disabled={atMax} labelledBy={id} phone={phone}
        placeholder={atMax ? "Limit reached" : placeholder} />
      <ul style={{
        listStyle: "none", margin: "14px 0 0", padding: 0, display: "grid", gap: 8, alignContent: "start",
        gridTemplateColumns: twoCols ? "repeat(2, minmax(0, 1fr))" : "minmax(0, 1fr)",
      }}>
        {items.length === 0 && <Empty />}
        <AnimatePresence initial={false}>
          {items.map((it, i) => (
            <Row key={keys[i]} label={labels[i]} onRemove={() => remove(i)} phone={phone}
              course={kind === "courses" && wide} control={kind === "courses" || kind === "aps"} wrapControl={wrapControls}>
              {kind === "courses" && (wide
                ? <LevelPills level={it.level} name={it.name} onChange={(level) => patch(i, { level })} />
                : <LevelSelect level={it.level} onChange={(level) => patch(i, { level })} />)}
              {kind === "aps" && (
                <ScorePills score={it.score} subject={it.subject} phone={phone} onChange={(score) => patch(i, { score })} />
              )}
            </Row>
          ))}
        </AnimatePresence>
      </ul>
    </>
  );
}

// ─── The rail ─────────────────────────────────────────────────────────────────

function Brand({ phone }) {
  const ink = useIntakeInk();
  const size = phone ? 30 : 34;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, padding: phone ? 0 : "0 10px" }}>
      <img src="/favicon.png" alt="" width={size} height={size} style={{ borderRadius: "50%", display: "block" }} />
      <span style={{ fontFamily: SANS, fontWeight: 700, fontSize: "1.15rem", letterSpacing: "-0.03em", color: ink.text }}>mentorable</span>
    </div>
  );
}

function Rail({ step, reached, canGo, onGo, phone, showKeys }) {
  const ink = useIntakeInk();
  const A = hexToRgbString(ink.accent);
  return (
    <aside aria-label="The five steps" style={phone ? {
      position: "static", margin: "10px 10px 0", padding: "14px 16px 16px", borderRadius: 22,
      background: WHITE, border: `1px solid ${HAIR}`,
      boxShadow: "0 1px 2px rgba(20,20,19,0.04)",
    } : {
      position: "fixed", top: 12, left: 12, bottom: 12, width: RAIL_W, zIndex: 4, boxSizing: "border-box",
      padding: "22px 12px 18px", background: WHITE, border: `1px solid ${HAIR}`, borderRadius: R_RAIL,
      boxShadow: "0 1px 2px rgba(20,20,19,0.04)",
      display: "flex", flexDirection: "column",
    }}>
      <Brand phone={phone} />
      <ol style={{
        listStyle: "none", padding: 0, display: "flex",
        ...(phone ? { flexDirection: "row", alignItems: "center", margin: "14px 0 0", gap: 0 } : { flexDirection: "column", margin: "34px 0 0", gap: 30 }),
      }}>
        {STEPS.map((s, i) => {
          const current = i === step;
          const done = !current && i < reached;
          const enabled = current || i < step || (i <= reached && canGo);
          const words = current ? "you are here" : done ? "done" : "to do";
          const sub = current ? "In progress" : done ? "Done" : "";
          const last = i === LAST;
          return (
            <li key={s.id} style={{
              position: "relative",
              ...(phone ? { display: "flex", flex: last ? "0 0 auto" : "1 1 0" } : null),
            }}>
              {!last && (
                <span aria-hidden="true" style={{
                  position: "absolute", borderRadius: 2, background: done ? ink.accent : "rgba(20,20,19,0.10)",
                  transition: "background .4s",
                  ...(phone ? { left: 50, right: 6, top: "50%", height: 2, marginTop: -1 } : { left: 25, top: 54, bottom: -24, width: 2 }),
                }} />
              )}
              <button type="button" disabled={!enabled} aria-current={current ? "step" : undefined}
                onClick={() => onGo(i)} className={`ob-f-station ${FOCUS_CLASS}`}
                style={{
                  display: "flex", alignItems: "center", gap: 12, border: 0, textAlign: "left", fontFamily: SANS,
                  color: current ? TEXT : TEXT_MUTED, fontWeight: current ? 800 : 600, fontSize: "0.96rem",
                  letterSpacing: "-0.005em", lineHeight: 1.25, borderRadius: 18,
                  ...(phone
                    ? { width: 44, minHeight: 44, padding: 0, borderRadius: 14 }
                    : { width: "100%", minHeight: 52, padding: "6px 8px 6px 6px", background: current ? `rgba(${A},0.07)` : undefined }),
                }}>
                <span style={{
                  position: "relative", flex: "none", width: phone ? 44 : 40, height: phone ? 44 : 40, borderRadius: phone ? 14 : 13,
                  display: "grid", placeItems: "center", transition: "background .3s, color .3s, box-shadow .3s",
                  background: current ? ink.button.bg : done ? `rgba(${A},0.10)` : TODO_TILE,
                  color: current ? ink.button.fg : done ? ink.text : TODO_ICON,
                }}>
                  <Glyph kind={s.icon} size={20} />
                  {done && (
                    <span aria-hidden="true" style={{
                      position: "absolute", right: -6, bottom: -6, width: 16, height: 16, borderRadius: "50%", boxSizing: "content-box",
                      background: ink.button.bg, color: WHITE, border: `2px solid ${WHITE}`, display: "grid", placeItems: "center",
                    }}><Glyph kind="check" size={10} /></span>
                  )}
                </span>
                <span style={phone ? SR : { display: "flex", flexDirection: "column", minWidth: 0 }}>
                  <span style={{ whiteSpace: "nowrap" }}>{s.title}</span>
                  {sub && !phone && (
                    <span aria-hidden="true" style={{ fontWeight: 600, fontSize: "0.9rem", color: ink.text }}>{sub}</span>
                  )}
                </span>
                <span style={SR}>, {words}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {showKeys && (
        <section aria-label="Keyboard shortcuts" style={{
          margin: "auto 4px 0", padding: "18px 18px 16px", borderRadius: 20,
          background: FORM_ROW, border: `1px solid ${HAIR}`,
        }}>
          <h2 style={{ margin: "0 0 12px", fontFamily: SANS, fontWeight: 700, fontSize: "1rem", letterSpacing: "-0.01em", color: TEXT }}>Faster with keys</h2>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 9 }}>
            {[
              ["Add an entry", ["Enter"]],
              ["Next box", ["Tab"]],
              ["Continue", [IS_MAC ? "⌘" : "Ctrl", "Enter"]],
            ].map(([what, keys]) => (
              <li key={what} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, fontFamily: SANS, fontWeight: 500, fontSize: "0.92rem", color: TEXT_MUTED }}>
                <span>{what}</span>
                <span style={{ display: "flex", gap: 4 }}>{keys.map((k) => <Kbd key={k}>{k}</Kbd>)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  );
}

// ─── The form ─────────────────────────────────────────────────────────────────

export default function IntakeForm({ initial, startAt, onComplete, submitting, isMobile, userId }) {
  const ink = useIntakeInk();
  const A = hexToRgbString(ink.accent);
  const reduced = useReducedMotion();
  const narrowPhone = useIsMobile(861);          // true at 860px and under
  const phone = !!isMobile || narrowPhone;
  const stacked = useMedia("(max-width: 1120px)") || phone;
  // The folding level pills unfold on hover or focus, so they need a pointer
  // that can hover: a wide touch screen (an iPad in landscape) gets the menu.
  const wideLevels = useMedia("(min-width: 1341px) and (hover: hover)") && !phone;
  // Between the stacked layout and 1340px the AP column is too narrow for the
  // name and the five score buttons on one line, so the scores wrap under it.
  const narrowAps = useMedia("(max-width: 1340px)") && !stacked;
  const shortWindow = useMedia("(max-height: 760px)");

  const key = draftKey(userId);
  // Read once: restored values win over `initial` (they're the newer edit).
  const [restored] = useState(() => loadDraft(key));
  const asked = STEPS.findIndex((s) => s.id === startAt);
  const [step, setStep] = useState(() => {
    // Sent back to add something ("Add one" on the channel page): open that step,
    // not the last one the saved draft remembers.
    if (asked >= 0) return asked;
    const n = restored?.step;
    return validStep(n) ? n : 0;
  });
  // The furthest step the student has got to: which rail stations are done and
  // can be opened. With `startAt` the student has submitted every step once.
  const [reached, setReached] = useState(() => {
    if (asked >= 0) return LAST;
    const r = validStep(restored?.reached) ? restored.reached : validStep(restored?.step) ? restored.step : 0;
    return Math.max(r, step);
  });
  // Sent back from the channel page: every step has been submitted once, the last included.
  const [submittedOnce] = useState(asked >= 0);
  const [v, setV] = useState(() => ({ ...EMPTY_INTAKE, ...(initial || {}), ...(restored?.values || {}) }));
  const set = (patch) => setV((prev) => ({ ...prev, ...patch }));
  // The text in each list's box, kept here (not in the list) so Continue can count it.
  // Memory only: never written to localStorage.
  const [drafts, setDrafts] = useState({});
  const draftOf = (field) => ({ draft: drafts[field] || "", setDraft: (text) => setDrafts((d) => ({ ...d, [field]: text })) });

  // Persist on every change. The payload is a few hundred bytes, so there's no
  // need to debounce. "Saved automatically" shows only while the last write worked.
  const [savedOk, setSavedOk] = useState(true);
  const [pulse, setPulse] = useState(0);
  const firstWrite = useRef(true);
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify({ values: v, step, reached }));
      setSavedOk(true);
      if (firstWrite.current) firstWrite.current = false;
      else setPulse((p) => p + 1);
    } catch {
      setSavedOk(false);   // storage full or blocked: the form still works, just won't restore
    }
  }, [key, v, step, reached]);

  // Steps vary a lot in height, so without this you land mid-page (or below the
  // content entirely) after advancing from a tall step to a short one. Then the
  // step's title takes focus, so a screen reader hears where it is.
  const titleRef = useRef(null);
  const mounted = useRef(false);
  // Tiles rise in on a step change, never on the first paint.
  const [entering, setEntering] = useState(false);
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (mounted.current) titleRef.current?.focus({ preventScroll: true });
    mounted.current = true;
  }, [step]);

  const current = STEPS[step];
  const isLast = step === LAST;
  const identityDone = !!(v.fullName.trim() && v.graduationYear);
  // Only the first step gates progress; everything after it is legitimately skippable.
  const canAdvance = step > 0 || identityDone;

  const move = (i) => { setEntering(true); setStep(i); };
  const goTo = (i) => {
    move(i);
    setReached((r) => Math.max(r, i));
  };

  // Whatever is still typed in a box joins its list before the form moves on.
  const mergeDrafts = () => {
    const merged = withDrafts(v, drafts);
    if (Object.keys(DRAFT_FIELDS).some((f) => merged[f] !== v[f])) {
      setV(merged);
      setDrafts({});
    }
    return merged;
  };

  const next = () => {
    if (!canAdvance || submitting) return;
    const merged = mergeDrafts();
    return isLast ? onComplete(merged) : goTo(step + 1);
  };
  const back = () => { if (step > 0 && !submitting) move(step - 1); };
  // The rail: back like Back (no merge), forward like Continue (merges first).
  const railGo = (i) => {
    if (i === step || submitting) return;
    if (i < step) { move(i); return; }
    if (!identityDone || i > reached) return;
    mergeDrafts();
    goTo(i);
  };

  // Ctrl+Enter (Cmd+Enter on a Mac) presses Continue from anywhere in the form.
  const nextRef = useRef(next);
  nextRef.current = next;
  const canPress = canAdvance && !submitting;
  const canPressRef = useRef(canPress);
  canPressRef.current = canPress;
  const onShortcut = useCallback((e) => {
    if (e.key !== "Enter" || !(IS_MAC ? e.metaKey : e.ctrlKey)) return;
    e.preventDefault();
    e.stopPropagation();
    // A held key auto-repeats; only the first press moves, or it would run the
    // form to the end and submit it.
    if (e.repeat) return;
    if (canPressRef.current) nextRef.current();
  }, []);
  useEffect(() => {
    window.addEventListener("keydown", onShortcut, true);
    return () => window.removeEventListener("keydown", onShortcut, true);
  }, [onShortcut]);

  const animateIn = entering && !reduced;
  // In a single column the grid placements mean nothing, so they are dropped.
  const tileProps = (index, style, extra) => {
    const { gridColumn, gridRow, ...rest } = style || {};
    return { index, animateIn, phone, style: stacked ? rest : { gridColumn, gridRow, ...rest }, ...extra };
  };

  // ── The five canvases ──────────────────────────────────────────────────
  let grid;
  let tiles;
  if (current.id === "identity") {
    grid = { gridTemplateColumns: "repeat(12, minmax(0, 1fr))", gridTemplateRows: "auto auto", alignContent: "start" };
    const brick = (span) => ({ gridColumn: `span ${span}`, gap: 14 });
    tiles = [
      <Tile key="name" {...tileProps(0, brick(6))}>
        <TileHead id="ob-f-h-name" htmlFor="ob-f-name" flush phone={phone}>Your name</TileHead>
        <TextInput id="ob-f-name" size="big" phone={phone} value={v.fullName} placeholder="First and last"
          autoComplete="name" onChange={(e) => set({ fullName: e.target.value })} />
      </Tile>,
      <Tile key="where" {...tileProps(1, brick(6))}>
        <div>
          <TileHead id="ob-f-h-where" htmlFor="ob-f-where" flush phone={phone}>Where are you based?<Optional /></TileHead>
          <Hint style={{ margin: "4px 0 0" }}>It affects in-state options and some opportunities.</Hint>
        </div>
        <TextInput id="ob-f-where" size="mid" phone={phone} value={v.state} placeholder="State or country"
          onChange={(e) => set({ state: e.target.value })} />
      </Tile>,
      <Tile key="grad" {...tileProps(2, brick(7))}>
        <TileHead id="ob-f-h-grad" flush phone={phone}>When do you graduate high school?</TileHead>
        <Pills big phone={phone} cols={3} labelledBy="ob-f-h-grad" value={v.graduationYear}
          options={GRAD_YEARS.map((y) => ({ value: y, label: String(y) }))}
          onChange={(y) => set({ graduationYear: y })} />
      </Tile>,
      <Tile key="grade" {...tileProps(3, brick(5))}>
        <TileHead id="ob-f-h-grade" flush phone={phone}>What grade are you in?</TileHead>
        <Pills big phone={phone} cols={2} labelledBy="ob-f-h-grade" value={v.gradeLevel}
          options={GRADES.map((g) => ({ value: g, label: `${g}th` }))}
          onChange={(g) => set({ gradeLevel: g })} />
      </Tile>,
    ];
  } else if (current.id === "academics") {
    grid = { gridTemplateColumns: "356px minmax(0, 1fr)", gridTemplateRows: "auto minmax(0, 1fr)", alignContent: "stretch" };
    const off = v.gpaScale === "not_used";
    tiles = [
      <Tile key="scale" {...tileProps(0, { gridColumn: 1, gridRow: 1 })}>
        <TileHead id="ob-f-h-scale" phone={phone}>What scale is your GPA on?</TileHead>
        <Pills cols={2} labelledBy="ob-f-h-scale" value={v.gpaScale} options={GPA_SCALES}
          onChange={(s) => set({ gpaScale: s })} />
      </Tile>,
      <Tile key="gpa" {...tileProps(1, { gridColumn: 1, gridRow: 2, justifyContent: "center" }, { off })}>
        <Pair stacked={stacked} phone={phone}>
          <Field id="ob-f-gpa-u" label="Unweighted GPA" phone={phone} inputMode="decimal" placeholder="e.g. 3.87"
            suffix={GPA_OUT_OF[v.gpaScale]} hideSuffix={phone} disabled={off}
            value={v.gpaUnweighted} onChange={(e) => set({ gpaUnweighted: e.target.value })} />
          <Field id="ob-f-gpa-w" label="Weighted GPA" optional phone={phone} inputMode="decimal" placeholder="e.g. 4.31"
            disabled={off} value={v.gpaWeighted} onChange={(e) => set({ gpaWeighted: e.target.value })} />
        </Pair>
      </Tile>,
      <Tile key="courses" {...tileProps(2, { gridColumn: 2, gridRow: "1 / span 2" })}>
        <ListBuilder id="ob-f-h-courses" kind="courses" heading="Courses you're taking or plan to take"
          hint="Add them one at a time, or paste a comma separated list and we'll split it for you."
          placeholder="Add a course" cols={1} items={v.courses} onChange={(courses) => set({ courses })}
          phone={phone} wide={wideLevels} {...draftOf("courses")} />
      </Tile>,
    ];
  } else if (current.id === "testing") {
    grid = { gridTemplateColumns: "356px minmax(0, 1fr)", gridTemplateRows: "auto auto", alignContent: "start" };
    const t = v.testType;
    const scores = t === "act" ? (
      <Field id="ob-f-act" label="Composite score" phone={phone} inputMode="numeric" placeholder="e.g. 34" suffix="out of 36"
        value={v.act.composite} onChange={(e) => set({ act: { composite: e.target.value } })} />
    ) : (
      <div style={{ display: "grid", gap: 16 }}>
        <Field id="ob-f-sat-total" label="Total" phone={phone} inputMode="numeric" placeholder="e.g. 1520" suffix="out of 1600"
          disabled={t !== "sat"} value={v.sat.total} onChange={(e) => set({ sat: { ...v.sat, total: e.target.value } })} />
        <div style={{ display: "grid", gap: phone ? 10 : 12, alignItems: "end", gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
          <Field id="ob-f-sat-rw" label={<><span aria-hidden="true">R &amp; W</span><span style={SR}>Reading and Writing</span></>} size="mid" phone={phone} inputMode="numeric" placeholder="e.g. 760"
            disabled={t !== "sat"} value={v.sat.rw} onChange={(e) => set({ sat: { ...v.sat, rw: e.target.value } })} />
          <Field id="ob-f-sat-math" label="Math" size="mid" phone={phone} inputMode="numeric" placeholder="e.g. 760"
            disabled={t !== "sat"} value={v.sat.math} onChange={(e) => set({ sat: { ...v.sat, math: e.target.value } })} />
        </div>
      </div>
    );
    tiles = [
      <Tile key="test" {...tileProps(0, { gridColumn: 1, gridRow: 1, alignSelf: "start" })}>
        <TileHead id="ob-f-h-test" phone={phone}>Have you taken the SAT or ACT?</TileHead>
        <Pills cols={3} labelledBy="ob-f-h-test" value={t} options={TESTS} onChange={(x) => set({ testType: x })} />
      </Tile>,
      <Tile key="scores" {...tileProps(1, { gridColumn: 1, gridRow: 2, alignSelf: "start" }, { off: t !== "sat" && t !== "act" })}>
        {scores}
      </Tile>,
      <Tile key="aps" {...tileProps(2, { gridColumn: 2, gridRow: "1 / -1" })}>
        <ListBuilder id="ob-f-h-aps" kind="aps" heading="AP exams you've taken" optional
          hint="Add the subject, then tap the score you got." placeholder="Add an AP subject" cols={1}
          items={v.aps} onChange={(aps) => set({ aps })} phone={phone} wrapControls={narrowAps} {...draftOf("aps")} />
      </Tile>,
    ];
  } else if (current.id === "record") {
    grid = { gridTemplateColumns: "minmax(0, 1.55fr) minmax(0, 1fr)", gridTemplateRows: "auto" };
    tiles = [
      <Tile key="activities" {...tileProps(0)}>
        <ListBuilder id="ob-f-h-activities" kind="names" heading="Activities"
          hint="Clubs, sports, jobs, projects, volunteering and research all count."
          placeholder="Add an activity, or paste a list" cols={2} max={15}
          items={v.activities} onChange={(activities) => set({ activities })} phone={phone} {...draftOf("activities")} />
        <FootNote>The Common App has room for <B>10 activities</B>. List all of yours here; you choose which to send later.</FootNote>
      </Tile>,
      <Tile key="awards" {...tileProps(1)}>
        <ListBuilder id="ob-f-h-awards" kind="names" heading="Awards and honors"
          hint="Anything you were recognized for, at any level." placeholder="Add an award or honor" cols={1} max={15}
          items={v.awards} onChange={(awards) => set({ awards })} phone={phone} {...draftOf("awards")} />
        <FootNote>The Common App has room for <B>5 honors</B>. Add every one; you pick later.</FootNote>
      </Tile>,
    ];
  } else {
    grid = { gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.62fr)", gridTemplateRows: "minmax(0, 1fr)", minHeight: BENTO_H, alignContent: "stretch" };
    tiles = [
      <Tile key="majors" {...tileProps(0)}>
        <ListBuilder id="ob-f-h-majors" kind="names" heading="Majors you're considering"
          hint="Not sure yet? A few guesses is plenty." placeholder="Add a major" cols={1} max={6}
          items={v.majors} onChange={(majors) => set({ majors })} phone={phone} {...draftOf("majors")} />
      </Tile>,
      <Tile key="colleges" {...tileProps(1)}>
        <ListBuilder id="ob-f-h-colleges" kind="names" heading="Colleges you're thinking about"
          hint="Skip it if you have no idea yet. We'll help you build a real list later." placeholder="Add a college" cols={2} max={20}
          items={v.colleges} onChange={(colleges) => set({ colleges })} phone={phone} {...draftOf("colleges")} />
      </Tile>,
    ];
  }

  const bentoStyle = stacked
    ? { display: "flex", flexDirection: "column", gap: phone ? 12 : 20, minHeight: 0 }
    : { display: "grid", gap: 20, alignContent: "start", ...grid };

  const blockedWhy = !canAdvance && !submitting;

  return (
    <div style={{
      minHeight: "100vh", background: FORM_GROUND, fontFamily: SANS, color: TEXT, ...ringVar(ink),
      "--ob-f-a": A, "--ob-f-accent": ink.accent, "--ob-f-text": ink.text, "--ob-f-btn": ink.button.bg,
      "--ob-f-row": rowFill(ink.accent),
    }}>
      <Rail step={step} reached={submittedOnce ? STEPS.length : reached} canGo={identityDone && !submitting} onGo={railGo} phone={phone}
        showKeys={!phone && !shortWindow} />

      <main style={{
        marginLeft: phone ? 0 : RAIL_W + 24, minHeight: phone ? 0 : "100vh", display: "flex", flexDirection: "column",
        padding: phone ? "0 10px" : stacked ? "0 24px" : "0 44px", boxSizing: "border-box",
      }}>
        <div style={{
          flex: 1, display: "flex", flexDirection: "column", width: "100%", maxWidth: 1056, margin: "0 auto",
          padding: phone ? "0 0 14px" : "clamp(28px, 7vh, 72px) 0 24px", boxSizing: "border-box",
        }}>
          <h1 ref={titleRef} tabIndex={-1} className="ob-f-title" style={{
            margin: phone ? "22px 6px 16px" : "0 0 26px", fontFamily: SANS, fontWeight: 800,
            fontSize: phone ? "2rem" : "3rem", lineHeight: 1.08, letterSpacing: phone ? "-0.03em" : "-0.035em", color: TEXT,
            textAlign: "center", textWrap: "balance",
          }}>{current.title}</h1>
          <div key={current.id} style={bentoStyle}>{tiles}</div>
        </div>

        <footer style={{
          position: "sticky", bottom: phone ? 10 : 12, zIndex: 3, width: "100%", maxWidth: 1056, boxSizing: "border-box",
          margin: `0 auto ${phone ? 10 : 12}px`, minHeight: phone ? 66 : 72, display: "grid",
          gridTemplateColumns: phone ? "auto 1fr auto" : "1fr auto 1fr", alignItems: "center", gap: phone ? 6 : 12,
          padding: phone ? "8px 9px 8px 8px" : "10px 12px 10px 10px",
          background: "rgba(255,255,255,0.92)", backdropFilter: "blur(18px)", WebkitBackdropFilter: "blur(18px)",
          border: `1px solid ${HAIR}`, borderRadius: 999,
          boxShadow: "0 1px 2px rgba(20,20,19,0.05), 0 8px 24px rgba(20,20,19,0.06)",
        }}>
          <button type="button" onClick={back} disabled={submitting} className={`ob-f-quiet ${FOCUS_CLASS}`}
            aria-hidden={step === 0 ? true : undefined} tabIndex={step === 0 ? -1 : undefined}
            style={{
              justifySelf: "start", visibility: step === 0 ? "hidden" : "visible", border: 0, borderRadius: 999,
              display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8, fontFamily: SANS, fontWeight: 600, fontSize: "0.95rem",
              ...(phone ? { width: 48, height: 48, padding: 0 } : { minHeight: 48, padding: "0.7rem 1.25rem 0.7rem 1rem" }),
            }}>
            <Glyph kind="arrowLeft" size={17} />
            <span style={phone ? SR : undefined}>Back</span>
          </button>

          <div style={{
            display: "flex", alignItems: "center", fontFamily: SANS, whiteSpace: "nowrap",
            ...(phone ? { flexDirection: "column", gap: 0, fontSize: "0.9rem", lineHeight: 1.35 } : { gap: 14, fontSize: "0.95rem" }),
          }}>
            <span aria-live="polite" style={{ fontWeight: 700, color: TEXT }}>Step {step + 1} of {STEPS.length}</span>
            {savedOk && (
              <span style={{
                display: "inline-flex", alignItems: "center", gap: phone ? 5 : 7, fontWeight: 500, color: TEXT_MUTED,
                ...(phone ? null : { paddingLeft: 14, borderLeft: "1px solid rgba(20,20,19,0.13)" }),
              }}>
                <motion.span key={pulse} style={{ display: "inline-flex", color: ink.text }}
                  initial={{ scale: 1 }}
                  animate={pulse && !reduced ? { scale: [1, 1.28, 1] } : { scale: 1 }}
                  transition={{ duration: 0.6, ease: EASE }}>
                  <Glyph kind="checkCircle" size={phone ? 15 : 17} />
                </motion.span>
                Saved automatically
              </span>
            )}
          </div>

          <button type="button" onClick={next} disabled={!canAdvance || submitting} aria-busy={submitting || undefined}
            aria-describedby={blockedWhy ? "ob-f-why" : undefined}
            className={`ob-f-primary ${FOCUS_CLASS}`}
            style={{
              justifySelf: "end", minHeight: 48, border: 0, borderRadius: 999, display: "inline-flex", alignItems: "center",
              justifyContent: "center", gap: 8, whiteSpace: "nowrap", fontFamily: SANS, fontWeight: 600, fontSize: "0.92rem",
              padding: phone ? "0.9rem 1.35rem" : "0.9rem 1.9rem", background: ink.button.bg, color: ink.button.fg,
              boxShadow: `0 2px 8px rgba(${A},0.16)`,
            }}>
            {submitting
              ? <><Spinner size={16} color="#ffffff" />Saving…</>
              : <>Continue<ArrowGlyph size={17} /></>}
          </button>
          {blockedWhy && <span id="ob-f-why" style={SR}>Add your name and graduation year to continue.</span>}
        </footer>
      </main>
    </div>
  );
}
