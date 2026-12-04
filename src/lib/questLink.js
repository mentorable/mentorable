// A Quest task done with an agent. The task's "Do it with <Name>" button opens
// the agent's page with ?quest_task=<task id>; the page keeps that id here for
// the rest of the visit, so the agent's create call can tag what it makes
// (the backend checks the id is the student's own open task with this agent,
// and ignores it otherwise) and the page can show the way back to Quest. The
// Quest page clears it after the check-in.
//
// sessionStorage only: one tab, gone when it closes. Every access is wrapped,
// because a private window or blocked site data can make storage throw, and a
// missing store just means no quest task. Where storage throws, a copy in
// memory carries the entry until the page reloads.

export const QUEST_TASK_KEY = "mentorable.questTask";

const AGENTS = new Set(["beaker", "talon", "quill", "poise"]);
const MAX_AGE_MS = 12 * 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The fallback for a browser whose sessionStorage throws.
let inMemory = null;

/** The quest_task value from a URLSearchParams, a query string, or anything
 *  with a get(). "" when absent or unreadable. */
function paramOf(searchParams) {
  try {
    if (searchParams && typeof searchParams.get === "function") return String(searchParams.get("quest_task") || "");
    if (typeof searchParams === "string") return new URLSearchParams(searchParams).get("quest_task") || "";
  } catch { /* unreadable: no quest task */ }
  return "";
}

function read() {
  let raw = null;
  try { raw = sessionStorage.getItem(QUEST_TASK_KEY); } catch { return inMemory; }
  if (!raw) return inMemory;   // a write that threw (a full or locked store) leaves only the copy
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== "object" || !UUID_RE.test(String(v.id || "")) || !AGENTS.has(v.agent)) return null;
    if (!Number.isFinite(v.at)) return null;
    return { id: v.id, agent: v.agent, at: v.at };
  } catch {
    return null;
  }
}

/** Reads quest_task from the URL. When it is there (and looks like a task
 *  id), stores { id, agent, at } and returns it; otherwise returns null and
 *  leaves whatever was stored alone. */
export function rememberQuestTask(searchParams, agent) {
  const id = paramOf(searchParams).trim();
  if (!id || !UUID_RE.test(id) || !AGENTS.has(agent)) return null;
  const entry = { id, agent, at: Date.now() };
  inMemory = entry;
  try { sessionStorage.setItem(QUEST_TASK_KEY, JSON.stringify(entry)); } catch { /* the copy in memory carries it */ }
  return entry;
}

/** The stored entry when it is for this agent and under 12 hours old, else null. */
export function questTaskFor(agent) {
  const v = read();
  if (!v || v.agent !== agent) return null;
  const age = Date.now() - v.at;
  if (age < 0 || age > MAX_AGE_MS) return null;
  return v;
}

/** Forgets the quest task (after the check-in). */
export function clearQuestTask() {
  inMemory = null;
  try { sessionStorage.removeItem(QUEST_TASK_KEY); } catch { /* nothing stored */ }
}
