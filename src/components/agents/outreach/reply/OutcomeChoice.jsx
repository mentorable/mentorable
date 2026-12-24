import { useState } from "react";
import { AnimatePresence } from "framer-motion";
import Sheet from "../Sheet.jsx";
import { BORDER, RADIUS, SANS, TEXT, TEXT_MUTED, WHITE, useAgentInk } from "../../agentUi.js";
import { Button, CHOICE_CLASS, Notice } from "../flowUi.jsx";
import { OUTCOMES, labelFor } from "../../../../lib/outreach.js";
import { agentErrorMessage } from "../../../../lib/agentsApi.js";
import { OUTCOME_GROUPS, goesOnPortfolio, portfolioPath } from "../todo/todoRules.js";

// "How did it end?" on the review page's header: the card's outcome, or the
// way to record one. `side`: it sits at the header's top right (the reply
// screen), where an outcome not yet recorded is a plain button. Four outcomes are something real for the Portfolio, and
// "Add to Portfolio" opens the Portfolio's own add form filled in; nothing is
// written there until the student saves it. The words and the Portfolio link
// are the To do zone's (todo/todoRules.js), so the board and this page agree.

export default function OutcomeChoice({ contact, api, onContact, navigate, announce, side = false }) {
  const ink = useAgentInk();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(contact.outcome || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = contact.outcome;
  const short = current ? (OUTCOME_GROUPS.flatMap((g) => g.items).find((o) => o.key === current)?.short || labelFor(OUTCOMES, current)) : "";
  const toPortfolio = current && goesOnPortfolio(current) ? portfolioPath(contact, current) : null;

  const save = async () => {
    if (!pick || busy) return;
    setBusy(true); setError("");
    try {
      const res = await api.setOutcome(contact.id, pick);
      onContact?.(res?.contact || { ...contact, outcome: pick });
      setOpen(false);
      announce?.(`Saved: ${labelFor(OUTCOMES, pick)}.`);
    } catch (e) {
      setError(agentErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "2px 8px", marginTop: side ? 0 : 6,
        justifyContent: side ? "flex-end" : "flex-start" }}>
        {current && (
          <span style={{ fontFamily: SANS, fontSize: "0.98rem", fontWeight: 700, color: TEXT }}>
            How it ended: <span style={{ color: ink.text }}>{short}</span>
          </span>
        )}
        <Button kind={side && !current ? "secondary" : "quiet"} onClick={() => { setPick(current || ""); setError(""); setOpen(true); }}
          style={side && !current ? undefined : { padding: "10px 8px", marginLeft: current || side ? 0 : -8 }}>
          {current ? "Change" : "How did it end?"}
        </Button>
        {toPortfolio && (
          <Button kind="secondary" onClick={() => navigate?.(toPortfolio)}>Add to Portfolio</Button>
        )}
      </div>
      <AnimatePresence>
        {open && (
          <Sheet key="outcome" onClose={busy ? undefined : () => setOpen(false)} locked={busy} labelledBy="oa-outcome-title" width={560}>
            <h2 id="oa-outcome-title" style={{ margin: "0 0 6px", fontFamily: SANS, fontWeight: 800, fontSize: "1.35rem", color: TEXT }}>
              How did it end with {contact.name}?
            </h2>
            <p style={{ margin: "0 0 12px", fontFamily: SANS, fontSize: "0.96rem", color: TEXT_MUTED, lineHeight: 1.5 }}>
              It's only for your board, so you can see what came of each email. You can change it later.
            </p>
            {OUTCOME_GROUPS.map((g) => (
              <fieldset key={g.key} style={{ margin: "0 0 12px", padding: 0, border: "none", minWidth: 0 }}>
                <legend style={{ padding: 0, marginBottom: 6, fontFamily: SANS, fontSize: "1rem", fontWeight: 800, color: TEXT }}>{g.label}</legend>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {g.items.map((o) => {
                    const on = pick === o.key;
                    return (
                      <label key={o.key} className={CHOICE_CLASS} style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer",
                        border: `1.5px solid ${on ? ink.text : BORDER}`, background: on ? ink.softer : WHITE, borderRadius: RADIUS.control,
                        padding: "10px 12px", minHeight: 44, boxSizing: "border-box" }}>
                        <input type="radio" name="oa-outcome" value={o.key} checked={on} onChange={() => setPick(o.key)}
                          style={{ width: 18, height: 18, margin: "3px 0 0", accentColor: ink.button.bg, flexShrink: 0 }} />
                        <span style={{ minWidth: 0, fontFamily: SANS }}>
                          <span style={{ display: "block", fontSize: "1rem", fontWeight: 700, color: TEXT }}>{o.choice}</span>
                          <span style={{ display: "block", fontSize: "0.93rem", color: TEXT_MUTED, lineHeight: 1.45 }}>{o.hint}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ))}
            {error && <Notice tone="error" style={{ marginBottom: 10 }}>{error}</Notice>}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 6 }}>
              <Button kind="primary" busy={busy} disabled={!pick || pick === current} onClick={save} style={{ flex: "1 1 180px" }}>
                {busy ? "Saving..." : "Save"}
              </Button>
              <Button kind="secondary" disabled={busy} onClick={() => setOpen(false)} style={{ flex: "1 1 180px" }}>Not now</Button>
            </div>
          </Sheet>
        )}
      </AnimatePresence>
    </>
  );
}
