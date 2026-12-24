import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { requireUser } from "../lib/auth.js";
import { agentErrorMessage, agentsApi, finishGmailReturn } from "../lib/agentsApi.js";
import { BEAKER_LINES } from "../lib/agents/registry.js";
import {
  STAGES, addContact, beakerBudget, budgetText, defaultFollowUpOn, deleteContact, followUpDue, groupByStage,
  isWaiting, lastSentAt, loadBoard, loadTasks, moveContact, placeAt, queueByContact, sentStampFor, stageLabel, toContact,
  topPosition, updateContact, daysSinceSent, withQueue,
} from "../lib/outreach.js";
import { ArrowGlyph, Glyph } from "../components/agents/Icons.jsx";
import {
  AMBER_TEXT, BG, BORDER, FOCUS_CLASS, PRESS_CLASS, RADIUS, SANS, TEXT, TEXT_MID, TEXT_MUTED, WHITE, useAgentInk,
} from "../components/agents/agentUi.js";
import PinBoard, { PinBoardSkeleton, zonesFor } from "../components/agents/outreach/PinBoard.jsx";
import BoardEmpty from "../components/agents/outreach/BoardEmpty.jsx";
import BeachScene from "../components/agents/outreach/BeachScene.jsx";
import BoardToast from "../components/agents/outreach/BoardToast.jsx";
import ContactDrawer from "../components/agents/outreach/ContactDrawer.jsx";
import GmailConnectSheet from "../components/agents/outreach/GmailConnectSheet.jsx";
import SendStrip from "../components/agents/outreach/list/SendStrip.jsx";
import TodoZone from "../components/agents/outreach/todo/TodoZone.jsx";
import OutcomeSheet from "../components/agents/outreach/todo/OutcomeSheet.jsx";
import {
  dueNowCount, goesOnPortfolio, openTasks, outcomeOf, taskLine, taskPath,
} from "../components/agents/outreach/todo/todoRules.js";
import { useSendQueue } from "../components/agents/outreach/list/useSendQueue.js";
import { pageLinkIn } from "../components/agents/outreach/ContactForm.jsx";
import { SR_ONLY, boardRing } from "../components/agents/outreach/BoardUi.js";
import { BLOCK_COPY, researchBlock } from "../components/agents/outreach/options.js";
import { SIDEBAR_WIDTH } from "../components/common/Sidebar.jsx";
import { useIsMobile } from "../hooks/useIsMobile.js";

// Beaker's board (/agents/outreach): everyone the student is reaching out to,
// from a first idea to a finished conversation, in six stages. Cards come
// from Beaker's searches and drafts and from the student's own hand (free).
// Calm shell, playful pelican: the cards are envelopes pinned to a cork board
// (PinBoard), in zones by where they stand, under Beaker's beach desk.
//
// After a Send all the strip over the board (SendStrip) follows the emails as
// the backend sends them, and the cards move as they go. The list they came
// from, and the list of follow-ups that are due, open from their zones.
//
// When someone writes back and the student pastes the reply on the card,
// what they now owe (a thank-you, their CV, times to meet) becomes a task.
// Open tasks sit in the To do zone at the top of the board, soonest first:
// "Open" goes to the card's reply flow, "Done" and "Dismiss" take one off.
// Tasks are read through the student's own rows (RLS) and changed through
// the backend, which checks the dates. A card that ends (moved to Closed, or
// its flag pressed in Done) asks "How did it end?" (OutcomeSheet).
//
// Moves are optimistic: the card jumps at once and jumps back, with a
// message, if the save fails. Desktop drags between zones; every card also
// has a "Move to" menu, the only way on a phone.

// The real calls. The page takes them as one object so it can be driven with
// made-up data when checking it by hand (see CollegeListPage).
const REAL_API = {
  requireUser, loadBoard, addContact, updateContact, moveContact, deleteContact,
  loadTasks: (userId) => loadTasks({ userId, status: "open" }),
  updateTask: (id, patch) => agentsApi.updateTask(id, patch),
  setOutcome: (contactId, outcome) => agentsApi.setOutcome(contactId, outcome),
  status: () => agentsApi.status(),
  getQueue: () => agentsApi.getQueue(), cancelQueue: () => agentsApi.cancelQueue(), resumeQueue: () => agentsApi.resumeQueue(),
  googleConnect: (returnTo) => agentsApi.googleConnect(returnTo), googleFinish: (code) => agentsApi.googleFinish(code),
};

// What the Google connect sends back to (see the backend's safe_return_to).
const GMAIL_NOTES = {
  connected: { message: "Gmail is connected. Beaker can send the emails you approve, and nothing else.", tone: "info" },
  denied: { message: "Gmail wasn't connected. You can still copy any email and send it yourself.", tone: "info" },
  no_send: { message: "Gmail wasn't connected: the \u201cSend email on your behalf\u201d box was left unticked. Connect again from a draft and tick it.", tone: "info" },
  error: { message: "Couldn't connect Gmail just now. Try again from a draft.", tone: "error" },
  expired: { message: "That Gmail connection took too long to finish. Connect again from a draft.", tone: "error" },
  wrong_account: { message: "That Gmail connection was started from a different Mentorable account, so it wasn't saved.", tone: "error" },
};
const LIST = "/agents/outreach/list";

/** The tasks a read answered with: a list, or { tasks: [...] }. */
const taskRows = (r) => (Array.isArray(r) ? r : Array.isArray(r?.tasks) ? r.tasks : []);

/** The emails a Send all just queued (?queued=48, set by the list page), or 0. */
function readQueued(search) {
  let n = 0;
  try { n = Number(new URLSearchParams(search || "").get("queued")); } catch { n = 0; }
  return Number.isInteger(n) && n > 0 && n <= 50 ? n : 0;
}

/** The find with the most recent drafts still to send, as { id, count }, when
 *  there are at least two: one list, rather than one page after another. */
function listToSend(cards) {
  const byFind = new Map();
  for (const c of cards) {
    if (!c.find_id || lastSentAt(c) || isWaiting(c) || (c.stage !== "drafted" && c.stage !== "to_contact")) continue;
    const f = byFind.get(c.find_id) || { id: c.find_id, count: 0, at: "" };
    f.count += 1;
    if ((c.created_at || "") > f.at) f.at = c.created_at;
    byFind.set(c.find_id, f);
  }
  return [...byFind.values()].filter((f) => f.count > 1).sort((a, b) => (a.at < b.at ? 1 : -1))[0] || null;
}

const newPath = (params) => {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  return q ? `/agents/outreach/new?${q}` : "/agents/outreach/new";
};

export default function OutreachBoardPage({ navigate, api = REAL_API }) {
  const isMobile = useIsMobile();
  const ink = useAgentInk();
  const [phase, setPhase] = useState("loading");    // loading | ready | error
  const [userId, setUserId] = useState(null);
  const [cards, setCards] = useState([]);
  const [status, setStatus] = useState(null);       // agentsApi.status(), once it answers
  const [drawer, setDrawer] = useState(null);       // { mode: "add" } | { mode: "edit", id }
  const [pending, setPending] = useState(() => new Set());
  const [toast, setToast] = useState(null);
  const [announce, setAnnounce] = useState("");
  const [reconnecting, setReconnecting] = useState(false);   // the Gmail sheet, from a paused strip
  const [tasks, setTasks] = useState([]);           // outreach_tasks rows; only open ones are shown
  const [ending, setEnding] = useState(null);       // the card "How did it end?" is open for
  const alive = useRef(true);
  const toastTimer = useRef(null);
  const focusAfterMove = useRef(null);
  const boardHeadingRef = useRef(null);
  const addButtonRef = useRef(null);

  const notify = useCallback((message, tone = "info") => {
    clearTimeout(toastTimer.current);
    setToast({ message, tone, key: Date.now() });
    toastTimer.current = setTimeout(() => setToast(null), tone === "error" ? 7000 : 4500);
  }, []);

  // Emails went out, or stopped waiting: the cards and the counts follow. A
  // card being moved right now keeps its place until its own save lands.
  const pendingNow = useRef(pending);
  pendingNow.current = pending;
  const userNow = useRef(null);
  // Tasks are a side read: the board works without them (no zone is drawn).
  const readTasks = useCallback((uid) => {
    if (!uid || !api.loadTasks) return;
    Promise.resolve(api.loadTasks(uid))
      .then((r) => { if (alive.current) setTasks(taskRows(r)); })
      .catch((e) => console.warn("[outreach] tasks failed:", e?.code || e?.name || "error"));
  }, [api]);
  const refreshAll = useCallback(async () => {
    if (!userNow.current) return;
    api.status().then((s) => { if (alive.current && s) setStatus(s); }).catch(() => {});
    readTasks(userNow.current);
    try {
      const rows = await api.loadBoard(userNow.current);
      if (alive.current && !pendingNow.current.size) setCards(rows);
    } catch { /* the next change reads it again */ }
  }, [api, readTasks]);
  const { queue, seed, refresh: refreshQueue, cancel, resume } = useSendQueue(api, refreshAll);

  const load = useCallback(async () => {
    setPhase("loading");
    let user = null;
    try { user = await api.requireUser(); } catch { user = null; }
    if (!alive.current) return;
    if (!user) { navigate?.("/auth"); return; }
    setUserId(user.id);
    userNow.current = user.id;
    // What is left to spend, and Gmail, come from the backend; the board works without them.
    // The status call is also when the backend adds a due check-in task, so
    // the tasks are read again once it has answered.
    api.status()
      .then((s) => {
        if (!alive.current) return;
        setStatus(s || null); seed(s?.queue);
        if (Number.isInteger(s?.tasks_open)) readTasks(user.id);
      })
      .catch((e) => console.warn("[outreach] status failed:", e));
    readTasks(user.id);
    try {
      const rows = await api.loadBoard(user.id);
      if (!alive.current) return;
      setCards(rows);
      setPhase("ready");
    } catch (e) {
      console.error("[outreach] board load failed:", e);
      if (alive.current) setPhase("error");
    }
  }, [api, navigate, seed, readTasks]);

  useEffect(() => {
    alive.current = true;
    load();
    return () => { alive.current = false; clearTimeout(toastTimer.current); };
  }, [load]);

  // Back from connecting Gmail: finish the connection (the server saves it
  // only for the student who started it), say how it went, and drop the flag
  // from the URL. A connection that came back carries on a paused send by
  // itself, so the strip is read again. Or back from a Send all: say so.
  useEffect(() => {
    const { search, pathname } = window.location;
    const sent = readQueued(search);
    if (sent) {
      notify(BEAKER_LINES.queued(sent));
      navigate?.(pathname, { replace: true });
      return undefined;
    }
    let cancelled = false;
    (async () => {
      const outcome = await finishGmailReturn(search, api);
      const note = outcome && (GMAIL_NOTES[outcome] || GMAIL_NOTES.error);
      if (cancelled || !note) return;
      notify(note.message, note.tone);
      navigate?.(pathname, { replace: true });
      if (outcome === "connected") { refreshAll(); refreshQueue(); }
    })();
    return () => { cancelled = true; };
  }, [api, navigate, notify, refreshAll, refreshQueue]);

  // Each card with its place in the send queue, which its own row doesn't hold.
  const shown = useMemo(() => withQueue(cards, queueByContact(status, queue)), [cards, status, queue]);
  const grouped = useMemo(() => groupByStage(shown), [shown]);
  const today = new Date();
  // "2 searches left, 50 emails left to send today", once the status has answered.
  const budget = beakerBudget(status);
  const counts = budgetText(budget);
  // Nothing new can start: no drafts left (a named person needs one, and so
  // does every pick from a search). Everything else on the board still works.
  const block = researchBlock(status);
  const stop = block ? BLOCK_COPY[block] : null;
  // Out of searches but not drafts: Beaker can still write to someone named.
  const noFinds = !stop && budget.finds === 0;
  // A search waiting on its picks, or still writing; else (the named path) a
  // try waiting on one answer.
  const openFind = status?.open_find?.id ? status.open_find : null;
  const openTry = !openFind && status?.open_try?.id ? status.open_try : null;
  const due = shown.filter((c) => followUpDue(c, today))
    .sort((a, b) => (daysSinceSent(b, today) ?? 0) - (daysSinceSent(a, today) ?? 0));
  const todo = useMemo(() => openTasks(tasks), [tasks]);
  const todoNow = dueNowCount(todo, today);
  const cardsById = useMemo(() => new Map(shown.map((c) => [c.id, c])), [shown]);

  // After a move from the menu, focus follows the card to its new place (or,
  // if it is gone, lands on the board's heading).
  useEffect(() => {
    const id = focusAfterMove.current;
    if (!id) return;
    focusAfterMove.current = null;
    const btn = [...document.querySelectorAll("[data-move-for]")].find((el) => el.dataset.moveFor === id);
    if (btn) btn.focus();
    else boardHeadingRef.current?.focus();
  }, [cards]);

  const markPending = (ids, on) => setPending((prev) => {
    const next = new Set(prev);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    return next;
  });

  // ─── Moving ─────────────────────────────────────────────────────────────────

  const move = async (card, stage, index, { fromMenu = false } = {}) => {
    if (!userId || pending.has(card.id)) return;
    const column = grouped[stage] || [];
    const from = column.findIndex((c) => c.id === card.id);
    const list = column.filter((c) => c.id !== card.id);
    const at = Math.max(0, Math.min(index, list.length));
    if (from !== -1 && from === at) return;    // dropped where it already was

    const plan = placeAt(list, at);
    // Renumbering a neighbour whose own save is still in flight could race
    // it; that is rare enough to just skip this drop.
    if (plan.respace.some((r) => pending.has(r.id))) return;
    const extra = sentStampFor(card, stage);
    const shifted = new Map(plan.respace.map((r) => [r.id, r.position]));
    const touched = [card.id, ...shifted.keys()];
    const before = new Map(cards.filter((c) => touched.includes(c.id)).map((c) => [c.id, c]));
    const now = new Date().toISOString();

    setCards((prev) => prev.map((c) => {
      if (c.id === card.id) return toContact({ ...c, ...extra, stage, position: plan.position, updated_at: now });
      return shifted.has(c.id) ? { ...c, position: shifted.get(c.id) } : c;
    }));
    markPending(touched, true);
    if (fromMenu) focusAfterMove.current = card.id;

    let saved = null;
    try {
      saved = await api.moveContact(userId, card.id, stage, plan.position, extra);
      if (!alive.current) return;
      setCards((prev) => prev.map((c) => (c.id === saved.id ? saved : c)));
    } catch (e) {
      console.warn("[outreach] move failed:", e);
      if (!alive.current) return;
      if (fromMenu) focusAfterMove.current = card.id;   // back to the card, where it is again
      setCards((prev) => prev.map((c) => before.get(c.id) || c));
      markPending(touched, false);
      notify(`Couldn't move ${card.name}. It's back where it was.`, "error");
      return;
    }

    // Two cards shared a position: the others in the stage were renumbered
    // too. Any of those that did not save goes back to what the server has.
    if (plan.respace.length) {
      const results = await Promise.allSettled(
        plan.respace.map((r) => api.updateContact(userId, r.id, { position: r.position })));
      if (!alive.current) return;
      const byId = new Map(plan.respace.map((r, k) => [r.id, results[k]]));
      setCards((prev) => prev.map((c) => {
        const r = byId.get(c.id);
        if (!r) return c;
        return r.status === "fulfilled" && r.value ? r.value : (before.get(c.id) || c);
      }));
    }
    markPending(touched, false);
    setAnnounce(`${card.name} moved to ${stageLabel(stage)}.`);
    // Closing a card is when it ended: ask how, once (Not now records nothing).
    if (stage === "closed" && card.stage !== "closed" && !outcomeOf(card.outcome)) {
      setEnding({ ...card, ...saved, outcome: card.outcome ?? null });
    }
  };

  const moveToStage = (card, stage) => move(card, stage, 0, { fromMenu: true });
  // Move up or down past `next`, the neighbour shown beside it in its zone
  // (the stage's own order may hold cards shown elsewhere, like a due one).
  const reorder = (card, next, dir) => {
    const list = (grouped[card.stage] || []).filter((c) => c.id !== card.id);
    const j = list.findIndex((c) => c.id === next.id);
    if (j < 0) return;
    move(card, card.stage, dir === "up" ? j : j + 1, { fromMenu: true });
  };

  // ─── Opening, adding, editing ─────────────────────────────────────────────

  // A card Beaker made opens its email (the review page); its "..." button
  // opens the drawer for notes, the follow-up date and Delete. A card the
  // student made opens the drawer.
  const openCard = (card) => {
    if (card.created_by === "agent") navigate?.(`/agents/outreach/${card.id}`);
    else setDrawer({ mode: "edit", id: card.id });
  };
  const openDetails = (card) => setDrawer({ mode: "edit", id: card.id });

  const drawerCard = drawer?.mode === "edit" ? cards.find((c) => c.id === drawer.id) : null;

  /** Save the drawer's changes to `card`. Returns { saved, patch }: the card
   *  as saved (the same card, and an empty patch, when nothing changed).
   *  Throws, with a message fit to show. */
  const saveEdit = async (card, values) => {
    const patch = {};
    for (const key of ["name", "title", "organization", "email", "notes", "follow_up_on"]) {
      const was = card[key] ?? "";
      const now = values[key] ?? "";
      if (was !== now) patch[key] = key === "email" || key === "follow_up_on" ? (now || null) : now;
    }
    if (values.stage && values.stage !== card.stage) {
      const stamp = sentStampFor(card, values.stage);
      // The student's own date wins over the one a send would start.
      if ("follow_up_on" in patch) delete stamp.follow_up_on;
      Object.assign(patch, stamp, {
        stage: values.stage,
        position: topPosition((grouped[values.stage] || []).filter((c) => c.id !== card.id)),
      });
    }
    if (!Object.keys(patch).length) return { saved: card, patch };
    const saved = await api.updateContact(userId, card.id, patch);
    if (alive.current) setCards((prev) => prev.map((c) => (c.id === saved.id ? saved : c)));
    return { saved, patch };
  };

  const saveDrawer = async (values) => {
    if (drawer.mode === "add") {
      const stage = values.stage || "to_contact";
      let saved = await api.addContact(userId, { ...values, stage, position: topPosition(grouped[stage]) });
      // A card added straight into Sent was sent by hand: stamp it, which the
      // insert itself is not allowed to do.
      if (stage === "sent" && !lastSentAt(saved)) {
        try {
          saved = await api.updateContact(userId, saved.id, {
            manual_sent_at: new Date().toISOString(),
            ...(values.follow_up_on ? {} : { follow_up_on: defaultFollowUpOn() }),
          });
        } catch (e) {
          console.warn("[outreach] could not stamp a new Sent card:", e);
        }
      }
      if (!alive.current) return;
      setCards((prev) => [saved, ...prev.filter((c) => c.id !== saved.id)]);
      setDrawer(null);
      notify(`Added ${saved.name} to ${stageLabel(stage)}.`);
      return;
    }

    const card = drawerCard;
    if (!card) { setDrawer(null); return; }
    const { saved, patch } = await saveEdit(card, values);
    if (!alive.current) return;
    setDrawer(null);
    if (!Object.keys(patch).length) return;
    notify(patch.stage ? `Saved. ${saved.name} is in ${stageLabel(saved.stage)} now.` : "Saved.");
  };

  const deleteDrawerCard = async () => {
    const card = drawerCard;
    if (!card) return;
    await api.deleteContact(userId, card.id);
    if (!alive.current) return;
    setCards((prev) => prev.filter((c) => c.id !== card.id));
    // Its tasks go with it in the database; the zone follows at once.
    setTasks((prev) => prev.filter((t) => t.contact_id !== card.id && t.to_contact_id !== card.id));
    setDrawer(null);
    notify(`Deleted ${card.name}.`);
  };

  // "Draft with Beaker" on a card the student made: what they typed is saved
  // first (a failed save keeps the drawer open, with the message there), then
  // the flow starts from the name, the organization and any link in the
  // notes. Beaker's draft lands on a new card; the drawer says so.
  const draftWithBeaker = async (values) => {
    const card = drawerCard;
    if (card) await saveEdit(card, values);
    if (!alive.current) return;
    setDrawer(null);
    navigate?.(newPath({
      name: values.name.trim(), org: values.organization.trim(), url: pageLinkIn(values.notes),
    }));
  };

  const openEmail = () => {
    const card = drawerCard;
    setDrawer(null);
    if (card) navigate?.(`/agents/outreach/${card.id}`);
  };

  // ─── To do and outcomes ─────────────────────────────────────────────────────

  // Done or Dismiss: the row leaves at once and comes back, with a message,
  // if the change does not save. The backend holds the task's status.
  const settleTask = async (task, status) => {
    const { what } = taskLine(task, cardsById);
    const left = todo.filter((t) => t.id !== task.id).length;
    setTasks((prev) => prev.filter((t) => t.id !== task.id));
    // The zone goes with its last row: focus lands on the board's heading.
    if (!left) requestAnimationFrame(() => boardHeadingRef.current?.focus());
    try {
      await api.updateTask(task.id, { status });
      if (alive.current) notify(status === "done" ? `Done: ${what}.` : `Dismissed: ${what}.`);
    } catch (e) {
      console.warn("[outreach] task update failed:", e?.code || e?.name || "error");
      if (!alive.current) return;
      setTasks((prev) => (prev.some((t) => t.id === task.id) ? prev : [...prev, task]));
      notify(`Couldn't save that change to "${what}". It's back on your list.`, "error");
    }
  };

  const saveOutcome = async (card, outcome) => {
    const res = await api.setOutcome(card.id, outcome);
    if (!alive.current) return;
    // Recording an outcome closes the card on the backend: the board follows.
    const stage = STAGES.some((s) => s.key === res?.contact?.stage) ? res.contact.stage : outcome ? "closed" : null;
    setCards((prev) => prev.map((c) => (c.id === card.id ? { ...c, outcome, ...(stage ? { stage } : {}) } : c)));
    const o = outcomeOf(outcome);
    if (o && !goesOnPortfolio(outcome)) notify(`Saved. ${card.name}: ${o.short}.`);
  };

  // ─── Layout ─────────────────────────────────────────────────────────────────

  const pagePad = {
    minHeight: "100vh", background: BG, fontFamily: SANS, boxSizing: "border-box",
    // A little narrower at the sides than other pages: the board wants the room.
    padding: isMobile ? "1.25rem 1rem 6rem" : "2.25rem 1.5rem 4rem",
    paddingLeft: isMobile ? "1rem" : `calc(${SIDEBAR_WIDTH} + 1.5rem)`,
    "--ag-ring": boardRing(ink.accent),
  };

  // The beach lab across the top: the title, the way back, and (on a wide
  // screen) Beaker's line in a bubble beside it.
  const header = (says = null) => (
    <BeachScene title="Outreach" isMobile={isMobile} onBack={() => navigate?.("/agents")}
      state={phase === "loading" ? "thinking" : "idle"} says={says} />
  );

  if (phase !== "ready") {
    return (
      <div data-sidebar-offset style={pagePad}>
        <div style={{ maxWidth: 1400, margin: "0 auto", width: "100%" }}>
          {header(phase === "error" ? BEAKER_LINES.error : null)}
          {phase === "loading" ? (
            <div aria-busy="true">
              <p role="status" style={SR_ONLY}>Loading your board</p>
              <PinBoardSkeleton mobile={isMobile} />
            </div>
          ) : (
            <div style={{ maxWidth: 640 }}>
              <button type="button" className={`${FOCUS_CLASS} ${PRESS_CLASS}`} onClick={load}
                style={{ marginTop: 4, minHeight: 44, padding: "0 22px", borderRadius: RADIUS.control, border: "none",
                  background: ink.button.bg, color: ink.button.fg, fontFamily: SANS, fontSize: "1rem", fontWeight: 700,
                  cursor: "pointer" }}>
                Try again
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const empty = cards.length === 0;
  // Beaker always says something from the desk: why nothing new can start,
  // the invitation on an empty board, the follow-up that is due (the nudge
  // under it lists the cards), or hello.
  // Something owed to a person who wrote back comes before a follow-up.
  const hello = stop ? stop.line
    : empty ? (noFinds ? BLOCK_COPY.finds.line : BEAKER_LINES.boardEmpty)
    : todoNow ? BEAKER_LINES.todoDue(todoNow)
    : due.length ? BEAKER_LINES.nudge(due[0].name, daysSinceSent(due[0], today))
    : noFinds ? BLOCK_COPY.finds.line
    : BEAKER_LINES.boardHello;
  // Follow-ups that can go in their Gmail thread are written and sent together.
  const nudges = due.filter((c) => c.sent_via === "gmail").length;
  const toSend = listToSend(shown);
  const actions = {
    due: nudges > 1 && { label: `Write ${nudges} follow-ups`, onClick: () => navigate?.(`${LIST}?kind=followup`) },
    drafts: toSend && { label: `Open the list of ${toSend.count}`, onClick: () => navigate?.(`${LIST}?find=${encodeURIComponent(toSend.id)}`) },
  };
  const zones = zonesFor(grouped, due, today).map((z) => (actions[z.key] ? { ...z, action: actions[z.key] } : z));

  const connectGmail = async () => {
    const res = await api.googleConnect("/agents/outreach");
    if (!res?.url) throw new Error("Google did not answer. Try again.");
    window.location.href = res.url;
  };
  const reconnect = () => {
    if (status?.gmail?.configured === false) { notify(agentErrorMessage({ code: "not_configured" }), "error"); return; }
    setReconnecting(true);
  };

  return (
    <div data-sidebar-offset style={pagePad}>
      <div style={{ maxWidth: 1400, margin: "0 auto", width: "100%" }}>
        {header(hello)}


        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px 12px", margin: "18px 0 22px" }}>
          <button type="button" className={`${FOCUS_CLASS} ${stop ? "" : PRESS_CLASS}`}
            aria-disabled={!!stop || undefined} aria-describedby={counts || stop ? "ob-budget" : undefined}
            onClick={() => { if (!stop) navigate?.(newPath({})); }}
            style={{ minHeight: 48, padding: "0 22px", display: "inline-flex", alignItems: "center", gap: 9,
              borderRadius: RADIUS.control, border: stop ? `1.5px solid ${BORDER}` : "none",
              background: stop ? "#e9e6e1" : ink.button.bg, color: stop ? TEXT_MUTED : ink.button.fg,
              fontFamily: SANS, fontSize: "1.05rem", fontWeight: 800, cursor: stop ? "not-allowed" : "pointer" }}>
            <Glyph kind="letter" size={16} />
            New outreach
          </button>
          <button type="button" ref={addButtonRef} className={FOCUS_CLASS} onClick={() => setDrawer({ mode: "add" })}
            style={{ minHeight: 48, padding: "0 18px", borderRadius: RADIUS.control, border: `1.5px solid ${BORDER}`,
              background: WHITE, color: TEXT_MID, fontFamily: SANS, fontSize: "1rem", fontWeight: 700, cursor: "pointer" }}>
            Add a contact
          </button>
          {(counts || stop) && (
            <span id="ob-budget" style={{ display: "inline-flex", alignItems: "center", gap: 8, fontFamily: SANS,
              fontSize: "0.95rem", fontWeight: 700, color: stop ? AMBER_TEXT : TEXT_MUTED, fontVariantNumeric: "tabular-nums" }}>
              {stop ? (counts ? `${stop.title}. ${counts}` : stop.title) : counts}
              {stop && <span style={SR_ONLY}>. {stop.line}</span>}
            </span>
          )}
        </div>

        <SendStrip queue={queue} gmail={status?.gmail} onCancel={cancel} onResume={resume} onReconnect={reconnect}
          onOpen={(id) => navigate?.(`/agents/outreach/${id}`)}
          onCancelled={(n) => notify(n === 1 ? "Stopped. One email was not sent." : `Stopped. ${n} emails were not sent.`)}
          style={{ margin: "0 0 22px" }} />

        {(openFind || openTry) && (
          <div style={{ maxWidth: 760, margin: "-6px 0 22px", padding: "12px 12px 12px 16px", background: WHITE,
            borderStyle: "solid", borderWidth: "1px 1px 1px 4px", borderRadius: RADIUS.control,
            borderColor: `${BORDER} ${BORDER} ${BORDER} ${boardRing(ink.accent)}`,
            display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 14px" }}>
            <p style={{ flex: "1 1 260px", margin: 0, fontFamily: SANS, fontSize: "1rem", fontWeight: 600, color: TEXT, lineHeight: 1.5 }}>
              {openFind
                ? (openFind.status === "drafting"
                  ? "Beaker is writing your emails. Open them to start reading the ones that are ready."
                  : "Beaker found people for you. Pick who you'd like to write to.")
                : openTry.pending_question
                  ? "Beaker has one quick question before it can write your draft."
                  : "You have an outreach in progress."}
            </p>
            <button type="button" className={`${FOCUS_CLASS} ${PRESS_CLASS}`}
              onClick={() => navigate?.(newPath(openFind ? { find: openFind.id } : { try: openTry.id }))}
              style={{ minHeight: 44, padding: "0 16px", display: "inline-flex", alignItems: "center", gap: 8,
                borderRadius: RADIUS.control, border: "none", background: ink.button.bg, color: ink.button.fg,
                fontFamily: SANS, fontSize: "0.95rem", fontWeight: 700, cursor: "pointer" }}>
              Pick up where you left off
              <ArrowGlyph size={16} />
            </button>
          </div>
        )}

        {empty ? (
          <BoardEmpty stopped={!!stop} canFind={!noFinds} onNew={() => navigate?.(newPath({}))}
            onAdd={() => setDrawer({ mode: "add" })} />
        ) : (
          <>
            <h2 ref={boardHeadingRef} tabIndex={-1} style={SR_ONLY}>Your board</h2>
            <PinBoard zones={zones} grouped={grouped} today={today} stages={STAGES} mobile={isMobile} busyIds={pending}
              onOpen={openCard} onDetails={openDetails} onMove={moveToStage} onReorder={reorder}
              onMoveTo={(card, stage, index) => move(card, stage, index)} onOutcome={(card) => setEnding(card)}
              above={todo.length > 0 ? (
                <TodoZone tasks={todo} cardsById={cardsById} today={today} mobile={isMobile}
                  onOpen={(task) => navigate?.(taskPath(task))}
                  onDone={(task) => settleTask(task, "done")} onDismiss={(task) => settleTask(task, "dismissed")} />
              ) : null} />
          </>
        )}
      </div>

      <p aria-live="polite" style={SR_ONLY}>{announce}</p>
      <BoardToast toast={toast} onDismiss={() => { clearTimeout(toastTimer.current); setToast(null); }} />

      <AnimatePresence>
        {drawer && (drawer.mode === "add" || drawerCard) && (
          <ContactDrawer key={drawer.mode === "add" ? "add" : drawer.id} mode={drawer.mode} card={drawerCard}
            canDraft={!stop} draftNote={stop ? stop.short : null}
            onSave={saveDrawer} onDelete={deleteDrawerCard} onDraft={draftWithBeaker} onOpenEmail={openEmail}
            onClose={() => setDrawer(null)} onFallbackFocus={() => (boardHeadingRef.current || addButtonRef.current)?.focus()} />
        )}
        {ending && (
          <OutcomeSheet key={`outcome-${ending.id}`} card={ending} onSave={(o) => saveOutcome(ending, o)}
            onAddToPortfolio={(path) => { setEnding(null); navigate?.(path); }}
            onClose={() => setEnding(null)} />
        )}
        {reconnecting && (
          <GmailConnectSheet key="gmail" reason="reconnect" gmail={{ configured: true, connected: false, email: null }} showSafety={false}
            onConnect={connectGmail} onClose={() => setReconnecting(false)} />
        )}
      </AnimatePresence>
    </div>
  );
}
