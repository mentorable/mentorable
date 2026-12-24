import { useId, useState } from "react";
import { AMBER_TEXT, BORDER, FOCUS_CLASS, RADIUS, SANS, SURFACE, TEXT, TEXT_MID, TEXT_MUTED, useAgentInk } from "../../agentUi.js";
import { Button, Card } from "../flowUi.jsx";
import { dayLabel, replyFlagged } from "../../../../lib/outreach.js";
import ReadCard from "./ReadCard.jsx";
import TheirWords from "./TheirWords.jsx";
import { DeleteReply } from "./ReplyHistory.jsx";

// "The conversation", the left side of the reply screen: everything that has
// passed between the student and this person, oldest first, as a timeline.
// Their first email (with "Show your email" and the sources its facts came
// from), the follow-ups, every reply pasted on the card (Beaker's read of the
// latest open, older ones folded with Delete), and what the student sent
// back from here. The foot holds "They wrote again? Paste it" and deleting
// the latest reply. Nothing here is new data: it is what the page already had.

// What an older reply was, as the line it gets in the timeline.
const REPLY_TITLES = {
  yes_call: "They said yes to a call",
  yes_visit: "They said yes to a visit",
  send_cv: "They asked for your CV",
  referral: "They pointed you to someone",
  not_now: "They said not right now",
  no_room: "They said there's no room",
  program: "They suggested a program",
  question: "They asked a question",
  out_of_office: "They were away",
};

// What the student sent back, in the past tense.
function sentTitle(task, who) {
  switch (task.kind) {
    case "thank_you": return "You thanked them";
    case "send_cv": return "You sent your CV";
    case "schedule": return "You offered times to talk";
    case "referral": return `You wrote to ${who || "the person they suggested"}`;
    case "write_again": return "You wrote again";
    case "answer": return "You answered their question";
    case "check_in": return "You checked in";
    default: return "You wrote back";
  }
}

const stamp = (v) => {
  const t = v ? new Date(v).getTime() : NaN;
  return Number.isFinite(t) ? t : null;
};

/** The first email's opening lines, without a short greeting line. */
function preview(body) {
  const lines = String(body || "").split(/\n+/).map((x) => x.trim()).filter(Boolean);
  if (lines.length > 1 && lines[0].length < 48 && /,$/.test(lines[0])) lines.shift();
  return lines.join(" ");
}

const small = { margin: 0, fontFamily: SANS, fontSize: "0.93rem", color: TEXT_MID, lineHeight: 1.5, overflowWrap: "anywhere" };
const quietRow = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0 12px", marginLeft: -8, marginTop: 2 };
const toggle = { padding: "10px 8px", fontSize: "0.96rem" };

function Entry({ date, title, now = false, last = false, children }) {
  const ink = useAgentInk();
  return (
    <li style={{ listStyle: "none", position: "relative", padding: `0 0 ${last ? 0 : 22}px 30px`, minWidth: 0 }}>
      <span aria-hidden="true" style={{ position: "absolute", left: 0, top: 4, width: 14, height: 14, borderRadius: "50%",
        boxSizing: "border-box", background: now ? ink.button.bg : "#ffffff", border: `2px solid ${now ? ink.button.bg : "#a8a196"}` }} />
      {!last && <span aria-hidden="true" style={{ position: "absolute", left: 6, top: 22, bottom: 2, width: 2, background: BORDER }} />}
      {date && <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.9rem", fontWeight: 800, color: TEXT_MUTED }}>{date}</p>}
      <h3 style={{ margin: "1px 0 0", fontFamily: SANS, fontSize: "1.02rem", fontWeight: 800, color: TEXT, lineHeight: 1.35 }}>{title}</h3>
      {children}
    </li>
  );
}

/** A quiet button that opens a panel under the entry: { button, panel }. */
function useReveal({ label, openLabel, children }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return {
    button: (
      <Button kind="quiet" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((v) => !v)} style={toggle}>
        {open ? openLabel : label}
      </Button>
    ),
    panel: open ? <div id={id}>{children}</div> : null,
  };
}

function FirstEmail({ contact, email, sourcesNode, sourceCount, date, last }) {
  const mail = useReveal({ label: "Show your email", openLabel: "Hide your email", children: (
    <div style={{ marginTop: 6, padding: "12px 14px", background: SURFACE, border: `1px solid ${BORDER}`, borderRadius: RADIUS.control }}>
      {contact.email && (
        <>
          <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.9rem", fontWeight: 800, color: TEXT_MUTED }}>To</p>
          <p style={{ margin: "2px 0 10px", fontFamily: SANS, fontSize: "1rem", fontWeight: 600, color: TEXT, overflowWrap: "anywhere" }}>{contact.email}</p>
        </>
      )}
      <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.9rem", fontWeight: 800, color: TEXT_MUTED }}>Subject</p>
      <p style={{ margin: "2px 0 10px", fontFamily: SANS, fontSize: "1rem", fontWeight: 700, color: TEXT, overflowWrap: "anywhere" }}>
        {email.subject || "(no subject)"}
      </p>
      <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.98rem", color: TEXT_MID, lineHeight: 1.65, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
        {email.body}
      </p>
    </div>
  ) });
  const src = useReveal({ label: sourceCount ? `Sources (${sourceCount})` : "Sources", openLabel: "Hide the sources", children: (
    <div style={{ marginTop: 6, padding: "12px 14px", border: `1px solid ${BORDER}`, borderRadius: RADIUS.control }}>{sourcesNode}</div>
  ) });
  const text = preview(email.body);
  return (
    <Entry date={date} title="You wrote" last={last}>
      {email.subject && (
        <p style={{ margin: "4px 0 0", fontFamily: SANS, fontSize: "1rem", fontWeight: 600, color: TEXT, overflowWrap: "anywhere" }}>{email.subject}</p>
      )}
      {text && (
        <p style={{ ...small, marginTop: 2, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{text}</p>
      )}
      <div style={quietRow}>
        {email.body && <span>{mail.button}</span>}
        {sourcesNode && <span>{src.button}</span>}
      </div>
      {mail.panel}
      {src.panel}
    </Entry>
  );
}

function OlderReply({ reply, date, last, onDelete }) {
  return (
    <Entry date={date} title={REPLY_TITLES[reply.kind] || "They wrote back"} last={last}>
      {reply.read.summary ? (
        <p style={{ ...small, marginTop: 2 }}>{reply.read.summary}</p>
      ) : reply.status === "failed" ? (
        <p style={{ ...small, marginTop: 2 }}>Beaker couldn't read this one.</p>
      ) : null}
      {replyFlagged(reply) && (
        <p style={{ ...small, marginTop: 4, fontWeight: 700, color: AMBER_TEXT }}>
          {reply.unread ? "Beaker couldn't check this one for anything unusual." : "Beaker noted something unusual in this one."}
        </p>
      )}
      <div style={{ ...quietRow, marginLeft: 0 }}>
        <TheirWords text={reply.body} />
        {onDelete && <DeleteReply onDelete={() => onDelete(reply)} />}
      </div>
    </Entry>
  );
}

/**
 * contact: the card (with `hand` set by the page). email: { subject, body } of
 * the first email. sourcesNode / sourceCount: the sources panel, if any.
 * replies: newest first. sent: tasks sent from here. latest: props for the
 * latest reply's ReadCard ({ kind, editable, onKind, foldWords, holding }).
 * foot: the paste box or its buttons. headingId: the card's own heading.
 */
export default function ThreadView({
  contact, email, sourcesNode, sourceCount = 0, replies, sent = [], cardOf, latest, onDelete, foot, isMobile, today = new Date(),
}) {
  const newest = replies[0] || null;
  const items = [];
  const firstAt = contact.sent_at || contact.hand?.first || contact.manual_sent_at || null;
  if (email.subject || email.body) items.push({ key: "first", at: firstAt, order: 0 });
  const viaGmail = !!contact.sent_at && contact.sent_via === "gmail";
  const follows = viaGmail ? Number(contact.follow_ups_sent) || 0 : contact.hand?.count || 0;
  const followAt = viaGmail ? contact.last_sent_at : contact.manual_sent_at;
  if (follows > 0 && followAt) items.push({ key: "follow", at: followAt, order: 1 });
  replies.forEach((r) => items.push({ key: r.id, at: r.created_at, order: 2, reply: r }));
  sent.forEach((t) => items.push({ key: t.id, at: t.sent_at, order: 3, task: t }));
  // Oldest first; anything without a date keeps its natural place.
  items.sort((a, b) => {
    const x = stamp(a.at); const y = stamp(b.at);
    if (x !== null && y !== null && x !== y) return x - y;
    return a.order - b.order;
  });

  return (
    <Card as="section" aria-labelledby="oa-thread-title" style={{ padding: isMobile ? "16px" : "22px 24px", minWidth: 0 }}>
      <h2 id="oa-thread-title" tabIndex={-1} className={FOCUS_CLASS} style={{ margin: 0, fontFamily: SANS, fontWeight: 800, fontSize: "1.3rem",
        color: TEXT, letterSpacing: "-0.01em", lineHeight: 1.3, borderRadius: 6 }}>
        The conversation
      </h2>
      <ol style={{ margin: "18px 0 0", padding: 0 }}>
        {items.map((it, i) => {
          const last = i === items.length - 1;
          const date = it.at ? dayLabel(it.at, today) : "";
          const day = date ? date.charAt(0).toUpperCase() + date.slice(1) : "";
          if (it.key === "first") {
            return <FirstEmail key="first" contact={contact} email={email} sourcesNode={sourcesNode} sourceCount={sourceCount} date={day} last={last} />;
          }
          if (it.key === "follow") {
            return (
              <Entry key="follow" date={day} title="You followed up" last={last}>
                <p style={{ ...small, marginTop: 2 }}>
                  {viaGmail
                    ? (follows > 1 ? `${follows} follow-ups, in the same thread.` : "In the same thread.")
                    : (follows > 1 ? `${follows} follow-ups, sent from your own mail.` : "Sent from your own mail.")}
                </p>
              </Entry>
            );
          }
          if (it.task) {
            const t = it.task;
            const who = (t.to_contact_id ? cardOf(t.to_contact_id) : cardOf(t.contact_id))?.name;
            return (
              <Entry key={t.id} date={day} title={sentTitle(t, who)} last={last}>
                <p style={{ ...small, marginTop: 2 }}>
                  {t.kind === "referral" ? `Sent to ${who || "them"}.` : "Sent in the same thread."}
                  {t.attach && t.attach !== "none" ? " With an attachment." : ""}
                </p>
              </Entry>
            );
          }
          const r = it.reply;
          if (r !== newest) return <OlderReply key={r.id} reply={r} date={day} last={last} onDelete={onDelete} />;
          return (
            <Entry key={r.id} date={day} title="They wrote back" now last={last}>
              <div id={`oa-read-section-${r.id}`} tabIndex={-1} className={FOCUS_CLASS} style={{ borderRadius: RADIUS.control }}>
                <ReadCard reply={r} isMobile={isMobile} today={today} {...latest} />
              </div>
            </Entry>
          );
        })}
      </ol>
      {foot && (
        <div style={{ borderTop: `1px solid ${BORDER}`, marginTop: 22, paddingTop: 16 }}>{foot}</div>
      )}
    </Card>
  );
}
