import { useCurrentFrame } from "remotion";
import { AGENTS } from "../../../../../src/lib/agents/registry.js";
import { BEAKER } from "../../../../../src/components/agents/sprites/beaker.js";
import { POISE } from "../../../../../src/components/agents/sprites/poise.js";
import { QUILL } from "../../../../../src/components/agents/sprites/quill.js";
import { TALON } from "../../../../../src/components/agents/sprites/talon.js";
import { useInk } from "../../../brand/brand.js";
import { PhoneFrame, SCREEN } from "../../../kit/PhoneFrame.jsx";
import { ArrowGlyph, BORDER, Insert, Mascot, Page, RADIUS, SANS, TEXT, TEXT_MID, TEXT_MUTED, WHITE, placeAt } from "./appKit.jsx";
import { glide } from "./motion.js";
import { Thumb } from "./Thumb.jsx";

// 5.8 s, under "That's where Mentorable's agents came in, AI helpers that
// each do one job." The Agents hub (pages/AgentsHubPage.jsx) as a phone shows
// it: the title and its line, then the four live agents one under another,
// each an AgentCard in its stacked layout (mascot idling on a soft tile of
// the accent, name, role, tagline, Open). Names, roles and taglines come from
// the app's registry. The count lines are left off (they need the backend).
//   0    the top of the page: the title and Beaker's card, held 1 s
//   30   a slow drag down the list, past Talon and Quill
//   150  Poise's card, held to the end

const AT = { drag: 30, dragEnd: 150 };
const SPRITES = { beaker: BEAKER, talon: TALON, quill: QUILL, poise: POISE };

function AgentCard({ agent, offset }) {
  const ink = useInk();
  return (
    <article data-mark={agent.mascot} style={{ background: WHITE, border: `1px solid ${BORDER}`, borderRadius: RADIUS.card,
      padding: 16, display: "flex", flexDirection: "column", gap: 14, boxSizing: "border-box" }}>
      <div style={{ width: "100%", minHeight: 150, background: ink.softer, border: `1px solid ${ink.soft}`,
        borderRadius: RADIUS.control, display: "flex", alignItems: "flex-end", justifyContent: "center",
        padding: "14px 0 10px", boxSizing: "border-box" }}>
        <Mascot sprite={SPRITES[agent.mascot]} state="idle" size={128} offset={offset} />
      </div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        <h2 style={{ margin: 0, fontFamily: SANS, fontWeight: 800, fontSize: "1.5rem", color: TEXT, letterSpacing: "-0.02em",
          lineHeight: 1.2 }}>{agent.name}</h2>
        <p style={{ margin: "4px 0 0", fontFamily: SANS, fontWeight: 700, fontSize: "1rem", color: ink.text }}>{agent.role}</p>
        <p style={{ margin: "10px 0 0", fontFamily: SANS, fontSize: "1.05rem", color: TEXT_MID, lineHeight: 1.55 }}>
          {agent.tagline}
        </p>
        <div style={{ paddingTop: 16 }}>
          <span style={{ fontFamily: SANS, fontSize: "1rem", fontWeight: 700, minHeight: 44, padding: "10px 22px",
            borderRadius: RADIUS.control, background: ink.button.bg, color: ink.button.fg, display: "inline-flex",
            alignItems: "center", gap: 8, boxSizing: "border-box" }}>
            Open
            <ArrowGlyph size={16} />
          </span>
        </div>
      </div>
    </article>
  );
}

export default function AgentsHub() {
  const frame = useCurrentFrame();
  const ink = useInk();
  const live = AGENTS.filter((a) => a.status === "live");
  return (
    <Insert>
      <PhoneFrame seed="agents-hub" time="11:02">
        <Page height={SCREEN.height + 140 - SCREEN.statusBar}
          scroll={(m) => glide(frame, AT.drag, AT.dragEnd, 0, Math.max(0, placeAt(m, live[live.length - 1].mascot, 70)))}>
          <h1 style={{ fontFamily: SANS, fontWeight: 800, fontSize: "2.1rem", color: ink.title, letterSpacing: "-0.03em",
            margin: "0 0 0.6rem", lineHeight: 1.1 }}>Agents</h1>
          <p style={{ fontFamily: SANS, fontSize: "1.15rem", color: TEXT_MUTED, lineHeight: 1.6, margin: "0 0 1.9rem" }}>
            Small helpers with one job each. They do the legwork, and you decide what goes out.
          </p>
          <div style={{ display: "grid", gap: 14 }}>
            {live.map((a, i) => <AgentCard key={a.id} agent={a} offset={i * 3} />)}
          </div>
        </Page>
        <Thumb at={AT.drag} end={AT.dragEnd} x={250} y={540} dy={-380} />
      </PhoneFrame>
    </Insert>
  );
}
