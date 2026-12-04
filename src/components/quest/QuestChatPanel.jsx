import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion, useDragControls, useReducedMotion } from "framer-motion";
import { Link } from "react-router-dom";
import { supabase } from "../../lib/supabase.js";
import { getValidUser } from "../../lib/auth.js";
import { streamChatResponse } from "../../lib/mentora.js";
import { markChatGenerating, clearChatGenerating } from "../../lib/liveState.js";
import { dismissNudge } from "../../lib/quest.js";
import Spinner from "../common/Spinner.jsx";
import { ChatMinTextSize, Message, STREAMING_CSS } from "../chat/ChatMessage.jsx";
import { foldAgentEvent, deleteOfferFrom, saveMessagePatch } from "../../lib/chatOffers.js";
import { FOCUS_CLASS, PRESS_CLASS, RADIUS, ringVar } from "../ui/tokens.js";
import { AdvisorMark, Button, INPUT_CLASS, LINK_CLASS, SR_ONLY, inputStyle } from "../ui/kit.jsx";
import { SANS, BG, WHITE, INK, MID, MUTED, LINE, AMBER, AMBER_EDGE, DANGER, useQuestColors } from "./questUi.jsx";
import NudgeCard from "./NudgeCard.jsx";
import QuestLog from "./QuestLog.jsx";

// The advisor beside the Quest map. The same chat as the Chat page (the same
// conversations, saved the same way, drawn with the same message pieces),
// focused on the quest: the backend answers with Haiku from the panel's own
// daily allowance and puts today's task first. It can talk, and it can change
// today's open task when the student asks; it never checks in, never awards
// XP and never touches the streak. Those stay the student's own taps.
//
// On a wide screen it is a sticky column beside the map (`docked`); otherwise
// a floating Ask button opens it as a bottom sheet. The conversation lives
// here, not in the sheet, so closing the sheet keeps it.
//
// Two tabs: Advisor (the conversation) and Log (the quest's project log).
// The page hands in today's `nudge`, the advisor's one suggestion, shown at
// the top of the Advisor tab. Its actions are messages sent through this
// panel's own send, so they spend the panel's allowance and reach the same
// tools with the same "show it and get a yes" rules; nothing on the card
// changes the quest by itself. An action or "Not now" dismisses it once.
//
// The page can also hand in a `request` ({ id, message }), from the milestone
// moment's actions: the panel shows the Advisor tab (opening the sheet when it
// is not docked) and sends the message through the same send, once, as soon
// as the conversations are loaded and no reply is coming.

/** The docked column's width and the gap beside it, for the page's layout. */
export const QUEST_PANEL_WIDTH = 380;
export const QUEST_PANEL_GAP = 24;
// How far the minimize circle reaches past the card's left edge (half of it).
const EDGE = 13;

const PANEL_MODEL = "haiku-5-5";   // the backend uses Haiku here whatever is sent; this labels the replies
const MAX_INPUT = 2000;
const SESSION_LIMIT = 40;
const WAKE_AFTER_MS = 7000;        // no word from the backend by now: it is probably waking up
const MIN_TEXT_PX = 14.4;          // 0.9rem: nothing in the panel is smaller
const LIMIT_COPY = "That's all the Quest chat for today. Come back tomorrow, or keep going in Chat.";

const TABS = [
  { key: "advisor", label: "Advisor" },
  { key: "log", label: "Log" },
];

const AMBER_KIND = new Set(["behind", "missed"]);   // the nudges drawn in amber, never red

const STARTERS = [
  "I'm stuck on today's task",
  "Make today's task shorter",
  "What should I do after today?",
];

const PANEL_CSS = `
${STREAMING_CSS}
@keyframes spinner-rotate { to { transform: rotate(360deg); } }
.qcp-msgs { overflow-wrap: anywhere; }
.qcp textarea::placeholder { color: ${MUTED}; opacity: 1; }
.qcp-chip { transition: background 0.15s, border-color 0.15s; }
.qcp-chip:hover:not(:disabled) { background: var(--qcp-soft); border-color: var(--qcp-edge); }
.qcp-sheet { height: 90vh; height: 90dvh; }
.qcp-tab { background: transparent; transition: background 0.15s, color 0.15s; }
.qcp-tab:hover { background: var(--qcp-soft); }
@media (prefers-reduced-motion: reduce) {
  .qcp .streaming-bubble, .qcp .streaming-bubble::before { animation: none; }
  .qcp-chip, .qcp-tab { transition: none; }
}
`;

function formatTime(iso) {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function sessionTitle(session) {
  if (session.title) return session.title;
  const firstUser = session.messages?.find((m) => m.role === "user");
  return firstUser?.content?.split("\n")[0]?.slice(0, 60) || "New conversation";
}

function shortTitle(session) {
  const t = sessionTitle(session);
  return t.length > 48 ? `${t.slice(0, 47).trimEnd()}...` : t;
}

// Control characters out before anything is sent, as the Chat page does.
function cleanInput(text) {
  return text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").trim();
}

/** What a record or quest write the advisor made says in the panel. */
function writeNote(where, evt) {
  const title = evt.item?.title;
  const verb = evt.verb || "Updated";
  if (where === "quest") {
    const changed = Array.isArray(evt.item?.changed) ? evt.item.changed : [];
    if (changed.includes("today's task")) return `Today's task is now: ${title}`;
    return `${verb} your quest: ${title}`;
  }
  return `${verb} ${title} in your Portfolio`;
}

export default function QuestChatPanel({ quest, todayTask, onQuestChanged, isMobile, docked = false, panelLeft, nudge = null,
  request = null, onMinimize = null, onRestore = null }) {
  const c = useQuestColors();
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);                 // the bottom sheet, when not docked
  const [userId, setUserId] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [listState, setListState] = useState("idle");      // idle | loading | ready | error
  const [activeId, setActiveId] = useState(null);          // null: a new conversation
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [waking, setWaking] = useState(false);
  const [problem, setProblem] = useState(null);            // { kind: "error" | "limit", text }
  const [left, setLeft] = useState(typeof panelLeft === "number" ? panelLeft : null);
  const [note, setNote] = useState(null);
  const [tab, setTab] = useState("advisor");               // kept while the panel lives, open or closed
  const [logSeen, setLogSeen] = useState(false);           // the log is mounted on first view, then kept
  const [logKey, setLogKey] = useState(0);                 // bumped to fetch the log again
  const [goneNudges, setGoneNudges] = useState(() => new Set());   // dismissed or acted on here
  const [pending, setPending] = useState(null);            // a message the page asked to send, waiting for the panel to be ready
  const [focusTab, setFocusTab] = useState(false);         // the sheet was opened by a request: focus the Advisor tab, not the box
  const lastRequest = useRef(null);
  // Sliding starts only after the first moments on the page, so the panel
  // settling into place as the page measures itself never animates.
  const [animOK, setAnimOK] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setAnimOK(true), 700);
    return () => clearTimeout(t);
  }, []);
  const focusAsk = useRef(false);                          // minimized from the header: focus Ask once it shows
  const askRef = useRef(null);
  const focusNext = useRef(null);                          // "box" | "tab": where focus goes once the Advisor tab is shown
  const noteTimer = useRef(null);
  const dismissed = useRef(new Set());                     // dismissNudge is called once per nudge
  const tabRefs = useRef({});
  const picked = useRef(false);                            // a conversation has been chosen (by default or by hand)
  const sending = useRef(false);                           // a send is in flight (state lags a fast double tap)
  const listRef = useRef(null);
  const boxRef = useRef(null);
  const activeNow = useRef(activeId);                      // the conversation on show, for card saves that land after a switch
  activeNow.current = activeId;
  const cardPatches = useRef(new Map());                   // every card change saved this visit, by conversation and message
  const questId = quest?.id ?? null;
  const shown = docked || open;
  const liveNudge = nudge?.id && !goneNudges.has(nudge.id) ? nudge : null;

  // The log is fetched again when the page's quest changes (a check-in, a
  // finished milestone, an advisor edit) while it is the tab on show; a hidden
  // log is fetched again when its tab is picked (pickTab).
  const tabNow = useRef(tab);
  tabNow.current = tab;
  useEffect(() => { if (tabNow.current === "log") setLogKey((k) => k + 1); }, [quest, todayTask]);

  // The page's state is the server's count; between reloads it is counted down here.
  useEffect(() => { if (typeof panelLeft === "number") setLeft(panelLeft); }, [panelLeft]);
  useEffect(() => () => clearTimeout(noteTimer.current), []);

  // ── Conversations ──────────────────────────────────────────────────────────

  const loadSessions = useCallback(async () => {
    setListState("loading");
    const user = await getValidUser();
    if (!user) { setListState("error"); return; }
    setUserId(user.id);
    const { data, error } = await supabase.from("chat_sessions")
      .select("id, title, messages, created_at, updated_at, quest_id")
      .eq("user_id", user.id).order("updated_at", { ascending: false }).limit(SESSION_LIMIT);
    if (error || !data) { setListState("error"); return; }
    setSessions(data);
    setListState("ready");
    // Opens on the newest conversation about this quest, else a new one.
    if (!picked.current) {
      picked.current = true;
      const mine = data.find((s) => questId && s.quest_id === questId);
      if (mine) { setActiveId(mine.id); setMessages(mine.messages || []); }
    }
  }, [questId]);

  // Loaded when the panel is first seen: at once when docked, on first open otherwise.
  useEffect(() => { if (shown && listState === "idle") loadSessions(); }, [shown, listState, loadSessions]);

  const choose = (id) => {
    if (streaming) return;
    picked.current = true;
    setProblem(null);
    if (!id) { setActiveId(null); setMessages([]); return; }
    const s = sessions.find((x) => x.id === id);
    setActiveId(id);
    setMessages(s?.messages || []);
  };

  // The newest line in view; set on the list itself, since scrollIntoView
  // would scroll the page under a sticky column too.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, waking, problem, shown, tab]);

  const showNote = (text) => {
    clearTimeout(noteTimer.current);
    setNote(text);
    noteTimer.current = setTimeout(() => setNote(null), 6000);
  };

  // ── The cards under a reply ───────────────────────────────────────────────
  // An offer started or declined, a run ended, a delete confirmed: shown here
  // if that conversation is still open, kept in the list, and saved onto its
  // row. A reply saved later (from a list made before the change) keeps it.

  const withCardPatches = (sessionId, list) => list.map((m) => {
    const patch = cardPatches.current.get(`${sessionId}|${m.id}`);
    return patch ? { ...m, ...patch } : m;
  });

  const patchMessage = (sessionId, msgId, patch) => {
    if (!sessionId || !msgId) return;
    const key = `${sessionId}|${msgId}`;
    cardPatches.current.set(key, { ...cardPatches.current.get(key), ...patch });
    const apply = (list) => list.map((m) => (m.id === msgId ? { ...m, ...patch } : m));
    if (activeNow.current === sessionId) setMessages(apply);
    setSessions((prev) => (prev.some((x) => x.id === sessionId)
      ? prev.map((x) => (x.id === sessionId ? { ...x, messages: apply(x.messages || []) } : x))
      : prev));
    saveMessagePatch(sessionId, msgId, patch);
  };

  const recordDeleted = (offer) => showNote(writeNote("portfolio", { verb: "Removed", item: { title: offer.title } }));

  // ── Sending ────────────────────────────────────────────────────────────────
  // As the Chat page sends: a new conversation is a chat_sessions row made on
  // the first message (tagged with this quest, so /chat labels it), every
  // reply is saved onto the row. A conversation continued from /chat keeps its
  // own tag. What failed is never saved and never lost: the message goes back
  // in the box.

  const send = useCallback(async (raw) => {
    const text = cleanInput(raw || "");
    if (!text || streaming || sending.current || !userId || text.length > MAX_INPUT) return;
    sending.current = true;
    picked.current = true;
    setProblem(null);
    setStreaming(true);
    setDraft("");
    if (boxRef.current) boxRef.current.style.height = "auto";

    const now = new Date().toISOString();
    const userMsg = { id: `m_${Date.now()}`, role: "user", content: text, time: formatTime(now), created_at: now };
    const aiMsgId = `m_${Date.now() + 1}`;
    const aiMsgBase = { id: aiMsgId, role: "ai", content: "", streaming: true, time: formatTime(now), created_at: now, model: PANEL_MODEL };
    const before = messages;
    let agentRun = null;   // set when the advisor offers or hands this reply to an agent
    let deleteOffers = []; // the deletes the advisor asked about in this reply
    let sessionId = activeId;
    let createdHere = false;

    if (!sessionId) {
      const { data: row, error } = await supabase.from("chat_sessions")
        .insert({ user_id: userId, messages: [userMsg], updated_at: now, roadmap_node_id: null, quest_id: questId })
        .select("id, title, messages, created_at, updated_at, quest_id").single();
      if (error || !row) {
        sending.current = false;
        setStreaming(false);
        setDraft(text);
        setProblem({ kind: "error", text: "Couldn't start a new chat. Your message is still in the box, so try again." });
        return;
      }
      sessionId = row.id;
      createdHere = true;
      setActiveId(row.id);
      setSessions((prev) => [row, ...prev]);
    }

    const withUser = [...before, userMsg];
    setMessages([...withUser, aiMsgBase]);
    markChatGenerating(userId, sessionId);   // so /chat shows the reply coming if the student goes there

    let heard = false;
    let finished = false;
    // A reply that changed the quest reloads the page, and the reload brings
    // the server's count (this message already spent), so it is not counted
    // down here as well.
    let reloaded = false;
    const wakeTimer = setTimeout(() => { if (!heard) setWaking(true); }, WAKE_AFTER_MS);
    const hear = () => {
      if (heard) return;
      heard = true;
      clearTimeout(wakeTimer);
      setWaking(false);
    };

    const putBack = async (shownProblem) => {
      sending.current = false;
      hear();
      clearChatGenerating(userId, sessionId);
      const kept = withCardPatches(sessionId, before);
      setMessages(kept);
      setStreaming(false);
      setDraft(text);
      setProblem(shownProblem);
      if (createdHere) {
        // Nothing was said in it yet, so the empty conversation goes.
        await supabase.from("chat_sessions").delete().eq("id", sessionId).eq("user_id", userId);
        setSessions((prev) => prev.filter((s) => s.id !== sessionId));
        setActiveId(null);
      } else {
        await supabase.from("chat_sessions").update({ messages: kept }).eq("id", sessionId);
      }
    };

    try {
      await streamChatResponse({
        history: withUser,
        sessionId,
        model: PANEL_MODEL,
        surface: "quest",
        onChunk: (chunk) => {
          hear();
          setMessages((prev) => prev.map((m) => (m.id === aiMsgId ? { ...m, content: m.content + chunk } : m)));
        },
        onEvent: (evt) => {
          hear();
          // An agent the advisor offered or handed work to, as on the Chat
          // page: the offer, its checklist, its screen and how it ended ride
          // on this reply.
          const run = foldAgentEvent(agentRun, evt);
          if (run) {
            agentRun = run;
            setMessages((prev) => prev.map((m) => (m.id === aiMsgId ? { ...m, agentRun: run } : m)));
            return;
          }
          // A delete the advisor asked about: nothing goes until the student taps Delete.
          const offer = deleteOfferFrom(evt);
          if (offer) {
            if (!deleteOffers.some((o) => o.kind === offer.kind && o.id === offer.id)) deleteOffers = [...deleteOffers, offer];
            const offers = deleteOffers;
            setMessages((prev) => prev.map((m) => (m.id === aiMsgId ? { ...m, deleteOffers: offers } : m)));
            return;
          }
          const where = evt.event === "portfolio_changed" ? "portfolio" : evt.event === "quest_changed" ? "quest" : null;
          if (where && evt.item?.title) showNote(writeNote(where, evt));
          // A changed task or quest: the page reloads, so the map and the
          // nav's streak chip show it.
          if (where === "quest") { reloaded = true; onQuestChanged?.(evt); }
        },
        onDone: async (fullText) => {
          finished = true;
          sending.current = false;
          hear();
          const aiMsgFinal = { ...aiMsgBase, content: fullText, streaming: false, ...(agentRun ? { agentRun } : {}),
            ...(deleteOffers.length ? { deleteOffers } : {}) };
          const finalMessages = [...withCardPatches(sessionId, withUser), aiMsgFinal];
          const at = new Date().toISOString();
          setMessages(finalMessages);
          setStreaming(false);
          if (!reloaded) setLeft((n) => (typeof n === "number" ? Math.max(0, n - 1) : n));
          setSessions((prev) => {
            const row = prev.find((s) => s.id === sessionId);
            const rest = prev.filter((s) => s.id !== sessionId);
            return row ? [{ ...row, messages: finalMessages, updated_at: at }, ...rest] : prev;
          });
          const { error: saveError } = await supabase.from("chat_sessions")
            .update({ messages: finalMessages, updated_at: at }).eq("id", sessionId);
          if (saveError) console.error("[quest panel] failed to save messages:", saveError.message);
          clearChatGenerating(userId, sessionId);
        },
      });
      if (!finished) await putBack({ kind: "error", text: "Your advisor couldn't answer just now. Your message is still in the box." });
    } catch (err) {
      if (err?.code === "PANEL_LIMIT") {
        setLeft(0);
        await putBack({ kind: "limit", text: err.message || LIMIT_COPY });
      } else {
        await putBack({ kind: "error", text: "Your advisor couldn't answer just now. Your message is still in the box." });
      }
    }
  }, [streaming, userId, messages, activeId, questId, onQuestChanged]);

  // ── Pieces ─────────────────────────────────────────────────────────────────

  const ready = listState === "ready";
  const spent = left === 0 || problem?.kind === "limit";
  const over = draft.length > MAX_INPUT;
  const canSend = ready && !streaming && !spent && !over && !!draft.trim();
  const thisQuest = sessions.filter((s) => questId && s.quest_id === questId);
  const others = sessions.filter((s) => !(questId && s.quest_id === questId));
  const vars = { ...ringVar(c), "--qcp-soft": c.softer, "--qcp-edge": c.text };

  // ── The nudge ──────────────────────────────────────────────────────────────

  const nudgeActionable = ready && !streaming && !spent && !!userId;

  // Gone from the panel at once; the server is told once, and a failed call
  // only means it may come back after a reload.
  const dropNudge = (id) => {
    setGoneNudges((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
    if (dismissed.current.has(id)) return;
    dismissed.current.add(id);
    dismissNudge(id).catch((e) => console.warn("[quest panel] could not dismiss the suggestion:", e?.message));
  };

  // Focus has to land somewhere when the card goes. Docked on a desktop that
  // is the message box; in the sheet (a phone or a touch screen) it is the
  // Advisor tab, since focusing the box would open the on-screen keyboard.
  const focusAfterNudge = () => {
    if (docked) boxRef.current?.focus({ preventScroll: true });
    else tabRefs.current.advisor?.focus({ preventScroll: true });
  };

  // An action is the student sending that message, through the same send as
  // typing it (the panel's allowance, its limit line, its tools).
  // Words already in the box go back in once the reply has landed. A failed
  // send puts the action's message back in the box; when the student had
  // typed words of their own, theirs win over the action's.
  const onNudgeAction = async (message) => {
    if (!liveNudge || !nudgeActionable) return;
    const kept = draft;
    const sent = cleanInput(message);
    dropNudge(liveNudge.id);
    focusAfterNudge();
    await send(message);
    if (kept.trim()) setDraft((d) => (d === sent ? kept : d || kept));
  };

  const onNudgeDismiss = () => {
    if (!liveNudge) return;
    dropNudge(liveNudge.id);
    focusAfterNudge();
  };

  // ── A message from the page ────────────────────────────────────────────────
  // Each request is taken once. The Advisor tab comes to the front (and the
  // sheet opens, with focus on the tab so a phone's keyboard stays down); the
  // message waits until the panel can send it.

  useEffect(() => {
    if (!request?.id || request.id === lastRequest.current) return;
    lastRequest.current = request.id;
    const message = cleanInput(request.message || "");
    if (!message) return;
    setTab("advisor");
    if (docked) focusNext.current = "box";
    else if (onRestore) { focusNext.current = "box"; onRestore(); }   // minimized: dock it again
    else if (open) focusNext.current = "tab";
    else { setFocusTab(true); setOpen(true); }   // the sheet focuses the tab as it opens
    setPending(message);
  }, [request, docked, open, onRestore]);

  // Docking again from the Ask button puts focus in the box; minimizing puts
  // it on the Ask button that replaces the column, so it is never lost.
  useEffect(() => {
    if (docked && !pending && focusNext.current === "box") {
      focusNext.current = null;
      boxRef.current?.focus({ preventScroll: true });
    }
    if (!docked && focusAsk.current) {
      focusAsk.current = false;
      askRef.current?.focus({ preventScroll: true });
    }
  }, [docked, pending]);

  // Sent as if typed, so the allowance and its limit line apply. Spent for
  // today, or the chats did not load: it goes in the box instead, where the
  // student can see it and send it later. Words they had typed are kept: put
  // back after a reply, or above the request when a failed send returned it
  // to the box, so neither is lost.
  useEffect(() => {
    if (!pending) return;
    if (focusNext.current) {
      const to = focusNext.current === "box" ? boxRef.current : tabRefs.current.advisor;
      focusNext.current = null;
      to?.focus({ preventScroll: true });
    }
    if (listState === "error" || (ready && spent)) {
      setDraft((d) => (d.trim() ? d : pending));
      setPending(null);
      return;
    }
    if (!ready || !userId || streaming || sending.current) return;
    const message = pending;
    const kept = draft;
    setPending(null);
    send(message).then(() => {
      if (kept.trim()) {
        setDraft((d) => (!d ? kept
          : d === message || d === cleanInput(message) ? `${kept}\n${d}` : d));
      }
    });
  }, [pending, listState, ready, spent, userId, streaming, draft, send]);

  // ── Tabs ───────────────────────────────────────────────────────────────────
  // Real tabs: only the chosen one is in the Tab order; Left and Right, Home
  // and End move between them and choose.

  const pickTab = (key, focus = false) => {
    if (key === "log" && tab !== "log") setLogKey((k) => k + 1);
    setTab(key);
    if (key === "log") setLogSeen(true);
    if (focus) tabRefs.current[key]?.focus();
  };

  const onTabKey = (e) => {
    const i = TABS.findIndex((t) => t.key === tab);
    const next = e.key === "ArrowRight" ? TABS[(i + 1) % TABS.length]
      : e.key === "ArrowLeft" ? TABS[(i - 1 + TABS.length) % TABS.length]
        : e.key === "Home" ? TABS[0]
          : e.key === "End" ? TABS[TABS.length - 1] : null;
    if (!next) return;
    e.preventDefault();
    pickTab(next.key, true);
  };

  const autoSize = () => {
    const ta = boxRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`;
  };

  const header = (onClose) => (
    <div style={{ flexShrink: 0, padding: "12px 14px 4px 16px", background: WHITE }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <AdvisorMark size={32} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 id="qcp-title" style={{ margin: 0, fontFamily: SANS, fontWeight: 800, fontSize: "1.05rem", color: INK, lineHeight: 1.3 }}>
            Ask your advisor
          </h2>
          {todayTask?.title && (
            <p title={todayTask.title} style={{ margin: "1px 0 0", fontFamily: SANS, fontSize: "0.9rem", fontWeight: 600, color: MUTED,
              lineHeight: 1.35, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              Today: {todayTask.title}
            </p>
          )}
        </div>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close" className={FOCUS_CLASS}
            style={{ flexShrink: 0, width: 44, height: 44, borderRadius: RADIUS.control, border: "none", background: "none",
              color: MID, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );

  const tabs = (
    <div role="tablist" aria-label="Advisor panel" onKeyDown={onTabKey}
      style={{ flexShrink: 0, display: "flex", gap: 4, padding: "4px 10px 0", background: WHITE, borderBottom: `1px solid ${LINE}` }}>
      {TABS.map((t) => {
        const on = tab === t.key;
        const dot = t.key === "advisor" && !on && !!liveNudge;
        return (
          <button key={t.key} ref={(el) => { tabRefs.current[t.key] = el; }} type="button" role="tab"
            id={`qcp-tab-${t.key}`} aria-selected={on} aria-controls={`qcp-panel-${t.key}`} tabIndex={on ? 0 : -1}
            data-autofocus={on && (t.key === "log" || focusTab) ? "" : undefined}
            onClick={() => pickTab(t.key)} className={`${FOCUS_CLASS} qcp-tab`}
            style={{ flex: 1, minHeight: 44, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6,
              border: "none", borderBottom: `3px solid ${on ? c.text : "transparent"}`, marginBottom: -1,
              borderRadius: `${RADIUS.control}px ${RADIUS.control}px 0 0`, color: on ? c.text : MID,
              fontFamily: SANS, fontSize: "0.95rem", fontWeight: on ? 800 : 700, cursor: "pointer" }}>
            {t.label}
            {dot && (
              <>
                <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", flexShrink: 0,
                  background: AMBER_KIND.has(liveNudge.kind) ? AMBER_EDGE : c.text }} />
                <span style={SR_ONLY}>, 1 suggestion</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );

  // The conversation picker, at the top of the Advisor tab.
  const picker = (
    <div style={{ flexShrink: 0, padding: "10px 14px 10px 16px", borderBottom: `1px solid ${LINE}`, background: WHITE }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
        {listState === "loading" || listState === "idle" ? (
          <div role="status" style={{ flex: 1, display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}>
            <Spinner size={16} color={c.text} />
            <span style={{ fontFamily: SANS, fontSize: "0.9rem", fontWeight: 600, color: MUTED }}>Loading your chats...</span>
          </div>
        ) : listState === "error" ? (
          <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0 }}>
            <span role="alert" style={{ fontFamily: SANS, fontSize: "0.9rem", fontWeight: 700, color: DANGER }}>
              Couldn't load your chats.
            </span>
            <Button kind="quiet" onClick={loadSessions} style={{ padding: "6px 10px" }}>Try again</Button>
          </div>
        ) : (
          <>
            <select aria-label="Conversation" value={activeId || ""} onChange={(e) => choose(e.target.value || null)}
              disabled={streaming} className={INPUT_CLASS}
              style={{ ...inputStyle, flex: 1, minWidth: 0, height: 44, minHeight: 0, paddingTop: 0, paddingBottom: 0,
                fontSize: "0.95rem", cursor: streaming ? "default" : "pointer" }}>
              {!activeId && <option value="">New conversation</option>}
              {thisQuest.length > 0 && (
                <optgroup label="This quest">
                  {thisQuest.map((s) => <option key={s.id} value={s.id}>{shortTitle(s)}</option>)}
                </optgroup>
              )}
              {others.length > 0 && (
                <optgroup label="All chats">
                  {others.map((s) => <option key={s.id} value={s.id}>{shortTitle(s)}</option>)}
                </optgroup>
              )}
            </select>
            <Button onClick={() => { choose(null); boxRef.current?.focus(); }} disabled={streaming || !activeId}
              style={{ flexShrink: 0, padding: "0 12px", fontSize: "0.95rem" }}>
              New chat
            </Button>
          </>
        )}
      </div>
    </div>
  );

  const empty = messages.length === 0 && !streaming && (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", padding: "24px 8px 8px" }}>
      <AdvisorMark size={44} />
      <p style={{ margin: "12px 0 16px", fontFamily: SANS, fontSize: "1rem", fontWeight: 600, color: MID, lineHeight: 1.5, maxWidth: 280 }}>
        Stuck, or want today to look different? Ask here.
      </p>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, width: "100%", maxWidth: 300 }}>
        {STARTERS.map((s) => (
          <button key={s} type="button" onClick={() => send(s)} disabled={!ready || spent || streaming}
            className={`${FOCUS_CLASS} qcp-chip`}
            style={{ minHeight: 44, padding: "8px 14px", borderRadius: RADIUS.pill, border: `1.5px solid ${LINE}`,
              background: WHITE, color: INK, fontFamily: SANS, fontSize: "0.95rem", fontWeight: 700, lineHeight: 1.3,
              cursor: !ready || spent || streaming ? "default" : "pointer", opacity: !ready || spent ? 0.6 : 1 }}>
            {s}
          </button>
        ))}
      </div>
    </div>
  );

  // Bound to the conversation on show as each message is drawn, so a card
  // that answers after the student has moved on saves to its own chat.
  const shownId = activeId;
  const onPatch = (msgId, patch) => patchMessage(shownId, msgId, patch);

  const list = (
    <div ref={listRef} role="log" aria-live="polite" aria-busy={streaming || undefined} aria-label="Conversation with your advisor"
      className="qcp-msgs"
      style={{ flex: 1, minHeight: 0, overflowY: "auto", overscrollBehavior: "contain", background: BG, padding: "16px 14px 8px" }}>
      {empty}
      <ChatMinTextSize value={MIN_TEXT_PX}>
        {messages.map((msg) => <Message key={msg.id} msg={msg} isMobile onPatch={onPatch} onDeleted={recordDeleted} />)}
      </ChatMinTextSize>
      {waking && (
        <p role="status" style={{ margin: "-8px 0 16px 41px", fontFamily: SANS, fontSize: "0.9rem", fontWeight: 600, color: MUTED, lineHeight: 1.5 }}>
          Waking up your advisor. After a quiet spell the first reply can take up to a minute.
        </p>
      )}
      {problem?.kind === "error" && (
        <div role="alert" style={{ margin: "0 0 16px", padding: "12px 14px", borderRadius: RADIUS.control, background: WHITE,
          border: `1px solid ${LINE}`, fontFamily: SANS }}>
          <p style={{ margin: 0, fontSize: "0.95rem", fontWeight: 700, color: DANGER, lineHeight: 1.5 }}>{problem.text}</p>
          <Button kind="secondary" onClick={() => send(draft)} disabled={!draft.trim() || streaming || !ready}
            style={{ marginTop: 10 }}>
            Try again
          </Button>
        </div>
      )}
      {spent && (
        <div role="status" style={{ margin: "0 0 16px", padding: "12px 14px", borderRadius: RADIUS.control, background: WHITE,
          border: `1px solid ${LINE}`, fontFamily: SANS }}>
          <p style={{ margin: 0, fontSize: "0.95rem", fontWeight: 600, color: MID, lineHeight: 1.5 }}>
            {problem?.kind === "limit" ? problem.text : LIMIT_COPY}
          </p>
          <Link to="/chat" className={`${FOCUS_CLASS} ${LINK_CLASS}`}
            style={{ display: "inline-flex", alignItems: "center", minHeight: 44, fontSize: "0.95rem", fontWeight: 800, color: c.text }}>
            Open Chat
          </Link>
        </div>
      )}
    </div>
  );

  const counter = draft.length > MAX_INPUT * 0.85
    ? { text: `${draft.length} / ${MAX_INPUT} characters`, color: over ? DANGER : AMBER }
    : typeof left === "number" && left > 0 && left <= 5
      ? { text: `${left} left today`, color: MUTED }
      : null;

  const footer = (
    <div style={{ flexShrink: 0, background: WHITE, borderTop: `1px solid ${LINE}`,
      padding: "10px 12px calc(12px + env(safe-area-inset-bottom, 0px))" }}>
      {note && (
        <p role="status" style={{ margin: "0 0 8px", padding: "8px 12px", borderRadius: RADIUS.control, background: c.softer,
          border: `1px solid ${c.soft}`, fontFamily: SANS, fontSize: "0.9rem", fontWeight: 700, color: c.onSoft, lineHeight: 1.45 }}>
          {note}
        </p>
      )}
      <div style={{ display: "flex", alignItems: "flex-end", gap: 8 }}>
        <textarea
          ref={boxRef}
          data-autofocus
          rows={1}
          value={draft}
          onChange={(e) => { if (e.target.value.length <= MAX_INPUT + 50) setDraft(e.target.value); autoSize(); }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (canSend) send(draft); } }}
          placeholder={spent ? "Back tomorrow" : "Ask about today's task"}
          aria-label="Message your advisor"
          className={INPUT_CLASS}
          style={{ ...inputStyle, flex: 1, minWidth: 0, resize: "none", minHeight: 44, maxHeight: 160, padding: "10px 12px" }}
        />
        <button type="button" onClick={() => send(draft)} disabled={!canSend} aria-label="Send"
          className={`${FOCUS_CLASS} ${PRESS_CLASS}`}
          style={{ flexShrink: 0, width: 44, height: 44, borderRadius: "50%", border: "none", display: "grid", placeItems: "center",
            background: canSend ? c.button.bg : "#ecebe7", cursor: canSend ? "pointer" : "default" }}>
          {streaming ? <Spinner size={16} color={MUTED} /> : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={canSend ? c.button.fg : "#6a6760"}
              strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 19V5" /><path d="M5 12l7-7 7 7" />
            </svg>
          )}
        </button>
      </div>
      {counter && (
        <p style={{ margin: "6px 4px 0", fontFamily: SANS, fontSize: "0.9rem", fontWeight: 600, color: counter.color }}>
          {counter.text}
        </p>
      )}
    </div>
  );

  const advisorPanel = (
    <div role="tabpanel" id="qcp-panel-advisor" aria-labelledby="qcp-tab-advisor" hidden={tab !== "advisor"}
      style={{ flex: 1, minHeight: 0, flexDirection: "column", display: tab === "advisor" ? "flex" : "none" }}>
      {picker}
      {liveNudge && (
        <div style={{ flexShrink: 0, padding: "10px 12px", background: BG, borderBottom: `1px solid ${LINE}` }}>
          {/* Capped so the conversation keeps room; the card scrolls its words and keeps its buttons in view. */}
          <NudgeCard nudge={liveNudge} onAction={onNudgeAction} onDismiss={onNudgeDismiss} disabled={!nudgeActionable}
            maxHeight="calc(40vh - 20px)" />
        </div>
      )}
      {list}
      {footer}
    </div>
  );

  // Mounted the first time it is opened and kept after, so switching back and
  // forth neither reloads it nor drops what is being typed.
  const logPanel = (
    <div role="tabpanel" id="qcp-panel-log" aria-labelledby="qcp-tab-log" hidden={tab !== "log"}
      style={{ flex: 1, minHeight: 0, overflowY: "auto", overscrollBehavior: "contain", background: BG,
        display: tab === "log" ? "block" : "none" }}>
      {(logSeen || tab === "log") && questId && <QuestLog questId={questId} refreshKey={logKey} />}
    </div>
  );

  const body = (onClose) => (
    <MotionConfig reducedMotion="user">
      {header(onClose)}
      {tabs}
      {advisorPanel}
      {logPanel}
    </MotionConfig>
  );

  // A suggestion arriving is said once, wherever the panel is.
  const arrival = (
    <p role="status" aria-live="polite" style={SR_ONLY}>
      {liveNudge ? `A suggestion from your advisor: ${liveNudge.title}` : ""}
    </p>
  );

  const closeSheet = () => { setOpen(false); setFocusTab(false); };

  // On a phone, a suggestion waiting behind the closed sheet puts a dot on Ask.
  const waiting = !!liveNudge && !open;

  // The docked column and the Ask button trade places with a slide: the column
  // narrows to nothing (its card keeps its width, so nothing inside reflows)
  // while the map beside it widens, and Ask slides in from the edge. Nothing
  // moves on the first paint or under reduced motion.
  const ease = [0.22, 0.8, 0.24, 1];
  const slide = animOK && !reduce ? { duration: 0.42, ease } : { duration: 0 };
  const askIn = animOK && !reduce ? { duration: 0.32, ease, delay: 0.18 } : { duration: 0 };

  return (
    <>
      <style>{PANEL_CSS}</style>
      {arrival}
      <AnimatePresence initial={false}>
        {docked && (
          <motion.aside key="qcp-dock" data-quest-dock="" aria-labelledby="qcp-title"
            initial={{ width: 0, marginLeft: 0, opacity: 0 }}
            animate={{ width: QUEST_PANEL_WIDTH + EDGE, marginLeft: QUEST_PANEL_GAP - EDGE, opacity: 1 }}
            exit={{ width: 0, marginLeft: 0, opacity: 0 }}
            transition={slide}
            style={{ flexShrink: 0, position: "sticky", top: 16, marginTop: 18, height: "calc(100vh - 32px)",
              overflow: "hidden", display: "flex", justifyContent: "flex-start" }}>
            {/* The fold-away circle on the card's left edge, like the sidebar's. The
                column clips at its edges while it slides, so the card sits EDGE in
                from the column's left and the circle straddles that line. */}
            {onMinimize && (
              <button type="button" onClick={() => { focusAsk.current = true; onMinimize(); }}
                aria-label="Minimize the advisor" title="Minimize" className={`sidebar-toggle ${FOCUS_CLASS}`}
                style={{ position: "absolute", left: 0, top: 30, zIndex: 2, width: 26, height: 26, borderRadius: "50%",
                  background: WHITE, border: "1px solid rgba(20,20,19,0.12)", boxShadow: "0 2px 8px rgba(20,20,19,0.08)",
                  display: "grid", placeItems: "center", cursor: "pointer", color: INK, padding: 0 }}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
                  strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M9 6l6 6-6 6" />
                </svg>
              </button>
            )}
            <div className="qcp"
              style={{ width: QUEST_PANEL_WIDTH, minWidth: QUEST_PANEL_WIDTH, marginLeft: EDGE, height: "100%", display: "flex",
                flexDirection: "column", overflow: "hidden", boxSizing: "border-box", background: WHITE, border: `1px solid ${LINE}`,
                borderRadius: RADIUS.card, fontFamily: SANS, ...vars }}>
              {body(null)}
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {!docked && (
          <motion.button key="qcp-ask" ref={askRef} type="button"
            initial={{ x: 140, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 140, opacity: 0 }}
            transition={askIn}
            onClick={() => { if (onRestore) { focusNext.current = "box"; onRestore(); return; } setFocusTab(false); setOpen(true); }}
            aria-haspopup={onRestore ? undefined : "dialog"} aria-expanded={onRestore ? undefined : open}
            aria-label={waiting ? "Ask, 1 suggestion" : "Ask your advisor"} className={`${FOCUS_CLASS} ${PRESS_CLASS}`}
            style={{ position: "fixed", right: 16, zIndex: 250,
              bottom: isMobile ? "calc(60px + env(safe-area-inset-bottom, 0px) + 16px)" : 24,
              display: "flex", alignItems: "center", gap: 8, minHeight: 52, padding: "0 20px 0 8px", borderRadius: RADIUS.pill,
              border: "none", background: c.button.bg, color: c.button.fg, fontFamily: SANS, fontWeight: 800, fontSize: "1.05rem",
              cursor: "pointer", boxShadow: "0 10px 28px rgba(20,20,19,0.22)", ...vars }}>
            <AdvisorMark size={36} />
            Ask
            {waiting && (
              <span aria-hidden="true" style={{ position: "absolute", top: -3, right: -3, width: 14, height: 14, borderRadius: "50%",
                boxSizing: "border-box", background: AMBER_KIND.has(liveNudge.kind) ? AMBER_EDGE : WHITE,
                border: `3px solid ${AMBER_KIND.has(liveNudge.kind) ? WHITE : c.button.bg}`, boxShadow: "0 1px 4px rgba(20,20,19,0.3)" }} />
            )}
          </motion.button>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {!docked && open && (
          <BottomSheet key="qcp-sheet" onClose={closeSheet} reduce={reduce} vars={vars}>
            {body(closeSheet)}
          </BottomSheet>
        )}
      </AnimatePresence>
    </>
  );
}

// ─── The bottom sheet ─────────────────────────────────────────────────────────
// The kit Sheet becomes a centred card above 640px, and the panel wants to be
// a tall sheet at every width below the docked layout, so it has its own: 90%
// of the screen, a drag handle (pull it down to close), focus moved in and
// kept inside, Escape closes, and focus goes back to the Ask button.

const FOCUSABLE = [
  "a[href]", "button:not([disabled])", "textarea:not([disabled])", "input:not([disabled])",
  "select:not([disabled])", "[tabindex]:not([tabindex='-1'])",
].join(",");

function BottomSheet({ onClose, reduce, vars, children }) {
  const panel = useRef(null);
  const drag = useDragControls();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const opener = document.activeElement;
    const el = panel.current;
    // The first one that is shown: the message box, or the Log tab when the log is open.
    const auto = [...(el?.querySelectorAll("[data-autofocus]") || [])].find((n) => n.offsetParent !== null);
    (auto || el)?.focus?.({ preventScroll: true });
    return () => { if (opener && document.contains(opener)) opener.focus?.({ preventScroll: true }); };
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      const el = panel.current;
      if (!el) return;
      if (e.key === "Escape") { e.stopPropagation(); closeRef.current?.(); return; }
      if (e.key !== "Tab") return;
      const items = [...el.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null || n === document.activeElement);
      if (!items.length) { e.preventDefault(); el.focus(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      const inside = el.contains(document.activeElement);
      if (!inside || (e.shiftKey && (document.activeElement === first || document.activeElement === el))) {
        e.preventDefault();
        (inside ? last : first).focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const from = reduce ? { opacity: 0 } : { y: "100%" };
  const to = reduce ? { opacity: 1 } : { y: 0 };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: reduce ? 0 : 0.18 }}
      onClick={() => onClose()}
      style={{ position: "fixed", inset: 0, zIndex: 410, background: "rgba(20,20,19,0.45)" }}>
      <motion.div ref={panel} role="dialog" aria-modal="true" aria-labelledby="qcp-title" tabIndex={-1}
        className="qcp qcp-sheet"
        initial={from} animate={to} exit={from}
        transition={reduce ? { duration: 0 } : { type: "spring", damping: 30, stiffness: 320 }}
        drag="y" dragControls={drag} dragListener={false} dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.7 }}
        onDragEnd={(e, info) => { if (info.offset.y > 120 || info.velocity.y > 700) onClose(); }}
        onClick={(e) => e.stopPropagation()}
        style={{ position: "absolute", left: 0, right: 0, bottom: 0, margin: "0 auto", width: "100%", maxWidth: 640,
          display: "flex", flexDirection: "column", overflow: "hidden", boxSizing: "border-box", outline: "none",
          background: WHITE, borderRadius: `${RADIUS.dialog}px ${RADIUS.dialog}px 0 0`, fontFamily: SANS,
          boxShadow: "0 -20px 60px rgba(0,0,0,0.2)", ...vars }}>
        {/* The handle: pull down to close. The close button in the header does the same for everyone else. */}
        <div aria-hidden="true" onPointerDown={(e) => drag.start(e)}
          style={{ flexShrink: 0, display: "flex", justifyContent: "center", padding: "10px 0 6px", touchAction: "none",
            cursor: "grab", background: WHITE }}>
          <span style={{ width: 44, height: 5, borderRadius: 99, background: LINE }} />
        </div>
        {children}
      </motion.div>
    </motion.div>
  );
}
