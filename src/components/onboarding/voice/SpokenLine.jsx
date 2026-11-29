// "Blue ink fill": the line the advisor is saying right now, ported from the
// picked mock (.claude/mockups/onboarding-options/voice/captions/fill.js).
// The whole line waits in muted grey and ink flows through it with the voice:
// the word being spoken fills in the student's accent from left to right
// (`wordProgress` of its own width), and once the voice moves on it dries to
// ink in about half a second. No word ever changes size or weight; the moving
// front is the emphasis.
//
// Each word is an inline-block whose glyphs are painted by a gradient
// (background-clip: text): its colour up to the edge (--ob-sl-x), grey after.
// Its colour is its wetness (--ob-sl-d: 1 the accent, 0 ink), worked out from
// the word timings and the frame's `t`, so a still frame shows exactly what
// the live call shows at that moment. Paint writes go straight to the DOM;
// React renders only when the line itself (its id or rev) changes.
//
// Reads `sample()` from useSpokenLine.js. See the spec, section 6.

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { SANS, TEXT, TEXT_MUTED, useIntakeInk } from "../intakeTheme.js";
import { hexToRgbString } from "../../../lib/theme.js";
import { LISTENING_LINE } from "./useSpokenLine.js";

const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const FAR = 99999;      // px: a word wholly on one side of the edge
const WAIT_W = 3;       // the waiting bar's width, em
const DRY = 0.5;        // seconds a word takes to dry from the accent to ink

const CSS = `
.ob-sl { font-weight: 500; line-height: 1.28; letter-spacing: -0.018em; color: ${TEXT}; text-wrap: balance;
  -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
.ob-sl-line { display: block; position: relative; }
.ob-sl-w { --ob-sl-x: -${FAR}px; --ob-sl-d: 0; display: inline-block; vertical-align: top;
  color: transparent; -webkit-text-fill-color: transparent; -webkit-background-clip: text; background-clip: text;
  background-image: linear-gradient(90deg,
    color-mix(in srgb, var(--ob-sl-ink) calc(var(--ob-sl-d) * 100%), ${TEXT}) calc(var(--ob-sl-x) - 0.06em),
    ${TEXT_MUTED} calc(var(--ob-sl-x) + 0.06em)); }
.ob-sl-listen { display: block; color: ${TEXT_MUTED}; font-weight: 500; }
.ob-sl-wait { display: inline-flex; vertical-align: top; align-items: center; height: 1.28em; }
.ob-sl-bar { display: block; width: ${WAIT_W}em; height: 0.12em; border-radius: 1em; background-color: rgba(73, 71, 66, 0.2);
  background-image: linear-gradient(90deg,
    rgba(var(--ob-sl-a), 0) calc(var(--ob-sl-wx, 1.86) * 1em - 1.6em),
    rgba(var(--ob-sl-a), var(--ob-sl-wa, 1)) calc(var(--ob-sl-wx, 1.86) * 1em - 0.04em),
    rgba(var(--ob-sl-a), 0) calc(var(--ob-sl-wx, 1.86) * 1em + 0.04em)); }
.ob-sl-in { animation: ob-sl-in 0.45s ${EASE} both; }
@keyframes ob-sl-in { from { opacity: 0; } }
html.ob-still .ob-sl, html.ob-still .ob-sl * { animation: none !important; transition: none !important; }
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-ob-sl]")) {
  const el = document.createElement("style");
  el.dataset.obSl = "";
  el.textContent = CSS;
  document.head.appendChild(el);
}

// How wet a word still is, `age` seconds after the voice left it: fast at first,
// so the word being spoken stays the brightest.
function wetness(age) {
  if (age <= 0) return 1;
  const k = 1 - age / DRY;
  return k <= 0 ? 0 : Math.round(k * k * 1000) / 1000;
}

function smoothstep(a, b, x) {
  const k = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
}

const LOOPING = { agent: true, thinking: true, connecting: true };

/**
 * @param {{ mode: "idle"|"connecting"|"agent"|"user"|"thinking", sample: () => object, still?: boolean }} props
 */
export default function SpokenLine({ mode, sample, still = false }) {
  const ink = useIntakeInk();
  const reduced = !!useReducedMotion();
  const [line, setLine] = useState(null);

  const rootRef = useRef(null);
  const barRef = useRef(null);
  const spansRef = useRef([]);
  const geoRef = useRef(null);            // [{ left, width, row }] or null until measured
  const lastRef = useRef({ x: [], d: [] });
  const lineRef = useRef(null);           // the line asked for last (may not be rendered yet)
  const shownRef = useRef(null);          // the line whose spans are in the DOM
  const sampleRef = useRef(sample);
  sampleRef.current = sample;
  lineRef.current = line;

  // ── Painting (through refs, never through React) ──────────────────────────
  const paintRef = useRef(null);
  paintRef.current = (f) => {
    // Paint only the line React has committed, against its own spans.
    const ln = shownRef.current;
    const spans = spansRef.current;
    if (!ln || !f || !f.line || f.line.id !== ln.id || f.line.rev !== ln.rev) return;
    if (spans.length !== ln.words.length || spans.some((sp) => !sp)) return;
    if (!geoRef.current) {
      let rowTop = null, row = -1;
      geoRef.current = spans.map((sp) => {
        const top = sp.offsetTop;
        if (rowTop === null || Math.abs(top - rowTop) > 2) { rowTop = top; row += 1; }
        return { left: sp.offsetLeft, width: sp.offsetWidth, row };
      });
      lastRef.current = { x: [], d: [] };
    }
    const geo = geoRef.current;
    const last = lastRef.current;
    const words = ln.words;
    const set = (i, x, d) => {
      const sp = spans[i];
      if (!sp) return;
      if (last.x[i] !== x) { last.x[i] = x; sp.style.setProperty("--ob-sl-x", x + "px"); }
      if (last.d[i] !== d) { last.d[i] = d; sp.style.setProperty("--ob-sl-d", String(d)); }
    };
    // The edge: `progress` of the way across word `now`; now >= length means the whole line is said.
    const now = f.lineEnded ? spans.length : f.wordIndex;
    const allSaid = now >= spans.length;
    const progress = Math.max(0, Math.min(1, f.wordProgress || 0));
    const cur = allSaid ? null : geo[Math.max(0, now)];
    const edge = cur ? cur.left + (now < 0 ? 0 : progress) * cur.width : 0;
    for (let i = 0; i < spans.length; i++) {
      const g = geo[i];
      if (!g) continue;
      if (allSaid || i < now) {
        // Said: dries from the moment the voice moved on (the next word's start, or its own end for the last).
        const left = i + 1 < words.length ? words[i + 1].start : words[i].end;
        set(i, FAR, wetness(f.t - left));
      } else if (i > now) {
        set(i, -FAR, 0);
      } else {
        set(i, Math.round((edge - g.left) * 10) / 10, 1);
      }
    }
  };

  const resetGeometry = () => { geoRef.current = null; lastRef.current = { x: [], d: [] }; };

  // A new line (or new words on the open one): forget the old geometry, measure, paint at once.
  useLayoutEffect(() => {
    spansRef.current.length = line ? line.words.length : 0;
    shownRef.current = line;
    resetGeometry();
    if (line) paintRef.current(sampleRef.current());
  }, [line]);

  // Swap the rendered line only when its id or rev changes.
  const syncLine = (f) => {
    const next = f && f.line ? f.line : null;
    const cur = lineRef.current;
    if (next === cur) return;
    if (next && cur && next.id === cur.id && next.rev === cur.rev) return;
    lineRef.current = next;
    setLine(next);
  };

  // The loop: one requestAnimationFrame while the line, or the wait bar, moves.
  useEffect(() => {
    if (mode !== "agent") syncLine(null);
    if (!LOOPING[mode]) return undefined;
    // The first frame is drawn now, not on the loop's first tick.
    if (mode === "agent") syncLine(sampleRef.current());
    if (still) return undefined;
    let raf = 0;
    let alive = true;
    const t0 = performance.now();
    const frame = () => {
      raf = 0;
      if (!alive || document.hidden) return;
      raf = requestAnimationFrame(frame);
      if (mode === "agent") {
        const f = sampleRef.current();
        syncLine(f);
        paintRef.current(f);
      }
      const bar = barRef.current;
      if (bar && !reduced) {
        const c = ((performance.now() - t0) / 1000) % 2.6;
        const x = smoothstep(0, 1.4, c) * (WAIT_W + 1.7);
        const a = 1 - smoothstep(1.2, 1.7, c);
        bar.style.setProperty("--ob-sl-wx", x.toFixed(3));
        bar.style.setProperty("--ob-sl-wa", a.toFixed(3));
      }
    };
    const onVis = () => { if (!document.hidden && alive && !raf) raf = requestAnimationFrame(frame); };
    document.addEventListener("visibilitychange", onVis);
    raf = requestAnimationFrame(frame);
    return () => {
      alive = false;
      if (raf) cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVis);
    };
    // syncLine and the paint closure read refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, still, reduced]);

  // Re-measure on resize and once the fonts are in (the words change width).
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    let alive = true;
    const remeasure = () => {
      if (!alive) return;
      resetGeometry();
      if (lineRef.current) paintRef.current(sampleRef.current());
    };
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(remeasure) : null;
    if (ro) ro.observe(root);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(remeasure, () => {});
    return () => { alive = false; if (ro) ro.disconnect(); };
  }, []);

  const animate = !still && !reduced;
  const waiting = LOOPING[mode] && !(mode === "agent" && line);
  let content = null;
  if (mode === "agent" && line) {
    content = (
      <span key={`line:${line.id}`} className={animate ? "ob-sl-line ob-sl-in" : "ob-sl-line"}>
        {line.words.map((w, i) => (
          <Fragment key={i}>
            <span className="ob-sl-w" ref={(el) => { spansRef.current[i] = el; }}>{w.text}</span>
            {i < line.words.length - 1 ? " " : null}
          </Fragment>
        ))}
      </span>
    );
  } else if (waiting) {
    content = (
      <span key="wait" className={animate ? "ob-sl-wait ob-sl-in" : "ob-sl-wait"} role="img"
        aria-label={mode === "connecting" ? "Connecting" : "Thinking"}>
        <span ref={barRef} className="ob-sl-bar" style={{ "--ob-sl-wx": WAIT_W * 0.62, "--ob-sl-wa": 1 }} />
      </span>
    );
  } else if (mode === "user") {
    content = <span key="listen" className={animate ? "ob-sl-listen ob-sl-in" : "ob-sl-listen"}>{LISTENING_LINE}</span>;
  }

  return (
    <div
      ref={rootRef}
      className="ob-sl"
      aria-live="off"
      style={{ fontFamily: SANS, "--ob-sl-ink": ink.text, "--ob-sl-a": hexToRgbString(ink.accent) }}
    >
      {content}
    </div>
  );
}
