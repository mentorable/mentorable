import { useId, useState } from "react";
import { AMBER_TEXT, BORDER, RADIUS, SANS, SURFACE, TEXT, TEXT_MID, TEXT_MUTED, WHITE, useAgentInk } from "../../agentUi.js";
import { Button, Counter, FieldLabel, INPUT_CLASS, Notice, SR_ONLY, inputStyle } from "../flowUi.jsx";
import { ChoiceChips } from "../../../ui/kit.jsx";
import { REPLY_KINDS, REPLY_LIMITS, dayLabel, replyFlagged } from "../../../../lib/outreach.js";
import TheirWords from "./TheirWords.jsx";
import { NEEDS_TIMES, NO_DRAFT, draftLabel } from "./replyRules.js";

// Beaker's read of a reply, split across the two sides of the reply screen.
//
// ReadCard (the default) sits in the conversation, on the latest reply: the
// kind as a chip (with Change while nothing is drafted from it yet), Beaker's
// one-line summary, the dates and promises in it, who they pointed to, and
// their own words. DraftPanel sits on the "What you owe" side until Beaker
// has drafted: what it will draft for that kind, the free times a call or a
// visit needs, and the Draft button.

const small = { margin: 0, fontFamily: SANS, fontSize: "0.93rem", color: TEXT_MUTED, lineHeight: 1.5 };
const term = { margin: 0, fontFamily: SANS, fontSize: "0.9rem", fontWeight: 800, color: TEXT_MUTED };
const value = { margin: "2px 0 0", fontFamily: SANS, fontSize: "1rem", fontWeight: 600, color: TEXT, lineHeight: 1.5, overflowWrap: "anywhere" };

const kindMeta = (kind) => REPLY_KINDS.find((k) => k.key === kind) || REPLY_KINDS[REPLY_KINDS.length - 1];

/** The kind as a small accent chip. */
export function KindChip({ children }) {
  const ink = useAgentInk();
  return (
    <span style={{ display: "inline-flex", alignItems: "center", fontFamily: SANS, fontSize: "0.92rem", fontWeight: 800,
      color: ink.onSoft, background: ink.softer, border: `1px solid ${ink.soft}`, borderRadius: RADIUS.pill, padding: "4px 12px",
      lineHeight: 1.3 }}>
      {children}
    </span>
  );
}

/**
 * reply: the latest reply. kind: the kind to show (the student's pick, else
 * Beaker's). editable: nothing is drafted from it yet, so the kind can change
 * (onKind). foldWords: their words fold away (the note beside it already
 * shows them, or the screen is narrow). holding: Beaker's note about it is
 * open beside it, so the amber line here would only repeat it.
 */
export default function ReadCard({ reply, kind, editable = false, onKind, foldWords = false, holding = false, isMobile, today = new Date() }) {
  const read = reply.read;
  const failed = reply.status === "failed";
  const [choosing, setChoosing] = useState(editable && failed);
  const chooser = useId();
  const dates = read.dates.filter((d) => d.text);
  const named = read.named;
  const label = kind ? kindMeta(kind).label : failed ? "Not read" : "Reply";
  const facts = dates.length > 0 || read.deadline || read.return_on || read.promises.length > 0 || named;

  return (
    <div style={{ background: SURFACE, border: `1px solid ${BORDER}`, borderRadius: RADIUS.control, padding: isMobile ? 14 : 16,
      marginTop: 10, display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 8px" }}>
        <KindChip><span style={SR_ONLY}>Kind: </span>{label}</KindChip>
        {editable && (
          <Button kind="quiet" aria-expanded={choosing} aria-controls={choosing ? chooser : undefined}
            onClick={() => setChoosing((v) => !v)} style={{ padding: "10px 8px", fontSize: "0.96rem" }}>
            {choosing ? "Done" : "Change"}
          </Button>
        )}
      </div>

      {failed ? (
        <Notice tone="warn">
          {editable
            ? "Beaker couldn't read it just now. Their reply is saved here. Pick what kind of reply it is and Beaker can still draft your answer."
            : "Beaker couldn't read this one, so there's no summary of it."}
        </Notice>
      ) : read.summary ? (
        <p style={{ margin: 0, fontFamily: SANS, fontSize: "1.02rem", fontWeight: 700, color: TEXT, lineHeight: 1.55, overflowWrap: "anywhere" }}>
          {read.summary}
        </p>
      ) : null}

      {editable && choosing && (
        <div id={chooser}>
          <ChoiceChips label="What kind of reply is it?" labelAbove wrap isMobile={isMobile}
            options={REPLY_KINDS.map((k) => ({ key: k.key, label: k.label }))} value={kind || "other"} onChange={(key) => onKind?.(key)} />
        </div>
      )}

      {facts && (
        <dl style={{ margin: 0, display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fit, minmax(170px, 1fr))", gap: "10px 18px" }}>
          {dates.length > 0 && (
            <div>
              <dt style={term}>Dates in it</dt>
              <dd style={{ ...value, marginLeft: 0 }}>
                {dates.map((d) => (
                  <span key={`${d.text}-${d.on}`} style={{ display: "block" }}>
                    {d.text}{d.on ? ` (${dayLabel(d.on, today)})` : ""}
                  </span>
                ))}
              </dd>
            </div>
          )}
          {read.deadline && (
            <div><dt style={term}>Deadline</dt><dd style={{ ...value, marginLeft: 0 }}>{dayLabel(read.deadline, today)}</dd></div>
          )}
          {read.return_on && (
            <div><dt style={term}>Back on</dt><dd style={{ ...value, marginLeft: 0 }}>{dayLabel(read.return_on, today)}</dd></div>
          )}
          {read.promises.length > 0 && (
            <div>
              <dt style={term}>They said they'd</dt>
              <dd style={{ ...value, marginLeft: 0 }}>
                {read.promises.map((p) => <span key={p} style={{ display: "block" }}>{p}</span>)}
              </dd>
            </div>
          )}
          {named && (
            <div style={{ gridColumn: "1 / -1" }}>
              <dt style={term}>They pointed you to</dt>
              <dd style={{ ...value, marginLeft: 0 }}>
                {named.name}{named.email ? `, ${named.email}` : ""}
                <span style={{ display: "block", fontSize: "0.9rem", fontWeight: 600, color: TEXT_MUTED }}>
                  {named.email ? "The address is from their reply, in their own words." : "Their reply doesn't give an address."}
                </span>
              </dd>
            </div>
          )}
        </dl>
      )}

      {replyFlagged(reply) && !holding && (
        <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.93rem", fontWeight: 700, color: AMBER_TEXT, lineHeight: 1.5 }}>
          {reply.unread ? "Beaker couldn't check this one for anything unusual." : "Beaker noted something unusual in this one."}
        </p>
      )}

      {foldWords ? <TheirWords text={reply.body} /> : <TheirWords text={reply.body} shown />}
    </div>
  );
}

/**
 * The "What you owe" side before Beaker has drafted from the latest reply.
 * `choice`: { kind, times } for it. The times box keeps its id
 * (oa-times-<reply id>): going ahead past a note puts focus there.
 */
export function DraftPanel({ reply, kind, choice, onChoice, drafting, draftError, onDraft, repliesLeft }) {
  const ink = useAgentInk();
  const meta = kindMeta(kind);
  const needsTimes = NEEDS_TIMES.has(kind);
  const named = reply.read.named;
  const noAddress = kind === "referral" && !named?.email;
  const spends = !NO_DRAFT.has(kind);
  const out = spends && repliesLeft === 0;
  const timesMissing = needsTimes && !String(choice.times || "").trim();
  const head = `oa-draftpanel-${reply.id}`;

  return (
    <section aria-labelledby={head} style={{ background: WHITE, border: `1px solid ${ink.soft}`, boxShadow: `0 0 0 3px ${ink.softer}`,
      borderRadius: RADIUS.card, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
      <div>
        <h3 id={head} style={{ margin: 0, fontFamily: SANS, fontSize: "1.1rem", fontWeight: 800, color: TEXT }}>What Beaker drafts</h3>
        <p style={{ ...small, marginTop: 4, color: TEXT_MID, fontSize: "0.98rem" }}>
          <strong style={{ fontWeight: 800, color: TEXT }}>{meta.label}: </strong>{meta.owes}
        </p>
      </div>
      {needsTimes && (
        <div>
          <FieldLabel htmlFor={`oa-times-${reply.id}`}
            hint="Two or three windows, in your time zone. Beaker offers them as a video call or a meeting at their office or lab.">
            When are you free?
          </FieldLabel>
          <textarea id={`oa-times-${reply.id}`} className={INPUT_CLASS} rows={2} maxLength={REPLY_LIMITS.timesChars}
            value={choice.times || ""} onChange={(e) => onChoice({ times: e.target.value })}
            placeholder="Tuesday or Thursday after 4 pm, or Saturday morning" aria-describedby={`oa-times-${reply.id}-count`}
            style={{ ...inputStyle, resize: "vertical", minHeight: 70 }} />
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
            <Counter id={`oa-times-${reply.id}-count`} n={String(choice.times || "").length} max={REPLY_LIMITS.timesChars} />
          </div>
        </div>
      )}
      {noAddress && (
        <Notice tone="warn">
          {named ? `Their reply names ${named.name} but not an address` : "Their reply doesn't name who to write to"}, and Beaker
          won't guess one. If you find an address you trust, add them to your board by hand. To just thank them, change the kind to Something else.
        </Notice>
      )}
      {draftError && <Notice tone="error">{draftError}</Notice>}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 14px" }}>
        <Button kind="primary" busy={drafting} disabled={noAddress || timesMissing || out} onClick={onDraft} data-oa-draft>
          {drafting ? "Drafting..." : draftLabel(kind)}
        </Button>
        <span style={{ ...small, fontWeight: 700 }}>
          {out ? "No drafts left. You can still write back yourself."
            : timesMissing ? "Add when you're free first."
              : spends && repliesLeft != null ? `${repliesLeft} ${repliesLeft === 1 ? "draft" : "drafts"} left` : ""}
        </span>
      </div>
    </section>
  );
}
