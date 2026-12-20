import { readLocal, writeLocal } from "../flowUi.jsx";

// Words the student typed that have not reached their card yet, kept in this
// browser. The review page and the list page edit the same emails, so they
// share one copy per card: an edit that failed to save on one page comes back
// on the other instead of an older text going out.

const DRAFT_KEY = (id) => `mentorable.outreachDraft.${id}`;
const FOLLOW_KEY = (id) => `mentorable.outreachFollowup.${id}`;

export const sameInstant = (a, b) => !!a && !!b && Date.parse(a) === Date.parse(b);

export function dropLocal(key) {
  try { localStorage.removeItem(key); } catch { /* storage blocked: nothing was kept */ }
}

export function readJson(key) {
  try { return JSON.parse(readLocal(key) || "null"); } catch { return null; }
}

/** Keep what is typed on a card. `base`: the card's updated_at it was typed on. */
export function keepDraft(id, { to, subject, body, at = new Date().toISOString(), base = null }) {
  if (id) writeLocal(DRAFT_KEY(id), JSON.stringify({ to, subject, body, at, base }));
}

export function dropDraft(id) {
  if (id) dropLocal(DRAFT_KEY(id));
}

/**
 * Edits typed on this card that never reached it (the tab closed or reloaded
 * inside the save delay, or the save failed). Kept on every keystroke, and
 * brought back on load when newer than the card: the card hasn't changed
 * since they were typed, or they were typed after its last change.
 */
export function readDraft(c) {
  const rec = readJson(DRAFT_KEY(c.id));
  if (!rec || typeof rec.subject !== "string" || typeof rec.body !== "string" || typeof rec.to !== "string") return null;
  const newer = sameInstant(rec.base, c.updated_at) || Date.parse(rec.at) > Date.parse(c.updated_at || "");
  const same = rec.subject === (c.subject || "") && rec.body === (c.body || "") && rec.to === (c.email || "");
  if (c.sent_at || c.manual_sent_at || !newer || same) { dropDraft(c.id); return null; }
  return rec;
}

/** The follow-up as it stands in the review page's editor: the student's own
 *  edits, if they were made to the draft that is still on the card, else the
 *  card's. Only the backend can write a card's follow-up, so these edits live
 *  in this browser and go out from the review page. */
export function followText(c) {
  const kept = readJson(FOLLOW_KEY(c.id));
  return kept && kept.base === (c.followup_body || "") && typeof kept.text === "string" ? kept.text : c.followup_body || "";
}

export function keepFollow(c, text) {
  writeLocal(FOLLOW_KEY(c.id), JSON.stringify({ base: c.followup_body || "", text }));
}

export function dropFollow(id) {
  dropLocal(FOLLOW_KEY(id));
}

/** True when the student changed this follow-up on its own page and has not
 *  sent it: the list would send Beaker's words, not theirs. */
export function followEdited(c) {
  const text = followText(c).trim();
  return !!text && text !== (c.followup_body || "").trim();
}
