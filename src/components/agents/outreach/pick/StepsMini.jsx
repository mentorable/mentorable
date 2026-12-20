import { Glyph } from "../../Icons.jsx";
import { BORDER, SANS, TEXT, TEXT_MUTED, WHITE, useAgentInk } from "../../agentUi.js";
import { SR_ONLY } from "../flowUi.jsx";

// The step rail in one line beside the page's title, for the Pick step, where
// the list needs the height. Same steps and marks as StepRail. On a phone,
// "Step 3 of 5".

export default function StepsMini({ steps, current, isMobile }) {
  const ink = useAgentInk();
  const at = Math.max(0, steps.findIndex((s) => s.key === current));
  if (isMobile) {
    return (
      <p style={{ margin: "0 0 0 auto", fontFamily: SANS, fontSize: "0.93rem", fontWeight: 700, color: TEXT_MUTED,
        whiteSpace: "nowrap" }}>
        Step {at + 1} of {steps.length}
      </p>
    );
  }
  return (
    <ol aria-label="Steps" style={{ listStyle: "none", margin: "0 0 0 auto", padding: 0, display: "flex", flexWrap: "wrap",
      gap: "4px 20px", fontFamily: SANS }}>
      {steps.map((s, i) => {
        const done = i < at;
        const on = i === at;
        const look = on ? { background: ink.button.bg, color: ink.button.fg, borderColor: ink.button.bg }
          : done ? { background: ink.soft, color: ink.onSoft, borderColor: ink.soft }
          : { background: WHITE, color: TEXT_MUTED, borderColor: BORDER };
        return (
          <li key={s.key} aria-current={on ? "step" : undefined}
            style={{ display: "flex", alignItems: "center", gap: 7, fontSize: "0.95rem", fontWeight: on ? 800 : 600,
              color: on ? TEXT : TEXT_MUTED, lineHeight: 1.3 }}>
            <span aria-hidden="true" style={{ width: 26, height: 26, borderRadius: "50%", borderWidth: 2, borderStyle: "solid",
              boxSizing: "border-box", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "0.9rem",
              fontWeight: 800, ...look }}>
              {done ? <Glyph kind="check" size={14} /> : i + 1}
            </span>
            {s.label}
            <span style={SR_ONLY}>{done ? ", done" : on ? ", current step" : ""}</span>
          </li>
        );
      })}
    </ol>
  );
}
