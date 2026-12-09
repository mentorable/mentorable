import { useEffect, useRef, useState } from "react";
import { ArrowGlyph, Glyph } from "../Icons.jsx";
import { MascotSays } from "../SpeechBubble.jsx";
import { BORDER, FOCUS_CLASS, RADIUS, SANS, TEXT, TEXT_FAINT, TEXT_MID, TEXT_MUTED, WHITE, useAgentInk } from "../agentUi.js";
import { Button, LINK_CLASS, Notice, PULSE_CLASS, SR_ONLY, textOnPage } from "./flowUi.jsx";

// The batch at work: one row per pick, each with its live state as the
// stream reports it (waiting its turn, researching, writing, ready, or not
// written, with the server's reason). A ready row links to its review page,
// and "Start reviewing" opens the queue at the first ready draft as soon as
// there is one, while the rest are still being written. Each draft is
// announced as it lands. Nothing here sends: sending is one tap per email on
// the review page, after a confirm naming the address.

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const str = (v) => (typeof v === "string" ? v.trim() : "");

/** The review page for one of this find's drafts, in queue mode. */
export function reviewPath(contactId, findId) {
  const q = findId ? `?find=${encodeURIComponent(findId)}` : "";
  return `/agents/outreach/${encodeURIComponent(contactId)}${q}`;
}

/** The cards a find already has, as { [index]: card }. */
export function cardsFrom(find) {
  const out = {};
  const cards = find?.cards && typeof find.cards === "object" ? find.cards : {};
  for (const [k, v] of Object.entries(cards)) {
    const i = Number(k);
    if (Number.isInteger(i) && v && typeof v === "object") out[i] = { ...v, status: v.contact_id ? "drafted" : v.status };
  }
  return out;
}

/** Fold one stream event into the cards. Anything but a card event leaves
 *  them as they were. A saved draft is never turned back into a failure. */
export function mergeCard(cards, event) {
  if (!event || (event.event !== "card" && event.type !== "card")) return cards;
  const i = Number(event.index);
  if (!Number.isInteger(i)) return cards;
  const was = cards[i];
  if (was?.status === "drafted" && event.status !== "drafted") return cards;
  const card = {
    status: event.status === "drafted" ? "drafted" : "failed",
    contact_id: typeof event.contact_id === "string" ? event.contact_id : was?.contact_id || null,
    name: str(event.name) || was?.name || "",
    address_kind: event.address_kind === "inbox" || event.address_kind === "person" ? event.address_kind : was?.address_kind || null,
    verified: typeof event.verified === "boolean" ? event.verified : was?.verified,
    message: str(event.message),
    sent: !!was?.sent,
  };
  return { ...cards, [i]: card };
}

/** Cards from a fresh read of the find, over what the stream left: the
 *  server's saved drafts win, and a failure seen in the stream is kept
 *  (after a reload the server no longer has it). */
export function mergeFindCards(cards, find) {
  const fresh = cardsFrom(find);
  const out = { ...cards };
  for (const [k, v] of Object.entries(fresh)) {
    if (v.status === "drafted" || !out[k]) out[k] = { ...out[k], ...v };
  }
  return out;
}

/** The latest line the server sent for one pick ("3:research", "3:draft"). */
function lineFor(lines, index) {
  let found = null;
  for (const l of lines || []) {
    if (l.id === `${index}:research` || l.id === `${index}:draft`) found = l;
  }
  return found;
}

function stateOf({ card, line, open }) {
  if (card?.status === "drafted" && card.contact_id) return card.sent ? "sent" : "ready";
  if (card?.status === "failed") return "failed";
  if (line?.id?.endsWith(":draft")) return "writing";
  if (line) return "researching";
  return open ? "waiting" : "none";
}

const STATE_WORDS = {
  waiting: "Waiting its turn",
  researching: "Reading their pages",
  writing: "Writing",
  ready: "Ready to review",
  sent: "Sent",
  failed: "Not written",
  none: "Not written",
};

function Marker({ state, ink }) {
  const box = { width: 24, height: 24, flexShrink: 0, boxSizing: "border-box", display: "flex", alignItems: "center",
    justifyContent: "center", borderRadius: "50%", marginTop: 2 };
  if (state === "ready" || state === "sent") {
    return <span aria-hidden="true" style={{ ...box, background: ink.soft, color: ink.onSoft }}><Glyph kind="check" size={16} /></span>;
  }
  if (state === "failed" || state === "none") {
    return <span aria-hidden="true" style={{ ...box, background: "#efedea", color: TEXT_FAINT }}><Glyph kind="cross" size={14} /></span>;
  }
  if (state === "waiting") {
    return <span aria-hidden="true" style={{ ...box, border: `2px dashed ${BORDER}`, background: WHITE }} />;
  }
  return (
    <span aria-hidden="true" style={{ ...box, background: ink.ring, padding: 2 }}>
      <span style={{ width: "100%", height: "100%", background: WHITE, borderRadius: "50%", display: "flex",
        alignItems: "center", justifyContent: "center", color: ink.text }}>
        <span className={PULSE_CLASS} style={{ display: "flex" }}><Glyph kind="sparkle" size={14} /></span>
      </span>
    </span>
  );
}

function Row({ row, findId, onOpen }) {
  const ink = useAgentInk();
  const { state, card, line, label, sub } = row;
  const href = state === "ready" || state === "sent" ? reviewPath(card.contact_id, findId) : null;
  const detail = state === "ready"
    ? [
      card.address_kind === "inbox" ? "Goes to the team inbox." : "",
      card.verified === false ? "No published address yet: you can add one you trust when you review." : "",
    ].filter(Boolean).join(" ")
    : state === "failed" ? (str(card?.message) || "Beaker couldn't write this one, so its draft was given back.")
    : state === "none" ? "No draft for this one. A draft Beaker can't write is given back."
    : str(line?.label);

  return (
    <li style={{ listStyle: "none", display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: "8px 12px",
      background: WHITE, border: `1px solid ${BORDER}`, borderRadius: RADIUS.card, padding: "12px 14px", minWidth: 0 }}>
      <Marker state={state} ink={ink} />
      <div style={{ flex: "1 1 200px", minWidth: 0, fontFamily: SANS }}>
        <p style={{ margin: 0, fontWeight: 800, fontSize: "1.05rem", color: TEXT, lineHeight: 1.35, overflowWrap: "anywhere" }}>
          {label}
        </p>
        {sub && (
          <p style={{ margin: "1px 0 0", fontWeight: 600, fontSize: "0.93rem", color: TEXT_MUTED, lineHeight: 1.45,
            overflowWrap: "anywhere" }}>{sub}</p>
        )}
        <p style={{ margin: "4px 0 0", fontSize: "0.95rem", lineHeight: 1.5, overflowWrap: "anywhere",
          fontWeight: state === "ready" ? 700 : 600, color: state === "ready" ? TEXT : TEXT_MID }}>
          {STATE_WORDS[state]}
          {detail && <span style={{ fontWeight: 600, color: TEXT_MUTED }}>{`. ${detail}`}</span>}
        </p>
      </div>
      {href && (
        <a href={href} onClick={(e) => { e.preventDefault(); onOpen?.(card.contact_id); }}
          className={`${FOCUS_CLASS} ${LINK_CLASS}`}
          style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 44, padding: "0 6px", borderRadius: 10,
            fontFamily: SANS, fontWeight: 700, fontSize: "1rem", color: textOnPage(ink), flexShrink: 0 }}>
          {state === "sent" ? "Open" : "Review"}
          <span style={SR_ONLY}>{state === "sent" ? ` the email to ${label}` : ` the draft to ${label}`}</span>
          <ArrowGlyph size={14} />
        </a>
      )}
    </li>
  );
}

/**
 * find: the find ({ id, status, candidates }). picks: [{ index, choice }],
 * this batch's picks in list order (may be empty after a reload in another
 * tab; the drafts then say who). cards: { [index]: card } (mergeCard,
 * mergeFindCards). lines: the progress lines (mergeProgress). running: the
 * stream is open. lost: it dropped and the page is reading the find instead.
 * onReview(contactId): open the queue at that draft. onOpen(contactId): open
 * one draft. onRefresh: read the find again. onPickMore: back to the list
 * (only when more can be drafted from it). onBoard: to the board.
 */
export default function BatchStep({
  find, picks = [], cards = {}, lines = [], running = false, lost = false, checking = false,
  onReview, onOpen, onRefresh, onPickMore, onBoard,
}) {
  const ink = useAgentInk();
  const candidates = Array.isArray(find?.candidates) ? find.candidates : [];
  const byIndex = (i) => candidates.find((c, at) => (Number.isInteger(c?.index) ? c.index : at) === i) || null;
  // This batch's picks first, then any other draft from this list (an
  // earlier batch, or picks this tab no longer remembers).
  const picked = picks.map((p) => p.index);
  const order = [...picked, ...Object.keys(cards).map(Number)
    .filter((i) => Number.isInteger(i) && !picked.includes(i) && cards[i]?.contact_id).sort((a, b) => a - b)];
  const open = running || find?.status === "drafting";

  const rows = order.map((index) => {
    const c = byIndex(index);
    const card = cards[index] || null;
    const line = lineFor(lines, index);
    const found = str(card?.name);
    const listed = str(c?.name) || str(c?.organization) || "Someone from your list";
    const label = found || listed;
    const sub = [found && found !== listed ? listed : str(c?.title), str(c?.name) ? str(c?.organization) : ""]
      .filter(Boolean).filter((v, i, all) => all.indexOf(v) === i && v !== label).join(", ");
    return { index, card, line, label, sub, state: stateOf({ card, line, open }) };
  });

  const ready = rows.filter((r) => r.state === "ready");
  const drafted = rows.filter((r) => r.state === "ready" || r.state === "sent").length;
  const failed = rows.filter((r) => r.state === "failed" || r.state === "none");
  const total = rows.length;
  const done = !open;

  // Say each draft as it lands, once: a screen reader user hears the queue
  // fill without having to read the list again.
  const [said, setSaid] = useState("");
  const seen = useRef(null);
  useEffect(() => {
    const now = new Map(rows.map((r) => [r.index, r.state]));
    const before = seen.current;
    seen.current = now;
    if (!before) return;
    const landed = rows.filter((r) => before.get(r.index) !== r.state && (r.state === "ready" || r.state === "failed"));
    if (!landed.length) return;
    const last = landed[landed.length - 1];
    const what = last.state === "ready" ? `Draft ready: ${last.label}.` : `Not written: ${last.label}.`;
    setSaid(`${what} ${drafted} of ${total} ready.`);
  });

  const say = done
    ? (ready.length
      ? `All done. ${ready.length === total ? "Every draft is" : `${plural(ready.length, "draft is", "drafts are")}`} ready for you to read, make yours and send, one at a time.`
      : drafted ? "Every email from this list has gone out. Replies often take a week or two, and that's normal."
      : "I couldn't write any of these, so every draft was given back. Nothing was lost.")
    : drafted
      ? "Your first drafts are in. You can start reading them now while I finish the rest."
      : "Writing your emails, a few at a time. Each one appears here as soon as it's ready.";

  const more = onPickMore && find?.status === "ready" && !running
    && candidates.some((c, at) => !cards[Number.isInteger(c?.index) ? c.index : at]?.contact_id);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
      <div style={{ minHeight: 104, display: "grid", alignItems: "center", minWidth: 0 }}>
        <MascotSays state={done ? "delivering" : "flying"} size={80} layout="auto">{say}</MascotSays>
      </div>

      <p role="status" aria-live="polite" style={SR_ONLY}>{said}</p>

      {lost && (
        <Notice tone="warn"
          action={onRefresh && <Button kind="secondary" onClick={onRefresh} busy={checking}>Check again</Button>}>
          The connection dropped. Beaker keeps writing without you, and every draft it finishes shows up here.
        </Notice>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px 14px" }}>
        <Button kind="primary" disabled={!ready.length} onClick={() => ready.length && onReview?.(ready[0].card.contact_id)}
          aria-describedby="oa-batch-count" style={{ minWidth: 180 }}>
          Start reviewing
          <ArrowGlyph size={16} />
        </Button>
        <div style={{ flex: "1 1 200px", minWidth: 0 }}>
          <p id="oa-batch-count" style={{ margin: 0, fontFamily: SANS, fontSize: "1rem", fontWeight: 700, color: TEXT,
            fontVariantNumeric: "tabular-nums" }}>
            {`${drafted} of ${total} ready`}
            {failed.length > 0 && <span style={{ fontWeight: 600, color: TEXT_MUTED }}>{`, ${failed.length} not written`}</span>}
          </p>
          <div aria-hidden="true" style={{ marginTop: 6, height: 8, borderRadius: RADIUS.pill, background: "#ecebe7", overflow: "hidden" }}>
            <div style={{ height: "100%", width: `${total ? Math.round((drafted / total) * 100) : 0}%`,
              background: ink.button.bg, borderRadius: RADIUS.pill }} />
          </div>
        </div>
      </div>

      {rows.length === 0 ? (
        <p style={{ margin: 0, fontFamily: SANS, fontSize: "1rem", color: TEXT_MID, lineHeight: 1.55 }}>
          {open ? "Beaker is still writing. Drafts appear here as they land." : "There are no drafts from this list yet."}
        </p>
      ) : (
        <ul aria-label="Your emails" style={{ margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
          {rows.map((r) => <Row key={r.index} row={r} findId={find?.id} onOpen={onOpen} />)}
        </ul>
      )}

      {failed.length > 0 && (
        <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.95rem", color: TEXT_MUTED, lineHeight: 1.5 }}>
          Beaker only writes when it can back every line about someone with a page it read. When it can't, the draft
          is given back to you.
        </p>
      )}

      {done && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          {more && <Button kind="secondary" onClick={onPickMore}>Pick more from this list</Button>}
          {onBoard && <Button kind="quiet" onClick={onBoard}>Back to your board</Button>}
        </div>
      )}
    </div>
  );
}
