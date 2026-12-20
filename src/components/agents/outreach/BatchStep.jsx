import { memo, useEffect, useRef, useState } from "react";
import { ArrowGlyph, Glyph } from "../Icons.jsx";
import { MascotSays } from "../SpeechBubble.jsx";
import { BORDER, RADIUS, SANS, TEXT, TEXT_FAINT, TEXT_MID, TEXT_MUTED, WHITE, useAgentInk } from "../agentUi.js";
import { Button, Notice, PULSE_CLASS, SR_ONLY } from "./flowUi.jsx";
import { useIsMobile } from "../../../hooks/useIsMobile.js";

// The batch at work: how many of the picks are written, as a count and a bar,
// over one row per pick with its live state as the stream reports it (waiting
// its turn, researching, writing, written, or not written, with the server's
// reason). "Open your list" works from the first finished draft, while the
// rest are still being written, and the page opens the list by itself when
// the batch ends. The count is announced every few drafts. Nothing here
// sends: that is one Send all on the list, after a confirm.

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const str = (v) => (typeof v === "string" ? v.trim() : "");

/** The list of a find's drafts, where the student checks them and sends. */
export const listPath = (findId) => `/agents/outreach/list?find=${encodeURIComponent(findId)}`;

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

/** The latest line the server sent for each pick ("3:research", "3:draft"),
 *  by index. */
function latestLines(lines) {
  const out = new Map();
  for (const l of lines || []) {
    const m = /^(\d+):(research|draft)$/.exec(l.id);
    if (m) out.set(Number(m[1]), l);
  }
  return out;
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
  ready: "Written",
  sent: "Sent",
  failed: "Not written",
  none: "Not written",
};

function Marker({ state, ink }) {
  const box = { width: 24, height: 24, flexShrink: 0, boxSizing: "border-box", display: "flex", alignItems: "center",
    justifyContent: "center", borderRadius: "50%", marginTop: 1 };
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

// Plain strings only, so a progress event redraws just the rows it changed.
const Row = memo(function Row({ state, label, sub, detail }) {
  const ink = useAgentInk();
  return (
    <li style={{ listStyle: "none", display: "flex", alignItems: "flex-start", gap: 11, background: WHITE,
      border: `1px solid ${BORDER}`, borderRadius: RADIUS.control, padding: "9px 13px", minWidth: 0, boxSizing: "border-box" }}>
      <Marker state={state} ink={ink} />
      <div style={{ flex: 1, minWidth: 0, fontFamily: SANS, overflowWrap: "anywhere" }}>
        <p style={{ margin: 0, fontWeight: 800, fontSize: "1rem", color: TEXT, lineHeight: 1.35 }}>{label}</p>
        {sub && <p style={{ margin: 0, fontWeight: 600, fontSize: "0.93rem", color: TEXT_MUTED, lineHeight: 1.4 }}>{sub}</p>}
        <p style={{ margin: "2px 0 0", fontSize: "0.93rem", lineHeight: 1.45, fontWeight: 700, color: TEXT_MID }}>
          {STATE_WORDS[state]}
          {detail && <span style={{ fontWeight: 600, color: TEXT_MUTED }}>{`. ${detail}`}</span>}
        </p>
      </div>
    </li>
  );
});

const SAY_EVERY = 5;   // announce the count each time this many more are written

/**
 * find: the find ({ id, status, candidates }). picks: [{ index, choice }],
 * this batch's picks in list order (may be empty after a reload in another
 * tab; the drafts then say who). cards: { [index]: card } (mergeCard,
 * mergeFindCards). lines: the progress lines (mergeProgress). running: the
 * stream is open. lost: it dropped and the page is reading the find instead.
 * refunded: how many drafts the server said it gave back.
 * onOpenList: to the list of drafts. onRefresh: read the find again.
 * onPickMore: back to the people (only when more can be drafted from it).
 * onBoard: to the board.
 */
export default function BatchStep({
  find, picks = [], cards = {}, lines = [], running = false, lost = false, checking = false, refunded = 0,
  onOpenList, onRefresh, onPickMore, onBoard,
}) {
  const ink = useAgentInk();
  const isMobile = useIsMobile();
  const candidates = Array.isArray(find?.candidates) ? find.candidates : [];
  const byIndex = new Map(candidates.map((c, at) => [Number.isInteger(c?.index) ? c.index : at, c]));
  const latest = latestLines(lines);
  // This batch's picks first, then any other draft from this list (an
  // earlier batch, or picks this tab no longer remembers).
  const picked = picks.map((p) => p.index);
  const mine = new Set(picked);
  const order = [...picked, ...Object.keys(cards).map(Number)
    .filter((i) => Number.isInteger(i) && !mine.has(i) && cards[i]?.contact_id).sort((a, b) => a - b)];
  const open = running || find?.status === "drafting";

  const rows = order.map((index) => {
    const c = byIndex.get(index);
    const card = cards[index] || null;
    const line = latest.get(index);
    const found = str(card?.name);
    const listed = str(c?.name) || str(c?.organization) || "Someone from your list";
    const label = found || listed;
    const sub = [found && found !== listed ? listed : str(c?.title), str(c?.name) ? str(c?.organization) : ""]
      .filter(Boolean).filter((v, i, all) => all.indexOf(v) === i && v !== label).join(", ");
    const state = stateOf({ card, line, open });
    const detail = state === "ready"
      ? [
        card.address_kind === "inbox" ? "Goes to the team inbox." : "",
        card.verified === false ? "No published address found." : "",
      ].filter(Boolean).join(" ")
      : state === "failed" ? (str(card?.message) || "Beaker couldn't back this one up with a page it read.")
      : state === "none" || state === "waiting" || state === "sent" ? ""
      : str(line?.label);
    return { index, label, sub, state, detail };
  });

  const unsent = rows.filter((r) => r.state === "ready").length;
  const written = rows.filter((r) => r.state === "ready" || r.state === "sent").length;
  const failed = rows.filter((r) => r.state === "failed" || r.state === "none").length;
  const total = rows.length;
  const done = !open;
  // Opened in another tab mid-batch: the picks are not known here, so there
  // is no total to measure against yet.
  const counted = picked.length > 0 || done;
  const missed = failed > 0 ? `, ${failed} not written` : "";
  const count = counted ? `${written} of ${total} written` : `${written} written so far`;

  // Say the count now and then, and at the end: a screen reader user hears
  // the batch move along without fifty interruptions.
  const [said, setSaid] = useState("");
  const heard = useRef(null);
  useEffect(() => {
    const at = Math.floor(written / SAY_EVERY);
    const before = heard.current;
    heard.current = { at, done };
    if (!before || (before.at === at && before.done === done)) return;
    setSaid(`${done ? "Finished. " : ""}${count}${missed}.`);
  }, [written, done, count, missed]);

  const say = done
    ? (unsent ? "All written. Your list is ready: skim it, change what you like, then send them all at once."
      : written ? "Every email from this list has gone out. Replies often take a week or two, and that's normal."
      : "I couldn't write any of these. Pick other people, or try again in a few minutes.")
    : "Writing your emails now. It takes a few minutes, and you can leave: I keep going, and your list waits for you.";

  const more = onPickMore && find?.status === "ready" && !running
    && candidates.some((c, at) => c?.reach !== "out_of_reach" && !cards[Number.isInteger(c?.index) ? c.index : at]?.contact_id);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
      <MascotSays state={done ? "delivering" : "flying"} size={isMobile ? 48 : 80} layout="row">{say}</MascotSays>

      <p role="status" aria-live="polite" style={SR_ONLY}>{said}</p>

      {lost && (
        <Notice tone="warn"
          action={onRefresh && <Button kind="secondary" onClick={onRefresh} busy={checking}>Check again</Button>}>
          The connection dropped. Beaker keeps writing without you, and every draft it finishes shows up here.
        </Notice>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px 18px" }}>
        <div style={{ flex: "1 1 260px", minWidth: 0 }}>
          <p id="oa-batch-count" style={{ margin: 0, fontFamily: SANS, fontSize: "1.15rem", fontWeight: 800, color: TEXT,
            fontVariantNumeric: "tabular-nums", lineHeight: 1.3 }}>
            {count}
            {missed && <span style={{ fontSize: "1rem", fontWeight: 600, color: TEXT_MUTED }}>{missed}</span>}
          </p>
          {counted && (
            <div role="progressbar" aria-label="Emails written" aria-valuemin={0} aria-valuemax={total} aria-valuenow={written}
              style={{ marginTop: 8, height: 10, borderRadius: RADIUS.pill, background: "#e4e1dc", overflow: "hidden" }}>
              <div style={{ height: "100%", width: `${total ? Math.round((written / total) * 100) : 0}%`,
                background: ink.button.bg, borderRadius: RADIUS.pill }} />
            </div>
          )}
        </div>
        <Button kind="primary" disabled={!unsent} onClick={() => onOpenList?.()} aria-describedby="oa-batch-count"
          style={{ minWidth: 180 }}>
          Open your list
          <ArrowGlyph size={16} />
        </Button>
      </div>

      {done && (more || onBoard) && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          {more && <Button kind="secondary" onClick={onPickMore}>Pick more from this list</Button>}
          {onBoard && <Button kind="quiet" onClick={onBoard}>Back to your board</Button>}
        </div>
      )}

      {rows.length === 0 ? (
        <p style={{ margin: 0, fontFamily: SANS, fontSize: "1rem", color: TEXT_MID, lineHeight: 1.55 }}>
          {open ? "Drafts appear here as they land." : "There are no drafts from this list yet."}
        </p>
      ) : (
        <ul aria-label="Your emails" style={{ margin: 0, padding: 0, display: "grid", gap: 8, alignItems: "start",
          gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 320px), 1fr))" }}>
          {rows.map((r) => <Row key={r.index} state={r.state} label={r.label} sub={r.sub} detail={r.detail} />)}
        </ul>
      )}

      {failed > 0 && (
        <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.95rem", color: TEXT_MUTED, lineHeight: 1.5 }}>
          Beaker only writes when it can back every line about someone with a page it read.
          {refunded > 0 && ` ${plural(refunded, "draft was", "drafts were")} given back.`}
        </p>
      )}
    </div>
  );
}
