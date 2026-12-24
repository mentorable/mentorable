import { useEffect, useId, useMemo, useRef } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { lighten, readableOn } from "../../../../lib/theme.js";
import {
  AMBER_BG, AMBER_LINE, AMBER_TEXT, BORDER, FOCUS_CLASS, RADIUS, SANS, SURFACE, TEXT, TEXT_MID, TEXT_MUTED, WHITE, ringVar, useAgentInk,
} from "../../agentUi.js";
import { ArrowGlyph, ChevronGlyph, Glyph } from "../../Icons.jsx";
import { Button, INPUT_CLASS, SR_ONLY, SourceLink, domainOf } from "../flowUi.jsx";
import { validEmail } from "../mailTools.js";
import { BODY_MAX, MAX_WORDS, wordCount } from "../options.js";
import { Notes, PasteLink, SaveLine, addressLabel, followGap, sentLine, textButton } from "./ListRow.jsx";
import { SEND_SUBJECT_CHARS, factsIn } from "./listRules.js";
import { useRow } from "./rowStore.js";

// The whole email behind one line of the list. On a wide screen it stands
// beside the list, which stays usable; on a narrower one it is a full sheet
// over it, with the keyboard kept inside. A first email is changed right here,
// with what Beaker read about the person marked in it and a link to the page.

const FIELD_CLASS = "oa-letter";
const PANEL_CSS = `
.${FIELD_CLASS} { border: 1.5px solid transparent; background: transparent; transition: border-color 0.15s, background 0.15s; }
.${FIELD_CLASS}:hover, .${FIELD_CLASS}:focus-within { border-color: ${BORDER}; background: ${SURFACE}; }
.${FIELD_CLASS}[data-ask] { border-color: ${AMBER_LINE}; background: ${WHITE}; }
@media (prefers-reduced-motion: reduce) { .${FIELD_CLASS} { transition: none; } }
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-outreach-letter]")) {
  const el = document.createElement("style");
  el.dataset.outreachLetter = "";
  el.textContent = PANEL_CSS;
  document.head.appendChild(el);
}

const FOCUSABLE = "a[href], button:not([disabled]), textarea, input, [tabindex]:not([tabindex='-1'])";
const line = { margin: 0, fontFamily: SANS, overflowWrap: "anywhere" };
const small = { ...line, fontSize: "0.95rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.5 };
const iconButton = { width: 44, height: 44, flexShrink: 0, border: "none", background: "none", cursor: "pointer", borderRadius: 10, padding: 0,
  display: "inline-flex", alignItems: "center", justifyContent: "center" };
// 16px, not 1rem: index.css forces that on phones, and the marks behind the
// words have to wrap exactly where the words do.
const LETTER = { gridArea: "1 / 1 / 2 / 2", fontFamily: SANS, fontSize: "16px", fontWeight: 500, lineHeight: 1.6, letterSpacing: "normal",
  wordSpacing: "normal", whiteSpace: "pre-wrap", overflowWrap: "break-word", wordBreak: "normal", boxSizing: "border-box", margin: 0,
  padding: "8px 10px", border: "none", minWidth: 0, width: "100%", textAlign: "left" };

/** The body, with what Beaker read marked behind the words. The marked copy
 *  and the box share one grid cell, so the box is always as tall as its words:
 *  nothing is measured as the student types, and only the panel scrolls. */
function Letter({ id, value, ranges, onChange, onBlur, describedBy }) {
  const ink = useAgentInk();
  const tint = lighten(ink.accent, 0.72);
  const edge = readableOn(ink.accent, tint, 3);
  const parts = [];
  let at = 0;
  for (const r of ranges) {
    if (r.start > at) parts.push(value.slice(at, r.start));
    parts.push(
      <mark key={r.index} style={{ color: "transparent", background: tint, borderRadius: 3, boxShadow: `inset 0 -2px 0 ${edge}` }}>
        {value.slice(r.start, r.end)}
      </mark>,
    );
    at = r.end;
  }
  parts.push(value.slice(at));
  return (
    <div className={FIELD_CLASS} style={{ display: "grid", margin: "0 -11px", borderRadius: RADIUS.control }}>
      {/* The space keeps an empty last line as tall as the box shows it. */}
      <div aria-hidden="true" style={{ ...LETTER, color: "transparent", pointerEvents: "none", userSelect: "none", minHeight: 160 }}>{parts}{" "}</div>
      <textarea id={id} className={INPUT_CLASS} rows={1} value={value} maxLength={BODY_MAX} aria-describedby={describedBy} spellCheck
        onChange={(e) => onChange(e.target.value)} onBlur={onBlur}
        style={{ ...LETTER, display: "block", height: "100%", resize: "none", overflow: "hidden", background: "transparent", color: TEXT,
          borderRadius: RADIUS.control - 2 }} />
    </div>
  );
}

/** To and Subject: one line that wraps when it has to, so an address or a
 *  subject can always be read whole. Grows the way the letter does; a line
 *  break can't be typed or pasted into either. */
function OneLine({ id, value, ask, weight, join = " ", onChange, onBlur, ...rest }) {
  const type = { ...LETTER, lineHeight: 1.4, fontWeight: weight, padding: "9px 9px", overflowWrap: "anywhere" };
  return (
    <div className={FIELD_CLASS} data-ask={ask ? "" : undefined} style={{ display: "grid", minWidth: 0, borderRadius: RADIUS.control }}>
      <div aria-hidden="true" style={{ ...type, color: "transparent", pointerEvents: "none", userSelect: "none", minHeight: 44 }}>{value}{" "}</div>
      <textarea id={id} className={INPUT_CLASS} rows={1} value={value} onBlur={onBlur}
        onChange={(e) => onChange(e.target.value.replace(/\s*[\r\n]+\s*/g, join))}
        onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
        style={{ ...type, display: "block", height: "100%", resize: "none", overflow: "hidden", background: "transparent", color: TEXT,
          borderRadius: RADIUS.control - 2 }} {...rest} />
    </div>
  );
}

const row = { display: "grid", gridTemplateColumns: "66px minmax(0, 1fr)", columnGap: 8, alignItems: "center", minHeight: 46 };
const term = { fontFamily: SANS, fontSize: "0.95rem", fontWeight: 700, color: TEXT_MUTED };
const rows = { margin: "14px 0 16px", padding: "3px 0", borderTop: `1px solid ${BORDER}`, borderBottom: `1px solid ${BORDER}` };
const noteBox = { margin: "0 0 12px", padding: "8px 12px", background: AMBER_BG, border: `1px solid ${AMBER_LINE}`, borderRadius: RADIUS.control };
const scroller = { flex: "1 1 auto", minHeight: 0, overflowY: "auto", overscrollBehavior: "contain", scrollbarWidth: "thin", padding: "16px 20px 20px" };

function Who({ card, titleRef }) {
  const role = [card.title, card.organization].map((v) => String(v || "").trim()).filter((v) => v && v !== card.name).join(", ");
  return (
    <>
      <h2 ref={titleRef} tabIndex={-1} className={FOCUS_CLASS}
        style={{ ...line, fontSize: "1.3rem", fontWeight: 800, color: TEXT, lineHeight: 1.3, letterSpacing: "-0.01em", borderRadius: 6 }}>
        <span style={SR_ONLY}>The email to </span>{card.name}
      </h2>
      {role && <p style={{ ...small, marginTop: 1 }}>{role}</p>}
    </>
  );
}

function FirstEmail({ card, store, titleRef, onFull }) {
  const ink = useAgentInk();
  const uid = useId();
  const { now, save, error, gone, restored, check } = useRow(store, card.id);
  const { ranges, pages } = useMemo(() => factsIn(now.body, card.claims), [now.body, card.claims]);
  const edit = (patch) => store.edit(card.id, patch);
  const flush = () => store.flush(card.id);
  const words = wordCount(now.body);
  const bad = !validEmail(now.email);
  const found = card.email_verified && now.email.trim().toLowerCase() === String(card.email || "").toLowerCase();
  const from = found ? domainOf(card.email_source_url) : "";
  const look = card.profile_url || card.email_source_url || "";
  return (
    <>
      <div data-panel-scroll style={scroller}>
        <Who card={card} titleRef={titleRef} />
        <div style={rows}>
          <div style={row}>
            <label htmlFor={`${uid}-to`} style={term}>To</label>
            <OneLine id={`${uid}-to`} value={now.email} ask={bad} weight={600} join="" inputMode="email" autoComplete="off" autoCapitalize="none" autoCorrect="off"
              spellCheck={false} maxLength={254} onChange={(email) => edit({ email })} onBlur={flush}
              placeholder="Paste one you trust" aria-invalid={(!!now.email.trim() && bad) || undefined} aria-describedby={`${uid}-from`} />
            <div id={`${uid}-from`} style={{ gridColumn: 2, padding: "0 10px" }}>
              {bad ? (
                <p style={{ ...small, color: AMBER_TEXT }}>
                  {now.email.trim() ? `${addressLabel(now.email)}.` : "No address found. Add one and this email can go too."}
                </p>
              ) : from && <p style={{ ...small, fontWeight: 500, marginTop: -6 }}>Found on {from}</p>}
            </div>
            {bad && look && <SourceLink url={look} style={{ gridColumn: 2, justifySelf: "start", margin: "0 10px", fontSize: "0.95rem" }}>Look on their page</SourceLink>}
          </div>
          <div style={row}>
            <label htmlFor={`${uid}-subject`} style={term}>Subject</label>
            <OneLine id={`${uid}-subject`} value={now.subject} ask={!now.subject.trim()} weight={700} spellCheck maxLength={SEND_SUBJECT_CHARS}
              onChange={(subject) => edit({ subject })} onBlur={flush} />
          </div>
        </div>
        <Notes flags={check.flags} problems={check.problems} style={noteBox} />
        <label htmlFor={`${uid}-body`} style={SR_ONLY}>Email</label>
        <Letter id={`${uid}-body`} value={now.body} ranges={ranges} onChange={(body) => edit({ body })} onBlur={flush} describedBy={`${uid}-count`} />
        {ranges.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <p style={small}>
              <mark style={{ background: lighten(ink.accent, 0.72), color: TEXT, borderRadius: 3, padding: "1px 3px",
                boxShadow: `inset 0 -2px 0 ${readableOn(ink.accent, lighten(ink.accent, 0.72), 3)}` }}>Marked</mark>
              {" "}is what Beaker read about them.
            </p>
            {pages.slice(0, 3).map((url) => (
              <SourceLink key={url} url={url} style={{ display: "flex", width: "fit-content", fontSize: "0.95rem" }}>See it on {domainOf(url)}</SourceLink>
            ))}
          </div>
        )}
        <button type="button" className={FOCUS_CLASS} onClick={() => onFull(card)} style={{ ...textButton, marginLeft: -10, marginTop: ranges.length ? 0 : 10, color: ink.text }}>
          All sources and rewrites<span style={SR_ONLY}> for {card.name}</span><ArrowGlyph size={14} />
        </button>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0 12px", padding: "8px 20px", borderTop: `1px solid ${BORDER}`, minHeight: 44,
        boxSizing: "border-box" }}>
        <span style={{ flex: "1 1 160px", minWidth: 0 }}>
          <SaveLine save={save} error={error} restored={restored} onRetry={gone ? null : flush} idle="You can change any of it here." />
        </span>
        <span id={`${uid}-count`} style={{ ...small, fontSize: "0.93rem", fontWeight: 700, fontVariantNumeric: "tabular-nums",
          color: words > MAX_WORDS ? AMBER_TEXT : TEXT_MUTED }}>
          {words} / {MAX_WORDS} words
        </span>
      </div>
    </>
  );
}

function FollowUp({ card, check, writing, failed, replied, titleRef, onFull, onReplied, onUndoReplied }) {
  const ink = useAgentInk();
  const gap = followGap(check, writing, failed);
  const busy = replied === "saving";
  return (
    <div data-panel-scroll style={scroller}>
      <Who card={card} titleRef={titleRef} />
      <dl style={rows}>
        <div style={row}><dt style={term}>To</dt><dd style={{ ...line, fontWeight: 600, color: TEXT }}>{card.email || "No address on the card"}</dd></div>
        {card.subject?.trim() && (
          <div style={row}><dt style={term}>Thread</dt><dd style={{ ...line, fontWeight: 700, color: TEXT, lineHeight: 1.4 }}>{card.subject.trim()}</dd></div>
        )}
      </dl>
      <Notes flags={check.flags} problems={check.problems} style={noteBox} />
      <p style={{ ...line, fontSize: "1rem", lineHeight: 1.6, whiteSpace: "pre-wrap", fontWeight: gap ? 600 : 500,
        color: !gap ? TEXT : writing && check.state === "missing" ? TEXT_MUTED : AMBER_TEXT }}>
        {gap || card.followup_body.trim()}
      </p>
      <p style={{ ...small, marginTop: 16 }}>{sentLine(card)}.</p>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 10px", marginTop: 12 }}>
        <Button kind="secondary" aria-disabled={busy || undefined} onClick={() => { if (!busy) (replied ? onUndoReplied : onReplied)(card); }}>
          {busy ? "Saving..." : replied ? "Undo" : "They replied"}
        </Button>
        {replied === "done" && <PasteLink card={card} style={{ marginLeft: 0, fontSize: "0.97rem" }} />}
        <button type="button" className={FOCUS_CLASS} onClick={() => onFull(card)} style={{ ...textButton, color: ink.text }}>
          {check.state === "edited" ? "Open your version" : "Change it on its page"}<ArrowGlyph size={14} />
        </button>
      </div>
    </div>
  );
}

/**
 * kind: "first" | "followup". card: the open one. place: { at, of } in the
 * list. prev / next: ids, or null at an end. modal: the full sheet (a phone, a
 * narrow window), else beside the list at `width`. focusTitle: counts up each
 * time the student opens an email, which puts focus on its name. out /
 * replied: whether this one is out of the send. follow: what FollowUp needs.
 */
export default function EmailPanel({ kind, card, store, place, prev, next, modal, width, focusTitle, out, replied, follow,
  onStep, onClose, onFull, onOut, onBack, onReplied, onUndoReplied }) {
  const ink = useAgentInk();
  const reduce = useReducedMotion();
  const box = useRef(null);
  const title = useRef(null);
  const gone = out || !!replied;

  useEffect(() => { if (focusTitle) title.current?.focus({ preventScroll: true }); }, [focusTitle]);
  // On to the next one: from its top, and with focus on its name when what
  // held it (the last one's name, or a field) went with the last one.
  useEffect(() => {
    const el = box.current?.querySelector("[data-panel-scroll]");
    if (el) el.scrollTop = 0;
    if (!document.activeElement || document.activeElement === document.body) title.current?.focus({ preventScroll: true });
  }, [card.id]);

  // As a full sheet the page behind it stays put.
  useEffect(() => {
    if (!modal) return undefined;
    const html = document.documentElement;
    const before = html.style.overflow;
    html.style.overflow = "hidden";
    return () => { html.style.overflow = before; };
  }, [modal]);

  const onKeyDown = (e) => {
    if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !e.altKey && !e.metaKey && !e.ctrlKey && !e.target.closest("input, textarea")) {
      e.preventDefault();
      onStep(e.key === "ArrowDown" ? next : prev);
      return;
    }
    if (!modal || e.key !== "Tab") return;
    const items = [...box.current.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null);
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  const step = (id, up, label) => (
    <button type="button" className={FOCUS_CLASS} aria-label={label} title={`${label} (${up ? "up" : "down"} arrow)`} aria-disabled={!id || undefined}
      onClick={() => onStep(id)} style={{ ...iconButton, color: ink.text, opacity: id ? 1 : 0.4, cursor: id ? "pointer" : "default" }}>
      <ChevronGlyph size={20} up={up} />
    </button>
  );

  const panel = (
    <motion.aside ref={box} id="oa-open-email" {...(modal ? { role: "dialog", "aria-modal": true } : null)} aria-label={`The email to ${card.name}`}
      tabIndex={-1} onKeyDown={onKeyDown} initial={reduce ? false : modal ? { y: 24, opacity: 0 } : { x: 20, opacity: 0 }} animate={{ x: 0, y: 0, opacity: 1 }}
      transition={{ duration: reduce ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
      style={{ position: "fixed", top: 0, right: 0, bottom: 0, zIndex: modal ? 301 : 25, width: modal ? "min(600px, 100%)" : width, boxSizing: "border-box",
        outline: "none", background: WHITE, borderLeft: `1px solid ${BORDER}`, boxShadow: "-18px 0 40px -24px rgba(20,20,19,0.35)", display: "flex",
        flexDirection: "column", fontFamily: SANS, color: TEXT, paddingBottom: "env(safe-area-inset-bottom, 0px)", ...ringVar(ink) }}>
      <div style={{ display: "flex", alignItems: "center", gap: 2, padding: "8px 8px 8px 20px", borderBottom: `1px solid ${BORDER}` }}>
        <p role="status" style={{ ...small, flex: "1 1 auto", minWidth: 0, fontVariantNumeric: "tabular-nums" }}>
          <strong style={{ color: TEXT_MID }}>{place.at}</strong> of <strong style={{ color: TEXT_MID }}>{place.of}</strong>
          <span style={SR_ONLY}>, {card.name}</span>
        </p>
        {!replied && (
          <button type="button" className={`${FOCUS_CLASS} ${out ? "" : "ui-remove"}`} onClick={() => (out ? onBack : onOut)(card)}
            style={{ ...textButton, ...(out ? { color: ink.text } : null) }}>
            {out ? "Put back" : "Leave out"}<span style={SR_ONLY}> {card.name}</span>
          </button>
        )}
        {step(prev, true, "Previous email")}
        {step(next, false, "Next email")}
        <button type="button" className={FOCUS_CLASS} aria-label="Close this email" onClick={onClose} style={{ ...iconButton, color: ink.text }}>
          <Glyph kind="close" size={19} />
        </button>
      </div>
      {gone && (
        <p style={{ ...line, padding: "8px 20px", background: SURFACE, borderBottom: `1px solid ${BORDER}`, fontSize: "0.95rem", fontWeight: 700, color: TEXT_MID }}>
          {replied ? "They replied, so this one won't go." : "Left out of this send. It stays on your board."}
        </p>
      )}
      {kind === "followup"
        ? <FollowUp key={card.id} card={card} {...follow} replied={replied} titleRef={title} onFull={onFull} onReplied={onReplied} onUndoReplied={onUndoReplied} />
        : <FirstEmail key={card.id} card={card} store={store} titleRef={title} onFull={onFull} />}
    </motion.aside>
  );
  if (!modal) return panel;
  return (
    <>
      <div aria-hidden="true" onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 300, background: "rgba(20,20,19,0.45)" }} />
      {panel}
    </>
  );
}
