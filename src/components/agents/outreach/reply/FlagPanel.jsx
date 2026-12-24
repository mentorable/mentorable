import { useId } from "react";
import { Glyph } from "../../Icons.jsx";
import {
  AMBER_BG, AMBER_LINE, AMBER_TEXT, BORDER, RADIUS, SANS, SURFACE, TEXT, TEXT_MID, TEXT_MUTED, WHITE,
} from "../../agentUi.js";
import { Button, SR_ONLY } from "../flowUi.jsx";
import MarkedWords from "./MarkedWords.jsx";
import { AHEAD_NOTE, AHEAD_NOTE_UNREAD, NORMAL_STEP, flagHeading, flagNotes } from "./replyRules.js";

// The note on a reply with something unusual in it, before anything is
// drafted ("Marked in their own words", owner's pick 2026-12-24): a white card
// with an amber heading; their reply with each phrase the screen found marked
// and numbered where it stands (1, 2, 3 in reading order); one note per kind
// of thing, in that order (a short title, then why it is unusual from a
// professional); what a normal next step looks like and what Beaker's draft
// does; then "Draft anyway" and "Not now".
// The choice is the student's. Amber, never red, never a lecture, no mascot.
//
// `said`: the server's sentences when it gave them (flags_said). `ahead`: the
// student already chose to go ahead, so only a one-line reminder is left. A
// flag only the model raised has nothing to mark: the reply is shown plain
// with the one general sentence. A reply Beaker could not read
// (`reply.unread`) was never checked, so the note says that, marks nothing and
// never calls anything in it unusual. A kind with no mark in the text (its
// phrase was past what the screen reads, or overlapped another) still gets its
// note, with a dot where the number would be, after the numbered ones.

const term = { margin: 0, fontFamily: SANS, fontSize: "0.9rem", fontWeight: 800, color: TEXT_MUTED };
const numberDot = {
  flex: "none", display: "inline-flex", alignItems: "center", justifyContent: "center", width: 24, height: 24,
  borderRadius: "50%", background: AMBER_TEXT, color: WHITE, fontFamily: SANS, fontSize: "0.9rem", fontWeight: 800,
  lineHeight: 1, marginTop: 1,
};
const plainDot = { flex: "none", width: 10, height: 10, borderRadius: "50%", background: AMBER_TEXT, margin: "8px 7px 0" };

export default function FlagPanel({ reply, said, ahead = false, busy = false, onAhead, onNotNow, headingId }) {
  const wordsId = useId();
  const notes = flagNotes(reply, said);
  const unread = reply?.unread === true;
  const body = typeof reply?.body === "string" ? reply.body : "";
  const kinds = new Set(notes.map((n) => n.kind).filter(Boolean));
  const marks = unread ? [] : (Array.isArray(reply?.flag_marks) ? reply.flag_marks : []).filter((m) => kinds.has(m.kind));

  if (ahead) {
    return (
      <p style={{ margin: 0, padding: "10px 14px", background: AMBER_BG, border: `1px solid ${AMBER_LINE}`,
        borderRadius: RADIUS.control, fontFamily: SANS, color: AMBER_TEXT, fontSize: "0.96rem", fontWeight: 600,
        lineHeight: 1.5 }}>
        {unread
          ? "You chose to go ahead. Beaker's draft stays on email and suggests a video call or a public place."
          : "You chose to go ahead. Beaker's draft won't agree to the unusual part."}
      </p>
    );
  }

  // Numbers go in reading order, only to a kind marked in the text, so they
  // run 1, 2, 3 down the reply and every number on screen has its pair. The
  // notes follow them; a kind with no mark comes after, in RED_FLAG_KINDS order.
  const numberOf = {};
  [...marks].sort((a, b) => a.start - b.start).forEach((m) => {
    if (!numberOf[m.kind]) numberOf[m.kind] = Object.keys(numberOf).length + 1;
  });
  const listed = notes
    .map((n, i) => ({ ...n, num: (n.kind && numberOf[n.kind]) || 0, at: i }))
    .sort((a, b) => (a.num || 99) - (b.num || 99) || a.at - b.at);
  const heading = unread ? "Beaker couldn't check this one"
    : kinds.size ? flagHeading(kinds.size) : "Something in this reply is unusual";

  return (
    <section aria-labelledby={headingId}
      style={{ background: WHITE, border: `1px solid ${BORDER}`, borderRadius: RADIUS.card, padding: "20px clamp(14px, 4vw, 22px)",
        fontFamily: SANS, minWidth: 0, boxSizing: "border-box" }}>
      <h2 id={headingId} style={{ margin: 0, display: "flex", alignItems: "flex-start", gap: 10, fontSize: "1.15rem",
        fontWeight: 800, lineHeight: 1.35, color: AMBER_TEXT }}>
        <span aria-hidden="true" style={{ display: "flex", flex: "none", marginTop: 2 }}><Glyph kind="info" size={20} /></span>
        {heading}
      </h2>

      {body && (
        <div style={{ marginTop: 14 }}>
          <p id={wordsId} style={term}>{marks.length ? "Their words, with what stood out marked" : "Their words"}</p>
          <MarkedWords body={body} marks={marks} numberOf={numberOf} labelId={wordsId} />
        </div>
      )}

      <ol style={{ listStyle: "none", margin: "16px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 14 }}>
        {listed.map((n) => {
          const { num } = n;
          return (
            <li key={n.kind || n.sentence} style={{ display: "flex", gap: 12, alignItems: "flex-start", minWidth: 0 }}>
              {num ? <span aria-hidden="true" style={numberDot}>{num}</span>
                : n.kind ? <span aria-hidden="true" style={plainDot} /> : null}
              <div style={{ minWidth: 0 }}>
                {n.title && (
                  <p style={{ margin: 0, fontSize: "1.02rem", fontWeight: 800, lineHeight: 1.4, color: TEXT }}>
                    {num ? <span style={SR_ONLY}>{`Note ${num}: `}</span> : null}
                    {n.title}
                  </p>
                )}
                <p style={{ margin: n.title ? "2px 0 0" : 0, fontSize: "0.97rem", fontWeight: 500, lineHeight: 1.55,
                  color: n.title ? TEXT_MID : TEXT, overflowWrap: "anywhere" }}>
                  {n.sentence}
                </p>
              </div>
            </li>
          );
        })}
      </ol>

      <div style={{ marginTop: 16, padding: "12px 14px", background: SURFACE, border: `1px solid ${BORDER}`,
        borderRadius: RADIUS.control }}>
        <p style={{ margin: 0, fontSize: "0.97rem", fontWeight: 500, lineHeight: 1.55, color: TEXT_MID }}>
          {NORMAL_STEP} {unread ? AHEAD_NOTE_UNREAD : AHEAD_NOTE}
        </p>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 16 }}>
        <Button kind="warn" busy={busy} onClick={onAhead}>Draft anyway</Button>
        <Button kind="secondary" disabled={busy} onClick={onNotNow}>Not now</Button>
      </div>
    </section>
  );
}
