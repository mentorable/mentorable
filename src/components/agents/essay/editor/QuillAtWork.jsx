import { useEffect, useMemo, useRef, useState } from "react";
import Mascot from "../../Mascot.jsx";
import AgentScreen from "../../screen/AgentScreen.jsx";
import { PixelStamp } from "../../PixelIcons.jsx";
import { RADIUS, SANS, TEXT, TEXT_FAINT, TEXT_MID, TEXT_MUTED, WHITE, useAgentInk } from "../../agentUi.js";
import { PULSE_CLASS, SR_ONLY } from "../../outreach/flowUi.jsx";
import { NIGHT_SCENE } from "../home/NightScene.jsx";
import { QUILL_LINES } from "../../../../lib/agents/registry.js";
import { QUILL } from "./editorUi.js";

// While Quill reads a draft: the night desk. The same pieces as TalonAtWork
// (finder/TalonAtWork.jsx), so every agent at work reads the same way: Quill
// at its desk under the lamp, the step in hand in its own "Now" strip, Quill's
// screen (the draft as it read it, then the notes that held up), and each
// finished step as a stamp under "Done so far", in the order it finished.
// Every label is the server's (the progress events, merged by mergeProgress);
// Quill's line under the strip rotates on a timer and is flavour only.
//
// Nothing here changes the essay: the screen shows the snapshot Quill was
// asked to read, read-only, and the textarea below stays the student's.
//
// Screen readers: the strip and the stamps together are the whole list, each
// line prefixed with what state it is in, and one polite status region says
// that Quill started and then each new step (and each step that did not
// work) as it arrives, never the whole list again.

const EVERY_MS = 4500;
const EMPTY = [];
const STARTED = "Quill is reading your draft. This can take a minute or so.";

// Quill bobs on its perch, slowly; the lamp's glow breathes. Under reduced
// motion both hold still. The new-stamp pop is the same deal.
const DESK_CSS = `
@keyframes qw-bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-3px); } }
@keyframes qw-glow { 0%, 100% { opacity: 0.85; } 50% { opacity: 1; } }
@keyframes qw-land { from { transform: scale(0.85); opacity: 0; } to { transform: none; opacity: 1; } }
.qw-bob { animation: qw-bob 3.8s ease-in-out infinite; }
.qw-glow { animation: qw-glow 5s ease-in-out infinite; }
.qw-stamp { animation: qw-land 0.25s ease-out; }
@media (prefers-reduced-motion: reduce) {
  .qw-bob, .qw-glow, .qw-stamp { animation: none; }
}
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-quill-desk]")) {
  const el = document.createElement("style");
  el.dataset.quillDesk = "";
  el.textContent = DESK_CSS;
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

/** What the status region says: that Quill started, then each line the
 *  first time it appears, and a line the moment it fails. `n` changes every
 *  time, so the same words twice are still said twice. */
function useStepAnnouncer(lines) {
  const seen = useRef(null);
  const [said, setSaid] = useState({ text: STARTED, n: 0 });
  useEffect(() => {
    const before = seen.current || new Map();
    seen.current = new Map(lines.map((l) => [l.id, l.status]));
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

/** The night desk at work: the sky, the lamp, the books and the pen of the
 *  essay home's band (NightScene), smaller, with Quill perched beside the pen. */
function Desk() {
  const { sky, ground, Decor } = NIGHT_SCENE;
  const height = 150;
  const groundH = ground.h;
  const size = 96;   // whole-number art: 3x the 32px sprite
  return (
    <div aria-hidden="true" style={{ position: "relative", height, overflow: "hidden", boxSizing: "border-box",
      borderRadius: RADIUS.card, background: sky }}>
      <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: groundH, boxSizing: "border-box",
        background: ground.color, borderTop: `4px solid ${ground.top}` }} />
      <div className="qw-glow" style={{ position: "absolute", inset: 0 }}>
        <Decor px={4} groundH={groundH} isMobile={false} />
      </div>
      <div className="qw-bob" style={{ position: "absolute", left: 280, bottom: groundH - 4, width: size, height: size }}>
        <Mascot agent={QUILL} state="thinking" size={size} title="" />
      </div>
    </div>
  );
}

function Stamp({ line, ink }) {
  const failed = line.status === "failed";
  return (
    <li className="qw-stamp" style={{ display: "inline-flex", alignItems: "flex-start", gap: 6, maxWidth: "100%",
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

/** lines: the merged progress lines. shots: Quill's screen, from mergeScreen.
 *  isMobile: no desk on a phone (the screen holds Quill's work there). */
export default function QuillAtWork({ lines, shots = EMPTY, isMobile = false }) {
  const ink = useAgentInk();
  const list = Array.isArray(lines) ? lines : EMPTY;
  const tabs = Array.isArray(shots) ? shots : EMPTY;

  const sayings = Array.isArray(QUILL_LINES.reviewing) && QUILL_LINES.reviewing.length
    ? QUILL_LINES.reviewing : EMPTY;
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (sayings.length < 2) return undefined;
    const t = setInterval(() => setAt((i) => (i + 1) % sayings.length), EVERY_MS);
    return () => clearInterval(t);
  }, [sayings]);
  const saying = sayings[at % Math.max(1, sayings.length)] || "";

  const finished = useFinished(list);
  const said = useStepAnnouncer(list);

  const active = list.filter((l) => l.status === "active");
  const now = active[active.length - 1] || null;
  const last = finished[finished.length - 1];
  const nowLabel = now ? (now.label || "Reading")
    : list.length === 0 ? "Getting started"
    : last?.status === "failed" ? "That step didn't work"
    : "Lining up the next step";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0, fontFamily: SANS }}>
      {!isMobile && <Desk />}

      <section aria-label="What Quill is doing" style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
        {/* Always mounted and one size, so nothing below it moves as steps come and go. */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0, minHeight: isMobile ? 112 : 84 }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 10, padding: "12px 14px", minWidth: 0,
            minHeight: 50, boxSizing: "border-box",
            background: ink.softer, border: `1px solid ${ink.soft}`, borderRadius: RADIUS.control }}>
            <span className={tabs.length ? undefined : PULSE_CLASS} aria-hidden="true"
              style={{ display: "flex", marginTop: 4, color: ink.onSoft }}>
              <PixelStamp kind="sparkle" size={16} />
            </span>
            <p style={{ flex: 1, minWidth: 0, margin: 0, fontSize: "1.05rem", fontWeight: 700, lineHeight: 1.45, color: TEXT,
              overflowWrap: "anywhere" }}>
              <span style={{ display: "inline-block", marginRight: 8, padding: "1px 7px", verticalAlign: 1,
                background: ink.button.bg, color: ink.button.fg, fontSize: "0.9rem", fontWeight: 800, lineHeight: 1.4,
                letterSpacing: "0.06em", textTransform: "uppercase", borderRadius: 6 }}>
                Now
              </span>
              <span style={SR_ONLY}>: </span>
              {nowLabel}
            </p>
          </div>
          {saying && tabs.length === 0 && (
            <p style={{ margin: 0, fontSize: "0.95rem", fontWeight: 600, lineHeight: 1.5, color: TEXT_MUTED }}>
              Quill: &ldquo;{saying}&rdquo;
            </p>
          )}
        </div>

        <AgentScreen shots={tabs} agent="quill" running isMobile={isMobile} mascot={isMobile}
          idle="Your draft opens here as Quill reads it, then the notes that held up." />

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

      <p style={{ margin: 0, fontSize: "0.93rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.5 }}>
        This can take a minute or so. You can keep writing: Quill reads the words you had when you asked.
      </p>
    </div>
  );
}
