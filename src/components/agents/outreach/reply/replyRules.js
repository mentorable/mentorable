import { writeLocal } from "../flowUi.jsx";
import { dropLocal, readJson } from "../list/keptDraft.js";
import { RED_FLAG_KINDS } from "../../../../lib/outreach.js";

// The reply flow's rules and words, apart from the drawing: where a pasted
// reply waits until Beaker has read it, what each unusual thing in a reply
// means in plain words, and the checks an owed message gets before Send.
// No React here.

// ─── Where the flow is linked from ───────────────────────────────────────────

/** The review page with the paste box open (the follow-up list's "Paste
 *  their reply"). The To do zone opens `?task=<id>` instead. */
export const replyPath = (contactId) => `/agents/outreach/${encodeURIComponent(contactId)}?reply=paste`;

/** Go to an in-app path from a piece that has no `navigate` (the list's rows):
 *  the router follows the history change, as the legal pages do. */
export function goTo(path) {
  window.history.pushState({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

// ─── The paste, kept until Beaker has read it ────────────────────────────────
// A reply is long and pasted once; losing it to a reload, a dropped connection
// or a limit would mean finding it again. So it stays in this browser, on this
// card, from the first keystroke until the backend has it (the read landed, or
// failed with the reply saved on the card). Nothing else ever reads it. Kept
// whole, even past the limit: the box asks the student to trim it, so nothing
// is ever cut without their knowing.

const PASTE_KEY = (id) => `mentorable.outreachReplyPaste.${id}`;

export function readPaste(contactId) {
  const rec = readJson(PASTE_KEY(contactId));
  return rec && typeof rec.text === "string" ? rec.text : "";
}

export function keepPaste(contactId, text) {
  if (!contactId) return;
  if (!text) { dropLocal(PASTE_KEY(contactId)); return; }
  writeLocal(PASTE_KEY(contactId), JSON.stringify({ text: String(text) }));
}

export function dropPaste(contactId) {
  if (contactId) dropLocal(PASTE_KEY(contactId));
}

// ─── An owed message's words, kept until they reach the task ─────────────────

const TASK_KEY = (id) => `mentorable.outreachTask.${id}`;

/** What was typed on a task and not saved yet, when it is newer than the
 *  task (typed on the draft that is still there). */
export function readTaskDraft(task) {
  const rec = readJson(TASK_KEY(task.id));
  if (!rec || typeof rec.body !== "string" || typeof rec.subject !== "string") return null;
  if (task.status !== "open" || task.sent_at || rec.base !== (task.updated_at || "")) { dropLocal(TASK_KEY(task.id)); return null; }
  if (rec.body === task.body && rec.subject === task.subject) { dropLocal(TASK_KEY(task.id)); return null; }
  return rec;
}

export function keepTaskDraft(task, { subject, body }) {
  writeLocal(TASK_KEY(task.id), JSON.stringify({ subject, body, base: task.updated_at || "" }));
}

export function dropTaskDraft(id) {
  if (id) dropLocal(TASK_KEY(id));
}

// ─── What was unusual, in plain words ────────────────────────────────────────
// Each says what was in the reply, why that is unusual from a professional
// writing to a student, and nothing about what the student should feel. The
// choice is theirs; the panel says what a normal next step looks like.

export const FLAG_WORDS = {
  secrecy: "They asked to keep this between the two of you. Work with a professor or a lab is normally out in the open, so a request to keep it quiet is unusual.",
  private_channel: "They asked to move to texting, a phone number or a private app. Professionals usually keep things on school or work email, so that's unusual.",
  money: "Money or a gift came up. Someone you're asking for advice or a spot shouldn't ask you for money, or offer you gifts, so that's unusual.",
  ride: "They offered a ride or to pick you up. Getting yourself there is the normal way, so that's unusual.",
  alone: "They suggested meeting alone, or somewhere off campus or at night. A normal first meeting is a video call, or their office, lab or another public place on campus.",
  personal_info: "They asked for personal details, like your home address, an ID or photos. Nobody needs those to talk with you about their work, so that's unusual.",
};
const MODEL_ONLY = "Something in this reply reads as unusual for a professional writing to a student.";
// A reply Beaker's read never came back for: nothing checked it, so nothing
// is said to be unusual about it (the backend's UNREAD_SAID).
const UNREAD_SAID = "Beaker could not read this reply closely, so it could not check it for anything unusual. Read it yourself before you answer.";

export const NORMAL_STEP = "A normal next step is an email back, then a video call or a meeting in their office, lab or another public place on campus.";
export const AHEAD_NOTE = "If you go ahead, Beaker's draft stays on email, suggests a video call or a public place, and won't agree to the unusual part. You can still change anything before it goes.";
export const AHEAD_NOTE_UNREAD = "If you go ahead, Beaker's draft stays on email and suggests a video call or a public place. You can still change anything before it goes.";

/** The sentences to show for an unusual reply: what the server said when it
 *  said it (`said`, from flags_said), else this file's words for each flag,
 *  else the one line for a flag only the model's read raised. A reply Beaker
 *  could not read (`reply.unread`) only ever gets the not-checked line. */
export function flagSentences(reply, said = []) {
  if (reply?.unread) return [UNREAD_SAID];
  const fromServer = (Array.isArray(said) && said.length ? said : reply?.flags_said || [])
    .filter((x) => typeof x === "string" && x.trim());
  if (fromServer.length) return fromServer;
  const own = (reply?.red_flags || []).map((k) => FLAG_WORDS[k]).filter(Boolean);
  return own.length ? own : [MODEL_ONLY];
}

/** A few words for each kind of unusual thing: the note's title, above its
 *  sentence. What was asked, never a verdict on the person. */
export const FLAG_TITLES = {
  secrecy: "Keeping it secret",
  private_channel: "Moving off email",
  money: "Money or a gift",
  ride: "A ride",
  alone: "Meeting alone, or late",
  personal_info: "Personal details",
};

/** The notes on an unusual reply, one per flag kind in RED_FLAG_KINDS order:
 *  [{ kind, title, sentence }]. The sentence is the server's (flags_said, one
 *  per flag in that same order) when it gave one for each, else this file's.
 *  A flag only the model raised, and a reply Beaker could not read, give one
 *  note with no kind and no title. */
export function flagNotes(reply, said = []) {
  const lines = flagSentences(reply, said);
  const flags = Array.isArray(reply?.red_flags) ? reply.red_flags : [];
  const kinds = reply?.unread ? [] : RED_FLAG_KINDS.filter((k) => flags.includes(k));
  if (!kinds.length) return lines.map((sentence) => ({ kind: null, title: "", sentence }));
  const paired = lines.length === kinds.length;
  return kinds.map((kind, i) => ({ kind, title: FLAG_TITLES[kind], sentence: paired ? lines[i] : FLAG_WORDS[kind] }));
}

/** The note's heading, by how many unusual things it lists. */
export function flagHeading(count) {
  if (count <= 1) return "One thing in this reply is unusual";
  return count === 2 ? "Two things in this reply are unusual" : "A few things in this reply are unusual";
}

// ─── The kinds that need something from the student before Beaker drafts ────

export const NEEDS_TIMES = new Set(["yes_call", "yes_visit"]);
/** Kinds where Beaker makes a task but writes nothing (no draft is spent). */
export const NO_DRAFT = new Set(["out_of_office"]);

/** The Draft button's words for a kind. */
export function draftLabel(kind) {
  if (kind === "out_of_office") return "Add a reminder";
  if (kind === "no_room") return "Draft a thank-you";
  if (kind === "referral") return "Draft both emails";
  return "Draft your reply";
}

// ─── An owed message's checks before Send ────────────────────────────────────

const ATTACH_WORDS = /\b(attach(ed|ing|ment)?|enclosed|my (cv|resume|résumé) is below)\b/i;

/** A heads-up (not a stop) when the words and the attachment disagree:
 *  the email says something is attached and nothing is, or the reverse. */
export function attachMismatch(body, attach) {
  const says = ATTACH_WORDS.test(String(body || ""));
  if (says && attach === "none") return "Your email says something is attached, but nothing is. Pick what to attach, or change the words.";
  return "";
}

/** "1.2 MB", "340 KB". */
export function fileSize(bytes) {
  const n = Number(bytes) || 0;
  return n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

/** A mailto: link with a CC line, for an owed message sent from the
 *  student's own mail app. */
export function mailtoWithCc({ to = "", cc = "", subject = "", body = "" }) {
  const addr = (v) => encodeURIComponent(String(v || "").trim()).replace(/%40/gi, "@");
  const query = [];
  if (cc) query.push(`cc=${addr(cc)}`);
  if (subject) query.push(`subject=${encodeURIComponent(subject)}`);
  if (body) query.push(`body=${encodeURIComponent(String(body).replace(/\r?\n/g, "\r\n"))}`);
  return `mailto:${to ? addr(to) : ""}${query.length ? `?${query.join("&")}` : ""}`;
}
