import { useCurrentFrame } from "remotion";
import { PhoneFrame } from "../../../kit/PhoneFrame.jsx";
import { RECORD } from "../demoData.js";
import {
  BAND, BORDER, Button, Card, ChoiceChips, FieldLabel, Heading, Insert, PageHeader, Page, SANS, StampTile, TEXT,
  TEXT_MID, TEXT_MUTED, inputStyle, placeAt, textOnPage,
} from "./appKit.jsx";
import { useInk } from "../../../brand/brand.js";
import { Thumb } from "./Thumb.jsx";
import { glide } from "./motion.js";

// 4 s, under "You give it your grades, classes and activities."
// Theo's Portfolio (src/pages/PortfolioPage.jsx) as a phone shows it, in the
// order the line names them:
//   0    the Academics tab at his GPA card: the 4.0 scale picked, 4.0
//        unweighted, weighted left empty
//   26   a slow drag down past Test scores (still empty) to Coursework
//   54   his four classes, all grade 11, held
//   78   a hard cut to the Activities tab at its Activities card: the app's
//        real empty state, "None yet. Add an activity, or upload a resume
//        above.", held to the end (1.4 s)
// A phone's page is far taller than the band a viewer can read, so the
// three stops are measured (data-mark) and placed, not guessed.

const AT = { drag: 26, dragEnd: 54, cut: 78 };

const COURSE_LEVELS = { ap: "AP", honors: "Honors" };
const GPA_SCALES = [
  { key: "4.0", label: "4.0" }, { key: "5.0", label: "5.0" }, { key: "100", label: "100 point" },
  { key: "other", label: "Other" }, { key: "not_used", label: "Not used" },
];

const PencilIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
  </svg>
);
const PlusIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
    <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
  </svg>
);
const DownloadIcon = ({ up = false }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    {up ? <><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></>
      : <><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></>}
  </svg>
);

const hintText = { fontFamily: SANS, fontSize: "1rem", fontWeight: 500, color: TEXT_MUTED, lineHeight: 1.55, maxWidth: "62ch" };

/** PortfolioPage SectionCard on a phone: the mark, title and count, the
 *  hint, the body, and its action full width at the bottom. */
function SectionCard({ title, stamp, hint, count, action, children, mark }) {
  const hasBody = !!children;
  return (
    <Card data-mark={mark} style={{ padding: "1.3rem 1.3rem 1.4rem", marginBottom: "1.25rem" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: hint ? 8 : 14 }}>
        <StampTile kind={stamp} />
        <Heading style={{ minWidth: 0 }}>
          {title}
          {count > 0 && (
            <span style={{ fontWeight: 700, fontSize: "1rem", color: TEXT_MUTED, marginLeft: 8, fontVariantNumeric: "tabular-nums" }}>{count}</span>
          )}
        </Heading>
      </div>
      {hint && <p style={{ ...hintText, margin: hasBody || action ? "0 0 16px" : 0 }}>{hint}</p>}
      {children}
      {action && <div style={{ display: "grid", marginTop: hasBody ? 6 : 0 }}>{action}</div>}
    </Card>
  );
}

function AddButton({ children }) {
  return <Button kind="secondary"><PlusIcon />{children}</Button>;
}

function EmptyNote({ children, mark }) {
  return (
    <p data-mark={mark} style={{ fontFamily: SANS, fontSize: "1rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.55,
      margin: 0, maxWidth: "62ch" }}>
      {children}
    </p>
  );
}

/** The kit's muted quiet Edit (TEXT_MID at rest). */
function EditToggle() {
  return (
    <span style={{ flexShrink: 0, minHeight: 44, padding: "0 10px", marginRight: -10, display: "inline-flex", alignItems: "center",
      gap: 8, borderRadius: 12, fontFamily: SANS, fontSize: "1rem", fontWeight: 700, color: TEXT_MID }}>
      <PencilIcon />Edit
    </span>
  );
}

/** A class reads as its name over its level; the level is left off when the
 *  name already says it ("AP Chemistry" over "AP" says it twice). */
function CourseLine({ course }) {
  const level = COURSE_LEVELS[course.level];
  const named = level && course.name.toLowerCase().startsWith(`${level.toLowerCase()} `);
  const meta = named ? "" : level || "Level not set";
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto auto", columnGap: 8, alignItems: "center",
      padding: "6px 0" }}>
      <span style={{ fontFamily: SANS, fontWeight: 700, fontSize: "1rem", color: TEXT, gridColumn: 1, gridRow: 1 }}>{course.name}</span>
      <span style={{ gridColumn: 3, gridRow: 1, display: "flex" }}><EditToggle /></span>
      {meta && (
        <span style={{ gridColumn: "1 / -1", gridRow: 2, marginTop: -6, fontFamily: SANS, fontSize: "0.95rem", fontWeight: 600,
          color: TEXT_MID }}>{meta}</span>
      )}
    </div>
  );
}

function Header({ tab }) {
  const ink = useInk();
  const tabs = [
    { key: "academics", label: <span style={{ whiteSpace: "nowrap" }}>Academics<span style={{ marginLeft: 7 }}>{RECORD.courses.length}</span></span> },
    { key: "ecs", label: "Activities" },
  ];
  return (
    <>
      <PageHeader title="Portfolio" action={(
        <Button kind="secondary" style={{ width: "100%" }}>
          <DownloadIcon />Export resume<span style={{ fontWeight: 600, color: TEXT_MUTED }}>1 left</span>
        </Button>
      )}>
        <p style={{ margin: 0 }}>
          Your grades, scores, classes, activities and awards, all in one place. Your advisor in{" "}
          <span style={{ color: textOnPage(ink), fontWeight: 700, textDecoration: "underline", textUnderlineOffset: 3 }}>Chat</span>{" "}
          reads all of it, so the more you fill in, the more specific its advice. Changes save as you type.
        </p>
      </PageHeader>
      <div style={{ marginBottom: "1.25rem" }}>
        <ChoiceChips options={tabs} value={tab} />
      </div>
    </>
  );
}

function Academics() {
  return (
    <>
      <Header tab="academics" />
      <SectionCard mark="gpa" title="GPA" stamp="reportcard"
        hint="Admissions reads unweighted GPA first, alongside how hard your classes are.">
        <div style={{ marginBottom: 16 }}>
          <div style={{ maxWidth: "16rem" }}>
            <ChoiceChips label="Scale" labelAbove options={GPA_SCALES} value={RECORD.gpa.scale} />
          </div>
        </div>
        <div style={{ display: "flex", gap: 12, alignItems: "flex-start", flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 140 }}>
            <FieldLabel>Unweighted</FieldLabel>
            <div style={{ ...inputStyle, height: 46, minHeight: 0, display: "flex", alignItems: "center", paddingTop: 0, paddingBottom: 0 }}>
              {RECORD.gpa.unweighted}
            </div>
          </div>
          <div style={{ flex: 1, minWidth: 140 }}>
            <FieldLabel>Weighted</FieldLabel>
            <div style={{ ...inputStyle, height: 46, minHeight: 0, display: "flex", alignItems: "center", paddingTop: 0, paddingBottom: 0,
              color: TEXT_MUTED }}>
              Optional
            </div>
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Test scores" stamp="answersheet" hint="SAT, ACT, PSAT and AP exam results."
        action={<AddButton>Add score</AddButton>}>
        <EmptyNote>None yet. Add a score when you have one, or leave this empty if you're going test-optional.</EmptyNote>
      </SectionCard>

      <SectionCard mark="courses" title="Coursework" stamp="notebook" count={RECORD.courses.length}
        hint="Admissions reads how hard your classes were, year by year, so tag each one's level and grade."
        action={<AddButton>Add course</AddButton>}>
        <div>
          <Heading level={3} style={{ fontSize: "1rem", color: TEXT_MID, margin: "0 0 2px" }}>Grade 11</Heading>
          <div data-mark="classes">
            {RECORD.courses.map((c, i) => (
              <div key={c.name} style={i ? { borderTop: `1px solid ${BORDER}` } : undefined}><CourseLine course={c} /></div>
            ))}
          </div>
          <span style={{ minHeight: 44, padding: "0 10px", marginLeft: -10, display: "inline-flex", alignItems: "center", gap: 8,
            fontFamily: SANS, fontSize: "1rem", fontWeight: 700, color: TEXT_MID }}>
            <PlusIcon />Add a grade 11 class
          </span>
        </div>
      </SectionCard>
    </>
  );
}

function Activities() {
  return (
    <>
      <Header tab="ecs" />
      {/* Upload is the primary button here: there is a record, and no activities yet. */}
      <SectionCard title="Have a resume or brag sheet?" stamp="resume"
        hint="Upload a .pdf, .docx, .txt or .md file and we'll pull out your activities and awards. You review everything before it's added."
        action={(
          <Button kind="primary" style={{ width: "100%" }}>
            <DownloadIcon up />Upload a file<span style={{ fontWeight: 600, opacity: 0.85 }}>2 left</span>
          </Button>
        )} />
      <SectionCard mark="activities" title="Activities" stamp="rocket"
        hint="Clubs, sports, jobs, family responsibilities, projects, volunteering, research. Open one with Edit to fill in your role, hours and what you actually did."
        action={<AddButton>Add activity</AddButton>}>
        <EmptyNote mark="empty">None yet. Add an activity, or upload a resume above.</EmptyNote>
      </SectionCard>
      <SectionCard title="Awards and honors" stamp="trophy" hint="Anything you were recognized for, at any level."
        action={<AddButton>Add award</AddButton>}>
        <EmptyNote>None yet, and that's common. Many students have few or none, so add what you have and leave it there.</EmptyNote>
      </SectionCard>
    </>
  );
}

export default function Record() {
  const frame = useCurrentFrame();
  const cut = frame >= AT.cut;
  // The GPA card's top just under the status bar; then the last class's name
  // on the band's bottom line (its row's padding below it), the Coursework
  // title above them.
  const academics = (m) => glide(frame, AT.drag, AT.dragEnd,
    placeAt(m, "gpa", BAND.top + 8), m.classes ? m.classes.bottom + BAND.top - (BAND.bottom + 6) : 0);
  // The Activities card, its empty line in the middle of the band.
  const activities = (m) => placeAt(m, "activities", BAND.top + 14);
  return (
    <Insert>
      <PhoneFrame seed="record" time="10:52">
        {cut ? <Page key="ecs" scroll={activities}><Activities /></Page>
          : <Page key="academics" scroll={academics}><Academics /></Page>}
        {!cut && <Thumb at={AT.drag} end={AT.dragEnd} x={250} y={420} dy={-340} />}
      </PhoneFrame>
    </Insert>
  );
}
