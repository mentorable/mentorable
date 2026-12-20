import { useEffect, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { AMBER_BG, AMBER_EDGE, AMBER_LINE, AMBER_TEXT, FOCUS_CLASS, RADIUS, SANS, TEXT, TEXT_MID, TEXT_MUTED, useAgentInk } from "../../agentUi.js";
import { Glyph } from "../../Icons.jsx";
import { Button, Card, LINK_CLASS, Notice, SR_ONLY, readLocal, textOnPage, writeLocal } from "../flowUi.jsx";
import Sheet from "../Sheet.jsx";
import { agentErrorMessage, needsGmail } from "../../../../lib/agentsApi.js";
import { clockLabel, plural } from "./listRules.js";

// What became of the last Send all, on the board and over the list: how many
// have gone, when the rest will have, what didn't go and why, and the way to
// stop the rest. Every number is the server's. While it runs there is a bar;
// paused, it turns amber and says what to do; once everything has gone it
// says so one last time (a batch with emails that didn't go stays until it
// is dismissed).

const SEEN_KEY = "mentorable.outreachStripSeen";
const SEEN_AFTER_MS = 3000;

// What a pause says when the server gave its code rather than its words.
const PAUSED = {
  gmail_not_connected: "Gmail isn't connected. Reconnect it and Beaker will send the rest.",
  gmail_reconnect: "Reconnect Gmail and Beaker will send the rest.",
  not_configured: "Sending with Gmail isn't available right now. Your emails are still waiting.",
  from_changed: "Your connected Gmail changed after you pressed Send all.",
};
const num = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.trunc(Number(v))) : 0);

/** The counts and the words for a queue payload, or null when there is nothing to say. */
export function stripWords(queue, now = new Date()) {
  if (!queue || typeof queue !== "object") return null;
  const sent = num(queue.sent);
  const waiting = num(queue.waiting);
  // Every Send all's, not only the newest one the rest of this counts. An
  // older backend doesn't say (null).
  const all = queue.waiting_all == null ? null : Math.max(waiting, num(queue.waiting_all));
  const cancelled = num(queue.cancelled);
  const failed = num(queue.failed);
  const going = Math.max(sent + waiting + failed, num(queue.total) - cancelled);
  if (!going && !cancelled) return null;
  const email = queue.kind === "followup" ? ["follow-up", "follow-ups"] : ["email", "emails"];
  const many = (n) => plural(n, ...email);
  const paused = waiting > 0 && !!queue.paused;
  let title;
  if (waiting) {
    const by = clockLabel(queue.finishes_at, now);
    const late = Date.parse(queue.finishes_at || "") <= now.getTime();
    const when = late || !by ? "in the next few minutes" : `by ${by}`;
    title = paused ? `Paused. ${many(waiting)} still waiting, ${sent} of ${going} sent.`
      : sent || failed ? `${sent} of ${going} sent. ${waiting === 1 ? "The last one goes" : "The rest go"} out ${when}.`
      : `${many(waiting)} ${waiting === 1 ? "goes" : "go"} out ${when}.`;
  } else if (!going) {
    title = `Stopped. ${many(cancelled)} ${cancelled === 1 ? "was" : "were"} not sent.`;
  } else if (cancelled) {
    title = `Stopped. ${many(sent)} went out, ${cancelled} ${cancelled === 1 ? "was" : "were"} not sent.`;
  } else {
    title = failed ? `${sent} of ${many(going)} sent.`
      : going === 1 ? `Your ${email[0]} is sent.` : `All ${many(going)} sent.`;
  }
  return { title, sent, waiting, all, earlier: Math.max(0, (all ?? waiting) - waiting), failed, going, paused };
}

/**
 * queue: the payload from useSendQueue (null shows nothing). gmail: the
 * status's { configured, connected, email }. onCancel / onResume: async, throw
 * a refusal. onReconnect(): open the Gmail sheet. onOpen(contactId): open the
 * card of an email that didn't go. onCancelled(n): what to announce after.
 */
export default function SendStrip({ queue, gmail, onCancel, onResume, onReconnect, onOpen, onCancelled, style }) {
  const ink = useAgentInk();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(null);      // null | "cancel" | "resume"
  const [error, setError] = useState("");
  const [seen, setSeen] = useState(() => readLocal(SEEN_KEY) || "");
  const boxRef = useRef(null);

  const words = stripWords(queue);
  const finished = !!words && !words.waiting;
  const batch = typeof queue?.batch_id === "string" ? queue.batch_id : "";

  // "Once after it finishes": shown until the student leaves the page, then
  // not again. Emails that didn't go keep it up until it is dismissed.
  const clean = finished && !words.failed;
  useEffect(() => {
    if (!clean || !batch) return undefined;
    const t = setTimeout(() => { if (document.visibilityState !== "hidden") writeLocal(SEEN_KEY, batch); }, SEEN_AFTER_MS);
    return () => clearTimeout(t);
  }, [clean, batch]);

  if (!words || (finished && batch && seen === batch)) return null;

  const run = async (kind, call) => {
    if (busy) return;
    setBusy(kind); setError("");
    try {
      const res = await call();
      if (kind === "cancel") { setAsking(false); onCancelled?.(num(res?.cancelled)); boxRef.current?.focus?.(); }
    } catch (e) {
      if (needsGmail(e)) onReconnect?.();
      else setError(agentErrorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const said = typeof queue.reason === "string" ? queue.reason.trim() : "";
  const reason = !words.paused ? "" : PAUSED[said] || (said.includes(" ") ? said : "Your emails are safe. Press Send the rest to carry on.");
  // A pause is nearly always Gmail's connection. Offer the one that fixes it.
  const reconnect = words.paused && gmail?.configured !== false
    && (gmail?.connected === false || /gmail_|connect/i.test(reason));
  const failures = (Array.isArray(queue.rows) ? queue.rows : []).filter((r) => r?.status === "failed");
  const pct = words.going ? Math.round((words.sent / words.going) * 100) : 0;

  return (
    <Card as="section" aria-label="Emails being sent" style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10,
      ...(words.paused ? { background: AMBER_BG, borderColor: AMBER_LINE } : null), ...style }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px 16px" }}>
        <div ref={boxRef} tabIndex={-1} className={FOCUS_CLASS} style={{ flex: "1 1 280px", minWidth: 0, display: "flex", gap: 10, borderRadius: 8 }}>
          <span aria-hidden="true" style={{ display: "flex", flexShrink: 0, marginTop: 4, color: words.paused ? AMBER_TEXT : ink.text }}>
            <Glyph kind={words.paused ? "alert" : finished ? "check" : "letter"} size={18} />
          </span>
          <div style={{ minWidth: 0 }}>
            {/* Heard once, when it pauses or ends; not at every email on the way. */}
            <span role="status" style={SR_ONLY}>{words.paused || finished ? `${words.title} ${reason}` : ""}</span>
            <p style={{ margin: 0, fontFamily: SANS, fontSize: "1.05rem", fontWeight: 700, lineHeight: 1.45,
              color: words.paused ? AMBER_TEXT : TEXT, fontVariantNumeric: "tabular-nums", overflowWrap: "anywhere" }}>
              {words.title}
            </p>
            {words.earlier > 0 && (
              <p style={{ margin: "2px 0 0", fontFamily: SANS, fontSize: "0.95rem", fontWeight: 600, color: TEXT_MID, lineHeight: 1.5,
                fontVariantNumeric: "tabular-nums" }}>
                {`${words.earlier} more from an earlier Send all ${words.earlier === 1 ? "is" : "are"} waiting too.`}
              </p>
            )}
            {(reason || !finished) && (
              <p style={{ margin: "2px 0 0", fontFamily: SANS, fontSize: "0.95rem", fontWeight: 500, color: TEXT_MID, lineHeight: 1.5 }}>
                {reason || "They leave about a minute apart. You can close this page."}
              </p>
            )}
          </div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {reconnect && <Button kind="primary" onClick={onReconnect}>Reconnect Gmail</Button>}
          {words.paused && !reconnect && (
            <Button kind="primary" busy={busy === "resume"} disabled={!!busy} onClick={() => run("resume", onResume)}>Send the rest</Button>
          )}
          {!finished && (
            <Button kind="secondary" disabled={!!busy} onClick={() => { setError(""); setAsking(true); }}>Cancel the rest</Button>
          )}
          {finished && (
            <Button kind="secondary" onClick={() => { writeLocal(SEEN_KEY, batch); setSeen(batch); }}>Dismiss</Button>
          )}
        </div>
      </div>

      {!finished && (
        <div aria-hidden="true" style={{ height: 8, borderRadius: RADIUS.pill, background: words.paused ? AMBER_LINE : "#ecebe7", overflow: "hidden" }}>
          <div style={{ height: "100%", width: `${pct}%`, background: words.paused ? AMBER_EDGE : ink.button.bg, borderRadius: RADIUS.pill }} />
        </div>
      )}

      {failures.length > 0 && (
        <div>
          <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.95rem", fontWeight: 700, color: AMBER_TEXT }}>
            {failures.length === 1 ? "One needs a look:" : `${failures.length} need a look:`}
          </p>
          <ul style={{ listStyle: "none", margin: "2px 0 0", padding: 0 }}>
            {failures.map((r) => (
              <li key={r.id || r.contact_id} style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: 8, fontFamily: SANS,
                fontSize: "0.95rem", color: TEXT_MID, lineHeight: 1.5 }}>
                <button type="button" className={`${FOCUS_CLASS} ${LINK_CLASS}`} onClick={() => onOpen?.(r.contact_id)}
                  style={{ minHeight: 44, padding: 0, border: "none", background: "none", cursor: "pointer", borderRadius: 6, fontFamily: SANS,
                    fontSize: "0.95rem", fontWeight: 700, color: textOnPage(ink), textAlign: "left", overflowWrap: "anywhere" }}>
                  {r.name || "This one"}
                </button>
                <span style={{ minWidth: 0, overflowWrap: "anywhere", color: TEXT_MUTED, fontWeight: 600 }}>
                  {r.message || "Beaker couldn't send it. Open it to try again."}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && !asking && <Notice tone="error" onDismiss={() => setError("")}>{error}</Notice>}

      <AnimatePresence>
        {asking && (
          <Sheet key="cancel" onClose={() => setAsking(false)} locked={busy === "cancel"} labelledBy="oa-cancel-title" width={460}>
            <h2 id="oa-cancel-title" style={{ margin: "0 0 10px", fontFamily: SANS, fontWeight: 800, fontSize: "1.35rem", color: TEXT }}>
              {words.waiting === 0 ? "Everything has gone out" : "Stop everything still waiting?"}
            </h2>
            {/* The strip follows the newest Send all, and this stops every one: the count is all of them, or left out. */}
            <p style={{ margin: 0, fontFamily: SANS, fontSize: "1rem", color: TEXT_MID, lineHeight: 1.55 }}>
              {words.waiting === 0 ? "There's nothing left to stop."
                : `${words.all === null ? "This stops every email that hasn't gone out yet, from any Send all. They stay"
                  : words.all === 1 ? "This stops the 1 email that hasn't gone out yet. It stays" : `This stops all ${words.all} that haven't gone out yet, from any Send all. They stay`} on your board, and you can send ${words.all === 1 ? "it" : "them"} later. An email that already went out can't be unsent.`}
            </p>
            {error && <Notice tone="error" style={{ marginTop: 14 }}>{error}</Notice>}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 18 }}>
              {words.waiting > 0 && (
                <Button kind="danger" busy={busy === "cancel"} onClick={() => run("cancel", onCancel)} style={{ flex: "1 1 170px" }}>
                  {busy === "cancel" ? "Stopping..." : "Cancel the rest"}
                </Button>
              )}
              <Button kind="secondary" disabled={!!busy} onClick={() => setAsking(false)} data-autofocus style={{ flex: "1 1 170px" }}>
                {words.waiting > 0 ? "Keep sending" : "Close"}
              </Button>
            </div>
          </Sheet>
        )}
      </AnimatePresence>
    </Card>
  );
}
