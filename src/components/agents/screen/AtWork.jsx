import { useEffect, useId, useMemo, useRef, useState } from "react";
import Mascot from "../Mascot.jsx";
import AgentScreen from "./AgentScreen.jsx";
import { PixelStamp } from "../../ui/PixelIcons.jsx";
import { Button, SR_ONLY } from "../../ui/kit.jsx";
import {
  BORDER, FOCUS_CLASS, RADIUS, SANS, TEXT, TEXT_FAINT, TEXT_MID, TEXT_MUTED, WHITE, useAgentInk,
} from "../../ui/tokens.js";
import { PULSE_CLASS } from "../outreach/flowUi.jsx";

// An agent at work, the one layout every agent uses while it runs (Talon's
// find, Quill's review, Poise's read of a mock), so they cannot drift apart:
//
//   the scene      the agent's own world (a slot): a full band on wide
//                  screens while it works, a short one on a phone and, once
//                  done, at every width (the outcome leads; the finished pose
//                  and the end beat stay)
//   Now            the step in hand, in its own strip; "Done" once it ends
//   the screen     AgentScreen: what the agent really looked at
//   Done so far    each finished step as a stamp, in the order it finished;
//                  folded behind "Steps <name> took (n)" once it is over
//   the footer     while running, what leaving or carrying on means;
//                  once done, the next thing to do (a primary action)
//
// Every label is the server's (the progress events, merged by mergeProgress).
// The agent's flavour line is its first line only (what it is about to do),
// shown only until the first progress line arrives: it never rotates on a
// timer, so it can never claim work that has not happened yet. After that
// the page says only what has happened.
//
// The ending: the scene's mascot changes to its finished pose with a small
// check that lands beside it, the strip says the outcome (each agent writes
// its own done line from what it found), and focus moves to the primary
// action, but only when it was inside this region or nowhere (never out of
// a field the student is typing in).
//
// Said once, in one place each: the Now strip and the screen's own status
// line are what a sighted student reads; one polite status region (here)
// says each new step and each step that did not work as it arrives, and the
// ending once. Nothing else repeats them.
//
// The mascot rule, at every width: the scene holds the mascot, so the
// screen shows none of its own (neither in its title bar nor on its empty
// panel). Only an agent with no scene gets the title-bar mascot on a phone.
//
// The outcome is a heading (`headingLevel`, 2 by default; 3 under a host's
// own h2), so a screen reader can jump straight to it.

const EMPTY = [];

const AT_WORK_CSS = `
@keyframes aw-land { from { transform: scale(0.85); opacity: 0; } to { transform: none; opacity: 1; } }
@keyframes aw-bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-3px); } }
@keyframes aw-pop { 0% { transform: scale(0); opacity: 0; } 70% { transform: scale(1.15); opacity: 1; } 100% { transform: none; opacity: 1; } }
.aw-stamp { animation: aw-land 0.25s ease-out; }
.aw-bob { animation: aw-bob 3.8s ease-in-out infinite; }
.aw-pop { animation: aw-pop 0.35s ease-out 0.15s both; }
/* A finished scene settles: its ambient loops (AgentScene's ag-scene-* twinkles
   and drifts) hold where they are, so the finished pose is the calm end beat. */
.aw-settled [class*="ag-scene-"] { animation-play-state: paused; }
@media (prefers-reduced-motion: reduce) { .aw-stamp, .aw-bob, .aw-pop { animation: none; } }
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-agent-at-work]")) {
  const el = document.createElement("style");
  el.dataset.agentAtWork = "";
  el.textContent = AT_WORK_CSS;
  document.head.appendChild(el);
}

/** The class for a mascot's gentle idle bob (still under reduced motion). */
export const BOB_CLASS = "aw-bob";

// The same small cross the checklist uses for a step that did not work.
const CROSS = "M1 1h1v1H1zM6 1h1v1H6zM2 2h1v1H2zM5 2h1v1H5zM3 3h2v2H3zM2 5h1v1H2zM5 5h1v1H5zM1 6h1v1H1zM6 6h1v1H6z";

const SAY = { active: "Now: ", done: "Done: ", failed: "Didn't work: " };

/** The finished lines (done or failed) in the order they finished. A line
 *  already finished when this mounts keeps its place in the list. */
export function useFinished(lines) {
  const known = useRef([]);
  const finished = useMemo(() => {
    const byId = new Map(lines.map((l) => [l.id, l]));
    const ids = known.current.filter((id) => byId.has(id) && byId.get(id).status !== "active");
    for (const l of lines) if (l.status !== "active" && !ids.includes(l.id)) ids.push(l.id);
    return ids.map((id) => byId.get(id));
  }, [lines]);
  useEffect(() => { known.current = finished.map((l) => l.id); }, [finished]);
  return finished;
}

/** What the status region says: `start` first (when given), then each line
 *  the first time it appears, and a line the moment it fails. Without
 *  `start`, whatever is there on the first look is not news. `n` changes
 *  every time, so the same words twice are still said twice. */
export function useStepAnnouncer(lines, start = "") {
  const seen = useRef(null);
  const [said, setSaid] = useState({ text: start, n: 0 });
  useEffect(() => {
    const before = seen.current;
    seen.current = new Map(lines.map((l) => [l.id, l.status]));
    if (!before && !start) return;
    const was = before || new Map();
    const parts = [];
    for (const l of lines) {
      const prev = was.get(l.id);
      if (prev === undefined) parts.push(`${SAY[l.status] || SAY.active}${l.label}`);
      else if (prev !== "failed" && l.status === "failed") parts.push(`${SAY.failed}${l.label}`);
    }
    if (parts.length) setSaid((s) => ({ text: parts.join(". "), n: s.n + 1 }));
  }, [lines, start]);
  return said;
}

/** One finished step. Done: the accent's softest tint with a check. Didn't
 *  work: white with the border's edge and a small cross, never red. */
export function Stamp({ line, ink }) {
  const failed = line.status === "failed";
  return (
    <li className="aw-stamp" style={{ display: "flex", alignItems: "flex-start", gap: 6, minWidth: 0,
      boxSizing: "border-box", padding: "6px 10px 6px 8px", borderRadius: RADIUS.control, fontSize: "0.9rem",
      lineHeight: 1.4, fontWeight: 600, color: failed ? TEXT_MUTED : TEXT_MID,
      background: failed ? WHITE : ink.softer, boxShadow: `inset 0 0 0 1px ${failed ? BORDER : ink.soft}` }}>
      <span aria-hidden="true" style={{ display: "flex", marginTop: 2, color: failed ? TEXT_FAINT : ink.text }}>
        {failed ? (
          <svg width="16" height="16" viewBox="0 0 8 8" shapeRendering="crispEdges" focusable="false" style={{ display: "block" }}>
            <path d={CROSS} fill="currentColor" />
          </svg>
        ) : (
          <PixelStamp kind="check" size={16} />
        )}
      </span>
      <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
        <span style={SR_ONLY}>{failed ? SAY.failed : SAY.done}</span>{line.label}
      </span>
    </li>
  );
}

/** The end beat: a small check in a white disc that lands beside the
 *  mascot when the run is done (it simply appears under reduced motion).
 *  Positioned by the caller. Decoration only. */
export function EndStamp({ style }) {
  const ink = useAgentInk();
  return (
    <span aria-hidden="true" className="aw-pop" style={{ position: "absolute", display: "flex", alignItems: "center",
      justifyContent: "center", width: 28, height: 28, borderRadius: RADIUS.pill, background: WHITE, color: ink.text,
      boxShadow: `0 0 0 2px ${ink.soft}`, ...style }}>
      <PixelStamp kind="check" size={16} />
    </span>
  );
}

/** A scene band drawn from an agent's scene (`{ sky, ground, Decor }`, as
 *  NIGHT_SCENE and MARSH_SCENE export), with the mascot on it bobbing gently.
 *  Once done, its ambient loops pause (aw-settled).
 *  `compact`: the short phone band (the scene's phone ground and props, at
 *  3px a pixel); the caller passes the smaller `height`, `size` and `left`.
 *  `left`: where the mascot stands, any CSS length; `center` centres it there.
 *  `flip`: face the other way. `running`: the working pose (`state`) while
 *  true; once false the finished pose (`doneState`) and the end stamp.
 *  Decoration only. */
export function SceneBand({ scene, agent, running = true, state = "thinking", doneState = "delivering", size = 96,
  height = 150, left = "50%", flip = false, center = false, compact = false }) {
  const { sky, ground, Decor } = scene;
  const groundH = compact ? (ground.mobileH || ground.h) : ground.h;
  return (
    <div aria-hidden="true" className={running ? undefined : "aw-settled"} style={{ position: "relative", height,
      overflow: "hidden", boxSizing: "border-box", borderRadius: RADIUS.card, background: sky }}>
      <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: groundH, boxSizing: "border-box",
        background: `linear-gradient(${ground.top} 0 4px, ${ground.color} 4px)` }} />
      <Decor px={compact ? 3 : 4} groundH={groundH} isMobile={compact} />
      <div style={{ position: "absolute", left, bottom: groundH - 4, width: size, height: size,
        transform: center ? "translateX(-50%)" : undefined }}>
        {/* The flip and the bob on separate elements: both set transform, and
            on one element the bob's keyframes would undo the flip while it runs. */}
        <div style={{ transform: flip ? "scaleX(-1)" : undefined }}>
          <div className={running ? BOB_CLASS : undefined}>
            <Mascot agent={agent} state={running ? state : doneState} size={size} title="" />
          </div>
        </div>
        {!running && <EndStamp style={compact ? { top: 4, right: -20 } : { top: 6, right: -18 }} />}
      </div>
    </div>
  );
}

/** The finished steps. While running, under "Done so far"; once the run is
 *  over, folded behind "Steps (n)" so they do not stack into a tall column. */
function Steps({ finished, running, ink, isMobile, name, level }) {
  const Heading = `h${Math.min(6, level + 1)}`;
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (!finished.length) return null;
  const list = (
    <ul id={listId} style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6, minWidth: 0,
      gridTemplateColumns: "minmax(0, 1fr)" }}>
      {finished.map((l) => <Stamp key={l.id} line={l} ink={ink} />)}
    </ul>
  );
  if (running) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
        <Heading style={{ margin: 0, fontFamily: SANS, fontSize: "0.9rem", fontWeight: 800, color: TEXT_MUTED,
          letterSpacing: "0.02em" }}>
          Done so far
        </Heading>
        {list}
      </div>
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
      <button type="button" className={FOCUS_CLASS} aria-expanded={open} aria-controls={listId}
        onClick={() => setOpen((v) => !v)}
        style={{ alignSelf: "flex-start", display: "inline-flex", alignItems: "center", gap: 8, minHeight: 44,
          padding: "0 12px 0 8px", margin: "0 0 0 -8px", border: "none", background: "transparent", cursor: "pointer",
          borderRadius: RADIUS.control, fontFamily: SANS, fontSize: "0.95rem", fontWeight: 800, color: TEXT_MID }}>
        {/* Plus to open, minus to close: a chevron turned down read as a check beside the stamps. */}
        <span aria-hidden="true" style={{ display: "inline-flex", color: ink.text }}>
          <svg width="16" height="16" viewBox="0 0 6 6" shapeRendering="crispEdges" focusable="false">
            <path d={open ? "M0 2h6v2H0z" : "M2 0h2v2h2v2H4v2H2V4H0V2h2z"} fill="currentColor" />
          </svg>
        </span>
        Steps {name} took ({finished.length})
      </button>
      {open && list}
    </div>
  );
}

/**
 * agent, name:  the agent's key ("talon", "quill", "poise") and its name
 * lines, shots: the merged progress lines and the screen's tabs
 * running:      still working. Once false: the "Done" strip, the steps folded,
 *               the footer gone, and the actions shown
 * isMobile:     no scene, and the mascot in the screen's title bar
 * scene:        the agent's scene, at every width (see below)
 * sayings:      the agent's flavour lines; the first is shown, only until
 *               the first progress line arrives
 * scene:        a node, or a function (running, compact) => node, so the
 *               scene can change to its finished pose and draw its short
 *               band (on a phone, and at every width once done)
 * headingLevel: the outcome's heading level (2; 3 under a host's own h2)
 * idle:         what the empty screen says
 * movingOn:     the strip after a step that did not work
 * doneText:     the strip once done
 * startSaid, doneSaid: what the status region says first, and at the end
 * endOn:        the tab kind the screen lands on once done ("review"), unless
 *               the student picked a tab
 * footer:       while running, a note on leaving or carrying on
 * primary, secondary: { label, onClick } buttons. The primary shows only once
 *               done, and takes focus then if focus was in here or nowhere;
 *               the secondary (a way out) always
 */
export default function AtWork({
  agent, name, lines, shots, running = true, isMobile = false, scene = null, sayings = EMPTY, idle,
  movingOn, doneText, startSaid = "", doneSaid, footer = null, primary = null, secondary = null, endOn = null,
  headingLevel = 2,
}) {
  const ink = useAgentInk();
  const list = Array.isArray(lines) ? lines : EMPTY;
  const tabs = Array.isArray(shots) ? shots : EMPTY;

  const flavour = useMemo(() => (Array.isArray(sayings) ? sayings : EMPTY)
    .filter((l) => typeof l === "string" && l), [sayings]);
  const quiet = !running || list.length > 0;   // something has happened: no more flavour
  const saying = flavour[0] || "";

  const finished = useFinished(list);
  const stepSaid = useStepAnnouncer(list, startSaid);
  const ending = doneSaid ?? doneText;
  // The end of the run is news too, said once: the announcer otherwise keeps its last step.
  const said = running || !ending ? stepSaid : { text: ending, n: stepSaid.n + 1 };

  const active = list.filter((l) => l.status === "active");
  const now = active[active.length - 1] || null;
  const also = active.slice(0, -1);
  const last = finished[finished.length - 1];
  const nowLabel = !running ? (doneText || "Done")
    : now ? (now.label || "Working on it")
    : !last ? "Getting started"
    : last.status === "failed" ? (movingOn || `That step didn't work, so ${name} is moving on`)
    : `${name} is on to the next part`;   // between steps: never "Now" beside a finished step

  // While the flavour line shows, the strip and the line keep one height so
  // nothing below jumps when it goes. Once it is gone, so is the room for it.
  const showFlavour = !quiet && saying;
  const holdRoom = running && tabs.length === 0 && !!showFlavour;
  const level = Math.min(6, Math.max(2, headingLevel));
  const Line = running ? "p" : `h${level}`;   // the outcome is a heading; a step in hand is not
  const showScreen = running || tabs.length > 0;
  const showPrimary = !running && primary;

  // The run just ended: hand focus to the next thing to do, unless the
  // student is somewhere else (a field, another control) on purpose.
  const rootRef = useRef(null);
  const actionsRef = useRef(null);
  const wasRunning = useRef(running);
  useEffect(() => {
    const ended = wasRunning.current && !running;
    wasRunning.current = running;
    if (!ended || !showPrimary) return;
    const at = typeof document !== "undefined" ? document.activeElement : null;
    const free = !at || at === document.body || rootRef.current?.contains(at);
    // preventScroll: on a phone the button can be a screen or two below, and
    // jumping there would pull the student away from the outcome above it.
    // The status region says the run is done; the focus waits on the button.
    if (free) actionsRef.current?.querySelector("button")?.focus?.({ preventScroll: true });
  }, [running, showPrimary]);

  return (
    <div ref={rootRef} style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0, fontFamily: SANS }}>
      {/* Once done the scene steps back to its short band at every width, so the outcome and the notes lead. */}
      {typeof scene === "function" ? scene(running, isMobile || !running) : scene}

      <section aria-label={`What ${name} is doing`} style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0,
          minHeight: holdRoom ? (isMobile ? 112 : 84) : undefined }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 10, padding: "12px 14px", minWidth: 0,
            boxSizing: "border-box", background: ink.softer, border: `1px solid ${ink.soft}`, borderRadius: RADIUS.control }}>
            <span className={running && tabs.length === 0 ? PULSE_CLASS : undefined} aria-hidden="true"
              style={{ display: "flex", marginTop: 4, color: ink.onSoft }}>
              <PixelStamp kind={running ? "sparkle" : "check"} size={16} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <Line style={{ margin: 0, fontFamily: SANS, fontSize: "1.05rem", fontWeight: 700, lineHeight: 1.45,
                color: TEXT, letterSpacing: "normal", overflowWrap: "anywhere" }}>
                <span aria-hidden="true" style={{ display: "inline-block", marginRight: 8, padding: "1px 8px", verticalAlign: 1,
                  background: ink.button.bg, color: ink.button.fg, fontSize: "0.9rem", fontWeight: 800, lineHeight: 1.4,
                  letterSpacing: "0.06em", textTransform: "uppercase", borderRadius: RADIUS.pill }}>
                  {running ? "Now" : "Done"}
                </span>
                {/* Spoken: "Now: <step>" while it works; once done, the heading is the sentence alone. */}
                {running && <span style={SR_ONLY}>Now: </span>}
                {nowLabel}
              </Line>
              {/* Work running side by side; with a screen it shows there as tabs instead. */}
              {running && also.length > 0 && tabs.length === 0 && (
                <ul style={{ listStyle: "none", margin: "4px 0 0", padding: 0, display: "grid", gap: 2 }}>
                  {also.map((l) => (
                    <li key={l.id} style={{ fontSize: "0.95rem", fontWeight: 600, lineHeight: 1.45, color: TEXT_MID,
                      overflowWrap: "anywhere" }}>
                      <span style={SR_ONLY}>Also working on: </span>{l.label}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          {holdRoom && showFlavour && (
            <p aria-hidden="true" style={{ margin: 0, fontSize: "0.95rem", fontWeight: 600, lineHeight: 1.5, color: TEXT_MUTED }}>
              {name}: &ldquo;{saying}&rdquo;
            </p>
          )}
        </div>

        {showScreen && (
          <AgentScreen shots={tabs} agent={agent} running={running} isMobile={isMobile} mascot={isMobile && !scene}
            sceneMascot={!!scene} endOn={endOn} idle={idle} />
        )}

        <Steps finished={finished} running={running} ink={ink} isMobile={isMobile} name={name} level={level} />
      </section>

      <p role="status" aria-live="polite" style={SR_ONLY}>
        {said.text && <span key={said.n}>{said.text}</span>}
      </p>

      {running && footer && (
        <p style={{ margin: 0, fontSize: "0.95rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.55 }}>{footer}</p>
      )}
      {(showPrimary || secondary) && (
        <div ref={actionsRef} style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          {showPrimary && <Button kind="primary" onClick={primary.onClick}>{primary.label}</Button>}
          {secondary && <Button kind="secondary" onClick={secondary.onClick}>{secondary.label}</Button>}
        </div>
      )}
    </div>
  );
}
