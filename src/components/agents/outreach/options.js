// The static choices a student makes before Beaker drafts, as the page shows
// them. The keys, labels, hints and example openings mirror the backend's
// langgraph-service/app/nodes/agents/outreach/voices.py: change one, change
// the other. The backend also holds each option's prompt guidance, which the
// page never needs.

export const PURPOSES = [
  { key: "research", label: "Research opportunity",
    hint: "How a high school student could start learning their research, or who handles that." },
  { key: "informational", label: "Informational chat",
    hint: "A short conversation about their path and their field." },
  { key: "internship", label: "Internship or job",
    hint: "Whether their organization has anything open to high school students." },
  { key: "mentorship", label: "Mentorship or advice",
    hint: "One piece of advice on what to learn or read next." },
];

/** What a whole batch asks for (voices.ASKS). Each one is written with the
 *  purpose beside it. `asking`: the ask in a line about the emails. */
export const ASKS = [
  { key: "call", label: "A 15-minute call", hint: "Ask about their work and how they got there.",
    asking: "Asking for a 15-minute call", purpose: "informational" },
  { key: "shadow", label: "Shadow for a day", hint: "See what the job is like in person.",
    asking: "Asking to shadow for a day", purpose: "internship" },
  { key: "research", label: "Join research", hint: "Help or learn in a lab or on a project.",
    asking: "Asking to join research", purpose: "research" },
];

export const purposeOf = (ask) => ASKS.find((a) => a.key === ask)?.purpose || null;
/** The ask a purpose belongs to, or null. A mentorship note asks for a call. */
export const askOf = (purpose) => (purpose === "mentorship" ? "call" : ASKS.find((a) => a.purpose === purpose)?.key || null);

export const AGE_BANDS = [
  { key: "under_16", label: "Under 16" },
  { key: "16_17", label: "16 or 17" },
  { key: "18_plus", label: "18 or older" },
];

/** The age range a grade points to, the same guess the backend makes, or null
 *  when there is no grade to go by (the student then picks). */
export function ageBandOf(grade) {
  const g = parseInt(grade, 10);
  if (g === 9 || g === 10) return "under_16";
  return g === 11 || g === 12 ? "16_17" : null;
}

export const VOICES = [
  { key: "formal", label: "Formal and polished",
    hint: "Full sentences and titles, no contractions. Good for senior professors and program offices.",
    example: "Dear Professor Alvarez: I am a junior at a public high school in Tucson, and I read your lab's page on desert soil microbes with real interest. Might I ask whether you would be open to a fifteen-minute conversation about how a high school student could learn more about this work?" },
  { key: "warm", label: "Warm and curious",
    hint: "Friendly and natural, with one personal beat. The best place to start.",
    example: "Dear Dr. Alvarez, I'm a high school junior in Tucson, and your lab's page on how soil microbes survive dry spells sent me down a few afternoons of reading. Would you be up for a short chat about how someone my age could start learning this properly?" },
  { key: "direct", label: "Short and direct",
    hint: "Fewest words and one clear question. For very busy people and professionals.",
    example: "Dear Dr. Alvarez, I'm a junior at a public high school in Tucson. I read your lab's page on desert soil microbes and have one question: where would you suggest a high school student start?" },
  { key: "humble", label: "Eager but humble",
    hint: "Names what they are still learning, honestly, without over-apologizing.",
    example: "Dear Dr. Alvarez, I'm a high school junior in Tucson and I know I'm still learning the basics. Your lab's soil microbe page is the first thing that made me keep reading past the abstract, and I'd be grateful for even a one-line pointer on where to start." },
];

export const LENGTHS = [
  { key: "brief", label: "Brief", hint: "About 80 to 110 words" },
  { key: "fuller", label: "Fuller", hint: "About 120 to 160 words" },
];

/** The rewrite chips on the review screen. */
export const TWEAKS = [
  { key: "shorter", label: "Shorter" },
  { key: "warmer", label: "Warmer" },
  { key: "formal", label: "More formal" },
  { key: "smaller_ask", label: "Smaller ask" },
];

export const DEFAULT_VOICE = "warm";
export const DEFAULT_LENGTH = "brief";

// The request limits the backend enforces (service.py), checked here first so
// the student hears about them before anything is spent.
export const GOAL_MIN = 8;
export const GOAL_MAX = 300;
export const NOTE_MAX = 300;
export const ANSWER_MAX = 600;
export const NAME_MAX = 120;
export const ORG_MAX = 160;
export const URL_MAX = 2000;
export const SUBJECT_MAX = 200;
export const BODY_MAX = 4000;
export const FOLLOWUP_MAX = 1500;

/** Word caps: a first email and a follow-up (voices.MAX_WORDS, FOLLOWUP_MAX_WORDS). */
export const MAX_WORDS = 175;
export const FOLLOWUP_MAX_WORDS = 70;

export const labelOf = (list, key) => list.find((o) => o.key === key)?.label || "";

// ── What is left to spend (GET /agents/outreach/status) ──────────────────────
// A find is one search for a goal: it shows up to 60 real people, and costs
// nothing more however many of them the student picks. A draft is one email
// Beaker researches and writes, from a pick or for a named person. A find
// that turns up too few people, and a draft that fails, are given back.

/** A { used, limit, left } count from status, or null when missing or malformed. */
export function budgetOf(b) {
  return b && Number.isFinite(b.left) && Number.isFinite(b.limit) ? b : null;
}

/** The most picks one batch drafts (service.PICK_MAX). */
export const PICK_MAX = 50;

/** The most people one find writes to in one department (match.PER_DEPARTMENT). */
export const PER_DEPARTMENT = 2;

/** What is left of a unit ("finds" or "drafts") as { left, limit }, from
 *  status's `<unit>_left` (a number, or a { used, limit, left } count) or its
 *  older `<unit>` count. `limit` is null when status only gave a number; the
 *  whole thing is null when status said nothing readable. */
export function unitsOf(status, unit) {
  const raw = status?.[`${unit}_left`] ?? status?.[unit];
  if (Number.isFinite(raw)) return { left: Math.max(0, raw), limit: null };
  const b = budgetOf(raw);
  return b ? { left: Math.max(0, b.left), limit: b.limit } : null;
}

/**
 * Why Beaker cannot start: "drafts", "finds" or null, from the counts
 * unitsOf gives. `goal`: a search is about to run, so a find is needed too.
 * `need`: how many drafts the step spends (a batch spends one per pick).
 */
export function blockFor({ finds, drafts }, { goal = false, need = 1 } = {}) {
  if (drafts && drafts.left < Math.max(1, need)) return "drafts";
  if (goal && finds && finds.left <= 0) return "finds";
  return null;
}

/** blockFor, read straight from status. With no options it says whether
 *  anything can be started at all (a named person needs only a draft). */
export function researchBlock(status, opts) {
  return blockFor({ finds: unitsOf(status, "finds"), drafts: unitsOf(status, "drafts") }, opts);
}

/** The stop, in words, for each reason blockFor gives: a heading, what
 *  Beaker says, and a short note for beside a disabled button. */
export const BLOCK_COPY = {
  finds: {
    title: "No searches left",
    line: "You've used all of your searches, so I can't look for new people. You can still write to someone you have in mind, add people to your board by hand, and send what's ready.",
    short: "No searches left. You can still write to someone you have in mind.",
  },
  drafts: {
    title: "No drafts left",
    line: "You've used all the drafts this demo allows, so I can't write a new email. Everything here still works: edit your drafts, add people by hand and send what's ready.",
    short: "No drafts left. Everything else here still works.",
  },
};

/** Words as the backend counts them: whitespace-separated tokens with at
 *  least one letter or digit (draft.word_count). */
export function wordCount(text) {
  if (typeof text !== "string") return 0;
  return text.split(/\s+/).filter((t) => /[A-Za-z0-9]/.test(t)).length;
}
