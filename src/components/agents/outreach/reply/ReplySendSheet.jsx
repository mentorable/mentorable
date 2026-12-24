import { useEffect, useRef, useState } from "react";
import Sheet from "../Sheet.jsx";
import { Button, Notice } from "../flowUi.jsx";
import { MascotSays } from "../../SpeechBubble.jsx";
import { agentErrorMessage, needsGmail } from "../../../../lib/agentsApi.js";
import { BORDER, RADIUS, SANS, SURFACE, TEXT, TEXT_MUTED } from "../../agentUi.js";

// The last stop before an owed message leaves: from, to, who is copied, the
// subject and what is attached, all named. Nothing goes until "Send now" is
// pressed here; focus starts on "Not yet", so a stray Enter sends nothing.
// While it sends, the sheet can't be closed.

const RETRY = new Set(["network", "send_failed", "busy", "server_error", "error", "budget_unavailable", "resume_failed"]);

function Row({ label, children }) {
  return (
    <div style={{ display: "flex", gap: 12, padding: "8px 0", borderTop: `1px solid ${BORDER}`, minWidth: 0 }}>
      <dt style={{ flex: "0 0 92px", fontWeight: 800, color: TEXT_MUTED, fontSize: "0.95rem" }}>{label}</dt>
      <dd style={{ margin: 0, flex: 1, minWidth: 0, fontWeight: 600, color: TEXT, fontSize: "1rem", overflowWrap: "anywhere" }}>
        {children}
      </dd>
    </div>
  );
}

/**
 * from / to / cc / subject: as they will go. attachment: the words for what
 * is attached ("Your Portfolio résumé (PDF)", "my-cv.pdf, 240 KB") or "".
 * thread: true when it goes as a reply in the first email's Gmail thread.
 * onConfirm(): async, sends; throws an AgentApiError on a refusal, or a
 * "send_closed" error when an unconfirmed send closed the task (its message
 * is shown as it is, and only Close is offered).
 */
export default function ReplySendSheet({ from, to, cc, subject, attachment, thread = true, onConfirm, onClose, onNeedGmail }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);   // { code, message }
  const actions = useRef(null);

  const send = async () => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      await onConfirm();
    } catch (e) {
      if (needsGmail(e)) { setBusy(false); onNeedGmail?.(e); return; }
      const code = e?.code || "error";
      // send_closed: the backend closed the task so it can't go twice; the
      // card's words (the server's, and where to bring it back) are shown as they are.
      setError({ code, message: code === "send_closed" && e.message
        ? e.message
        : code === "send_unconfirmed"
          ? "Gmail didn't confirm it, so it may have gone out. Check your Gmail Sent folder before you send it again."
          : agentErrorMessage(e) });
      setBusy(false);
    }
  };

  useEffect(() => {
    if (error) actions.current?.querySelector("button:not([disabled])")?.focus();
  }, [error]);

  const canRetry = !error || RETRY.has(error.code);

  return (
    <Sheet onClose={busy ? undefined : onClose} locked={busy} labelledBy="oa-reply-send-title" width={520}>
      <h2 id="oa-reply-send-title" style={{ margin: "0 0 14px", fontFamily: SANS, fontWeight: 800, fontSize: "1.35rem", color: TEXT }}>
        Send this email?
      </h2>
      <MascotSays state="delivering" size={72} layout="auto">
        Read it through once more. Once it's sent, it can't be unsent.
      </MascotSays>

      <dl style={{ margin: "16px 0 0", padding: "4px 14px", background: SURFACE, border: `1px solid ${BORDER}`,
        borderRadius: RADIUS.control, fontFamily: SANS }}>
        <Row label="From">{from || "Your Gmail"}</Row>
        <Row label="To">{to}</Row>
        <Row label="CC">{cc || "No one"}</Row>
        <Row label="Subject">{subject}</Row>
        <Row label="Attached">{attachment || "Nothing"}</Row>
      </dl>
      <p style={{ margin: "10px 0 0", fontFamily: SANS, fontSize: "0.95rem", color: TEXT_MUTED, lineHeight: 1.5 }}>
        {thread
          ? "It goes as a reply in the same thread as your first email."
          : `It's a new email${cc ? `, and ${cc} sees it too` : ""}.`}
      </p>

      {error && <Notice tone={error.code === "send_unconfirmed" || error.code === "send_closed" ? "warn" : "error"} style={{ marginTop: 14 }}>{error.message}</Notice>}

      <div ref={actions} style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 18 }}>
        {canRetry && (
          <Button kind="primary" busy={busy} onClick={send} style={{ flex: "1 1 180px" }}>
            {busy ? "Sending..." : error ? "Try again" : "Send now"}
          </Button>
        )}
        <Button kind="secondary" disabled={busy} onClick={onClose} data-autofocus style={{ flex: "1 1 180px" }}>
          {canRetry ? "Not yet" : "Close"}
        </Button>
      </div>
    </Sheet>
  );
}
