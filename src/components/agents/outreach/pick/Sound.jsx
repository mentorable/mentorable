import { BORDER, FOCUS_CLASS, RADIUS, SANS, TEXT, TEXT_MUTED, WHITE, useAgentInk } from "../../agentUi.js";
import { Button, Counter, FieldLabel, INPUT_CLASS, SR_ONLY, inputStyle } from "../flowUi.jsx";
import { Example, RadioCards } from "../DetailsStep.jsx";
import { ASKS, LENGTHS, NOTE_MAX, PURPOSES, VOICES, labelOf } from "../options.js";

// How the emails sound: one line with a Change button, and the choices behind
// it. The defaults are good, so most students never open it.

function summaryOf(ask, choices) {
  const said = [
    ASKS.find((a) => a.key === ask)?.label || labelOf(PURPOSES, choices.purpose),
    labelOf(VOICES, choices.voice), labelOf(LENGTHS, choices.length), choices.note.trim() && "with your note",
  ].filter(Boolean);
  return said.map((s, i) => (i ? s.toLowerCase() : s)).join(", ");
}

/** The closed line. `row`: a full-width card that is one button (a phone);
 *  otherwise it sits beside what Beaker says. */
export function SoundLine({ ask, choices, open, onToggle, panelId, row }) {
  const ink = useAgentInk();
  const title = <span style={{ display: "block", fontSize: "0.97rem", fontWeight: 800, color: TEXT }}>How the emails sound</span>;
  const summary = <span style={{ display: "block", fontSize: "0.95rem", fontWeight: 600, color: TEXT_MUTED }}>{summaryOf(ask, choices)}</span>;
  const wired = { "aria-expanded": open, "aria-controls": open ? panelId : undefined, onClick: onToggle };
  if (row) {
    return (
      <button type="button" className={FOCUS_CLASS} {...wired}
        style={{ width: "100%", minHeight: 52, display: "flex", alignItems: "center", gap: 12, padding: "8px 14px",
          boxSizing: "border-box", border: `1px solid ${BORDER}`, background: WHITE, cursor: "pointer", textAlign: "left",
          fontFamily: SANS, lineHeight: 1.4, borderRadius: RADIUS.card }}>
        <span style={{ flex: 1, minWidth: 0 }}>{title}{summary}</span>
        <span style={{ flexShrink: 0, fontSize: "0.95rem", fontWeight: 700, color: ink.text }}>{open ? "Done" : "Change"}</span>
      </button>
    );
  }
  return (
    <div style={{ flex: "0 1 auto", maxWidth: 360, minWidth: 0, display: "flex", alignItems: "center", gap: 4, fontFamily: SANS,
      lineHeight: 1.4 }}>
      <div style={{ minWidth: 0 }}>{title}{summary}</div>
      <Button kind="quiet" {...wired} style={{ flexShrink: 0, padding: "8px 10px" }}>
        {open ? "Done" : "Change"}<span style={SR_ONLY}> how the emails sound</span>
      </Button>
    </div>
  );
}

export function SoundPanel({ id, ask, choices, onChoices, disabled }) {
  const voice = VOICES.find((v) => v.key === choices.voice);
  return (
    <fieldset id={id} disabled={disabled} style={{ margin: 0, minWidth: 0, padding: "14px 16px 16px", boxSizing: "border-box",
      background: WHITE, border: `1px solid ${BORDER}`, borderRadius: RADIUS.card, display: "flex", flexDirection: "column", gap: 18 }}>
      <legend style={SR_ONLY}>How the emails sound</legend>
      {!ask && (
        <RadioCards name="oa-purpose" legend="What would you like from them?" options={PURPOSES} value={choices.purpose}
          onChange={(purpose) => onChoices({ purpose })} />
      )}
      <div>
        <RadioCards name="oa-voice" legend="Voice" options={VOICES} value={choices.voice}
          onChange={(v) => onChoices({ voice: v })} columns="repeat(auto-fit, minmax(min(100%, 480px), 1fr))" />
        {voice && <Example text={voice.example} />}
      </div>
      <RadioCards name="oa-length" legend="Length" options={LENGTHS} value={choices.length}
        onChange={(length) => onChoices({ length })} columns="repeat(auto-fit, minmax(200px, 1fr))" />
      <div>
        <FieldLabel htmlFor="oa-note" optional hint="One true line in your own words. Beaker can use it in every email.">
          Anything Beaker should know?
        </FieldLabel>
        <textarea id="oa-note" className={INPUT_CLASS} rows={2} maxLength={NOTE_MAX} value={choices.note}
          aria-describedby="oa-note-count" onChange={(e) => onChoices({ note: e.target.value })}
          placeholder="I built a water-quality sensor for my school's pond last spring."
          style={{ ...inputStyle, resize: "vertical", minHeight: 70 }} />
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
          <Counter id="oa-note-count" n={choices.note.length} max={NOTE_MAX} />
        </div>
      </div>
    </fieldset>
  );
}
