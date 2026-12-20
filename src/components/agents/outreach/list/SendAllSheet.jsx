import { useEffect, useRef, useState } from "react";
import Sheet from "../Sheet.jsx";
import { Button, Notice } from "../flowUi.jsx";
import { Glyph } from "../../Icons.jsx";
import { AMBER_TEXT, BORDER, RADIUS, SANS, SURFACE, TEXT, TEXT_MID, TEXT_MUTED } from "../../agentUi.js";
import { agentErrorMessage, needsGmail } from "../../../../lib/agentsApi.js";
import { nameList, plural } from "./listRules.js";

// The one confirm for a whole list: the address the emails go from, how many,
// which carry a note, and how long it takes. Focus starts on "Not yet", so a
// stray Enter sends nothing, and while it works the sheet can't be closed or
// pressed again. Anything the backend left out is named here, with its
// reason, before the student goes back to the board.

// Refusals worth pressing Send all again for. The rest won't change on a retry.
const RETRY = new Set(["network", "server_error", "error", "budget_unavailable", "from_changed", "recheck"]);

function Line({ label, first = false, children }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "0 12px", padding: "8px 0",
      borderTop: first ? "none" : `1px solid ${BORDER}`, minWidth: 0 }}>
      <dt style={{ flex: "0 0 76px", fontWeight: 800, color: TEXT_MUTED, fontSize: "0.95rem" }}>{label}</dt>
      <dd style={{ margin: 0, flex: "1 1 180px", minWidth: 0, fontWeight: 600, color: TEXT, fontSize: "1rem", lineHeight: 1.45,
        overflowWrap: "anywhere" }}>
        {children}
      </dd>
    </div>
  );
}

/**
 * kind: "first" | "followup". count: how many go. from: the connected Gmail.
 * flagged: the names of those with a note. minutes: about how long. ahead:
 * emails already waiting to go before these. limit: why only the first ones go,
 * when that is so. apart: what else on the list isn't part of this, and why.
 * onConfirm(): async. Resolves to { queued, skipped: [{ name, message }] }, or
 * { stopped: true } when the page closed the sheet to show something on the
 * list; throws a refusal. onDone(result): the student has read what was left
 * out. onNeedGmail(err): the page swaps this sheet for the Gmail one.
 */
export default function SendAllSheet({ kind = "first", count, from, flagged = [], minutes = 1, ahead = 0, limit = "", apart = [],
  onConfirm, onDone, onClose, onNeedGmail }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);      // { code, message }
  const [result, setResult] = useState(null);
  const pressed = useRef(false);                 // set at once, before React re-renders
  const actions = useRef(null);
  const title = useRef(null);
  const noun = (n) => (kind === "followup" ? plural(n, "follow-up", "follow-ups") : plural(n, "email", "emails"));

  const send = async () => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true); setError(null);
    try {
      const res = await onConfirm();
      if (res?.stopped) return;                  // the sheet is already closing
      if (res?.skipped?.length) { setResult(res); setBusy(false); return; }
      onDone(res);
    } catch (e) {
      pressed.current = false;
      setBusy(false);
      if (needsGmail(e)) { onNeedGmail?.(e); return; }
      setError({ code: e?.code || "error", message: e?.code === "recheck" ? e.message : agentErrorMessage(e) });
    }
  };

  // The pressed button was disabled while it worked, which drops focus. Put
  // it on the next thing to press, or on the news of what was left out.
  useEffect(() => { if (error) actions.current?.querySelector("button:not([disabled])")?.focus(); }, [error]);
  useEffect(() => { if (result) title.current?.focus(); }, [result]);

  const heading = { margin: "0 0 12px", fontFamily: SANS, fontWeight: 800, fontSize: "1.35rem", color: TEXT, outline: "none" };
  const para = { margin: 0, fontFamily: SANS, fontSize: "1rem", color: TEXT_MID, lineHeight: 1.55 };

  if (result) {
    const n = result.skipped.length;
    return (
      <Sheet onClose={() => onDone(result)} labelledBy="oa-sendall-title" width={540}>
        <h2 id="oa-sendall-title" ref={title} tabIndex={-1} style={heading}>
          {result.queued ? `${noun(result.queued)} ${result.queued === 1 ? "is" : "are"} on the way` : "Nothing was sent"}
        </h2>
        <p style={para}>
          {n === 1 ? "One was left out. It's still on your board:" : `${n} were left out. They're still on your board:`}
        </p>
        <ul style={{ listStyle: "none", margin: "12px 0 0", padding: "2px 14px", background: SURFACE, border: `1px solid ${BORDER}`,
          borderRadius: RADIUS.control }}>
          {result.skipped.map((s, i) => (
            <li key={s.contact_id || i} style={{ padding: "9px 0", borderTop: i ? `1px solid ${BORDER}` : "none", fontFamily: SANS,
              fontSize: "0.98rem", lineHeight: 1.5, color: TEXT_MID, overflowWrap: "anywhere" }}>
              <strong style={{ fontWeight: 800, color: TEXT }}>{s.name || "One email"}</strong>
              <br />
              {s.message || "Beaker couldn't send this one as it is."}
            </li>
          ))}
        </ul>
        <div style={{ marginTop: 18 }}>
          <Button kind="primary" onClick={() => onDone(result)} style={{ width: "100%" }}>
            {result.queued ? "Go to your board" : "Back to the list"}
          </Button>
        </div>
      </Sheet>
    );
  }

  const canRetry = !error || RETRY.has(error.code);
  const time = minutes <= 2 ? "in a minute or two" : `in about ${minutes} minutes`;
  return (
    <Sheet onClose={busy ? undefined : onClose} locked={busy} labelledBy="oa-sendall-title" width={540}>
      <h2 id="oa-sendall-title" style={heading}>{`Send ${noun(count)}?`}</h2>
      <dl style={{ margin: 0, padding: "4px 14px", background: SURFACE, border: `1px solid ${BORDER}`, borderRadius: RADIUS.control, fontFamily: SANS }}>
        <Line label="From" first>{from}</Line>
        <Line label="To">{`${count} ${count === 1 ? "person" : "people"}, one email each, exactly as written on your list`}</Line>
        <Line label="Time">
          {count === 1 ? `It goes out ${ahead ? `after the ${ahead} already waiting, ` : ""}${time}.`
            : `About a minute apart${ahead ? `, after the ${ahead} already waiting` : ""}. All done ${time}, even if you close this page.`}
        </Line>
      </dl>
      {kind === "followup" && (
        <p style={{ ...para, marginTop: 12 }}>Each one goes as a reply in the same thread as your first email.</p>
      )}
      {flagged.length > 0 && (
        <p style={{ ...para, marginTop: 12, display: "flex", gap: 8, fontWeight: 600, color: AMBER_TEXT }}>
          <span aria-hidden="true" style={{ display: "flex", flexShrink: 0, marginTop: 3 }}><Glyph kind="alert" size={17} /></span>
          <span>{`${flagged.length} ${flagged.length === 1 ? "has a note" : "have notes"} worth a look: ${nameList(flagged, 4)}. ${flagged.length === 1 ? "It goes" : "They go"} too, unless you leave ${flagged.length === 1 ? "it" : "them"} out.`}</span>
        </p>
      )}
      {limit && <p style={{ ...para, marginTop: 12 }}>{limit}</p>}
      {apart.length > 0 && <p style={{ ...para, marginTop: 12 }}>{`Not part of this: ${apart.join(", ")}.`}</p>}
      <p style={{ ...para, marginTop: 12 }}>You can stop the ones still waiting from your board. An email that has gone out can't be unsent.</p>

      {error && <Notice tone="error" style={{ marginTop: 14 }}>{error.message}</Notice>}

      <div ref={actions} style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 18 }}>
        {canRetry && (
          <Button kind="primary" busy={busy} onClick={send} style={{ flex: "1 1 190px" }}>
            {busy ? "Getting them ready..." : error ? "Try again" : `Send ${count === 1 ? "it" : `${limit ? "these" : "all"} ${count}`} now`}
          </Button>
        )}
        <Button kind="secondary" disabled={busy} onClick={onClose} data-autofocus style={{ flex: "1 1 190px" }}>
          {canRetry ? "Not yet" : "Close"}
        </Button>
      </div>
    </Sheet>
  );
}
