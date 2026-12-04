import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { fetchTaskOutcome, formatDay } from "../../lib/quest.js";
import { clearQuestTask, questTaskFor } from "../../lib/questLink.js";
import Spinner from "../common/Spinner.jsx";
import { FOCUS_CLASS, RADIUS, SURFACE } from "../ui/tokens.js";
import { Button, Heading, INPUT_CLASS, SR_ONLY, Sheet, Tip, inputStyle } from "../ui/kit.jsx";
import {
  SANS, INK, MID, MUTED, LINE, AMBER,
  Chunky, ErrorLine, FLAME_GROWS_AT, Flame, GrowingFlame, useQuestColors,
} from "./questUi.jsx";
import { AgentTaskButton, crewName } from "./QuestPanels.jsx";

function useCountUp(target, run) {
  const reduce = useReducedMotion();
  const [value, setValue] = useState(run && !reduce ? 0 : target);
  useEffect(() => {
    if (!run || reduce) { setValue(target); return; }
    let raf, start;
    const tick = (t) => {
      start ??= t;
      const p = Math.min(1, (t - start) / 700);
      setValue(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, run, reduce]);
  return value;
}

function Label({ children, color }) {
  return (
    <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.95rem", fontWeight: 800, color }}>{children}</p>
  );
}

/** The advisor's words: the kit's guide line, as everywhere else on Quest. */
function Bubble({ children }) {
  return <Tip advisor name="Your advisor">{children}</Tip>;
}

function TheirWords({ children }) {
  return (
    <div style={{ background: SURFACE, border: `1px solid ${LINE}`, borderRadius: RADIUS.control, padding: "8px 12px", fontFamily: SANS,
      fontSize: "1rem", color: MID, lineHeight: 1.55, whiteSpace: "pre-wrap" }}>
      {children}
    </div>
  );
}

function Reward({ result, streak }) {
  const c = useQuestColors();
  const xp = useCountUp(result.xp_gained, true);
  const leveled = result.level_after > result.level_before;
  const grew = result.on_time && streak === FLAME_GROWS_AT;
  return (
    <div aria-hidden="true" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, margin: "4px 0 16px" }}>
      <motion.span
        initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 420, damping: 18 }}
        style={{ fontFamily: SANS, fontWeight: 800, fontSize: "1.1rem", color: c.button.fg, background: c.button.bg,
          borderRadius: RADIUS.control, padding: "6px 12px", fontVariantNumeric: "tabular-nums" }}>
        +{xp} XP
      </motion.span>
      {result.on_time ? (
        <span style={{ display: "flex", alignItems: "center", gap: 6, fontFamily: SANS, fontWeight: 800, fontSize: "1rem", color: INK }}>
          {grew ? <GrowingFlame size={22} streak={streak} /> : <Flame size={22} animate streak={streak} />} {streak} day streak
        </span>
      ) : (
        <span style={{ fontFamily: SANS, fontWeight: 700, fontSize: "0.95rem", color: MUTED }}>
          Caught up. One less to catch up on.
        </span>
      )}
      {leveled && (
        <motion.span
          initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: [0.4, 1.2, 1], opacity: 1 }}
          transition={{ duration: 0.6, delay: 0.25 }}
          style={{ fontFamily: SANS, fontWeight: 800, fontSize: "0.95rem", color: c.onSoft, background: c.softer,
            border: `1px solid ${c.text}`, borderRadius: RADIUS.control, padding: "4px 10px" }}>
          Level {result.level_after}
        </motion.span>
      )}
      {grew && (
        <motion.p initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.9, duration: 0.3 }}
          style={{ flexBasis: "100%", margin: 0, fontFamily: SANS, fontWeight: 700, fontSize: "0.95rem", color: MUTED }}>
          {FLAME_GROWS_AT} days. Your flame grew.
        </motion.p>
      )}
    </div>
  );
}

/** What the reward says, in one sentence for a screen reader (the animated
 *  count would otherwise be read out number by number, or not at all). */
function rewardText(result, streak) {
  if (!result) return "";
  const parts = [`Checked in. Plus ${result.xp_gained} XP.`];
  parts.push(result.on_time ? `${streak} day streak.` : "Caught up. One less to catch up on.");
  if (result.level_after > result.level_before) parts.push(`Level ${result.level_after}.`);
  if (result.milestone_completed) parts.push(`Milestone ${result.milestone_completed.position} complete.`);
  return parts.join(" ");
}

function Resources({ slot, task, find, canSearch }) {
  const c = useQuestColors();
  const [found, setFound] = useState(null);      // { resources, left } from a search made in this sheet
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [spent, setSpent] = useState(false);     // the searches are used up

  const list = found ? found.resources : task.resources;   // null: never searched
  const search = async () => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      setFound(await find(slot));
    } catch (e) {
      if (e.code === "QUEST_BUDGET") setSpent(true);
      setError(e.message || "Could not look up resources right now. Try again in a bit.");
    } finally {
      setBusy(false);
    }
  };

  // A finished task shows what was saved and never offers a new search.
  if (list === null && !canSearch) return null;

  return (
    <section aria-label="Resources" style={{ marginTop: 22, paddingTop: 16, borderTop: `1px solid ${LINE}` }}>
      <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.95rem", fontWeight: 800, color: INK }}>
        Resources <span style={{ fontWeight: 600, color: MUTED }}>(optional)</span>
      </p>

      {list === null && !spent && (
        <>
          <p style={{ margin: "4px 0 12px", fontFamily: SANS, fontSize: "0.9rem", color: MUTED, lineHeight: 1.5 }}>
            A few real pages that help with this task.
          </p>
          {busy ? (
            <div role="status" style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 0" }}>
              <Spinner size={18} color={c.text} />
              <span style={{ fontFamily: SANS, fontWeight: 700, fontSize: "0.9rem", color: MID }}>
                Looking for good pages. This takes a few seconds.
              </span>
            </div>
          ) : (
            <Chunky tone="quiet" small onClick={search}>{error ? "Try again" : "Find resources"}</Chunky>
          )}
        </>
      )}

      {list !== null && list.length === 0 && (
        <Tip tone="default" stamp="question" style={{ marginTop: 8 }}>
          Nothing solid turned up for this one. Your advisor in Chat can help you find a starting point.
        </Tip>
      )}

      {list !== null && list.length > 0 && (
        <ul style={{ listStyle: "none", margin: "10px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 10 }}>
          {list.filter((r) => typeof r.url === "string" && r.url.startsWith("https://")).map((r) => (
            <li key={r.url}>
              <a href={r.url} target="_blank" rel="noopener noreferrer" aria-label={`${r.title}, opens in a new tab`}
                className={FOCUS_CLASS}
                style={{ display: "block", textDecoration: "none", border: `1px solid ${LINE}`, borderRadius: RADIUS.control, padding: "10px 12px" }}>
                <span style={{ display: "block", fontFamily: SANS, fontWeight: 800, fontSize: "1rem", color: c.text, lineHeight: 1.35 }}>
                  {r.title}
                </span>
                {r.note && (
                  <span style={{ display: "block", marginTop: 3, fontFamily: SANS, fontSize: "0.9rem", color: MID, lineHeight: 1.5 }}>
                    {r.note}
                  </span>
                )}
                <span style={{ display: "block", marginTop: 4, fontFamily: SANS, fontWeight: 700, fontSize: "0.9rem", color: MUTED }}>
                  {r.domain}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}

      {found && found.left !== undefined && (
        <p role="status" style={{ margin: "10px 0 0", fontFamily: SANS, fontSize: "0.9rem", color: MUTED }}>
          {found.left === 1 ? "1 search left" : `${found.left} searches left`}.
        </p>
      )}
      <ErrorLine>{error}</ErrorLine>
    </section>
  );
}

export default function CheckInSheet({
  slot, stone, today, task, loading, loadError, onRetry, onSubmit, onAnswer, onFindResources, onClose,
  draft = "", onDraft, onOpenAgent, knownOutcome = null,
}) {
  const c = useQuestColors();
  // The page keeps what was typed per day, so closing the sheet by a tap on
  // the backdrop or Escape never loses it: reopening the day brings it back.
  const [body, setBody] = useState(draft);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [outcome, setOutcome] = useState(null);        // { checkin, result, state }
  const [answered, setAnswered] = useState(null);      // xp gained from the follow-up
  const [filledFrom, setFilledFrom] = useState(null);  // the agent whose outcome filled the box
  const box = useRef(null);
  const bodyRef = useRef(body);
  bodyRef.current = body;

  const review = task?.status === "done" && !outcome;
  const catchUp = stone && stone.state === "missed";

  useEffect(() => {
    if (task && task.status !== "done" && !outcome) box.current?.focus();
  }, [task, outcome]);

  // A task done with an agent: what happened there (built by the server from
  // the agent's own rows) fills the box, but only while it is still empty, so
  // nothing the student typed is ever replaced. The box stays usable while
  // this loads, and a failure just leaves it as it was. Checking in is still
  // the student's own tap. When the page already fetched it (opening the sheet
  // on the way back from the agent), that answer is used instead of asking again.
  const agentTask = task?.agent && task.status !== "done" ? task : null;
  useEffect(() => {
    if (!agentTask) return undefined;
    let live = true;
    const fill = (r) => {
      const line = r?.outcome?.line;
      if (!live || typeof line !== "string" || !line.trim() || bodyRef.current.trim()) return;
      setBody(line);
      onDraft?.(line);
      setFilledFrom(crewName(r.outcome.agent || agentTask.agent));
    };
    if (knownOutcome?.line) fill({ outcome: knownOutcome });
    else {
      fetchTaskOutcome(slot)
        .then(fill)
        .catch(() => { /* no pre-fill; the check-in works as always */ });
    }
    return () => { live = false; };
  }, [agentTask?.id, slot]); // once per task, not on every keystroke

  const submit = async () => {
    const text = body.trim();
    if (!text || busy) return;
    setBusy(true); setError(null);
    try {
      setOutcome(await onSubmit(slot, text));
      onDraft?.("");
      // The agent page's "this is today's task" link has done its job, when
      // it was this task's (checking in another day leaves it alone).
      const kept = task?.agent ? questTaskFor(task.agent) : null;
      if (kept && String(kept.id) === String(task.id)) clearQuestTask();
    } catch (e) {
      setError(e.message || "That did not go through. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const sendAnswer = async () => {
    const text = answer.trim();
    if (!text || busy) return;
    setBusy(true); setError(null);
    try {
      const r = await onAnswer(outcome.checkin.id, text);
      setAnswered(r.xp_gained);
      // The page applies outcome.state when the sheet closes, so the bonus
      // has to land in it or the XP bar and nav chip show the pre-bonus total.
      if (r.stats) {
        setOutcome((prev) => (prev?.state ? { ...prev, state: { ...prev.state, stats: r.stats } } : prev));
      }
    } catch (e) {
      setError(e.message || "That did not go through. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const close = () => onClose(outcome);
  const heading = catchUp
    ? `Catch-up for ${formatDay(stone.date)}`
    : stone && stone.date === today ? "Today" : stone ? formatDay(stone.date) : "";

  return (
    <Sheet onClose={close} locked={busy} label={task ? task.title : "Task"} width={560}>
      {/* Mounted from the start, so the reward is announced when it lands. */}
      <p role="status" style={SR_ONLY}>{outcome?.result ? rewardText(outcome.result, outcome.state?.stats?.streak || 0) : ""}</p>
      {loading && (
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "28px 4px" }}>
          <Spinner size={22} color={c.text} />
          <span style={{ fontFamily: SANS, fontWeight: 700, color: MID }}>Setting up your task...</span>
        </div>
      )}

      {!loading && loadError && (
        <div style={{ padding: "12px 0" }}>
          <ErrorLine>{loadError}</ErrorLine>
          <div style={{ marginTop: 16, display: "flex", gap: 10 }}>
            <Chunky onClick={onRetry}>Try again</Chunky>
            <Button onClick={close}>Close</Button>
          </div>
        </div>
      )}

      {!loading && task && (
        <>
          <Label color={catchUp ? AMBER : c.text}>
            {heading}{!review && !outcome ? `, about ${task.est_minutes} min` : ""}
          </Label>
          <Heading style={{ margin: "6px 0 8px" }}>
            {task.title}
          </Heading>
          {task.detail && (
            <p style={{ margin: "0 0 16px", fontFamily: SANS, fontSize: "1rem", color: MID, lineHeight: 1.6 }}>
              {task.detail}
            </p>
          )}
          {task.fallback && !review && !outcome && (
            <p style={{ margin: "-6px 0 16px", fontFamily: SANS, fontSize: "0.9rem", color: MUTED }}>
              A simple task this time. The next ones will be tailored to you again.
            </p>
          )}

          {review && task.checkin && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <TheirWords>{task.checkin.body}</TheirWords>
              {task.checkin.reply && <Bubble>{task.checkin.reply}</Bubble>}
              {task.checkin.followup && task.checkin.followup_answer && (
                <>
                  <Bubble>{task.checkin.followup}</Bubble>
                  <TheirWords>{task.checkin.followup_answer}</TheirWords>
                </>
              )}
              <Resources slot={slot} task={task} find={onFindResources} canSearch={false} />
              <div style={{ marginTop: 6 }}><Chunky tone="quiet" full onClick={close}>Close</Chunky></div>
            </div>
          )}

          {!review && !outcome && (
            <>
              {/* The agent this task was meant for, one tap away; the check-in
                  below stays the way to finish the day. */}
              <AgentTaskButton task={task} onOpen={onOpenAgent} full style={{ marginBottom: 16 }} />
              <label htmlFor="quest-checkin" style={{ display: "block", fontFamily: SANS, fontWeight: 700,
                fontSize: "1rem", color: INK, marginBottom: 8 }}>
                What did you do? Any result?
              </label>
              <textarea
                id="quest-checkin" ref={box} rows={3} value={body} maxLength={1000}
                aria-describedby={filledFrom && body.trim() ? "quest-checkin-filled" : undefined}
                onChange={(e) => { setBody(e.target.value); onDraft?.(e.target.value); }}
                onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(); }}
                placeholder="One or two lines is plenty."
                className={INPUT_CLASS} style={{ ...inputStyle, resize: "vertical", minHeight: 88 }}
              />
              {filledFrom && body.trim() && (
                <p id="quest-checkin-filled" role="status"
                  style={{ margin: "6px 0 0", fontFamily: SANS, fontSize: "0.9rem", fontWeight: 600, color: MUTED, lineHeight: 1.5 }}>
                  Filled in from {filledFrom}. Add anything you want before checking in.
                </p>
              )}
              <ErrorLine>{error}</ErrorLine>
              <div style={{ marginTop: 16 }}>
                <Chunky full onClick={submit} disabled={!body.trim() || busy}>
                  {busy ? "Checking in..." : "Check in"}
                </Chunky>
              </div>
              <Resources slot={slot} task={task} find={onFindResources} canSearch />
            </>
          )}

          {outcome && (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
              {outcome.result && <Reward result={outcome.result} streak={outcome.state?.stats?.streak || 0} />}
              {outcome.already && (
                <p style={{ fontFamily: SANS, fontWeight: 700, color: MUTED, margin: "0 0 12px" }}>
                  This one was already checked in.
                </p>
              )}
              {outcome.checkin?.reply && <Bubble>{outcome.checkin.reply}</Bubble>}

              {outcome.checkin?.followup && !outcome.checkin?.followup_answer && answered === null && (
                <div style={{ marginTop: 14 }}>
                  <Bubble>{outcome.checkin.followup}</Bubble>
                  <textarea
                    rows={2} value={answer} maxLength={500} onChange={(e) => setAnswer(e.target.value)}
                    placeholder="Answer for +5 XP, or skip it."
                    aria-label="Your answer"
                    className={INPUT_CLASS} style={{ ...inputStyle, marginTop: 10, resize: "vertical" }}
                  />
                  <ErrorLine>{error}</ErrorLine>
                  <div style={{ display: "flex", gap: 10, marginTop: 12, alignItems: "center" }}>
                    <Chunky small onClick={sendAnswer} disabled={!answer.trim() || busy}>
                      {busy ? "Sending..." : "Answer"}
                    </Chunky>
                    <Button kind="quiet" onClick={close}>Skip</Button>
                  </div>
                </div>
              )}
              {answered !== null && (
                <p style={{ fontFamily: SANS, fontWeight: 800, color: c.text, margin: "12px 0 0" }}>
                  +{answered} XP. Noted.
                </p>
              )}

              {(answered !== null || !outcome.checkin?.followup || outcome.checkin?.followup_answer) && (
                <div style={{ marginTop: 18 }}>
                  <Chunky full onClick={close}>
                    {outcome.result?.quest_completed ? "See the finish" : outcome.result?.milestone_completed ? "Next" : "Done"}
                  </Chunky>
                </div>
              )}
            </motion.div>
          )}
        </>
      )}
    </Sheet>
  );
}
