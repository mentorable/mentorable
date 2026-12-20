import { useEffect, useRef } from "react";
import { ArrowGlyph, Glyph } from "../Icons.jsx";
import { FOCUS_CLASS, SANS, TEXT, TEXT_MUTED, useAgentInk } from "../agentUi.js";
import { Button, Card } from "./flowUi.jsx";
import { queueStep } from "../../../lib/outreach.js";

// The review queue's bar, over a batch's drafts on the review page: where
// this one sits ("3 of 7"), how many are left to send, Previous and Next
// (which skip the ones already sent), and the way back to the board. It
// never sends anything: an email goes only from the page's own Send, after its
// confirm, or with the others from the list's Send all ("Back to the list"). Once every card in the batch is sent it says so, with
// the way back to the board.

/**
 * items: [{ id, name, sent }] in the batch's order (lib/outreach.js
 * queueOrder). currentId: the card on the page. done: every card is sent and
 * the last send has settled (focus moves here when it turns on). busy: a
 * send or a save is under way, so Previous and Next wait. onGo(id): open
 * that card. onList(): back to the batch's list (and its Send all).
 * onBoard(): back to the board.
 */
export default function QueueBar({ items, currentId, done = false, busy = false, onGo, onList, onBoard, style }) {
  const ink = useAgentInk();
  const doneRef = useRef(null);
  const list = Array.isArray(items) ? items : [];
  const at = list.findIndex((x) => x.id === currentId);
  const left = list.filter((x) => !x.sent).length;
  const prev = queueStep(list, currentId, -1);
  const next = queueStep(list, currentId, 1);

  // Focus moves to "All sent" when the last send settles here, never when a
  // batch that was already all sent is opened.
  const wasDone = useRef(done);
  useEffect(() => {
    if (done && !wasDone.current) doneRef.current?.focus?.();
    wasDone.current = done;
  }, [done]);

  if (!list.length) return null;

  const listLink = (
    <button type="button" className={FOCUS_CLASS} onClick={onList || onBoard}
      style={{ display: "inline-flex", alignItems: "center", gap: 8, minHeight: 44, padding: "0 6px", border: "none",
        background: "none", cursor: "pointer", fontFamily: SANS, fontSize: "0.98rem", fontWeight: 700, color: ink.text,
        borderRadius: 10 }}>
      {onList ? "Back to the list" : "Back to the board"}
    </button>
  );

  if (done) {
    return (
      <Card as="section" aria-labelledby="oa-queue-done" style={{ display: "flex", flexWrap: "wrap", alignItems: "center",
        gap: "10px 16px", ...style }}>
        <div style={{ flex: "1 1 260px", minWidth: 0 }}>
          <h2 id="oa-queue-done" ref={doneRef} tabIndex={-1} className={FOCUS_CLASS}
            style={{ margin: 0, display: "inline-flex", alignItems: "center", gap: 8, fontFamily: SANS, fontSize: "1.15rem",
              fontWeight: 800, color: TEXT, borderRadius: 6 }}>
            <span style={{ color: ink.text, display: "flex" }}><Glyph kind="check" size={18} /></span>
            All sent
          </h2>
          <p style={{ margin: "4px 0 0", fontFamily: SANS, fontSize: "0.98rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.5 }}>
            {list.length === 1
              ? "The email in this batch is on its way."
              : `All ${list.length} emails in this batch are on their way.`}
          </p>
        </div>
        <Button kind="primary" onClick={onBoard}>Back to the board</Button>
      </Card>
    );
  }

  const where = at === -1 ? `${list.length} in this batch` : `${at + 1} of ${list.length}`;
  const stillToSend = left === 0 ? "all sent" : `${left} left to send`;

  return (
    <Card as="nav" aria-label="Your batch of emails" style={{ display: "flex", flexWrap: "wrap", alignItems: "center",
      gap: "8px 12px", padding: "0.6rem 0.8rem 0.6rem 1.1rem", ...style }}>
      <p role="status" aria-live="polite" style={{ flex: "1 1 180px", margin: 0, fontFamily: SANS, fontSize: "1rem",
        fontWeight: 600, color: TEXT_MUTED, fontVariantNumeric: "tabular-nums", minWidth: 0 }}>
        <span style={{ fontWeight: 800, color: TEXT }}>{where}</span>
        , {stillToSend}
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Button kind="secondary" disabled={!prev || busy} onClick={() => prev && onGo(prev)}
          aria-label={prev ? `Previous unsent email: ${list.find((x) => x.id === prev)?.name || "the one before"}` : "Previous"}>
          <ArrowGlyph size={16} style={{ transform: "scaleX(-1)" }} />
          Previous
        </Button>
        <Button kind="secondary" disabled={!next || busy} onClick={() => next && onGo(next)}
          aria-label={next ? `Next unsent email: ${list.find((x) => x.id === next)?.name || "the next one"}` : "Next"}>
          Next
          <ArrowGlyph size={16} />
        </Button>
        {listLink}
      </div>
    </Card>
  );
}
