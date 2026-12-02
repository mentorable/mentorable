import { useEffect, useMemo, useRef, useState } from "react";
import AgentScreen from "../screen/AgentScreen.jsx";
import { PixelStamp } from "../PixelIcons.jsx";
import { RADIUS, SANS, TEXT, TEXT_FAINT, TEXT_MID, TEXT_MUTED, WHITE, useAgentInk } from "../agentUi.js";
import { Button, PULSE_CLASS, SR_ONLY } from "../outreach/flowUi.jsx";
import { POISE_LINES } from "../../../lib/agents/registry.js";
import { CallRoomStrip } from "./CallStage.jsx";

// After a mock (and on a feedback retry): Poise reading the call, the way
// TalonAtWork shows a find. Poise stands in the same marsh as the call, the
// step in hand sits in its own "Now" strip, each finished step lands as a
// stamp under "Done so far" in the order it finished, and Poise's screen
// shows what it really read: the transcript as stored, the notes that held up
// against the student's words, the scores. Every label is the server's (the
// progress events, merged by mergeProgress); Poise's line under the strip
// rotates on a timer and is flavour only.
//
// Screen readers: the strip and the stamps together are the whole list, each
// line prefixed with what state it is in, and one polite status region says
// each new step (and each step that did not work) as it arrives, never the
// whole list again. Leaving is fine: Poise reads on the server, and the
// report lands on Poise's home page.
//
// A hand-off never reaches this view's content: the page replaces it with
// the hand-off panel and clears the lines and the screen.

const EVERY_MS = 4500;
const EMPTY = [];

const POP_CSS = `
@keyframes pw-land { from { transform: scale(0.85); opacity: 0; } to { transform: none; opacity: 1; } }
.pw-stamp { animation: pw-land 0.25s ease-out; }
@media (prefers-reduced-motion: reduce) { .pw-stamp { animation: none; } }
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-poise-work]")) {
  const el = document.createElement("style");
  el.dataset.poiseWork = "";
  el.textContent = POP_CSS;
  document.head.appendChild(el);
}

// The same small cross the checklist uses for a step that did not work.
const CROSS = "M1 1h1v1H1zM6 1h1v1H6zM2 2h1v1H2zM5 2h1v1H5zM3 3h2v2H3zM2 5h1v1H2zM5 5h1v1H5zM1 6h1v1H1zM6 6h1v1H6z";
const STAMP_BG = "#f3f1ee";      // a quiet paper tone for a finished step
const FAILED_EDGE = "#d6d1c9";   // a step that did not work: white with a grey edge, never red

const SAY = { active: "Now: ", done: "Done: ", failed: "Didn't work: " };

/** The finished lines (done or failed) in the order they finished. A line
 *  already finished when this mounts keeps its place in the list. */
function useFinished(lines) {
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

/** What the status region says: each line the first time it appears, and a
 *  line the moment it fails. `n` changes every time, so the same words twice
 *  are still said twice. */
function useStepAnnouncer(lines) {
  const seen = useRef(null);
  const [said, setSaid] = useState({ text: "", n: 0 });
  useEffect(() => {
    const before = seen.current;
    seen.current = new Map(lines.map((l) => [l.id, l.status]));
    if (!before) return;   // first look: whatever is here already is not news
    const parts = [];
    for (const l of lines) {
      const was = before.get(l.id);
      if (was === undefined) parts.push(`${SAY[l.status] || SAY.active}${l.label}`);
      else if (was !== "failed" && l.status === "failed") parts.push(`${SAY.failed}${l.label}`);
    }
    if (parts.length) setSaid((s) => ({ text: parts.join(". "), n: s.n + 1 }));
  }, [lines]);
  return said;
}

function Stamp({ line, ink }) {
  const failed = line.status === "failed";
  return (
    <li className="pw-stamp" style={{ display: "inline-flex", alignItems: "flex-start", gap: 6, maxWidth: "100%",
      boxSizing: "border-box", padding: "5px 10px 5px 8px", borderRadius: 6, fontSize: "0.9rem", lineHeight: 1.4,
      fontWeight: failed ? 600 : 700, color: failed ? TEXT_MUTED : TEXT_MID, background: failed ? WHITE : STAMP_BG,
      boxShadow: failed ? `inset 0 0 0 1.5px ${FAILED_EDGE}` : "none" }}>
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

/**
 * lines:   the merged progress lines (mergeProgress)
 * shots:   the screen's tabs (mergeScreen)
 * running: whether Poise is still reading
 * onLeave: back to Poise's home page (optional), with `leaveLabel` on the button
 * isMobile: a phone leaves the marsh out from the start, as Talon's sky does
 */
export default function PoiseAtWork({ lines, shots = [], running = true, onLeave, leaveLabel = "Back to Poise",
  isMobile = false }) {
  const ink = useAgentInk();
  const list = Array.isArray(lines) ? lines : EMPTY;
  const tabs = Array.isArray(shots) ? shots : EMPTY;

  const sayings = useMemo(() => [POISE_LINES?.ending, ...(Array.isArray(POISE_LINES?.scoring) ? POISE_LINES.scoring : [])]
    .filter((l) => typeof l === "string" && l), []);
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (sayings.length < 2) return undefined;
    const t = setInterval(() => setAt((i) => (i + 1) % sayings.length), EVERY_MS);
    return () => clearInterval(t);
  }, [sayings]);
  const saying = sayings[at % Math.max(1, sayings.length)] || "";

  const finished = useFinished(list);
  const stepSaid = useStepAnnouncer(list);
  // The end of the run is news too: the announcer otherwise keeps its last step.
  const said = running ? stepSaid : { text: "Poise finished reading. Everything it read is on its screen.", n: stepSaid.n + 1 };

  const active = list.filter((l) => l.status === "active");
  const now = active[active.length - 1] || null;
  const last = finished[finished.length - 1];
  const nowLabel = now ? (now.label || "Working on it")
    : list.length === 0 ? "Getting started"
    : last?.status === "failed" ? "That step didn't work, so Poise is moving on"
    : "Lining up the next step";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18, minWidth: 0, fontFamily: SANS }}>
      {/* The same marsh as the call. On a phone the screen below holds Poise's work, so it is left out from the start. */}
      {!isMobile && <CallRoomStrip style={{ marginBottom: 0 }} />}

      <section aria-label="What Poise is doing" style={{ display: "flex", flexDirection: "column", gap: 18, minWidth: 0 }}>
        {/* Always mounted and one size, so nothing below it moves as steps come and go or the run ends. */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0, minHeight: isMobile ? 136 : 84 }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 10, padding: "12px 14px", minWidth: 0,
            minHeight: isMobile ? 76 : 50, boxSizing: "border-box",
            background: ink.softer, border: `1px solid ${ink.soft}`, borderRadius: RADIUS.control }}>
            <span className={tabs.length || !running ? undefined : PULSE_CLASS} aria-hidden="true"
              style={{ display: "flex", marginTop: 4, color: ink.onSoft }}>
              <PixelStamp kind={running ? "sparkle" : "check"} size={16} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ margin: 0, fontSize: "1.05rem", fontWeight: 700, lineHeight: 1.45, color: TEXT,
                overflowWrap: "anywhere" }}>
                <span style={{ display: "inline-block", marginRight: 8, padding: "1px 7px", verticalAlign: 1,
                  background: ink.button.bg, color: ink.button.fg, fontSize: "0.9rem", fontWeight: 800, lineHeight: 1.4,
                  letterSpacing: "0.06em", textTransform: "uppercase", borderRadius: 6 }}>
                  {running ? "Now" : "Done"}
                </span>
                <span style={SR_ONLY}>: </span>
                {running ? nowLabel : "Poise finished reading. Everything it read is on its screen below."}
              </p>
            </div>
          </div>
          {saying && running && tabs.length === 0 && (
            <p style={{ margin: 0, fontSize: "0.95rem", fontWeight: 600, lineHeight: 1.5, color: TEXT_MUTED }}>
              Poise: &ldquo;{saying}&rdquo;
            </p>
          )}
        </div>

        <AgentScreen shots={tabs} agent="poise" running={running} isMobile={isMobile} />

        {finished.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
            <h3 style={{ margin: 0, fontFamily: SANS, fontSize: "0.9rem", fontWeight: 800, color: TEXT_MUTED,
              letterSpacing: "0.02em" }}>
              Done so far
            </h3>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexWrap: "wrap", gap: 6, minWidth: 0 }}>
              {finished.map((l) => <Stamp key={l.id} line={l} ink={ink} />)}
            </ul>
          </div>
        )}
      </section>

      <p role="status" aria-live="polite" style={SR_ONLY}>
        {said.text && <span key={said.n}>{said.text}</span>}
      </p>

      {running && <p style={{ margin: 0, fontSize: "0.95rem", color: TEXT_MUTED, lineHeight: 1.55 }}>
        This usually takes a minute or two. You can leave this page: Poise keeps reading, and your report lands on
        Poise&apos;s home page.
      </p>}
      {onLeave && (
        <div>
          <Button kind="secondary" onClick={onLeave}>{leaveLabel}</Button>
        </div>
      )}
    </div>
  );
}
