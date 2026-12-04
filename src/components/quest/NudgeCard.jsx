import { motion } from "framer-motion";
import { Glyph } from "../ui/Icons.jsx";
import { RADIUS } from "../ui/tokens.js";
import { Button } from "../ui/kit.jsx";
import { SANS, WHITE, INK, MID, MUTED, LINE, AMBER, AMBER_EDGE, AMBER_WASH, useQuestColors } from "./questUi.jsx";

// The advisor's one suggestion for today, at the top of the panel's Advisor
// tab: a stuck or behind line written by code, or a finished milestone's
// wrap-up. It only suggests. An action is a message the student sends to the
// advisor (through the panel's own send, so the panel's allowance and the
// usual "show it and get a yes" tools apply); nothing here changes the quest.
// Behind and missed are amber, never red: being behind is a thing to fix.

const AMBER_KINDS = new Set(["behind", "missed"]);
const ICON = { wrapup: "flag", behind: "clock", missed: "clock", thin: "question" };

/** `nudge`: `{ id, kind, title, line, made, next, actions: [{ label, message }] }`.
 *  `disabled`: the actions cannot be sent right now (the panel is still
 *  loading, a reply is coming, or today's allowance is spent); "Not now"
 *  always works.
 *  `maxHeight`: a cap on the card. Past it the words scroll inside the card
 *  and the buttons stay in view below them. */
export default function NudgeCard({ nudge, onAction, onDismiss, disabled = false, maxHeight }) {
  const c = useQuestColors();
  if (!nudge) return null;
  const amber = AMBER_KINDS.has(nudge.kind);
  const edge = amber ? AMBER_EDGE : c.text;
  const made = Array.isArray(nudge.made) ? nudge.made.filter((m) => typeof m === "string" && m.trim()) : [];
  const actions = Array.isArray(nudge.actions)
    ? nudge.actions.filter((a) => a && typeof a.label === "string" && typeof a.message === "string" && a.message.trim())
    : [];
  const titleId = `qnudge-${nudge.id}`;

  return (
    <motion.section aria-labelledby={titleId}
      initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      style={{ background: WHITE, border: `1px solid ${amber ? AMBER_EDGE : LINE}`, borderLeft: `4px solid ${edge}`,
        borderRadius: RADIUS.control, padding: "12px 14px", fontFamily: SANS, boxSizing: "border-box", minWidth: 0,
        display: "flex", flexDirection: "column", maxHeight }}>
      <div style={{ flex: "0 1 auto", minHeight: 0, overflowY: "auto", overscrollBehavior: "contain" }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
        <span aria-hidden="true" style={{ flexShrink: 0, width: 32, height: 32, borderRadius: RADIUS.control,
          display: "grid", placeItems: "center", background: amber ? AMBER_WASH : c.softer, color: amber ? AMBER : c.onSoft }}>
          <Glyph kind={ICON[nudge.kind] || "sparkle"} size={18} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h3 id={titleId} style={{ margin: "4px 0 0", fontSize: "1rem", fontWeight: 800, color: INK, lineHeight: 1.35,
            overflowWrap: "anywhere" }}>
            {nudge.title}
          </h3>
          {nudge.line && (
            <p style={{ margin: "4px 0 0", fontSize: "0.95rem", fontWeight: 500, color: MID, lineHeight: 1.5, overflowWrap: "anywhere" }}>
              {nudge.line}
            </p>
          )}
        </div>
      </div>

      {made.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <p style={{ margin: 0, fontSize: "0.9rem", fontWeight: 800, color: MUTED }}>What you made</p>
          <ul style={{ margin: "4px 0 0", paddingLeft: 20, fontSize: "0.95rem", fontWeight: 500, color: MID, lineHeight: 1.5 }}>
            {made.map((m, i) => <li key={i} style={{ overflowWrap: "anywhere" }}>{m}</li>)}
          </ul>
        </div>
      )}
      {nudge.next && (
        <p style={{ margin: "10px 0 0", fontSize: "0.95rem", fontWeight: 500, color: MID, lineHeight: 1.5, overflowWrap: "anywhere" }}>
          <span style={{ fontWeight: 800, color: INK }}>Up next: </span>{nudge.next}
        </p>
      )}
      </div>

      <div style={{ flexShrink: 0, display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
        {actions.map((a, i) => (
          <Button key={a.label} kind={i === 0 ? (amber ? "warn" : "primary") : "secondary"}
            onClick={() => onAction?.(a.message)} disabled={disabled}
            style={{ fontSize: "0.95rem", padding: "8px 14px", maxWidth: "100%" }}>
            {a.label}
          </Button>
        ))}
        <Button kind="quiet" tone="muted" onClick={() => onDismiss?.()}
          style={{ fontSize: "0.95rem", padding: "8px 12px" }}>
          Not now
        </Button>
      </div>
    </motion.section>
  );
}
