import { memo, useId, useMemo, useState } from "react";
import {
  AMBER_TEXT, BG, BORDER, DANGER, FOCUS_CLASS, SANS, SURFACE, TEXT, TEXT_MID, TEXT_MUTED, useAgentInk,
} from "../../agentUi.js";
import { Glyph } from "../../Icons.jsx";
import Spinner from "../../../common/Spinner.jsx";
import { dayLabel, daysBetween, lastSentAt } from "../../../../lib/outreach.js";
import { INPUT_CLASS, LINK_CLASS, SR_ONLY, SourceLink, inputStyle, textOnPage } from "../flowUi.jsx";
import { validEmail } from "../mailTools.js";
import { lineOf } from "./listRules.js";
import { useRow } from "./rowStore.js";
import { goTo, replyPath } from "../reply/replyRules.js";

// One email on the list: who it is for, and the one sentence it says about
// them, with any note in amber words. The whole row opens the email
// (EmailPanel). Rows are memoized and read their own words from the store, so
// typing in one never re-renders the rest, and the sentence follows an edit
// as it is made.

const ROW_CLASS = "oa-line";
const OPEN_CLASS = "oa-line-open";
// The Read button covers its row, so the row is one big target and still one
// stop for the keyboard. What else can be pressed sits above it.
const ROW_CSS = `
.${ROW_CLASS} { position: relative; }
.${ROW_CLASS}:has(.${OPEN_CLASS}):hover { background: ${SURFACE}; }
.${OPEN_CLASS}::after { content: ""; position: absolute; inset: 0; }
.${OPEN_CLASS}:focus { outline: none; }
.${OPEN_CLASS}:focus-visible::after { outline: 3px solid var(--ag-ring, #1d4ed8); outline-offset: -3px; border-radius: 6px; }
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-outreach-line]")) {
  const el = document.createElement("style");
  el.dataset.outreachLine = "";
  el.textContent = ROW_CSS;
  document.head.appendChild(el);
}

const line = { margin: 0, fontFamily: SANS, overflowWrap: "anywhere" };
const above = { position: "relative", zIndex: 1 };
export const textButton = { minHeight: 44, padding: "0 10px", border: "none", background: "none", cursor: "pointer", borderRadius: 10,
  fontFamily: SANS, fontSize: "0.97rem", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 7, whiteSpace: "nowrap" };

/** Where they work, or what they do there when the card has no place (or is
 *  the place itself). */
function placeOf(card) {
  const org = String(card.organization || "").trim();
  const title = String(card.title || "").trim();
  return org && org.toLowerCase() !== String(card.name || "").trim().toLowerCase() ? org : title;
}

/** Amber notes, each a word and its reason. `brief`: a note's word
 *  alone, where the open email beside the list has the room to say it. What
 *  has to be fixed is always said in full. */
export function Notes({ flags, problems = [], brief = false, style }) {
  if (!flags.length && !problems.length) return null;
  return (
    <ul style={{ listStyle: "none", margin: "3px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 2, ...style }}>
      {[...problems.map((p) => ({ kind: p, label: "Fix this first", reason: p })), ...flags].map((f) => (
        <li key={f.kind} style={{ display: "flex", gap: 7, fontFamily: SANS, fontSize: "0.93rem", fontWeight: 600, color: AMBER_TEXT,
          lineHeight: 1.45 }}>
          <span aria-hidden="true" style={{ display: "flex", flexShrink: 0, marginTop: 2 }}><Glyph kind="alert" size={16} /></span>
          <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
            <strong style={{ fontWeight: 800 }}>{f.label}.</strong>{(!brief || problems.includes(f.kind)) && ` ${f.reason}`}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** What became of the last edit. `idle`: what to say before there is one.
 *  No `onRetry` when trying again can't work. */
export function SaveLine({ save, error, restored, onRetry, idle = null }) {
  const ink = useAgentInk();
  return (
    <span role="status" style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 6, minHeight: 24, fontFamily: SANS,
      fontSize: "0.93rem", fontWeight: 700, color: save === "error" ? DANGER : TEXT_MUTED, ...above }}>
      {save === "idle" && idle}
      {save === "saving" && <><Spinner size={13} color={ink.text} /> {restored ? "Your last edits are back, saving now..." : "Saving..."}</>}
      {save === "saved" && <><span style={{ display: "flex", color: ink.text }}><Glyph kind="check" size={16} /></span> Saved</>}
      {save === "error" && (
        <>
          {(error || "Couldn't save that.").replace(/ Try again\.$/, "")}
          {onRetry && (
            <button type="button" className={`${FOCUS_CLASS} ${LINK_CLASS}`} onClick={onRetry}
              style={{ border: "none", background: "none", minHeight: 44, padding: "0 4px", margin: "-10px 0", cursor: "pointer", fontFamily: SANS,
                fontSize: "0.93rem", fontWeight: 800, color: textOnPage(ink) }}>
              Try again
            </button>
          )}
        </>
      )}
    </span>
  );
}

/** What the To box is called while it isn't settled: amber words, never only a color. */
export const addressLabel = (value) => (!value.trim() ? "No address found"
  : validEmail(value) ? "The address you added" : "Not an email address yet");

/** The To box on a row whose email has no address, or not a whole one yet. */
function AddressField({ id, value, card, layout, onChange, onBlur }) {
  const stacked = layout === "phone";
  // Beside an open email the rows are narrow, and the open email has the link.
  const look = layout === "beside" ? "" : card.profile_url || card.email_source_url || "";
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: stacked ? "4px 12px" : "0 12px", marginTop: 4 }}>
      <label htmlFor={id} style={{ ...line, flex: stacked ? "1 1 100%" : "0 0 auto", fontSize: "0.93rem", fontWeight: 700, color: AMBER_TEXT,
        ...above }}>
        {addressLabel(value)}<span style={SR_ONLY}> for {card.name}</span>
      </label>
      <input id={id} className={INPUT_CLASS} type="email" inputMode="email" autoComplete="off" spellCheck={false} maxLength={254}
        value={value} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} placeholder="Paste one you trust"
        aria-invalid={(!!value.trim() && !validEmail(value)) || undefined}
        style={{ ...inputStyle, ...above, flex: "1 1 170px", width: "auto", minWidth: 0, maxWidth: stacked ? "none" : 380, minHeight: 44, padding: "8px 13px" }} />
      {look && !value.trim() && <SourceLink url={look} style={{ fontSize: "0.93rem", ...above }}>Look on their page</SourceLink>}
    </div>
  );
}

/** "Paste their reply": the card's own page, with the paste box open. Beaker
 *  reads the reply there and drafts what the student owes. */
export function PasteLink({ card, style }) {
  const ink = useAgentInk();
  const href = replyPath(card.id);
  return (
    <a href={href} className={`${FOCUS_CLASS} ${LINK_CLASS}`}
      onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); goTo(href); }}
      style={{ ...above, display: "inline-flex", alignItems: "center", minHeight: 44, marginLeft: 8, verticalAlign: "middle",
        fontFamily: SANS, fontSize: "0.93rem", fontWeight: 800, color: textOnPage(ink), borderRadius: 4, ...style }}>
      Paste their reply<span style={SR_ONLY}> from {card.name}</span>
    </a>
  );
}

/**
 * The shape every row shares. `said`: the sentence. `under`: what stands below
 * it. `state`: "" | "out" (left out of this send) | "replied". `layout`:
 * "wide" | "beside" (an email is open beside the list, so rows are narrow) |
 * "phone". `extra`: a button between Read and Leave out.
 */
function Line({ card, said, plain, under, open, state, layout, busy = false, extra, onOpen, onOut, onBack }) {
  const ink = useAgentInk();
  const gone = !!state;
  const wide = layout === "wide";
  const phone = layout === "phone";
  const place = placeOf(card);
  const name = <h3 style={{ ...line, fontSize: "1rem", fontWeight: 800, color: gone ? TEXT_MID : TEXT, lineHeight: 1.35 }}>{card.name}</h3>;
  const where = place && (
    <p style={{ ...line, fontSize: "0.9rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.4 }}>{place}</p>
  );
  return (
    <li data-row={card.id} className={ROW_CLASS} aria-current={open || undefined}
      style={{ listStyle: "none", borderTop: `1px solid ${BORDER}`, marginTop: -1, minWidth: 0, boxSizing: "border-box", minHeight: 64,
        display: "grid", alignItems: "center", columnGap: 18, rowGap: 2,
        gridTemplateColumns: wide ? "minmax(0, 218px) minmax(0, 1fr) auto" : phone ? "minmax(0, 1fr)" : "minmax(0, 1fr) auto",
        padding: phone ? "12px 14px 4px" : "9px 8px 9px 16px",
        background: gone ? BG : open ? ink.softer : undefined, boxShadow: open ? `inset 4px 0 0 ${ink.button.bg}` : undefined }}>
      {wide && <div style={{ minWidth: 0 }}>{name}{where}</div>}
      <div style={{ minWidth: 0 }}>
        {!wide && <div style={phone ? { marginBottom: 2 } : { display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: 8 }}>{name}{where}</div>}
        {(!gone && plain) || (said && (
          <p style={{ ...line, fontSize: "1.02rem", lineHeight: 1.42, fontWeight: gone ? 500 : 600, color: gone ? TEXT_MUTED : TEXT,
            textDecoration: gone ? "line-through" : "none", textDecorationThickness: 1 }}>
            {said}
          </p>
        ))}
        {gone ? (
          <p style={{ ...line, marginTop: 1, fontSize: "0.93rem", fontWeight: 700, color: TEXT_MID, lineHeight: 1.45 }}>
            {state === "replied" ? "They replied. The card is in Replied on your board." : "Left out of this send. It stays on your board."}
            {state === "replied" && !busy && <PasteLink card={card} />}
          </p>
        ) : under}
      </div>
      <div style={{ display: "flex", flexWrap: phone ? "wrap" : "nowrap", alignItems: "center", margin: phone ? "0 -10px" : 0 }}>
        <button type="button" className={OPEN_CLASS} data-row-focus={card.id} aria-expanded={!!open} aria-controls={open ? "oa-open-email" : undefined}
          onClick={() => onOpen(card.id)}
          style={{ ...textButton, color: gone ? textOnPage(ink) : ink.text, ...(layout === "beside" ? { minWidth: 0, width: 1, padding: 0, marginRight: -1, overflow: "visible" } : null) }}>
          <span style={layout === "beside" ? SR_ONLY : undefined}>Read<span style={SR_ONLY}> the email to {card.name}</span></span>
        </button>
        {!gone && extra}
        <button type="button" data-row-back={gone ? card.id : undefined} className={`${FOCUS_CLASS} ${gone ? "" : "ui-remove"}`}
          aria-disabled={busy || undefined} onClick={() => { if (!busy) (gone ? onBack : onOut)(card); }}
          style={{ ...textButton, ...above, ...(gone ? { color: textOnPage(ink) } : null), opacity: busy ? 0.6 : 1 }}>
          {busy ? "Saving..." : state === "replied" ? "Undo" : gone ? "Put back" : "Leave out"}
          <span style={SR_ONLY}> {card.name}</span>
        </button>
      </div>
    </li>
  );
}

/**
 * A first email. card: from lib/outreach.js. store: createRowStore. The
 * handlers never change, so the memo holds.
 */
export const EmailRow = memo(function EmailRow({ card, store, open, out, layout, onOpen, onOut, onBack }) {
  const uid = useId();
  const { now, save, error, gone, restored, check } = useRow(store, card.id);
  // An email that arrived without an address keeps its box while the student
  // types in it: the box must not turn into text at the first valid letter.
  const [askAddress] = useState(() => !validEmail(now.email));
  const said = useMemo(() => lineOf(now.body, card.claims), [now.body, card.claims]);
  const field = askAddress || !validEmail(now.email);
  const flush = () => store.flush(card.id);
  const beside = layout === "beside";

  const under = (
    <>
      <p style={{ ...line, marginTop: 1, fontSize: "0.9rem", fontWeight: 500, color: TEXT_MUTED, lineHeight: 1.45 }}>
        <span style={SR_ONLY}>Subject: </span>
        <strong style={{ fontWeight: 700, color: TEXT_MID }}>{now.subject.trim() || "(no subject)"}</strong>
        {!field && !beside && ` to ${now.email.trim()}`}
      </p>
      {field && (
        <AddressField id={`${uid}-addr`} value={now.email} card={card} layout={layout}
          onChange={(email) => store.edit(card.id, { email })} onBlur={flush} />
      )}
      <Notes flags={check.flags} problems={check.problems} brief={beside} />
      {/* The open email says this itself. */}
      {!open && (field || restored || save === "error") && save !== "idle" && (
        <SaveLine save={save} error={error} restored={restored} onRetry={gone ? null : flush} />
      )}
    </>
  );
  return (
    <Line card={card} said={said || "(nothing written)"} under={under} open={open} state={out ? "out" : ""} layout={layout}
      onOpen={onOpen} onOut={onOut} onBack={onBack} />
  );
});

/** "First email Dec 11, 10 days ago", and the last follow-up if there was one. */
export function sentLine(card) {
  const days = daysBetween(card.sent_at, new Date());
  const again = Number(card.follow_ups_sent) > 0;
  return `First email ${dayLabel(card.sent_at)}${days > 1 ? `, ${days} days ago` : ""}${again ? `. Followed up ${dayLabel(lastSentAt(card))}` : ""}`;
}

/** Why a follow-up has no words to show, or "" when it has. */
export function followGap(check, writing, failed) {
  if (check.state === "missing") return writing ? "Beaker is writing this one." : failed || "No follow-up written yet. Write one on its own page.";
  if (check.state === "edited") return "You changed this follow-up on its own page, so it isn't part of this send. Open its page to send your version.";
  return "";
}

/**
 * A follow-up. It goes out exactly as it is on the card; changing one is done
 * on its own page, where it is sent too. writing: Beaker is on it. failed: why
 * it couldn't be written. replied: "" | "saving" | "done".
 */
export const FollowRow = memo(function FollowRow({ card, check, writing = false, failed = "", replied = "", open, out, layout,
  onOpen, onReplied, onOut, onBack, onUndoReplied }) {
  const ink = useAgentInk();
  const said = useMemo(() => lineOf(card.followup_body, null), [card.followup_body]);
  const gap = followGap(check, writing, failed);
  const beside = layout === "beside";
  return (
    <Line card={card} open={open} layout={layout} state={replied ? "replied" : out ? "out" : ""} busy={replied === "saving"}
      said={said} plain={gap && (
        <p style={{ ...line, display: "flex", alignItems: "center", gap: 8, fontSize: "0.98rem", fontWeight: 600, lineHeight: 1.45,
          color: writing && check.state === "missing" ? TEXT_MUTED : AMBER_TEXT }}>
          {writing && check.state === "missing" && <Spinner size={15} color={ink.text} />}{gap}
        </p>
      )}
      under={(
        <>
          <p style={{ ...line, marginTop: 1, fontSize: "0.9rem", fontWeight: 500, color: TEXT_MUTED, lineHeight: 1.45 }}>
            <strong style={{ fontWeight: 700, color: TEXT_MID }}>{sentLine(card)}</strong>{card.email && !beside && ` to ${card.email}`}
          </p>
          <Notes flags={check.flags} problems={check.problems} brief={beside} />
        </>
      )}
      extra={(
        <button type="button" className={FOCUS_CLASS} onClick={() => onReplied(card)} style={{ ...textButton, ...above, color: TEXT_MID }}>
          They replied<span style={SR_ONLY}>: {card.name}</span>
        </button>
      )}
      onOpen={onOpen} onOut={onOut} onBack={replied ? onUndoReplied : onBack} />
  );
});
