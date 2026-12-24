import { parseDay } from "../../../../lib/dates.js";
import { OUTCOMES, labelFor, taskDue, taskWhat } from "../../../../lib/outreach.js";

// The To do zone's rules and the outcome words, kept apart from the drawing.
//
// A task is something the student owes someone who wrote back: a thank-you,
// their CV, times to meet, a note to the person they were pointed to. Rows
// come from outreach_tasks (the backend writes them; the student may mark
// one done or dismiss it). `due_on` is a calendar date ("2026-12-24"):
// outreach.js's taskDue reads it by hand, never with new Date("YYYY-MM-DD"),
// so it never slips to the evening before in a US zone. What a task asks and
// how its date reads come from outreach.js too, so the reply page and the
// board say the same thing.
//
// The words here never carry what a reply said: only the kind of task, the
// name on the card and the date.

const DAY_RE = /^\d{4}-\d{2}-\d{2}/;

/** The open tasks, soonest first (then oldest first, then by id, so the order is stable). */
export function openTasks(tasks) {
  const list = Array.isArray(tasks) ? tasks.filter((t) => t && t.id && (t.status || "open") === "open") : [];
  // "YYYY-MM-DD" strings sort in date order; a task without a date goes last.
  const key = (t) => (typeof t.due_on === "string" && DAY_RE.test(t.due_on) ? t.due_on.slice(0, 10) : "9999-12-31");
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return list.sort((a, b) => cmp(key(a), key(b)) || cmp(a.created_at || "", b.created_at || "") || cmp(String(a.id), String(b.id)));
}

/** How a task's date reads: { text, now } ("Due today", "3 days late", "Due
 *  May 4"). `now` (due today or late) is what the zone marks in amber; the
 *  words say it as well. */
export function dueState(task, today = new Date()) {
  const d = taskDue(task, today);
  return { text: d.label, now: d.due };
}

// ─── Grouped by when ─────────────────────────────────────────────────────────
// The zone's sheet has three columns: what is due today or late, what is due
// in the next seven days, and everything after that (a task with no date
// too). Every task shows; nothing folds away.

/** The zone's three groups, in reading order. `empty` is the one line an
 *  empty group shows. */
export const TODO_GROUPS = [
  { key: "now", label: "Due now", empty: "Nothing due now." },
  { key: "week", label: "This week", empty: "Nothing this week." },
  { key: "later", label: "Later", empty: "Nothing later." },
];

const WEEK_DAYS = 7;

/** Whole days from the student's local today to a task's due date (negative
 *  when late), or null with no date. The date is parsed by hand (parseDay),
 *  never with new Date("YYYY-MM-DD"), which would slip to the evening before
 *  in a US zone. */
export function daysUntilDue(task, today = new Date()) {
  if (typeof task?.due_on !== "string" || !DAY_RE.test(task.due_on)) return null;
  const due = parseDay(task.due_on);
  // A date that does not exist ("2026-02-30") rolls over in Date: refuse it,
  // as outreach.js does, so the group and the chip agree.
  if (!due || Number.isNaN(due.getTime()) || due.getDate() !== Number(task.due_on.slice(8, 10))) return null;
  const base = today instanceof Date && !Number.isNaN(today.getTime()) ? today : new Date();
  const start = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  // Rounded, so a daylight-saving day (23 or 25 hours) still counts as one.
  return Math.round((due.getTime() - start.getTime()) / 86400000);
}

/** Which group a task sits in: "now" (due today or late), "week" (due in
 *  the next 7 days) or "later" (after that, or no date). */
export function groupOf(task, today = new Date()) {
  const days = daysUntilDue(task, today);
  if (days === null) return "later";
  if (days <= 0) return "now";
  return days <= WEEK_DAYS ? "week" : "later";
}

/** The open tasks split into TODO_GROUPS, each { key, label, empty, tasks },
 *  soonest first inside each. */
export function groupTasks(tasks, today = new Date()) {
  const by = { now: [], week: [], later: [] };
  for (const t of openTasks(tasks)) by[groupOf(t, today)].push(t);
  return TODO_GROUPS.map((g) => ({ ...g, tasks: by[g.key] }));
}

/** How many open tasks are due today or late. */
export function dueNowCount(tasks, today = new Date()) {
  return openTasks(tasks).filter((t) => taskDue(t, today).due).length;
}

const nameOf = (card) => (card && typeof card.name === "string" ? card.name.trim() : "");

/**
 * What a task asks, as the zone writes it: { what, who, card }.
 *   what  "Thank Elena Ruiz", "Send your CV to Elena Ruiz", "Write to Sam Lee"
 *   who   the card's title and organization; for a note to someone a person
 *         pointed to, who suggested it ("Elena Ruiz suggested them")
 *   card  the card the task is about (for a referral, the new person's)
 * `cardsById`: a Map of the board's cards by id.
 */
export function taskLine(task, cardsById) {
  const get = (id) => (id && cardsById?.get ? cardsById.get(id) : null) || null;
  const own = get(task?.contact_id);
  const other = task?.to_contact_id && task.to_contact_id !== task.contact_id ? get(task.to_contact_id) : null;
  const card = task?.kind === "referral" && other ? other : own;
  const what = taskWhat(task, nameOf(card));
  let who = [card?.title, card?.organization].map((v) => (typeof v === "string" ? v.trim() : "")).filter(Boolean).join(", ");
  if (task?.kind === "referral" && other && nameOf(own)) who = `${nameOf(own)} suggested them`;
  return { what, who, card };
}

/** Where "Open" goes: the reply flow on the task's own card, with the task named. */
export function taskPath(task) {
  const id = task?.contact_id || task?.to_contact_id;
  if (!id) return "/agents/outreach";
  return `/agents/outreach/${encodeURIComponent(id)}?task=${encodeURIComponent(task.id)}`;
}

// ─── Outcomes ─────────────────────────────────────────────────────────────────
// How a conversation ended, as the student picks it in "How did it end?".
// The keys and the choice words are outreach.js's OUTCOMES; here each also
// gets `short`, the label a card wears ("Ended: Shadow day"), and `hint`,
// the line under the choice. Four are something real for the Portfolio.

const EXTRA = {
  conversation: { short: "Had a talk", hint: "A call, a video chat or a meeting." },
  referral: { short: "Pointed on", hint: "A colleague, a grad student or another office." },
  shadow: { short: "Shadow day", hint: "A day or a visit to see the work up close." },
  remote_task: { short: "Remote project", hint: "A small project or task, done from home." },
  placement: { short: "Got a spot", hint: "A place in a lab, an internship or a team." },
  program: { short: "Program", hint: "A program or application they told you about." },
  declined: { short: "No room", hint: "No room right now. That's common, and it isn't about you." },
  no_reply: { short: "No reply", hint: "People get busy. It happens to everyone." },
  went_quiet: { short: "Went quiet", hint: "You were writing, and then nothing came back." },
  flagged: { short: "Stopped it", hint: "Trusting that feeling is the right call." },
};
const STOPPED = new Set(["declined", "no_reply", "went_quiet", "flagged"]);

const entry = (o) => ({
  key: o.key, choice: o.label || labelFor(OUTCOMES, o.key), portfolio: o.portfolio === true,
  short: EXTRA[o.key]?.short || o.label, hint: EXTRA[o.key]?.hint || "",
});
const LIST = (Array.isArray(OUTCOMES) ? OUTCOMES : []).filter((o) => o && o.key).map(entry);
const BY_KEY = new Map(LIST.map((o) => [o.key, o]));

/** The choices in two groups: "It went somewhere" and "It stopped". */
export const OUTCOME_GROUPS = [
  { key: "went", label: "It went somewhere", items: LIST.filter((o) => !STOPPED.has(o.key)) },
  { key: "stopped", label: "It stopped", items: LIST.filter((o) => STOPPED.has(o.key)) },
];

/** The outcome's entry ({ key, choice, short, hint, portfolio }), or null for anything else. */
export function outcomeOf(key) {
  return BY_KEY.get(key) || null;
}

// What each Portfolio-worthy outcome fills in on the Portfolio's add form.
// The categories are Common App ones the Portfolio already knows.
const PORTFOLIO = {
  shadow: { title: "Job shadow", category: "Career Oriented" },
  remote_task: { title: "Remote project", category: "Research" },
  placement: { title: "Internship", category: "Internship" },
  program: { title: "Program", category: "Academic" },
};

/** True when the outcome is a real result the student could add to the Portfolio. */
export function goesOnPortfolio(outcome) {
  return !!outcomeOf(outcome)?.portfolio && Object.prototype.hasOwnProperty.call(PORTFOLIO, outcome);
}

/**
 * The Portfolio's add form, filled in from the card:
 * "/portfolio?add=activity&title=...&organization=...&category=...", or null.
 * Nothing is written by following it: the Portfolio adds the row only when
 * the student saves its form.
 */
export function portfolioPath(card, outcome) {
  if (!goesOnPortfolio(outcome)) return null;
  const base = PORTFOLIO[outcome];
  const research = outcome === "placement" && card?.purpose === "research";
  const title = research ? "Research placement" : base.title;
  const category = research ? "Research" : base.category;
  const organization = typeof card?.organization === "string" ? card.organization.trim().slice(0, 100) : "";
  const q = new URLSearchParams({ add: "activity", title, ...(organization ? { organization } : {}), category });
  return `/portfolio?${q.toString()}`;
}
