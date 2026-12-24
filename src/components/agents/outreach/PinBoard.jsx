import { useLayoutEffect, useRef, useState } from "react";
import Envelope from "./Envelope.jsx";
import { AMBER_TEXT, FOCUS_CLASS, PRESS_CLASS, RADIUS, SANS, TEXT, TEXT_MID, useAgentInk } from "../agentUi.js";
import { ArrowGlyph } from "../Icons.jsx";
import { followUpDue } from "../../../lib/outreach.js";
import {
  CORK, CORK_FLECKS, CORK_GRAIN, ENV_GAP_X, ENV_GAP_Y, ENV_H, ENV_W, PAPER, PAPER_EDGE, SKEL_CLASS, SR_ONLY, TAPE,
  TAPE_DUE, WOOD, boardRing,
} from "./BoardUi.js";

// Beaker's board as a cork pin board in a thin wooden frame. The letters are
// grouped into zones by where they stand, each under a strip of masking tape
// with its name and count:
//   Follow up now  Sent letters whose follow-up is due (amber tape), shown here only
//   Drafts         To contact and Drafted
//   Sent           Sent
//   Replied        Heard back
//   Done           Meeting or done, and Closed
// Above them all, when the page passes one (`above`), the To do zone: what
// the student owes people who wrote back (todo/TodoZone.jsx). It is not a
// place to drop a letter.
// A zone may carry one action beside its tape ("Write 12 follow-ups"), the
// page's to set. An empty zone is hidden. When the board is wide enough for two envelopes
// side by side twice over, the zones fill two columns (each zone goes, in
// order, to whichever column is shorter so far, so both stay about level);
// narrower, they stack in one. Envelopes keep their size and wrap.
//
// On desktop a letter can be dragged onto another zone, or between two
// letters; every letter also has "Move to", the way on a phone or a keyboard.
// While a letter is dragged, the hidden zones show, in a row under the
// others, as places to drop it.
//
// `zones` comes from zonesFor (plus `action`: { label, onClick }); `grouped` is groupByStage's, the order a drop
// index counts in (the page's `move` takes it without the dragged card). `onOutcome(card)` opens "How did it
// end?" from a finished letter's flag button.

const ZONES = [
  { key: "due", label: "Follow up now", stages: [], due: true },
  { key: "drafts", label: "Drafts", stages: ["to_contact", "drafted"] },
  { key: "sent", label: "Sent", stages: ["sent"] },
  { key: "replied", label: "Replied", stages: ["heard_back"] },
  { key: "done", label: "Done", stages: ["meeting", "closed"] },
];
const COL_GAP = 44;
const HALF_MIN = ENV_W * 2 + ENV_GAP_X + 8;   // a column holds two envelopes side by side, or the board is one column
const TAPE_H = 56;              // a zone's label and the space under it

/** The zones in board order, each with its letters: { key, label, due, stages, cards }. */
export function zonesFor(grouped, dueCards, today) {
  return ZONES.map((z) => ({
    ...z,
    cards: z.due ? dueCards : z.stages.flatMap((s) => (grouped[s] || []).filter((c) => !followUpDue(c, today))),
  }));
}

/** The zones split into `cols` columns, in order, each to the shorter column
 *  so far (by how many rows of envelopes it will take at `width`). */
function columnsOf(zones, cols, width) {
  if (cols < 2) return [zones];
  const colW = (width - COL_GAP) / 2;
  const perRow = Math.max(1, Math.floor((colW + ENV_GAP_X) / (ENV_W + ENV_GAP_X)));
  const out = [[], []];
  const h = [0, 0];
  for (const z of zones) {
    const n = z.cards.length;
    const est = TAPE_H + (n ? Math.ceil(n / perRow) * (ENV_H + ENV_GAP_Y) : ENV_H * 0.6);
    const k = h[1] < h[0] ? 1 : 0;
    out[k].push(z);
    h[k] += est;
  }
  return out.filter((c) => c.length);
}

/** The width of an element, kept up to date. */
function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

// Torn ends for the tape: a ragged edge on the left and right.
const TORN = "polygon(0 6%, 3% 0, 97% 4%, 100% 0, 98.5% 22%, 100% 41%, 98% 60%, 100% 80%, 97.5% 100%, 2% 96%, 0 100%, 1.5% 74%, 0 52%, 2% 30%)";

/** A zone's name on its strip of tape, with the count. `unit`: what the count
 *  counts, for screen readers ([one, many]). A `ref` makes the heading
 *  focusable from code (the To do zone hands focus to it). */
export function TapeLabel({ id, label, count, due, tilt, unit = ["letter", "letters"], ref }) {
  return (
    <h3 id={id} ref={ref} tabIndex={ref ? -1 : undefined} style={{ margin: 0, display: "inline-block",
      filter: "drop-shadow(0 1px 1.2px rgba(60,38,12,0.3))",
      transform: `rotate(${tilt}deg)`, transformOrigin: "left center" }}>
      <span style={{ display: "inline-flex", alignItems: "baseline", gap: 10, padding: "6px 18px 7px",
        clipPath: TORN, background: due
          ? `linear-gradient(180deg, rgba(255,255,255,0.25), rgba(255,255,255,0) 60%), ${TAPE_DUE}`
          : `repeating-linear-gradient(90deg, rgba(150,130,90,0.05) 0 2px, transparent 2px 5px), ${TAPE}`,
        fontFamily: SANS, fontSize: "1.05rem", fontWeight: 800, letterSpacing: "0.01em",
        color: due ? AMBER_TEXT : TEXT, lineHeight: 1.3, whiteSpace: "nowrap" }}>
        {label}
        <span aria-hidden="true" style={{ fontWeight: 700, color: due ? AMBER_TEXT : TEXT_MID, fontVariantNumeric: "tabular-nums" }}>
          {count}
        </span>
        <span style={SR_ONLY}>, {count} {count === 1 ? unit[0] : unit[1]}</span>
      </span>
    </h3>
  );
}

/** The cork itself: the frame, the cork and its grain. */
function Cork({ mobile, children, style, ...rest }) {
  return (
    <div style={{ position: "relative", borderRadius: mobile ? 14 : 18, padding: mobile ? 6 : 9, background: WOOD,
      boxShadow: "0 1px 0 rgba(255,255,255,0.6), 0 10px 26px -14px rgba(60,38,12,0.55)" }}>
      <div {...rest} style={{ position: "relative", borderRadius: mobile ? 9 : 11,
        background: `${CORK_FLECKS}, ${CORK_GRAIN}, radial-gradient(ellipse at 30% 20%, #d8b383 0%, ${CORK} 55%, #c29a66 100%)`,
        boxShadow: "inset 0 2px 7px rgba(50,28,6,0.45), inset 0 0 0 1px rgba(60,35,10,0.35)",
        padding: mobile ? "22px 14px 34px" : "30px 30px 40px", ...style }}>
        {children}
      </div>
    </div>
  );
}

export default function PinBoard({
  zones, grouped, today, stages, mobile = false, busyIds, onOpen, onDetails, onMove, onMoveTo, onReorder, onOutcome,
  above = null,
}) {
  const ink = useAgentInk();
  const ring = boardRing(ink.accent);
  const [drag, setDrag] = useState(null);   // { id, zone, stage, index, mark: { id, side } | null }
  const zoneRefs = useRef({});
  const [areaRef, width] = useWidth();

  const dragging = !mobile && drag !== null;
  const draggedCard = dragging ? zones.flatMap((z) => z.cards).find((c) => c.id === drag.id) : null;
  // The columns hold only the zones with letters, so starting a drag never
  // changes them: a remount would detach the letter being dragged, and a
  // cancelled drag's dragend would then never reach the board. The empty
  // zones a drag reveals sit in their own row under the columns.
  const shown = zones.filter((z) => z.cards.length > 0);
  const empties = dragging ? zones.filter((z) => z.cards.length === 0 && !z.due) : [];

  // Where a drop at (x, y) lands in `zone`: before the first letter the
  // pointer is ahead of, in reading order; past them all, after the last.
  // Converted to a stage and an index in that stage's own order (the page's
  // `move` counts without the dragged card), so a letter dropped between two
  // others lands between them.
  const targetFor = (zone, x, y) => {
    const list = zone.cards.filter((c) => c.id !== drag.id);
    const els = [...(zoneRefs.current[zone.key]?.querySelectorAll("[data-card-id]") || [])]
      .filter((el) => el.dataset.cardId !== drag.id);
    let i = 0;
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (y > r.bottom || (y >= r.top && x > r.left + r.width / 2)) i += 1;
      else break;
    }
    const indexIn = (card) => (grouped[card.stage] || []).filter((c) => c.id !== drag.id)
      .findIndex((c) => c.id === card.id);
    if (!list.length) {
      // An empty zone: the letter goes to the top of the zone's first stage,
      // except that a letter Beaker drafted goes back to Drafted, not To contact.
      const stage = zone.key === "drafts" && draggedCard?.created_by === "agent" ? "drafted" : zone.stages[0];
      return { stage, index: 0, mark: null };
    }
    if (i < list.length) {
      const at = list[i];
      return { stage: at.stage, index: indexIn(at), mark: { id: at.id, side: "before" } };
    }
    const last = list[list.length - 1];
    return { stage: last.stage, index: indexIn(last) + 1, mark: { id: last.id, side: "after" } };
  };

  const dropProps = (zone) => (mobile || zone.due ? {} : {
    onDragOver: (e) => {
      if (!drag) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      const t = targetFor(zone, e.clientX, e.clientY);
      setDrag((d) => (d && (d.zone !== zone.key || d.stage !== t.stage || d.index !== t.index || d.mark?.id !== t.mark?.id
        || d.mark?.side !== t.mark?.side) ? { ...d, zone: zone.key, ...t } : d));
    },
    onDrop: (e) => {
      if (!drag) return;
      e.preventDefault();
      const t = targetFor(zone, e.clientX, e.clientY);
      const card = draggedCard;
      setDrag(null);
      if (card) onMoveTo(card, t.stage, t.index);
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) {
        setDrag((d) => (d && d.zone === zone.key ? { ...d, zone: null, stage: null, index: null, mark: null } : d));
      }
    },
  });

  // Move up and Move down go past the letters of the same stage shown in
  // this zone (a due letter shown under Follow up now is skipped).
  const reorderIn = (zone) => (card, dir) => {
    const same = zone.cards.filter((c) => c.stage === card.stage);
    const k = same.findIndex((c) => c.id === card.id);
    const next = same[dir === "up" ? k - 1 : k + 1];
    if (next) onReorder(card, next, dir);
  };

  const zoneBlock = (zone, z) => {
    const headingId = `ob-zone-${zone.key}`;
    const isTarget = dragging && drag.zone === zone.key;
    const same = (card) => zone.cards.filter((c) => c.stage === card.stage);
    return (
      <section key={zone.key} aria-labelledby={headingId} {...dropProps(zone)}
        style={{ minWidth: 0, position: "relative", borderRadius: 12, padding: dragging ? 10 : 0, margin: dragging ? -10 : 0,
          outline: dragging && !zone.due ? `2px dashed ${isTarget ? ring : "rgba(255,255,255,0.6)"}` : "none",
          outlineOffset: -2, background: isTarget ? "rgba(255,255,255,0.16)" : "transparent", transition: "background 0.12s" }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 16px", marginBottom: 18 }}>
          <TapeLabel id={headingId} label={zone.label} count={zone.cards.length} due={zone.due} tilt={z % 2 ? 1.1 : -1.4} />
          {zone.action && (
            <button type="button" className={`${FOCUS_CLASS} ${PRESS_CLASS}`} onClick={zone.action.onClick}
              style={{ minHeight: 44, padding: "0 16px", display: "inline-flex", alignItems: "center", gap: 8, border: "none",
                borderRadius: RADIUS.control, background: ink.button.bg, color: ink.button.fg, fontFamily: SANS, fontSize: "1rem",
                fontWeight: 700, cursor: "pointer", boxShadow: "0 1px 2px rgba(60,38,12,0.35)" }}>
              {zone.action.label}
              <ArrowGlyph size={15} />
            </button>
          )}
        </div>
        {zone.cards.length > 0 ? (
          <ul ref={(el) => { zoneRefs.current[zone.key] = el; }} aria-labelledby={headingId}
            style={{ listStyle: "none", margin: 0, padding: "4px 0 0", display: "flex", flexWrap: "wrap", alignItems: "flex-start",
              gap: `${ENV_GAP_Y}px ${ENV_GAP_X}px`, justifyContent: mobile ? "center" : "flex-start" }}>
            {zone.cards.map((card) => {
              const sib = same(card);
              const k = sib.findIndex((c) => c.id === card.id);
              return (
                <Envelope key={card.id} card={card} today={today} stages={stages} accent={ink.accent} ringColor={ring}
                  draggable={!mobile} dragging={drag?.id === card.id} busy={busyIds?.has(card.id)}
                  dropMark={isTarget && drag.mark?.id === card.id ? drag.mark.side : null}
                  canUp={!zone.due && k > 0} canDown={!zone.due && k < sib.length - 1}
                  onOpen={onOpen} onDetails={onDetails} onMove={onMove} onReorder={reorderIn(zone)} onOutcome={onOutcome}
                  onDragStart={(c) => setDrag({ id: c.id, zone: null, stage: null, index: null, mark: null })}
                  onDragEnd={() => setDrag(null)} />
              );
            })}
          </ul>
        ) : (
          <p style={{ margin: 0, minHeight: ENV_H * 0.6, display: "flex", alignItems: "center", justifyContent: "center",
            borderRadius: 4, background: "rgba(251,246,234,0.82)", fontFamily: SANS, fontSize: "0.95rem", fontWeight: 700,
            color: TEXT_MID }}>
            Drop a letter here
          </p>
        )}
      </section>
    );
  };

  const cols = !mobile && width >= HALF_MIN * 2 + COL_GAP ? 2 : 1;
  const columns = columnsOf(shown, cols, width);
  return (
    <Cork mobile={mobile}>
      {above}
      <div ref={areaRef} style={{ display: "grid", gap: COL_GAP, alignItems: "start",
        gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
        {columns.map((col, c) => (
          <div key={c} style={{ display: "grid", gap: mobile ? 34 : 40, alignContent: "start", minWidth: 0 }}>
            {col.map((zone) => zoneBlock(zone, shown.indexOf(zone)))}
          </div>
        ))}
      </div>
      {empties.length > 0 && (
        <div style={{ display: "grid", gap: COL_GAP, alignItems: "start", marginTop: 40,
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {empties.map((zone, k) => zoneBlock(zone, shown.length + k))}
        </div>
      )}
    </Cork>
  );
}

/** The board's shape while the letters load: the cork with two taped zones
 *  of plain envelopes. Decorative; the page says "Loading" to screen readers. */
export function PinBoardSkeleton({ mobile = false }) {
  const env = (k) => (
    <div key={k} style={{ width: ENV_W, maxWidth: "100%", height: ENV_H, boxSizing: "border-box", borderRadius: 3,
      background: PAPER, border: `1px solid ${PAPER_EDGE}`, padding: "64px 14px 14px", opacity: 0.9 }}>
      <div className={SKEL_CLASS} style={{ width: "70%", height: 16, borderRadius: 7 }} />
      <div className={SKEL_CLASS} style={{ width: "55%", height: 12, borderRadius: 6, marginTop: 10 }} />
      <div className={SKEL_CLASS} style={{ width: "40%", height: 12, borderRadius: 6, marginTop: 10 }} />
    </div>
  );
  const zone = (k, count) => (
    <div key={k}>
      <div style={{ width: 120, height: 32, marginBottom: 18, background: TAPE, clipPath: TORN, opacity: 0.85 }} />
      <div style={{ display: "flex", flexWrap: "wrap", gap: `${ENV_GAP_Y}px ${ENV_GAP_X}px`,
        justifyContent: mobile ? "center" : "flex-start" }}>
        {Array.from({ length: count }, (_, i) => env(i))}
      </div>
    </div>
  );
  return (
    <div aria-hidden="true">
      <Cork mobile={mobile}>
        <div style={{ display: "grid", gap: 40,
          gridTemplateColumns: mobile ? "minmax(0, 1fr)" : `repeat(auto-fit, minmax(min(100%, ${HALF_MIN}px), 1fr))` }}>
          {zone("a", 2)}{zone("b", mobile ? 1 : 2)}
        </div>
      </Cork>
    </div>
  );
}
