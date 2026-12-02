import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import AgentScreen from "./screen/AgentScreen.jsx";
import Mascot from "./Mascot.jsx";
import { BORDER, RADIUS, SANS, TEXT, TEXT_MUTED, WHITE, useAgentInk } from "./agentUi.js";
import { FOCUS_CLASS } from "../ui/tokens.js";
import { QUIET_CLASS } from "../ui/kit.jsx";
import ProgressChecklist from "./outreach/ProgressChecklist.jsx";
import { getAgent } from "../../lib/agents/registry.js";

// What an agent did when the chat advisor handed it work: the real checklist
// the backend streamed (and the agent's screen, for the ones that browse),
// then one card that says how it ended and links to where the student
// carries on. Beaker's ending arrives as `outreach_started`, every other
// agent's as `agent_started` with its id in `agent`; ChatPage folds both into
// `run.outcome`. The name and mascot come from the Agents registry.
//
// Beaker: a draft, a shortlist or a question, on its board. Chat never sends.
// Talon: what it found, on its board. Quill: the areas it found, on its ideas
// board. Poise: a link that opens its setup sheet filled in; nothing is spent
// until the student starts the mock there.

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const list = (names) => (Array.isArray(names) ? names.filter((n) => typeof n === "string" && n) : []);

const COPY = {
  outreach: {
    draft: (o) => ({
      title: o.name ? `A draft to ${o.name} is on your board` : "A draft is on your board",
      detail: o.subject ? `Subject: ${o.subject}` : "Read it, make it yours, and send it when it's ready.",
      action: "Open the draft",
    }),
    shortlist: (o) => ({
      title: `Beaker found ${o.people?.length || "a few"} ${o.people?.length === 1 ? "person" : "people"} for you`,
      detail: o.people?.length ? o.people.join(", ") : "Pick the one you'd most like to hear from.",
      action: "Pick someone",
    }),
    ambiguous: (o) => ({
      title: "A few people share that name",
      detail: o.people?.length ? `Which one did you mean: ${o.people.join(", ")}?` : "Pick the one you meant.",
      action: "Choose the right one",
    }),
    question: (o) => ({
      title: "Beaker has one question before it writes",
      detail: o.question || "Answer it on the Agents page and Beaker will finish the draft.",
      action: "Answer Beaker",
    }),
  },
  finder: {
    results: (o) => {
      const names = list(o.names);
      const n = Number.isInteger(o.count) ? o.count : names.length;
      return {
        title: n ? `Talon spotted ${count(n, "listing", "listings")} for you` : "Talon's finds are on your board",
        detail: names.length ? names.join(", ") : "Check the details on each page before you apply.",
        action: "Open your board",
      };
    },
  },
  essay: {
    topics: (o) => {
      const names = list(o.names);
      const n = Number.isInteger(o.count) ? o.count : names.length;
      return {
        title: n ? `Quill found ${count(n, "area", "areas")} worth a closer look` : "Quill's ideas are on your board",
        detail: names.length ? names.join(", ") : "Each one comes with a few questions to turn over.",
        action: "See your ideas",
      };
    },
  },
  interview: {
    suggested: (o) => {
      const what = o.mode === "internship" ? "An internship interview" : "A college interview";
      const where = o.target ? ` ${o.mode === "internship" && o.role ? `for ${o.role} at` : "with"} ${o.target}` : "";
      return {
        title: "Practice with Poise",
        detail: `${what}${where}, set up and ready. Nothing is used until you start it.`,
        action: "Set up the mock",
      };
    },
  },
};

function errorCopy(o, agent) {
  const name = agent?.name || "The agent";
  return {
    title: `${name} couldn't finish this one`,
    detail: o.message || "Nothing was lost. You can try again from the Agents page.",
    action: agent?.id === "outreach" ? "Open your board" : `Open ${name}`,
  };
}

export default function ChatHandoffCard({ run, isMobile = false }) {
  const ink = useAgentInk();
  const navigate = useNavigate();
  const [watching, setWatching] = useState(() => !run?.outcome);   // open while it runs; a finished run from history starts folded
  const screenRef = useRef(null);
  // When the agent finishes, the screen folds to its toggle so the next step is
  // in view, unless the student is working inside it, in which case it stays.
  const ended = !!run?.outcome;
  const pointerIn = useRef(false);       // the student's pointer is on the screen: they're looking at it
  useEffect(() => {
    if (ended && !pointerIn.current && !screenRef.current?.contains(document.activeElement)) setWatching(false);
  }, [ended]);
  if (!run) return null;
  // Older saved runs carry no agent id: they were all Beaker's.
  const agent = getAgent(run.agent || run.outcome?.agent || "outreach") || getAgent("outreach");
  const name = agent?.name || "The agent";
  const mascot = agent?.mascot || "beaker";
  const outcome = run.outcome;
  const shots = run.shots || [];
  const lines = run.lines || [];
  const pick = outcome ? COPY[agent?.id]?.[outcome.outcome] : null;
  const copy = outcome ? (pick ? pick(outcome) : errorCopy(outcome, agent)) : null;
  const failed = outcome?.outcome === "error" || (outcome && !pick);
  const link = outcome?.link || agent?.route || "/agents";
  const open = (e) => { e.preventDefault(); navigate(link); };

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 10, marginTop: 14, fontFamily: SANS }}>
      {/* Live while the agent works, and still there when it finishes so a tab being read never vanishes. */}
      {shots.length > 0 && watching && (
        <div ref={screenRef} style={{ minWidth: 0 }} onPointerEnter={() => { pointerIn.current = true; }}
          onPointerLeave={() => { pointerIn.current = false; }}>
          <AgentScreen shots={shots} agent={mascot} running={!outcome} isMobile={isMobile} height={isMobile ? 260 : 300} />
        </div>
      )}
      {shots.length > 0 && (
        <button type="button" onClick={() => setWatching((w) => !w)} aria-expanded={watching}
          className={`${QUIET_CLASS} ${FOCUS_CLASS}`}
          style={{ justifySelf: "start", minHeight: 44, padding: "10px 12px", border: "none", background: "transparent",
            borderRadius: RADIUS.control, color: ink.text, fontFamily: SANS, fontSize: "1rem", fontWeight: 700, cursor: "pointer" }}>
          {watching ? `Hide ${name}'s screen` : `See what ${name} looked at (${count(shots.length, "tab", "tabs")})`}
        </button>
      )}
      {/* How it ended goes under the screen and its toggle, so nothing the student may be reading moves. */}
      {copy && (
        <div style={{ display: "flex", gap: 12, alignItems: "flex-start", background: WHITE,
          border: `1px solid ${failed ? BORDER : ink.ring}`, borderRadius: RADIUS.card,
          padding: "14px 16px" }}>
          <span aria-hidden="true" style={{ flexShrink: 0 }}>
            <Mascot agent={mascot} state={failed ? "idle" : "delivering"} size={40} title="" />
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <p style={{ margin: 0, fontSize: "1rem", fontWeight: 800, color: TEXT, lineHeight: 1.4 }}>{copy.title}</p>
            <p style={{ margin: "4px 0 10px", fontSize: "0.95rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.45,
              overflowWrap: "anywhere" }}>{copy.detail}</p>
            <a href={link} onClick={open} className={FOCUS_CLASS} style={{ display: "inline-flex", alignItems: "center", minHeight: 44,
              padding: "10px 18px", boxSizing: "border-box", borderRadius: RADIUS.control, textDecoration: "none",
              background: ink.button.bg, color: ink.button.fg, fontSize: "1rem", fontWeight: 700 }}>
              {copy.action}
            </a>
          </div>
        </div>
      )}
      {lines.length > 0 && (
        <ProgressChecklist lines={lines} label={outcome ? `What ${name} did` : `What ${name} is doing`} />
      )}
    </div>
  );
}
