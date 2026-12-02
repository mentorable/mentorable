import { Glyph } from "./Icons.jsx";
import { BORDER, SANS, TEXT, TEXT_MUTED, WHITE, useAgentInk } from "./agentUi.js";
import { useIsMobile } from "../../hooks/useIsMobile.js";

// The progress rail over a flow: numbered circles joined by a line (the
// accent up to the current step, grey after). The numbers are there because
// the steps are a real sequence. Done steps get a check. On a phone the
// labels would crowd, so only the circles show and one line underneath names
// the current step.

const DOT = 30;

const SR_ONLY = {
  position: "absolute", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden",
  clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0,
};

function Dot({ done, on, n, ink }) {
  const look = on ? { background: ink.button.bg, color: ink.button.fg, border: `2px solid ${ink.button.bg}` }
    : done ? { background: ink.soft, color: ink.onSoft, border: `2px solid ${ink.soft}` }
    : { background: WHITE, color: TEXT_MUTED, border: `2px solid ${BORDER}` };
  return (
    <span aria-hidden="true" style={{ position: "relative", zIndex: 1, width: DOT, height: DOT, borderRadius: "50%",
      display: "flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box", fontSize: "0.95rem",
      fontWeight: 800, fontVariantNumeric: "tabular-nums", ...look }}>
      {done ? <Glyph kind="check" size={16} /> : n}
    </span>
  );
}

/** steps: [{ key, label }]. current: the current step's key (or its index).
 *  allDone: every step is done (the results are in), so no step is
 *  "current". `agent` is accepted and ignored (the page header already shows
 *  who is helping). */
export default function StepRail({ steps, current, allDone = false }) {
  const ink = useAgentInk();
  const narrow = useIsMobile(560);
  const found = typeof current === "number" ? current : steps.findIndex((s) => s.key === current);
  const at = Math.min(Math.max(found, 0), steps.length - 1);

  return (
    <div style={{ fontFamily: SANS }}>
      <ol aria-label="Steps" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", alignItems: "flex-start" }}>
        {steps.map((s, i) => {
          const done = i < at || allDone;
          const on = i === at && !allDone;
          return (
            <li key={s.key} aria-current={on ? "step" : undefined}
              style={{ flex: "1 1 0", minWidth: 0, position: "relative", display: "flex", flexDirection: "column",
                alignItems: "center", textAlign: "center" }}>
              {i > 0 && (
                <span aria-hidden="true" style={{ position: "absolute", top: DOT / 2 - 1, right: "50%", width: "100%", height: 2,
                  background: i <= at || allDone ? ink.ring : BORDER }} />
              )}
              <Dot done={done} on={on} n={i + 1} ink={ink} />
              <span style={narrow ? SR_ONLY : { marginTop: 8, fontSize: "0.95rem", lineHeight: 1.3, padding: "0 4px",
                fontWeight: on ? 800 : 600, color: on ? TEXT : TEXT_MUTED, overflowWrap: "anywhere" }}>
                {s.label}
              </span>
              <span style={SR_ONLY}>{done ? ", done" : on ? ", current step" : ""}</span>
            </li>
          );
        })}
      </ol>
      {narrow && steps[at] && (
        <p aria-hidden="true" style={{ margin: "10px 0 0", fontSize: "0.95rem", fontWeight: 700, color: TEXT }}>
          {allDone ? "All steps done" : `Step ${at + 1} of ${steps.length}: ${steps[at].label}`}
        </p>
      )}
    </div>
  );
}
