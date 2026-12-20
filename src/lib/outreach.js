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
// without them.
const NEW_COLUMNS = "reach, unit, flags";
let hasNewColumns = true;
async function withNewColumns(columns, run) {
  if (hasNewColumns) {
    const res = await run(`${columns}, ${NEW_COLUMNS}`);
    if (res?.error?.code !== "42703") return res;
    hasNewColumns = false;   // until the page is loaded again
  }
  return run(columns);
}

// The database's column grants for the `authenticated` role.
const INSERT_COLUMNS = ["stage", "name", "title", "organization", "email", "notes", "follow_up_on", "position"];
const UPDATE_COLUMNS = ["stage", "name", "title", "organization", "email", "subject", "body", "notes",
  "follow_up_on", "position", "manual_sent_at"];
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
  const { data, error } = await supabase.from("outreach_contacts").select(BOARD_COLUMNS)
    .eq("user_id", userId)
    .order("position", { ascending: true })
    .order("updated_at", { ascending: false })
    .limit(BOARD_LIMIT);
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
