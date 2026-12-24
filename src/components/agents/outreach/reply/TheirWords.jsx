import { useId, useState } from "react";
import { ChevronGlyph } from "../../Icons.jsx";
import { BORDER, FOCUS_CLASS, RADIUS, SANS, SURFACE, TEXT, TEXT_MUTED, WHITE, useAgentInk } from "../../agentUi.js";
import { textOnPage } from "../flowUi.jsx";

// A pasted reply's own words. Folded away until asked for on older replies
// (they are someone else's, and the summary usually says enough); on the
// latest reply in the conversation they stand open (`shown`), under a small
// "Their words" label, so the student can read them while writing back. A
// long reply scrolls inside its own box, which takes keyboard focus for that.

const box = {
  margin: "4px 0 0", padding: "12px 14px", border: `1px solid ${BORDER}`, borderRadius: RADIUS.control, fontFamily: SANS,
  fontSize: "0.98rem", color: TEXT, lineHeight: 1.6, whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 360,
  overflowY: "auto", boxSizing: "border-box",
};

export default function TheirWords({ text, label = "Show their reply", shown = false }) {
  const ink = useAgentInk();
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!text) return null;
  if (shown) {
    return (
      <div style={{ minWidth: 0 }}>
        <p id={id} style={{ margin: 0, fontFamily: SANS, fontSize: "0.9rem", fontWeight: 800, color: TEXT_MUTED }}>Their words</p>
        <div role="region" aria-labelledby={id} tabIndex={0} className={FOCUS_CLASS} style={{ ...box, background: WHITE, marginTop: 6 }}>
          {text}
        </div>
      </div>
    );
  }
  return (
    <div>
      <button type="button" className={FOCUS_CLASS} aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((v) => !v)}
        style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 44, padding: "0 6px", marginLeft: -6, border: "none",
          background: "none", cursor: "pointer", borderRadius: 10, fontFamily: SANS, fontSize: "0.96rem", fontWeight: 700,
          color: textOnPage(ink) }}>
        <ChevronGlyph size={12} up={open} />
        {open ? "Hide their reply" : label}
      </button>
      {open && <p id={id} style={{ ...box, background: SURFACE }}>{text}</p>}
    </div>
  );
}
