import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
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
// A compact table, newest first, with filter chips by kind. In the panel's
// 380px it is two columns (the date, then the kind and what happened); with
// room it gains the kind and the milestone as columns of their own. Long words
// are cut to two lines, with a "Show more" on each row that needs one. A note
// or link can be deleted, after a second tap inside its own row.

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

/** Each entry's milestone position, in the same order. Only check-ins, agent
 *  work and finished milestones belong to one; a note or link is left blank
 *  rather than placed by when it was written. */
const OWN_MILESTONE = new Set(["checkin", "agent", "milestone"]);
function milestonesOf(entries) {
  return entries.map((e) => (OWN_MILESTONE.has(e.kind) && Number.isInteger(e.milestone) ? e.milestone : null));
}

const KIND_LABEL = { checkin: "Check-in", agent: "Agent", milestone: "Milestone", note: "Note", link: "Link" };
const KIND_GLYPH = { checkin: "check", milestone: "flag", note: "pencil", link: "out" };

// The filter chips, single choice. What each one keeps, and what an empty
// result says.
const FILTERS = [
  { key: "all", label: "All", kinds: null, none: "Nothing here yet." },
  { key: "checkin", label: "Check-ins", kinds: ["checkin"], none: "No check-ins yet." },
  { key: "agent", label: "Agents", kinds: ["agent"], none: "No agent work yet." },
  { key: "milestone", label: "Milestones", kinds: ["milestone"], none: "No finished milestones yet." },
  { key: "notes", label: "Notes and links", kinds: ["note", "link"], none: "No notes or links yet." },
];

// The chosen filter, per quest, kept while the app is open (like `typed`).
const chosen = new Map();

// From this width the table shows the kind and the milestone as columns.
const WIDE_AT = 560;

/** The kind of an entry, as an icon and a word: an agent by its mascot and
 *  name, a milestone with its flag (so it reads without the row's tint). */
function KindTag({ entry, agentName }) {
  const c = useQuestColors();
  if (entry.kind === "agent" && entry.agent) {
    return (
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
        <span aria-hidden="true" style={{ flexShrink: 0, width: 22, height: 22, borderRadius: 6, overflow: "hidden",
          display: "grid", placeItems: "center" }}>
          <Mascot agent={entry.agent} size={22} animate={false} title="" />
        </span>
        <span style={{ overflowWrap: "anywhere" }}>{agentName || KIND_LABEL.agent}</span>
      </span>
    );
  }
  const milestone = entry.kind === "milestone";
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: milestone ? c.onSoft : MID }}>
      <span aria-hidden="true" style={{ display: "flex", flexShrink: 0 }}>
        <Glyph kind={KIND_GLYPH[entry.kind] || "sparkle"} size={16} />
      </span>
      {KIND_LABEL[entry.kind] || ""}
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
  const [filter, setFilter] = useState(() => chosen.get(questId) || "all");
  const [width, setWidth] = useState(0);              // the log's own width, for the two layouts
  const listHeadRef = useRef(null);
  const textRef = useRef(null);
  const wrapRef = useRef(null);
  const loadSeq = useRef(0);

  // Measured, not a media query: the log lives in a 380px column on a wide
  // screen and in a sheet up to 640px on a narrower one. Hidden (another tab
  // on show) it measures 0, and is measured again when shown.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    // The first observation arrives as soon as it is observed.
    if (typeof ResizeObserver === "undefined") { setWidth(el.clientWidth - 28); return undefined; }
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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
  useEffect(() => { chosen.set(questId, filter); }, [questId, filter]);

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
      // A filter that would hide it goes back to All, so the new row is seen.
      if (filter !== "all" && filter !== "notes") setFilter("all");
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
  const wide = width >= WIDE_AT;
  const positions = milestonesOf(entries);
  const pick = FILTERS.find((f) => f.key === filter) || FILTERS[0];
  const rows = entries.map((entry, i) => ({ entry, milestone: positions[i] }))
    .filter(({ entry }) => !pick.kinds || pick.kinds.includes(entry.kind));

  const choose = (key) => {
    if (key === filter) return;
    setFilter(key);
    setConfirming(null);
    setRowError(null);
    const f = FILTERS.find((x) => x.key === key) || FILTERS[0];
    const n = entries.filter((e) => !f.kinds || f.kinds.includes(e.kind)).length;
    setSaid(n === 0 ? f.none : `Showing ${n} ${n === 1 ? "entry" : "entries"}.`);
  };

  return (
    <div ref={wrapRef} style={{ fontFamily: SANS, padding: "14px 14px 20px", boxSizing: "border-box", minWidth: 0 }}>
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

      <h3 id={`${ids}-log`} ref={listHeadRef} tabIndex={-1} className={FOCUS_CLASS}
        style={{ margin: "18px 0 8px", fontSize: "1rem", fontWeight: 800, color: INK }}>
        Your log
      </h3>

      {entries.length > 0 && phase !== "error" && (
        <div role="group" aria-label="Show in the log" style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
          {FILTERS.map((f) => {
            const on = f.key === pick.key;
            return (
              <button key={f.key} type="button" aria-pressed={on} onClick={() => choose(f.key)}
                className={FOCUS_CLASS}
                style={{ minHeight: 44, padding: "6px 14px", borderRadius: RADIUS.pill, boxSizing: "border-box",
                  display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", fontFamily: SANS,
                  fontSize: "0.95rem", fontWeight: on ? 800 : 700, lineHeight: 1.25,
                  background: on ? c.softer : WHITE, color: on ? c.onSoft : MID,
                  border: `1.5px solid ${on ? c.text : LINE}` }}>
                {on && <span aria-hidden="true" style={{ display: "flex" }}><Glyph kind="check" size={16} /></span>}
                {f.label}
              </button>
            );
          })}
        </div>
      )}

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

      {entries.length > 0 && phase !== "error" && rows.length === 0 && (
        <p style={{ margin: 0, fontSize: "0.95rem", fontWeight: 500, color: MID, lineHeight: 1.55 }}>{pick.none}</p>
      )}

      {phase !== "error" && rows.length > 0 && (
        <table aria-labelledby={`${ids}-log`}
          style={{ width: "100%", tableLayout: "fixed", borderCollapse: "separate", borderSpacing: 0, fontSize: "0.95rem",
            background: WHITE, border: `1px solid ${LINE}`, borderRadius: RADIUS.control, overflow: "hidden" }}>
          <colgroup>
            <col style={{ width: wide ? 84 : 74 }} />
            {wide && <col style={{ width: 132 }} />}
            <col />
            {wide && <col style={{ width: 92 }} />}
          </colgroup>
          <thead>
            <tr>
              <th scope="col" style={TH}>Date</th>
              {wide && <th scope="col" style={TH}>Kind</th>}
              <th scope="col" style={TH}>What happened</th>
              {wide && <th scope="col" style={TH}>Milestone</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ entry, milestone }, i) => (
              <LogRow key={`${entry.kind}:${entry.id}`} entry={entry} milestone={milestone} wide={wide} width={width}
                striped={i % 2 === 1}
                confirming={confirming === entry.id} deleting={deleting === entry.id}
                error={rowError?.id === entry.id ? rowError.text : null}
                onAsk={() => { setRowError(null); setConfirming(entry.id); }}
                onKeep={() => { setRowError(null); setConfirming(null); }}
                onDelete={() => remove(entry)} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

const TH = { padding: "8px 10px", textAlign: "left", fontSize: "0.9rem", fontWeight: 800, color: MUTED,
  borderBottom: `1px solid ${LINE}`, background: SURFACE };
const TD = { padding: "9px 10px", verticalAlign: "top", borderTop: `1px solid ${LINE}`, minWidth: 0 };

/** Cut to two lines until "Show more"; the button shows only when the words
 *  do not fit, measured at the width they are drawn at. */
function Clamped({ id, text, label, width, confirming }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    setCut(el.scrollHeight > el.clientHeight + 1);
  }, [text, width, open, confirming]);   // the delete question changes the room the text has

  return (
    <>
      <span id={id} ref={ref}
        style={{ display: open ? "block" : "-webkit-box", WebkitLineClamp: open ? "none" : 2, WebkitBoxOrient: "vertical",
          overflow: open ? "visible" : "hidden", marginTop: 2, color: MID, fontWeight: 500, lineHeight: 1.5,
          whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
        {text}
      </span>
      {(cut || open) && (
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}
          className={`${FOCUS_CLASS} ${LINK_CLASS}`}
          style={{ display: "inline-flex", alignItems: "center", minHeight: 44, padding: "0 2px", margin: "0 0 -8px",
            border: "none", background: "none", cursor: "pointer", fontFamily: SANS, fontSize: "0.9rem", fontWeight: 800,
            color: INK }}>
          {open ? "Show less" : "Show more"}
          <span style={SR_ONLY}>{label ? `, ${label}` : ""}</span>
        </button>
      )}
    </>
  );
}

function LogRow({ entry, milestone, wide, width, striped, confirming, deleting, error, onAsk, onKeep, onDelete }) {
  const c = useQuestColors();
  const textId = useId();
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
  const isMilestone = entry.kind === "milestone";
  const title = entry.title || (entry.kind === "link" && href ? hostOf(href) : "");
  const linkText = entry.text || hostOf(href || "") || "Link";
  const noun = entry.kind === "link" ? "link" : "note";
  const td = { ...TD, background: isMilestone ? c.softer : striped ? SURFACE : WHITE };

  return (
    <tr>
      <td style={{ ...td, paddingRight: 6, fontWeight: 700, color: MUTED, whiteSpace: "nowrap" }}>
        {at.short && <time dateTime={entry.at} title={at.full}>{at.short}</time>}
      </td>
      {wide && (
        <td style={{ ...td, fontWeight: 700, color: INK }}>
          <KindTag entry={entry} agentName={agentName} />
        </td>
      )}
      <td style={{ ...td, lineHeight: 1.45 }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 6, minWidth: 0 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {!wide && (
              <span style={{ display: "flex", marginBottom: 2, fontWeight: 700, color: INK }}>
                <KindTag entry={entry} agentName={agentName} />
              </span>
            )}
            {title && entry.kind !== "link" && (
              <span style={{ display: "block", fontWeight: 800, color: INK, overflowWrap: "anywhere" }}>{title}</span>
            )}
            {entry.kind === "link" && href ? (
              <span style={{ display: "block", overflowWrap: "anywhere" }}>
                <a href={href} target="_blank" rel="noopener noreferrer" className={`${FOCUS_CLASS} ${LINK_CLASS}`}
                  style={{ fontWeight: 800, color: INK }}>
                  {linkText}
                  <span style={SR_ONLY}> (opens in a new tab)</span>
                </a>
                <span style={{ display: "block", fontSize: "0.9rem", fontWeight: 600, color: MUTED }}>{hostOf(href)}</span>
              </span>
            ) : entry.text ? (
              <Clamped id={textId} text={entry.text} width={width} confirming={confirming}
                label={title || `${agentName || KIND_LABEL[entry.kind] || ""}${at.short ? ` from ${at.short}` : ""}`} />
            ) : null}
          </div>
          {own && !confirming && (
            <button ref={askRef} type="button" onClick={onAsk}
              aria-label={`Delete this ${noun}`}
              className={`${FOCUS_CLASS} ${REMOVE_CLASS}`}
              style={{ flexShrink: 0, width: 44, height: 44, margin: "-9px -8px -9px 0", border: "none",
                borderRadius: RADIUS.control, cursor: "pointer", display: "grid", placeItems: "center" }}>
              <Glyph kind="trash" size={18} />
            </button>
          )}
        </div>
        {own && confirming && (
          <div role="group" aria-label={`Delete this ${noun}?`}
            style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${LINE}` }}>
            <p style={{ margin: "0 0 8px", fontSize: "0.95rem", fontWeight: 700, color: INK }}>
              Delete this {noun}? It can't be brought back.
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
      </td>
      {wide && (
        <td style={{ ...td, color: MUTED, fontWeight: 700, textAlign: "center" }}>
          {milestone ? <><span aria-hidden="true">M{milestone}</span><span style={SR_ONLY}>Milestone {milestone}</span></> : null}
        </td>
      )}
    </tr>
  );
}
