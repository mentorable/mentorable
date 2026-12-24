import { AMBER_BG, AMBER_LINE, AMBER_TEXT, BORDER, RADIUS, SANS, SURFACE, TEXT, TEXT_MID, TEXT_MUTED, WHITE } from "../../agentUi.js";
import { Glyph } from "../../Icons.jsx";
import { Button, SR_ONLY } from "../flowUi.jsx";
import { dayLabel, taskDue, taskWhat } from "../../../../lib/outreach.js";

// The list under "What you owe": one task open at a time (its full editor,
// drawn by the flow as a TaskCard), every other open one as a short row with
// its due date, where it goes, and Open; then the ones that are finished, each
// with Bring it back unless it was sent. Opening another folds the one that
// was open; it stays mounted but hidden, so its undo, chosen file and typed
// times are still there when it is opened again.

/** The due date as a chip: amber with a clock when it's due today or late. */
export function DueChip({ task, today }) {
  const due = taskDue(task, today);
  if (!due.label) return null;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 26, padding: "2px 9px", borderRadius: 6,
      fontFamily: SANS, fontSize: "0.9rem", fontWeight: 800, lineHeight: 1.25, whiteSpace: "nowrap", boxSizing: "border-box",
      background: due.due ? AMBER_BG : WHITE, color: due.due ? AMBER_TEXT : TEXT_MID, border: `1px solid ${due.due ? AMBER_LINE : BORDER}` }}>
      {due.due && <span aria-hidden="true" style={{ display: "flex" }}><Glyph kind="clock" size={14} /></span>}
      {due.label}
    </span>
  );
}

/** Where a folded task goes, in a few words. */
function whereLine(task, to, ccName) {
  if (task.kind === "apply" || task.is_email === false) return "A reminder. Nothing to send.";
  if (!String(task.body || "").trim()) return "Not drafted yet.";
  if (!to) return "No address yet.";
  return `Goes to ${to}${task.cc ? `, copying ${ccName || task.cc}` : ""}`;
}

/**
 * open: the open tasks, soonest first. closed: the finished ones, newest
 * first. openId: the one shown in full, drawn by renderOpen(task, shown).
 * kept: ids of tasks opened before, kept mounted but hidden. onOpen(id):
 * open another. whoOf(task): the card it goes to. ccNameOf(address): a name
 * for the CC line when the board knows it. onReopen(task): Bring it back.
 */
export default function OweList({ open, closed, openId, kept, renderOpen, onOpen, whoOf, ccNameOf, onReopen, today }) {
  return (
    <>
      {open.length > 0 && (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 12 }}>
          {open.map((t) => {
            const shown = t.id === openId;
            // A task opened before stays mounted while folded (hidden), at
            // the same place in the tree, so nothing typed or picked is lost.
            const card = (shown || kept?.has(t.id)) && (
              <div hidden={!shown} style={{ minWidth: 0 }}>{renderOpen(t, shown)}</div>
            );
            if (shown) return <li key={t.id} style={{ minWidth: 0 }}>{false}{card}</li>;
            const who = whoOf(t);
            const title = taskWhat(t, who?.name);
            const titleId = `oa-owe-row-${t.id}`;
            return (
              <li key={t.id} style={{ minWidth: 0 }}>
                <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 14, background: WHITE, border: `1px solid ${BORDER}`,
                  borderRadius: RADIUS.card, padding: "14px 16px", flexWrap: "wrap" }}>
                  <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                    <h3 id={titleId} style={{ margin: 0, fontFamily: SANS, fontSize: "1.05rem", fontWeight: 800, color: TEXT, overflowWrap: "anywhere" }}>
                      {title}
                    </h3>
                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 10px", marginTop: 6 }}>
                      <DueChip task={t} today={today} />
                      <span style={{ fontFamily: SANS, fontSize: "0.93rem", color: TEXT_MUTED, lineHeight: 1.45, minWidth: 0, overflowWrap: "anywhere" }}>
                        {whereLine(t, String(who?.email || "").trim(), ccNameOf?.(t.cc))}
                      </span>
                    </div>
                  </div>
                  <Button kind="secondary" onClick={() => onOpen(t.id)} style={{ padding: "10px 16px" }}>
                    Open<span style={SR_ONLY}>: {title}</span>
                  </Button>
                </div>
                {card}
              </li>
            );
          })}
        </ul>
      )}

      {closed.length > 0 && (
        <section aria-labelledby="oa-owed-done-title" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <h3 id="oa-owed-done-title" style={SR_ONLY}>Done</h3>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
            {closed.map((t) => {
              const who = whoOf(t)?.name;
              const how = t.sent_at ? `sent ${dayLabel(t.sent_at, today)}` : t.status === "dismissed" ? "skipped" : "done";
              return (
                <li key={t.id} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "2px 12px",
                  background: SURFACE, border: `1px solid ${BORDER}`, borderRadius: RADIUS.card, padding: t.sent_at ? "12px 16px" : "4px 8px 4px 16px",
                  minHeight: 48, boxSizing: "border-box" }}>
                  <span style={{ display: "flex", alignItems: "flex-start", gap: 8, minWidth: 0, fontFamily: SANS, fontSize: "0.98rem", fontWeight: 700,
                    color: TEXT_MID, lineHeight: 1.45, overflowWrap: "anywhere" }}>
                    <span aria-hidden="true" style={{ display: "flex", flexShrink: 0, marginTop: 2, color: TEXT }}><Glyph kind="check" size={16} /></span>
                    <span>{taskWhat(t, who)}, {how}{t.sent_at && t.attach !== "none" ? ", with an attachment" : ""}</span>
                  </span>
                  {!t.sent_at && (
                    <Button kind="quiet" onClick={() => onReopen(t)} style={{ padding: "10px 8px" }}>
                      Bring it back<span style={SR_ONLY}>: {taskWhat(t, who)}</span>
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
