import { useCurrentFrame } from "remotion";
import { BEAKER_LINES, lighten, readableOn, useInk } from "../../../brand/brand.js";
import { BEAKER } from "../../../brand/sprites.js";
import { PhoneFrame } from "../../../kit/PhoneFrame.jsx";
// The rewrite chips and the word count are the app's own (options.js imports
// only the agents registry).
import { TWEAKS, wordCount } from "../../../../../src/components/agents/outreach/options.js";
import { CONTACT, DRAFT } from "../demoData.js";
import {
  BAND, BORDER, BackLink, Button, Card, FieldLabel, Glyph, Insert, MascotSays, Page, RADIUS, SANS, SourceLink, TEXT,
  TEXT_MUTED, WHITE, domainOf, inputStyle, placeAt,
} from "./appKit.jsx";
import { Thumb } from "./Thumb.jsx";
import { glide } from "./motion.js";

// 3.6 s, under "read up on our district's facilities director and helped me
// email her." Beaker's review screen (src/pages/OutreachReviewPage.jsx) for
// Dana Reyes, as a phone shows it:
//   0    who it's to (her name, Drafted, her role) and Beaker's line, held 1.1 s
//   34   a slow drag down, past the To line (verified, and the district page
//        it was found on) and the subject
//   60   the email itself under the editor's hint ("Highlighted words are
//        facts about Dana Reyes"), its one fact about her marked the way the
//        editor marks a fact tied to a source; held to the end (1.6 s)
// Tapping the fact would show its source under the editor, but on a phone
// that line falls under the keyboard, so the shot holds on the marked draft.

const AT = { drag: 34, dragEnd: 60 };
const MAX_WORDS = 175;

const RUNS = (() => {
  const runs = [];
  let claim = 0;
  DRAFT.forEach((para, p) => {
    if (p > 0) runs.push({ t: "\n\n" });
    para.forEach((r) => runs.push(r.source ? { t: r.t, claim: claim++ } : { t: r.t }));
  });
  return runs;
})();
const BODY = DRAFT.map((para) => para.map((r) => r.t).join("")).join("\n\n");

/** RecipientField with the address Beaker verified. */
function RecipientField() {
  const ink = useInk();
  return (
    <div>
      <FieldLabel>To</FieldLabel>
      <div style={{ ...inputStyle, whiteSpace: "nowrap", overflow: "hidden" }}>{CONTACT.email}</div>
      <p style={{ margin: "6px 0 0", fontFamily: SANS, fontSize: "0.95rem", lineHeight: 1.55 }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap", color: TEXT_MUTED, fontWeight: 600 }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, background: ink.soft, color: ink.onSoft,
            borderRadius: RADIUS.pill, padding: "3px 10px", fontWeight: 800 }}>
            <Glyph kind="check" size={16} />
            Verified
          </span>
          <span>Found on <SourceLink>{domainOf(CONTACT.emailSourceUrl)}</SourceLink></span>
        </span>
      </p>
    </div>
  );
}

/** ClaimEditor: the body, each fact about her tinted with an underline (the
 *  linked one, after a tap, goes deeper with a thicker line). */
function ClaimBody({ active = null }) {
  const ink = useInk();
  const rest = lighten(ink.accent, 0.72);
  const on = lighten(ink.accent, 0.6);
  return (
    <div data-mark="editor" style={{ position: "relative", background: WHITE, border: `1.5px solid ${BORDER}`,
      borderRadius: RADIUS.control }}>
      <div style={{ fontFamily: SANS, fontSize: "16px", fontWeight: 500, lineHeight: 1.65, whiteSpace: "pre-wrap",
        overflowWrap: "break-word", padding: "14px 16px", boxSizing: "border-box", minHeight: 260, color: TEXT }}>
        {RUNS.map((r, i) => {
          if (r.claim == null) return <span key={i}>{r.t}</span>;
          const lit = r.claim === active;
          const line = readableOn(ink.accent, lit ? on : rest, 3);
          return (
            <mark key={i} data-mark={`claim${r.claim}`} style={{ color: TEXT, background: lit ? on : rest, borderRadius: 3,
              boxShadow: `inset 0 ${lit ? -3 : -2}px 0 ${line}` }}>
              {r.t}
            </mark>
          );
        })}
      </div>
    </div>
  );
}

function Review() {
  const ink = useInk();
  return (
    <>
      <BackLink color={ink.text}>Your board</BackLink>
      <header style={{ margin: "6px 0 16px" }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 12px" }}>
          <h1 style={{ margin: 0, fontFamily: SANS, fontWeight: 800, fontSize: "1.8rem", color: ink.title, letterSpacing: "-0.02em",
            lineHeight: 1.15 }}>
            {CONTACT.name}
          </h1>
          <span style={{ fontFamily: SANS, fontSize: "0.9rem", fontWeight: 800, color: ink.onSoft, background: ink.soft,
            borderRadius: RADIUS.pill, padding: "4px 12px", whiteSpace: "nowrap" }}>
            Drafted
          </span>
        </div>
        <p style={{ margin: "4px 0 0", fontFamily: SANS, fontSize: "1.05rem", fontWeight: 600, color: TEXT_MUTED }}>
          {CONTACT.title}, {CONTACT.organization}
        </p>
      </header>
      <MascotSays sprite={BEAKER} state="delivering" size={80} style={{ marginBottom: 16 }}>{BEAKER_LINES.draftReady}</MascotSays>

      <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        <Card style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <RecipientField />
          <div>
            <FieldLabel>Subject</FieldLabel>
            <div style={{ ...inputStyle, whiteSpace: "nowrap", overflow: "hidden" }}>{CONTACT.subject}</div>
          </div>
          <div data-mark="email">
            <FieldLabel>Email</FieldLabel>
            <p style={{ margin: "-2px 0 8px", fontFamily: SANS, fontSize: "0.93rem", color: TEXT_MUTED, lineHeight: 1.5 }}>
              Highlighted words are facts about {CONTACT.name}. Click one to see its source.
            </p>
            <ClaimBody />
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginTop: 6 }}>
              <span style={{ minHeight: 24 }} />
              <span style={{ fontFamily: SANS, fontSize: "0.93rem", fontWeight: 700, color: TEXT_MUTED, fontVariantNumeric: "tabular-nums" }}>
                {wordCount(BODY)} / {MAX_WORDS} words
              </span>
            </div>
          </div>
        </Card>

        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <span style={{ fontFamily: SANS, fontSize: "0.95rem", fontWeight: 800, color: TEXT, marginRight: 2 }}>Rewrite it:</span>
          {TWEAKS.map((t) => (
            <span key={t.key} style={{ display: "inline-flex", alignItems: "center", minHeight: 44, padding: "8px 14px",
              borderRadius: RADIUS.pill, fontFamily: SANS, fontSize: "0.95rem", fontWeight: 700, background: WHITE, color: TEXT,
              border: `1.5px solid ${BORDER}`, boxSizing: "border-box" }}>
              {t.label}
            </span>
          ))}
          <span style={{ fontFamily: SANS, fontSize: "0.93rem", fontWeight: 700, color: TEXT_MUTED }}>
            {CONTACT.rewritesLeft} of 3 left
          </span>
        </div>
        <Button kind="secondary" style={{ alignSelf: "flex-start" }}>Copy email</Button>
      </div>
    </>
  );
}

export default function BeakerDraft() {
  const frame = useCurrentFrame();
  // The Email field's label and hint at the band's top, the draft under them.
  const scroll = (m) => glide(frame, AT.drag, AT.dragEnd, 0, placeAt(m, "email", BAND.top + 4));
  return (
    <Insert>
      <PhoneFrame seed="beaker-draft" time="8:05">
        <Page scroll={scroll}><Review /></Page>
        <Thumb at={AT.drag} end={AT.dragEnd} x={250} y={420} dy={-300} />
      </PhoneFrame>
    </Insert>
  );
}
