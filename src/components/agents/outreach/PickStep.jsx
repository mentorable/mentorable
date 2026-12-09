import { useMemo, useState } from "react";
import { ArrowGlyph, Glyph } from "../Icons.jsx";
import { MascotSays } from "../SpeechBubble.jsx";
import { BG, BORDER, RADIUS, SANS, TEXT, TEXT_MID, TEXT_MUTED, WHITE, useAgentInk } from "../agentUi.js";
import { Tag } from "../../ui/kit.jsx";
import { Button, CHOICE_CLASS, SR_ONLY, SourceLink, domainOf } from "./flowUi.jsx";
import { BLOCK_COPY, PICK_MAX } from "./options.js";
import { useIsMobile } from "../../../hooks/useIsMobile.js";

// The pick: the 10 to 15 people (or organisations) a find turned up, each on
// the page a search really returned, so the student can check it before
// ticking. Ticking costs nothing; only "Write N emails" (after the details)
// spends drafts, one per pick. For an organisation the student chooses
// between a person there and the team inbox, with Beaker's suggestion
// preselected and its one-line reason shown. Anyone already drafted from this
// list stays visible but cannot be picked again.

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const SAYS = (n) => (n === 1
  ? "I found one that fits. Tick it if you'd like to write to them, and I'll draft it next."
  : `I found ${n} that fit. Tick the ones you'd like to write to, and I'll draft them all at once.`);

/** The choice Beaker suggests for a card: "inbox" only where it said so. */
const suggested = (c) => (c?.suggest === "inbox" ? "inbox" : "person");
/** Organisations, and anyone Beaker suggests reaching through an inbox, get the toggle. */
const hasToggle = (c) => c?.kind === "org" || c?.suggest === "inbox";

const str = (v) => (typeof v === "string" ? v.trim() : "");
const indexOf = (c, i) => (Number.isInteger(c?.index) ? c.index : i);

/** The indexes this find already has a draft for (from find.cards). */
function draftedOf(find) {
  const out = new Set();
  const cards = find?.cards && typeof find.cards === "object" ? find.cards : {};
  for (const [k, v] of Object.entries(cards)) {
    if (v && (v.status === "drafted" || v.contact_id)) out.add(Number(k));
  }
  return out;
}

function KindToggle({ c, index, value, onChange }) {
  const ink = useAgentInk();
  const name = `oa-kind-${index}`;
  const reasonId = `oa-kind-why-${index}`;
  const reason = str(c.suggest_reason);
  const options = [
    { key: "person", label: "A person" },
    { key: "inbox", label: "Team inbox" },
  ];
  return (
    <fieldset aria-describedby={reason ? reasonId : undefined}
      style={{ border: "none", margin: 0, padding: 0, minWidth: 0 }}>
      <legend style={{ padding: 0, marginBottom: 6, fontFamily: SANS, fontWeight: 700, fontSize: "0.95rem", color: TEXT_MID }}>
        Write to
      </legend>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
        {options.map((o) => {
          const on = value === o.key;
          const mine = suggested(c) === o.key;
          return (
            <label key={o.key} className={CHOICE_CLASS}
              style={{ display: "flex", flexDirection: "column", justifyContent: "center", gap: 1, minHeight: 44,
                padding: "6px 10px", boxSizing: "border-box", borderRadius: RADIUS.control, cursor: "pointer", minWidth: 0,
                background: on ? ink.softer : WHITE, border: `2px solid ${on ? ink.ring : BORDER}`, fontFamily: SANS }}>
              <input type="radio" name={name} value={o.key} checked={on} onChange={() => onChange(o.key)} style={SR_ONLY} />
              <span style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 800, fontSize: "0.98rem", color: TEXT }}>
                {on && <span aria-hidden="true" style={{ display: "flex", color: ink.text }}><Glyph kind="check" size={16} /></span>}
                {o.label}
              </span>
              {mine && (
                <span style={{ fontSize: "0.9rem", fontWeight: 600, color: TEXT_MUTED }}>Beaker suggests</span>
              )}
            </label>
          );
        })}
      </div>
      {reason && (
        <p id={reasonId} style={{ margin: "6px 0 0", fontFamily: SANS, fontSize: "0.93rem", color: TEXT_MUTED, lineHeight: 1.5 }}>
          {reason}
        </p>
      )}
    </fieldset>
  );
}

function Candidate({ c, index, ticked, drafted, choice, onTick, onChoice, locked = false }) {
  const ink = useAgentInk();
  const org = c.kind === "org";
  const name = str(c.name);
  const heading = name || str(c.organization) || domainOf(c.source_url) || "This organization";
  const role = [str(c.title), name ? str(c.organization) : ""].filter(Boolean).join(", ");
  const boxId = `oa-pick-${index}`;
  const whyId = `oa-pick-why-${index}`;
  const why = str(c.why);
  const source = c.source_url ? (str(c.source_title) ? `${str(c.source_title)} (${domainOf(c.source_url)})` : domainOf(c.source_url)) : "";

  return (
    <li style={{ listStyle: "none", background: WHITE, borderRadius: RADIUS.card, minWidth: 0,
      border: `2px solid ${ticked ? ink.ring : BORDER}`, padding: "10px 14px 12px", display: "flex",
      flexDirection: "column", gap: 8, boxSizing: "border-box" }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8, minWidth: 0 }}>
        {drafted ? (
          <div style={{ display: "flex", alignItems: "flex-start", gap: 12, flex: 1, minWidth: 0, minHeight: 44, paddingTop: 6 }}>
            <span aria-hidden="true" style={{ display: "flex", width: 24, height: 24, flexShrink: 0, borderRadius: 6,
              alignItems: "center", justifyContent: "center", background: ink.soft, color: ink.onSoft }}>
              <Glyph kind="check" size={16} />
            </span>
            <span style={{ minWidth: 0 }}>
              <span style={{ display: "block", fontFamily: SANS, fontWeight: 800, fontSize: "1.1rem", color: TEXT,
                lineHeight: 1.3, overflowWrap: "anywhere" }}>{heading}</span>
              {role && (
                <span style={{ display: "block", marginTop: 2, fontFamily: SANS, fontWeight: 600, fontSize: "0.95rem",
                  color: TEXT_MUTED, lineHeight: 1.45, overflowWrap: "anywhere" }}>{role}</span>
              )}
            </span>
          </div>
        ) : (
          <label htmlFor={boxId} className={CHOICE_CLASS}
            style={{ display: "flex", alignItems: "flex-start", gap: 12, flex: 1, minWidth: 0, minHeight: 44,
              cursor: locked ? "not-allowed" : "pointer",
              borderRadius: RADIUS.control, padding: "6px 4px", margin: "0 -4px" }}>
            <input id={boxId} type="checkbox" checked={ticked} disabled={locked}
              onChange={(e) => onTick(index, e.target.checked)}
              aria-describedby={why ? whyId : undefined}
              style={{ width: 22, height: 22, margin: "2px 0 0", flexShrink: 0, accentColor: ink.button.bg,
                cursor: locked ? "not-allowed" : "pointer" }} />
            <span style={{ minWidth: 0 }}>
              <span style={{ display: "block", fontFamily: SANS, fontWeight: 800, fontSize: "1.1rem", color: TEXT,
                lineHeight: 1.3, overflowWrap: "anywhere" }}>{heading}</span>
              {role && (
                <span style={{ display: "block", marginTop: 2, fontFamily: SANS, fontWeight: 600, fontSize: "0.95rem",
                  color: TEXT_MUTED, lineHeight: 1.45, overflowWrap: "anywhere" }}>{role}</span>
              )}
            </span>
          </label>
        )}
        {(org || drafted) && (
          <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4, flexShrink: 0, paddingTop: 8 }}>
            {drafted && <Tag>Drafted</Tag>}
            {org && <Tag>Organization</Tag>}
          </span>
        )}
      </div>

      {why && (
        <p id={whyId} style={{ margin: 0, fontFamily: SANS, fontSize: "1rem", color: TEXT_MID, lineHeight: 1.55 }}>{why}</p>
      )}

      {!drafted && !locked && hasToggle(c) && <KindToggle c={c} index={index} value={choice} onChange={(v) => onChoice(index, v)} />}

      {c.source_url && (
        <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.95rem", color: TEXT_MUTED, lineHeight: 1.5, overflowWrap: "anywhere" }}>
          Source: <SourceLink url={c.source_url}>{source}</SourceLink>
        </p>
      )}
    </li>
  );
}

/**
 * find: the find as getFind gives it ({ goal, candidates, cards }).
 * draftsLeft: drafts the student has left (a number), or null when unknown.
 * onContinue(picks): picks are [{ index, choice: "person" | "inbox" }], in
 * list order. initialPicks: the picks to start from (coming back from the
 * details). onBack: "Change my goal". prefer: "person" or "inbox" from the
 * question card, the default for every card with the toggle; null keeps
 * Beaker's suggestion for each ("Beaker suggests" always marks Beaker's own).
 */
export default function PickStep({ find, draftsLeft = null, onContinue, onBack, initialPicks, busy = false, prefer = null }) {
  const isMobile = useIsMobile();
  const candidates = useMemo(() => (Array.isArray(find?.candidates) ? find.candidates : [])
    .filter((c) => c && typeof c === "object"), [find]);
  const drafted = useMemo(() => draftedOf(find), [find]);
  const open = useMemo(() => candidates.map((c, i) => indexOf(c, i)).filter((i) => !drafted.has(i)), [candidates, drafted]);

  const [ticked, setTicked] = useState(() => new Set(
    (Array.isArray(initialPicks) ? initialPicks : []).map((p) => p.index).filter((i) => open.includes(i)),
  ));
  const [choices, setChoices] = useState(() => {
    const out = {};
    for (const p of Array.isArray(initialPicks) ? initialPicks : []) {
      if (p && (p.choice === "inbox" || p.choice === "person")) out[p.index] = p.choice;
    }
    return out;
  });

  const left = Number.isFinite(draftsLeft) ? Math.max(0, draftsLeft) : null;
  // With no drafts left nothing on this list can be written to, so the list
  // is shown for reference only: no ticking, no select-all, Beaker says why.
  const none = left === 0;
  const limit = Math.min(PICK_MAX, left === null ? PICK_MAX : left);
  const n = none ? 0 : ticked.size;
  const choiceOf = (c, i) => choices[i] || (prefer === "person" || prefer === "inbox" ? prefer : suggested(c));

  const reason = none ? BLOCK_COPY.drafts.short
    : n === 0 ? "Tick at least one to write to."
    : left !== null && n > left ? `You have ${plural(left, "draft", "drafts")} left, so untick ${n - left}.`
    : n > PICK_MAX ? `Beaker writes up to ${PICK_MAX} at a time, so untick ${n - PICK_MAX}.`
    : null;

  const firstOpen = open.slice(0, limit);
  const allOn = firstOpen.length > 0 && n >= firstOpen.length && firstOpen.every((i) => ticked.has(i));

  const onTick = (index, on) => setTicked((prev) => {
    const next = new Set(prev);
    if (on) next.add(index); else next.delete(index);
    return next;
  });
  const onChoice = (index, value) => setChoices((prev) => ({ ...prev, [index]: value }));
  const toggleAll = () => setTicked(allOn ? new Set() : new Set(firstOpen));

  const submit = (e) => {
    e.preventDefault();
    if (reason || busy) return;
    const picks = candidates
      .map((c, i) => ({ c, index: indexOf(c, i) }))
      .filter(({ index }) => ticked.has(index))
      .map(({ c, index }) => ({ index, choice: hasToggle(c) ? choiceOf(c, index) : "person" }));
    onContinue(picks);
  };

  const count = `${n} picked${left !== null ? `, ${plural(left, "draft", "drafts")} left` : ""}`;
  const allLabel = allOn ? "Clear all" : open.length > limit && limit > 0 ? `Select the first ${limit}` : "Select all";

  return (
    <form onSubmit={submit} noValidate style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <MascotSays state={none ? "idle" : "delivering"} size={80} layout="auto">
        {none ? BLOCK_COPY.drafts.line : SAYS(candidates.length)}
      </MascotSays>
      {str(find?.goal) && (
        <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.98rem", color: TEXT_MUTED, lineHeight: 1.5, overflowWrap: "anywhere" }}>
          Your goal: <span style={{ color: TEXT, fontWeight: 600 }}>{str(find.goal)}</span>
        </p>
      )}
      <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.98rem", color: TEXT_MID, lineHeight: 1.55 }}>
        Open a source to check it's the right fit. For an organization you can write to a person there or its team
        inbox. Beaker only uses an address published on their own pages, and if your choice has none, it tries the other.
      </p>

      {!none && (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <Button kind="secondary" onClick={toggleAll} disabled={busy || (!allOn && firstOpen.length === 0)}>{allLabel}</Button>
          <span style={{ fontFamily: SANS, fontSize: "0.95rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.5 }}>
            Up to {PICK_MAX} at a time.
          </span>
        </div>
      )}

      {candidates.length === 0 ? (
        <p style={{ margin: 0, fontFamily: SANS, fontSize: "1rem", color: TEXT_MID }}>There is no one on this list.</p>
      ) : (
        <ul aria-label="People who fit your goal"
          style={{ margin: 0, padding: 0, display: "grid", gap: 12,
            gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 300px), 1fr))" }}>
          {candidates.map((c, i) => {
            const index = indexOf(c, i);
            return (
              <Candidate key={index} c={c} index={index} ticked={!none && ticked.has(index)} drafted={drafted.has(index)}
                choice={choiceOf(c, index)} onTick={onTick} onChoice={onChoice} locked={none} />
            );
          })}
        </ul>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 14px", padding: "12px 0",
        ...(isMobile ? {} : { position: "sticky", bottom: 0, background: BG, borderTop: `1px solid ${BORDER}`, zIndex: 2 }) }}>
        <Button kind="primary" type="submit" disabled={!!reason} busy={busy}
          aria-describedby="oa-pick-count oa-pick-why" style={{ minWidth: 180 }}>
          {n > 0 ? `Write ${plural(n, "email", "emails")}` : "Write emails"}
          {!busy && <ArrowGlyph size={16} />}
        </Button>
        <div style={{ flex: "1 1 200px", minWidth: 0, fontFamily: SANS, lineHeight: 1.5 }}>
          <p id="oa-pick-count" aria-live="polite" style={{ margin: 0, fontSize: "1rem", fontWeight: 700, color: TEXT,
            fontVariantNumeric: "tabular-nums" }}>
            {count}
          </p>
          <p id="oa-pick-why" style={{ margin: 0, fontSize: "0.95rem", fontWeight: 600, color: TEXT_MUTED }}>
            {reason || "Next, choose what to ask for. Nothing is written until then."}
          </p>
        </div>
        {onBack && <Button kind="quiet" onClick={onBack} disabled={busy}>Change my goal</Button>}
      </div>
    </form>
  );
}
