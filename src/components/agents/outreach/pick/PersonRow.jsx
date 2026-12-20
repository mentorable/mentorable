import { memo } from "react";
import { Glyph } from "../../Icons.jsx";
import { BORDER, RADIUS, SANS, TEXT, TEXT_MID, TEXT_MUTED, WHITE, useAgentInk } from "../../agentUi.js";
import { Tag } from "../../../ui/kit.jsx";
import { CHOICE_CLASS, SR_ONLY, SourceLink, domainOf } from "../flowUi.jsx";
import Tick from "./Tick.jsx";
import { sameOrg } from "./places.js";

// One person (or the organization itself) inside a place: the tick, who they
// are, why they are here and the page Beaker found them on. The whole row is
// the tick's label; the link and the person or inbox choice sit above it.

const str = (v) => (typeof v === "string" ? v.trim() : "");

/** The choice Beaker suggests: "inbox" only where it said so. */
export const suggested = (c) => (c?.suggest === "inbox" ? "inbox" : "person");
/** Organisations, and anyone Beaker suggests reaching through an inbox, get the toggle. */
export const hasToggle = (c) => c?.kind === "org" || c?.suggest === "inbox";

export const OFF_BG = "#efeeec";   // someone left out: greyed, with an empty box
const ABOVE = { position: "relative", zIndex: 1 };

const KINDS = [{ key: "person", label: "A person" }, { key: "inbox", label: "Team inbox" }];

function KindToggle({ c, index, who, value, onChange }) {
  const ink = useAgentInk();
  const reasonId = `oa-kind-why-${index}`;
  const reason = str(c.suggest_reason);
  return (
    <fieldset aria-describedby={reason ? reasonId : undefined}
      style={{ ...ABOVE, border: "none", margin: "6px 0 0", padding: 0, minWidth: 0 }}>
      <legend style={SR_ONLY}>Who at {who} gets the email?</legend>
      <div style={{ display: "inline-grid", gridTemplateColumns: "1fr 1fr", gap: 3, padding: 2, maxWidth: "100%",
        border: `1.5px solid ${BORDER}`, borderRadius: RADIUS.control, background: WHITE, boxSizing: "border-box" }}>
        {KINDS.map((o) => {
          const on = value === o.key;
          return (
            <label key={o.key} className={CHOICE_CLASS}
              style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 44, minWidth: 0,
                padding: "2px 10px", boxSizing: "border-box", borderRadius: RADIUS.control - 3, cursor: "pointer",
                background: on ? ink.soft : "transparent", color: on ? ink.onSoft : TEXT_MUTED, fontFamily: SANS,
                fontWeight: on ? 800 : 600, fontSize: "0.95rem", textAlign: "center" }}>
              <input id={`oa-kind-${index}-${o.key}`} type="radio" name={`oa-kind-${index}`} value={o.key} checked={on}
                onChange={() => onChange(index, o.key)} style={SR_ONLY} />
              {o.label}
            </label>
          );
        })}
      </div>
      {reason && (
        <p id={reasonId} style={{ margin: "4px 0 0", fontFamily: SANS, fontSize: "0.93rem", color: TEXT_MUTED, lineHeight: 1.45 }}>
          Beaker suggests {suggested(c) === "inbox" ? "the team inbox" : "a person"}. {reason}
        </p>
      )}
    </fieldset>
  );
}

/** Someone who already has a draft: a check that is not a control. */
export function DraftedMark() {
  const ink = useAgentInk();
  return (
    <span aria-hidden="true" style={{ display: "flex", width: 22, height: 22, flexShrink: 0, borderRadius: 6, alignItems: "center",
      justifyContent: "center", background: ink.soft, color: ink.onSoft }}>
      <Glyph kind="check" size={16} />
    </span>
  );
}

/**
 * place: the block this row is in. alone: they are its only person, so the
 * row carries the place's name and is the whole block. unitShown: their
 * department is already the heading above. limitShown: so is its limit.
 * full: how many of their department are already picked, when that is all it
 * may have and this person is not one of them; 0 otherwise.
 */
const PersonRow = memo(function PersonRow({
  p, place, alone, unitShown, limitShown, ticked, drafted, full, choice, onTick, onChoice, locked,
}) {
  const ink = useAgentInk();
  const { c, index, heading } = p;
  const out = !drafted && !locked && !ticked && full > 0;
  const off = locked || out;
  const id = (part) => `oa-pick-${part}-${index}`;
  const boxId = `oa-pick-${index}`;
  const why = str(c.why);
  const site = domainOf(c.source_url);
  const isPlace = p.isOrg && sameOrg(heading, place.name);
  const role = [p.isOrg ? "Organization" : str(c.title), unitShown ? "" : p.unit,
    p.org && p.org !== heading && !sameOrg(p.org, place.name) ? p.org : ""]
    .filter((s, i, all) => s && !all.slice(0, i).some((b) => b.toLowerCase().includes(s.toLowerCase()))).join(", ");
  const named = !(alone && isPlace);

  return (
    <li style={{ listStyle: "none", position: "relative", display: "flex", alignItems: "flex-start", gap: 11, minWidth: 0,
      minHeight: 44, boxSizing: "border-box", padding: alone ? "12px 14px 13px" : "8px 14px 9px", fontFamily: SANS,
      background: ticked || drafted ? "transparent" : OFF_BG }}>
      {drafted ? <DraftedMark /> : (
        <>
          <label htmlFor={boxId} style={{ position: "absolute", inset: 0, cursor: off ? "not-allowed" : "pointer" }} />
          <Tick id={boxId} checked={ticked} disabled={off} onChange={(e) => onTick(index, e.target.checked)}
            aria-labelledby={[named && id("name"), alone && id("place"), role && id("role")].filter(Boolean).join(" ")}
            aria-describedby={[why && id("why"), out && id("off")].filter(Boolean).join(" ") || undefined} />
        </>
      )}
      <div style={{ minWidth: 0, flex: 1, overflowWrap: "anywhere" }}>
        {alone && (
          <h4 id={id("place")} style={{ margin: "0 0 3px", fontSize: "1.05rem", fontWeight: 800, color: TEXT, lineHeight: 1.25 }}>
            {place.name}
          </h4>
        )}
        {(named || role || drafted) && (
          <p style={{ margin: 0, fontSize: "0.93rem", lineHeight: 1.35, color: TEXT_MUTED, fontWeight: 600 }}>
            {named && <span id={id("name")} style={{ fontSize: "1rem", fontWeight: alone ? 700 : 800, color: TEXT }}>{heading}</span>}
            {named && role && " "}
            {role && <span id={id("role")}>{role}</span>}
            {drafted && <>{" "}<Tag style={{ padding: "0 9px" }}>Drafted</Tag></>}
          </p>
        )}
        {(why || site) && (
          <p style={{ margin: "1px 0 0", fontSize: "0.95rem", color: TEXT_MID, lineHeight: 1.45 }}>
            <span id={id("why")}>{why}</span>{why && " "}
            {/* In the text's own colour with the accent under it, since one
                repeats on every row. The padding makes a 44px target without a taller line. */}
            {site && (
              <SourceLink url={c.source_url} inline
                style={{ ...ABOVE, fontSize: "0.93rem", fontWeight: 600, color: TEXT_MUTED, padding: "14px 6px", margin: "0 -6px",
                  textDecorationColor: ink.ring }}>
                {site}<span style={SR_ONLY}>, where Beaker found {heading}</span>
              </SourceLink>
            )}
          </p>
        )}
        {out && (
          <p id={id("off")} style={limitShown ? SR_ONLY : { margin: "2px 0 0", fontSize: "0.93rem", fontWeight: 700, color: TEXT_MID,
            lineHeight: 1.45 }}>
            {full} already picked {p.unit ? "in this department" : p.shared ? `from ${site}` : "at this organization"}
          </p>
        )}
        {ticked && !locked && hasToggle(c) && (
          <KindToggle c={c} index={index} who={heading} value={choice} onChange={onChoice} />
        )}
      </div>
    </li>
  );
});

export default PersonRow;
