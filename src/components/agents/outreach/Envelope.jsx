import BoardMoveMenu from "./BoardMoveMenu.jsx";
import {
  AMBER_BG, AMBER_LINE, AMBER_TEXT, FOCUS_CLASS, SANS, TEXT, TEXT_MID, TEXT_MUTED,
} from "../agentUi.js";
import { darken, lighten } from "../../../lib/theme.js";
import { dueMarker, isWaiting, lastSentAt, sendFailure, stageLine } from "../../../lib/outreach.js";
import { Glyph } from "../Icons.jsx";
import { outcomeOf } from "./todo/todoRules.js";
import {
  ENV_CLASS, ENV_H, ENV_W, FLAP_LINE, OPEN_CLASS, PAPER, PAPER_EDGE, PAPER_GRAIN, STAMP_BLUE, TOOLS_CLASS,
  tiltFor,
} from "./BoardUi.js";

// One card on the pin board, drawn as an envelope: cream paper with the back
// flap's two diagonal lines, a postal-blue stamp in the top-right corner (a
// postmark beside it once the letter has gone out), a pushpin at the top, and
// the address in the lower half: who, their title and organization, and where
// it stands in plain words. Small paper labels hang off the bottom edge: the
// amber due marker (amber means behind, never red), "Didn't send", "Team
// inbox", "Added by you". A first email waiting in the send queue says
// "Sending soon" and stays put until it has gone (or is cancelled).
//
// The whole envelope opens the card: the name is the real button, stretched
// over the paper (OPEN_CLASS), so a keyboard or a screen reader gets one
// named button and a mouse can click anywhere. "Move to" (and, on a card
// Beaker made, the "..." for notes, the follow-up date and Delete) sit above
// it in the top-left corner, where a return address would go.
//
// A finished card (Meeting or done, or Closed) also has a flag button there,
// "How did it end?" (`onOutcome`), and once the student has said, a label
// with the outcome in words ("Ended: Shadow day"). A card where a reply asked
// for something unusual from a professional keeps an amber "Unusual request"
// label, whatever the student chose to do about it.

const POSTMARKED = new Set(["sent", "heard_back"]);
const ENDED = new Set(["meeting", "closed"]);

// Three dots, the usual "more for this card" mark.
function MoreDots() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false"
      style={{ display: "block", flexShrink: 0 }}>
      <circle cx="4.5" cy="10" r="1.6" fill="currentColor" /><circle cx="10" cy="10" r="1.6" fill="currentColor" /><circle cx="15.5" cy="10" r="1.6" fill="currentColor" />
    </svg>
  );
}

/** The back flap: two thin lines from the top corners meeting a little below
 *  the top centre, with the flap a shade darker than the body. Shallow
 *  enough that the point stays above the address at its tallest (a two-line
 *  name). */
const FLAP_H = 40;
function Flap() {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 100 40" preserveAspectRatio="none"
      style={{ position: "absolute", top: 0, left: 0, width: "100%", height: FLAP_H, display: "block", pointerEvents: "none" }}>
      <path d="M0 0 L50 38 L100 0 Z" fill="rgba(150,118,72,0.06)" />
      <path d="M0.4 0.8 L50 38 L99.6 0.8" fill="none" stroke="rgba(255,255,255,0.9)" strokeWidth="1.4"
        vectorEffect="non-scaling-stroke" transform="translate(0 1.2)" />
      <path d="M0.4 0.8 L50 38 L99.6 0.8" fill="none" stroke={FLAP_LINE} strokeWidth="1"
        vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

/** A stamp with a perforated edge: postal blue inside a cream frame, with a
 *  little sun over the sea. */
function Stamp() {
  const perf = "radial-gradient(circle at 50% 50%, transparent 1.7px, #000 2px) -2.5px -2.5px / 5px 5px";
  return (
    <span aria-hidden="true" style={{ position: "absolute", top: 8, right: 10, width: 30, height: 36, zIndex: 0,
      filter: "drop-shadow(0 1px 0.6px rgba(60,40,15,0.35))", transform: "rotate(1.5deg)" }}>
      <span style={{ position: "absolute", inset: 0, background: "#fffdf6", WebkitMask: perf, mask: perf }} />
      <svg viewBox="0 0 28 34" width="24" height="30" style={{ position: "absolute", top: 3, left: 3, display: "block" }}>
        <rect x="0" y="0" width="28" height="34" fill={STAMP_BLUE} />
        <rect x="1.6" y="1.6" width="24.8" height="30.8" fill="none" stroke="#f3ead3" strokeWidth="0.9" />
        <circle cx="17.5" cy="12" r="4.6" fill="#f6d36b" />
        <path d="M3 22.5 q3.5 -2.6 7 0 t7 0 t8 0" fill="none" stroke="#f3ead3" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M3 27 q3.5 -2.6 7 0 t7 0 t8 0" fill="none" stroke="#9fc0e8" strokeWidth="1.3" strokeLinecap="round" />
      </svg>
    </span>
  );
}

/** The round postmark and its wavy cancellation lines, over the stamp's left edge. */
function Postmark() {
  const ink = "rgba(46,58,84,0.5)";
  return (
    <svg aria-hidden="true" focusable="false" width="66" height="34" viewBox="0 0 66 34"
      style={{ position: "absolute", top: 17, right: 25, display: "block", zIndex: 0, pointerEvents: "none",
        transform: "rotate(-8deg)" }}>
      <circle cx="49" cy="17" r="13" fill="none" stroke={ink} strokeWidth="1.3" />
      <circle cx="49" cy="17" r="9.5" fill="none" stroke={ink} strokeWidth="0.8" />
      <path d="M42 15.2 h14 M42 18.8 h14" stroke={ink} strokeWidth="0.8" />
      <g fill="none" stroke={ink} strokeWidth="1.2" strokeLinecap="round">
        <path d="M2 9 q4 -3 8 0 t8 0 t8 0 t8 0" />
        <path d="M2 15 q4 -3 8 0 t8 0 t8 0 t8 0" />
        <path d="M2 21 q4 -3 8 0 t8 0 t8 0 t8 0" />
      </g>
    </svg>
  );
}

/** A round pushpin in the accent, with its shadow on the paper. */
function Pin({ accent }) {
  return (
    <span aria-hidden="true" style={{ position: "absolute", top: -6, left: "50%", width: 18, height: 18,
      marginLeft: -9, zIndex: 3, pointerEvents: "none" }}>
      <span style={{ position: "absolute", left: 6, top: 9, width: 16, height: 9, borderRadius: "50%",
        background: "rgba(50,30,10,0.32)", filter: "blur(2px)", transform: "rotate(28deg)" }} />
      <span style={{ position: "absolute", inset: 0, borderRadius: "50%",
        background: `radial-gradient(circle at 34% 30%, ${lighten(accent, 0.75)} 0 13%, ${lighten(accent, 0.2)} 26%, ${accent} 52%, ${darken(accent, 0.38)} 100%)`,
        boxShadow: `inset 0 -1.5px 1px ${darken(accent, 0.45)}, 0 1px 1px rgba(40,25,10,0.35)` }} />
    </span>
  );
}

/** A small paper label stuck on over the envelope's bottom edge. */
function Label({ id, tone = "plain", children, tilt = 0 }) {
  const due = tone === "due";
  return (
    <span id={id} style={{ display: "inline-flex", alignItems: "center", minHeight: 24, padding: "2px 7px",
      boxSizing: "border-box", background: due ? AMBER_BG : "#fffefa", color: due ? AMBER_TEXT : TEXT_MID,
      border: `1px solid ${due ? AMBER_LINE : "rgba(120,92,52,0.2)"}`, borderRadius: 2,
      boxShadow: "0 1px 2px rgba(60,40,15,0.22)", transform: `rotate(${tilt}deg)`,
      fontFamily: SANS, fontSize: "0.9rem", fontWeight: 800, lineHeight: 1.2, whiteSpace: "nowrap" }}>
      {children}
    </span>
  );
}

const clamp = (lines) => ({
  display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: lines, overflow: "hidden",
});

export default function Envelope({
  card, today, stages, accent, draggable = false, dragging = false, busy = false, dropMark = null,
  ringColor, onOpen, onDetails, onMove, onReorder, onOutcome, canUp, canDown, onDragStart, onDragEnd,
}) {
  const marker = dueMarker(card, today);
  const line = stageLine(card, today);
  const idBase = `ob-env-${card.id}`;
  const byAgent = card.created_by === "agent";
  const inbox = card.address_kind === "inbox";
  const sub = [card.title, card.organization].map((v) => (typeof v === "string" ? v.trim() : "")).filter(Boolean).join(", ");
  // A waiting follow-up can still be moved: marking a reply takes it out of the queue.
  const still = busy || (isWaiting(card) && !lastSentAt(card));
  const outcome = outcomeOf(card.outcome);
  const canEnd = !!onOutcome && ENDED.has(card.stage);
  const labels = [
    sendFailure(card) && { key: "failed", tone: "due", text: "Didn't send" },
    card.flagged === true && card.outcome !== "flagged" && { key: "flagged", tone: "due", text: "Unusual request" },
    marker && { key: "due", tone: "due", text: marker },
    outcome && { key: "outcome", text: `Ended: ${outcome.short}` },
    inbox && { key: "inbox", text: "Team inbox" },
    !byAgent && { key: "you", text: "Added by you" },
  ].filter(Boolean);
  const describedBy = [sub && `${idBase}-sub`, line && `${idBase}-line`, ...labels.map((l) => `${idBase}-${l.key}`)]
    .filter(Boolean).join(" ");

  return (
    <li data-card-id={card.id} className={ENV_CLASS} draggable={draggable && !still ? "true" : undefined}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        try { e.dataTransfer.setData("text/plain", card.id); } catch { /* some browsers refuse; the board tracks the drag itself */ }
        onDragStart?.(card);
      }}
      onDragEnd={() => onDragEnd?.()}
      style={{ "--tilt": `${tiltFor(card.id)}deg`, position: "relative", listStyle: "none", flex: "0 0 auto",
        width: ENV_W, maxWidth: "100%", height: ENV_H, boxSizing: "border-box", borderRadius: 3,
        background: `${PAPER_GRAIN}, linear-gradient(172deg, #fdf9ef 0%, ${PAPER} 55%, #f6efdd 100%)`,
        border: `1px solid ${PAPER_EDGE}`, display: "flex", flexDirection: "column",
        padding: `0 14px ${labels.length ? 20 : 13}px`, opacity: dragging ? 0.4 : busy ? 0.72 : 1 }}>
      <Flap />
      <Pin accent={accent} />
      {POSTMARKED.has(card.stage) && <Postmark />}
      <Stamp />

      {/* Where the dragged card would land: a bar in the gap beside this envelope. */}
      {dropMark && (
        <span aria-hidden="true" style={{ position: "absolute", top: 8, bottom: 8, width: 4, borderRadius: 2,
          [dropMark === "before" ? "left" : "right"]: -14, background: ringColor,
          boxShadow: "0 0 0 2px rgba(255,255,255,0.85)", zIndex: 4 }} />
      )}

      {/* The address, in the lower half. The envelope's height is fixed (3 to
          2), so every line is clamped: a two-line name at most, one line for
          the title and organization, and the status line. */}
      <div style={{ marginTop: "auto", minWidth: 0 }}>
        <button type="button" className={OPEN_CLASS} onClick={() => onOpen(card)}
          aria-describedby={describedBy || undefined}
          style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: "none", padding: 0,
            margin: 0, cursor: "pointer", fontFamily: SANS, fontSize: "1.05rem", fontWeight: 800, color: TEXT,
            lineHeight: 1.25, letterSpacing: "-0.005em", overflowWrap: "anywhere" }}>
          <span style={clamp(2)}>{card.name}</span>
        </button>
        {sub && (
          <p id={`${idBase}-sub`} style={{ ...clamp(1), margin: "2px 0 0", fontFamily: SANS, fontSize: "0.9rem",
            fontWeight: 500, color: TEXT_MUTED, lineHeight: 1.35, overflowWrap: "anywhere" }}>
            {sub}
          </p>
        )}
        {line && (
          <p id={`${idBase}-line`} style={{ margin: "4px 0 0", paddingTop: 4, borderTop: "1px solid rgba(120,92,52,0.18)",
            fontFamily: SANS, fontSize: "0.9rem", fontWeight: 600, color: TEXT_MID, lineHeight: 1.35,
            fontVariantNumeric: "tabular-nums" }}>
            {line}
          </p>
        )}
      </div>

      {/* After the address in the page's order (the name comes first for a
          keyboard), drawn in the top-left corner. */}
      <div className={TOOLS_CLASS} style={{ position: "absolute", top: 2, left: 4, display: "flex", alignItems: "center" }}>
        <BoardMoveMenu card={card} stages={stages} disabled={still} canUp={canUp} canDown={canDown}
          onMove={(stage) => onMove(card, stage)} onReorder={(dir) => onReorder(card, dir)} />
        {byAgent && onDetails && (
          <button type="button" className={`${FOCUS_CLASS} ob-env-more`} onClick={() => onDetails(card)} aria-haspopup="dialog"
            aria-label={`Details for ${card.name}: notes, follow-up date, delete`} title="Notes, follow-up date, delete"
            style={{ width: 44, height: 44, padding: 0, display: "inline-flex", alignItems: "center", justifyContent: "center",
              border: "none", borderRadius: 12, background: "transparent", color: TEXT_MID, cursor: "pointer" }}>
            <MoreDots />
          </button>
        )}
        {canEnd && (
          <button type="button" className={`${FOCUS_CLASS} ob-env-more`} onClick={() => onOutcome(card)} aria-haspopup="dialog"
            aria-label={outcome ? `How it ended with ${card.name}: ${outcome.short}. Change it` : `How did it end with ${card.name}?`}
            title="How did it end?"
            style={{ width: 44, height: 44, padding: 0, display: "inline-flex", alignItems: "center", justifyContent: "center",
              border: "none", borderRadius: 12, background: "transparent", color: TEXT_MID, cursor: "pointer" }}>
            <Glyph kind="flag" size={18} />
          </button>
        )}
      </div>

      {labels.length > 0 && (
        // One row, never wrapped (a second row would climb over the status
        // line); two labels may hang a little past the right edge.
        <span style={{ position: "absolute", left: 8, bottom: -12, display: "flex", flexWrap: "nowrap",
          gap: 4, zIndex: 2, pointerEvents: "none" }}>
          {labels.map((l, k) => (
            <Label key={l.key} id={`${idBase}-${l.key}`} tone={l.tone} tilt={k % 2 ? 1.2 : -1.6}>
              {l.text}
            </Label>
          ))}
        </span>
      )}
    </li>
  );
}
