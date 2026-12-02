import { useEffect, useRef, useState } from "react";
import BeakerAtWork from "../../components/agents/outreach/BeakerAtWork.jsx";
import TalonAtWork from "../../components/agents/finder/TalonAtWork.jsx";
import ChatHandoffCard from "../../components/agents/ChatHandoffCard.jsx";
import OpenDocSheet from "../../components/agents/essay/editor/OpenDocSheet.jsx";
import QuillAtWork from "../../components/agents/essay/editor/QuillAtWork.jsx";
import PoiseAtWork from "../../components/agents/interview/PoiseAtWork.jsx";
import { mergeProgress } from "../../components/agents/outreach/ProgressChecklist.jsx";
import { mergeScreen } from "../../components/agents/screen/screenModel.js";
import { Button, ChoiceChips, PageHeader, pageStyle } from "../../components/ui/kit.jsx";
import { useAgentInk } from "../../components/ui/tokens.js";
import { useIsMobile } from "../../hooks/useIsMobile.js";
import { AnimatePresence } from "framer-motion";

// Dev only (mounted under import.meta.env.DEV in App.jsx): the agent screens
// fed a recorded event stream in the shape the backend sends, so they can be
// looked at without signing in or spending a try. Not reachable in production.

const PROFILE = "https://www.usf.edu/marine-science/people/faculty/lee-maria.aspx";
const LAB = "https://leelab.marine.usf.edu/research";
const EXCERPT = "Dr. Maria Lee is an Associate Professor in the College of Marine Science at the University of South Florida. "
  + "Her lab builds low-cost sensors that track coral bleaching along the Florida Keys, and works with Mote Marine Laboratory "
  + "on long-term reef monitoring. She teaches Biological Oceanography and runs a summer outreach program that brings local "
  + "high school students onto research cruises. Recent work: open-source temperature loggers for citizen science reef surveys "
  + "(2025), and a study of heat stress across 40 reef sites.";
const BODY = "Dear Dr. Lee,\n\nI'm a junior at Plant High School in Tampa, and I read about your lab's low-cost sensors for tracking "
  + "coral bleaching in the Keys. I built a temperature logger for my school's marine biology club last spring, so the "
  + "open-source loggers in your 2025 work caught my eye.\n\nWould you have 15 minutes in the next few weeks to tell me how a "
  + "high school student could help with reef monitoring, or what you'd suggest I learn first?\n\nThank you for your time,\nJordan";

const BEAKER = [
  [400, { type: "progress", id: "record", label: "Reading your record", status: "active" }],
  [900, { type: "progress", id: "record", label: "Read your record: 6 activities, 2 awards", status: "done" }],
  [300, { type: "progress", id: "search-1", label: "Searching: Maria Lee University of South Florida", status: "active" }],
  [0, { type: "screen", id: "search-1", kind: "search", status: "active", query: "Maria Lee University of South Florida marine science", results: [] }],
  [1800, { type: "screen", id: "search-1", kind: "search", status: "done", query: "Maria Lee University of South Florida marine science", results: [
    { title: "Maria Lee, PhD | College of Marine Science | USF", url: PROFILE, domain: "usf.edu", snippet: "Associate Professor. Research: coral reef ecology, low-cost environmental sensing, citizen science." },
    { title: "Research | Lee Lab", url: LAB, domain: "leelab.marine.usf.edu", snippet: "We build open, cheap tools to measure heat stress on reefs and share them with the people who dive them." },
    { title: "Heat stress across 40 Florida reef sites (2025)", url: "https://doi.org/10.1000/reef.2025.114", domain: "doi.org", snippet: "Lee M., Ortiz B. Temperature anomalies and bleaching at 40 sites in the Florida Keys National Marine Sanctuary." },
    { title: "Mote Marine Laboratory partners", url: "https://mote.org/research/partners", domain: "mote.org", snippet: "Long-term reef monitoring partners include the University of South Florida." },
  ] }],
  [0, { type: "progress", id: "search-1", label: "Found 4 pages on usf.edu, leelab.marine.usf.edu, doi.org", status: "done" }],
  [500, { type: "progress", id: "read-1", label: "Reading usf.edu", status: "active" }],
  [0, { type: "screen", id: "page-2", kind: "page", status: "active", url: PROFILE }],
  [1700, { type: "screen", id: "page-2", kind: "page", status: "done", url: PROFILE, title: "Maria Lee, PhD | College of Marine Science", excerpt: EXCERPT }],
  [0, { type: "progress", id: "read-1", label: "Read Maria Lee, PhD | College of Marine Science", status: "done" }],
  [400, { type: "screen", id: "page-3", kind: "page", status: "active", url: "https://doi.org/10.1000/reef.2025.114" }],
  [1500, { type: "screen", id: "page-3", kind: "page", status: "failed", url: "https://doi.org/10.1000/reef.2025.114" }],
  [300, { type: "screen", id: "page-4", kind: "page", status: "active", url: LAB }],
  [1600, { type: "screen", id: "page-4", kind: "page", status: "done", url: LAB, title: "Research | Lee Lab",
    excerpt: "The Lee Lab studies how heat waves reach reefs and what that does to corals. We design temperature and light loggers that cost under $40 to build, publish every design openly, and train volunteer divers to place them. Contact: mlee@usf.edu." }],
  [400, { type: "progress", id: "email", label: "Email confirmed on usf.edu", status: "done" }],
  [300, { type: "screen", id: "notes", kind: "notes", status: "done", title: "What checked out about Maria Lee", notes: [
    { text: "Her lab builds low-cost sensors that track coral bleaching along the Florida Keys.", url: PROFILE },
    { text: "She runs a summer outreach program that brings high school students onto research cruises.", url: PROFILE },
    { text: "The lab's loggers cost under $40 to build and every design is published openly.", url: LAB },
  ] }],
  [500, { type: "progress", id: "write", label: "Writing your draft", status: "active" }],
  [2200, { type: "screen", id: "compose", kind: "compose", status: "done", to: "mlee@usf.edu",
    subject: "A high school student interested in your reef sensors", body: BODY }],
  [0, { type: "progress", id: "write", label: "Draft written and checked", status: "done" }],
];

const TALON = [
  [400, { type: "progress", id: "queries", label: "Turning your brief into searches", status: "done" }],
  [200, { type: "progress", id: "search-1", label: "Searching: marine science summer program high school Florida", status: "active" }],
  [0, { type: "screen", id: "search-1", kind: "search", status: "active", query: "marine science summer program high school Florida 2027" }],
  [1400, { type: "screen", id: "search-1", kind: "search", status: "done", query: "marine science summer program high school Florida 2027", results: [
    { title: "High School Summer Research Program | Mote Marine Laboratory", url: "https://mote.org/education/high-school-research", snippet: "A six-week paid research internship for rising juniors and seniors. Applications open in January." },
    { title: "SeaTech Summer Camp for Teens | Florida Tech", url: "https://www.fit.edu/seatech", snippet: "Two-week residential program in ocean engineering and marine biology." },
  ] }],
  [0, { type: "progress", id: "search-1", label: "Found 2 pages", status: "done" }],
  [200, { type: "progress", id: "read", label: "Reading 2 pages", status: "active" }],
  [0, { type: "screen", id: "page-1", kind: "page", status: "active", url: "https://mote.org/education/high-school-research" }],
  [1500, { type: "screen", id: "page-1", kind: "page", status: "done", url: "https://mote.org/education/high-school-research",
    title: "High School Summer Research Program", excerpt: "Mote's High School Summer Research Program places rising juniors and seniors with a Mote scientist for six weeks. Interns are paid a stipend. Applications are due March 1. Eligibility: Florida residents aged 16 or older." }],
  [0, { type: "progress", id: "read", label: "Read 1 page", status: "done" }],
];

const DRAFT = "The first sensor I built leaked.\n\nI had sealed it with hot glue and a sandwich bag, and when I pulled it out of the "
  + "canal behind my grandmother's house, the board was a small green swamp. I kept the dead board on my desk for a year.\n\n"
  + "By the fourth try the logger survived a week underwater. It recorded the canal warming two degrees in a single afternoon, "
  + "and I realized I had been measuring something nobody in my town was watching.";

// The replays below send exactly what the backend sends, in its order and
// with its labels (essay/service.py + essay/review.py for Quill;
// interview/service.py + interview/feedback.py for Poise). Keep them in step.
const QUILL = [
  [300, { type: "progress", id: "read", label: "Reading your draft", status: "active" }],
  [1200, { type: "screen", id: "draft", kind: "doc", status: "done", source: "text", title: "Common App personal statement", text: DRAFT }],
  [0, { type: "progress", id: "read", label: "Read your draft, 98 words", status: "done" }],
  [300, { type: "progress", id: "notice", label: "Looking at what stands out against the prompt", status: "active" }],
  [0, { type: "screen", id: "review", kind: "review", status: "active", title: "Notes", notes: [], dropped: 0 }],
  [1800, { type: "progress", id: "notice", label: "Noted what stands out", status: "done" }],
  [200, { type: "progress", id: "check", label: "Checking each note against your words", status: "active" }],
  [2400, { type: "progress", id: "check", label: "Kept 3 notes that point at your words", status: "done" }],
  [0, { type: "screen", id: "review", kind: "review", status: "done", title: "What held up", dropped: 2, notes: [
    { quote: "the board was a small green swamp", observation: "This is a picture only you could give. The reader sees the failure instead of being told about it.",
      question: "What did you do in the hour after you pulled it out?" },
    { quote: "I kept the dead board on my desk for a year.", observation: "This line carries a lot without saying why. The essay moves on before the reader learns what the board meant to you." },
    { quote: "something nobody in my town was watching", observation: "The ending opens a new idea about your town. It is the first time the essay looks outward.",
      question: "Who did you tell about the two degrees, and what did they say?" },
  ] }],
  [300, { type: "progress", id: "done", label: "Left the notes beside your draft", status: "done" }],
];

// 121 words from the student: over SCORE_WORDS (120), so this one is scored.
const POISE = [
  [300, { type: "progress", id: "fetch", label: "Getting your interview", status: "active" }],
  [900, { type: "progress", id: "fetch", label: "Got your interview", status: "done" }],
  [300, { type: "progress", id: "read", label: "Reading your interview", status: "active" }],
  [1300, { type: "screen", id: "transcript", kind: "transcript", status: "done", title: "Your interview", lines: [
    { speaker: "interviewer", text: "Thanks for joining. To start, tell me about something you've built or made that you're proud of." },
    { speaker: "student", text: "Um, so last year I built a temperature logger for the canal behind my grandmother's house. The first one leaked, like, completely." },
    { speaker: "interviewer", text: "What did you do after it leaked?" },
    { speaker: "student", text: "I tried three more seals. The fourth one lasted a week and it showed the water warming two degrees in an afternoon, which nobody local was tracking." },
    { speaker: "interviewer", text: "Why do you want to study engineering at our school?" },
    { speaker: "student", text: "I guess because it's a really good school and I like engineering." },
    { speaker: "interviewer", text: "Do you have any questions for me?" },
    { speaker: "student", text: "Yeah, actually. I read that first-years can join the coastal sensing lab, and I wanted to ask how that works. Do students get to build their own instruments there, or mostly help with projects that are already running? Because the logger taught me most of what I know, and I'd like to keep building things that get wet and break." },
  ] }],
  [0, { type: "progress", id: "read", label: "Read your interview, 121 of your words", status: "done" }],
  [300, { type: "progress", id: "notes", label: "Writing notes on your answers", status: "active" }],
  [0, { type: "screen", id: "review", kind: "review", status: "active", title: "Notes", notes: [], dropped: 0 }],
  [1600, { type: "progress", id: "notes", label: "Wrote notes on your answers", status: "done" }],
  [200, { type: "progress", id: "check", label: "Checking each note against your words", status: "active" }],
  [2000, { type: "screen", id: "review", kind: "review", status: "done", title: "Notes that held up", dropped: 1, notes: [
    { quote: "The fourth one lasted a week and it showed the water warming two degrees in an afternoon",
      observation: "A concrete result with a number in it. This is the strongest moment of the interview.",
      question: "What did you do after it leaked?" },
    { quote: "I guess because it's a really good school and I like engineering.",
      observation: "This answer could come from any applicant to any school. Nothing in it is about you or about them.",
      question: "Why do you want to study engineering at our school?" },
    { quote: "Do students get to build their own instruments there",
      observation: "A question back that shows you read about the lab and know what you would do in it.",
      question: "Do you have any questions for me?" },
  ] }],
  [0, { type: "progress", id: "check", label: "Kept 3 notes that point at your words", status: "done" }],
  [300, { type: "progress", id: "scores", label: "Scoring your answers", status: "active" }],
  [0, { type: "screen", id: "scores", kind: "scores", status: "active", title: "Practice scores", rows: [] }],
  // The rubric comes back in the same model call as the notes, so live the filled scores follow at once.
  [50, { type: "screen", id: "scores", kind: "scores", status: "done", title: "Practice scores", rows: [
    { label: "Specific examples", score: 4, note: "The logger story had real detail." },
    { label: "Clear structure", score: 3, note: "Most answers got to the point, then backed it up." },
    { label: "Knows why", score: 2, note: "The answer about the school stayed general." },
    { label: "Conversation", score: 4, note: "You asked a real question back about the lab." },
  ] }],
  [0, { type: "progress", id: "scores", label: "Scored your answers", status: "done" }],
  [300, { type: "progress", id: "done", label: "Your report is ready", status: "done" }],
];

function useReplay(script, run) {
  const [state, setState] = useState({ lines: [], shots: [], done: false });
  useEffect(() => {
    setState({ lines: [], shots: [], done: false });
    let t;
    let i = 0;
    const next = () => {
      if (i >= script.length) { setState((s) => ({ ...s, done: true })); return; }
      const [wait, ev] = script[i++];
      t = setTimeout(() => {
        setState((s) => ({ ...s, lines: mergeProgress(s.lines, ev), shots: mergeScreen(s.shots, ev) }));
        next();
      }, wait);
    };
    next();
    return () => clearTimeout(t);
  }, [script, run]);
  return state;
}

const VIEWS = [
  { key: "beaker", label: "Beaker" },
  { key: "talon", label: "Talon" },
  { key: "chat", label: "In chat" },
  { key: "quill", label: "Quill doc" },
  { key: "quill-review", label: "Quill review" },
  { key: "poise", label: "Poise" },
];

export default function AgentScreenPreview() {
  const ink = useAgentInk();
  const isMobile = useIsMobile();
  const [view, setView] = useState(() => new URLSearchParams(window.location.search).get("view") || "beaker");
  const [run, setRun] = useState(0);
  const [sheet, setSheet] = useState(false);
  const beaker = useReplay(BEAKER, `${view}-${run}`);
  const talon = useReplay(TALON, `${view}-${run}`);
  const quill = useReplay(QUILL, `${view}-${run}`);
  const poise = useReplay(POISE, `${view}-${run}`);
  const fakeGoogle = useRef(async () => {
    await new Promise((r) => setTimeout(r, 1300));
    return { source: "google", title: "Common App personal statement", url: "https://docs.google.com/document/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123/edit",
      text: "The first sensor I built leaked.\n\nI had sealed it with hot glue and a sandwich bag, and when I pulled it out of the canal behind my grandmother's house, the board was a small green swamp.\n\nI kept the dead board on my desk for a year." };
  });

  return (
    <div style={pageStyle({ isMobile, ink })}>
      <div style={{ maxWidth: 760, margin: "0 auto" }}>
        <PageHeader title="Agent screen" isMobile={isMobile}
          action={<Button kind="secondary" onClick={() => setRun((n) => n + 1)}>Replay</Button>}>
          A recorded run in the backend's real event shape. Dev only.
        </PageHeader>
        <ChoiceChips label="Agent" options={VIEWS} value={view} onChange={setView} isMobile={isMobile} />
        <div style={{ marginTop: 20 }}>
          {view === "beaker" && <BeakerAtWork lines={beaker.lines} shots={beaker.shots} isMobile={isMobile} running={!beaker.done}
            note="This usually takes under a minute. You can leave this page: Beaker keeps working, and the draft lands on your board." />}
          {view === "talon" && <TalonAtWork lines={talon.lines} shots={talon.shots} isMobile={isMobile} running={!talon.done} onLeave={() => {}} />}
          {view === "chat" && (
            <ChatHandoffCard isMobile={isMobile} run={{ lines: beaker.lines, shots: beaker.shots,
              outcome: beaker.done ? { outcome: "draft", link: "/agents/outreach", name: "Dr. Maria Lee",
                subject: "A high school student interested in your reef sensors" } : null }} />
          )}
          {view === "quill-review" && <QuillAtWork lines={quill.lines} shots={quill.shots} isMobile={isMobile} running={!quill.done}
            notes={3} onSeeNotes={() => {}} onClose={() => {}} />}
          {view === "poise" && <PoiseAtWork lines={poise.lines} shots={poise.shots} isMobile={isMobile} running={!poise.done} onLeave={() => {}} onReport={() => {}} />}
          {view === "quill" && <Button kind="primary" onClick={() => setSheet(true)}>Open from Google Docs or Word</Button>}
        </div>
      </div>
      <AnimatePresence>
        {sheet && (
          <OpenDocSheet key="doc" onClose={() => setSheet(false)} hasWords isMobile={isMobile}
            openGoogleDoc={fakeGoogle.current}
            onUse={async () => { await new Promise((r) => setTimeout(r, 600)); setSheet(false); }} />
        )}
      </AnimatePresence>
    </div>
  );
}
