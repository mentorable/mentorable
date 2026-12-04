import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion, useDragControls, useReducedMotion } from "framer-motion";
import { Link } from "react-router-dom";
import { supabase } from "../../lib/supabase.js";
import { getValidUser } from "../../lib/auth.js";
import { streamChatResponse } from "../../lib/mentora.js";
import { markChatGenerating, clearChatGenerating } from "../../lib/liveState.js";
import Spinner from "../common/Spinner.jsx";
import { ChatMinTextSize, Message, STREAMING_CSS } from "../chat/ChatMessage.jsx";
import { mergeProgress } from "../agents/outreach/ProgressChecklist.jsx";
import { mergeScreen } from "../agents/screen/screenModel.js";
import { FOCUS_CLASS, PRESS_CLASS, RADIUS, ringVar } from "../ui/tokens.js";
import { AdvisorMark, Button, INPUT_CLASS, LINK_CLASS, inputStyle } from "../ui/kit.jsx";
import { SANS, BG, WHITE, INK, MID, MUTED, LINE, AMBER, DANGER, useQuestColors } from "./questUi.jsx";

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

/** The docked column's width and the gap beside it, for the page's layout. */
export const QUEST_PANEL_WIDTH = 380;
export const QUEST_PANEL_GAP = 24;

const PANEL_MODEL = "haiku-5-5";   // the backend uses Haiku here whatever is sent; this labels the replies
const MAX_INPUT = 2000;
const SESSION_LIMIT = 40;
const WAKE_AFTER_MS = 7000;        // no word from the backend by now: it is probably waking up
const MIN_TEXT_PX = 14.4;          // 0.9rem: nothing in the panel is smaller
const LIMIT_COPY = "That's all the Quest chat for today. Come back tomorrow, or keep going in Chat.";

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
@media (prefers-reduced-motion: reduce) {
  .qcp .streaming-bubble, .qcp .streaming-bubble::before { animation: none; }
  .qcp-chip { transition: none; }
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

export default function QuestChatPanel({ quest, todayTask, onQuestChanged, isMobile, docked = false, panelLeft }) {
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
  const noteTimer = useRef(null);
  const picked = useRef(false);                            // a conversation has been chosen (by default or by hand)
  const sending = useRef(false);                           // a send is in flight (state lags a fast double tap)
  const listRef = useRef(null);
  const boxRef = useRef(null);
  const questId = quest?.id ?? null;
  const shown = docked || open;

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
  }, [messages, waking, problem, shown]);

  const showNote = (text) => {
    clearTimeout(noteTimer.current);
    setNote(text);
    noteTimer.current = setTimeout(() => setNote(null), 6000);
  };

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
    let agentRun = null;   // set when the advisor hands this reply to an agent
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
      setMessages(before);
      setStreaming(false);
      setDraft(text);
      setProblem(shownProblem);
      if (createdHere) {
        // Nothing was said in it yet, so the empty conversation goes.
        await supabase.from("chat_sessions").delete().eq("id", sessionId).eq("user_id", userId);
        setSessions((prev) => prev.filter((s) => s.id !== sessionId));
        setActiveId(null);
      } else {
        await supabase.from("chat_sessions").update({ messages: before }).eq("id", sessionId);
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
          // An agent the advisor handed work to, as on the Chat page: its
          // checklist, its screen and how it ended ride on this reply.
          if (evt.event === "agent_progress" || evt.event === "agent_screen" || evt.event === "outreach_started"
            || evt.event === "agent_started") {
            const agent = agentRun?.agent || evt.agent || "outreach";
            agentRun = evt.event === "agent_progress"
              ? { ...agentRun, agent, lines: mergeProgress(agentRun?.lines || [], evt.progress) }
              : evt.event === "agent_screen"
                ? { ...agentRun, agent, lines: agentRun?.lines || [], shots: mergeScreen(agentRun?.shots || [], evt.screen) }
                : { lines: agentRun?.lines || [], ...agentRun, agent, outcome: evt };
            const run = agentRun;
            setMessages((prev) => prev.map((m) => (m.id === aiMsgId ? { ...m, agentRun: run } : m)));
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
          const aiMsgFinal = { ...aiMsgBase, content: fullText, streaming: false, ...(agentRun ? { agentRun } : {}) };
          const finalMessages = [...withUser, aiMsgFinal];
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

  const autoSize = () => {
    const ta = boxRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`;
  };

  const header = (onClose) => (
    <div style={{ flexShrink: 0, padding: "12px 14px 12px 16px", borderBottom: `1px solid ${LINE}`, background: WHITE }}>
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

      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, minWidth: 0 }}>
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

  const list = (
    <div ref={listRef} role="log" aria-live="polite" aria-busy={streaming || undefined} aria-label="Conversation with your advisor"
      className="qcp-msgs"
      style={{ flex: 1, minHeight: 0, overflowY: "auto", overscrollBehavior: "contain", background: BG, padding: "16px 14px 8px" }}>
      {empty}
      <ChatMinTextSize value={MIN_TEXT_PX}>
        {messages.map((msg) => <Message key={msg.id} msg={msg} isMobile />)}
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

  const body = (onClose) => (
    <MotionConfig reducedMotion="user">
      {header(onClose)}
      {list}
      {footer}
    </MotionConfig>
  );

  if (docked) {
    return (
      <aside aria-labelledby="qcp-title" className="qcp"
        style={{ width: QUEST_PANEL_WIDTH, flexShrink: 0, position: "sticky", top: 16, marginTop: 18,
          height: "calc(100vh - 32px)", display: "flex", flexDirection: "column", overflow: "hidden", boxSizing: "border-box",
          background: WHITE, border: `1px solid ${LINE}`, borderRadius: RADIUS.card, fontFamily: SANS, ...vars }}>
        <style>{PANEL_CSS}</style>
        {body(null)}
      </aside>
    );
  }

  return (
    <>
      <style>{PANEL_CSS}</style>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open}
        aria-label="Ask your advisor" className={`${FOCUS_CLASS} ${PRESS_CLASS}`}
        style={{ position: "fixed", right: 16, zIndex: 250,
          bottom: isMobile ? "calc(60px + env(safe-area-inset-bottom, 0px) + 16px)" : 24,
          display: "flex", alignItems: "center", gap: 8, minHeight: 52, padding: "0 20px 0 8px", borderRadius: RADIUS.pill,
          border: "none", background: c.button.bg, color: c.button.fg, fontFamily: SANS, fontWeight: 800, fontSize: "1.05rem",
          cursor: "pointer", boxShadow: "0 10px 28px rgba(20,20,19,0.22)", ...vars }}>
        <AdvisorMark size={36} />
        Ask
      </button>
      <AnimatePresence>
        {open && (
          <BottomSheet key="qcp-sheet" onClose={() => setOpen(false)} reduce={reduce} vars={vars}>
            {body(() => setOpen(false))}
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
    (el?.querySelector("[data-autofocus]") || el)?.focus?.({ preventScroll: true });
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
