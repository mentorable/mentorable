import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Glyph } from "../../Icons.jsx";
import {
  AMBER_BG, AMBER_LINE, AMBER_TEXT, BORDER, FOCUS_CLASS, PRESS_CLASS, RADIUS, SANS, TEXT, TEXT_MID, TEXT_MUTED, WHITE,
  useAgentInk,
} from "../../agentUi.js";
import { darken, lighten } from "../../../../lib/theme.js";
import { PAPER, PAPER_EDGE, PAPER_GRAIN, SR_ONLY } from "../BoardUi.js";
import { TapeLabel } from "../PinBoard.jsx";
import { TODO_GROUPS, dueState, groupTasks, taskLine } from "./todoRules.js";

// The To do zone, at the top of Beaker's cork board: what the student owes
// people who wrote back (a thank-you, their CV, times to meet). It is one
// sheet of notepaper pinned across the board, under its own strip of tape,
// split into three columns by when: Due now (today or late), This week (the
// next 7 days) and Later (after that, or no date), each with its count and
// soonest first. Every task shows; nothing folds away. An empty column says
// so in one short line. When the sheet is too narrow for three columns (a
// phone, a tablet, a narrow laptop window), the three groups stack.
//
// Each row says what to do and for whom ("Thank Elena Ruiz"), their title
// and organization, and when it is due in words ("Due today", "3 days
// late"); amber repeats the words for anything due today or late, never red.
// "Open" goes to the card's reply flow, where the draft waits; "Done" and
// "Dismiss" take the row off. No open tasks: the page does not draw the zone.
//
// `tasks` are the open tasks; `cardsById` the board's cards. onOpen(task),
// onDone(task), onDismiss(task); `busyIds` holds the rows whose change is
// being saved.

const ROW_RULE = "rgba(43, 87, 151, 0.16)";   // the paper's ruled lines, in the stamps' postal blue
const COL_RULE = "rgba(120, 92, 52, 0.2)";    // the fold between the columns

// Three columns need about 240px each for a row's three buttons side by
// side, plus the gutters and the sheet's padding; narrower, the groups stack.
const COLUMNS_MIN = 800;

function Pin({ accent, side }) {
  return (
    <span aria-hidden="true" style={{ position: "absolute", top: -7, [side]: 26, width: 18, height: 18, zIndex: 2,
      pointerEvents: "none" }}>
      <span style={{ position: "absolute", left: 6, top: 9, width: 16, height: 9, borderRadius: "50%",
        background: "rgba(50,30,10,0.32)", filter: "blur(2px)", transform: "rotate(28deg)" }} />
      <span style={{ position: "absolute", inset: 0, borderRadius: "50%",
        background: `radial-gradient(circle at 34% 30%, ${lighten(accent, 0.75)} 0 13%, ${lighten(accent, 0.2)} 26%, ${accent} 52%, ${darken(accent, 0.38)} 100%)`,
        boxShadow: `inset 0 -1.5px 1px ${darken(accent, 0.45)}, 0 1px 1px rgba(40,25,10,0.35)` }} />
    </span>
  );
}

function DueChip({ id, state }) {
  if (!state.text) return null;
  return (
    <span id={id} style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 26, padding: "2px 9px",
      boxSizing: "border-box", borderRadius: 6, fontFamily: SANS, fontSize: "0.9rem", fontWeight: 800, lineHeight: 1.25,
      fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap",
      ...(state.now
        ? { background: AMBER_BG, color: AMBER_TEXT, border: `1px solid ${AMBER_LINE}` }
        : { background: "rgba(255,255,255,0.7)", color: TEXT_MID, border: "1px solid rgba(120,92,52,0.22)" }) }}>
      {state.now && <Glyph kind="clock" size={14} />}
      {state.text}
    </span>
  );
}

function RowButton({ kind, onClick, busy, label, children, dataOpen }) {
  const ink = useAgentInk();
  const look = kind === "primary"
    ? { background: ink.button.bg, color: ink.button.fg, border: `2px solid ${ink.button.bg}` }
    : kind === "quiet"
      ? { background: "transparent", color: TEXT_MID, border: "1.5px solid transparent", textDecoration: "underline",
        textUnderlineOffset: 3 }
      : { background: WHITE, color: TEXT_MID, border: `1.5px solid ${BORDER}` };
  return (
    <button type="button" className={`${FOCUS_CLASS} ${kind === "primary" ? PRESS_CLASS : ""}`} onClick={onClick}
      aria-label={label} aria-disabled={busy || undefined} data-task-open={dataOpen}
      style={{ minHeight: 44, padding: kind === "quiet" ? "0 10px" : "0 14px", display: "inline-flex", alignItems: "center",
        justifyContent: "center", gap: 7, borderRadius: RADIUS.control, fontFamily: SANS, fontSize: "0.95rem",
        fontWeight: 700, cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1, whiteSpace: "nowrap", ...look }}>
      {children}
    </button>
  );
}

/** One task: what, for whom, when, then Open, Done and Dismiss. */
function TodoRow({ line, first, busy, onOpen, onSettle }) {
  const { task, what, who, due } = line;
  const whatId = `ob-task-${task.id}`;
  return (
    <li aria-busy={busy || undefined}
      style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px 18px", padding: "12px 2px",
        minHeight: 44, borderTop: first ? "none" : `1px solid ${ROW_RULE}` }}>
      {/* In a column the buttons wrap under the words; on a wide stacked
          sheet (a tablet) they sit to the right, as one line per task. */}
      <div style={{ flex: "1 1 260px", minWidth: 0 }}>
        <p id={whatId} style={{ margin: 0, fontFamily: SANS, fontSize: "1.05rem", fontWeight: 800, color: TEXT,
          lineHeight: 1.35, overflowWrap: "anywhere" }}>
          {what}
        </p>
        {who && (
          <p style={{ margin: "3px 0 0", fontFamily: SANS, fontSize: "0.95rem", fontWeight: 500, color: TEXT_MUTED,
            lineHeight: 1.4, overflowWrap: "anywhere" }}>
            {who}
          </p>
        )}
        {due.text && (
          <div style={{ marginTop: 7 }}>
            <DueChip id={`${whatId}-due`} state={due} />
          </div>
        )}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, flex: "0 0 auto" }}>
        <RowButton kind="primary" dataOpen={task.id} busy={busy} label={`Open, ${what}`}
          onClick={() => { if (!busy) onOpen(task); }}>
          Open
        </RowButton>
        <RowButton kind="secondary" busy={busy} label={`Done, ${what}`} onClick={() => onSettle(task, "done")}>
          <Glyph kind="check" size={15} />
          Done
        </RowButton>
        <RowButton kind="quiet" busy={busy} label={`Dismiss, ${what}`} onClick={() => onSettle(task, "dismiss")}>
          Dismiss
        </RowButton>
      </div>
    </li>
  );
}

/** One group (Due now, This week, Later): its heading with the count, then
 *  its rows, or one short line when it is empty. */
function TodoGroup({ group, lines, columns, index, busyIds, onOpen, onSettle }) {
  const id = `ob-todo-${group.key}`;
  const n = lines.length;
  const amber = group.key === "now" && n > 0;
  const edge = columns
    ? { padding: index === 0 ? "0 18px 0 0" : index === TODO_GROUPS.length - 1 ? "0 0 0 18px" : "0 18px",
      borderLeft: index === 0 ? "none" : `1px solid ${COL_RULE}` }
    : { padding: index === 0 ? "0 0 6px" : "14px 0 6px", borderTop: index === 0 ? "none" : `1px solid ${COL_RULE}` };
  return (
    <div style={{ minWidth: 0, ...edge }}>
      <h4 id={id} style={{ margin: 0, padding: "2px 0 6px", display: "flex", alignItems: "center", gap: 8,
        fontFamily: SANS, fontSize: "1.05rem", fontWeight: 800, lineHeight: 1.3, color: amber ? AMBER_TEXT : TEXT }}>
        {amber && <Glyph kind="clock" size={16} />}
        {group.label}
        <span aria-hidden="true" style={{ fontWeight: 700, color: amber ? AMBER_TEXT : TEXT_MID,
          fontVariantNumeric: "tabular-nums" }}>
          {n}
        </span>
        <span style={SR_ONLY}>, {n} {n === 1 ? "thing" : "things"}</span>
      </h4>
      {n ? (
        <ul aria-labelledby={id} style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {lines.map((line, i) => (
            <TodoRow key={line.task.id} line={line} first={i === 0} busy={!!busyIds?.has(line.task.id)}
              onOpen={onOpen} onSettle={onSettle} />
          ))}
        </ul>
      ) : (
        <p style={{ margin: 0, padding: "8px 2px 10px", fontFamily: SANS, fontSize: "0.95rem", fontWeight: 500,
          color: TEXT_MUTED, lineHeight: 1.4 }}>
          {group.empty}
        </p>
      )}
    </div>
  );
}

export default function TodoZone({ tasks, cardsById, today, mobile = false, busyIds, onOpen, onDone, onDismiss }) {
  const ink = useAgentInk();
  const headingRef = useRef(null);
  const sheetRef = useRef(null);
  const focusNext = useRef(null);   // the id of the row to focus once one leaves, or "heading"
  const [columns, setColumns] = useState(!mobile);

  const groups = groupTasks(tasks, today).map((g) => ({
    ...g, lines: g.tasks.map((t) => ({ task: t, ...taskLine(t, cardsById), due: dueState(t, today) })),
  }));
  // Reading order: down Due now, then This week, then Later.
  const order = groups.flatMap((g) => g.tasks);
  const anyNow = groups[0].tasks.length > 0;

  // Three columns only when the sheet is wide enough for them; measured on
  // the sheet itself, so the sidebar being open or folded counts too.
  useLayoutEffect(() => {
    const el = sheetRef.current;
    if (!el) return undefined;
    const fit = () => setColumns(!mobile && el.clientWidth >= COLUMNS_MIN);
    fit();
    if (typeof window === "undefined" || !window.ResizeObserver) return undefined;
    const ro = new window.ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mobile]);

  // A row that went (done or dismissed) hands focus to the next one in
  // reading order, so a keyboard stays in the list; with none after it, to
  // the one before, then to the zone's heading.
  useEffect(() => {
    const want = focusNext.current;
    if (!want) return;
    focusNext.current = null;
    const el = want !== "heading" && document.querySelector(`[data-task-open="${CSS.escape(want)}"]`);
    if (el) el.focus();
    else headingRef.current?.focus();
  }, [tasks]);

  const settle = (task, how) => {
    if (busyIds?.has(task.id)) return;
    const k = order.findIndex((t) => t.id === task.id);
    const next = order[k + 1] || order[k - 1];
    focusNext.current = next ? next.id : "heading";
    (how === "done" ? onDone : onDismiss)(task);
  };

  const headingId = "ob-zone-todo";
  return (
    <section aria-labelledby={headingId} style={{ minWidth: 0, marginBottom: mobile ? 34 : 40 }}>
      <div style={{ marginBottom: 18 }}>
        <TapeLabel id={headingId} ref={headingRef} label="To do" count={tasks.length} due={anyNow} tilt={-1.2}
          unit={["thing to do", "things to do"]} />
      </div>

      <div ref={sheetRef} style={{ position: "relative", borderRadius: 3, border: `1px solid ${PAPER_EDGE}`,
        background: `${PAPER_GRAIN}, linear-gradient(176deg, #fdf9ef 0%, ${PAPER} 60%, #f6efdd 100%)`,
        boxShadow: "0 1px 1px rgba(70,45,15,0.16), 0 9px 18px -8px rgba(70,45,15,0.42)",
        transform: mobile ? "none" : "rotate(-0.2deg)", padding: mobile ? "16px 12px 8px" : "18px 22px 8px" }}>
        <Pin accent={ink.accent} side="left" />
        <Pin accent={ink.accent} side="right" />

        <div style={columns
          ? { display: "grid", gridTemplateColumns: `repeat(${TODO_GROUPS.length}, minmax(0, 1fr))` }
          : { display: "block" }}>
          {groups.map((g, i) => (
            <TodoGroup key={g.key} group={g} lines={g.lines} columns={columns} index={i} busyIds={busyIds}
              onOpen={onOpen} onSettle={settle} />
          ))}
        </div>
      </div>
    </section>
  );
}
