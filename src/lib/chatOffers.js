import { supabase } from "./supabase.js";
import { mergeProgress } from "../components/agents/outreach/ProgressChecklist.jsx";
import { mergeScreen } from "../components/agents/screen/screenModel.js";

// What the chat advisor asks the student to confirm, and the student's yes.
//
// The advisor reads text the student did not write (names and titles from web
// pages, on the agents' boards), so its tool call is never treated as the
// student's yes. A paid hand-off (Beaker, Talon, Quill) arrives as an
// `agent_offer` event: a card with what will run, what it uses, and a sealed
// token the model never saw. Only a tap on Start sends the token back
// (POST /chat/handoff), and that request streams the same events a run from
// the chat turn used to. A delete arrives as a `delete_offer` event: the row
// as stored, and the student's tap deletes it here, under RLS.

const LANGGRAPH_CHAT_URL = import.meta.env.VITE_LANGGRAPH_CHAT_URL;

const AGENT_EVENTS = new Set(["agent_offer", "agent_progress", "agent_screen", "outreach_started", "agent_started"]);

/** The agent run a reply carries, with one more event folded in, or null when
 *  the event is not an agent's. Beaker ends with outreach_started (no agent
 *  field), the others with agent_started. */
export function foldAgentEvent(run, evt) {
  if (!evt || !AGENT_EVENTS.has(evt.event)) return null;
  const agent = run?.agent || evt.agent || "outreach";
  if (evt.event === "agent_offer") {
    return {
      agent, lines: [], shots: [],
      offer: { token: evt.token, expires_at: evt.expires_at, action: evt.action || {}, cost: evt.cost || "", state: "waiting" },
    };
  }
  if (evt.event === "agent_progress") return { ...run, agent, lines: mergeProgress(run?.lines || [], evt.progress) };
  if (evt.event === "agent_screen") {
    return { ...run, agent, lines: run?.lines || [], shots: mergeScreen(run?.shots || [], evt.screen) };
  }
  return { lines: run?.lines || [], ...run, agent, outcome: evt };
}

/** A delete the advisor asked about, as the card shows it. */
export function deleteOfferFrom(evt) {
  if (evt?.event !== "delete_offer" || !evt.id || !TABLES[evt.kind]) return null;
  return { kind: evt.kind, id: String(evt.id), title: String(evt.title || "This entry"),
           detail: String(evt.detail || ""), state: "waiting" };
}

// Which table each kind lives in. Decided here, never taken from the event.
const TABLES = {
  activity: "student_activities",
  award: "student_awards",
  course: "student_courses",
  score: "student_test_scores",
};

/** Delete the row the student confirmed. RLS keeps it to their own rows; a
 *  row that is already gone reads as `false`, never as an error. */
export async function deleteOffered(offer) {
  const table = TABLES[offer?.kind];
  if (!table) throw new Error("Unknown entry");
  const { data, error } = await supabase.from(table).delete().eq("id", offer.id).select("id");
  if (error) throw error;
  return (data || []).length > 0;
}

export function offerExpired(offer, now = Date.now()) {
  return Number.isFinite(offer?.expires_at) && now / 1000 > offer.expires_at;
}

export class OfferError extends Error {
  constructor(status, code, message) {
    super(message || "That couldn't start. Ask in chat again.");
    this.status = status;
    this.code = code;
  }
}

/** The student's Start: run the offer and pass every event to onEvent.
 *  Throws OfferError for a refusal (expired, already started, not available). */
export async function startOffer(token, onEvent) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new OfferError(401, "signed_out", "Sign in again, then press Start.");
  const res = await fetch(`${LANGGRAPH_CHAT_URL}/chat/handoff`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({ token }),
  });
  if (!res.ok) {
    let detail = null;
    try { detail = (await res.json())?.detail; } catch { /* not JSON */ }
    throw new OfferError(res.status, detail?.error, detail?.message);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const data = line.slice(6);
      if (data === "[DONE]") return;
      let parsed;
      try { parsed = JSON.parse(data); } catch { continue; }
      if (parsed?.event) onEvent(parsed);
    }
  }
}

/** Save a change to one message of a saved conversation. Read fresh from the
 *  row, so a run that ends after the student moved to another chat still lands
 *  in the conversation it belongs to. */
export function saveMessagePatch(sessionId, msgId, patch) {
  if (!sessionId || !msgId) return Promise.resolve();
  // One save at a time per conversation: two cards answered in quick
  // succession would otherwise both read the old row and one would be lost.
  const prev = saving.get(sessionId) || Promise.resolve();
  const next = prev.then(() => writeMessagePatch(sessionId, msgId, patch)).catch((e) => {
    console.error("[chat] failed to save the card:", e?.message || e);
  });
  saving.set(sessionId, next);
  next.finally(() => { if (saving.get(sessionId) === next) saving.delete(sessionId); });
  return next;
}

const saving = new Map();   // sessionId -> the last queued save

async function writeMessagePatch(sessionId, msgId, patch) {
  const { data, error } = await supabase.from("chat_sessions").select("messages").eq("id", sessionId).single();
  if (error || !data) return;
  const messages = (data.messages || []).map((m) => (m.id === msgId ? { ...m, ...patch } : m));
  const { error: saveError } = await supabase.from("chat_sessions").update({ messages }).eq("id", sessionId);
  if (saveError) console.error("[chat] failed to save the card:", saveError.message);
}
