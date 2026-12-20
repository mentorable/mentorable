import { useEffect, useRef } from "react";
import { FOCUS_CLASS, WHITE, useAgentInk } from "../../agentUi.js";

// The list's checkbox: a real one, drawn in the accent, with a check, a dash
// for "some of them" (which the browser calls indeterminate), or empty.

const mark = (d) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${WHITE}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`)}")`;
const CHECK = mark("M19 7 10 16.5 5 11.5");
const DASH = mark("M6 12h12");

export default function Tick({ checked, mixed = false, disabled, style, ...rest }) {
  const ink = useAgentInk();
  const ref = useRef(null);
  // The browser clears this on every click, so it is set again after each draw.
  useEffect(() => { if (ref.current) ref.current.indeterminate = mixed; });
  const on = checked || mixed;
  return (
    <input ref={ref} type="checkbox" className={FOCUS_CLASS} checked={checked} disabled={disabled}
      aria-checked={mixed ? "mixed" : undefined} {...rest}
      style={{ appearance: "none", WebkitAppearance: "none", position: "relative", zIndex: 1, width: 22, height: 22, margin: 0,
        flexShrink: 0, boxSizing: "border-box", borderRadius: 6, borderWidth: 2, borderStyle: "solid",
        borderColor: on ? ink.button.bg : disabled ? "#b5b0a7" : "#78736a",
        backgroundColor: on ? ink.button.bg : disabled ? "#e3e0db" : WHITE,
        backgroundImage: on ? (mixed ? DASH : CHECK) : "none", backgroundPosition: "center", backgroundSize: "18px 18px",
        backgroundRepeat: "no-repeat", cursor: disabled ? "not-allowed" : "pointer", ...style }} />
  );
}
