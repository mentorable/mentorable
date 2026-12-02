import { BORDER, SANS, TEXT, WHITE, useAgentInk } from "./tokens.js";

// An agent's line: a soft rounded bubble with a small tail, like a chat
// message. The mascots are the only pixel art on the agents' pages, so the
// words around them are plain.
//
// The tail is a rotated square that shares the bubble's fill and the two
// outward edges of its border, laid over the bubble's own border so the two
// read as one shape. Callers place it with `side` (the edge it is on, facing
// the speaker) and `tailAt` (how far along that edge, in px, the square's
// top or left starts); TIP is how far from `tailAt` to the tip's centre
// line, so a caller can line the tip up with a beak: tailAt = beakY - TIP.

const SQUARE = 12;                       // the tail's side before it is rotated
export const TIP = SQUARE / 2;           // from tailAt to the tip's centre line
export const TAIL_AT = 20;               // clear of the 16px corner radius
export const TAB_ROOM = 0;               // no name tab sits above the box any more

const SR_ONLY = {
  position: "absolute", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden",
  clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0,
};

function Tail({ side, fill, line, at }) {
  if (side === "none") return null;
  // Which two edges of the rotated square are the outward ones.
  const edges = {
    left: { borderLeft: `1px solid ${line}`, borderBottom: `1px solid ${line}` },
    right: { borderRight: `1px solid ${line}`, borderTop: `1px solid ${line}` },
    top: { borderTop: `1px solid ${line}`, borderLeft: `1px solid ${line}` },
    bottom: { borderBottom: `1px solid ${line}`, borderRight: `1px solid ${line}` },
  }[side];
  const place = {
    left: { left: -SQUARE / 2, top: at },
    right: { right: -SQUARE / 2, top: at },
    top: { top: -SQUARE / 2, left: at },
    bottom: { bottom: -SQUARE / 2, left: at },
  }[side];
  return (
    <span aria-hidden="true" style={{ position: "absolute", width: SQUARE, height: SQUARE, background: fill,
      boxSizing: "border-box", borderRadius: 2, transform: "rotate(45deg)", pointerEvents: "none", ...edges, ...place }} />
  );
}

/** `side`: where the tail is, facing the speaker ("left", "right", "top",
 *  "bottom", or "none"). `tone`: "default" (white) or "accent" (a soft tint
 *  of the student's accent). `tailAt`: how far along that edge the tail starts,
 *  in px (or any CSS length). `name`: whose line this is, read out to screen
 *  readers ("Beaker says: ...") and not drawn. */
export function SpeechBubble({ children, side = "left", tone = "default", style, tailAt = TAIL_AT, name }) {
  const ink = useAgentInk();
  const accent = tone === "accent";
  const fill = accent ? ink.softer : WHITE;
  const line = accent ? ink.soft : BORDER;
  return (
    <div style={{ position: "relative", minWidth: 0, boxSizing: "border-box", ...style }}>
      <div style={{ background: fill, border: `1px solid ${line}`, borderRadius: 16, padding: "14px 18px",
        boxShadow: "0 1px 2px rgba(20,20,19,0.04), 0 8px 22px rgba(20,20,19,0.05)", fontFamily: SANS, fontSize: "1rem",
        fontWeight: 500, color: TEXT, lineHeight: 1.6, overflowWrap: "anywhere" }}>
        {name && <span style={SR_ONLY}>{name} says: </span>}
        {children}
      </div>
      <Tail side={side} fill={fill} line={line} at={tailAt} />
    </div>
  );
}
