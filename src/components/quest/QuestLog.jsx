import { useCallback, useEffect, useId, useRef, useState } from "react";
import { addQuestNote, deleteQuestNote, fetchQuestLog, formatDay } from "../../lib/quest.js";
import Spinner from "../common/Spinner.jsx";
import Mascot from "../agents/Mascot.jsx";
import { Glyph } from "../ui/Icons.jsx";
import { FOCUS_CLASS, RADIUS, SURFACE } from "../ui/tokens.js";
import { Button, INPUT_CLASS, LINK_CLASS, REMOVE_CLASS, SR_ONLY, inputStyle } from "../ui/kit.jsx";
import { SANS, WHITE, INK, MID, MUTED, LINE, AMBER, DANGER, useQuestColors } from "./questUi.jsx";
import { crewName } from "./QuestPanels.jsx";

// The quest's project log: what the student did, day by day. The server
// builds it from the check-ins, the agents' results and the finished
// milestones; the one thing written here is the student's own notes and
// links. Nothing in it is a model's words except a milestone's wrap-up.
// Grouped by milestone, newest first. A note or link can be deleted, after a
// second tap inside its own row.

const TEXT_MAX = 500;
const URL_MAX = 2000;

// What has been typed in the form, per quest, kept while the app is open: the
// phone's sheet unmounts the log when it closes, and typed words are never lost.
const typed = new Map();

/** The https URL a student typed, or null with a reason. A bare
 *  "example.com/page" (or "example.com:8080/page") gets https:// put in front;
 *  anything else that is not https is refused, never rewritten. A colon
 *  followed by a digit is a port, not a scheme. */
function readUrl(raw) {
  const s = raw.trim();
  if (!s) return { url: null };
  const full = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s) ? s : `https://${s}`;
  if (!/^https:\/\//i.test(full)) return { error: "Links need to start with https://." };
  if (full.length > URL_MAX) return { error: "That link is too long." };
  try {
    const u = new URL(full);
    if (u.protocol !== "https:" || !u.hostname.includes(".")) return { error: "That does not look like a web link." };
    return { url: u.href };
  } catch {
    return { error: "That does not look like a web link." };
  }
}

/** A link from the log, only when it is https. */
function safeHref(url) {
  if (typeof url !== "string") return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

function hostOf(href) {
  try { return new URL(href).hostname.replace(/^www\./, ""); } catch { return ""; }
}

/** A calendar date goes through parseDay (formatDay); a timestamp is read as
 *  a moment and shown in the student's own zone. */
function when(at) {
  if (!at) return { short: "", full: "" };
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(at))) {
    return { short: formatDay(at, { weekday: false }), full: formatDay(at) };
  }
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return { short: "", full: "" };
  return {
    short: d.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
    full: d.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
  };
}

/** Groups newest milestone first. A note has no milestone of its own, so it
 *  sits with the entries around it: the newer one's milestone, else the
 *  older one's. */
function groupByMilestone(entries) {
  const pos = entries.map((e) => (Number.isInteger(e.milestone) ? e.milestone : null));
  let carry = null;
  for (let i = 0; i < pos.length; i += 1) {
    if (pos[i] != null) carry = pos[i];
    else if (carry != null) pos[i] = carry;
  }
  carry = null;
  for (let i = pos.length - 1; i >= 0; i -= 1) {
    if (pos[i] != null) carry = pos[i];
    else pos[i] = carry;
  }
  const groups = new Map();
  entries.forEach((e, i) => {
    const key = pos[i] ?? 0;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  });
  return [...groups.entries()].sort((a, b) => b[0] - a[0]).map(([position, items]) => ({ position, items }));
}

const KIND_LABEL = { checkin: "Check-in", agent: "Agent", milestone: "Milestone", note: "Note", link: "Link" };
const KIND_GLYPH = { checkin: "check", milestone: "flag", note: "pencil", link: "out" };

function EntryIcon({ entry }) {
  const c = useQuestColors();
  const box = { flexShrink: 0, width: 32, height: 32, borderRadius: RADIUS.control, display: "grid", placeItems: "center",
    boxSizing: "border-box" };
  if (entry.kind === "agent" && entry.agent) {
    return (
      <span aria-hidden="true" style={{ ...box, background: SURFACE, border: `1px solid ${LINE}`, overflow: "hidden" }}>
        <Mascot agent={entry.agent} size={28} animate={false} title="" />
      </span>
    );
  }
  const accent = entry.kind === "milestone";
  return (
    <span aria-hidden="true" style={{ ...box, background: accent ? c.softer : SURFACE, border: `1px solid ${accent ? c.soft : LINE}`,
      color: accent ? c.onSoft : MID }}>
      <Glyph kind={KIND_GLYPH[entry.kind] || "sparkle"} size={16} />
    </span>
  );
}

export default function QuestLog({ questId, onChanged, refreshKey = 0 }) {
  const c = useQuestColors();
  const ids = useId();
  const [phase, setPhase] = useState("loading");      // loading | ready | error
  const [entries, setEntries] = useState([]);
  const [notesLeft, setNotesLeft] = useState(null);
  const saved = typed.get(questId) || { text: "", url: "" };
  const [text, setText] = useState(saved.text);
  const [url, setUrl] = useState(saved.url);
  const [adding, setAdding] = useState(false);
  const [formError, setFormError] = useState(null);
  const [said, setSaid] = useState("");                // the polite live region's latest line
  const [confirming, setConfirming] = useState(null);  // the id of the row asking "Delete this?"
  const [deleting, setDeleting] = useState(null);
  const [rowError, setRowError] = useState(null);      // { id, text }
  const listHeadRef = useRef(null);
  const textRef = useRef(null);
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setPhase("loading");
    try {
      const r = await fetchQuestLog();
      if (seq !== loadSeq.current) return;
      setEntries(Array.isArray(r?.entries) ? r.entries : []);
      setNotesLeft(typeof r?.notes_left === "number" ? r.notes_left : null);
      setPhase("ready");
    } catch (e) {
      if (seq !== loadSeq.current) return;
      console.warn("[quest log] load failed:", e?.message);
      setPhase("error");
    }
  }, []);

  // Fetched again whenever the panel says the log may be stale (the tab was
  // opened, or the quest changed). The list stays on screen meanwhile.
  useEffect(() => { load(); }, [load, questId, refreshKey]);

  // Typed words outlive the component (see `typed`).
  useEffect(() => { typed.set(questId, { text, url }); }, [questId, text, url]);

  const full = notesLeft === 0;

  const submit = async (e) => {
    e.preventDefault();
    if (adding || full) return;
    setFormError(null);
    const body = text.trim();
    const link = readUrl(url);
    if (link.error) { setFormError(link.error); return; }
    if (!body && !link.url) { setFormError("Write a note, or paste a link."); textRef.current?.focus(); return; }
    if (body.length > TEXT_MAX) { setFormError(`Keep it under ${TEXT_MAX} characters.`); return; }
    setAdding(true);
    try {
      const r = await addQuestNote({ kind: link.url ? "link" : "note", text: body, url: link.url });
      const entry = r?.note;
      if (entry?.id) setEntries((prev) => [entry, ...prev.filter((x) => x.id !== entry.id)]);
      else load();
      setNotesLeft((n) => (typeof n === "number" ? Math.max(0, n - 1) : n));
      setText("");
      setUrl("");
      typed.delete(questId);
      setSaid(link.url ? "Link added to your log." : "Note added to your log.");
      onChanged?.();
    } catch (err) {
      // What was typed stays in the boxes.
      if (err?.code === "NOTES_FULL") setNotesLeft(0);
      setFormError(err?.message || "That did not save. Try again.");
    } finally {
      setAdding(false);
    }
  };

  const remove = async (entry) => {
    if (deleting) return;
    setDeleting(entry.id);
    setRowError(null);
    try {
      await deleteQuestNote(entry.id);
      setEntries((prev) => prev.filter((x) => x.id !== entry.id));
      setNotesLeft((n) => (typeof n === "number" ? n + 1 : n));
      setConfirming(null);
      setSaid(entry.kind === "link" ? "Link deleted." : "Note deleted.");
      listHeadRef.current?.focus({ preventScroll: true });
      onChanged?.();
    } catch (err) {
      // Already gone on the server: it goes here too.
      if (err?.status === 404) {
        setEntries((prev) => prev.filter((x) => x.id !== entry.id));
        setConfirming(null);
        listHeadRef.current?.focus({ preventScroll: true });
      } else {
        setRowError({ id: entry.id, text: err?.message || "That did not delete. Try again." });
      }
    } finally {
      setDeleting(null);
    }
  };

  const fieldStyle = { ...inputStyle, width: "100%", boxSizing: "border-box", minWidth: 0, minHeight: 44 };
  const count = text.length > TEXT_MAX * 0.85;

  return (
    <div style={{ fontFamily: SANS, padding: "14px 14px 20px", boxSizing: "border-box", minWidth: 0 }}>
      <p role="status" aria-live="polite" style={SR_ONLY}>{said}</p>

      <form onSubmit={submit} noValidate aria-labelledby={`${ids}-form`}
        style={{ background: WHITE, border: `1px solid ${LINE}`, borderRadius: RADIUS.control, padding: "12px 12px 14px" }}>
        <h3 id={`${ids}-form`} style={{ margin: "0 0 8px", fontSize: "1rem", fontWeight: 800, color: INK }}>Add a note or link</h3>
        <label htmlFor={`${ids}-text`} style={{ display: "block", fontSize: "0.9rem", fontWeight: 700, color: MID, marginBottom: 4 }}>
          Note
        </label>
        <textarea id={`${ids}-text`} ref={textRef} rows={2} value={text} disabled={full}
          onChange={(e) => { setText(e.target.value.slice(0, TEXT_MAX + 50)); if (formError) setFormError(null); }}
          placeholder="What you found, decided or want to remember"
          className={INPUT_CLASS}
          aria-describedby={formError && !full ? `${ids}-err` : undefined}
          style={{ ...fieldStyle, resize: "vertical", padding: "10px 12px", lineHeight: 1.45 }} />
        {count && (
          <p style={{ margin: "4px 2px 0", fontSize: "0.9rem", fontWeight: 600, color: text.length > TEXT_MAX ? DANGER : AMBER }}>
            {text.length} / {TEXT_MAX} characters
          </p>
        )}
        <label htmlFor={`${ids}-url`} style={{ display: "block", fontSize: "0.9rem", fontWeight: 700, color: MID, margin: "10px 0 4px" }}>
          Link <span style={{ fontWeight: 600, color: MUTED }}>(optional)</span>
        </label>
        <input id={`${ids}-url`} type="url" inputMode="url" autoComplete="url" value={url} disabled={full}
          onChange={(e) => { setUrl(e.target.value.slice(0, URL_MAX + 50)); if (formError) setFormError(null); }}
          placeholder="https://"
          className={INPUT_CLASS}
          aria-describedby={formError && !full ? `${ids}-err` : undefined}
          style={{ ...fieldStyle, padding: "0 12px" }} />
        {formError && !full && (
          <p id={`${ids}-err`} role="alert" style={{ margin: "8px 2px 0", fontSize: "0.95rem", fontWeight: 700, color: DANGER, lineHeight: 1.45 }}>
            {formError}
          </p>
        )}
        {full && (
          <p style={{ margin: "8px 2px 0", fontSize: "0.95rem", fontWeight: 600, color: MID, lineHeight: 1.45 }}>
            This quest has 100 notes. Delete one to add another.
          </p>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10, flexWrap: "wrap" }}>
          <Button kind="primary" type="submit" busy={adding} disabled={full || (!text.trim() && !url.trim())}>
            Add to log
          </Button>
          {typeof notesLeft === "number" && notesLeft > 0 && notesLeft <= 10 && (
            <span style={{ fontSize: "0.9rem", fontWeight: 600, color: MUTED }}>{notesLeft} left on this quest</span>
          )}
        </div>
      </form>

      <h3 ref={listHeadRef} tabIndex={-1} className={FOCUS_CLASS}
        style={{ margin: "18px 0 8px", fontSize: "1rem", fontWeight: 800, color: INK }}>
        Your log
      </h3>

      {phase === "loading" && entries.length === 0 && (
        <div role="status" style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}>
          <Spinner size={16} color={c.text} />
          <span style={{ fontSize: "0.9rem", fontWeight: 600, color: MUTED }}>Loading your log...</span>
        </div>
      )}

      {phase === "error" && (
        <div style={{ padding: "12px 14px", borderRadius: RADIUS.control, background: WHITE, border: `1px solid ${LINE}` }}>
          <p role="alert" style={{ margin: 0, fontSize: "0.95rem", fontWeight: 700, color: DANGER, lineHeight: 1.5 }}>
            Couldn't load your log.
          </p>
          <Button kind="secondary" onClick={load} style={{ marginTop: 10 }}>Try again</Button>
        </div>
      )}

      {phase === "ready" && entries.length === 0 && (
        <p style={{ margin: 0, fontSize: "0.95rem", fontWeight: 500, color: MID, lineHeight: 1.55 }}>
          Your check-ins, agent work and notes will collect here as you go.
        </p>
      )}

      {entries.length > 0 && phase !== "error" && groupByMilestone(entries).map((g) => (
        <section key={g.position} aria-label={g.position ? `Milestone ${g.position}` : "Notes"} style={{ marginBottom: 14 }}>
          {g.position > 0 && (
            <h4 style={{ margin: "0 0 6px", fontSize: "0.9rem", fontWeight: 800, color: c.text, letterSpacing: "0.02em" }}>
              Milestone {g.position}
            </h4>
          )}
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
            {g.items.map((entry) => (
              <LogRow key={`${entry.kind}:${entry.id}`} entry={entry}
                confirming={confirming === entry.id} deleting={deleting === entry.id}
                error={rowError?.id === entry.id ? rowError.text : null}
                onAsk={() => { setRowError(null); setConfirming(entry.id); }}
                onKeep={() => { setRowError(null); setConfirming(null); }}
                onDelete={() => remove(entry)} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function LogRow({ entry, confirming, deleting, error, onAsk, onKeep, onDelete }) {
  const own = entry.kind === "note" || entry.kind === "link";
  const href = safeHref(entry.url);
  const at = when(entry.at);
  const askRef = useRef(null);
  const keepRef = useRef(null);
  const wasConfirming = useRef(false);

  // Into the question when it opens, back to the delete button when kept.
  useEffect(() => {
    if (confirming) keepRef.current?.focus({ preventScroll: true });
    else if (wasConfirming.current) askRef.current?.focus({ preventScroll: true });
    wasConfirming.current = confirming;
  }, [confirming]);

  const agentName = entry.kind === "agent" ? crewName(entry.agent) : null;
  const kindLabel = agentName ? `With ${agentName}` : KIND_LABEL[entry.kind] || "";
  const title = entry.title || (entry.kind === "link" && href ? hostOf(href) : "");
  const linkText = entry.text || hostOf(href || "") || "Link";

  return (
    <li style={{ background: WHITE, border: `1px solid ${LINE}`, borderRadius: RADIUS.control, padding: "10px 10px 10px 12px",
      minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10, minWidth: 0 }}>
        <EntryIcon entry={entry} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ margin: 0, fontSize: "0.9rem", fontWeight: 700, color: MUTED, lineHeight: 1.4 }}>
            {kindLabel}
            {at.short && <>{kindLabel ? ", " : ""}<time dateTime={entry.at} title={at.full}>{at.short}</time></>}
          </p>
          {title && entry.kind !== "link" && (
            <p style={{ margin: "2px 0 0", fontSize: "0.95rem", fontWeight: 800, color: INK, lineHeight: 1.4, overflowWrap: "anywhere" }}>
              {title}
            </p>
          )}
          {entry.kind === "link" && href ? (
            <p style={{ margin: "2px 0 0", fontSize: "0.95rem", lineHeight: 1.45, overflowWrap: "anywhere" }}>
              <a href={href} target="_blank" rel="noopener noreferrer" className={`${FOCUS_CLASS} ${LINK_CLASS}`}
                style={{ fontWeight: 800, color: INK }}>
                {linkText}
                <span style={SR_ONLY}> (opens in a new tab)</span>
              </a>
              <span style={{ display: "block", fontSize: "0.9rem", fontWeight: 600, color: MUTED }}>{hostOf(href)}</span>
            </p>
          ) : entry.text ? (
            <p style={{ margin: "2px 0 0", fontSize: "0.95rem", fontWeight: 500, color: MID, lineHeight: 1.5,
              whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              {entry.text}
            </p>
          ) : null}
        </div>
        {own && !confirming && (
          <button ref={askRef} type="button" onClick={onAsk}
            aria-label={`Delete this ${entry.kind === "link" ? "link" : "note"}`}
            className={`${FOCUS_CLASS} ${REMOVE_CLASS}`}
            style={{ flexShrink: 0, width: 44, height: 44, marginTop: -6, marginRight: -4, border: "none",
              borderRadius: RADIUS.control, cursor: "pointer", display: "grid", placeItems: "center" }}>
            <Glyph kind="trash" size={18} />
          </button>
        )}
      </div>
      {own && confirming && (
        <div role="group" aria-label={`Delete this ${entry.kind === "link" ? "link" : "note"}?`}
          style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${LINE}` }}>
          <p style={{ margin: "0 0 8px", fontSize: "0.95rem", fontWeight: 700, color: INK }}>
            Delete this {entry.kind === "link" ? "link" : "note"}? It can't be brought back.
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button kind="danger" busy={deleting} onClick={onDelete}>Delete</Button>
            <Button ref={keepRef} kind="secondary" onClick={onKeep} disabled={deleting}>Keep it</Button>
          </div>
          {error && (
            <p role="alert" style={{ margin: "8px 0 0", fontSize: "0.95rem", fontWeight: 700, color: DANGER, lineHeight: 1.45 }}>{error}</p>
          )}
        </div>
      )}
    </li>
  );
}
