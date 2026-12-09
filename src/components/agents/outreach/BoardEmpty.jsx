import { Glyph } from "../Icons.jsx";
import { BORDER, FOCUS_CLASS, PRESS_CLASS, RADIUS, SANS, TEXT, TEXT_MUTED, WHITE, useAgentInk } from "../agentUi.js";

// The board before its first card: one short line on what Beaker does and
// the New outreach button (Beaker's invitation is said from its desk). When
// nothing new can start (no drafts left) the button would lead nowhere, so
// it is left out and Beaker says why from the desk. Pass 2 replaces this
// screen.

/** `stopped`: nothing new can start. `canFind`: a search is still left (with
 *  none, Beaker can still write to someone the student names). */
export default function BoardEmpty({ stopped = false, canFind = true, onNew }) {
  const ink = useAgentInk();
  return (
    <section aria-labelledby="ob-empty-title" style={{ background: WHITE, border: `1px dashed ${BORDER}`,
      borderRadius: RADIUS.card, padding: "1.4rem 1.3rem 1.5rem", maxWidth: 760, margin: "0 auto",
      textAlign: "center" }}>
      <h2 id="ob-empty-title" style={{ margin: "0 0 8px", fontFamily: SANS, fontSize: "1.2rem", fontWeight: 800, color: TEXT }}>
        Your board is empty
      </h2>
      <p style={{ margin: "0 auto", maxWidth: 560, fontFamily: SANS, fontSize: "1rem", fontWeight: 600, color: TEXT_MUTED,
        lineHeight: 1.55 }}>
        {stopped
          ? "You can still add people by hand with Add a contact, and keep track of who you write to here."
          : canFind
            ? "Give Beaker a goal and it finds real people to write to, or name someone you have in mind."
            : "Name someone you have in mind, and Beaker will read up on them and help you write to them."}
      </p>
      {!stopped && (
        <button type="button" className={`${FOCUS_CLASS} ${PRESS_CLASS}`} onClick={onNew}
          style={{ marginTop: 16, minHeight: 48, padding: "0 22px", display: "inline-flex", alignItems: "center", gap: 9,
            borderRadius: RADIUS.control, border: "none", background: ink.button.bg, color: ink.button.fg,
            fontFamily: SANS, fontSize: "1.05rem", fontWeight: 800, cursor: "pointer" }}>
          <Glyph kind="letter" size={16} />
          New outreach
        </button>
      )}
    </section>
  );
}
