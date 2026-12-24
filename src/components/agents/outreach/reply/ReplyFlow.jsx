import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { FOCUS_CLASS, RADIUS, SANS, TEXT, TEXT_MID, TEXT_MUTED } from "../../agentUi.js";
import { Button, Card, Notice } from "../flowUi.jsx";
import Spinner from "../../../common/Spinner.jsx";
import { agentErrorMessage, needsSignIn } from "../../../../lib/agentsApi.js";
import { REPLY_LIMITS, leftOf, replyFlagged, toReply, toTask } from "../../../../lib/outreach.js";
import PasteBox from "./PasteBox.jsx";
import { DraftPanel } from "./ReadCard.jsx";
import TaskCard from "./TaskCard.jsx";
import FlagPanel from "./FlagPanel.jsx";
import ThreadView from "./ThreadView.jsx";
import OweList from "./OweList.jsx";
import { DeleteReply } from "./ReplyHistory.jsx";
import { NEEDS_TIMES, dropPaste, keepPaste, readPaste } from "./replyRules.js";

// "They replied", on the review page: paste their reply, Beaker screens and
// reads it, the student picks its kind, and Beaker drafts what they owe (a
// thank-you, the CV, times to talk, a first email to the person they were
// pointed to). Each thing owed is a task with its own editor and Send.
//
// Once the card has a reply or a task, this is two sides: "The conversation"
// (ThreadView: the first email, every reply with Beaker's read of the latest,
// what was sent back, and the way to paste another) beside "What you owe"
// (one task open at a time, the rest folded to a row). While a reply with
// something unusual in it waits for the student's choice, Beaker's note
// (FlagPanel) heads that side and only drafting waits; what is already owed
// stays under it. Under 1100px the two stack, the
// conversation first. Before any reply (and on a card Beaker made for someone
// a reply pointed to) it is one card, as it always was.
//
// The reply's text never leaves this page except to the backend's paste call:
// nothing here logs it, puts it in a URL, or sends it to analytics.

const byDue = (a, b) => String(a.due_on || "").localeCompare(String(b.due_on || ""))
  || String(a.created_at || "").localeCompare(String(b.created_at || ""));

function mergeTasks(prev, next) {
  const map = new Map(prev.map((t) => [t.id, t]));
  for (const t of next) if (t?.id) map.set(t.id, { ...(map.get(t.id) || {}), ...t });
  return [...map.values()];
}

const isOpen = (t) => t.status === "open" && !t.sent_at;

/**
 * contact: the card on the page. startOpen: opened with ?reply (the paste
 * box is ready). focusTaskId: opened with ?task=<id> (that task opens and
 * comes into view). onTasks(tasks): every task on the card, after each
 * change, so the page knows when a referral's first email lives here.
 * narrow: the two sides stack. email ({ subject, body }), sourcesNode and
 * sourceCount: the first email and its sources, for the conversation.
 * followUp: the follow-up panel, when the page has one to show beside the
 * reply. onLayout({ wide, holding, owed }): which way the flow is drawn, so
 * the page can drop what moved in here and Beaker can point at the sides.
 * Ref: { openPaste() }.
 */
const ReplyFlow = forwardRef(function ReplyFlow({
  contact, userId, api, status, gmail, isMobile, narrow = false, canPaste = true, startOpen = false, focusTaskId = "", onContact,
  onStatus, onNeedGmail, onConnectGmail, announce, onTasks, onLayout, navigate, email, sourcesNode = null, sourceCount = 0, followUp = null,
}, ref) {
  const [phase, setPhase] = useState("loading");    // loading | ready | error
  const [replies, setReplies] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [people, setPeople] = useState({});
  const [referred, setReferred] = useState([]);      // cards Beaker made for people a reply here pointed to
  const [text, setText] = useState(() => readPaste(contact.id));
  const [restored, setRestored] = useState(() => !!readPaste(contact.id));
  const [pasteOpen, setPasteOpen] = useState(() => canPaste && (startOpen || !!readPaste(contact.id)));
  const [reading, setReading] = useState(false);
  const [pasteError, setPasteError] = useState(null);
  const [marking, setMarking] = useState(false);
  const [choices, setChoices] = useState({});         // reply id -> { kind, times, ahead, notNow }
  const [said, setSaid] = useState({});               // reply id -> the server's words for what was unusual
  const [drafting, setDrafting] = useState("");       // the reply id being drafted
  const [draftError, setDraftError] = useState("");
  const [focusTask, setFocusTask] = useState(focusTaskId);
  const [openTask, setOpenTask] = useState(focusTaskId);   // the one task shown in full
  const box = useRef(null);
  const focusNext = useRef(null);                     // a selector to focus after the next render
  const closing = useRef(false);                      // the open task just closed: focus moves on
  const openedIds = useRef(new Set());                // tasks opened on this page: kept mounted
  const today = useMemo(() => new Date(), []);

  useImperativeHandle(ref, () => ({
    openPaste: () => { setPasteOpen(true); requestAnimationFrame(() => box.current?.scrollIntoView?.({ block: "start" })); },
  }), []);

  useEffect(() => {
    const sel = focusNext.current;
    if (!sel) return;
    focusNext.current = null;
    requestAnimationFrame(() => document.querySelector(sel)?.focus?.());
  });

  const load = useCallback(async () => {
    setPhase("loading");
    try {
      const [r, t] = await Promise.all([
        api.loadReplies(contact.id, { userId }),
        api.loadTasks({ contactId: contact.id, userId }),
      ]);
      const ids = [...t.flatMap((x) => [x.contact_id, x.to_contact_id]), contact.referred_by].filter((id) => id && id !== contact.id);
      let p = {};
      try { p = ids.length ? await api.loadPeople(ids, { userId }) : {}; } catch { p = {}; }
      let named = [];
      try { named = api.loadReferred ? await api.loadReferred(contact.id, { userId }) : []; } catch { named = []; }
      setReplies(r);
      setTasks(t);
      setPeople(p);
      setReferred(Array.isArray(named) ? named : []);
      setPhase("ready");
    } catch (e) {
      console.warn("[outreach] could not load replies:", e?.code || "error");
      setPhase("error");
      onTasks?.([]);   // the page falls back to its own editor
    }
  }, [api, contact.id, contact.referred_by, userId, onTasks]);

  useEffect(() => { load(); }, [load]);
  // Only once read: the page shows the plain editor on a referral's card until it knows.
  useEffect(() => { if (phase === "ready") onTasks?.(tasks); }, [phase, tasks, onTasks]);

  const editText = (v) => {
    setText(v);
    setRestored(false);
    keepPaste(contact.id, v);   // kept at once: a reload or a refusal never loses it
  };

  // ── Reading ─────────────────────────────────────────────────────────────────
  const read = async () => {
    if (reading || !text.trim() || text.trim().length > REPLY_LIMITS.replyChars) return;   // the box asks them to trim it
    setReading(true); setPasteError(null);
    try {
      const res = await api.pasteReply(contact.id, text);
      const r = toReply(res?.reply);
      if (!r) throw new Error("no reply");
      // The backend has it now, read or not: nothing left to keep here.
      dropPaste(contact.id);
      setText(""); setRestored(false); setPasteOpen(false);
      setReplies((prev) => [r, ...prev.filter((x) => x.id !== r.id)]);
      if (res?.contact) onContact?.(res.contact);
      onStatus?.();
      const flagged = replyFlagged(r);
      announce?.(r.status === "failed"
        ? "Beaker couldn't read it, but it's saved on this card. Pick what kind of reply it is."
        : flagged ? "Beaker read their reply and noticed something unusual. Its note is beside the reply." : "Beaker read their reply.");
      // An unusual reply's note is what to read first; otherwise the read itself.
      focusNext.current = flagged ? "#oa-flag-wrap" : `#oa-read-section-${CSS.escape(r.id)}`;
    } catch (e) {
      if (needsSignIn(e)) setPasteError({ tone: "error", text: agentErrorMessage({ code: "auth" }) });
      else setPasteError({ tone: e?.code === "NO_READS" || e?.code === "budget_unavailable" ? "warn" : "error",
        text: `${agentErrorMessage(e)} Your paste is kept here.` });
      focusNext.current = "[data-oa-read]";
    } finally {
      setReading(false);
    }
  };

  const markReplied = async () => {
    if (marking) return;
    setMarking(true);
    try {
      const row = await api.updateContact(userId, contact.id, { stage: "heard_back" });
      onContact?.(row || { ...contact, stage: "heard_back" });
      setPasteOpen(false);
      announce?.("Marked as replied. It's in Heard back on your board.");
    } catch {
      setPasteError({ tone: "error", text: "Couldn't mark it as replied. Try again." });
    } finally {
      setMarking(false);
    }
  };

  // ── Drafting what is owed ───────────────────────────────────────────────────
  const setChoice = (id, patch) => setChoices((prev) => ({ ...prev, [id]: { ...(prev[id] || {}), ...patch } }));

  const draft = async (reply, over = {}) => {
    if (drafting) return;
    const c = { ...(choices[reply.id] || {}), ...over };
    const kind = c.kind || reply.kind || "other";
    const goAhead = c.ahead === true || reply.went_ahead;
    setDrafting(reply.id); setDraftError("");
    try {
      const res = await api.draftReply(reply.id, { goAhead, kind, times: NEEDS_TIMES.has(kind) ? c.times || "" : undefined });
      const made = (Array.isArray(res?.tasks) ? res.tasks : []).map(toTask).filter(Boolean);
      setTasks((prev) => mergeTasks(prev, made));
      for (const row of Array.isArray(res?.contacts) ? res.contacts : []) {
        if (!row?.id) continue;
        if (row.id === contact.id) onContact?.(row);
        else {
          setPeople((prev) => ({ ...prev, [row.id]: { ...(prev[row.id] || {}), ...row } }));
          if (row.referred_by === contact.id) {
            setReferred((prev) => [...prev.filter((x) => x.id !== row.id), { id: row.id, name: row.name, stage: row.stage }]);
          }
        }
      }
      setReplies((prev) => prev.map((x) => (x.id === reply.id ? { ...x, kind, status: "drafted", went_ahead: x.went_ahead || goAhead } : x)));
      onStatus?.();
      // Some drafts didn't land (their tasks are there to draft again): the server says which and what came back.
      if (res?.failed && typeof res.message === "string" && res.message.trim()) setDraftError(res.message.trim());
      const drafted = made.filter((t) => t.body).length;
      announce?.(drafted > 1 ? `Beaker drafted ${drafted} emails.` : drafted === 1 ? "Beaker drafted your reply." : "Added to your To do list.");
      const first = made.find((t) => t.contact_id === contact.id || t.to_contact_id === contact.id) || made[0];
      if (first) { setFocusTask(first.id); setOpenTask(first.id); }
    } catch (e) {
      if (e?.code === "needs_go_ahead") {
        const words = Array.isArray(e.detail?.flags_said) ? e.detail.flags_said.filter((x) => typeof x === "string") : [];
        setSaid((prev) => ({ ...prev, [reply.id]: words.length ? words : ["Something in this reply reads as unusual for a professional writing to a student."] }));
        setChoice(reply.id, { ahead: false, notNow: false });
        announce?.(reply.unread
          ? "Beaker couldn't check their reply. Read its note before you draft."
          : "Beaker noticed something unusual in their reply. Read its note before you draft.");
        focusNext.current = "#oa-flag-wrap";
      } else {
        setDraftError(needsSignIn(e) ? agentErrorMessage({ code: "auth" }) : agentErrorMessage(e));
      }
    } finally {
      setDrafting("");
    }
  };

  const goAhead = (reply) => {
    const c = choices[reply.id] || {};
    const kind = c.kind || reply.kind || "other";
    setChoice(reply.id, { ahead: true, notNow: false });
    // A call or a visit needs the student's times first; the rest draft now.
    if (NEEDS_TIMES.has(kind) && !String(c.times || "").trim()) focusNext.current = `#oa-times-${CSS.escape(reply.id)}`;
    else { focusNext.current = "#oa-owed-title"; draft(reply, { ahead: true }); }
  };

  // ── Tasks ───────────────────────────────────────────────────────────────────
  const onTask = useCallback((t) => {
    const next = toTask(t);
    if (!next) return;
    setTasks((prev) => {
      const was = prev.find((x) => x.id === next.id);
      if (was && isOpen(was) && !isOpen(next)) closing.current = true;
      return mergeTasks(prev, [next]);
    });
  }, []);

  const reopen = async (t) => {
    try {
      const res = await api.updateTask(t.id, { status: "open" });
      onTask(res?.task || { ...t, status: "open" });
      setOpenTask(t.id);
      focusNext.current = `#oa-task-${CSS.escape(t.id)}-title`;
      announce?.("It's back on your To do list.");
    } catch (e) {
      setDraftError(agentErrorMessage(e));
    }
  };

  const openOne = (id) => {
    setOpenTask(id);
    focusNext.current = `#oa-task-${CSS.escape(id)}-title`;
  };

  const removeReply = async (r) => {
    await api.deleteReply(r.id);
    setReplies((prev) => prev.filter((x) => x.id !== r.id));
    announce?.("That reply is deleted.");
    focusNext.current = "#oa-thread-title, #oa-reply-title";
  };

  const cardOf = (id) => (id === contact.id ? contact : people[id] || null);
  const whoOf = (t) => (t.to_contact_id ? cardOf(t.to_contact_id) : cardOf(t.contact_id));
  const ccNameOf = (address) => {
    const a = String(address || "").trim().toLowerCase();
    if (!a) return "";
    return [contact, ...Object.values(people)].find((c) => String(c?.email || "").trim().toLowerCase() === a)?.name || "";
  };
  const mine = tasks.filter((t) => t.contact_id === contact.id || t.to_contact_id === contact.id);
  const open = mine.filter(isOpen).sort(byDue);
  const closed = mine.filter((t) => !isOpen(t))
    .sort((a, b) => String(b.sent_at || b.updated_at || "").localeCompare(String(a.sent_at || a.updated_at || "")));
  const sentHere = closed.filter((t) => t.sent_at);
  // A referral's first email to this card is already "You wrote" here: not a second entry.
  const sentToThread = sentHere.filter((t) => !(t.kind === "referral" && t.to_contact_id === contact.id));
  const newest = replies[0] || null;
  const current = newest && newest.status !== "drafted" ? newest : null;
  const choice = current ? choices[current.id] || {} : {};
  const curKind = current ? choice.kind || current.kind || "other" : null;
  const flagged = !!current && (replyFlagged(current) || said[current.id]?.length > 0);
  const ahead = !!current && (choice.ahead === true || current.went_ahead);
  const holding = flagged && !ahead;
  const holdingNow = holding && !choice.notNow;
  const openId = open.some((t) => t.id === openTask) ? openTask : open[0]?.id || "";
  const readsLeft = leftOf(status?.reads_left);
  const repliesLeft = leftOf(status?.replies_left);
  const referrer = contact.referred_by ? people[contact.referred_by] : null;
  const canMark = contact.stage === "sent";
  const wide = phase === "ready" && canPaste && (replies.length > 0 || mine.length > 0);
  const owed = open.length + (current && !holding ? 1 : 0);

  // The page lays itself out around this: what moved in here, and Beaker's line.
  useEffect(() => {
    if (phase === "loading") return;
    onLayout?.({ wide, holding: wide && holdingNow, owed });
  }, [phase, wide, holdingNow, owed, onLayout]);

  // Opened from the follow-up list or a link (?reply): the box comes into view.
  // Beside a conversation the box focuses itself at its foot instead.
  useEffect(() => {
    if (startOpen && phase === "ready" && !wide) requestAnimationFrame(() => box.current?.scrollIntoView?.({ block: "start" }));
  }, [startOpen, phase, wide]);

  // The task that was open just closed (sent, done or skipped) and its
  // buttons went with it: focus goes to the next one, or the heading.
  useEffect(() => {
    if (!closing.current) return;
    closing.current = false;
    const sel = openId ? `#oa-task-${CSS.escape(openId)}-title` : "#oa-owed-title";
    requestAnimationFrame(() => {
      const now = document.activeElement;
      if (now && now !== document.body && now.isConnected && !now.disabled) return;
      document.querySelector(sel)?.focus?.();
    });
  });

  const renderOpen = (t, shown = true) => {
    const toCard = whoOf(t);
    const thread = cardOf(t.contact_id);
    const researched = toCard?.id === contact.id ? contact : null;
    return (
      <TaskCard key={t.id} task={t} card={t.kind === "referral" ? thread : thread || contact} toCard={toCard}
        referrer={t.kind === "referral" ? (t.contact_id !== toCard?.id ? thread : referrer) : null}
        claims={Array.isArray(researched?.claims) ? researched.claims.filter((x) => x && typeof x.text === "string") : []}
        sources={Array.isArray(researched?.sources) ? researched.sources.filter((x) => x && typeof x.url === "string") : []}
        gmail={gmail} api={api} userId={userId} focus={focusTask === t.id} shown={shown} isMobile={isMobile} today={today} ring={wide}
        onTask={onTask} onContact={onContact} onNeedGmail={onNeedGmail} onConnectGmail={onConnectGmail} announce={announce} />
    );
  };

  // Every task opened here stays mounted (folded ones hidden), so its undo,
  // chosen PDF, typed times and a redraft in flight survive opening another.
  if (openId) openedIds.current.add(openId);
  const owe = (
    <OweList open={open} closed={closed} openId={openId} kept={openedIds.current} renderOpen={renderOpen} onOpen={openOne} whoOf={whoOf} ccNameOf={ccNameOf}
      onReopen={reopen} today={today} />
  );

  const referredList = referred.length > 0 && (
    <ul style={{ margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
      {referred.map((c) => (
        <li key={c.id} style={{ listStyle: "none", display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0 10px",
          fontFamily: SANS, fontSize: "0.98rem", color: TEXT_MID, lineHeight: 1.5 }}>
          <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
            {c.stage === "drafted" || c.stage === "to_contact"
              ? `Your first email to ${c.name || "the person they suggested"} is on their own card, copying ${contact.name}.`
              : `${c.name || "The person they suggested"} has their own card on your board.`}
          </span>
          {navigate && (
            <Button kind="quiet" onClick={() => navigate(`/agents/outreach/${encodeURIComponent(c.id)}`)}
              style={{ padding: "10px 8px", marginLeft: -8 }}>
              Open {c.name ? `${c.name}'s` : "their"} card
            </Button>
          )}
        </li>
      ))}
    </ul>
  );

  const pasteBox = (
    <PasteBox text={text} onText={editText} reading={reading} restored={restored} error={pasteError}
      canMark={canMark && !replies.length} marking={marking} onRead={read} onMark={markReplied}
      onCancel={() => { setPasteOpen(false); setPasteError(null); }} readsLeft={readsLeft}
      autoFocus />
  );

  // ── Before any reply: one card, as it always was ───────────────────────────
  if (!wide) {
    const intro = canPaste && !replies.length && !mine.length && !pasteOpen;
    const title = !canPaste ? `Your first email to ${contact.name}`
      : contact.last_reply_at && phase !== "ready" ? "Their reply" : "Did they write back?";
    return (
      <Card as="section" ref={box} aria-labelledby="oa-reply-title" style={{ display: "flex", flexDirection: "column", gap: 16, scrollMarginTop: 16 }}>
        <h2 id="oa-reply-title" tabIndex={-1} className={FOCUS_CLASS} style={{ margin: 0, fontFamily: SANS, fontWeight: 800, fontSize: "1.3rem",
          color: TEXT, letterSpacing: "-0.01em", lineHeight: 1.3, borderRadius: 6 }}>
          {title}
        </h2>

        {referrer?.name && !mine.length && (
          <p style={{ margin: "-8px 0 0", fontFamily: SANS, fontSize: "0.98rem", color: TEXT_MID, lineHeight: 1.5 }}>
            {referrer.name} pointed you to {contact.name}.
          </p>
        )}

        {phase === "loading" && (
          <p role="status" style={{ margin: 0, display: "flex", alignItems: "center", gap: 8, fontFamily: SANS, fontWeight: 600, color: TEXT_MUTED }}>
            <Spinner size={16} /> Loading their replies
          </p>
        )}
        {phase === "error" && (
          <Notice tone="error" action={<Button kind="secondary" onClick={load}>Try again</Button>}>
            Couldn't load their replies just now.
          </Notice>
        )}

        {phase === "ready" && (
          <>
            {intro && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <p style={{ margin: 0, fontFamily: SANS, fontSize: "1rem", color: TEXT_MID, lineHeight: 1.55 }}>
                  {contact.stage === "heard_back"
                    ? "Paste their reply and Beaker reads it, checks it for anything unusual, and drafts what you owe them."
                    : "If they replied, paste it here. Beaker reads it, checks it for anything unusual, and drafts what you owe them."}
                </p>
                <div>
                  <Button kind={contact.stage === "heard_back" ? "primary" : "secondary"} onClick={() => setPasteOpen(true)}
                    data-oa-replied>
                    {contact.stage === "heard_back" ? "Paste their reply" : "They replied"}
                  </Button>
                </div>
              </div>
            )}

            {(open.length > 0 || closed.length > 0) && (
              <section aria-labelledby="oa-reply-title" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {draftError && <Notice tone="error" onDismiss={() => setDraftError("")}>{draftError}</Notice>}
                {owe}
              </section>
            )}

            {referredList}

            {pasteOpen ? pasteBox : canPaste && !intro && (
              <div>
                <Button kind="quiet" onClick={() => setPasteOpen(true)} style={{ padding: "10px 8px", marginLeft: -8 }}>
                  Paste their reply
                </Button>
              </div>
            )}

            {!canPaste && !mine.length && (
              <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.96rem", color: TEXT_MUTED }}>Nothing to write here right now.</p>
            )}
          </>
        )}
      </Card>
    );
  }

  // ── The conversation beside what you owe ───────────────────────────────────
  const foot = pasteOpen ? pasteBox : (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "10px 12px" }}>
      {!current && (
        <Button kind="secondary" onClick={() => setPasteOpen(true)}>
          {replies.length ? "They wrote again? Paste it" : "Paste their reply"}
        </Button>
      )}
      {newest && <DeleteReply key={newest.id} label="Delete their latest reply" onDelete={() => removeReply(newest)} />}
    </div>
  );

  // An unusual reply holds back only the drafting: what is already owed stays
  // below the note, in the same place in the tree, so no open editor is lost.
  const warning = holdingNow && (
    <div id="oa-flag-wrap" tabIndex={-1} className={FOCUS_CLASS} style={{ borderRadius: RADIUS.card, minWidth: 0 }}>
      <FlagPanel reply={current} said={said[current.id]} ahead={ahead} busy={drafting === current.id} headingId={`oa-flag-${current.id}`}
        onAhead={() => goAhead(current)}
        onNotNow={() => {
          setChoice(current.id, { notNow: true });
          announce?.("Okay. Nothing is drafted.");
          focusNext.current = "[data-oa-note-again]";
        }} />
    </div>
  );

  const owedSection = (!holdingNow || mine.length > 0 || referred.length > 0) && (
    <section aria-labelledby="oa-owed-title" style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: "4px 12px", padding: "2px 4px 0" }}>
        <h2 id="oa-owed-title" tabIndex={-1} className={FOCUS_CLASS}
          style={{ margin: 0, fontFamily: SANS, fontWeight: 800, fontSize: "1.3rem", color: TEXT, letterSpacing: "-0.01em", lineHeight: 1.3, borderRadius: 6 }}>
          {open.length ? `What you owe (${open.length})` : "What you owe"}
        </h2>
        {closed.length > 0 && (
          <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.93rem", fontWeight: 700, color: TEXT_MUTED }}>{closed.length} done</p>
        )}
      </div>

      {current && flagged && ahead && (
        <FlagPanel reply={current} said={said[current.id]} ahead busy={drafting === current.id} headingId={`oa-flag-${current.id}`}
          onAhead={() => goAhead(current)} onNotNow={() => setChoice(current.id, { notNow: true })} />
      )}
      {current && holding && choice.notNow && (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <p role="status" style={{ margin: 0, flex: "1 1 240px", fontFamily: SANS, fontSize: "0.96rem", color: TEXT_MID, lineHeight: 1.5 }}>
            Okay. Nothing is drafted. Their reply stays on this card for whenever you're ready.
          </p>
          <Button kind="secondary" data-oa-note-again
            onClick={() => { setChoice(current.id, { notNow: false }); focusNext.current = "#oa-flag-wrap"; }}>
            Read Beaker's note again
          </Button>
        </div>
      )}
      {current && !holding && (
        <DraftPanel reply={current} kind={curKind} choice={choice} onChoice={(patch) => setChoice(current.id, patch)}
          drafting={drafting === current.id} draftError={draftError} onDraft={() => draft(current)} repliesLeft={repliesLeft} />
      )}
      {(!current || holding) && draftError && <Notice tone="error" onDismiss={() => setDraftError("")}>{draftError}</Notice>}

      {owe}
      {!current && !open.length && (
        <p style={{ margin: 0, padding: "0 4px", fontFamily: SANS, fontSize: "0.98rem", color: TEXT_MID, lineHeight: 1.5 }}>
          Nothing to write right now. If they write again, paste it under the conversation.
        </p>
      )}
      {referredList}
    </section>
  );

  return (
    <div ref={box} style={{ display: "grid", gridTemplateColumns: narrow ? "minmax(0, 1fr)" : "minmax(0, 0.92fr) minmax(0, 1.08fr)",
      gap: narrow ? 18 : 24, alignItems: "start", scrollMarginTop: 16, minWidth: 0 }}>
      <ThreadView contact={contact} email={email || { subject: contact.subject || "", body: contact.body || "" }}
        sourcesNode={sourcesNode} sourceCount={sourceCount} replies={replies} sent={sentToThread} cardOf={cardOf} onDelete={removeReply}
        foot={foot} isMobile={isMobile} today={today}
        latest={{
          kind: current ? curKind : newest?.kind || null, editable: !!current, onKind: (key) => current && setChoice(current.id, { kind: key }),
          foldWords: holdingNow || narrow, holding: holdingNow,
        }} />
      <div style={{ display: "flex", flexDirection: "column", gap: 18, minWidth: 0 }}>
        {warning}
        {owedSection}
        {followUp}
      </div>
    </div>
  );
});

export default ReplyFlow;
