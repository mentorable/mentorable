import { questTaskFor } from "../../lib/questLink.js";
import { getAgent } from "../../lib/agents/registry.js";
import Mascot from "../agents/Mascot.jsx";
import { Button } from "../ui/kit.jsx";
import { RADIUS, SANS, TEXT, useAgentInk } from "../ui/tokens.js";

// The slim line at the top of an agent's page when the student came from a
// Quest task's "Do it with <Name>" button: which agent the task is with, and
// the way back to check in. It only points back; the check-in itself stays
// the student's own act on the Quest page. Drawn like the kit's success
// Notice (the soft accent tint), with the agent's mascot small beside it.
// Renders nothing when no quest task is stored for this agent.

export default function QuestTaskBanner({ agent, navigate, style }) {
  const ink = useAgentInk();
  if (!questTaskFor(agent)) return null;
  const name = getAgent(agent)?.name || "this agent";

  return (
    <section aria-label="Today's Quest task"
      style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 12px", background: ink.softer,
        border: `1px solid ${ink.soft}`, borderRadius: RADIUS.control, padding: "8px 10px 8px 12px",
        fontFamily: SANS, boxSizing: "border-box", minWidth: 0, ...style }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flex: "1 1 240px", minWidth: 0 }}>
        <Mascot agent={agent} size={32} animate={false} title="" />
        <p style={{ margin: 0, fontSize: "0.98rem", fontWeight: 600, color: TEXT, lineHeight: 1.5, overflowWrap: "anywhere" }}>
          This is today's Quest task with {name}. When you're done, head back to check in.
        </p>
      </div>
      <Button kind="secondary" onClick={() => navigate?.("/quest")} style={{ flexShrink: 0, padding: "8px 14px" }}>
        Back to Quest
      </Button>
    </section>
  );
}
