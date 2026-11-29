import { useEffect, useRef, useState } from "react";
import { FOCUS_CLASS, SANS, TEXT, TEXT_MUTED, WHITE } from "../intakeTheme.js";
import { Glyph } from "../../ui/Icons.jsx";
import { HAIR, R_ICO, R_ITEM, R_SHEET, R_X, useAutosize } from "./reviewKit.js";

// "What's missing" and "What you're worried about": a short list of lines the
// student can reword, remove, or add to. The add row is a line waiting to be
// filled, pinned to the tile's foot. Whatever is typed there and not yet added
// still counts when the page saves (the page reads `pending`).

let seq = 0;
const nextKey = () => `n${++seq}`;

/**
 * @param items      the list (strings, kept exactly as typed)
 * @param onChange   (items) => void
 * @param pending    the add row's text
 * @param onPending  (text) => void
 * @param noun       "gap" | "worry": names the lines for screen readers
 */
export default function NoteList({
  headingId, title, hint, icon, items, onChange, pending, onPending, noun, addLabel, placeholder, emptyNote,
  oneCol, ink, A, style,
}) {
  const [keys, setKeys] = useState(() => items.map(() => nextKey()));
  const liveKeys = keys.length === items.length ? keys : items.map((_, i) => `r${i}`);
  const addRef = useRef(null);
  const xRefs = useRef({});
  const focusNext = useRef(null);    // after a removal: a remove button's key, or "add"

  useEffect(() => {
    const k = focusNext.current;
    if (!k) return;
    focusNext.current = null;
    (k === "add" ? addRef.current : xRefs.current[k])?.focus({ preventScroll: true });
  }, [items.length]);

  const Noun = noun[0].toUpperCase() + noun.slice(1);
  const hasText = !!pending.trim();

  const add = () => {
    const v = pending.trim();
    if (!v) { addRef.current?.focus(); return; }
    onChange([...items, v]);
    setKeys([...liveKeys, nextKey()]);
    onPending("");
    addRef.current?.focus();
  };
  const remove = (i) => {
    focusNext.current = liveKeys[i + 1] ?? liveKeys[i - 1] ?? "add";
    onChange(items.filter((_, j) => j !== i));
    setKeys(liveKeys.filter((_, j) => j !== i));
  };

  return (
    <section aria-labelledby={headingId} style={{
      background: WHITE, border: `1px solid ${HAIR}`, borderRadius: R_SHEET, boxShadow: `0 4px 30px rgba(${A},0.06)`,
      padding: oneCol ? "20px 16px 14px" : "22px 22px 18px", display: "flex", flexDirection: "column", minWidth: 0, ...style,
    }}>
      <h2 id={headingId} style={{
        margin: 0, display: "flex", alignItems: "center", gap: 10, fontFamily: SANS, fontWeight: 800, fontSize: "1.3rem",
        letterSpacing: "-0.015em", lineHeight: 1.25, color: TEXT,
      }}>
        <span aria-hidden="true" style={{
          width: 34, height: 34, borderRadius: R_ICO, display: "grid", placeItems: "center", flexShrink: 0,
          background: `rgba(${A},0.06)`, color: ink.text,
        }}>
          <Glyph kind={icon} size={18} />
        </span>
        {title}
      </h2>
      <p style={{ margin: "6px 0 0", fontFamily: SANS, fontSize: "0.95rem", lineHeight: 1.55, fontWeight: 500, color: TEXT_MUTED, textWrap: "pretty" }}>
        {hint}
      </p>

      {items.length ? (
        <ul style={{ listStyle: "none", margin: "14px 0 6px", padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
          {items.map((item, i) => (
            <Line key={liveKeys[i]} value={item} label={`${Noun} ${i + 1}`} placeholder={placeholder}
              xRef={(el) => { if (el) xRefs.current[liveKeys[i]] = el; else delete xRefs.current[liveKeys[i]]; }}
              onChange={(v) => onChange(items.map((x, j) => (j === i ? v : x)))}
              onRemove={() => remove(i)} />
          ))}
        </ul>
      ) : (
        <p style={{ margin: "14px 0 12px", fontFamily: SANS, fontSize: "0.95rem", fontWeight: 500, color: TEXT_MUTED, lineHeight: 1.5 }}>
          {emptyNote}
        </p>
      )}

      <div className={`ob-rv-add${hasText ? " has-text" : ""}`} style={{
        marginTop: "auto", display: "flex", alignItems: "center", gap: 4, borderRadius: R_ITEM, padding: "2px 2px 2px 4px",
      }}>
        <input ref={addRef} type="text" className="ob-rv-bare" value={pending} placeholder={addLabel} aria-label={addLabel}
          onChange={(e) => onPending(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          style={{
            flex: 1, minWidth: 0, border: 0, background: "transparent", minHeight: 44, padding: "0 10px",
            fontFamily: SANS, fontSize: "1rem", fontWeight: 500, color: TEXT,
          }} />
        <button type="button" onClick={add} aria-label={`Add ${noun}`} className={`ob-rv-addbtn ${FOCUS_CLASS}`} style={{
          width: 44, height: 44, borderRadius: R_X, display: "grid", placeItems: "center", padding: 0, flexShrink: 0,
        }}>
          <Glyph kind="plus" size={18} />
        </button>
      </div>
    </section>
  );
}

function Line({ value, label, placeholder, xRef, onChange, onRemove }) {
  const ref = useRef(null);
  useAutosize(ref, value);
  return (
    <li className="ob-rv-item" style={{ display: "flex", alignItems: "flex-start", gap: 4, borderRadius: R_ITEM, padding: "2px 2px 2px 4px" }}>
      <textarea ref={ref} rows={1} className="ob-rv-bare ob-rv-fit" value={value} aria-label={label} placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        style={{
          flex: 1, minWidth: 0, minHeight: 44, display: "block", border: 0, background: "transparent", resize: "none",
          overflow: "hidden", padding: 10, margin: 0, fontFamily: SANS, fontSize: "1rem", lineHeight: 1.5, fontWeight: 600, color: TEXT,
        }} />
      <button ref={xRef} type="button" onClick={onRemove} aria-label={`Remove ${label.toLowerCase()}`} className={`ob-rv-x ${FOCUS_CLASS}`}
        style={{ width: 44, height: 44, borderRadius: R_X, display: "grid", placeItems: "center", padding: 0, flexShrink: 0 }}>
        <Glyph kind="close" size={16} />
      </button>
    </li>
  );
}
