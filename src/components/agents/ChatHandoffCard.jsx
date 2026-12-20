import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import AgentScreen from "./screen/AgentScreen.jsx";
import Mascot from "./Mascot.jsx";
import { BORDER, RADIUS, SANS, TEXT, TEXT_MUTED, WHITE, useAgentInk } from "./agentUi.js";
import { FOCUS_CLASS } from "../ui/tokens.js";
import { Button, QUIET_CLASS } from "../ui/kit.jsx";
import ProgressChecklist from "./outreach/ProgressChecklist.jsx";
import { getAgent } from "../../lib/agents/registry.js";
import { OfferError, foldAgentEvent, offerExpired, startOffer } from "../../lib/chatOffers.js";

// What an agent did when the chat advisor handed it work: the real checklist
// the backend streamed (and the agent's screen, for the ones that browse),
// then one card that says how it ended and links to where the student
// carries on. Beaker's ending arrives as `outreach_started`, every other
// agent's as `agent_started` with its id in `agent`; ChatPage folds both into
// `run.outcome`. The name and mascot come from the Agents registry.
//
// Beaker: a draft, a list of people to pick from (a find, which opens the
// pick at /agents/outreach/new?find=<id>), or a question. Chat never sends.
// Talon: what it found, on its board. Quill: the areas it found, on its ideas
// board. Poise: a link that opens its setup sheet filled in; nothing is spent
// until the student starts the mock there.
//
// A paid hand-off (Beaker, Talon, Quill) first arrives as an offer
// (`run.offer`, see lib/chatOffers.js): what will run and what it uses, with
// Start and Not now. Nothing runs until Start, which streams the run here and
// saves each step through `onRunChange(run, { final })`.

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const list = (names) => (Array.isArray(names) ? names.filter((n) => typeof n === "string" && n) : []);

/** A find from chat: the people Beaker found, and the way to the pick. */
function findCopy(o) {
  const people = list(o.people);
  // The names are only the first few of the list; `count` is how many it holds.
  const n = Number.isInteger(o.count) ? Math.max(o.count, people.length) : people.length;
  const rest = n - people.length;
  return {
    title: `Beaker found ${n ? count(n, "person", "people") : "people"} for you`,
    detail: people.length ? `${people.join(", ")}${rest > 0 ? `, and ${rest} more` : ""}`
      : "Keep the ones you'd like to write to, and Beaker drafts them all.",
    action: "Pick who to write to",
  };
}

const COPY = {
  outreach: {
    draft: (o) => ({
      title: o.name ? `A draft to ${o.name} is on your board` : "A draft is on your board",
      detail: o.subject ? `Subject: ${o.subject}` : "Read it, make it yours, and send it when it's ready.",
      action: "Open the draft",
    }),
    shortlist: (o) => findCopy(o),
    find: (o) => findCopy(o),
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
    // The person named is very well known: write anyway, or look for others.
    reach: (o) => ({
      title: o.name ? `${o.name} may be hard to reach` : "This person may be hard to reach",
      detail: o.message || o.question || "Beaker can look for people doing similar work who are easier to reach.",
      action: "Choose what to do",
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


// ── The offer, before Start ─────────────────────────────────────────────────

const PURPOSE = { research: "Ask about research", informational: "Learn about their work",
  internship: "Ask about an internship", mentorship: "Ask for mentorship" };
const VOICE = { formal: "Formal", warm: "Warm", direct: "Direct", humble: "Humble" };
const BUDGET = { free: "Free only", under_500: "Under $500" };
const TRAVEL = { local: "Near you", online: "Online" };
const WHEN = { summer: "Summer", school_year: "During the school year" };
const EFFORT = { quick: "Quick to apply" };
const str = (v) => (typeof v === "string" ? v.trim() : "");

/** [label, text] rows for what will run, from the offer's `action`. The
 *  backend sends only the keys that are set, and Talon's defaults ("any",
 *  "anywhere") are left out here because they say nothing. */
function offerRows(agentId, a = {}) {
  const rows = [];
  const add = (label, text) => { if (text) rows.push([label, text]); };
  if (agentId === "outreach") {
    if (a.mode === "shortlist" || a.mode === "find") {
      add("", "Find people you could write to");
      add("Your goal", str(a.goal));
    } else {
      const who = str(a.name);
      add("", who ? `Write a draft to ${who}${str(a.organization) ? ` at ${str(a.organization)}` : ""}` : "Write a draft");
      add("Purpose", PURPOSE[a.purpose]);
      add("Tone", VOICE[a.voice]);
      add("Your note", str(a.note));
    }
  } else if (agentId === "finder") {
    add("", a.lane === "activity" ? "Look for programs and activities" : "Look for scholarships");
    add("What you want", str(a.want));
    add("Interests", list(a.interests).join(", "));
    add("State", str(a.state));
    add("Grade", Number.isInteger(a.grade) ? String(a.grade) : "");
    add("Cost", BUDGET[a.budget]);
    add("Where", TRAVEL[a.travel]);
    add("When", WHEN[a.when]);
    add("Effort", EFFORT[a.effort]);
    if (Number.isInteger(a.groups) && a.groups > 0) {
      add("", `Plus ${count(a.groups, "eligibility group", "eligibility groups")} you mentioned`);
    }
  } else if (agentId === "essay") {
    add("", "Read your record for areas to write about");
  }
  return rows;
}

const withOffer = (run, patch) => {
  // The token is single use; once the student has answered it is not kept.
  const { token: _used, ...offer } = run.offer || {};
  return { ...run, offer: { ...offer, ...patch } };
};

function errorCopy(o, agent) {
  const name = agent?.name || "The agent";
  return {
    title: `${name} couldn't finish this one`,
    detail: o.message || "Nothing was lost. You can try again from the Agents page.",
    action: agent?.id === "outreach" ? "Open your board" : `Open ${name}`,
  };
}

export default function ChatHandoffCard({ run: saved, isMobile = false, streaming = false, onRunChange }) {
  const ink = useAgentInk();
  const navigate = useNavigate();
  // The run as it streams after Start. It wins over the saved one until this
  // card goes away; the parent saves each step through onRunChange.
  const [live, setLive] = useState(null);
  const [problem, setProblem] = useState(null);   // { code, message } from a refused or broken Start
  const [, setTick] = useState(0);                // re-render when the offer expires
  const run = live || saved;
  const [watching, setWatching] = useState(() => !run?.outcome);   // open while it runs; a finished run from history starts folded
  const screenRef = useRef(null);
  const mounted = useRef(true);
  const busy = useRef(false);
  const report = useRef(onRunChange);
  report.current = onRunChange;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // When the agent finishes, the screen folds to its toggle so the next step is
  // in view, unless the student is working inside it, in which case it stays.
  const ended = !!run?.outcome;
  const pointerIn = useRef(false);       // the student's pointer is on the screen: they're looking at it
  useEffect(() => {
    if (ended && !pointerIn.current && !screenRef.current?.contains(document.activeElement)) setWatching(false);
  }, [ended]);
  const expiresAt = run?.offer?.state === "waiting" ? run.offer.expires_at : null;
  useEffect(() => {
    if (!Number.isFinite(expiresAt)) return undefined;
    const ms = expiresAt * 1000 - Date.now();
    if (ms <= 0) return undefined;
    const t = setTimeout(() => setTick((n) => n + 1), Math.min(ms + 500, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [expiresAt]);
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
  const board = agent?.route || "/agents";
  const openBoard = (e) => { e.preventDefault(); navigate(board); };
  const save = (next, final) => { try { report.current?.(next, { final }); } catch (e) { console.error(e); } };

  const offer = !outcome ? run.offer : null;
  const expired = offer?.state === "waiting" && offerExpired(offer);

  const start = async () => {
    if (busy.current || streaming || !offer?.token || offerExpired(offer)) return;
    busy.current = true;
    const token = offer.token;
    let current = withOffer(run, { state: "started" });
    setProblem(null);
    setLive(current);
    save(current, false);
    try {
      await startOffer(token, (evt) => {
        const next = foldAgentEvent(current, evt);
        if (!next) return;
        // foldAgentEvent starts over on an agent_offer; keep this one's state.
        current = next.offer ? next : { ...next, offer: current.offer };
        if (mounted.current) setLive(current);
        if (current.outcome) save(current, true);
      });
      // The stream closed with no ending: it may still be running server-side.
      if (!current.outcome && mounted.current) setProblem({ code: "lost", message: "" });
    } catch (err) {
      if (err instanceof OfferError && err.code !== "already_started") {
        // Refused before anything ran. Signed out: Start again once signed in.
        // Anything else (expired, no longer available) needs a new ask in chat.
        current = err.status === 401 ? { ...current, offer: { ...current.offer, state: "waiting", token } }
          : withOffer(current, { state: "failed", error: err.message });
        save(current, true);
      }
      // already_started, or the connection dropped: it may well be running, so
      // the saved state stays "started" and the card points at the board.
      if (mounted.current) {
        setLive(current);
        setProblem({ code: err instanceof OfferError ? err.code : "lost", message: err?.message || "" });
      }
    } finally {
      busy.current = false;
    }
  };
  const decline = () => {
    if (busy.current || streaming || !offer) return;
    busy.current = true;
    const next = withOffer(run, { state: "declined" });
    setLive(next);
    save(next, true);
    busy.current = false;
  };

  // What shows instead of the run while there's no outcome yet.
  let gate = null;
  if (offer) {
    const state = offer.state;
    const running = !!live && state === "started" && !problem;
    if (running && !lines.length && !shots.length) {
      gate = <p style={quietLine}>{name} is starting.</p>;
    } else if (state === "waiting") {
      gate = (
        <OfferCard ink={ink} name={name} mascot={mascot} rows={offerRows(agent?.id, offer.action)} cost={offer.cost}
          expired={expired} disabled={streaming} problem={problem?.message} onStart={start} onDecline={decline} />
      );
    } else if (state === "declined") {
      gate = <p style={quietLine}>Not started. Ask in chat if you change your mind.</p>;
    } else if (state === "failed") {
      gate = <p style={quietLine}>{offer.error || "That couldn't start."} Ask in chat again.</p>;
    } else if (state === "started" && !running) {
      const already = problem?.code === "already_started";
      gate = (
        <StatusLine mascot={mascot} title={already ? "Already started" : "Started"}
          detail={already ? `${name} is already on this one. See how it's going on the board.`
            : `${name} is working on this. What it finds lands on the board.`}
          href={board} onOpen={openBoard} action={`Open ${name}`} ink={ink} />
      );
    }
  }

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
      {/* Always mounted, so a change of state (started, not started, already started) is announced. */}
      <div role="status" aria-live="polite" style={{ display: gate ? "block" : "contents" }}>{gate}</div>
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

const quietLine = { margin: 0, fontSize: "0.95rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.45 };

function OfferCard({ ink, name, mascot, rows, cost, expired, disabled, problem, onStart, onDecline }) {
  return (
    <div style={{ display: "flex", gap: 12, alignItems: "flex-start", background: WHITE,
      border: `1px solid ${ink.ring}`, borderRadius: RADIUS.card, padding: "14px 16px" }}>
      <span aria-hidden="true" style={{ flexShrink: 0 }}>
        <Mascot agent={mascot} state="idle" size={40} title="" />
      </span>
      <div style={{ minWidth: 0, flex: 1 }}>
        <p style={{ margin: 0, fontSize: "1rem", fontWeight: 800, color: TEXT, lineHeight: 1.4 }}>
          {expired ? `This ${name} offer has expired` : `${name} is ready when you are`}
        </p>
        {expired ? (
          <p style={{ ...quietLine, marginTop: 4 }}>Nothing ran. Ask in chat again if you still want it.</p>
        ) : (
          <>
            {rows.length > 0 && (
              <ul style={{ margin: "6px 0 0", padding: 0, listStyle: "none", display: "grid", gap: 4 }}>
                {rows.map(([label, text], i) => (
                  <li key={i} style={{ fontSize: "0.95rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.45,
                    overflowWrap: "anywhere" }}>
                    {label ? <><span style={{ color: TEXT, fontWeight: 700 }}>{label}:</span> {text}</> : text}
                  </li>
                ))}
              </ul>
            )}
            {cost && (
              <p style={{ margin: "8px 0 0", fontSize: "0.95rem", fontWeight: 700, color: TEXT, lineHeight: 1.45 }}>
                Uses {cost}.
              </p>
            )}
            {problem && (
              <p role="alert" style={{ margin: "8px 0 0", fontSize: "0.95rem", fontWeight: 700, color: TEXT, lineHeight: 1.45 }}>
                {problem}
              </p>
            )}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
              <Button kind="primary" onClick={onStart} disabled={disabled} aria-label={`Start ${name}`}>Start</Button>
              <Button kind="quiet" onClick={onDecline} disabled={disabled} aria-label={`Not now, ${name}`}>Not now</Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function StatusLine({ mascot, title, detail, href, onOpen, action, ink }) {
  return (
    <div style={{ display: "flex", gap: 12, alignItems: "flex-start", background: WHITE,
      border: `1px solid ${BORDER}`, borderRadius: RADIUS.card, padding: "14px 16px" }}>
      <span aria-hidden="true" style={{ flexShrink: 0 }}>
        <Mascot agent={mascot} state="idle" size={40} title="" />
      </span>
      <div style={{ minWidth: 0, flex: 1 }}>
        <p style={{ margin: 0, fontSize: "1rem", fontWeight: 800, color: TEXT, lineHeight: 1.4 }}>{title}</p>
        <p style={{ ...quietLine, margin: "4px 0 10px" }}>{detail}</p>
        <a href={href} onClick={onOpen} className={FOCUS_CLASS} style={{ display: "inline-flex", alignItems: "center",
          minHeight: 44, padding: "10px 18px", boxSizing: "border-box", borderRadius: RADIUS.control, textDecoration: "none",
          background: ink.button.bg, color: ink.button.fg, fontSize: "1rem", fontWeight: 700 }}>
          {action}
        </a>
      </div>
    </div>
  );
}
