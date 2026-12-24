import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { AMBER_TEXT, BORDER, DANGER, FOCUS_CLASS, RADIUS, SANS, TEXT, TEXT_MID, TEXT_MUTED, useAgentInk } from "../../agentUi.js";
import { Glyph } from "../../Icons.jsx";
import Spinner from "../../../common/Spinner.jsx";
import { Button, Counter, FieldLabel, INPUT_CLASS, LINK_CLASS, LinkButton, Notice, SourceLink, inputStyle, textOnPage } from "../flowUi.jsx";
import ClaimEditor, { findClaimRanges } from "../ClaimEditor.jsx";
import { copyText, emailAsText, sendProblems } from "../mailTools.js";
import { wordCount } from "../options.js";
import { agentErrorMessage, needsSignIn } from "../../../../lib/agentsApi.js";
import { REPLY_LIMITS, taskDue, taskWhat } from "../../../../lib/outreach.js";
import AttachChoice from "./AttachChoice.jsx";
import ReplySendSheet from "./ReplySendSheet.jsx";
import { attachMismatch, dropTaskDraft, fileSize, keepTaskDraft, mailtoWithCc, readTaskDraft } from "./replyRules.js";

// One thing the student owes someone who wrote back: its draft (edited in
// place, saved to the task as they type and kept in this browser until the
// save lands), what to attach when they asked for a CV, and Send, which goes
// through the confirm that names To, CC and the attachment. A message that
// goes in the first email's thread keeps that email's subject. Beaker's draft
// is only a start: the student can change any of it, or skip the task.

const SAVE_AFTER_MS = 900;
// Refusals where the email may have gone out anyway: read the task again.
const UNSURE = new Set(["network", "send_unconfirmed", "server_error", "error", "busy"]);
const small = { margin: 0, fontFamily: SANS, fontSize: "0.93rem", color: TEXT_MUTED, lineHeight: 1.5 };

/**
 * task: the open task. card: the card whose thread it answers. toCard: who
 * it goes to (the same card, or a referral's new card). referrer: for a
 * referral, the card that suggested this person. claims: the facts Beaker
 * found about the recipient, highlighted where the draft uses them. ring:
 * it's the one task open on the reply screen, so it wears the accent ring.
 * shown: false while it is folded and kept hidden; the editor is measured
 * again when it shows (a redraft can land while it is hidden).
 */
export default function TaskCard({
  task, card, toCard, referrer, claims = [], sources = [], gmail, api, userId, focus = false, shown = true, isMobile, ring = false,
  onTask, onContact, onNeedGmail, onConnectGmail, announce, today = new Date(),
}) {
  const ink = useAgentInk();
  const kept = useMemo(() => readTaskDraft(task), [task.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const thread = task.kind !== "referral";
  const firstSubject = String(card?.subject || "").trim();
  const threadSubject = firstSubject ? (/^re:/i.test(firstSubject) ? firstSubject : `Re: ${firstSubject}`) : task.subject;
  const [subject, setSubject] = useState(() => (thread ? threadSubject : (kept?.subject ?? task.subject)) || "");
  const [body, setBody] = useState(() => kept?.body ?? task.body);
  // As saved: Beaker starts a CV task on the Portfolio résumé, so "none" here is the student's own choice.
  const [attach, setAttach] = useState(task.attach);
  const [file, setFile] = useState(null);
  const [save, setSave] = useState(kept ? "pending" : "idle");   // idle | pending | saving | saved | error
  const [busy, setBusy] = useState("");                           // "" | "redraft" | "done" | "dismissed"
  const [error, setError] = useState("");
  const [undo, setUndo] = useState(null);                         // { subject, body } before a new draft
  const [sheet, setSheet] = useState(false);
  const [preview, setPreview] = useState({ busy: false, url: "", error: "" });
  const [copied, setCopied] = useState(false);
  const [active, setActive] = useState(null);
  const [times, setTimes] = useState("");                         // a new offer of times needs the student's windows again
  const heading = useRef(null);
  const timer = useRef(null);
  const closedTask = useRef(null);                                // closed by the backend on an unconfirmed send
  const base = useRef({ subject: task.subject, body: task.body });
  const latest = useRef({ subject, body });
  latest.current = { subject, body };

  const to = String(toCard?.email || "").trim();
  const name = toCard?.name || card?.name || "";
  const due = taskDue(task, today);
  const words = wordCount(body);
  const maxWords = REPLY_LIMITS.replyWords;
  const hasDraft = task.is_email !== false && (!!String(body || "").trim() || !!String(task.body || "").trim());
  const reminderOnly = task.kind === "apply" || task.is_email === false;
  const viaGmail = thread ? card?.sent_via === "gmail" && !!card?.gmail_thread_id : true;
  const asked = task.kind === "send_cv";
  const showAttach = asked || task.attach !== "none";
  // Beaker never invents times: a new draft of an offer to talk needs them typed again.
  const needsTimes = task.kind === "schedule";
  const timesMissing = needsTimes && !times.trim();

  // Opened from the To do zone (?task=): this one comes into view, its name focused.
  useEffect(() => {
    if (!focus) return;
    requestAnimationFrame(() => {
      heading.current?.scrollIntoView?.({ block: "start" });
      heading.current?.focus?.({ preventScroll: true });
    });
  }, [focus]);

  // The preview's object URL goes when the card does.
  useEffect(() => () => { if (preview.url) URL.revokeObjectURL(preview.url); }, [preview.url]);

  // ── Autosave: kept here at once, saved to the task a moment later ─────────
  const flush = async () => {
    clearTimeout(timer.current);
    timer.current = null;
    const cur = latest.current;
    const patch = {};
    if (!thread && cur.subject !== base.current.subject) patch.subject = cur.subject;
    if (cur.body !== base.current.body) patch.body = cur.body;
    if (!Object.keys(patch).length) { setSave((s) => (s === "pending" ? "idle" : s)); return; }
    setSave("saving");
    try {
      const saved = await api.saveTask(task.id, patch, { userId });
      base.current = { subject: patch.subject ?? base.current.subject, body: patch.body ?? base.current.body };
      if (saved) onTask?.(saved);
      setSave("saved");
      if (latest.current.body === base.current.body && (thread || latest.current.subject === base.current.subject)) dropTaskDraft(task.id);
    } catch (e) {
      console.warn("[outreach] task save failed:", e?.code || "error");
      setSave("error");
    }
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => { if (timer.current) flushRef.current(); }, []);

  const edit = (patch) => {
    const next = { subject, body, ...patch };
    if (patch.subject !== undefined) setSubject(patch.subject);
    if (patch.body !== undefined) setBody(patch.body);
    setUndo(null);
    keepTaskDraft(task, next);
    setSave("pending");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flushRef.current(), SAVE_AFTER_MS);
  };

  const pickAttach = async (kind) => {
    setAttach(kind);
    if (kind !== "own") setFile(null);
    try {
      const saved = await api.saveTask(task.id, { attach: kind }, { userId });
      if (saved) {
        // The save moved the task's updated_at: what is kept in this browser
        // follows it, or a reload would take the kept words for stale.
        onTask?.(saved);
        const cur = latest.current;
        if (cur.body !== base.current.body || (!thread && cur.subject !== base.current.subject)) keepTaskDraft(saved, cur);
      }
    } catch { /* the send carries the choice anyway */ }
  };

  // ── Beaker's actions ───────────────────────────────────────────────────────
  const redraft = async () => {
    if (busy) return;
    setBusy("redraft"); setError("");
    const before = { subject, body };
    try {
      if (timer.current) await flushRef.current();
      const res = await api.redraftTask(task.id, needsTimes ? { times } : {});
      const next = res?.task;
      if (!next) throw new Error("no task");
      base.current = { subject: next.subject, body: next.body };
      if (!thread) setSubject(next.subject || "");
      setBody(next.body || "");
      dropTaskDraft(task.id);
      setSave("idle");
      if (before.body.trim()) setUndo(before);
      onTask?.(next);
      announce?.(`Beaker drafted it again for ${name || "them"}.`);
    } catch (e) {
      setError(needsSignIn(e) ? agentErrorMessage({ code: "auth" }) : agentErrorMessage(e));
    } finally {
      setBusy("");
    }
  };

  const undoRedraft = () => {
    if (!undo) return;
    edit({ subject: thread ? subject : undo.subject, body: undo.body });
    setUndo(null);
    announce?.("The new draft is undone.");
  };

  const close = async (status) => {
    if (busy) return;
    setBusy(status); setError("");
    try {
      if (timer.current) await flushRef.current();
      const res = await api.updateTask(task.id, { status });
      dropTaskDraft(task.id);
      onTask?.(res?.task || { ...task, status });
      announce?.(status === "done" ? "Marked as done." : "Skipped. It's off your To do list.");
    } catch (e) {
      setError(agentErrorMessage(e));
      setBusy("");
    }
  };

  // ── Preview the résumé Beaker would attach ─────────────────────────────────
  const openPreview = async () => {
    if (preview.busy) return;
    // Opened now, while the press still counts as the student's, and pointed
    // at the PDF once it's built; a blocked window gets a link instead.
    let win = null;
    try { win = window.open("", "_blank"); } catch { win = null; }
    setPreview((p) => ({ ...p, busy: true, error: "" }));
    try {
      const url = await api.resumeUrl();
      if (preview.url) URL.revokeObjectURL(preview.url);
      if (win && !win.closed) win.location.href = url;
      setPreview({ busy: false, url, error: "" });
    } catch (e) {
      try { win?.close(); } catch { /* already gone */ }
      setPreview({ busy: false, url: "", error: agentErrorMessage(e) });
    }
  };

  // ── Sending ────────────────────────────────────────────────────────────────
  const problems = [
    ...sendProblems({ to, subject, body, maxWords }),
    ...(viaGmail && attach === "own" && !file ? ["Pick the PDF to attach, or choose another option."] : []),
  ];
  // Only a send from here carries a file: from their own mail app, they attach it there.
  const heads = viaGmail ? attachMismatch(body, attach) : "";
  const attachWords = attach === "portfolio" ? "Your Portfolio résumé (PDF)" : attach === "own" && file ? `${file.name || "Your PDF"}, ${fileSize(file.size)}` : "";

  const pressSend = () => {
    if (gmail?.connected === false) { onConnectGmail?.(); return; }
    setSheet(true);
  };

  const confirmSend = async () => {
    if (timer.current) await flushRef.current();
    const payload = { subject: subject.trim(), body, attach, file: attach === "own" ? file : undefined };
    let res;
    try {
      res = await api.sendTask(task.id, payload);
    } catch (e) {
      if (!UNSURE.has(e?.code)) throw e;
      // The answer was lost or unclear: believe the task, not the error.
      let fresh = null;
      try {
        const rows = await api.loadTasks({ contactId: task.contact_id, userId });
        fresh = rows.find((t) => t.id === task.id) || null;
      } catch { fresh = null; }
      if (fresh && fresh.status !== "open" && !fresh.sent_at) {
        // The backend closed it so a second tap can't send it twice. It moves
        // to Done (with Bring it back) once the sheet closes.
        closedTask.current = fresh;
        const server = e?.code === "send_unconfirmed" && typeof e.message === "string" ? e.message.trim() : "";
        const err = new Error(`${server || "Gmail didn't confirm it, so it may have gone out. Beaker marked this one done so it isn't sent twice."} Check your Gmail Sent folder first. To open it again, press Bring it back next to it on this card.`);
        err.code = "send_closed";
        throw err;
      }
      if (!fresh?.sent_at) throw e;
      res = { task: fresh };
    }
    setSheet(false);
    dropTaskDraft(task.id);
    setFile(null);
    if (res?.contact) onContact?.(res.contact);
    onTask?.(res?.task || { ...task, status: "done", sent_at: new Date().toISOString() });
    announce?.(`Sent to ${to} with Gmail${attachWords ? ", with the attachment" : ""}.`);
  };

  const closeSheet = () => {
    setSheet(false);
    const closed = closedTask.current;
    if (!closed) return;
    closedTask.current = null;
    dropTaskDraft(task.id);
    onTask?.(closed);
    announce?.("It's marked done on this card. Bring it back opens it again.");
  };

  const copy = async () => {
    const ok = await copyText(emailAsText({ subject, body }));
    if (!ok) { setError("Your browser blocked copying. Select the text and copy it yourself."); return; }
    setCopied(true);
    announce?.("Copied, with its subject line.");
    setTimeout(() => setCopied(false), 2500);
  };

  // The facts this draft states about them (the draft's own, when Beaker just
  // wrote it), else the ones Beaker found for the first email.
  const facts = useMemo(() => {
    const own = Array.isArray(task.claims) ? task.claims.filter((x) => x && typeof x.text === "string" && x.text.trim()) : [];
    return own.length ? own : claims;
  }, [task.claims, claims]);
  const notes = Array.isArray(task.notes) ? task.notes.filter((x) => typeof x === "string" && x.trim()).slice(0, 5) : [];
  const { ranges, missing } = useMemo(() => findClaimRanges(body, facts), [body, facts]);
  const activeClaim = active !== null && !missing.includes(active) ? facts[active] : null;
  const fromReply = activeClaim?.source_url === "reply";
  const activeTitle = activeClaim && !fromReply ? sources.find((x) => x.url === activeClaim.source_url)?.title : "";
  const uid = `oa-task-${task.id}`;

  const timesBox = needsTimes ? (
    <div>
      <FieldLabel htmlFor={`${uid}-times`} hint="For a new draft only: two or three windows, in your time zone. Beaker offers them as a video call or a meeting at their office or lab.">
        When are you free?
      </FieldLabel>
      <textarea id={`${uid}-times`} className={INPUT_CLASS} rows={2} maxLength={REPLY_LIMITS.timesChars} value={times}
        onChange={(e) => setTimes(e.target.value)} placeholder="Tuesday or Thursday after 4 pm, or Saturday morning"
        aria-describedby={`${uid}-times-count`} style={{ ...inputStyle, resize: "vertical", minHeight: 70 }} />
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
        <Counter id={`${uid}-times-count`} n={times.length} max={REPLY_LIMITS.timesChars} />
      </div>
    </div>
  ) : null;

  const label = { margin: 0, fontFamily: SANS, fontSize: "0.9rem", fontWeight: 800, color: TEXT_MUTED };
  const fieldValue = { margin: "2px 0 0", fontFamily: SANS, fontSize: "1rem", fontWeight: 600, color: TEXT, overflowWrap: "anywhere" };

  return (
    <article aria-labelledby={`${uid}-title`} style={{ border: `1px solid ${ring ? ink.soft : BORDER}`, borderRadius: RADIUS.card,
      padding: isMobile ? "14px" : "16px 18px", display: "flex", flexDirection: "column", gap: 14, background: "#ffffff",
      boxShadow: ring ? `0 0 0 3px ${ink.softer}` : "none", minWidth: 0 }}>
      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: "4px 12px" }}>
        <h3 ref={heading} id={`${uid}-title`} tabIndex={-1} className={FOCUS_CLASS}
          style={{ margin: 0, fontFamily: SANS, fontSize: "1.1rem", fontWeight: 800, color: TEXT, borderRadius: 6, overflowWrap: "anywhere" }}>
          {taskWhat(task, name)}
        </h3>
        {due.label && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontFamily: SANS, fontSize: "0.93rem", fontWeight: 800,
            color: due.due ? AMBER_TEXT : TEXT_MUTED }}>
            {due.due && <span aria-hidden="true" style={{ display: "flex" }}><Glyph kind="clock" size={15} /></span>}
            {due.label}
          </span>
        )}
      </header>
      {task.kind === "referral" && referrer?.name && (
        <p style={{ ...small, marginTop: -8, color: TEXT_MID }}>
          {referrer.name} suggested them, so this first email copies {referrer.name} and says who sent you.
        </p>
      )}

      {!hasDraft ? (
        <>
          <p style={{ ...small, color: TEXT_MID }}>
            {task.kind === "apply"
              ? "Apply by this date. Beaker doesn't look the program up, so check the details and the deadline on its own page."
              : reminderOnly
                ? "A reminder for this date. There's nothing to send yet."
              : task.kind === "check_in"
                ? "A short, friendly check-in in the same thread, when the date comes. Nothing new to ask."
                : "Nothing drafted yet. Beaker can write it when you're ready."}
          </p>
          {!reminderOnly && timesBox}
          {error && <Notice tone="error">{error}</Notice>}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            {!reminderOnly && (
              <Button kind="primary" busy={busy === "redraft"} disabled={!!busy || task.redrafts_left <= 0 || timesMissing} onClick={redraft}>
                {busy === "redraft" ? "Drafting..." : "Draft it"}
              </Button>
            )}
            <Button kind="secondary" busy={busy === "done"} disabled={!!busy} onClick={() => close("done")}>Done</Button>
            <Button kind="quiet" busy={busy === "dismissed"} disabled={!!busy} onClick={() => close("dismissed")}>Skip this one</Button>
          </div>
        </>
      ) : (
        <>
          <dl style={{ margin: 0, display: "grid", gridTemplateColumns: isMobile ? "1fr" : "minmax(0, 1fr) minmax(0, 1fr)", gap: "8px 18px" }}>
            <div>
              <dt style={label}>To</dt>
              <dd style={{ ...fieldValue, marginLeft: 0 }}>
                {to || "No address yet"}
                {!thread && to && referrer?.name && (
                  <span style={{ display: "block", fontSize: "0.9rem", fontWeight: 600, color: TEXT_MUTED }}>From {referrer.name}'s reply</span>
                )}
              </dd>
            </div>
            <div><dt style={label}>CC</dt><dd style={{ ...fieldValue, marginLeft: 0 }}>{task.cc || "No one"}</dd></div>
            {thread && (
              <div style={{ gridColumn: "1 / -1" }}>
                <dt style={label}>Subject</dt>
                <dd style={{ ...fieldValue, marginLeft: 0 }}>{subject || "(the first email's subject)"}</dd>
              </div>
            )}
          </dl>
          {!thread && (
            <div>
              <FieldLabel htmlFor={`${uid}-subject`}>Subject</FieldLabel>
              <input id={`${uid}-subject`} className={INPUT_CLASS} value={subject} maxLength={200} readOnly={busy === "redraft"}
                onChange={(e) => edit({ subject: e.target.value })} style={inputStyle} />
            </div>
          )}
          <div>
            <FieldLabel htmlFor={`${uid}-body`}>Your email</FieldLabel>
            {ranges.length > 0 && (
              <p id={`${uid}-hint`} style={{ ...small, margin: "-2px 0 8px" }}>
                Highlighted words are facts Beaker found about {name}. Click one to see its source.
              </p>
            )}
            <ClaimEditor key={shown ? "shown" : "hidden"} id={`${uid}-body`} value={body} onChange={(v) => edit({ body: v })} ranges={ranges} activeIndex={active}
              onActivate={(i) => setActive(i)} readOnly={busy === "redraft"} maxLength={4000}
              describedBy={ranges.length > 0 ? `${uid}-hint ${uid}-count` : `${uid}-count`} />
            {activeClaim && (
              <p style={{ margin: "8px 0 0", fontFamily: SANS, fontSize: "0.95rem", color: TEXT_MID, lineHeight: 1.5, overflowWrap: "anywhere" }}>
                <span style={{ fontWeight: 800, color: TEXT }}>Source for this fact: </span>
                {fromReply ? "their reply, in their own words" : <SourceLink url={activeClaim.source_url} inline>{activeTitle || undefined}</SourceLink>}
              </p>
            )}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 6 }}>
              <span role="status" style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 24, fontFamily: SANS,
                fontSize: "0.93rem", fontWeight: 700, color: save === "error" ? DANGER : TEXT_MUTED }}>
                {save === "saving" && <><Spinner size={13} color={ink.text} /> Saving...</>}
                {save === "saved" && <><span style={{ display: "flex", color: ink.text }}><Glyph kind="check" size={16} /></span> Saved</>}
                {save === "pending" && kept && "Your last edits are back."}
                {save === "error" && (
                  <>
                    Couldn't save. It's kept in this browser.
                    <button type="button" className={FOCUS_CLASS} onClick={() => flushRef.current()}
                      style={{ border: "none", background: "none", padding: "10px 4px", margin: "-10px 0", cursor: "pointer",
                        fontFamily: SANS, fontSize: "0.93rem", fontWeight: 800, color: ink.text, textDecoration: "underline" }}>
                      Try again
                    </button>
                  </>
                )}
              </span>
              <span id={`${uid}-count`} style={{ fontFamily: SANS, fontSize: "0.93rem", fontWeight: 700, fontVariantNumeric: "tabular-nums",
                color: words > maxWords ? AMBER_TEXT : TEXT_MUTED }}>
                {words} / {maxWords} words
              </span>
            </div>
          </div>

          {notes.length > 0 && (
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 4 }}>
              {notes.map((n) => (
                <li key={n} style={{ display: "flex", gap: 7, fontFamily: SANS, fontSize: "0.93rem", fontWeight: 600, color: AMBER_TEXT, lineHeight: 1.45 }}>
                  <span aria-hidden="true" style={{ display: "flex", flexShrink: 0, marginTop: 2 }}><Glyph kind="info" size={16} /></span>
                  <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{n}</span>
                </li>
              ))}
            </ul>
          )}
          {undo && (
            <Notice tone="success" action={<Button kind="secondary" onClick={undoRedraft}>Undo the new draft</Button>}>
              Beaker wrote it again. Read it through; it's still yours to change.
            </Notice>
          )}

          {showAttach && viaGmail && (
            <AttachChoice name={uid} attach={attach} onAttach={pickAttach} file={file} onFile={setFile} asked={asked}
              disabled={busy === "redraft"} preview={preview} onPreview={openPreview} />
          )}
          {showAttach && !viaGmail && (
            <div>
              <p style={{ ...small, color: TEXT_MID }}>
                <strong style={{ fontWeight: 800, color: TEXT }}>Attach your résumé in your mail app. </strong>
                Opening it from here can't carry a file. You can save your Portfolio résumé from the preview, or use your own.
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 4 }}>
                <Button kind="quiet" busy={preview.busy} onClick={openPreview} style={{ padding: "8px 8px", marginLeft: -8 }}>
                  {preview.busy ? "Building..." : "Preview your Portfolio résumé"}
                </Button>
                {preview.url && (
                  <a href={preview.url} download="resume.pdf" className={`${FOCUS_CLASS} ${LINK_CLASS}`}
                    style={{ display: "inline-flex", alignItems: "center", minHeight: 44, fontFamily: SANS, fontSize: "0.96rem", fontWeight: 700,
                      color: textOnPage(ink), borderRadius: 4 }}>
                    Download it
                  </a>
                )}
              </div>
              {preview.error && <Notice tone="warn" style={{ marginTop: 8 }}>{preview.error}</Notice>}
            </div>
          )}

          {problems.length > 0 && (
            <div role="status" style={{ fontFamily: SANS, fontSize: "0.96rem", color: AMBER_TEXT, fontWeight: 600, lineHeight: 1.55 }}>
              <p style={{ margin: 0, fontWeight: 800 }}>Before it can go:</p>
              <ul style={{ listStyle: "disc", margin: "4px 0 0", paddingLeft: "1.25rem" }}>
                {problems.map((p) => <li key={p}>{p}</li>)}
              </ul>
            </div>
          )}
          {heads && <Notice tone="warn">{heads}</Notice>}
          {timesBox}
          {error && <Notice tone="error" onDismiss={() => setError("")}>{error}</Notice>}

          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            {viaGmail && gmail?.connected !== false && (
              <Button kind="primary" disabled={problems.length > 0 || !!busy} onClick={pressSend}>
                {thread ? "Send in the same thread" : "Send with Gmail"}
              </Button>
            )}
            {viaGmail && gmail?.connected === false && gmail?.configured !== false && (
              <Button kind="primary" onClick={onConnectGmail}>Connect Gmail to send</Button>
            )}
            <Button kind="secondary" busy={busy === "redraft"} disabled={!!busy || task.redrafts_left <= 0 || timesMissing} onClick={redraft}>
              {busy === "redraft" ? "Drafting..." : "Draft it again"}
            </Button>
            <Button kind="secondary" disabled={!body.trim()} onClick={copy}>{copied ? "Copied" : "Copy"}</Button>
            {!viaGmail && (
              <LinkButton href={mailtoWithCc({ to, cc: task.cc || "", subject, body })} disabled={!body.trim()}>Open in my mail app</LinkButton>
            )}
          </div>
          <p style={small}>
            {task.redrafts_left > 0 ? `${task.redrafts_left} of ${REPLY_LIMITS.redraftsPerTask} new drafts left.` : "No new drafts left. You can still edit it."}
            {!viaGmail && " Your first email didn't go through Gmail here, so send this one from your own mail, then press I sent it."}
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0 6px", margin: "-10px 0 -6px -8px" }}>
            <Button kind="quiet" busy={busy === "done"} disabled={!!busy} onClick={() => close("done")} style={{ padding: "10px 8px" }}>
              I sent it myself
            </Button>
            <Button kind="quiet" tone="muted" busy={busy === "dismissed"} disabled={!!busy} onClick={() => close("dismissed")}
              style={{ padding: "10px 8px" }}>
              Skip this one
            </Button>
          </div>
        </>
      )}

      <AnimatePresence>
        {sheet && (
          <ReplySendSheet key="send" from={gmail?.email} to={to} cc={task.cc} subject={subject.trim()} attachment={attachWords}
            thread={thread} onConfirm={confirmSend} onClose={closeSheet}
            onNeedGmail={(e) => { setSheet(false); onNeedGmail?.(e); }} />
        )}
      </AnimatePresence>
    </article>
  );
}
