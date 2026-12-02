import AtWork, { SceneBand } from "../screen/AtWork.jsx";
import { POISE_LINES } from "../../../lib/agents/registry.js";
import { MARSH_SCENE } from "./MarshScene.jsx";
import { POISE } from "./interviewUi.js";

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// After a mock (and on a feedback retry): Poise reading the call. Poise
// stands in the same marsh as the call, swaying gently, and its screen shows
// what it really read: the transcript as stored, the notes that passed the
// check against the student's words, the scores. Once done it lands on the notes. The layout (the Now strip, the
// screen, the stamps, what is announced) is the shared AtWork
// (screen/AtWork.jsx), the same as Talon's and Quill's.
//
// Leaving is fine while it reads: Poise reads on the server, and the report
// lands on Poise's home page. Once done, the strip says what the report
// holds (doneLine: the highest practice score's line and how many notes,
// never a prediction), Poise holds up its page, and "See your report" leads.
//
// A hand-off never reaches this view's content: the page replaces it with
// the hand-off panel and clears the lines and the screen.

/** The marsh of the call, as a band, with Poise facing the room: standing
 *  while it reads, holding up its page once done. A short band on a phone, and at every width once done. */
function Marsh({ running, compact }) {
  return (
    <SceneBand scene={MARSH_SCENE} agent={POISE} running={running} state="idle" doneState="delivering"
      compact={compact} size={compact ? 64 : 112} height={compact ? 96 : 168} left="50%" center flip />
  );
}

/** A rubric label as it reads mid-sentence: "Specific examples" becomes
 *  "specific examples"; an initialism ("STAR answers") is left alone. */
function midSentence(label) {
  return /^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label;
}

/** The strip once done, from what the screen really holds: the newest notes
 *  tab and the scores tab. The strongest line is the highest score (the first
 *  of a tie, in the rubric's order). A practice mark, never odds. */
export function doneLine(shots) {
  const tabs = Array.isArray(shots) ? shots : [];
  const reviews = tabs.filter((t) => t.kind === "review" && t.status !== "failed");
  const notes = reviews.length ? (reviews[reviews.length - 1].notes || []).length : 0;
  const rows = (tabs.find((t) => t.kind === "scores" && t.status !== "failed")?.rows) || [];
  const best = rows.reduce((top, r) => (!top || r.score > top.score ? r : top), null);
  const held = notes ? `your report has ${plural(notes, "note")} on your answers` : "";
  if (best) {
    return `Poise finished reading. You were strongest on ${midSentence(best.label)}`
      + (held ? `, and ${held}.` : ". Your report is ready.");
  }
  if (held) return `Poise finished reading, and ${held}.`;
  return "Poise finished reading. Your report is ready.";
}

/**
 * lines:   the merged progress lines (mergeProgress)
 * shots:   the screen's tabs (mergeScreen)
 * running: whether Poise is still reading
 * onReport: once done, the primary "See your report" (`reportLabel` overrides the words)
 * onLeave: back to Poise's home page (optional), with `leaveLabel` on the button
 *          ("Back to your interviews": the student is already on a Poise page)
 * isMobile: the short marsh band on a phone (it is short at every width once done)
 */
export default function PoiseAtWork({ lines, shots, running = true, onReport, reportLabel = "See your report", onLeave,
  leaveLabel = "Back to your interviews", isMobile = false }) {
  return (
    <AtWork agent="poise" name="Poise" lines={lines} shots={shots} running={running} isMobile={isMobile}
      scene={(on, compact) => <Marsh running={on} compact={compact} />} sayings={[POISE_LINES?.ending]}
      idle="Your interview opens here as Poise reads it, then Poise's notes and your practice scores."
      doneText={doneLine(shots)} endOn="review" lookBack="Look back at what Poise read"
      footer="This usually takes a minute or two. You can leave this page: Poise keeps reading, and your report lands on Poise's home page."
      primary={onReport ? { label: reportLabel, onClick: onReport } : null}
      secondary={onLeave ? { label: leaveLabel, onClick: onLeave } : null} />
  );
}
