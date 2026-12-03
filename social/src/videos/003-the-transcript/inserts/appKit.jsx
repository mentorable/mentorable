import "./reactGlobal.js";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AbsoluteFill, continueRender, delayRender, useCurrentFrame } from "remotion";
import { getInfo as outfitInfo } from "@remotion/google-fonts/Outfit";
import {
  AMBER_BG, AMBER_EDGE, AMBER_TEXT, BG, BORDER, DANGER, InkProvider, RADIUS, SANS, SURFACE, TEXT, TEXT_MID, TEXT_MUTED,
  WHITE, inkFor, readableOn, useInk,
} from "../../../brand/brand.js";
import { waitUntilDone as ralewayReady } from "../../../brand/fonts.js";
import { FrameSprite } from "../../../kit/FrameSprite.jsx";
import { SCREEN, ScreenOnly } from "../../../kit/PhoneFrame.jsx";
import { ACCENT } from "../demoData.js";
// The line icons are pure, so they come straight from the app.
import { ArrowGlyph, Glyph } from "../../../../../src/components/ui/Icons.jsx";

export { ArrowGlyph, Glyph };

// The calm shell the app's pages are built from now (src/components/ui/kit.jsx,
// ui/SpeechBubble.jsx, agents/SpeechBubble.jsx, agents/Mascot.jsx), rebuilt at
// the same sizes, weights and colours: since 2026-12-02 only the mascots are
// pixel art, and everything around them is plain (line icons, a rounded
// bubble). The app's files can't be imported as they are (they pull in
// ThemeContext and with it Supabase, framer-motion and timers), so these take
// props and draw a picture; anything that moves follows the video's clock.

// ─── The frame every insert sits in ─────────────────────────────────────────

/** The band of the phone's screen a viewer can read: below the status bar,
 *  above the platforms' safe line (SAFE.bottom 1440 on the canvas, which is
 *  screen y 422 in the usual framing). Key content sits inside it. */
export const BAND = { top: SCREEN.statusBar, bottom: 422 };

export const INK = inkFor(ACCENT);

// Raleway with digits from Outfit, as the app does: index.html loads Outfit's
// 0 to 9 only, so the stack 'Outfit', 'Raleway' takes numbers from Outfit and
// every other character from Raleway. Here the same file Google serves is
// registered for the digits alone (unicode-range), the first time an insert
// renders, so the other videos are left as they are.
let outfitLoad = null;
export function outfitDigits() {
  if (outfitLoad) return outfitLoad;
  if (typeof document === "undefined" || typeof FontFace === "undefined") return (outfitLoad = Promise.resolve());
  const src = outfitInfo().fonts.normal["400"].latin;   // one variable file for every weight
  const face = new FontFace("Outfit", `url(${src}) format('woff2')`,
    { weight: "100 900", style: "normal", unicodeRange: "U+0030-0039" });
  document.fonts.add(face);
  outfitLoad = face.load().then(() => undefined, () => undefined);
  return outfitLoad;
}

const fontsReady = () => Promise.all([ralewayReady().catch(() => undefined), outfitDigits()])
  .then(() => (document.fonts ? document.fonts.ready : undefined));

/** A render waits on `promise` (once per mount), and never hangs if the
 *  component leaves first. */
function useWaitFor(label, start) {
  const [handle] = useState(() => delayRender(label));
  const done = useRef(false);
  const finish = () => { if (!done.current) { done.current = true; continueRender(handle); } };
  useEffect(() => {
    let live = true;
    start().then((v) => { if (live) finish(v); });
    return () => { live = false; finish(); };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  return finish;
}

/** The grey canvas with Theo's accent, and the fonts loaded before the frame
 *  is taken. Every insert renders inside one. */
export function Insert({ children }) {
  useWaitFor("Outfit digits", () => outfitDigits());
  if (useContext(ScreenOnly)) {          // the phone's screen only, for a filmed phone
    return (
      <InkProvider value={INK}>
        <div style={{ position: "relative", fontFamily: SANS }}>{children}</div>
      </InkProvider>
    );
  }
  return (
    <InkProvider value={INK}>
      <AbsoluteFill style={{ background: BG, fontFamily: SANS }}>{children}</AbsoluteFill>
    </InkProvider>
  );
}

// ─── A page that knows where its parts are ──────────────────────────────────

/** An element's offset from `root` along its offsetParent chain (CSS px,
 *  untouched by transforms such as the phone's scale or a scroll). */
function offsetWithin(el, root) {
  let x = 0;
  let y = 0;
  let n = el;
  while (n && n !== root) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
  return n === root ? { x, y } : null;
}

function readMarks(root) {
  const out = {};
  if (!root) return out;
  root.querySelectorAll("[data-mark]").forEach((el) => {
    const at = offsetWithin(el, root);
    if (!at) return;
    out[el.dataset.mark] = { top: at.y, height: el.offsetHeight, bottom: at.y + el.offsetHeight, left: at.x, width: el.offsetWidth };
  });
  return out;
}

/** Where every [data-mark] inside `ref` sits, in the page's own CSS px:
 *  { name: { top, height, bottom, left, width } }, measured once the fonts are in, so a
 *  scroll can put a line exactly where a scene wants it whatever the text
 *  above it measures. Measured again whenever `layoutKey` changes (content
 *  that arrives or opens mid-insert); the frame waits for each measure. */
export function useMarks(ref, layoutKey = "") {
  const [state, setState] = useState({ key: null, marks: null });
  const pending = useRef(null);
  useLayoutEffect(() => {
    const handle = delayRender("Measuring the page");
    pending.current = handle;
    let live = true;
    fontsReady().then(() => {
      if (live) setState({ key: layoutKey, marks: readMarks(ref.current) });
    });
    return () => {
      live = false;
      if (pending.current === handle) { pending.current = null; continueRender(handle); }
    };
  }, [layoutKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (state.key === layoutKey && pending.current != null) {
      const handle = pending.current;
      pending.current = null;
      continueRender(handle);
    }
  }, [state, layoutKey]);
  return state.marks;
}

/**
 * The app's mobile page under the status bar: the grey page, the kit's
 * padding (1.5rem top, 1rem sides, room for the nav at the foot), scrolled.
 * `scroll` is CSS px, or a function of the page's marks (see useMarks) and
 * returns CSS px. `layoutKey`: change it when the content's layout changes,
 * so the marks are measured again. `children` lay out from the page's own top.
 */
export function Page({ scroll = 0, children, bg = BG, pad = "24px 16px 160px", top = SCREEN.statusBar, height = 1200,
  layoutKey = "", overlay, style }) {
  const inner = useRef(null);
  const marks = useMarks(inner, layoutKey);
  const y = typeof scroll === "function" ? (marks ? scroll(marks) : 0) : scroll;
  return (
    <div style={{ position: "absolute", left: 0, top, width: SCREEN.width, height, overflow: "hidden", background: bg }}>
      <div ref={inner} style={{ position: "absolute", left: 0, top: 0, width: SCREEN.width, boxSizing: "border-box",
        padding: pad, transform: `translateY(${-y}px)`, fontFamily: SANS, color: TEXT, ...style }}>
        {children}
      </div>
      {/* Drawn over the page in its own coordinates less the scroll: a thumb on a part, found by its mark. */}
      {overlay && marks ? overlay(marks, (pageY) => pageY - y) : null}
    </div>
  );
}

/** The page scroll that puts mark `name` at screen y `at` (SCREEN coordinates). */
export const placeAt = (marks, name, at) => (marks[name] ? marks[name].top + SCREEN.statusBar - at : 0);

// ─── Small pieces (ui/kit.jsx) ──────────────────────────────────────────────

/** The accent as text straight on the grey page (kit.jsx textOnPage). */
export function textOnPage(ink) {
  return readableOn(ink.accent, BG, 4.5);
}

/** A spinner on the video clock (common/Spinner.jsx turns once every 0.75 s). */
export function Spinner({ size = 16, color = "#ffffff" }) {
  const frame = useCurrentFrame();
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
      style={{ flexShrink: 0, transform: `rotate(${(frame / 22.5) * 360}deg)` }}>
      <circle cx="12" cy="12" r="10" stroke={`${color}44`} strokeWidth="3" />
      <path d="M12 2a10 10 0 0 1 10 10" stroke={color} strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/** kit.jsx Button: primary (the readable accent fill), secondary, quiet,
 *  danger, warn. `pressed`: held down by a thumb (.ag-press :active, a pixel
 *  down and a touch darker). */
export function Button({ kind = "secondary", pressed = false, disabled = false, busy = false, children, style }) {
  const ink = useInk();
  const look = {
    primary: { background: ink.button.bg, color: ink.button.fg, border: `2px solid ${ink.button.bg}` },
    secondary: { background: WHITE, color: TEXT_MID, border: `1.5px solid ${BORDER}` },
    quiet: { background: "transparent", color: textOnPage(ink), border: "1.5px solid transparent" },
    danger: { background: WHITE, color: DANGER, border: `1.5px solid ${DANGER}` },
    warn: { background: AMBER_BG, color: AMBER_TEXT, border: `1.5px solid ${AMBER_EDGE}` },
  }[kind];
  const down = pressed && kind === "primary";
  return (
    <span style={{ fontFamily: SANS, fontSize: "1rem", fontWeight: 700, minHeight: 44, padding: "10px 18px",
      borderRadius: RADIUS.control, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8,
      lineHeight: 1.25, textAlign: "center", boxSizing: "border-box", opacity: disabled && !busy ? 0.55 : 1, ...look,
      ...(down ? { transform: "translateY(1px)", filter: "brightness(0.93)" } : null), ...style }}>
      {busy && <Spinner size={16} color={kind === "primary" ? ink.button.fg : textOnPage(ink)} />}
      {children}
    </span>
  );
}

export function Card({ children, style, ...rest }) {
  return (
    <div style={{ background: WHITE, border: `1px solid ${BORDER}`, borderRadius: RADIUS.card, padding: "1.1rem 1.2rem",
      boxSizing: "border-box", minWidth: 0, ...style }} {...rest}>
      {children}
    </div>
  );
}

export function FieldLabel({ children, hint, optional }) {
  return (
    <div style={{ marginBottom: 6 }}>
      <span style={{ fontFamily: SANS, fontWeight: 700, fontSize: "1rem", color: TEXT }}>
        {children}
        {optional && <span style={{ fontWeight: 600, color: TEXT_MUTED }}> (optional)</span>}
      </span>
      {hint && <p style={{ margin: "2px 0 0", fontFamily: SANS, fontSize: "0.9rem", color: TEXT_MUTED, lineHeight: 1.5 }}>{hint}</p>}
    </div>
  );
}

export const inputStyle = {
  width: "100%", boxSizing: "border-box", fontFamily: SANS, fontSize: "1rem", color: TEXT, background: WHITE,
  border: `1.5px solid ${BORDER}`, borderRadius: RADIUS.control, padding: "11px 13px", minHeight: 46, lineHeight: 1.5,
};

/** The kit's focus ring on a field (.oa-input:focus: 3px of the ring colour, 1px out). */
export const focusRing = (ink) => ({ outline: `3px solid ${ink.ring}`, outlineOffset: 1 });

export function Heading({ children, level = 2, style, ...rest }) {
  return (
    <div role="heading" aria-level={level} style={{ margin: 0, fontFamily: SANS, fontWeight: 800, color: TEXT,
      letterSpacing: "-0.01em", fontSize: level === 3 ? "1.1rem" : "1.3rem", lineHeight: 1.3, ...style }} {...rest}>
      {children}
    </div>
  );
}

/** Every page's title block, as a phone shows it (2.1rem title, 1.05rem lines). */
export function PageHeader({ title, children, action, style, ...rest }) {
  const ink = useInk();
  return (
    <header style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, flexWrap: "wrap",
      margin: "0 0 1.6rem", ...style }} {...rest}>
      <div style={{ minWidth: 0, flex: "1 1 320px" }}>
        <h1 style={{ fontFamily: SANS, fontWeight: 800, fontSize: "2.1rem", color: ink.title, letterSpacing: "-0.03em",
          margin: "0 0 0.5rem", lineHeight: 1.1 }}>
          {title}
        </h1>
        {children && (
          <div style={{ fontFamily: SANS, fontSize: "1.05rem", color: TEXT_MUTED, lineHeight: 1.6, maxWidth: "62ch" }}>
            {children}
          </div>
        )}
      </div>
      {action}
    </header>
  );
}

/** A page's mark on a soft tile of the accent (kit.jsx StampTile). */
export function StampTile({ kind, size = 40, lit = true, solid = false }) {
  const ink = useInk();
  const look = !lit
    ? { background: "#efedf3", border: `1px solid ${BORDER}`, color: TEXT_MUTED }
    : solid
      ? { background: ink.button.bg, border: `1px solid ${ink.button.bg}`, color: ink.button.fg }
      : { background: ink.softer, border: `1px solid ${ink.soft}`, color: ink.onSoft };
  return (
    <span style={{ flexShrink: 0, width: size, height: size, borderRadius: RADIUS.control, display: "inline-flex",
      alignItems: "center", justifyContent: "center", boxSizing: "border-box", ...look }}>
      <Glyph kind={kind} size={size >= 40 ? 22 : 16} />
    </span>
  );
}

/** A guide line: a mark beside a plain card (kit.jsx Tip). `tone` "accent"
 *  is the soft tint; "default" a white card. */
export function Tip({ stamp = "sparkle", tone = "accent", maxWidth = 640, children, style }) {
  const ink = useInk();
  const accent = tone === "accent";
  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 14, minWidth: 0, ...style }}>
      <span style={{ flexShrink: 0, display: "inline-flex", marginTop: 4 }}><StampTile kind={stamp} /></span>
      <div style={{ flex: "1 1 auto", minWidth: 0, maxWidth, boxSizing: "border-box", padding: "12px 16px",
        background: accent ? ink.softer : WHITE, border: `1px solid ${accent ? ink.soft : BORDER}`,
        borderRadius: RADIUS.card, fontFamily: SANS, fontSize: "1rem", fontWeight: 600, color: TEXT, lineHeight: 1.5,
        overflowWrap: "anywhere" }}>
        {children}
      </div>
    </div>
  );
}

/** A row of pills, one chosen (kit.jsx ChoiceChips). `grid`: a phone's even
 *  row (the default for a plain group on a phone). `labelAbove`: the label
 *  over the pills, which then wrap. `pressedKey`: a pill under a thumb. */
export function ChoiceChips({ label, options, value, grid = true, labelAbove = false, pressedKey }) {
  const ink = useInk();
  const even = grid && !labelAbove;
  const row = (
    <div style={even ? { display: "grid", gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`, gap: 8 }
      : { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      {options.map((o) => {
        const on = value === o.key;
        return (
          <span key={o.key} style={{ fontFamily: SANS, fontWeight: 700, fontSize: "0.95rem", borderRadius: RADIUS.pill,
            padding: even ? "4px 8px" : "0 14px", minHeight: 44, lineHeight: 1.2, boxSizing: "border-box",
            display: "inline-flex", alignItems: "center", justifyContent: "center", textAlign: "center",
            ...(even ? null : { minWidth: 44 }),
            border: `1.5px solid ${on ? ink.text : BORDER}`, background: on ? ink.softer : WHITE,
            color: on ? ink.onSoft : TEXT_MID,
            ...(pressedKey === o.key ? { filter: "brightness(0.94)" } : null) }}>
            {o.label}
          </span>
        );
      })}
    </div>
  );
  if (!labelAbove) return row;
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ marginBottom: 6, fontFamily: SANS, fontWeight: 700, fontSize: "1rem", color: TEXT }}>{label}</div>
      {row}
    </div>
  );
}

/** The back link an agent page opens with (EditorHeader BackLink, the
 *  review page's "Your board"): a left arrow and the place, in the accent. */
export function BackLink({ children, color }) {
  const ink = useInk();
  return (
    <span style={{ minHeight: 44, display: "inline-flex", alignItems: "center", gap: 8, margin: "0 0 4px -8px",
      padding: "0 8px", borderRadius: 10, fontFamily: SANS, fontSize: "0.95rem", fontWeight: 700,
      color: color || textOnPage(ink) }}>
      <ArrowGlyph size={16} style={{ transform: "scaleX(-1)" }} />
      {children}
    </span>
  );
}

/** outreach/flowUi.jsx SourceLink: bold, the accent, underlined, a 44px
 *  target unless `inline`. */
export function SourceLink({ children, inline = false, style }) {
  const ink = useInk();
  return (
    <span style={{ fontFamily: SANS, fontWeight: 700, color: textOnPage(ink), textDecoration: "underline",
      textUnderlineOffset: 3, overflowWrap: "anywhere", borderRadius: 4,
      ...(inline ? null : { display: "inline-flex", alignItems: "center", minHeight: 44, maxWidth: "100%", boxSizing: "border-box" }),
      ...style }}>
      {children}
    </span>
  );
}

export const domainOf = (url) => {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
};

// ─── Mascots and their bubble ───────────────────────────────────────────────

/** agents/Mascot.jsx mascotFit: the art at the largest whole scale that fits
 *  a `size` box, centred on whole pixels, and the row the beak is on. */
export function mascotFit(size, sprite) {
  const box = Math.max(0, Math.floor(Number(size) || 0));
  const scale = Math.max(1, Math.floor(Math.min(box / sprite.width, box / sprite.height)));
  return {
    scale, width: sprite.width * scale, height: sprite.height * scale,
    top: Math.max(0, Math.floor((box - sprite.height * scale) / 2)),
    left: Math.max(0, Math.floor((box - sprite.width * scale) / 2)),
    beakRow: sprite.beakRow ?? 10,
  };
}

export function Mascot({ sprite, state = "idle", size = 80, offset = 0, flip = false, style }) {
  const fit = mascotFit(size, sprite);
  return (
    <div style={{ width: size, height: size, flexShrink: 0, boxSizing: "border-box", paddingTop: fit.top,
      paddingLeft: fit.left, ...style }}>
      <FrameSprite sprite={sprite} state={state} scale={fit.scale} offset={offset} flip={flip} />
    </div>
  );
}

const SQUARE = 12;
const TIP = SQUARE / 2;
const TAIL_AT = 20;

/** ui/SpeechBubble.jsx: a soft rounded bubble, softly shadowed, with a small
 *  tail (a rotated square sharing the bubble's fill and two outer edges). */
export function SpeechBubble({ children, side = "left", tone = "default", tailAt = TAIL_AT, style }) {
  const ink = useInk();
  const accent = tone === "accent";
  const fill = accent ? ink.softer : WHITE;
  const line = accent ? ink.soft : BORDER;
  const edges = {
    left: { borderLeft: `1px solid ${line}`, borderBottom: `1px solid ${line}` },
    right: { borderRight: `1px solid ${line}`, borderTop: `1px solid ${line}` },
    top: { borderTop: `1px solid ${line}`, borderLeft: `1px solid ${line}` },
    bottom: { borderBottom: `1px solid ${line}`, borderRight: `1px solid ${line}` },
  }[side];
  const place = {
    left: { left: -SQUARE / 2, top: tailAt }, right: { right: -SQUARE / 2, top: tailAt },
    top: { top: -SQUARE / 2, left: tailAt }, bottom: { bottom: -SQUARE / 2, left: tailAt },
  }[side];
  return (
    <div style={{ position: "relative", minWidth: 0, boxSizing: "border-box", ...style }}>
      <div style={{ background: fill, border: `1px solid ${line}`, borderRadius: 16, padding: "14px 18px",
        boxShadow: "0 1px 2px rgba(20,20,19,0.04), 0 8px 22px rgba(20,20,19,0.05)", fontFamily: SANS, fontSize: "1rem",
        fontWeight: 500, color: TEXT, lineHeight: 1.6, overflowWrap: "anywhere" }}>
        {children}
      </div>
      {edges && (
        <span style={{ position: "absolute", width: SQUARE, height: SQUARE, background: fill, boxSizing: "border-box",
          borderRadius: 2, transform: "rotate(45deg)", ...edges, ...place }} />
      )}
    </div>
  );
}

/** agents/SpeechBubble.jsx MascotSays with layout "auto", as a phone (under
 *  480px) shows it: the mascot, then the bubble under it, its tail pointing
 *  up at the bird. */
export function MascotSays({ sprite, state = "idle", size = 80, offset = 0, children, style }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 20, minWidth: 0, ...style }}>
      <Mascot sprite={sprite} state={state} size={size} offset={offset} />
      <SpeechBubble side="top" tailAt={Math.max(TAIL_AT, Math.round(size / 2 - TIP))}
        style={{ alignSelf: "stretch", marginTop: 0 }}>
        {children}
      </SpeechBubble>
    </div>
  );
}

export { BG, BORDER, RADIUS, SANS, SURFACE, TEXT, TEXT_MID, TEXT_MUTED, WHITE };
