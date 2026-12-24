import { useState } from "react";
import { Button, Notice } from "../flowUi.jsx";
import { agentErrorMessage } from "../../../../lib/agentsApi.js";

// Deleting a pasted reply, wherever the conversation offers it: under an
// older reply in the timeline, and "Delete their latest reply" at the foot of
// the conversation. Deleting takes it off the card for good (after a confirm
// in place); anything Beaker drafted from it stays. The older replies
// themselves are drawn by the timeline (ThreadView.jsx).

/** "Delete", then a confirm in place. `onDelete()`: async; a refusal shows here. */
export function DeleteReply({ onDelete, label = "Delete" }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const remove = async () => {
    setBusy(true); setError("");
    try {
      await onDelete();
    } catch (e) {
      setError(agentErrorMessage(e));
      setBusy(false);
    }
  };
  if (!asking) {
    return <Button kind="quiet" tone="muted" onClick={() => setAsking(true)} style={{ padding: "10px 8px" }}>{label}</Button>;
  }
  return (
    <div style={{ flex: "1 1 100%", display: "flex", flexDirection: "column", gap: 8 }}>
      <Notice tone="info" action={(
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <Button kind="danger" busy={busy} onClick={remove}>Delete it</Button>
          <Button kind="secondary" disabled={busy} onClick={() => { setAsking(false); setError(""); }} autoFocus>Keep it</Button>
        </div>
      )}>
        Delete this reply? It comes off this card for good. Anything Beaker drafted from it stays.
      </Notice>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
