import { useEffect, useId, useRef, useState } from "react";
import Sheet from "../../../ui/Sheet.jsx";
import { Button, Heading, Notice } from "../../../ui/kit.jsx";
import { agentErrorMessage } from "../../../../lib/agentsApi.js";
import { BORDER, FOCUS_CLASS, RADIUS, SANS, TEXT, TEXT_MID, TEXT_MUTED, WHITE, useAgentInk } from "../../agentUi.js";
import { OUTCOME_GROUPS, goesOnPortfolio, outcomeOf, portfolioPath } from "./todoRules.js";

// "How did it end?": the student says how a conversation finished, from the
// board (a card in Done, or one just moved to Closed) or the card's own page.
// One choice from two groups, "It went somewhere" and "It stopped", each in
// plain words with a short line under it. Save records it; "Not now" closes
// and records nothing.
//
// When the end is something real to show (a shadow day, a project, a spot,
// a program), the sheet then offers "Add to Portfolio": the Portfolio's own
// add form, filled in with what the card knows. Nothing goes on the
// Portfolio until the student saves that form there.
//
// onSave(outcome): async; throws (an AgentApiError) on a refusal, and the
// sheet says why and stays open. onSaved(outcome) once it landed.
// onAddToPortfolio(path) follows the link. onClose() closes.

export default function OutcomeSheet({ card, onSave, onSaved, onAddToPortfolio, onClose }) {
  const ink = useAgentInk();
  const headId = useId();
  const [picked, setPicked] = useState(card?.outcome && outcomeOf(card.outcome) ? card.outcome : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(null);   // the outcome, once it landed and the Portfolio step shows
  const nextRef = useRef(null);
  const name = (card?.name || "").trim() || "them";

  // The step after saving takes the place of the choices, so focus goes to
  // its first button rather than being lost with the old ones.
  useEffect(() => {
    if (saved) nextRef.current?.focus();
  }, [saved]);

  const save = async () => {
    if (busy || !picked) return;
    setBusy(true); setError("");
    try {
      await onSave(picked);
      onSaved?.(picked);
      if (goesOnPortfolio(picked) && portfolioPath(card, picked)) { setSaved(picked); setBusy(false); return; }
      onClose();
    } catch (e) {
      setError(agentErrorMessage(e) || "That didn't save. Try again in a moment.");
      setBusy(false);
    }
  };

  if (saved) {
    const o = outcomeOf(saved);
    return (
      <Sheet onClose={onClose} labelledBy={headId} width={520}>
        <Heading id={headId} style={{ fontSize: "1.35rem", margin: "0 0 8px" }}>Saved: {o.short}</Heading>
        <p style={{ margin: "0 0 18px", fontFamily: SANS, fontSize: "1rem", color: TEXT_MID, lineHeight: 1.6 }}>
          That's worth putting on your Portfolio. Beaker fills in what the card knows, and you can change
          any of it there. Nothing is added until you save it.
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          <Button kind="primary" ref={nextRef} onClick={() => onAddToPortfolio?.(portfolioPath(card, saved))} style={{ flex: "1 1 200px" }}>
            Add to Portfolio
          </Button>
          <Button kind="secondary" onClick={onClose} style={{ flex: "0 0 auto" }}>
            Not now
          </Button>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet onClose={onClose} locked={busy} labelledBy={headId} width={740}>
      <Heading id={headId} style={{ fontSize: "1.35rem", margin: "0 0 6px" }}>How did it end with {name}?</Heading>
      <p style={{ margin: "0 0 16px", fontFamily: SANS, fontSize: "1rem", color: TEXT_MID, lineHeight: 1.6 }}>
        Pick the one that fits best. It stays on your board, and only you see it.
      </p>

      {OUTCOME_GROUPS.map((g) => (
        <fieldset key={g.key} style={{ border: "none", margin: "0 0 16px", padding: 0, minWidth: 0 }}>
          <legend style={{ padding: 0, margin: "0 0 8px", fontFamily: SANS, fontSize: "1rem", fontWeight: 800, color: TEXT }}>
            {g.label}
          </legend>
          {/* Two columns where they fit, so the whole choice and Save show at once on a laptop. */}
          <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 300px), 1fr))" }}>
            {g.items.map((o) => {
              const on = picked === o.key;
              return (
                <label key={o.key} style={{ display: "flex", alignItems: "flex-start", gap: 12, minHeight: 44,
                  boxSizing: "border-box", padding: "10px 14px", borderRadius: RADIUS.control, cursor: busy ? "default" : "pointer",
                  background: on ? ink.softer : WHITE, border: `1.5px solid ${on ? ink.ring : BORDER}` }}>
                  <input type="radio" name={`${headId}-outcome`} value={o.key} checked={on} disabled={busy}
                    className={FOCUS_CLASS} onChange={() => setPicked(o.key)}
                    style={{ margin: "3px 0 0", width: 18, height: 18, flexShrink: 0, accentColor: ink.button.bg, cursor: "inherit" }} />
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: "block", fontFamily: SANS, fontSize: "1rem", fontWeight: 700, color: TEXT, lineHeight: 1.35 }}>
                      {o.choice}
                    </span>
                    <span style={{ display: "block", marginTop: 2, fontFamily: SANS, fontSize: "0.9rem", fontWeight: 500,
                      color: TEXT_MUTED, lineHeight: 1.45 }}>
                      {o.hint}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}

      <div aria-live="assertive">
        {error && <Notice tone="error" style={{ margin: "0 0 14px" }}>{error}</Notice>}
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, paddingTop: 4 }}>
        <Button kind="primary" onClick={save} busy={busy} disabled={!picked} style={{ flex: "1 1 200px" }}>
          {busy ? "Saving" : "Save"}
        </Button>
        <Button kind="secondary" onClick={onClose} disabled={busy} style={{ flex: "0 0 auto" }}>
          Not now
        </Button>
      </div>
    </Sheet>
  );
}
