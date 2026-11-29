import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { FOCUS_CLASS, SANS, TEXT, TEXT_MUTED, WHITE } from "../intakeTheme.js";
import { AMBER_TEXT, DANGER } from "../../ui/tokens.js";
import { Glyph } from "../../ui/Icons.jsx";
import { readableOn } from "../../../lib/theme.js";
import {
  GRADES, HAIR, PILL, R_OPEN, R_ROW, ROW, TIMINGS, gradeText, shownNumber, timingLabel, useAutosize,
} from "./reviewKit.js";

// The ledger: one row per written-up activity, its facts in aligned columns
// (one column of stacked facts on a phone). One row at a time opens in place
// into its editor; edits live in the page's state, so closing a row (Done,
// Escape, or opening another) keeps them. Nothing is saved until the main button.

const COLS = "minmax(0, 1fr) 6.75rem 6.75rem 4.25rem 6.25rem 44px";
const TABLE_MIN = 700;           // narrower than this, the columns leave the name no room: rows stack their facts
const STACK4_MIN = 620;          // narrower than this, four stacked facts wrap their labels ("Hours a / week"): two by two
const DESC_MAX = 150;
const DESC_LOW = 135;            // from here the count turns amber: running low

/**
 * @param acts      the draft's enriched_activities
 * @param keys      a stable key per activity (same order)
 * @param titleFor  (id) => the activity's name from the student's record
 * @param openKey   the key of the open row, or null
 * @param onOpen    (key) => void
 * @param onClose   () => void
 * @param onPatch   (index, patch) => void
 * @param onRemove  (index) => void
 */
export default function Ledger({ acts, keys, titleFor, openKey, onOpen, onClose, onPatch, onRemove, oneCol, ink, A }) {
  const editRefs = useRef({});
  const returnTo = useRef(null);      // the row whose pencil takes focus once its editor closes
  const userOpened = useRef(false);   // an editor opened by the student (not on first paint) takes focus

  // After an editor closes (or a row is removed), focus goes back to a pencil.
  useEffect(() => {
    const key = returnTo.current;
    if (!key || openKey === key) return;
    returnTo.current = null;
    editRefs.current[key]?.focus({ preventScroll: true });
  }, [openKey, acts.length]);

  const open = (key) => { userOpened.current = true; onOpen(key); };
  const close = (key) => { returnTo.current = key; onClose(); };
  const remove = (i) => {
    // Focus lands on the next row's pencil, or the one before when it was the last.
    returnTo.current = keys[i + 1] ?? keys[i - 1] ?? null;
    onRemove(i);
  };

  // The ledger's own width decides between columns, four stacked facts, and
  // facts two by two (a window between the phone layout and a wide desktop gives
  // it under 700px; around 1024px wide it gets under 620).
  const boxRef = useRef(null);
  const [fit, setFit] = useState("table");
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const check = () => {
      const w = el.clientWidth;
      setFit(w >= TABLE_MIN ? "table" : w >= STACK4_MIN ? "stacked" : "pairs");
    };
    check();
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const layout = oneCol ? "phone" : fit;

  const flab = { display: "block", fontFamily: SANS, fontSize: "0.9rem", fontWeight: 600, color: TEXT_MUTED, marginBottom: 6 };

  return (
    <div ref={boxRef} role="list" aria-label="Activities" style={{ padding: oneCol ? "0 8px 8px" : "0 16px 8px" }}>
      {layout === "table" && (
        <div aria-hidden="true" style={{
          display: "grid", gridTemplateColumns: COLS, columnGap: 10, alignItems: "end", whiteSpace: "nowrap",
          padding: "10px 12px", borderBottom: `1px solid ${HAIR}`,
          fontFamily: SANS, fontSize: "0.9rem", fontWeight: 600, lineHeight: 1.25, color: TEXT_MUTED,
        }}>
          <span>Activity</span><span>Hours a week</span><span>Weeks a year</span><span>Grades</span><span>When</span><span />
        </div>
      )}
      {acts.map((a, i) => {
        const key = keys[i];
        const title = titleFor(a?.id);
        return key === openKey ? (
          <OpenCard key={key} a={a || {}} title={title} oneCol={oneCol} ink={ink} A={A} takeFocus={userOpened.current}
            onPatch={(patch) => onPatch(i, patch)} onDone={() => close(key)} onRemove={() => remove(i)} />
        ) : (
          <Row key={key} a={a || {}} title={title} layout={layout} ink={ink} flab={flab}
            editRef={(el) => { if (el) editRefs.current[key] = el; else delete editRefs.current[key]; }}
            onOpen={() => open(key)} />
        );
      })}
    </div>
  );
}

/** A quiet cue where the record has nothing yet: never a 0 or a dash that reads as a fact. */
function AddCue({ children = "Add" }) {
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 5, fontFamily: SANS, fontSize: "0.92rem", fontWeight: 600,
      color: TEXT_MUTED, lineHeight: 1.3,
    }}>
      <Glyph kind="plus" size={14} />{children}
    </span>
  );
}

const ROW_GRID = {
  table: { cols: COLS, areas: `"name hrs wks grd when edit" "desc desc desc desc desc ."`, rowGap: 6 },
  stacked: { cols: "repeat(4, minmax(0, 1fr)) 44px", areas: `"name name name name edit" "desc desc desc desc desc" "hrs wks grd when ."`, rowGap: 12 },
  pairs: { cols: "minmax(0, 1fr) minmax(0, 1fr) 44px", areas: `"name name edit" "desc desc desc" "hrs wks wks" "grd when when"`, rowGap: 12 },
};
ROW_GRID.phone = ROW_GRID.pairs;

function Row({ a, title, layout, ink, flab, editRef, onOpen }) {
  const grid = ROW_GRID[layout];
  const hours = shownNumber(a.hours_per_week);
  const weeks = shownNumber(a.weeks_per_year);
  const grades = gradeText(a.grade_levels);
  const when = timingLabel(a.timing);
  const role = (a.position || "").trim();
  const desc = (a.description || "").trim();
  const num = { fontFamily: SANS, fontWeight: 700, fontSize: "1.45rem", letterSpacing: "-0.01em", color: TEXT, lineHeight: 1, overflowWrap: "anywhere" };
  const cell = (area, label, content) => (
    // Stacked, a label that wraps would push its value down: values line up along the bottom instead.
    <div style={{ gridArea: area, minWidth: 0, ...(layout === "table" ? {} : { alignSelf: "end" }) }}>
      {layout !== "table" && <span style={flab}>{label}</span>}
      {content}
    </div>
  );

  return (
    <div role="listitem" className="ob-rv-row" onClick={onOpen} style={{
      position: "relative", display: "grid", alignItems: "center", columnGap: 10, rowGap: grid.rowGap,
      padding: "16px 12px", borderRadius: R_ROW, gridTemplateColumns: grid.cols, gridTemplateAreas: grid.areas,
    }}>
      <div style={{ gridArea: "name", minWidth: 0 }}>
        <h3 style={{
          margin: 0, fontFamily: SANS, fontWeight: 800, fontSize: "1.18rem", lineHeight: 1.25, letterSpacing: "-0.012em",
          color: TEXT, overflowWrap: "anywhere",
        }}>{title}</h3>
        <span style={{ display: "block", marginTop: 3, lineHeight: 1.35 }}>
          {role
            ? <span style={{ fontFamily: SANS, fontSize: "0.95rem", fontWeight: 600, color: readableOn(ink.text, ROW, 4.5), lineHeight: 1.35, overflowWrap: "anywhere" }}>{role}</span>
            : <AddCue>Add your role</AddCue>}
        </span>
      </div>
      {cell("hrs", "Hours a week", hours ? <span style={num}>{hours}</span> : <AddCue />)}
      {cell("wks", "Weeks a year", weeks ? <span style={num}>{weeks}</span> : <AddCue />)}
      {cell("grd", "Grades", grades
        ? <span style={{ fontFamily: SANS, fontSize: "1.15rem", fontWeight: 700, color: TEXT, letterSpacing: "-0.005em", lineHeight: 1.1 }}>{grades}</span>
        : <AddCue />)}
      {cell("when", "When", when
        ? <span style={{ fontFamily: SANS, fontSize: "0.95rem", fontWeight: 600, color: TEXT, lineHeight: 1.3 }}>{when}</span>
        : <AddCue />)}
      <button ref={editRef} type="button" aria-label={`Edit ${title}`} className={`ob-rv-edit ${FOCUS_CLASS}`}
        onClick={(e) => { e.stopPropagation(); onOpen(); }}
        style={{ gridArea: "edit", width: 44, height: 44, borderRadius: 14, display: "grid", placeItems: "center", padding: 0 }}>
        <Glyph kind="pencil" size={19} />
      </button>
      <p style={{
        gridArea: "desc", margin: 0, maxWidth: "44em", fontFamily: SANS, fontSize: "1rem", lineHeight: 1.6, fontWeight: 500,
        color: TEXT_MUTED, textWrap: "pretty", overflowWrap: "anywhere",
      }}>
        {desc || <AddCue>Add a description</AddCue>}
      </p>
    </div>
  );
}

function OpenCard({ a, title, oneCol, ink, A, takeFocus, onPatch, onDone, onRemove }) {
  const id = useId();
  const reduce = !!useReducedMotion();
  const cardRef = useRef(null);
  const roleRef = useRef(null);
  const descRef = useRef(null);
  const desc = a.description || "";
  useAutosize(descRef, desc);

  // Opened by the student: bring it into view and move focus in. A touch screen
  // gets focus on the card itself, so the keyboard does not cover what just opened.
  useLayoutEffect(() => {
    if (!takeFocus) return;
    const card = cardRef.current;
    if (!card) return;
    const coarse = window.matchMedia?.("(pointer: coarse)").matches;
    (coarse ? card : roleRef.current || card).focus({ preventScroll: true });
    const r = card.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) {
      const still = document.documentElement.classList.contains("ob-still");
      card.scrollIntoView({ block: "start", behavior: reduce || still ? "auto" : "smooth" });
    }
    // Only when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const n = desc.length;
  const label = { display: "block", fontFamily: SANS, fontSize: "0.95rem", fontWeight: 700, color: TEXT, margin: "0 0 6px" };
  const input = { minHeight: 48, padding: "0 18px", fontSize: "1rem" };
  const grades = Array.isArray(a.grade_levels) ? a.grade_levels : [];

  return (
    <div ref={cardRef} role="listitem" tabIndex={-1} className="ob-rv-open" aria-labelledby={`${id}-t`}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onDone(); } }}
      style={{
        margin: "6px 0", padding: oneCol ? "18px 16px 14px" : "22px 22px 18px", borderRadius: R_OPEN, background: WHITE,
        border: `1.5px solid ${ink.accent}`, boxShadow: `0 0 0 5px rgba(${A},0.09), 0 14px 34px rgba(${A},0.12)`,
        scrollMarginTop: 16,
      }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, marginBottom: 18 }}>
        <h3 id={`${id}-t`} style={{
          margin: 0, minWidth: 0, fontFamily: SANS, fontWeight: 800, fontSize: "1.3rem", letterSpacing: "-0.015em",
          lineHeight: 1.25, color: TEXT, overflowWrap: "anywhere",
        }}>{title}</h3>
        <button type="button" onClick={onDone} className={`ob-rv-primary ${FOCUS_CLASS}`} style={{
          flex: "none", minHeight: 44, border: 0, borderRadius: PILL, padding: "0.7rem 1.4rem", fontFamily: SANS, fontWeight: 600,
          fontSize: "0.9rem", background: ink.button.bg, color: ink.button.fg, boxShadow: `0 6px 24px rgba(${A},0.35)`,
        }}>Done</button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: oneCol ? "minmax(0, 1fr)" : "minmax(0, 1fr) minmax(0, 1fr)", gap: "16px 14px" }}>
        <div>
          <label htmlFor={`${id}-role`} style={label}>Your role</label>
          <input ref={roleRef} id={`${id}-role`} className="ob-rv-input" value={a.position || ""} maxLength={50}
            onChange={(e) => onPatch({ position: e.target.value })} style={input} />
        </div>
        <div>
          <label htmlFor={`${id}-org`} style={label}>Organization</label>
          <input id={`${id}-org`} className="ob-rv-input" value={a.organization || ""} maxLength={100}
            onChange={(e) => onPatch({ organization: e.target.value })} style={input} />
        </div>
        <div style={{ gridColumn: "1 / -1" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, marginBottom: 6 }}>
            <label htmlFor={`${id}-desc`} style={{ ...label, margin: 0 }}>Description</label>
            <span id={`${id}-count`} style={{
              fontFamily: SANS, fontSize: "0.9rem", fontWeight: 600, fontVariantNumeric: "tabular-nums",
              color: n > DESC_MAX ? DANGER : n >= DESC_LOW ? AMBER_TEXT : TEXT_MUTED,
            }}>{n}/{DESC_MAX}</span>
          </div>
          <textarea ref={descRef} id={`${id}-desc`} className="ob-rv-input ob-rv-fit" value={desc} maxLength={DESC_MAX} rows={2}
            aria-describedby={`${id}-count`}
            onChange={(e) => onPatch({ description: e.target.value })}
            style={{ display: "block", padding: "14px 18px", fontSize: "1rem", lineHeight: 1.6, resize: "none", overflow: "hidden" }} />
        </div>

        <div style={{ gridColumn: "1 / -1", display: "flex", flexWrap: "wrap", gap: oneCol ? "16px 14px" : "16px 28px" }}>
          <div style={{ display: "flex", gap: 14, ...(oneCol ? { width: "100%" } : {}) }}>
            {[
              ["hours_per_week", "Hours a week", "decimal", "hrs"],
              ["weeks_per_year", "Weeks a year", "numeric", "wks"],
            ].map(([field, text, mode, slug]) => (
              <div key={field} style={oneCol ? { flex: 1, minWidth: 0 } : { width: 112 }}>
                <label htmlFor={`${id}-${slug}`} style={label}>{text}</label>
                <input id={`${id}-${slug}`} className="ob-rv-input ob-rv-n" inputMode={mode} value={a[field] ?? ""}
                  onChange={(e) => onPatch({ [field]: e.target.value === "" ? null : e.target.value })}
                  style={{ ...input, fontWeight: 700, fontSize: "1.15rem", "--ob-rv-fs": "1.15rem" }} />
              </div>
            ))}
          </div>
          <div>
            <span id={`${id}-grd`} style={label}>Grades</span>
            <div role="group" aria-labelledby={`${id}-grd`} style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {GRADES.map((g) => {
                const on = grades.includes(g);
                return (
                  <button key={g} type="button" aria-pressed={on} className={`ob-rv-pill ${FOCUS_CLASS}`}
                    onClick={() => onPatch({
                      grade_levels: on ? grades.filter((x) => x !== g) : [...grades, g].sort((x, y) => x - y),
                    })}
                    style={{ width: 50, padding: 0 }}>{g}</button>
                );
              })}
            </div>
          </div>
          <div>
            <span id={`${id}-when`} style={label}>When</span>
            <div role="group" aria-labelledby={`${id}-when`} style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {TIMINGS.map((t) => {
                const on = a.timing === t.value;
                return (
                  <button key={t.value} type="button" aria-pressed={on} className={`ob-rv-pill ${FOCUS_CLASS}`}
                    onClick={() => onPatch({ timing: on ? null : t.value })}>{t.label}</button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div style={{
        display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap",
        marginTop: 16, paddingTop: 12, borderTop: `1px solid ${HAIR}`,
      }}>
        <button type="button" onClick={onRemove} className={`ob-rv-quiet ${FOCUS_CLASS}`} style={{
          minHeight: 44, borderRadius: PILL, padding: oneCol ? "0.7rem 1rem 0.7rem 4px" : "0.7rem 1rem",
          display: "inline-flex", alignItems: "center", gap: 8, fontFamily: SANS, fontWeight: 600, fontSize: "0.95rem",
        }}>
          <Glyph kind="trash" size={18} />Remove this activity
        </button>
        {!oneCol && (
          <span style={{ fontFamily: SANS, fontSize: "0.92rem", fontWeight: 500, color: TEXT_MUTED }}>Changes stay here until you save.</span>
        )}
      </div>
    </div>
  );
}
