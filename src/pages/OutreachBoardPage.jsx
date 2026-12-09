import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { requireUser } from "../lib/auth.js";
import { agentsApi } from "../lib/agentsApi.js";
import { BEAKER_LINES } from "../lib/agents/registry.js";
import {
  STAGES, addContact, beakerBudget, budgetText, defaultFollowUpOn, deleteContact, followUpDue, groupByStage,
  lastSentAt, loadBoard, moveContact, placeAt, sentStampFor, stageLabel, toContact, topPosition, updateContact,
  daysSinceSent,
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
// Moves are optimistic: the card jumps at once and jumps back, with a
// message, if the save fails. Desktop drags between zones; every card also
// has a "Move to" menu, the only way on a phone.

// The real calls. The page takes them as one object so it can be driven with
// made-up data when checking it by hand (see CollegeListPage).
const REAL_API = {
  requireUser, loadBoard, addContact, updateContact, moveContact, deleteContact,
  status: () => agentsApi.status(),
};

// What the Google connect sends back to (see the backend's safe_return_to).
const GMAIL_NOTES = {
  connected: { message: "Gmail is connected. Beaker can send the emails you approve, and nothing else.", tone: "info" },
  denied: { message: "Gmail wasn't connected. You can still copy any email and send it yourself.", tone: "info" },
  no_send: { message: "Gmail wasn't connected: the \u201cSend email on your behalf\u201d box was left unticked. Connect again from a draft and tick it.", tone: "info" },
  error: { message: "Couldn't connect Gmail just now. Try again from a draft.", tone: "error" },
};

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

  const load = useCallback(async () => {
    setPhase("loading");
    let user = null;
    try { user = await api.requireUser(); } catch { user = null; }
    if (!alive.current) return;
    if (!user) { navigate?.("/auth"); return; }
    setUserId(user.id);
    // What is left to spend, and Gmail, come from the backend; the board works without them.
    api.status()
      .then((s) => { if (alive.current) setStatus(s || null); })
      .catch((e) => console.warn("[outreach] status failed:", e));
    try {
      const rows = await api.loadBoard(user.id);
      if (!alive.current) return;
      setCards(rows);
      setPhase("ready");
    } catch (e) {
      console.error("[outreach] board load failed:", e);
      if (alive.current) setPhase("error");
    }
  }, [api, navigate]);

  useEffect(() => {
    alive.current = true;
    load();
    return () => { alive.current = false; clearTimeout(toastTimer.current); };
  }, [load]);

  // Back from connecting Gmail: say how it went, then drop the flag from the URL.
  useEffect(() => {
    let flag = null;
    try { flag = new URLSearchParams(window.location.search).get("gmail"); } catch { flag = null; }
    const note = flag && GMAIL_NOTES[flag];
    if (!note) return;
    notify(note.message, note.tone);
    navigate?.(window.location.pathname, { replace: true });
  }, [navigate, notify]);

  const grouped = useMemo(() => groupByStage(cards), [cards]);
  const today = new Date();
  // "2 searches left, 10 emails left to send", once the status has answered.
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
  const due = cards.filter((c) => followUpDue(c, today))
    .sort((a, b) => (daysSinceSent(b, today) ?? 0) - (daysSinceSent(a, today) ?? 0));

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

    try {
      const saved = await api.moveContact(userId, card.id, stage, plan.position, extra);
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
  const hello = stop ? stop.line
    : empty ? (noFinds ? BLOCK_COPY.finds.line : BEAKER_LINES.boardEmpty)
    : due.length ? BEAKER_LINES.nudge(due[0].name, daysSinceSent(due[0], today))
    : noFinds ? BLOCK_COPY.finds.line
    : BEAKER_LINES.boardHello;
  const zones = zonesFor(grouped, due, today);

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
              onMoveTo={(card, stage, index) => move(card, stage, index)} />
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
      </AnimatePresence>
    </div>
  );
}
