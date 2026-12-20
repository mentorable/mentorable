import { useState } from "react";
import { BORDER, FOCUS_CLASS, RADIUS, SANS, SURFACE, TEXT, TEXT_MID, TEXT_MUTED, WHITE } from "../../agentUi.js";
import { SR_ONLY } from "../flowUi.jsx";
import Fold from "./Fold.jsx";
import PersonRow, { DraftedMark, suggested } from "./PersonRow.jsx";
import Tick from "./Tick.jsx";
import { placeState } from "./places.js";

// One place: its name with one tick for everyone there, and its people by
// department. A place with one person is just that person's row, with the
// place's name on it. On a phone the block folds, and then the header opens
// it while the box alone ticks, so opening a place never drops it.

function countLine({ total, on, drafted, locked }) {
  if (drafted === total) return "All drafted";
  if (locked) return drafted ? `${total} people, ${drafted} drafted` : `${total} people`;
  return `${on} of ${total} picked${drafted ? `, ${drafted} drafted` : ""}`;
}

export default function PlaceBlock({
  place, ticked, drafted, per, perDepartment, choices, prefer, locked, folds, startOpen, onTick, onPlace, onChoice,
}) {
  const [open, setOpen] = useState(startOpen);
  const { name, people, groups, at } = place;
  const base = `oa-place-${at}`;

  const row = (p, more) => {
    const n = per.get(p.dept) || 0;
    return (
      <PersonRow key={p.index} p={p} place={place} ticked={!locked && ticked.has(p.index)} drafted={drafted.has(p.index)}
        full={n >= perDepartment ? n : 0} choice={choices[p.index] || prefer || suggested(p.c)}
        onTick={onTick} onChoice={onChoice} locked={locked} {...more} />
    );
  };
  const shell = { background: WHITE, border: `1px solid ${BORDER}`, borderRadius: RADIUS.card, overflow: "hidden", minWidth: 0,
    boxSizing: "border-box", fontFamily: SANS };
  const list = { margin: 0, padding: 0 };

  if (people.length === 1) return <ul style={{ ...list, ...shell }}>{row(people[0], { alone: true })}</ul>;

  const { on, drafted: done, state } = placeState(place, { ticked, drafted, per, perDepartment });
  const total = people.length;
  const capped = !locked && groups.some((g) => g.people.length > perDepartment);
  const headed = groups.length > 1 || total > 2;
  const shown = !folds || open;
  const tick = done === total ? <DraftedMark /> : (
    <Tick id={`${base}-box`} checked={!locked && state === "all"} mixed={!locked && state === "some"}
      disabled={locked || state === "shut"} aria-label={`Pick everyone at ${name}`}
      aria-describedby={`${base}-count${capped ? ` ${base}-cap` : ""}`} onChange={() => onPlace(place)} />
  );
  const tickable = done !== total && !locked && state !== "shut";

  return (
    <div role="group" aria-labelledby={`${base}-name`} style={shell}>
      <div style={{ position: "relative", display: "flex", alignItems: "center", gap: folds ? 0 : 11, minHeight: 60,
        padding: folds ? "8px 14px 8px 3px" : "9px 14px", boxSizing: "border-box", background: shown ? SURFACE : WHITE,
        borderBottom: shown ? `1px solid ${BORDER}` : "none" }}>
        {folds ? (
          <label htmlFor={tickable ? `${base}-box` : undefined}
            style={{ position: "relative", zIndex: 1, width: 44, height: 44, flexShrink: 0, display: "flex", alignItems: "center",
              justifyContent: "center", cursor: tickable ? "pointer" : "default" }}>
            {tick}
          </label>
        ) : (
          <>
            {tickable && <label htmlFor={`${base}-box`} style={{ position: "absolute", inset: 0, cursor: "pointer" }} />}
            {tick}
          </>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <h4 id={`${base}-name`} style={{ margin: 0, fontSize: "1.05rem", fontWeight: 800, color: TEXT, lineHeight: 1.25,
            overflowWrap: "anywhere" }}>
            {folds ? (
              <button type="button" className={FOCUS_CLASS} aria-expanded={open} aria-controls={open ? `${base}-people` : undefined}
                onClick={() => setOpen((v) => !v)}
                style={{ border: "none", background: "none", padding: 0, margin: 0, font: "inherit", color: "inherit",
                  textAlign: "left", cursor: "pointer", overflowWrap: "anywhere", borderRadius: 4 }}>
                {name}
                <span aria-hidden="true" style={{ position: "absolute", inset: 0 }} />
              </button>
            ) : name}
          </h4>
          <p id={`${base}-count`} style={{ margin: 0, fontSize: "0.93rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.4,
            fontVariantNumeric: "tabular-nums" }}>
            {countLine({ total, on, drafted: done, locked })}
          </p>
          {capped && <span id={`${base}-cap`} style={SR_ONLY}>At most {perDepartment} in one department.</span>}
        </div>
        {folds && <Fold open={open} />}
      </div>
      {shown && (
        <div id={`${base}-people`}>
          {groups.map((g, i) => {
            const over = !locked && g.people.length > perDepartment;
            const n = per.get(g.key) || 0;
            const label = g.unit || (groups.length > 1 ? "No department listed" : "");
            const line = headed && (label || over);
            return (
              <div key={g.key}>
                {line && (
                  <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: "0 10px",
                    padding: "10px 14px 1px", fontSize: "0.93rem", lineHeight: 1.4 }}>
                    <h5 id={`${base}-g${i}`} style={{ margin: 0, fontSize: "inherit", fontWeight: 800, color: TEXT_MID, minWidth: 0,
                      overflowWrap: "anywhere" }}>{label || "People here"}</h5>
                    {over && (
                      <span style={{ fontWeight: 600, color: TEXT_MUTED }}>
                        {n >= perDepartment ? `${n} picked, the limit` : `Up to ${perDepartment}`}
                      </span>
                    )}
                  </div>
                )}
                <ul aria-labelledby={line ? `${base}-g${i}` : `${base}-name`} style={list}>
                  {g.people.map((p) => row(p, { unitShown: !!line && !!g.unit, limitShown: !!line && over }))}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
