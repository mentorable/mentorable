import { supabase } from "./supabase.js";
import { BEAKER_LINES } from "./agents/registry.js";

// Beaker's board: the student's outreach pipeline (outreach_contacts).
//
// Students read and write their own cards directly (RLS), like the College
// List. The database also limits WHICH columns they may write: the agent's
// research, the claims and the counters that cap rewrites are the backend's
// alone, so every write here is filtered to the student's columns first
// (sending any other column fails the whole insert or update).
//
// A card read here has the same shape as one the backend returns
// (ContactPayload): every column except user_id and research, plus
// email_verified and what is left of each per-card allowance.
//
// A card from a batch (one search, many drafts) carries find_id, and
// address_kind says whether its address is a person's or a team inbox. Both
// are the backend's columns: read here, never written.

export const STAGES = [
  { key: "to_contact", label: "To contact",      hint: "People you'd like to reach." },
  { key: "drafted",    label: "Drafted",         hint: "Written, not sent yet." },
  { key: "sent",       label: "Sent",            hint: "On its way. Replies can take a week or two." },
  { key: "heard_back", label: "Heard back",      hint: "They wrote back. Keep it going." },
  { key: "meeting",    label: "Meeting or done", hint: "A chat is set, or you got what you needed." },
  { key: "closed",     label: "Closed",          hint: "Finished for now, whatever the outcome." },
];
const STAGE_KEYS = new Set(STAGES.map((s) => s.key));

export function stageLabel(key) {
  return STAGES.find((s) => s.key === key)?.label || "";
}

// Per-card allowances, the same numbers the backend enforces (service.py), so
// a card read here carries the same "left" counts as one the backend sends.
export const LIMITS = {
  rewritesPerCard: 3,
  followupDraftsPerCard: 3,
  followupsPerCard: 2,
  followupAfterDays: 7,
};

/** The most emails one Send all takes (the backend's cap on contact_ids). */
export const SEND_ALL_MAX = 50;

// Never user_id or research. The one thing the page needs from research is
// whether the card's address is the one Beaker verified, so only that field
// is read out of it (aliased, and turned into email_verified below).
const VERIFIED = "verified_email:research->>verified_email";
const BOARD_COLUMNS = [
  "id", "stage", "created_by", "name", "title", "organization", "email", "email_source_url",
  "purpose", "notes", "follow_up_on", "position", "rewrites_used", "followup_drafts_used", "follow_ups_sent",
  "sent_via", "sent_at", "last_sent_at", "manual_sent_at", "created_at", "updated_at", "find_id", VERIFIED,
].join(", ");
const CONTACT_COLUMNS = [
  BOARD_COLUMNS, "voice", "length", "student_note", "why", "subject", "body", "claims", "sources",
  "facts_to_verify", "followup_body", "gmail_thread_id", "message_id_header", "address_kind",
].join(", ");
// What the list page shows of each card (and the review queue, which needs
// less): the email itself, the facts in it with their pages, and where to
// look for an address.
const LIST_COLUMNS = [
  BOARD_COLUMNS, "claims", "subject", "body", "followup_body", "gmail_thread_id", "address_kind",
  "profile_url:research->person->>profile_url",
].join(", ");

// Columns newer than the rest. The page can be live minutes before the
// database has them, and PostgREST refuses a whole read (or write: nothing is
// saved) that names a column it doesn't know, so the same call is made again
// without them. Each group is dropped on its own, newest first, until the page
// is loaded again: v3's (reach, unit, flags), then the replies' (how a card
// ended, whether a reply on it was flagged, the meeting date, who pointed the
// student to this person, when they last wrote back).
const NEWER = [
  { key: "replies", columns: ["outcome", "flagged", "meeting_on", "referred_by", "last_reply_at"] },
  { key: "v3", columns: ["reach", "unit", "flags"] },
];
const missingGroups = new Set();
async function withColumns(columns, groups, run) {
  let left = NEWER.filter((g) => groups.includes(g.key) && !missingGroups.has(g.key));
  for (;;) {
    const res = await run([columns, ...left.map((g) => g.columns.join(", "))].join(", "));
    if (res?.error?.code !== "42703" || !left.length) return res;
    // The message names the column it doesn't know; drop that column's group
    // (or the newest, when it doesn't say).
    const said = String(res.error.message || "");
    const gone = left.find((g) => g.columns.some((c) => new RegExp(`\\b${c}\\b`).test(said))) || left[0];
    missingGroups.add(gone.key);
    left = left.filter((g) => g !== gone);
  }
}
const withNewColumns = (columns, run) => withColumns(columns, ["replies", "v3"], run);

// The database's column grants for the `authenticated` role.
const INSERT_COLUMNS = ["stage", "name", "title", "organization", "email", "notes", "follow_up_on", "position"];
const UPDATE_COLUMNS = ["stage", "name", "title", "organization", "email", "subject", "body", "notes",
  "follow_up_on", "position", "manual_sent_at", "meeting_on"];
const MAX = { name: 120, title: 160, organization: 160, email: 254, subject: 200, body: 4000, notes: 2000 };
// The same shape the table's CHECK accepts.
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const BOARD_LIMIT = 500;

/** True for an address the table would accept (forms check before saving). */
export function isEmail(value) {
  const v = typeof value === "string" ? value.trim() : "";
  return v.length >= 3 && v.length <= MAX.email && EMAIL_RE.test(v);
}

/** The follow-up date a send starts: a week from `now`, "YYYY-MM-DD". */
export function defaultFollowUpOn(now = new Date()) {
  return isoDay(addDays(now, LIMITS.followupAfterDays));
}

/** A read or write that failed, with a message fit to show. */
export class OutreachError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

// ─── Dates ────────────────────────────────────────────────────────────────────
// follow_up_on is a calendar date ("2026-10-11"). `new Date("2026-10-11")`
// reads it as UTC midnight, which is the evening before in US zones, so dates
// are parsed by hand and compared as local calendar days.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const pad = (n) => String(n).padStart(2, "0");

/** A Date as a local calendar date, "YYYY-MM-DD". */
export function isoDay(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function toDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== "string" || !value) return null;
  const m = DAY_RE.exec(value);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d : null;
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

const dayNumber = (d) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** Whole calendar days from `from` to `to` (negative if `to` is earlier), or null. */
export function daysBetween(from, to) {
  const a = toDate(from);
  const b = toDate(to);
  return a && b ? dayNumber(b) - dayNumber(a) : null;
}

/** "today", "tomorrow", "yesterday", "Oct 11", or "Oct 11, 2027" in another year. */
export function dayLabel(value, today = new Date()) {
  const d = toDate(value);
  if (!d) return "";
  const diff = daysBetween(today, d);
  if (diff === 0) return "today";
  if (diff === 1) return "tomorrow";
  if (diff === -1) return "yesterday";
  const label = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === today.getFullYear() ? label : `${label}, ${d.getFullYear()}`;
}

// ─── Card rules (pure) ────────────────────────────────────────────────────────

const count = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.trunc(Number(v))) : 0);

/** When the last email on this card went out, by Gmail or by hand (an ISO string), or null. */
export function lastSentAt(card) {
  return card?.last_sent_at || card?.sent_at || card?.manual_sent_at || null;
}

// ─── The send queue, as a card carries it ─────────────────────────────────────
// After Send all the backend sends the emails about a minute apart. A card's
// `queue` is its newest waiting or failed row ({ status, send_after, message }),
// or null. It comes from the backend's status and queue calls, never from the
// card's own row, so the board and the list merge it in (withQueue).

const WAITING = new Set(["queued", "sending", "paused"]);

/** True while an email on this card waits its turn to go out. */
export function isWaiting(card) {
  return WAITING.has(card?.queue?.status);
}

/** The message of a queued email that did not go out, or null. A later send on
 *  the card (by Gmail or by hand) settles it. */
export function sendFailure(card) {
  const q = card?.queue;
  if (q?.status !== "failed") return null;
  const last = Date.parse(lastSentAt(card) || "");
  const tried = Date.parse(q.send_after || "");
  if (Number.isFinite(last) && (!Number.isFinite(tried) || last > tried)) return null;
  return (typeof q.message === "string" && q.message.trim()) || "This email didn't go out.";
}

/** contact id -> its queue row: what the status said, and over it the rows of
 *  the queue as last read (newer). Either may be missing (an older backend). */
export function queueByContact(status, queue) {
  const out = new Map();
  for (const c of Array.isArray(status?.contacts) ? status.contacts : []) {
    if (c?.id && c.queue && typeof c.queue === "object") out.set(c.id, c.queue);
  }
  for (const r of Array.isArray(queue?.rows) ? queue.rows : []) if (r?.contact_id) out.set(r.contact_id, r);
  return out;
}

/** How many emails wait to go out, from every Send all together: the queue's
 *  own count (waiting_all). An older backend tells only the newest Send all
 *  there, and the status's cards hold the rest. */
export function waitingCount(status, queue) {
  const all = leftOf(queue?.waiting_all);
  if (all !== null) return all;
  const rows = [...queueByContact(status, queue).values()].filter((r) => WAITING.has(r.status));
  return Math.max(rows.length, leftOf(queue?.waiting) || 0);
}

/** The cards, each with its queue row (the same object when it has none). */
export function withQueue(cards, byContact) {
  return byContact.size ? cards.map((c) => (byContact.has(c.id) ? { ...c, queue: byContact.get(c.id) } : c)) : cards;
}

/**
 * How many more emails of `kind` ("first" | "followup") can be queued now:
 * { left, todayOnly }, with `left` null when the status did not say (the
 * backend then decides). Emails already waiting have not spent anything yet,
 * so they are taken off (the count in the same status, so it matches what that
 * status says is left); follow-ups never count toward the lifetime total.
 */
export function roomToSend(status, kind) {
  const today = leftOf(status?.sends_left_today);
  const total = kind === "first" ? leftOf(status?.sends_left_total) : null;
  const waiting = (Array.isArray(status?.contacts) ? status.contacts : []).filter(isWaiting);
  const all = leftOf(status?.queue?.waiting_all) ?? (waiting.length || leftOf(status?.queue?.waiting) || 0);
  const byDay = today === null ? null : Math.max(0, today - all);
  const byTotal = total === null ? null : Math.max(0, total - waiting.filter((c) => !lastSentAt(c)).length);
  const left = byDay === null ? byTotal : byTotal === null ? byDay : Math.min(byDay, byTotal);
  return { left, todayOnly: byDay !== null && (byTotal === null || byDay < byTotal) };
}

/** True when Beaker should nudge: a Sent card, a follow-up still allowed and
 *  not already waiting to go, and at least a week since the last email. */
export function followUpDue(card, today = new Date()) {
  if (!card || card.stage !== "sent" || isWaiting(card)) return false;
  if (count(card.follow_ups_sent) >= LIMITS.followupsPerCard) return false;
  const days = daysBetween(lastSentAt(card), today);
  return days !== null && days >= LIMITS.followupAfterDays;
}

/** Days since the last email, or null if none was sent. */
export function daysSinceSent(card, today = new Date()) {
  return daysBetween(lastSentAt(card), today);
}

// The student's own follow-up date, once it has come. Sent cards use the
// follow-up rule instead (the backend sets their date to the day it allows).
function dateDue(card, today) {
  if (!card?.follow_up_on || card.stage === "sent" || card.stage === "meeting" || card.stage === "closed") return false;
  const days = daysBetween(today, card.follow_up_on);
  return days !== null && days <= 0;
}

/** The amber marker on a card ("Follow-up due", "Due today", "Due Oct 3"), or null. */
export function dueMarker(card, today = new Date()) {
  if (followUpDue(card, today)) return "Follow-up due";
  if (dateDue(card, today)) return `Due ${dayLabel(card.follow_up_on, today)}`;
  return null;
}

/** Where a card stands, in plain words ("Draft ready", "Sent Oct 1, follow up Oct 11"). */
export function stageLine(card, today = new Date()) {
  const due = dueMarker(card, today) !== null;
  const date = (v) => dayLabel(v, today);
  if (isWaiting(card)) {
    if (card.queue.status === "paused") return "Waiting to send";
    return lastSentAt(card) ? "Follow-up sending soon" : "Sending soon";
  }
  switch (card?.stage) {
    case "to_contact":
      if (card.follow_up_on && !due) return `Reach out by ${date(card.follow_up_on)}`;
      return card.created_by === "agent" ? "No draft yet" : "Not contacted yet";
    case "drafted":
      return "Draft ready";
    case "sent": {
      const followed = count(card.follow_ups_sent) > 0;
      const when = followed ? lastSentAt(card) : (card.sent_at || card.manual_sent_at);
      const head = when ? `${followed ? "Followed up" : "Sent"} ${date(when)}` : "Sent";
      const next = card.follow_up_on || card.next_followup_on;
      const left = LIMITS.followupsPerCard - count(card.follow_ups_sent);
      return !due && left > 0 && next ? `${head}, follow up ${date(next)}` : head;
    }
    case "heard_back":
      return card.follow_up_on && !due ? `Reply by ${date(card.follow_up_on)}` : "They wrote back";
    case "meeting":
      return card.follow_up_on ? `Next step ${date(card.follow_up_on)}` : "Meeting set, or done";
    case "closed":
      return "Closed";
    default:
      return "";
  }
}

/**
 * What else changes when a card moves to `stage` (merge it into the write).
 * Moving a card into Sent with no send on record means the student sent it
 * themselves, so it is stamped like "Mark as sent" (which also starts the
 * follow-up clock). A date the student already set for later than
 * that is theirs and stays; an earlier one (a "reach out by" date the send
 * just met) gives way to the follow-up date. Moving a hand-sent card back
 * before Sent takes the stamp off again, so the card stops counting as sent,
 * and takes the follow-up date with it when the stamp is what set it. A Gmail
 * send is never undone here.
 */
export function sentStampFor(card, stage, now = new Date()) {
  if (!card || card.stage === stage) return {};
  if (stage === "sent" && !lastSentAt(card)) {
    const stamp = { manual_sent_at: now.toISOString() };
    const due = defaultFollowUpOn(now);
    const own = typeof card.follow_up_on === "string" && DAY_RE.test(card.follow_up_on) && toDate(card.follow_up_on)
      ? card.follow_up_on : null;
    // "YYYY-MM-DD" strings compare in date order.
    if (!own || own < due) stamp.follow_up_on = due;
    return stamp;
  }
  if ((stage === "to_contact" || stage === "drafted") && card.manual_sent_at && !card.sent_at && !card.last_sent_at) {
    const unstamp = { manual_sent_at: null };
    const stamped = toDate(card.manual_sent_at);
    if (stamped && card.follow_up_on && card.follow_up_on === defaultFollowUpOn(stamped)) unstamp.follow_up_on = null;
    return unstamp;
  }
  return {};
}

/** A database row (or a card) as the page uses it: ContactPayload's shape. */
export function toContact(row) {
  if (!row) return null;
  const { verified_email: verified, user_id: _u, research: _r, ...card } = row;
  if ("verified_email" in row) {
    const email = typeof card.email === "string" ? card.email.trim().toLowerCase() : "";
    const good = typeof verified === "string" ? verified.trim().toLowerCase() : "";
    card.email_verified = !!email && email === good;
  } else {
    card.email_verified = !!card.email_verified;
  }
  card.rewrites_left = Math.max(0, LIMITS.rewritesPerCard - count(card.rewrites_used));
  card.followup_drafts_left = Math.max(0, LIMITS.followupDraftsPerCard - count(card.followup_drafts_used));
  card.followups_left = Math.max(0, LIMITS.followupsPerCard - count(card.follow_ups_sent));
  const last = toDate(lastSentAt(card));
  card.next_followup_on = last && card.followups_left > 0 ? isoDay(addDays(last, LIMITS.followupAfterDays)) : null;
  // The replies' columns, read as nothing when the database doesn't have them yet.
  card.outcome = OUTCOME_KEYS.has(card.outcome) ? card.outcome : null;
  card.flagged = card.flagged === true;
  card.meeting_on = typeof card.meeting_on === "string" && card.meeting_on ? card.meeting_on : null;
  card.referred_by = typeof card.referred_by === "string" && card.referred_by ? card.referred_by : null;
  card.last_reply_at = typeof card.last_reply_at === "string" && card.last_reply_at ? card.last_reply_at : null;
  return card;
}

// ─── Ordering (pure) ──────────────────────────────────────────────────────────
// Within a stage: position, lowest first, then the most recently updated. A
// card the agent makes starts at 0; a card the student adds or moves goes to
// the top, or between the two cards it was dropped between.

const pos = (c) => (Number.isFinite(Number(c?.position)) ? Number(c.position) : 0);
const stamp = (c) => { const t = Date.parse(c?.updated_at || ""); return Number.isNaN(t) ? 0 : t; };

export function compareCards(a, b) {
  return pos(a) - pos(b) || stamp(b) - stamp(a) || String(a.id).localeCompare(String(b.id));
}

/** { to_contact: [...], drafted: [...], ... }, each in board order. A card
 *  with an unknown stage is shown under To contact rather than lost. */
export function groupByStage(cards) {
  const out = Object.fromEntries(STAGES.map((s) => [s.key, []]));
  for (const c of cards || []) (STAGE_KEYS.has(c.stage) ? out[c.stage] : out.to_contact).push(c);
  for (const key of Object.keys(out)) out[key].sort(compareCards);
  return out;
}

/** The position that puts a card at the top of `list` (a stage, in board order). */
export function topPosition(list) {
  return list?.length ? pos(list[0]) - 1 : 0;
}

/**
 * Where a card lands when inserted at `index` of `list` (the target stage in
 * board order, without the card being moved): halfway between its new
 * neighbours. When they share a position (agent cards all start at 0) or
 * there is no room left between them, the stage is renumbered 0, 1, 2... and
 * `respace` lists the other cards whose position has to change with it.
 */
export function placeAt(list, index) {
  const cards = list || [];
  const i = Math.max(0, Math.min(Number.isInteger(index) ? index : 0, cards.length));
  const above = i > 0 ? pos(cards[i - 1]) : null;
  const below = i < cards.length ? pos(cards[i]) : null;
  if (above === null && below === null) return { position: 0, respace: [] };
  if (above === null) return { position: below - 1, respace: [] };
  if (below === null) return { position: above + 1, respace: [] };
  const mid = (above + below) / 2;
  if (above < mid && mid < below) return { position: mid, respace: [] };
  const respace = [];
  cards.forEach((c, k) => {
    const p = k < i ? k : k + 1;
    if (pos(c) !== p) respace.push({ id: c.id, position: p });
  });
  return { position: i, respace };
}

// ─── The review queue (pure) ──────────────────────────────────────────────────
// A batch's drafts open one after another on the review page. The order is
// the order of the find's list (the candidate index), and a card that has
// gone out, by Gmail or marked by hand, is skipped by Previous and Next.

const isSent = (row) => !!lastSentAt(row);

/**
 * The queue for a find: [{ id, name, sent }] in the find's own order.
 * `find`: the find payload (its `cards` map index to contact_id), or null
 * when it could not be read. `rows`: the find's cards on the board
 * (loadFindCards). A card the payload does not list comes after the rest,
 * oldest first, and a card no longer on the board is left out.
 */
export function queueOrder(find, rows) {
  const list = Array.isArray(rows) ? rows.filter((r) => r && r.id) : [];
  const byId = new Map(list.map((r) => [r.id, r]));
  const seen = new Set();
  const out = [];
  const cards = find && find.cards && typeof find.cards === "object" ? find.cards : {};
  Object.entries(cards)
    .map(([key, card]) => [Number(key), card])
    .filter(([key, card]) => Number.isInteger(key) && card && typeof card.contact_id === "string")
    .sort((a, b) => a[0] - b[0])
    .forEach(([, card]) => {
      const row = byId.get(card.contact_id);
      if (row && !seen.has(row.id)) { seen.add(row.id); out.push(row); }
    });
  list.filter((r) => !seen.has(r.id))
    .sort((a, b) => (Date.parse(a.created_at || "") || 0) - (Date.parse(b.created_at || "") || 0))
    .forEach((r) => out.push(r));
  return out.map((r) => ({ id: r.id, name: typeof r.name === "string" ? r.name : "", sent: isSent(r) }));
}

/** The nearest unsent card before (dir -1) or after (dir 1) `currentId`, or
 *  null. With the current card not in the queue, "after" is the first unsent. */
export function queueStep(items, currentId, dir) {
  const list = Array.isArray(items) ? items : [];
  const i = list.findIndex((x) => x.id === currentId);
  if (i === -1) return dir > 0 ? (list.find((x) => !x.sent)?.id ?? null) : null;
  for (let k = i + dir; k >= 0 && k < list.length; k += dir) {
    if (!list[k].sent) return list[k].id;
  }
  return null;
}

/** Where the queue goes after `currentId` is sent: the next unsent card after
 *  it, else the first one before it the student skipped, else null (all sent). */
export function nextUnsent(items, currentId) {
  return queueStep(items, currentId, 1) ?? (Array.isArray(items) ? items.find((x) => !x.sent && x.id !== currentId)?.id ?? null : null);
}

// ─── What is left to spend (GET /agents/outreach/status) ─────────────────────
// Beaker's demo limits: searches (finds, each one shows up to 60 people),
// drafts (one per email written), and sends (a lifetime total and a daily
// cap). The status gives each as a number left; an older { left } object
// reads the same.

/** A count left, as a whole number, or null when missing or malformed. */
export function leftOf(v) {
  if (typeof v === "number" && Number.isFinite(v)) return Math.max(0, Math.trunc(v));
  if (v && typeof v === "object" && typeof v.left === "number" && Number.isFinite(v.left)) return Math.max(0, Math.trunc(v.left));
  return null;
}

/**
 * { finds, drafts, sends, todayOnly } from the status, each null when the
 * status did not say. `sends` is the tighter of the lifetime and daily
 * counts; `todayOnly` is true when that is the day's cap.
 */
export function beakerBudget(status) {
  const s = status && typeof status === "object" ? status : {};
  const total = leftOf(s.sends_left_total);
  const today = leftOf(s.sends_left_today);
  const sends = total === null ? today : today === null ? total : Math.min(total, today);
  return {
    finds: leftOf(s.finds_left),
    drafts: leftOf(s.drafts_left),
    sends,
    todayOnly: today !== null && (total === null || today < total),
  };
}

/** "2 searches left, 50 emails left to send today", or "" when the status lacks either. */
export function budgetText(budget) {
  if (!budget || budget.finds === null || budget.sends === null) return "";
  return BEAKER_LINES.budgetLeft(budget.finds, budget.sends, budget.todayOnly);
}

// ─── Writes: only the student's columns ──────────────────────────────────────

function text(value, max) {
  return (typeof value === "string" ? value : value == null ? "" : String(value)).slice(0, max);
}

function clean(fields, allowed) {
  const out = {};
  for (const key of allowed) {
    if (!Object.prototype.hasOwnProperty.call(fields, key) || fields[key] === undefined) continue;
    const v = fields[key];
    switch (key) {
      case "name": {
        const name = text(v, 1000).trim().slice(0, MAX.name);
        if (!name) throw new OutreachError("Add a name.", "name_required");
        out.name = name;
        break;
      }
      case "title":
      case "organization":
        out[key] = text(v, 1000).trim().slice(0, MAX[key]);
        break;
      case "email": {
        const email = text(v, 1000).trim();
        if (!email) { out.email = null; break; }
        if (email.length > MAX.email || !EMAIL_RE.test(email)) {
          throw new OutreachError("That email address doesn't look right.", "bad_email");
        }
        out.email = email;
        break;
      }
      case "subject":
      case "body":
      case "notes":
        out[key] = text(v, MAX[key]);
        break;
      case "follow_up_on": {
        if (v === null || v === "") { out.follow_up_on = null; break; }
        const d = typeof v === "string" && DAY_RE.test(v) ? toDate(v) : null;
        if (!d) throw new OutreachError("That date doesn't look right.", "bad_date");
        out.follow_up_on = v;
        break;
      }
      case "stage":
        if (!STAGE_KEYS.has(v)) throw new OutreachError("That stage doesn't exist.", "bad_stage");
        out.stage = v;
        break;
      case "position":
        if (!Number.isFinite(Number(v))) throw new OutreachError("Couldn't place that card.", "bad_position");
        out.position = Number(v);
        break;
      case "meeting_on": {
        if (v === null || v === "") { out.meeting_on = null; break; }
        const d = typeof v === "string" && DAY_RE.test(v) ? toDate(v) : null;
        if (!d) throw new OutreachError("That date doesn't look right.", "bad_date");
        out.meeting_on = v;
        break;
      }
      case "manual_sent_at": {
        if (v === null) { out.manual_sent_at = null; break; }
        const d = toDate(v);
        if (!d) throw new OutreachError("That date doesn't look right.", "bad_date");
        out.manual_sent_at = d.toISOString();
        break;
      }
      default:
        break;
    }
  }
  return out;
}

// ─── Reads and writes ─────────────────────────────────────────────────────────

/** Every card on the student's board, in board order within each stage. */
export async function loadBoard(userId) {
  const { data, error } = await withColumns(BOARD_COLUMNS, ["replies"], (columns) => (
    supabase.from("outreach_contacts").select(columns)
      .eq("user_id", userId)
      .order("position", { ascending: true })
      .order("updated_at", { ascending: false })
      .limit(BOARD_LIMIT)));
  if (error) throw new OutreachError("Couldn't load your board. Try again.", "load");
  return (data || []).map(toContact);
}

/** One card with everything the review page needs, or null if it is not theirs. */
export async function getContact(userId, id) {
  const { data, error } = await withNewColumns(CONTACT_COLUMNS, (columns) => (
    supabase.from("outreach_contacts").select(columns).eq("id", id).eq("user_id", userId).maybeSingle()));
  if (error) throw new OutreachError("Couldn't open that card. Try again.", "load");
  return toContact(data);
}

/** The cards one find drafted, oldest first, or [] when none: the list page's
 *  rows, and the review queue's. */
export async function loadFindCards(userId, findId) {
  const { data, error } = await withNewColumns(LIST_COLUMNS, (columns) => (
    supabase.from("outreach_contacts").select(columns).eq("user_id", userId).eq("find_id", findId)
      .order("created_at", { ascending: true }).limit(BOARD_LIMIT)));
  if (error) throw new OutreachError("Couldn't load this batch. Try again.", "load");
  return (data || []).map(toContact);
}

/** The candidate indexes of the batch being written for a find, [] when none
 *  is: how many emails are still to come. */
export async function loadFindPicks(userId, findId) {
  const { data, error } = await supabase.from("outreach_finds").select("picks")
    .eq("id", findId).eq("user_id", userId).maybeSingle();
  if (error) throw new OutreachError("Couldn't load this batch. Try again.", "load");
  return Array.isArray(data?.picks) ? data.picks : [];
}

/** The sent cards whose follow-up is due and can go out in the same Gmail
 *  thread, longest wait first. */
export async function loadFollowups(userId, today = new Date()) {
  const { data, error } = await withNewColumns(LIST_COLUMNS, (columns) => (
    supabase.from("outreach_contacts").select(columns).eq("user_id", userId).eq("stage", "sent").eq("sent_via", "gmail")
      .order("last_sent_at", { ascending: true }).limit(BOARD_LIMIT)));
  if (error) throw new OutreachError("Couldn't load your follow-ups. Try again.", "load");
  return (data || []).map(toContact).filter((c) => c.gmail_thread_id && followUpDue(c, today));
}

/** A card the student adds by hand (free, outside Beaker's limits). */
export async function addContact(userId, fields) {
  const row = { user_id: userId, stage: "to_contact", ...clean(fields || {}, INSERT_COLUMNS) };
  if (!row.name) throw new OutreachError("Add a name.", "name_required");
  const { data, error } = await withNewColumns(CONTACT_COLUMNS, (columns) => (
    supabase.from("outreach_contacts").insert(row).select(columns).single()));
  if (error) throw new OutreachError("Couldn't add that contact. Try again.", "save");
  return toContact(data);
}

async function update(userId, id, patch, message) {
  const { data, error } = await withNewColumns(CONTACT_COLUMNS, (columns) => (
    supabase.from("outreach_contacts").update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", id).eq("user_id", userId).select(columns).single()));
  if (error) throw new OutreachError(message, "save");
  return toContact(data);
}

/** Change a card. Anything outside the student's columns is dropped. */
export async function updateContact(userId, id, patch) {
  return update(userId, id, clean(patch || {}, UPDATE_COLUMNS), "Couldn't save that. Try again.");
}

/** Save an unsent email's To, subject or body (only those; the list page's
 *  autosave). An email that has gone out since stays as it went. */
export async function saveEmail(userId, id, patch) {
  const fields = { ...clean(patch || {}, ["email", "subject", "body"]), updated_at: new Date().toISOString() };
  const { data, error } = await withNewColumns(CONTACT_COLUMNS, (columns) => (
    supabase.from("outreach_contacts").update(fields).eq("id", id).eq("user_id", userId)
      .is("sent_at", null).is("manual_sent_at", null).select(columns).maybeSingle()));
  if (error) throw new OutreachError("Couldn't save that. Try again.", "save");
  if (!data) throw new OutreachError("This email has gone out or was deleted, so it can't be changed.", "gone");
  return toContact(data);
}

/** Move a card to `stage` at `position`. `extra` is merged into the same write
 *  (see sentStampFor), filtered to the student's columns like any update. */
export async function moveContact(userId, id, stage, position, extra = {}) {
  const patch = clean({ ...extra, stage, position }, UPDATE_COLUMNS);
  return update(userId, id, patch, "Couldn't move that card. Try again.");
}

export async function deleteContact(userId, id) {
  const { error } = await supabase.from("outreach_contacts").delete().eq("id", id).eq("user_id", userId);
  if (error) throw new OutreachError("Couldn't delete that contact. Try again.", "delete");
}

/** "I sent it myself" (after Copy or the mail app): Sent, stamped now, with
 *  the follow-up date the backend would set after a Gmail send. */
export async function markSentByHand(userId, id) {
  const now = new Date();
  return update(userId, id, {
    stage: "sent",
    manual_sent_at: now.toISOString(),
    follow_up_on: defaultFollowUpOn(now),
  }, "Couldn't mark that as sent. Try again.");
}

// ─── Replies, what is owed, and how it ended ─────────────────────────────────
// When someone writes back, the student pastes the reply on the card. The
// backend screens it, reads it and drafts what the student owes; each thing
// owed is a task with a due date. Students read their replies and tasks here
// (RLS), may delete a reply, and may change a task's draft, attachment choice,
// date and status. A pasted reply is another adult's words: nothing here logs
// it, and it only ever travels between this page and the student's own card.

/** What a reply can be, as the student picks it. `owes`: what Beaker drafts. */
export const REPLY_KINDS = [
  { key: "yes_call",      label: "Yes to a call",      owes: "A reply offering two or three times to talk." },
  { key: "yes_visit",     label: "Yes to a visit",     owes: "A reply offering two or three times to come by." },
  { key: "send_cv",       label: "Asked for your CV",  owes: "A short reply with your résumé attached." },
  { key: "referral",      label: "Pointed you to someone", owes: "A thank-you, and a first email to the person they named, copying them." },
  { key: "not_now",       label: "Not right now",      owes: "A thank-you, and a reminder to write again when they said." },
  { key: "no_room",       label: "No room",            owes: "A short thank-you that asks for nothing. Then the card closes." },
  { key: "program",       label: "Apply to a program", owes: "A thank-you, and a reminder for the program's deadline." },
  { key: "question",      label: "A question",         owes: "An answer from your record. Anything it can't say is left for you." },
  { key: "out_of_office", label: "Away right now",     owes: "Nothing to send. A reminder to check again after they're back." },
  { key: "other",         label: "Something else",     owes: "A short thank-you." },
];
const REPLY_KIND_KEYS = new Set(REPLY_KINDS.map((k) => k.key));

/** What a task asks of the student, by kind. */
export const TASK_KINDS = [
  { key: "thank_you",   label: "Say thank you" },
  { key: "send_cv",     label: "Send your CV" },
  { key: "schedule",    label: "Offer times" },
  { key: "referral",    label: "Write to the person they suggested" },
  { key: "write_again", label: "Write again" },
  { key: "apply",       label: "Apply to the program" },
  { key: "answer",      label: "Answer their question" },
  { key: "check_in",    label: "Check in" },
];

/** How a conversation ended. `portfolio`: a real result worth adding to the Portfolio. */
export const OUTCOMES = [
  { key: "conversation", label: "We talked" },
  { key: "referral",     label: "They pointed me to someone else" },
  { key: "shadow",       label: "I shadowed them", portfolio: true },
  { key: "remote_task",  label: "They gave me something to work on", portfolio: true },
  { key: "placement",    label: "I got a spot", portfolio: true },
  { key: "program",      label: "They sent me to a program", portfolio: true },
  { key: "declined",     label: "They said no, kindly" },
  { key: "no_reply",     label: "They never wrote back" },
  { key: "went_quiet",   label: "They stopped replying" },
  { key: "flagged",      label: "I stopped because something felt off" },
];
const OUTCOME_KEYS = new Set(OUTCOMES.map((o) => o.key));

export const TASK_STATUSES = ["open", "done", "dismissed"];
const TASK_STATUS_KEYS = new Set(TASK_STATUSES);
export const ATTACH_KINDS = ["none", "portfolio", "own"];
const ATTACH_KEYS = new Set(ATTACH_KINDS);
export const RED_FLAG_KINDS = ["secrecy", "private_channel", "money", "ride", "alone", "personal_info"];
const RED_FLAG_KEYS = new Set(RED_FLAG_KINDS);

/** The backend's numbers for replies (spec section 1). */
export const REPLY_LIMITS = {
  replyChars: 8000,
  replyWords: 175,
  redraftsPerTask: 3,
  timesChars: 300,
  attachBytes: 2 * 1024 * 1024,
};
export const ATTACH_MAX = REPLY_LIMITS.attachBytes;

/** The label of `key` in one of the lists above, or "". */
export function labelFor(list, key) {
  return (Array.isArray(list) ? list : []).find((x) => x.key === key)?.label || "";
}

const REPLY_COLUMNS = "id, contact_id, body, kind, red_flags, flag_marks, safety, went_ahead, read, status, created_at";
const TASK_COLUMNS = "id, contact_id, reply_id, kind, status, due_on, subject, body, attach, cc, to_contact_id, redrafts_used, sent_at, created_at, updated_at";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The tables are newer than the page can be: a database without them answers
// with one of these, and the page then just has no replies or tasks yet.
const NO_TABLE = new Set(["42P01", "PGRST205", "PGRST200"]);

const strings = (v, max = 20) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()).slice(0, max) : []);

/** Where the screen found each flag in a reply's body ([{ kind, start, end }],
 *  the backend's flag_marks), checked and turned into string indexes the page
 *  can slice with. The backend counts characters (code points) and a JS string
 *  counts UTF-16 units, so an emoji before a mark would shift it: the offsets
 *  are converted here. Kept only for a flag the reply carries, one per kind,
 *  inside the body and non-empty, in order, overlaps dropped (the earlier
 *  stays), at most six. */
function toFlagMarks(value, body, flags) {
  if (!Array.isArray(value) || !value.length || !body) return [];
  const units = [0];                       // units[i]: where code point i starts in the string
  for (const ch of body) units.push(units[units.length - 1] + ch.length);
  const points = units.length - 1;
  const known = new Set(flags);
  const seen = new Set();
  const marks = value.slice(0, 12)
    .filter((m) => m && typeof m === "object" && known.has(m.kind)
      && Number.isInteger(m.start) && Number.isInteger(m.end) && m.start >= 0 && m.start < m.end && m.end <= points)
    .sort((a, b) => a.start - b.start);
  const out = [];
  for (const m of marks) {
    if (seen.has(m.kind)) continue;
    const start = units[m.start];
    if (out.length && start < out[out.length - 1].end) continue;
    seen.add(m.kind);
    out.push({ kind: m.kind, start, end: units[m.end] });
    if (out.length === 6) break;
  }
  return out;
}

/** A reply as the page uses it: the backend's reply_payload shape. */
export function toReply(row) {
  if (!row || typeof row !== "object") return null;
  const { user_id: _u, ...r } = row;
  const read = r.read && typeof r.read === "object" && !Array.isArray(r.read) ? r.read : {};
  const named = read.named && typeof read.named === "object" ? read.named : null;
  const redFlags = strings(r.red_flags, 6).filter((k) => RED_FLAG_KEYS.has(k));
  // Beaker's read never came back: safety is raised only because nothing read
  // it, with no flag of the code's own and an empty read (a read that landed
  // always stores its keys). Taken from the stored read, not the status, which
  // turns "drafted" once the student drafts from it.
  const unread = r.unread === true || (r.safety === true && !redFlags.length && !Object.keys(read).length);
  const body = typeof r.body === "string" ? r.body : "";
  return {
    ...r,
    body,
    kind: REPLY_KIND_KEYS.has(r.kind) ? r.kind : null,
    red_flags: redFlags,
    flag_marks: unread ? [] : toFlagMarks(r.flag_marks, body, redFlags),
    safety: r.safety === true,
    unread,
    went_ahead: r.went_ahead === true,
    status: ["read", "failed", "drafted"].includes(r.status) ? r.status : "read",
    flags_said: strings(r.flags_said, 6),
    read: {
      summary: typeof read.summary === "string" ? read.summary : "",
      dates: (Array.isArray(read.dates) ? read.dates : [])
        .filter((d) => d && typeof d.text === "string" && d.text.trim())
        .map((d) => ({ text: d.text, on: typeof d.on === "string" && DAY_RE.test(d.on) ? d.on : null }))
        .slice(0, 10),
      promises: strings(read.promises, 10),
      named: named && typeof named.name === "string" && named.name.trim()
        ? { name: named.name.trim(), email: typeof named.email === "string" && named.email.trim() ? named.email.trim() : null }
        : null,
      deadline: typeof read.deadline === "string" && DAY_RE.test(read.deadline) ? read.deadline : null,
      return_on: typeof read.return_on === "string" && DAY_RE.test(read.return_on) ? read.return_on : null,
    },
  };
}

/** True when something in the reply was unusual: the code screen raised a
 *  flag, or the model's read did (or gave no answer, which counts the same). */
export function replyFlagged(reply) {
  return !!reply && (reply.red_flags.length > 0 || reply.safety === true);
}

/** A task as the page uses it: the backend's task_payload shape. */
export function toTask(row) {
  if (!row || typeof row !== "object") return null;
  const { user_id: _u, ...t } = row;
  const used = count(t.redrafts_used);
  return {
    ...t,
    status: TASK_STATUS_KEYS.has(t.status) ? t.status : "open",
    attach: ATTACH_KEYS.has(t.attach) ? t.attach : "none",
    subject: typeof t.subject === "string" ? t.subject : "",
    body: typeof t.body === "string" ? t.body : "",
    cc: typeof t.cc === "string" && t.cc.trim() ? t.cc.trim() : null,
    redrafts_used: used,
    redrafts_left: Math.max(0, REPLY_LIMITS.redraftsPerTask - used),
  };
}

/** Where a task stands against today: { label, due, late }. `due` is true
 *  from its date on (the amber words), `late` once that day has passed. */
export function taskDue(task, today = new Date()) {
  const days = daysBetween(today, task?.due_on);
  if (days === null) return { label: "", due: false, late: false };
  if (days < 0) return { label: days === -1 ? "Due yesterday" : `${-days} days late`, due: true, late: true };
  return { label: `Due ${dayLabel(task.due_on, today)}`, due: days <= 0, late: false };
}

/** What a task asks, in a few words about the person ("Thank Dr. Ruiz",
 *  "Send your CV to Dr. Ruiz"). `name`: who it is for. */
export function taskWhat(task, name) {
  const who = typeof name === "string" && name.trim() ? name.trim() : "them";
  switch (task?.kind) {
    case "thank_you": return `Thank ${who}`;
    case "send_cv": return `Send your CV to ${who}`;
    case "schedule": return `Offer ${who} times to talk`;
    case "referral": return `Write to ${who}`;
    case "write_again": return `Write to ${who} again`;
    case "apply": return `Apply to the program ${who} suggested`;
    case "answer": return `Answer ${who}'s question`;
    case "check_in": return `Check in with ${who}`;
    default: return labelFor(TASK_KINDS, task?.kind) || "Write back";
  }
}

/** Every reply pasted on one card, newest first. */
export async function loadReplies(contactId, { userId } = {}) {
  if (!UUID_RE.test(String(contactId || ""))) return [];
  let q = supabase.from("outreach_replies").select(REPLY_COLUMNS).eq("contact_id", contactId);
  if (userId) q = q.eq("user_id", userId);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(50);
  if (error) {
    if (NO_TABLE.has(error.code)) return [];
    throw new OutreachError("Couldn't load their replies. Try again.", "load");
  }
  return (data || []).map(toReply).filter(Boolean);
}

/**
 * The student's tasks, soonest due first. `opts`: { contactId } for one
 * card's (those on it, and a referral's email that goes to it), { status }
 * for one status ("open" for the To do zone), { userId } to scope the read
 * as well as RLS does. A string is taken as the userId.
 */
export async function loadTasks(opts = {}) {
  const o = typeof opts === "string" ? { userId: opts } : (opts || {});
  let q = supabase.from("outreach_tasks").select(TASK_COLUMNS);
  if (o.userId) q = q.eq("user_id", o.userId);
  if (o.contactId) {
    if (!UUID_RE.test(String(o.contactId))) return [];
    q = q.or(`contact_id.eq.${o.contactId},to_contact_id.eq.${o.contactId}`);
  }
  if (o.status && TASK_STATUS_KEYS.has(o.status)) q = q.eq("status", o.status);
  const { data, error } = await q.order("due_on", { ascending: true }).order("created_at", { ascending: true }).limit(BOARD_LIMIT);
  if (error) {
    if (NO_TABLE.has(error.code)) return [];
    throw new OutreachError("Couldn't load what you owe. Try again.", "load");
  }
  return (data || []).map(toTask).filter(Boolean);
}

/** id -> { id, name, email, subject, stage } for the cards a task names
 *  (a referral's new card, or the card that pointed the student to it). */
export async function loadPeople(ids, { userId } = {}) {
  const list = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => UUID_RE.test(String(id || ""))))].slice(0, 100);
  if (!list.length) return {};
  let q = supabase.from("outreach_contacts").select("id, name, email, subject, stage").in("id", list);
  if (userId) q = q.eq("user_id", userId);
  const { data, error } = await q;
  if (error) throw new OutreachError("Couldn't load that card. Try again.", "load");
  return Object.fromEntries((data || []).map((c) => [c.id, c]));
}

/** The cards Beaker made for people a reply on this card pointed the student
 *  to (their referred_by is this card): [{ id, name, stage }]. Empty when the
 *  database doesn't have the column yet. */
export async function loadReferred(contactId, { userId } = {}) {
  if (!UUID_RE.test(String(contactId || ""))) return [];
  let q = supabase.from("outreach_contacts").select("id, name, stage").eq("referred_by", contactId);
  if (userId) q = q.eq("user_id", userId);
  const { data, error } = await q.limit(20);
  if (error) {
    if (error.code === "42703" || NO_TABLE.has(error.code)) return [];
    throw new OutreachError("Couldn't load that card. Try again.", "load");
  }
  return (data || []).filter((c) => c && c.id);
}

/** Save a task's draft: its subject, body or attachment choice (only those;
 *  the reply page's autosave). A task that went out or was closed stays as it was. */
export async function saveTask(id, patch, { userId } = {}) {
  const fields = {};
  if (typeof patch?.subject === "string") fields.subject = patch.subject.slice(0, MAX.subject);
  if (typeof patch?.body === "string") fields.body = patch.body.slice(0, MAX.body);
  if (patch?.attach !== undefined) {
    if (!ATTACH_KEYS.has(patch.attach)) throw new OutreachError("Pick what to attach.", "bad_attach");
    fields.attach = patch.attach;
  }
  if (!Object.keys(fields).length) return null;
  // updated_at is the table's trigger's to set: students hold no grant on it,
  // and naming it would refuse the whole save.
  let q = supabase.from("outreach_tasks").update(fields).eq("id", id).eq("status", "open").is("sent_at", null);
  if (userId) q = q.eq("user_id", userId);
  const { data, error } = await q.select(TASK_COLUMNS).maybeSingle();
  if (error) throw new OutreachError("Couldn't save that. Try again.", "save");
  if (!data) throw new OutreachError("This one has gone out or was closed, so it can't be changed.", "gone");
  return toTask(data);
}

/**
 * Whether `file` can go with an email: a PDF (by its first bytes, "%PDF-",
 * not only its name) of at most 2 MB. -> { ok: true } or { ok: false, code,
 * message }. Only the first five bytes are read; the file stays where it is.
 */
export async function checkPdf(file) {
  if (!file || typeof file.size !== "number") return { ok: false, code: "no_file", message: "Pick the PDF to attach first." };
  if (file.size > ATTACH_MAX) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    return { ok: false, code: "attachment_too_big", message: `That file is ${mb} MB. Beaker attaches PDFs up to 2 MB.` };
  }
  if (file.size < 5) return { ok: false, code: "bad_attachment", message: "That file is empty. Pick the PDF of your résumé." };
  const named = /\.pdf$/i.test(String(file.name || ""));
  if (file.type && file.type !== "application/pdf" && !named) {
    return { ok: false, code: "bad_attachment", message: "That isn't a PDF. Save your résumé as a PDF, then pick it here." };
  }
  let head = "";
  try {
    const buf = await file.slice(0, 5).arrayBuffer();
    head = String.fromCharCode(...new Uint8Array(buf));
  } catch {
    return { ok: false, code: "bad_attachment", message: "Couldn't open that file. Try picking it again." };
  }
  if (head !== "%PDF-") return { ok: false, code: "bad_attachment", message: "That file isn't really a PDF. Save your résumé as a PDF, then pick it here." };
  return { ok: true };
}
