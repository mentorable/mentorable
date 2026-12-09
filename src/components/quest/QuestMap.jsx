import { Fragment, forwardRef, useLayoutEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { formatDay, relativeDay } from "../../lib/quest.js";
import { Glyph } from "../ui/Icons.jsx";
import { RADIUS, SURFACE } from "../ui/tokens.js";
import { darken, lighten } from "../../lib/theme.js";
import { Button, StampTile } from "../ui/kit.jsx";
import { QuestStone, LIP, pictureFor } from "./QuestStone.jsx";
import { AgentTaskButton, crewName, safeAgentLink } from "./QuestPanels.jsx";
import {
  SANS, WHITE, INK, MID, MUTED, FAINT, LINE, STONE, STONE_EDGE, AMBER, AMBER_EDGE, AMBER_WASH,
  Chunky, Flame, useQuestColors,
} from "./questUi.jsx";

// The quest drawn as a climb: the start at the bottom, the finish line at the
// top, one stone per scheduled day and a plate for each milestone. The page
// scrolls today's stone into view, so the direction never costs a student a
// scroll to find where they are. The stones are raised, with a solid bottom
// edge; the plates and the rest are flat and line-marked like the rest of the app.

const ZIG = 0.9;

function offsetFor(slot, amp) {
  return Math.round(Math.sin((slot - 1) * ZIG) * amp);
}

/** Space above a stone so it sits the same distance from the one before it
 *  whatever the bend: where the path moves sideways a lot the stones need
 *  less height, where it runs straight they need more. Spacing by height
 *  alone made the bends look cramped and the straights stretched. */
const GAP = 6;                       // the stone's space below it, as before
function padTopFor(slot, amp, size) {
  // Centre to centre, along the path: the widest bend a plain stone can make.
  const reach = Math.ceil(Math.hypot(amp * ZIG, 56 + 2 * GAP)) + 1;
  const dx = Math.abs(offsetFor(slot, amp) - offsetFor(slot - 1, amp));
  const rise = Math.sqrt(Math.max(0, reach * reach - dx * dx));
  return Math.max(GAP, Math.round(rise - size - GAP));
}

/** A line mark, in the colour given. */
function Mark({ kind, color, size = 24 }) {
  return <Glyph kind={kind} size={size} style={{ color }} />;
}

// ─── A stone ──────────────────────────────────────────────────────────────────

const Stone = forwardRef(function Stone({ stone, todayState, onOpen, justDone, amp, label, beside = null }, ref) {
  const ink = useQuestColors();
  const reduce = useReducedMotion();
  const { state, doable } = stone;
  const isToday = state === "today" || (todayState === "done" && stone.isTodaySlot);
  const cells = isToday ? 18 : state === "future" ? 12 : 14;
  const size = cells * 4;
  // The raised stones' own colours, from the accent: a solid bottom edge, not the kit's flat tints.
  const c = { accent: ink.accent, edge: darken(ink.accent, 0.28), soft: lighten(ink.accent, 0.55) };

  // Future days show their picture faintly; a done day shows it in white on the accent.
  let look = { fill: STONE, edge: STONE_EDGE, ink: STONE_EDGE, picture: pictureFor(stone) };
  let cursor = "default";
  if (state === "done") {
    look = { ...look, fill: c.accent, edge: c.edge, ink: WHITE }; cursor = "pointer";
  } else if (state === "late") {
    look = { ...look, fill: c.soft, edge: c.accent, ink: c.edge }; cursor = "pointer";
  } else if (state === "missed") {
    look = doable
      ? { ...look, fill: AMBER_WASH, edge: AMBER_EDGE, ink: AMBER_EDGE, ring: "dashed", ringColor: AMBER_EDGE }
      : { fill: STONE, edge: STONE_EDGE, ink: FAINT, picture: "lock", ring: "dashed", ringColor: STONE_EDGE };
    cursor = "pointer";
  } else if (state === "today") {
    look = doable
      ? { fill: WHITE, edge: c.edge, ink: c.accent, picture: "star", ring: "solid", ringColor: c.accent }
      : { fill: STONE, edge: STONE_EDGE, ink: FAINT, picture: "lock" };
    cursor = "pointer";
  }

  const pop = justDone && !reduce;
  // A day that has not opened yet does nothing when tapped, so it is a
  // picture, not a button: a keyboard reaches today without passing every
  // future day on the way.
  const Tag = state === "future" ? motion.div : motion.button;
  const control = state === "future"
    ? { role: "img" }
    : { type: "button", className: "quest-stone", onClick: () => onOpen(stone) };
  return (
    <div data-slot={stone.slot} style={{ display: "flex", justifyContent: "center", padding: `${padTopFor(stone.slot, amp, size)}px 0 ${GAP}px` }}>
      <div style={{ position: "relative", transform: `translateX(${offsetFor(stone.slot, amp)}px)` }}>
        <Tag
          ref={ref}
          {...control}
          aria-label={label}
          title={label}
          initial={pop ? { scale: 0.55 } : false}
          animate={pop ? { scale: [0.55, 1.15, 1] } : { scale: 1 }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          style={{ width: size, height: size + LIP, cursor, background: "none", border: "none",
            borderRadius: "50%", display: "block", padding: 0 }}
        >
          <QuestStone size={size} {...look} />
        </Tag>
        {beside}
      </div>
    </div>
  );
});

// ─── Today's callout ──────────────────────────────────────────────────────────
// Beside today's stone when there is room on one side (the side with more of
// it, which is the side the path is swinging away from), otherwise above it.

const TODAY_STONE = 72;         // today's stone, px across (18 cells of 4)
const CALLOUT_GAP = 18;         // between the stone and the callout's tail side
const CALLOUT_MIN = 260;        // narrower than this, it goes above instead
const CALLOUT_MAX = 340;
const EDGE_ROOM = 8;            // kept clear at the map's edge

/** Where today's callout goes on a map `width` px wide: { side, width }, or
 *  { side: null } when neither side has room for it. */
function calloutPlace(width, offset) {
  if (!width) return { side: null };
  const half = width / 2;
  const room = (dir) => half + dir * offset - TODAY_STONE / 2 - CALLOUT_GAP - EDGE_ROOM;
  const leftRoom = room(1);     // from the stone's left edge to the map's left edge
  const rightRoom = room(-1);
  const side = leftRoom >= rightRoom ? "left" : "right";
  const fits = Math.min(CALLOUT_MAX, Math.max(leftRoom, rightRoom));
  return fits >= CALLOUT_MIN ? { side, width: Math.floor(fits) } : { side: null };
}


/** The first sentence of what the student wrote, for the done callout. */
function firstLine(text, max = 110) {
  const t = (text || "").trim().split("\n")[0];
  const m = t.match(/^.+?[.!?](?=\s|$)/);
  const line = m ? m[0] : t;
  return line.length > max ? `${line.slice(0, max).replace(/\s+\S*$/, "")}...` : line;
}

// ─── Today's suggestion ───────────────────────────────────────────────────────
// The advisor's one suggestion for today (behind, missed or a thin check-in),
// under today's task in the callout. It only suggests: an action is a message
// the student sends to the advisor through the panel (its allowance and its
// "show it and get a yes" tools apply), so nothing here changes the quest.
// Behind and missed are amber, never red.

const NUDGE_AMBER = new Set(["behind", "missed"]);

function CalloutNudge({ nudge, onAction, onDismiss }) {
  const c = useQuestColors();
  const amber = NUDGE_AMBER.has(nudge.kind);
  const actions = Array.isArray(nudge.actions)
    ? nudge.actions.filter((a) => a && typeof a.label === "string" && typeof a.message === "string" && a.message.trim())
    : [];
  const titleId = `qmap-nudge-${nudge.id}`;
  return (
    <section aria-labelledby={titleId} style={{ marginTop: 14, paddingTop: 12, borderTop: `1px solid ${LINE}` }}>
      <p id={titleId} style={{ margin: 0, display: "flex", alignItems: "center", gap: 6, fontFamily: SANS, fontSize: "0.95rem",
        fontWeight: 800, color: amber ? AMBER : c.text, lineHeight: 1.35 }}>
        <Glyph kind={nudge.kind === "thin" ? "question" : "clock"} size={16} />
        {nudge.title}
      </p>
      {nudge.line && (
        <p style={{ margin: "4px 0 0", fontFamily: SANS, fontSize: "0.95rem", fontWeight: 500, color: MID, lineHeight: 1.5,
          overflowWrap: "anywhere" }}>
          {nudge.line}
        </p>
      )}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
        {actions.map((a) => (
          <Button key={a.label} kind="secondary" onClick={() => onAction?.(a.message)}
            style={{ fontSize: "0.9rem", padding: "6px 12px", minHeight: 36, maxWidth: "100%" }}>
            {a.label}
          </Button>
        ))}
        <Button kind="quiet" tone="muted" onClick={() => onDismiss?.()}
          style={{ fontSize: "0.9rem", padding: "6px 10px", minHeight: 36 }}>
          Not now
        </Button>
      </div>
    </section>
  );
}

/** `side`: "left" or "right" opens the callout beside today's stone (inside
 *  the stone's own box, so it follows the stone), `width` px wide, its tail
 *  pointing at the stone; null puts it above the stone, as on a phone. */
function TodayCallout({ state, task, onStart, onCatchUp, onReview, onOpenAgent, amp, slot, nudge, onNudgeAction, onNudgeDismiss,
  side = null, width = 320 }) {
  const c = useQuestColors();
  const todayState = state.today_state;
  const unlocks = state.backlog?.unlocks_milestone;
  const inCurrent = state.backlog?.in_current || 0;
  const behind = state.backlog?.count || 0;
  // Where today sits in its milestone, since the plate is usually off-screen.
  const ms = (state.milestones || []).find((m) => slot >= m.first_slot && slot <= m.last_slot);
  const where = ms ? `Milestone ${ms.position}, day ${slot - ms.first_slot + 1} of ${ms.last_slot - ms.first_slot + 1}` : null;
  // Only an on-time check-in moves the streak; catch-ups clear the backlog,
  // which waits under today's stone. Said here so the order needs no arrow.
  const streak = state.stats?.streak || 0;
  const order = behind > 0 && state.backlog?.oldest_doable_slot
    ? (streak > 0
      ? `Checking in on this one keeps your ${streak}-day streak.`
      : "Checking in on this one starts a new streak.")
    : null;
  // The done callout echoes the day: the student's own words, what it earned,
  // and the date the next task opens (from the map when the server sends none).
  const checkin = task?.checkin;
  const said = checkin ? firstLine(checkin.body) : "";
  const xp = checkin?.xp_awarded;
  const nextDate = state.next_work_date
    || (state.stones || []).find((st) => st.slot > slot && st.state === "future")?.date;

  const withAgent = !!(task && onOpenAgent && safeAgentLink(task.agent_link) && crewName(task.agent));

  let body;
  if (todayState === "open") {
    body = (
      <>
        <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.95rem", fontWeight: 800, color: c.text }}>
          Today{task ? `, about ${task.est_minutes} min` : ""}
        </p>
        <p style={{ margin: "4px 0 0", fontFamily: SANS, fontSize: "1.1rem", fontWeight: 800, color: INK, lineHeight: 1.35 }}>
          {task ? task.title : "Setting up today's task..."}
        </p>
        {where && (
          <p style={{ margin: "4px 0 0", fontFamily: SANS, fontSize: "0.9rem", fontWeight: 700, color: MUTED }}>{where}</p>
        )}
        {order && (
          <p style={{ margin: "8px 0 0", fontFamily: SANS, fontSize: "0.95rem", fontWeight: 600, color: MID, lineHeight: 1.45 }}>
            {order}
          </p>
        )}
        {/* A task meant for an agent leads with it; Start (the plain
            check-in) stays right under it. */}
        {withAgent && <AgentTaskButton task={task} onOpen={onOpenAgent} full style={{ marginTop: 12 }} />}
        <Chunky full tone={withAgent ? "quiet" : "accent"} onClick={onStart} disabled={!task} data-today-start
          style={{ marginTop: withAgent ? 8 : 12 }}>
          Start
        </Chunky>
      </>
    );
  } else if (todayState === "done") {
    body = (
      <>
        <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.95rem", fontWeight: 800, color: c.text, display: "flex", alignItems: "center", gap: 6 }}>
          <Flame size={16} streak={streak} /> Done for today{xp ? `, +${xp} XP` : ""}
        </p>
        {said && (
          <p style={{ margin: "6px 0 0", fontFamily: SANS, fontSize: "1rem", fontWeight: 600, color: INK, lineHeight: 1.45 }}>
            You wrote: &ldquo;{said}&rdquo;
          </p>
        )}
        <p style={{ margin: "6px 0 0", fontFamily: SANS, fontSize: "1rem", fontWeight: 500, color: MID, lineHeight: 1.45 }}>
          {state.remaining === 0
            ? "That was the last day of this quest."
            : nextDate
              ? `Your next task opens ${relativeDay(nextDate, state.today)}.`
              : "Your next task opens on your next work day."}
        </p>
        {checkin && (
          <Button kind="quiet" onClick={onReview} style={{ marginTop: 6, marginLeft: -18 }}>
            Read today's check-in
          </Button>
        )}
      </>
    );
  } else if (todayState === "blocked") {
    body = (
      <>
        <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.95rem", fontWeight: 800, color: AMBER }}>
          Today's task is locked
        </p>
        <p style={{ margin: "4px 0 12px", fontFamily: SANS, fontSize: "1rem", fontWeight: 600, color: MID, lineHeight: 1.45 }}>
          Clear {inCurrent} catch-up task{inCurrent === 1 ? "" : "s"} to unlock Milestone {unlocks}.
          {state.stats?.streak > 0 ? " Do it today and your streak lives." : " Do it today to start a new streak."}
        </p>
        <Chunky full tone="amber" onClick={onCatchUp}>Catch up</Chunky>
      </>
    );
  } else {
    return null;
  }

  const shift = Math.max(-amp, Math.min(amp, offsetFor(slot, amp)));
  // No outline: the white box and a soft shadow are enough on the sky.
  const lift = "0 1px 2px rgba(20,20,19,0.06), 0 10px 28px rgba(20,20,19,0.12)";
  const content = (
    <>
      {body}
      {nudge && <CalloutNudge nudge={nudge} onAction={onNudgeAction} onDismiss={onNudgeDismiss} />}
    </>
  );

  if (side) {
    // Beside the stone, centred on it. The placing and the entrance are on
    // separate elements: both set transform.
    const left = side === "left";
    return (
      <div data-today-callout style={{ position: "absolute", top: "50%", transform: "translateY(-50%)", zIndex: 5,
        width, [left ? "right" : "left"]: `calc(100% + ${CALLOUT_GAP}px)` }}>
        <motion.div initial={{ opacity: 0, x: left ? 8 : -8 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.3 }}
          style={{ position: "relative", background: WHITE, borderRadius: RADIUS.card, padding: "14px 16px 16px",
            boxSizing: "border-box", boxShadow: lift, textAlign: "left" }}>
          {content}
          <span aria-hidden="true" style={{ position: "absolute", top: "50%", marginTop: -8, [left ? "right" : "left"]: -8,
            width: 16, height: 16, background: WHITE, transform: "rotate(45deg)",
            boxShadow: left ? "4px -4px 8px rgba(20,20,19,0.05)" : "-4px 4px 8px rgba(20,20,19,0.05)" }} />
        </motion.div>
      </div>
    );
  }

  return (
    <motion.div
      data-today-callout
      initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}
      style={{ display: "flex", justifyContent: "center", padding: "6px 0 2px" }}
    >
      <div style={{
        position: "relative", width: "min(320px, 100%)", transform: `translateX(${shift * 0.35}px)`,
        background: WHITE, borderRadius: RADIUS.card, padding: "14px 16px 16px", boxSizing: "border-box",
        boxShadow: lift,
      }}>
        {content}
        <span aria-hidden="true" style={{
          position: "absolute", left: `calc(50% + ${shift * 0.65}px - 9px)`, bottom: -9,
          width: 16, height: 16, background: WHITE, transform: "rotate(45deg)",
          boxShadow: "4px 4px 8px rgba(20,20,19,0.06)",
        }} />
      </div>
    </motion.div>
  );
}

// ─── Milestone plates ─────────────────────────────────────────────────────────

function Plate({ milestone, isLast, state, glow }) {
  const c = useQuestColors();
  const reduce = useReducedMotion();
  const done = milestone.state === "done";
  const current = milestone.state === "current";
  const locked = milestone.state === "locked";
  const gateCount = locked && state.backlog?.unlocks_milestone === milestone.position ? state.backlog.in_current : 0;

  let right = null;
  if (done) right = <Mark kind="check" color={c.text} />;
  else if (locked) right = (
    <span style={{ display: "flex", alignItems: "center", gap: 6, color: gateCount ? AMBER : MUTED,
      fontFamily: SANS, fontWeight: 800, fontSize: "0.9rem" }}>
      <Mark kind="lock" color={gateCount ? AMBER : MUTED} size={16} />
      {gateCount ? `${gateCount} to unlock` : null}
    </span>
  );

  const finishLine = isLast && !done && (state.projected_finish ? `Finish line, on pace for ${formatDay(state.projected_finish)}` : "Finish line");

  return (
    <motion.div
      initial={false}
      animate={glow && !reduce ? { scale: [1, 1.05, 1] } : { scale: 1 }}
      transition={{ duration: 0.7 }}
      style={{ display: "flex", justifyContent: "center", padding: "14px 0" }}
    >
      <div style={{
        width: "min(420px, 100%)", boxSizing: "border-box", display: "flex", alignItems: "center", gap: 14,
        background: done ? c.softer : current ? WHITE : SURFACE, color: INK, borderRadius: RADIUS.card, padding: "14px 16px",
        border: `1px solid ${done ? c.soft : current ? c.text : LINE}`,
        boxShadow: glow ? `0 0 0 6px rgba(${c.accentRgb},0.18)` : "none",
      }}>
        {/* Unlit while locked, as every grey tile in the kit is. */}
        <StampTile kind="flag" size={42} lit={!locked} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.9rem", fontWeight: 700,
            color: done ? c.onSoft : current ? c.text : MUTED }}>
            {finishLine || (current ? `Milestone ${milestone.position}, in progress` : `Milestone ${milestone.position}`)}
          </p>
          <p style={{ margin: "2px 0 0", fontFamily: SANS, fontSize: "1rem", fontWeight: 800, lineHeight: 1.3,
            color: locked ? MID : INK }}>
            {milestone.title}
          </p>
        </div>
        {right}
      </div>
    </motion.div>
  );
}

// ─── The map ──────────────────────────────────────────────────────────────────

function stoneLabel(stone, today) {
  const day = formatDay(stone.date);
  const what = {
    done: "done", late: "caught up",
    missed: stone.doable ? "missed, tap to catch up" : "missed, locked until the milestone before it is done",
    today: stone.doable ? "today's task" : "today's task, locked",
    future: `opens ${relativeDay(stone.date, today)}`,
  }[stone.state];
  return `Day ${stone.slot}, ${day}: ${what}`;
}

/** `trail`: an optional block drawn just under today's stone (the
 *  backlog, beside the missed stones it is about), so today's Start comes
 *  first and the page lands on both. */
export default function QuestMap({ state, todayRef, focusSlot, onOpen, onStartToday, onCatchUp, onOpenAgent, justDone, glowMilestone, isMobile, trail,
  nudge = null, onNudgeAction, onNudgeDismiss }) {
  const amp = isMobile ? 58 : 92;
  const rootRef = useRef(null);
  const [mapW, setMapW] = useState(0);
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const read = () => setMapW(el.clientWidth);
    read();
    if (typeof ResizeObserver === "undefined") return undefined;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const stones = state.stones || [];
  const milestones = state.milestones || [];
  const todaySlot = state.today_slot;
  const place = isMobile ? { side: null } : calloutPlace(mapW, offsetFor(todaySlot, amp));
  const callout = (s) => (
    <TodayCallout state={state} task={state.today_task} onStart={onStartToday} onCatchUp={onCatchUp}
      onReview={() => onOpen({ ...s, isTodaySlot: true })} onOpenAgent={onOpenAgent} amp={amp} slot={s.slot}
      nudge={nudge} onNudgeAction={onNudgeAction} onNudgeDismiss={onNudgeDismiss} side={place.side} width={place.width} />
  );
  // Top to bottom: the last milestone (the finish) down to the start.
  const blocks = [...milestones].reverse().map((m, i) => {
    const mine = stones.filter((s) => s.slot >= m.first_slot && s.slot <= m.last_slot).reverse();
    return (
      <Fragment key={m.id}>
        <Plate milestone={m} isLast={i === 0} state={state} glow={glowMilestone === m.position} />
        {mine.map((s) => (
          <Fragment key={s.slot}>
            {s.slot === todaySlot && !place.side && callout(s)}
            <Stone
              ref={s.slot === focusSlot ? todayRef : undefined}
              stone={{ ...s, isTodaySlot: s.slot === todaySlot }}
              todayState={state.today_state}
              onOpen={onOpen}
              justDone={justDone === s.slot}
              amp={amp}
              label={stoneLabel(s, state.today)}
              beside={s.slot === todaySlot && place.side ? callout(s) : null}
            />
            {s.slot === todaySlot && trail && (
              <div data-today-trail style={{ padding: "4px 0 8px" }}>{trail}</div>
            )}
          </Fragment>
        ))}
      </Fragment>
    );
  });

  return (
    <div ref={rootRef} style={{ position: "relative", padding: "8px 0 24px" }}>
      {blocks}
      <div style={{ display: "flex", justifyContent: "center", paddingTop: 12 }}>
        <span style={{ fontFamily: SANS, fontSize: "0.9rem", fontWeight: 700, color: MUTED,
          background: WHITE, borderRadius: RADIUS.pill, padding: "6px 14px", border: `1px solid ${LINE}` }}>
          Started {formatDay(state.quest?.start_date)}
        </span>
      </div>
    </div>
  );
}
