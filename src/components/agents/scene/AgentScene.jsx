import Mascot, { mascotFit } from "../Mascot.jsx";
import { SpeechBubble, TAIL_AT, TIP } from "../../ui/SpeechBubble.jsx";
import { ArrowGlyph } from "../../ui/Icons.jsx";
import { getAgent } from "../../../lib/agents/registry.js";
import { FOCUS_CLASS, SANS, TEXT_MUTED, useAgentInk } from "../../ui/tokens.js";

// The top of an agent's page, the same as every other page's: the way back,
// the title, and the agent standing at the right with what it says in a
// bubble beside it. The mascot is the only art; everything else is plain. On
// a phone the bubble has no room, so the page shows the line under the header.

const MASCOT = 128;
const MASCOT_PHONE = 88;

/**
 * title: the page's h1. onBack(): the "Agents" button. agent / state: the
 * mascot and its pose. says: its line. The agent stands in the header only
 * while it has a line to say; a page that shows the agent itself (an empty
 * board, an error) passes none, so it is never on screen twice. On a wide
 * screen the line is in a bubble beside the agent; on a phone it is under the
 * header, its tail aimed at the agent. isMobile: the phone layout. flip: turn
 * the mascot to face the bubble (the art faces right, and the bubble is on its
 * left).
 */
export default function AgentScene({ title, onBack, agent, state = "idle", says = null, isMobile = false, flip = true }) {
  const ink = useAgentInk();
  const size = isMobile ? MASCOT_PHONE : MASCOT;
  const fit = mascotFit(size, agent);
  const name = getAgent(agent)?.name || "The agent";
  // The tail's tip lines up with the beak: the beak's row, less the tail's own
  // offset into the bubble, never above the first corner.
  const beakY = fit.top + fit.beakRow * fit.scale;
  const tailAt = Math.max(TAIL_AT, Math.round(beakY - TIP));
  const speaking = !!says;

  return (
    <header style={{ margin: isMobile ? "0 0 1rem" : "0 0 1.6rem", fontFamily: SANS }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: isMobile ? 12 : 32 }}>
        <div style={{ minWidth: 0, flex: "1 1 auto" }}>
          <button type="button" className={FOCUS_CLASS} onClick={onBack}
            style={{ minHeight: 44, display: "inline-flex", alignItems: "center", gap: 8, margin: "0 0 2px -10px", padding: "0 10px",
              border: "none", background: "none", borderRadius: 10, cursor: "pointer", fontFamily: SANS, fontSize: "1rem",
              fontWeight: 700, color: TEXT_MUTED }}>
            <ArrowGlyph size={16} style={{ transform: "scaleX(-1)" }} />
            Agents
          </button>
          <h1 style={{ margin: 0, fontFamily: SANS, fontWeight: 800, fontSize: isMobile ? "2.1rem" : "2.5rem", color: ink.title,
            letterSpacing: "-0.03em", lineHeight: 1.1 }}>
            {title}
          </h1>
        </div>

        {speaking && (
          <div style={{ display: "flex", alignItems: "flex-start", gap: 18, flex: "0 1 auto", minWidth: 0 }}>
            {!isMobile && (
              <div style={{ width: "min(440px, 38vw)", marginTop: Math.max(0, Math.round(beakY - tailAt - TIP)) }}>
                <SpeechBubble side="right" tailAt={tailAt} name={name}>{says}</SpeechBubble>
              </div>
            )}
            <Mascot agent={agent} state={state} size={size} title="" style={flip ? { transform: "scaleX(-1)" } : undefined} />
          </div>
        )}
      </div>

      {speaking && isMobile && (
        <div style={{ marginTop: 14 }}>
          <SpeechBubble side="top" tailAt={`calc(100% - ${size / 2 + TIP}px)`} name={name}>{says}</SpeechBubble>
        </div>
      )}
    </header>
  );
}
