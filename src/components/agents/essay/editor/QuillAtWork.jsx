import AtWork, { SceneBand } from "../../screen/AtWork.jsx";
import { NIGHT_SCENE } from "../home/NightScene.jsx";
import { QUILL_LINES } from "../../../../lib/agents/registry.js";
import { QUILL, plural } from "./editorUi.js";

// While Quill reads a draft: the night desk. The layout (the Now strip,
// Quill's screen, the stamps, what is announced) is the shared AtWork
// (screen/AtWork.jsx), the same as Talon's and Poise's; this file is the desk
// and Quill's words.
//
// Nothing here changes the essay: the screen shows the snapshot Quill was
// asked to read, read-only, and the textarea below stays the student's.
//
// Finished (running false): shown only when the review landed while the
// student was busy elsewhere on the page (writing on, in a field), so the
// page did not open the review over their words. Quill says it is done, the
// steps fold away, and "Open the notes beside my draft" opens the review, the
// draft with each note pinned to its passage (the page moves focus to it);
// "Back to writing" puts the panel away. The Notes tab on the screen already lists the
// notes; the action is for reading them in place.

const READING = "idle";   // the sprite has no reading pose; "thinking" carries a "?"
const STARTED = "Quill is reading your draft. This can take a minute or so.";

/** The essay home's night desk, smaller: the lamp, the books and the pen
 *  sit at the left, and Quill perches to their right, further along the
 *  desk as the band widens (never over the pen, which ends at 264px).
 *  Reading (its calm idle: a blink, a glance; no "?", which could read as
 *  Quill puzzled by the essay); holding up its page once done. On a phone,
 *  and at every width once done, a short band: the lamp and the books (the
 *  pen is left out), Quill past them. */
function Desk({ running, compact }) {
  return compact ? (
    <SceneBand scene={NIGHT_SCENE} agent={QUILL} running={running} state={READING} doneState="delivering"
      compact size={64} height={88} left="clamp(150px, 52%, 260px)" />
  ) : (
    <SceneBand scene={NIGHT_SCENE} agent={QUILL} running={running} state={READING} doneState="delivering"
      size={96} height={150} left="clamp(280px, 46%, 520px)" />
  );
}

/** lines: the merged progress lines. shots: Quill's screen (mergeScreen).
 *  isMobile: the short desk band on a phone (it is short at every width once done).
 *  running: false once the review has landed. notes: how many it left, for
 *  the finished line. onSeeNotes(): open the review. onClose(): put this away. */
export default function QuillAtWork({ lines, shots, isMobile = false, running = true, notes = null, onSeeNotes,
  onClose }) {
  const done = typeof notes === "number"
    ? (notes ? `Quill finished reading and kept ${plural(notes, "note")} on your draft to think about as you revise.`
      : "Quill finished reading and left no notes this time.")
    : "Quill finished reading. Its notes are on your draft to think about as you revise.";
  return (
    <AtWork agent="quill" name="Quill" lines={lines} shots={shots} running={running} isMobile={isMobile}
      scene={(on, compact) => <Desk running={on} compact={compact} />} sayings={QUILL_LINES.reviewing}
      idle="Your draft opens here as Quill reads it, then Quill's notes, each pinned to your words."
      doneText={done} headingLevel={3} lookBack="Look back at what Quill read"
      startSaid={STARTED} endOn="review"
      footer="This can take a minute or so. You can keep writing: Quill reads the words you had when you asked."
      primary={onSeeNotes ? { label: "Open the notes beside my draft", onClick: onSeeNotes } : null}
      secondary={!running && onClose ? { label: "Back to writing", onClick: onClose } : null} />
  );
}
