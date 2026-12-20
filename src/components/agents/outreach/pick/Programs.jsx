import { memo, useState } from "react";
import { BORDER, FOCUS_CLASS, RADIUS, SANS, TEXT_MUTED, WHITE } from "../../agentUi.js";
import { Button, Heading, SourceLink } from "../flowUi.jsx";
import Fold from "./Fold.jsx";

// Formal programs the same searches found: a strip above the places, or one
// folded line where there is a single column.

const str = (v) => (typeof v === "string" ? v.trim() : "");
const ACROSS = 3;

/** The page's own words, with a label only when they don't say what they are
 *  ("Ages 16 to 18" and "Grades 10 to 12" do, "16 to 18" doesn't). */
const labelled = (label, words, says) => (!words || says.test(words) ? words : `${label}: ${words}`);

/** Organization, ages and deadline as short sentences. */
function factsOf(g) {
  return [
    str(g.organization),
    labelled("Ages", str(g.ages), /\b(?:age[sd]?|grades?|years?|older|freshm[ae]n|sophomores?|juniors?|seniors?)\b/i),
    labelled("Deadline", str(g.deadline), /\b(?:deadlines?|apply|applications?|due|closes?|by)\b/i),
  ].filter(Boolean).map((f) => (/[.!?]$/.test(f) ? f : `${f}.`)).join(" ");
}

function Program({ g, style }) {
  const facts = factsOf(g);
  return (
    <li style={{ listStyle: "none", minWidth: 0, boxSizing: "border-box", fontFamily: SANS, ...style }}>
      {/* The padding makes a 44px target without a taller line. */}
      <SourceLink url={g.url} inline style={{ fontSize: "0.97rem", lineHeight: 1.35, padding: "13px 0" }}>{str(g.name)}</SourceLink>
      {facts && (
        <p style={{ margin: "2px 0 0", fontSize: "0.93rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.4,
          overflowWrap: "anywhere" }}>{facts}</p>
      )}
    </li>
  );
}

const Programs = memo(function Programs({ programs, folded }) {
  const [open, setOpen] = useState(false);
  if (!programs.length) return null;
  const n = programs.length;
  const card = { background: WHITE, border: `1px solid ${BORDER}`, borderRadius: RADIUS.card, minWidth: 0, boxSizing: "border-box" };

  if (folded) {
    return (
      <section aria-labelledby="oa-programs" style={card}>
        <Heading level={3} id="oa-programs" style={{ fontSize: "1rem" }}>
          <button type="button" className={FOCUS_CLASS} aria-expanded={open} aria-controls={open ? "oa-programs-list" : undefined}
            onClick={() => setOpen((v) => !v)}
            style={{ width: "100%", minHeight: 48, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12,
              padding: "8px 14px", boxSizing: "border-box", border: "none", background: "none", cursor: "pointer", color: "inherit",
              font: "inherit", textAlign: "left", borderRadius: RADIUS.card }}>
            {n === 1 ? "1 program to apply to" : `${n} programs to apply to`}
            <Fold open={open} />
          </button>
        </Heading>
        {open && (
          <ul id="oa-programs-list" style={{ margin: 0, padding: "0 14px 4px" }}>
            {programs.map((g) => <Program key={g.url} g={g} style={{ padding: "11px 0", borderTop: `1px solid ${BORDER}` }} />)}
          </ul>
        )}
      </section>
    );
  }

  const shown = open ? programs : programs.slice(0, ACROSS);
  return (
    <section aria-labelledby="oa-programs" style={{ ...card, display: "flex", alignItems: "stretch", overflow: "hidden" }}>
      <div style={{ flex: "0 0 auto", width: 132, boxSizing: "border-box", padding: "9px 8px 9px 16px", display: "flex",
        flexDirection: "column", justifyContent: "center", alignItems: "flex-start" }}>
        <Heading level={3} id="oa-programs" style={{ fontSize: "1rem" }}>Programs to apply to</Heading>
        {n > ACROSS && (
          <Button kind="quiet" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="oa-programs-list"
            style={{ padding: "4px 8px", marginLeft: -9, fontSize: "0.95rem" }}>
            {open ? "Show fewer" : `Show all ${n}`}
          </Button>
        )}
      </div>
      <ul id="oa-programs-list" style={{ flex: 1, minWidth: 0, margin: 0, padding: 0, display: "grid",
        gridTemplateColumns: `repeat(${Math.min(ACROSS, n)}, minmax(0, 1fr))` }}>
        {shown.map((g, i) => (
          <Program key={g.url} g={g} style={{ padding: "10px 16px", borderLeft: `1px solid ${BORDER}`,
            borderTop: i >= ACROSS ? `1px solid ${BORDER}` : "none" }} />
        ))}
      </ul>
    </section>
  );
});

export default Programs;
