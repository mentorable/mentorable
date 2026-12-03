import { useCurrentFrame } from "remotion";
import { POISE_LINES } from "../../../../../src/lib/agents/registry.js";
import { POISE } from "../../../../../src/components/agents/sprites/poise.js";
import { useInk } from "../../../brand/brand.js";
import { PhoneFrame } from "../../../kit/PhoneFrame.jsx";
import { MOCK } from "../demoData.js";
import {
  BAND, BackLink, Button, Card, Glyph, Insert, MascotSays, Page, RADIUS, SANS, SURFACE, TEXT, TEXT_MID, placeAt,
} from "./appKit.jsx";
import { Thumb } from "./Thumb.jsx";
import { glide } from "./motion.js";

// 3 s, under "ran practice interviews with me, out loud, and told me what
// worked." Poise's report on his internship mock (src/pages/InterviewReportPage.jsx
// with agents/interview/NoteList.jsx), at its notes:
//   0    Poise's promise (it points to his own words; what to say next time
//        is his to find), "Notes on each question", and the first card: the
//        question it asked, and what worked, quoting his own answer
//   24   a slow drag up
//   48   what worked and one thing to try next time (again pointing at his
//        own words, never an answer written for him), held 1.4 s
// The page's top (the mock's name, Poise's hello and the four practice
// scores) is above, where a phone's scroll has already passed it.

const AT = { drag: 24, dragEnd: 48 };

/** NoteList Quote: his words, on a surface with a rule of the accent. */
function Quote({ children }) {
  const ink = useInk();
  return (
    <div style={{ display: "block", width: "100%", boxSizing: "border-box", textAlign: "left", margin: "8px 0 0",
      padding: "8px 10px", minHeight: 44, background: SURFACE, borderLeft: `3px solid ${ink.ring}`,
      borderRadius: `0 ${RADIUS.control}px ${RADIUS.control}px 0`, fontFamily: SANS, fontSize: "0.98rem", fontWeight: 500,
      color: TEXT_MID, lineHeight: 1.55 }}>
      &ldquo;{children}&rdquo;
    </div>
  );
}

function Point({ title, stamp, point, mark }) {
  const ink = useInk();
  return (
    <div data-mark={mark} style={{ marginTop: 12 }}>
      <p style={{ margin: 0, display: "flex", alignItems: "center", gap: 8, fontFamily: SANS, fontSize: "0.95rem",
        fontWeight: 800, color: TEXT_MID, lineHeight: 1.4 }}>
        <span style={{ display: "flex", color: ink.text }}><Glyph kind={stamp} size={16} /></span>
        {title}
      </p>
      <p style={{ margin: "4px 0 0", fontFamily: SANS, fontSize: "1rem", fontWeight: 500, color: TEXT, lineHeight: 1.6 }}>{point.text}</p>
      <Quote>{point.quote}</Quote>
    </div>
  );
}

function Report() {
  const ink = useInk();
  return (
    <>
      <BackLink>Poise</BackLink>
      <header style={{ margin: "0 0 18px" }}>
        <h1 style={{ margin: 0, fontFamily: SANS, fontWeight: 800, fontSize: "1.9rem", color: ink.title, letterSpacing: "-0.02em",
          lineHeight: 1.15 }}>
          {MOCK.title}
        </h1>
        <p style={{ margin: "6px 0 0", fontFamily: SANS, fontSize: "1.02rem", fontWeight: 600, color: TEXT_MID, lineHeight: 1.5 }}>
          {MOCK.meta}
        </p>
        <Button kind="secondary" style={{ marginTop: 10 }}>Delete this mock</Button>
      </header>
      <div style={{ marginBottom: 20 }}>
        <MascotSays sprite={POISE} state="idle" size={72}>{POISE_LINES.reportHello}</MascotSays>
      </div>
      <p data-mark="promise" style={{ display: "flex", alignItems: "flex-start", gap: 8, margin: "26px 0 18px", fontFamily: SANS,
        fontSize: "1rem", fontWeight: 600, color: TEXT_MID, lineHeight: 1.55 }}>
        <span style={{ display: "flex", marginTop: 3, flexShrink: 0, color: ink.text }}><Glyph kind="lock" size={16} /></span>
        <span>{POISE_LINES.neverScripts}</span>
      </p>
      <section>
        <h2 style={{ margin: 0, fontFamily: SANS, fontSize: "1.3rem", fontWeight: 800, color: TEXT, letterSpacing: "-0.01em",
          lineHeight: 1.3 }}>
          Notes on each question
        </h2>
        <div style={{ margin: "12px 0 0", display: "flex", flexDirection: "column", gap: 14 }}>
          <Card data-mark="note">
            <h3 style={{ margin: 0, display: "flex", alignItems: "flex-start", gap: 10, fontFamily: SANS, fontSize: "1.05rem",
              fontWeight: 800, color: TEXT, lineHeight: 1.4 }}>
              <span style={{ flexShrink: 0, padding: "0 8px", borderRadius: 6, fontSize: "0.9rem", lineHeight: 1.6,
                background: ink.button.bg, color: ink.button.fg, fontVariantNumeric: "tabular-nums" }}>1</span>
              <span style={{ minWidth: 0 }}>Poise asked: &ldquo;{MOCK.question}&rdquo;</span>
            </h3>
            <Point title="What worked" stamp="check" point={MOCK.worked} mark="worked" />
            <Point title="To try next time" stamp="sparkle" point={MOCK.next} />
          </Card>
        </div>
      </section>
    </>
  );
}

export default function PoiseReport() {
  const frame = useCurrentFrame();
  const scroll = (m) => glide(frame, AT.drag, AT.dragEnd,
    placeAt(m, "promise", BAND.top + 10),
    placeAt(m, "worked", BAND.top + 2));
  return (
    <Insert>
      <PhoneFrame seed="poise-report" time="7:31">
        <Page scroll={scroll}><Report /></Page>
        <Thumb at={AT.drag} end={AT.dragEnd} x={244} y={420} dy={-150} />
      </PhoneFrame>
    </Insert>
  );
}
