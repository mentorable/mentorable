// The agent screen's model: the tabs an agent opened, folded from the
// "screen" events its backend streams (langgraph-service/app/nodes/agents/screen.py).
// One event per thing that really happened: a search and its results, a page
// it opened and the text it read, the facts that checked out, a draft email,
// or (Quill, Poise) the student's own words: their doc, notes pinned to quotes
// from it, an interview transcript, a rubric. The same id updates one tab in place.
//
// No imports, so it can be checked with plain Node.

export const KINDS = ["search", "page", "notes", "compose", "doc", "review", "transcript", "scores"];
export const SPEAKERS = ["interviewer", "student"];
const STATUSES = ["active", "done", "failed"];
export const MAX_TABS = 24;

const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A whole score from 1 to 5, or null when it is not a number. */
export function scoreOf(v) {
  if (typeof v === "boolean" || v === null || v === "") return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(5, Math.max(1, n)) : null;
}

/** What the student's own words are called on this agent's screen. */
const ownWords = (agentName) => (agentName === "Poise" ? "interview" : "draft");
/** A doc the backend sent (no link, no file): the student's draft or transcript, not an import. */
const backendDoc = (shot) => shot.source === "text" && !shot.url && !shot.fileName;

/** Only http(s) links ever become an href or an address on the screen. */
export function safeUrl(url) {
  if (typeof url !== "string") return "";
  try {
    const u = new URL(url.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : "";
  } catch {
    return "";
  }
}

export function domainOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function clean(event) {
  const kind = KINDS.includes(event.kind) ? event.kind : null;
  if (!kind || !event.id) return null;
  const shot = { id: String(event.id).slice(0, 60), kind, status: STATUSES.includes(event.status) ? event.status : "done" };
  if (kind === "search") {
    shot.query = str(event.query, 200);
    shot.results = (Array.isArray(event.results) ? event.results : []).map((r) => {
      const url = safeUrl(r?.url);
      return url ? { url, title: str(r.title, 160) || domainOf(url), domain: str(r.domain, 80) || domainOf(url), snippet: str(r.snippet, 300) } : null;
    }).filter(Boolean).slice(0, 8);
  } else if (kind === "page") {
    shot.url = safeUrl(event.url);
    if (!shot.url) return null;
    shot.domain = str(event.domain, 80) || domainOf(shot.url);
    shot.title = str(event.title, 160);
    shot.excerpt = str(event.excerpt, 1200);
  } else if (kind === "notes") {
    shot.title = str(event.title, 80);
    shot.notes = (Array.isArray(event.notes) ? event.notes : []).map((n) => {
      const text = str(n?.text, 300);
      const url = safeUrl(n?.url);
      return text ? { text, url, domain: url ? (str(n.domain, 80) || domainOf(url)) : "" } : null;
    }).filter(Boolean).slice(0, 8);
  } else if (kind === "compose") {
    shot.to = str(event.to, 160);
    shot.subject = str(event.subject, 200);
    shot.body = str(event.body, 4000);
  } else if (kind === "doc") {
    shot.source = event.source === "word" ? "word" : event.source === "google" ? "google" : "text";
    shot.title = str(event.title, 200);
    shot.url = safeUrl(event.url);
    shot.fileName = str(event.fileName, 200);
    shot.text = str(event.text, 60000);
  } else if (kind === "review") {
    shot.title = str(event.title, 80);
    shot.notes = (Array.isArray(event.notes) ? event.notes : []).map((n) => {
      const quote = str(n?.quote, 300);
      const observation = str(n?.observation, 400);
      return quote && observation ? { quote, observation, question: str(n.question, 240) } : null;
    }).filter(Boolean).slice(0, 12);
    const dropped = Math.trunc(Number(event.dropped));
    shot.dropped = Number.isFinite(dropped) ? Math.min(99, Math.max(0, dropped)) : 0;
  } else if (kind === "transcript") {
    shot.title = str(event.title, 80);
    shot.lines = (Array.isArray(event.lines) ? event.lines : []).map((l) => {
      const text = str(l?.text, 1200);
      return text && SPEAKERS.includes(l.speaker) ? { speaker: l.speaker, text } : null;
    }).filter(Boolean).slice(0, 200);
  } else if (kind === "scores") {
    shot.title = str(event.title, 80);
    shot.rows = (Array.isArray(event.rows) ? event.rows : []).map((r) => {
      const label = str(r?.label, 60);
      const score = scoreOf(r?.score);
      return label && score !== null ? { label, score, note: str(r.note, 240) } : null;
    }).filter(Boolean).slice(0, 10);
  }
  return shot;
}

/** Fold one event into the tabs. Anything that is not a screen event leaves
 *  them as they were. A field an update leaves empty keeps its earlier value
 *  (a "done" page keeps the title its "active" event carried). */
export function mergeScreen(shots, event) {
  if (!event || event.type !== "screen") return shots;
  const shot = clean(event);
  if (!shot) return shots;
  const at = shots.findIndex((s) => s.id === shot.id);
  if (at === -1) {
    const next = [...shots, { ...shot, seq: shots.length ? shots[shots.length - 1].seq + 1 : 1 }];
    return next.length > MAX_TABS ? next.slice(next.length - MAX_TABS) : next;
  }
  const merged = { ...shots[at] };
  for (const [k, v] of Object.entries(shot)) {
    const empty = v === "" || (Array.isArray(v) && v.length === 0 && shot.status !== "done");
    if (!empty) merged[k] = v;
  }
  const next = shots.slice();
  next[at] = merged;
  return next;
}

/** What a tab says on its strip. */
export function tabLabel(shot, agentName = "The agent") {
  if (shot.kind === "search") return shot.status === "failed" ? `Didn't go through: ${shot.query || "search"}` : shot.query || "Search";
  if (shot.kind === "page") {
    if (shot.status === "failed") return `Didn't open: ${shot.domain || "page"}`;
    return shot.status === "done" && shot.title ? shot.title : shot.domain || "Page";
  }
  if (shot.kind === "notes") return "Facts kept";
  if (shot.kind === "compose") return "Draft email";
  if (shot.kind === "doc") {
    if (backendDoc(shot)) return `Your ${ownWords(agentName)}`;
    return shot.title || (shot.source === "word" ? "Word file" : "Your doc");
  }
  // Fixed labels, so a tab never changes its name as it finishes.
  if (shot.kind === "review") return "Notes";
  if (shot.kind === "transcript") return "Transcript";
  if (shot.kind === "scores") return "Scores";
  return agentName;
}

/** One sentence saying what this tab is, for the caption and screen readers. */
export function tabSentence(shot, agentName = "The agent") {
  const who = agentName;
  if (shot.kind === "search") {
    if (shot.status === "active") return `${who} is searching the web for "${shot.query}".`;
    if (shot.status === "failed") return `${who}'s search for "${shot.query}" didn't go through.`;
    const n = shot.results.length;
    return `${who} searched for "${shot.query}" and got ${n} ${n === 1 ? "result" : "results"}.`;
  }
  if (shot.kind === "page") {
    if (shot.status === "active") return `${who} is opening ${shot.domain}.`;
    if (shot.status === "failed") return `${shot.domain} wouldn't open, so ${who} moved on.`;
    return `${who} read ${shot.title ? `"${shot.title}" on ` : ""}${shot.domain}.`;
  }
  if (shot.kind === "notes") return `${who} kept ${shot.notes.length} ${shot.notes.length === 1 ? "fact" : "facts"} it could link to a source.`;
  if (shot.kind === "compose") return `${who} wrote a draft. Nothing has been sent.`;
  if (shot.kind === "doc") {
    if (backendDoc(shot)) {
      const own = ownWords(agentName);
      if (shot.status === "active") return `${who} is reading your ${own}.`;
      if (shot.status === "failed") return `${who} couldn't read your ${own}.`;
      return `${who} read your ${own}${shot.title ? `, "${shot.title}"` : ""}.`;
    }
    if (shot.status === "active") return `${who} is opening your doc.`;
    if (shot.status === "failed") return `${who} couldn't open that doc.`;
    return `${who} opened ${shot.title ? `"${shot.title}"` : "your doc"}.`;
  }
  if (shot.kind === "review") {
    const own = ownWords(agentName);
    if (shot.status === "active") return `${who} is reading your ${own} closely.`;
    if (shot.status === "failed") return `${who} couldn't finish its notes on your ${own}.`;
    const kept = `${who} kept ${plural(shot.notes.length, "note")}, each pinned to your own words`;
    return shot.dropped ? `${kept}, and left out ${shot.dropped} more that didn't point at them.` : `${kept}.`;
  }
  if (shot.kind === "transcript") {
    if (shot.status === "active") return `${who} is reading back your interview.`;
    if (shot.status === "failed") return `${who} couldn't read your interview.`;
    return `${who} read back your interview, ${plural(shot.lines.length, "line")}.`;
  }
  if (shot.kind === "scores") {
    if (shot.status === "active") return `${who} is scoring your answers.`;
    if (shot.status === "failed") return `${who} couldn't score this one.`;
    return `${who} scored ${plural(shot.rows.length, "part")} of your interview from 1 to 5.`;
  }
  return "";
}

/** A short sentence for a narrow status line: what happened, without the query or title. */
export function tabShort(shot, agentName = "The agent") {
  const who = agentName;
  const n = shot.results?.length || 0;
  const verb = { search: ["is searching the web", n ? `searched and got ${n} ${n === 1 ? "result" : "results"}` : "searched and found nothing", "search didn't go through"],
    page: [`is opening ${shot.domain}`, `read ${shot.domain}`, `couldn't open ${shot.domain}`],
    notes: ["is checking facts", "kept the facts that checked out", "kept no facts"],
    compose: ["is writing", "wrote a draft. Nothing is sent", "couldn't write a draft"],
    doc: backendDoc(shot) ? [`is reading your ${ownWords(agentName)}`, `read your ${ownWords(agentName)}`, `couldn't read your ${ownWords(agentName)}`]
      : ["is opening your doc", "opened your doc", "couldn't open your doc"],
    review: ["is writing notes", `kept ${plural(shot.notes?.length || 0, "note")}`, "couldn't finish its notes"],
    transcript: ["is reading back your interview", "read back your interview", "couldn't read your interview"],
    scores: ["is scoring your answers", "scored your answers", "couldn't score this one"] }[shot.kind] || ["is working", "did a step", "hit a snag"];
  const v = verb[shot.status === "active" ? 0 : shot.status === "failed" ? 2 : 1];
  return shot.status === "failed" && shot.kind === "search" ? `${who}'s ${v}.` : `${who} ${v}.`;
}

/** What a working tab is doing, said after its name to a screen reader (", reading"). */
export function tabBusy(shot) {
  if (shot.status !== "active") return "";
  if (shot.kind === "search") return ", searching";
  if (shot.kind === "page") return ", opening";
  if (shot.kind === "compose") return ", writing";
  if (shot.kind === "scores") return ", scoring";
  if (shot.kind === "doc" && !backendDoc(shot)) return ", opening";
  return ", reading";
}

/** The address bar's text: a real URL, or a plain description where there is none. */
export function addressOf(shot, agentName = "The agent") {
  if (shot.kind === "page") return { url: shot.url, text: shot.url.replace(/^https?:\/\/(www\.)?/, "") };
  if (shot.kind === "search") return { url: "", text: `Web search: ${shot.query}` };
  if (shot.kind === "notes") return { url: "", text: `${agentName}'s notes` };
  if (shot.kind === "compose") return { url: "", text: "Draft email, not sent" };
  if (shot.kind === "doc") {
    if (shot.url) return { url: shot.url, text: shot.title ? `Google Docs: ${shot.title}` : shot.url.replace(/^https?:\/\//, "") };
    if (backendDoc(shot)) return { url: "", text: "Read only, nothing in it changes" };
    return { url: "", text: shot.fileName ? `${shot.fileName}, on your computer` : "Your doc" };
  }
  // The tab names the thing; the address says where it sits, so the two never repeat.
  if (shot.kind === "review") return { url: "", text: `Pinned to your ${ownWords(agentName)}` };
  if (shot.kind === "transcript") return { url: "", text: "Your interview, word for word" };
  if (shot.kind === "scores") return { url: "", text: "From 1 to 5, for this practice" };
  return { url: "", text: "" };
}
