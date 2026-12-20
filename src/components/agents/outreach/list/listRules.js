import { looksPersonal, sendProblems, validEmail } from "../mailTools.js";
import { FOLLOWUP_MAX_WORDS, MAX_WORDS, wordCount } from "../options.js";
import { findClaimRanges } from "../ClaimEditor.jsx";
import { safeHref } from "../flowUi.jsx";
import { followEdited } from "./keptDraft.js";

// What the list page says about each email, worked out from the card and the
// words on screen. Pure: no calls. The backend checks everything again before
// it queues anything, and more.

// A first email's subject as the backend will send it (draft.email_problems):
// 12 words and 120 characters at most. The card's column holds more, so the
// check is here, before Send, not only in Gmail's refusal after it.
export const SEND_SUBJECT_CHARS = 120;
const SEND_SUBJECT_WORDS = 12;

/** What the subject breaks of the send rule, in plain words. */
export function subjectProblems(subject) {
  const s = String(subject || "").trim();
  const out = [];
  const n = wordCount(s);
  if (n > SEND_SUBJECT_WORDS) out.push(`The subject has ${n} words. Keep it to ${SEND_SUBJECT_WORDS} or fewer.`);
  if (s.length > SEND_SUBJECT_CHARS) out.push(`The subject is ${s.length} characters. Keep it to ${SEND_SUBJECT_CHARS} or fewer.`);
  return out;
}

const text = (v) => (typeof v === "string" ? v.trim() : "");
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Only a greeting that ends (a comma, a colon, a new line) before the student
// starts talking: a body opening "Hi I'm a junior who loves reefs, and..."
// would lose half its first sentence.
const GREETING = /^(?:dear|hi|hello|hey|greetings|good (?:morning|afternoon|evening))\b(?:(?!\s(?:i(?![.\w])|my\b|we\b))[^\n,:;!]){0,80}(?:[,:;!]|(?=\n))\s*/i;

// Where a sentence ends: a stop, any closing quote or bracket, then a space
// and something that isn't a small letter. Not after "Dr." or an initial.
const STOP = /[.!?]+["'\u201d\u2019)\]]*(?=\s+[^a-z\s])/g;
const NOT_A_STOP = /(?:^|[\s(])(?:dr|mr|mrs|ms|prof|st|jr|sr|vs|etc|no|fig|dept|univ|approx|inc|ltd|co|[a-z](?:\.[a-z])*|ph\.d)\.$/i;

/** The sentences of the body that hold [start, end), as one line. A blank
 *  line always ends one; the greeting is never part of it. */
function sentenceAt(body, start, end) {
  const greeting = GREETING.exec(body)?.[0].length || 0;
  let from = start >= greeting ? greeting : 0;
  let to = body.length;
  for (const m of body.matchAll(/\n[ \t\r]*\n/g)) {
    if (m.index >= from && m.index + m[0].length <= start) from = m.index + m[0].length;
    else if (m.index >= end) { to = m.index; break; }
  }
  const base = from;
  for (const m of body.slice(from, to).matchAll(STOP)) {
    const stop = base + m.index;
    const at = stop + m[0].length;
    if (m[0][0] === "." && NOT_A_STOP.test(body.slice(Math.max(base, stop - 12), stop + 1))) continue;
    if (at <= start) { from = at; continue; }
    if (at >= end) { to = at; break; }
  }
  return body.slice(from, to).replace(/\s+/g, " ").trim();
}

const claimsOf = (card) => (Array.isArray(card?.claims) ? card.claims : []).filter((c) => text(c?.text));

/**
 * The one line the list shows for an email: the sentence that says something
 * about its person, read from the words that will go out. It is the one
 * holding the first stored claim (the backend's, each tied to a page) whose
 * words are still in the body. With none left, the first sentence after the
 * greeting. "" when nothing is written.
 */
export function lineOf(body, claims) {
  const all = typeof body === "string" ? body : "";
  for (const claim of claimsOf({ claims })) {
    const at = findClaimRanges(all, [claim]).ranges[0];
    if (at) return sentenceAt(all, at.start, at.end);
  }
  const start = GREETING.exec(all)?.[0].length || 0;
  const first = start + (all.slice(start).match(/\S/)?.index ?? 0);
  return sentenceAt(all, first, Math.min(all.length, first + 1));
}

/** The claims still in the body, for the open email: where each one sits
 *  (ClaimEditor's ranges) and the pages they came from, each page once. */
export function factsIn(body, claims) {
  const list = claimsOf({ claims });
  const { ranges } = findClaimRanges(body, list);
  const held = ranges.flatMap((r) => [r.index, ...r.inner]).sort((a, b) => a - b);
  return { ranges, pages: [...new Set(held.map((i) => list[i].source_url).filter(safeHref))] };
}

// What every email of a find was written to ask for, whoever it goes to
// (voices.PURPOSES and prompts._ROLE_ASKS: a lead, a lab member and an office
// are each asked a little differently, so this says only what they share).
const ASKED = {
  call: "ask for a 15-minute call",
  shadow: "ask if they take high school students, for something like a day of shadowing",
  research: "ask how a high school student could help with or learn this work",
};
export const askWords = (ask) => ASKED[ask] || "";

// The backend's flags (match.py and service.py set them): the word that names
// each one, and what to say when an older card carries no reason.
const FLAGS = {
  team_inbox: ["Team inbox", "Whoever reads it may pass it along."],
  weak_source: ["Check the facts", "Beaker could only back part of this one with a source."],
  shared_phrase: ["Reads like another", "Some of its wording is also in another email on this list."],
};

/** The amber notes on a row: [{ kind, label, reason }]. A note never stops an
 *  email. `no_address` is not one: the row asks for the address instead. */
export function flagsOf(card, email = card?.email) {
  const raw = Array.isArray(card?.flags) ? card.flags : [];
  const to = text(email).toLowerCase();
  const found = to !== "" && to === text(card?.email).toLowerCase() && !!card?.email_verified;
  const inbox = card?.address_kind === "inbox" && found;
  const out = [];
  const add = (kind, label, reason) => { if (!out.some((f) => f.kind === kind)) out.push({ kind, label, reason }); };
  if (inbox) add("team_inbox", FLAGS.team_inbox[0], text(raw.find((f) => f?.kind === "team_inbox")?.reason) || FLAGS.team_inbox[1]);
  for (const f of raw) {
    if (!f || typeof f !== "object" || f.kind === "no_address" || f.kind === "team_inbox") continue;
    const known = FLAGS[f.kind];
    if (known || text(f.reason)) add(String(f.kind || "note"), known?.[0] || "Worth a look", text(f.reason) || known[1]);
  }
  if (to && !found && looksPersonal(to)) {
    add("personal", "Personal address", "Beaker only sends to a school or work address, or one on their own page, so it may leave this one out.");
  }
  return out;
}

/**
 * Whether a first email can go out as it is on screen. `now`: { email,
 * subject, body }. Returns { state, problems, flags }, state one of:
 *   "ready"
 *   "no_address"   nothing in To
 *   "fix"          something the backend would refuse: what `problems` says,
 *                  or an address that isn't one yet
 */
export function checkEmail(card, now) {
  const flags = flagsOf(card, now.email);
  const missing = !text(now.email);
  const badAddress = !missing && !validEmail(now.email);
  // The address has its own words beside its box, so it is left out of these.
  const problems = [...sendProblems({ to: "a@b.co", subject: now.subject, body: now.body, maxWords: MAX_WORDS }),
    ...subjectProblems(now.subject)];
  const state = missing ? "no_address" : problems.length || badAddress ? "fix" : "ready";
  return { state, problems, flags };
}

/** The same for a follow-up, which goes out exactly as it is on the card.
 *  Two more states: "missing" (no draft yet) and "edited" (the student
 *  changed it on its own page, where it is sent from). */
export function checkFollowup(card) {
  const body = text(card?.followup_body);
  // Beaker's notes are on the first email's words, which have gone out. Only
  // where it goes still holds for this one.
  const flags = flagsOf({ ...card, flags: (Array.isArray(card?.flags) ? card.flags : []).filter((f) => f?.kind === "team_inbox") });
  if (followEdited(card)) return { state: "edited", problems: [], flags };
  if (!body) return { state: "missing", problems: [], flags };
  const problems = [
    !validEmail(card.email) && "The address your first email went to is no longer on the card. Add it back on your board.",
    wordCount(body) > FOLLOWUP_MAX_WORDS && `The follow-up is over ${FOLLOWUP_MAX_WORDS} words.`,
  ].filter(Boolean);
  return { state: problems.length ? "fix" : "ready", problems, flags };
}

/** "Maria Lee", "Maria Lee and Sam Ortiz", "Maria Lee, Sam Ortiz and 3 more". */
export function nameList(names, max = 2) {
  const list = names.map((n) => text(n) || "someone");
  if (list.length <= 1) return list[0] || "";
  if (list.length <= max) return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
  return `${list.slice(0, max).join(", ")} and ${list.length - max} more`;
}

/** "4:52 PM", or "tomorrow at 12:10 AM" / "Oct 3 at 9:00 AM" when it is not today. "" if unreadable. */
export function clockLabel(iso, now = new Date()) {
  const d = new Date(iso || "");
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(d) - day(now)) / 86400000);
  if (days === 0) return time;
  if (days === 1) return `tomorrow at ${time}`;
  return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })} at ${time}`;
}
