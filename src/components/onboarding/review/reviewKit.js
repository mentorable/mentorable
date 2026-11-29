import { useEffect, useLayoutEffect, useState } from "react";
import { SANS, TEXT, TEXT_MUTED } from "../intakeTheme.js";

// The review screen's own tokens and stylesheet ("Statement and ledger", the
// owner's pick: .claude/mockups/onboarding-options/sets/review/a.html). The
// numbers are the mock's; the accent arrives through CSS variables the root
// sets from the student's ink: --ob-rv-a ("r,g,b"), --ob-rv-accent (lines),
// --ob-rv-text (text on white), --ob-rv-btn (a fill white reads on) and
// --ob-rv-panel-ink (accent text on the tinted statement panel).

export const GROUND = "#f4f1ea";            // the warm page
export const ROW = "#f5f3ee";               // a hovered ledger row, a list line
export const HAIR = "rgba(20,20,19,0.07)";
export const X_ICON = "#77736b";            // a remove cross (an icon, 3:1 on ROW)
export const EASE = [0.22, 1, 0.36, 1];
export const EASE_CSS = "cubic-bezier(0.22, 1, 0.36, 1)";
export const PAD = 24;                      // the page's gutter on desktop
export const R_PANEL = 30, R_PANEL_PHONE = 26, R_SHEET = 26, R_ROW = 18, R_OPEN = 20;
export const R_INPUT = 14, R_ITEM = 14, R_ICO = 11, R_X = 12, R_BAR = 24, PILL = 999;

/** The pastel art in the statement panel's corners: fixed, like the other screens' washes. */
export const PANEL_ART = [
  "radial-gradient(120% 70% at 100% 100%, rgba(247, 211, 218, 0.55) 0%, rgba(247, 211, 218, 0) 60%)",
  "radial-gradient(90% 60% at 100% 0%, rgba(214, 210, 243, 0.65) 0%, rgba(214, 210, 243, 0) 65%)",
];
/** The darkest spot of that art over the panel's base (the lilac corner), for contrast checks. */
export const PANEL_DARKEST = "#dcdcf6";

export const SR = {
  position: "absolute", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden",
  clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0,
};

export const GRADES = [9, 10, 11, 12];
export const TIMINGS = [
  { value: "school_year", label: "School year" },
  { value: "summer",      label: "Summer" },
  { value: "all_year",    label: "All year" },
];

/** "10, 11", or "9 to 12" for a run of three or more. Empty when none are marked. */
export function gradeText(list) {
  const gs = [...new Set((Array.isArray(list) ? list : []).filter((g) => GRADES.includes(g)))].sort((a, b) => a - b);
  if (!gs.length) return "";
  const run = gs.length >= 3 && gs.every((g, i) => i === 0 || g === gs[i - 1] + 1);
  return run ? `${gs[0]} to ${gs[gs.length - 1]}` : gs.join(", ");
}

/** A number the student or the model gave, as shown in the ledger; "" when there is none. */
export function shownNumber(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  return String(v).trim();
}

export const timingLabel = (t) => TIMINGS.find((x) => x.value === t)?.label || "";

/** A media query as state (matchMedia plus a change listener). */
export function useMedia(query) {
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

/** Fit a textarea's height to its text (where the browser cannot, through
 *  field-sizing, which .ob-rv-fit asks for). Collapsing it to measure would shrink
 *  the page for a moment, so the window's and the parent's scroll positions are
 *  put back: typing near the bottom never makes the page jump. */
const NATIVE_FIT = typeof CSS !== "undefined" && !!CSS.supports?.("field-sizing", "content");

export function growToFit(el) {
  if (!el || NATIVE_FIT) return;   // the browser sizes .ob-rv-fit itself, and never late
  const parent = el.parentElement;
  const top = parent ? parent.scrollTop : 0;
  const y = window.scrollY;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
  if (parent && parent.scrollTop !== top) parent.scrollTop = top;
  if (window.scrollY !== y) window.scrollTo(window.scrollX, y);
}

/** Keep a textarea fitted: on every value, when its width changes, and once the fonts land. */
export function useAutosize(ref, value) {
  useLayoutEffect(() => { growToFit(ref.current); }, [ref, value]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let width = el.clientWidth;
    let ro;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => {
        if (el.clientWidth !== width) { width = el.clientWidth; growToFit(el); }
      });
      ro.observe(el);
    }
    // Once the fonts land: ready can resolve before a web font has even started loading, so listen for loads too.
    let live = true;
    const refit = () => { if (live) growToFit(el); };
    const fonts = document.fonts;
    fonts?.ready?.then(refit);
    fonts?.addEventListener?.("loadingdone", refit);
    return () => { live = false; ro?.disconnect(); fonts?.removeEventListener?.("loadingdone", refit); };
  }, [ref]);
}

// Only what cannot be inline: hover, focus and pressed states, placeholders,
// the row dividers, and the reduced-motion and still rules.
const REVIEW_CSS = `
.ob-rv-input { width: 100%; box-sizing: border-box; background: #fff; color: ${TEXT}; border: 1.5px solid rgba(var(--ob-rv-a), 0.18); border-radius: ${R_INPUT}px; font-family: ${SANS}; font-weight: 500; transition: border-color .2s, box-shadow .2s; }
.ob-rv-input:focus { outline: none; border-color: var(--ob-rv-accent); box-shadow: 0 0 0 4px rgba(var(--ob-rv-a), 0.14); }
.ob-rv-input::placeholder, .ob-rv-bare::placeholder, .ob-rv-stmt::placeholder { color: ${TEXT_MUTED}; font-weight: 500; letter-spacing: 0; opacity: 1; }
.ob-rv-bare:focus { outline: none; }
.ob-rv-pill { background: #fff; color: ${TEXT_MUTED}; border: 1.5px solid rgba(var(--ob-rv-a), 0.18); border-radius: ${PILL}px; cursor: pointer; font-family: ${SANS}; font-weight: 600; font-size: 0.95rem; min-height: 44px; padding: 0 16px; transition: all .2s ${EASE_CSS}; }
.ob-rv-pill:hover:not([aria-pressed="true"]) { border-color: var(--ob-rv-accent); color: var(--ob-rv-text); }
.ob-rv-pill[aria-pressed="true"] { background: var(--ob-rv-btn); border-color: var(--ob-rv-btn); color: #fff; box-shadow: 0 4px 16px rgba(var(--ob-rv-a), 0.28); }
.ob-rv-primary { cursor: pointer; transition: transform .25s ${EASE_CSS}, box-shadow .25s ${EASE_CSS}, background .3s; }
.ob-rv-primary:not(:disabled):hover { transform: scale(1.04); box-shadow: 0 14px 40px rgba(var(--ob-rv-a), 0.45); }
.ob-rv-primary.ob-rv-wide:not(:disabled):hover { transform: scale(1.02); }
.ob-rv-primary:not(:disabled):active { transform: scale(0.97); }
.ob-rv-primary:disabled { opacity: 0.5; cursor: not-allowed; box-shadow: none; }
.ob-rv-primary[aria-busy="true"]:disabled { opacity: 0.85; cursor: progress; }
.ob-rv-quiet { background: transparent; color: ${TEXT_MUTED}; border: 0; cursor: pointer; transition: background .2s, color .2s; }
.ob-rv-quiet:hover { background: rgba(var(--ob-rv-a), 0.06); color: var(--ob-rv-text); }
.ob-rv-reword { background: rgba(255, 255, 255, 0.7); border: 1px solid rgba(255, 255, 255, 0.95); color: var(--ob-rv-panel-ink); cursor: pointer; box-shadow: 0 4px 14px rgba(var(--ob-rv-a), 0.08); transition: background .2s, box-shadow .2s; }
.ob-rv-reword:hover { background: #fff; box-shadow: 0 6px 18px rgba(var(--ob-rv-a), 0.14); }
.ob-rv-stmt { border: 1.5px solid transparent; background: transparent; resize: none; overflow: hidden; transition: background .25s, border-color .25s, box-shadow .25s; }
.ob-rv-stmt:hover { background: rgba(255, 255, 255, 0.45); }
.ob-rv-stmt:focus { outline: none; background: rgba(255, 255, 255, 0.85); border-color: var(--ob-rv-accent); box-shadow: 0 0 0 4px rgba(var(--ob-rv-a), 0.14); }
.ob-rv-stmtbox { scrollbar-width: thin; }
.ob-rv-fit { field-sizing: content; }
/* index.css forces 16px on every phone input (against iOS zoom); these are bigger than that, so keep their own size. */
@media (max-width: 768px) { textarea.ob-rv-stmt, input.ob-rv-input.ob-rv-n { font-size: var(--ob-rv-fs) !important; } }
.ob-rv-row { cursor: pointer; transition: background .2s; }
.ob-rv-row + .ob-rv-row::before { content: ""; position: absolute; top: 0; left: 12px; right: 12px; height: 1px; background: ${HAIR}; }
.ob-rv-row:hover { background: ${ROW}; }
.ob-rv-row:hover::before, .ob-rv-row:hover + .ob-rv-row::before { opacity: 0; }
.ob-rv-edit { border: 1px solid transparent; background: transparent; color: ${TEXT_MUTED}; cursor: pointer; transition: background .2s, color .2s, border-color .2s; }
.ob-rv-row:hover .ob-rv-edit, .ob-rv-edit:focus-visible { background: #fff; border-color: rgba(var(--ob-rv-a), 0.18); color: var(--ob-rv-text); }
.ob-rv-item, .ob-rv-add { background: ${ROW}; transition: background .2s, box-shadow .2s; }
.ob-rv-item:focus-within, .ob-rv-add:focus-within { background: #fff; box-shadow: 0 0 0 1.5px var(--ob-rv-accent), 0 0 0 5px rgba(var(--ob-rv-a), 0.12); }
.ob-rv-x { background: transparent; color: ${X_ICON}; border: 0; cursor: pointer; transition: background .2s, color .2s; }
.ob-rv-x:hover { background: rgba(20, 20, 19, 0.05); color: ${TEXT}; }
.ob-rv-addbtn { background: transparent; color: var(--ob-rv-text); border: 0; cursor: pointer; transition: background .2s, color .2s; }
.ob-rv-add.has-text .ob-rv-addbtn { background: var(--ob-rv-btn); color: #fff; }
.ob-rv-open:focus { outline: none; }
html.ob-still .ob-rv-root *, html.ob-still .ob-rv-root *::before { transition: none !important; }
@media (prefers-reduced-motion: reduce) {
  .ob-rv-input, .ob-rv-pill, .ob-rv-primary, .ob-rv-quiet, .ob-rv-reword, .ob-rv-stmt, .ob-rv-row, .ob-rv-edit, .ob-rv-item, .ob-rv-add, .ob-rv-x, .ob-rv-addbtn { transition: none; }
  .ob-rv-primary:not(:disabled):hover, .ob-rv-primary.ob-rv-wide:not(:disabled):hover, .ob-rv-primary:not(:disabled):active { transform: none; }
}
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-ob-review]")) {
  const el = document.createElement("style");
  el.dataset.obReview = "";
  el.textContent = REVIEW_CSS;
  document.head.appendChild(el);
}
