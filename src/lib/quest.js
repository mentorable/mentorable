import { supabase } from "./supabase.js";

const BASE = import.meta.env.VITE_LANGGRAPH_CHAT_URL;

/** A refusal or failure from the Quest API, with a message fit to show. */
export class QuestApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// The server decides what day it is from the zone saved on the profile. The
// browser's zone is only sent so the first visit has something to save.
function browserZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    return "";
  }
}

async function call(path, { method = "GET", body } = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new QuestApiError(401, "auth", "Your session ended. Sign in again.");
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
        "X-Timezone": browserZone(),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new QuestApiError(0, "network", "Could not reach Mentorable. Check your connection and try again.");
  }
  let json = null;
  try { json = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const d = json?.detail;
    throw new QuestApiError(
      res.status,
      (d && d.error) || "error",
      (d && d.message) || (typeof d === "string" ? d : "Something went wrong. Try again."),
    );
  }
  return json;
}

const post = (path, body = {}) => call(path, { method: "POST", body });

/** Wake the backend. It sleeps when idle and takes a while to boot, so this is
 *  fired as the app loads: the boot then overlaps with the student signing in
 *  instead of starting when their quest is requested. */
export function warmBackend() {
  if (!BASE) return;
  fetch(`${BASE}/health`, { mode: "no-cors" }).catch(() => {});
}

// Tasks carry `agent` (beaker | talon | quill | poise | null) and
// `agent_link` (the in-app path its "Do it with" button opens, or null), and
// the active quest's state carries `panel_left`, the side panel's messages
// left today.
export const questApi = {
  state:            ()             => call("/quest"),
  summary:          ()             => call("/quest/summary"),
  suggestions:      (refresh)      => post("/quest/suggestions", { refresh: !!refresh }),
  talk:             (body)         => post("/quest/talk", body),
  plan:             (body)         => post("/quest/plan", body),
  start:            (id)           => post(`/quest/${id}/start`),
  discard:          (id)           => post(`/quest/${id}/discard`),
  openTask:         (slot)         => post(`/quest/tasks/${slot}`),
  resources:        (slot)         => post(`/quest/tasks/${slot}/resources`),
  checkIn:          (slot, body)   => post(`/quest/tasks/${slot}/checkin`, { body }),
  followup:         (id, answer)   => post(`/quest/checkins/${id}/followup`, { answer }),
  pause:            (id)           => post(`/quest/${id}/pause`),
  resume:           (id)           => post(`/quest/${id}/resume`),
  retire:           (id)           => post(`/quest/${id}/retire`),
  takeBreak:        (id)           => post(`/quest/${id}/break`),
  settings:         (id, body)     => post(`/quest/${id}/settings`, body),
  portfolioDraft:   (id)           => post(`/quest/${id}/portfolio-draft`),
  portfolioSave:    (id, fields)   => post(`/quest/${id}/portfolio-save`, fields),
  portfolioDismiss: (id)           => post(`/quest/${id}/portfolio-dismiss`),
};

/** What happened with the agent a task was done with (Beaker, Talon, Quill or
 *  Poise), as `{ outcome }`: null when the task has no agent or nothing has
 *  happened yet, else `{ agent, line, done }`. The line is built by the server
 *  from the agent's own rows, never by a model, and only pre-fills the
 *  check-in: the student still checks in themselves. */
export async function fetchTaskOutcome(slot) {
  return call(`/quest/tasks/${slot}/outcome`);
}

// ── The project log and the advisor's nudges ─────────────────────────────────

/** The quest's log, newest first: `{ entries, notes_left }`. Each entry is
 *  `{ kind: "checkin"|"agent"|"milestone"|"note"|"link", id, at, milestone,
 *  title, text, url, agent }`. The server assembles it from the check-ins,
 *  the agents' results, the finished milestones and the student's own notes. */
export async function fetchQuestLog() {
  return call("/quest/log");
}

/** Adds a note or a link to the quest's log: `{ note: entry }`. A link's url
 *  must start with https://. Refusals (`NOTES_FULL`, `bad_note`,
 *  `no_active_quest`) arrive as a QuestApiError with a message fit to show. */
export async function addQuestNote({ kind, text, url }) {
  return post("/quest/notes", { kind, text, url: url || null });
}

/** Deletes one of the student's own notes or links: `{ ok: true }`. */
export async function deleteQuestNote(id) {
  return call(`/quest/notes/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Today's suggestion from the advisor, as `{ nudge }`: null, or
 *  `{ id, kind: "wrapup"|"behind"|"missed"|"thin", title, line, made, next,
 *  actions: [{ label, message }] }`. Written in code (and, for a milestone's
 *  wrap-up, by a model), and only ever a suggestion: an action is a message
 *  the student sends to the panel, never a change by itself. The page shows
 *  a wrap-up in the milestone moment (fetchMilestoneWrapup), not in the
 *  panel, so it leaves that kind out. */
export async function fetchNudge() {
  return call("/quest/nudge");
}

/** A finished milestone's wrap-up, for the moment shown right after the
 *  check-in that finished it: `{ wrapup }`, null or `{ milestone_id, position,
 *  title, summary, made, next, actions: [{ label, message }] }`. The server
 *  writes it once (a model call the first time) and stores it, so asking again
 *  is free. Like a nudge, an action is only a message the student sends to
 *  the panel. */
export async function fetchMilestoneWrapup(milestoneId) {
  return call(`/quest/milestones/${encodeURIComponent(milestoneId)}/wrapup`);
}

/** Hides a nudge for the rest of the day: `{ ok: true }`. */
export async function dismissNudge(id) {
  return post(`/quest/nudges/${encodeURIComponent(id)}/dismiss`);
}

/** What the nav chip needs, derived from a full state so a check-in does not
 *  cost a second request. */
export function summaryFromState(state) {
  if (!state) return null;
  const status = state.quest?.status || null;
  return {
    ...state.stats,
    status,
    has_quest: ["draft", "active", "paused"].includes(status),
    ever: !!state.ever,
    today_state: state.today_state || (status === "draft" ? "draft" : "none"),
  };
}

// ── Dates ────────────────────────────────────────────────────────────────────
// Every date from the API is a calendar date ("2026-09-23") in the student's
// own zone. new Date("2026-09-23") would read it as UTC midnight, which is the
// evening before anywhere in the US, so parse the parts instead.

export function parseDay(iso) {
  if (!iso) return null;
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function formatDay(iso, { weekday = true } = {}) {
  const d = parseDay(iso);
  if (!d) return "";
  return d.toLocaleDateString("en-US", {
    ...(weekday ? { weekday: "short" } : {}), month: "short", day: "numeric",
  });
}

export function weekdayName(iso) {
  const d = parseDay(iso);
  return d ? d.toLocaleDateString("en-US", { weekday: "long" }) : "";
}

/** "today", "tomorrow", or a weekday, relative to the server's today. */
export function relativeDay(iso, todayIso) {
  const a = parseDay(iso), b = parseDay(todayIso);
  if (!a || !b) return "";
  const diff = Math.round((a - b) / 86400000);
  if (diff === 0) return "today";
  if (diff === 1) return "tomorrow";
  if (diff > 1 && diff < 7) return weekdayName(iso);
  return formatDay(iso);
}
