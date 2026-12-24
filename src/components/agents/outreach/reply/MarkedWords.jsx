import { useEffect, useRef, useState } from "react";
import { AMBER_BG, AMBER_EDGE, AMBER_TEXT, BORDER, FOCUS_CLASS, RADIUS, SANS, TEXT, TEXT_MID, WHITE } from "../../agentUi.js";
import { SR_ONLY } from "../flowUi.jsx";

// Their reply in their own words, with each phrase Beaker's screen found
// marked where it stands: an amber wash and underline, and a small amber
// number after it that matches the note below. Nothing here is made from a
// model; the marks are the code screen's offsets (reply.flag_marks, already
// checked and turned into string indexes by toReply).
//
// The number is drawn for the eye only; a screen reader hears "unusual, note
// 1" at the end of the marked words instead. A long reply scrolls inside the
// box (focusable then, so a keyboard can scroll it), opened at the first mark.

const BOX_MAX = 340;

const lit = {
  background: AMBER_BG, color: TEXT, textDecorationLine: "underline", textDecorationColor: AMBER_EDGE,
  textDecorationThickness: 2, textUnderlineOffset: 5, textDecorationSkipInk: "none", padding: "1px 0",
};
const badge = {
  display: "inline-flex", alignItems: "center", justifyContent: "center", width: 20, height: 20, borderRadius: "50%",
  background: AMBER_TEXT, color: WHITE, fontSize: "0.9rem", fontWeight: 800, lineHeight: 1, marginLeft: 3,
  verticalAlign: 3, fontFamily: SANS,
};

/** The body cut into plain and marked pieces. `marks` are in order and do not
 *  overlap (toReply sees to it); anything outside the body is skipped. */
function pieces(body, marks) {
  const out = [];
  let at = 0;
  for (const m of marks) {
    if (!(m.start >= at && m.end > m.start && m.end <= body.length)) continue;
    if (m.start > at) out.push({ text: body.slice(at, m.start) });
    out.push({ text: body.slice(m.start, m.end), kind: m.kind });
    at = m.end;
  }
  if (at < body.length) out.push({ text: body.slice(at) });
  return out;
}

/** A marked phrase, its last word kept on one line with its number. */
function Marked({ text, n }) {
  const cut = Math.max(text.lastIndexOf(" "), text.lastIndexOf("\n")) + 1;
  const head = text.slice(0, cut);
  const tail = text.slice(cut);
  return (
    <mark data-flag-mark="" style={{ background: "transparent", color: "inherit" }}>
      {head && <span style={lit}>{head}</span>}
      <span style={{ whiteSpace: "nowrap" }}>
        <span style={lit}>{tail}</span>
        {n ? <span aria-hidden="true" style={badge}>{n}</span> : null}
      </span>
      <span style={SR_ONLY}>{n ? ` (unusual, note ${n})` : " (unusual)"}</span>
    </mark>
  );
}

/**
 * body: the reply as pasted. marks: [{ kind, start, end }] in string indexes.
 * numberOf: kind -> the note's number. labelId: the id of the line that names
 * the box.
 */
export default function MarkedWords({ body, marks = [], numberOf = {}, labelId }) {
  const box = useRef(null);
  const [scrolls, setScrolls] = useState(false);
  const text = typeof body === "string" ? body : "";
  const parts = pieces(text, Array.isArray(marks) ? marks : []);

  // Focusable only when there is something to scroll, and opened at the first
  // mark when it starts below the fold (no animation: it is where the box opens).
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const measure = () => setScrolls(el.scrollHeight > el.clientHeight + 1);
    measure();
    const first = el.querySelector("[data-flag-mark]");
    if (first && first.offsetTop + first.offsetHeight > el.clientHeight) {
      el.scrollTop = Math.max(0, first.offsetTop - 32);
    }
    if (typeof ResizeObserver === "undefined") return undefined;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [text]);

  return (
    <div ref={box} role="region" aria-labelledby={labelId} tabIndex={scrolls ? 0 : undefined}
      className={scrolls ? FOCUS_CLASS : undefined}
      style={{ position: "relative", margin: "6px 0 0", padding: "12px 16px", background: WHITE,
        border: `1px solid ${BORDER}`, borderRadius: RADIUS.control, maxHeight: BOX_MAX, overflowY: "auto",
        overscrollBehavior: "contain", fontFamily: SANS, fontSize: "1rem", fontWeight: 500, lineHeight: 1.9,
        color: TEXT_MID, whiteSpace: "pre-wrap", overflowWrap: "anywhere", wordBreak: "normal" }}>
      {parts.map((p, i) => (p.kind
        ? <Marked key={i} text={p.text} n={numberOf[p.kind] || 0} />
        : <span key={i}>{p.text}</span>))}
    </div>
  );
}
