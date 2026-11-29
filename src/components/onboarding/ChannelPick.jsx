import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  AMBER_BG, AMBER_TEXT, FOCUS_CLASS, SANS, TEXT, TEXT_MID, TEXT_MUTED, WHITE, ringVar, useIntakeInk,
} from "./intakeTheme.js";
import { AMBER_LINE } from "../ui/tokens.js";
import { hexToRgbString, readableOn } from "../../lib/theme.js";
import { ArrowGlyph, Glyph } from "../ui/Icons.jsx";
import { useIsMobile } from "../../hooks/useIsMobile.js";

// ─── Talk, type or skip: "Two doors" ─────────────────────────────────────────
// Two rooms side by side, each a glimpse of the conversation behind it. The
// talking room is a warm pink and lilac wash with a small pastel orb and the
// item the call starts with; the typing room is near white, with what the typed
// interview covers and a picture of its answer box. Skip is one quiet line
// under both. The behaviour is ChannelPhase's: a door calls onPick only when
// there is something to talk about, and with nothing listed both doors are
// disabled, with the reason and a way back to the form.

const CHANNEL_GROUND = "#faf8f4";
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const EASE_ARR = [0.22, 1, 0.36, 1];
const DOOR_RADIUS = 32;
const ONE_COL_DOOR_RADIUS = 26;
const PHONE_DOOR_RADIUS = 24;
const NOTE_RADIUS = 22;
const BUBBLE_RADIUS = "26px 26px 26px 8px";
const BOX_RADIUS = 22;
const PILL = 999;

const VOICE_WASH = [
  "radial-gradient(44% 40% at 50% 31%, rgba(255, 255, 255, 0.95) 0%, rgba(255, 255, 255, 0.7) 42%, rgba(255, 255, 255, 0) 100%)",
  "radial-gradient(62% 58% at 0% 0%, #f9cfdd 0%, rgba(249, 207, 221, 0) 100%)",
  "radial-gradient(60% 62% at 100% 12%, #dcd2fa 0%, rgba(220, 210, 250, 0) 100%)",
  "radial-gradient(70% 60% at 100% 100%, #e6dcfb 0%, rgba(230, 220, 251, 0) 100%)",
  "radial-gradient(64% 54% at 0% 100%, #fbdccf 0%, rgba(251, 220, 207, 0) 100%)",
  "#f7ecf3",
].join(", ");
const VOICE_WASH_PHONE = [
  "radial-gradient(46% 90% at 14% 50%, rgba(255, 255, 255, 0.92) 0%, rgba(255, 255, 255, 0) 100%)",
  "radial-gradient(70% 120% at 0% 0%, #f9cfdd 0%, rgba(249, 207, 221, 0) 100%)",
  "radial-gradient(70% 120% at 100% 100%, #dcd2fa 0%, rgba(220, 210, 250, 0) 100%)",
  "#f7ecf3",
].join(", ");
const VOICE_EMPTY_BG = "#f6f0f2";
const TEXT_DOOR_BG = "#fefefd";
const TEXT_EMPTY_BG = "#fcfcfb";
const GREY_DISC = "rgba(20, 20, 19, 0.06)";

const NOTE_ID = "ob-ch-needs-items";
const SKIPPING_LABEL = "Setting up your account…";

// Hover, press, focus and the reduced-motion and still rules. Layout and sizes
// stay inline; colours that follow the accent come in through --ob-ch-a
// ("r,g,b") and --ob-ch-ink, set on the root.
const CH_CSS = `
.ob-ch-door { cursor: pointer; transition: transform .5s ${EASE}, box-shadow .5s ${EASE}, border-color .3s; }
.ob-ch-door-voice { border-color: rgba(196, 128, 170, 0.22); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.8), 0 34px 60px -46px rgba(150, 80, 150, 0.55); }
.ob-ch-door-text { border-color: rgba(20, 20, 19, 0.09); box-shadow: 0 1px 2px rgba(20, 20, 19, 0.04), 0 34px 60px -46px rgba(var(--ob-ch-a), 0.5); }
.ob-ch-door:hover:not(:disabled) { transform: translateY(-5px); border-color: rgba(var(--ob-ch-a), 0.42); }
.ob-ch-door-voice:hover:not(:disabled) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.8), 0 46px 70px -42px rgba(150, 80, 150, 0.6); }
.ob-ch-door-text:hover:not(:disabled) { box-shadow: 0 1px 2px rgba(20, 20, 19, 0.04), 0 46px 70px -42px rgba(var(--ob-ch-a), 0.55); }
.ob-ch-door:active:not(:disabled) { transform: translateY(-1px) scale(0.996); }
.ob-ch-door:disabled { cursor: not-allowed; box-shadow: none; }
.ob-ch-door-voice:disabled { border-color: rgba(150, 100, 130, 0.14); }
.ob-ch-door.${FOCUS_CLASS}:focus-visible { outline-offset: 4px; }
.ob-ch-door > span { transition: opacity .45s ${EASE}; }
.ob-ch-doors:has(.ob-ch-door:hover:not(:disabled)) .ob-ch-door:not(:hover) > span { opacity: 0.62; }
.ob-ch-orb { position: relative; display: block; flex: none; width: var(--s); height: var(--s); transition: transform .18s ease-out; }
.ob-ch-door:hover:not(:disabled) .ob-ch-orb { transform: scale(1.05); }
.ob-ch-orb i { position: absolute; display: block; border-radius: 50%; }
.ob-ch-orb-glow { inset: -42%; filter: blur(8px); opacity: 0.7; background: radial-gradient(circle, rgba(255, 255, 255, 0.95) 0%, rgba(232, 226, 252, 0.6) 40%, rgba(255, 255, 255, 0) 70%); animation: ob-ch-breathe 7s ease-in-out infinite; }
.ob-ch-orb-ring { inset: -9%; border: 1px solid rgba(255, 255, 255, 0.95); background: radial-gradient(circle, rgba(255, 255, 255, 0) 70%, rgba(220, 214, 250, 0.3) 86%, rgba(255, 255, 255, 0.7) 100%); box-shadow: 0 6px 22px -12px rgba(140, 110, 210, 0.45); }
.ob-ch-orb-core { inset: 0; overflow: hidden; background: #fdfcff; box-shadow: 0 12px 30px -12px rgba(140, 110, 210, 0.5); }
.ob-ch-orb-spin { inset: 0; animation: ob-ch-spin 18s linear infinite; }
.ob-ch-blob { filter: blur(calc(var(--s) * 0.09)); }
.ob-ch-blob-pink { width: 80%; height: 80%; left: -8%; top: -16%; background: radial-gradient(circle, #f79bb3 0%, rgba(247, 155, 179, 0.55) 38%, rgba(247, 155, 179, 0) 70%); animation: ob-ch-pulse 6s ease-in-out infinite, ob-ch-wander1 11s ease-in-out infinite; }
.ob-ch-blob-lilac { width: 84%; height: 84%; left: 40%; top: 10%; background: radial-gradient(circle, #ad9bf5 0%, rgba(173, 155, 245, 0.55) 38%, rgba(173, 155, 245, 0) 70%); animation: ob-ch-pulse 7.5s ease-in-out -2s infinite, ob-ch-wander2 13s ease-in-out infinite; }
.ob-ch-blob-cyan { width: 84%; height: 84%; left: -14%; top: 38%; background: radial-gradient(circle, #8fdff2 0%, rgba(143, 223, 242, 0.55) 38%, rgba(143, 223, 242, 0) 70%); animation: ob-ch-pulse 8.5s ease-in-out -4s infinite, ob-ch-wander1 15s ease-in-out -5s infinite; }
.ob-ch-orb-heart { inset: 0; background: radial-gradient(circle at 48% 52%, rgba(255, 255, 255, 0.96) 0%, rgba(255, 255, 255, 0.62) 24%, rgba(255, 255, 255, 0) 50%); }
.ob-ch-orb-rim { inset: 0; box-shadow: inset 0 0 calc(var(--s) * 0.12) calc(var(--s) * 0.03) rgba(255, 255, 255, 0.85); }
@keyframes ob-ch-breathe { 0%, 100% { scale: 1; } 50% { scale: 1.07; } }
@keyframes ob-ch-spin { to { rotate: 360deg; } }
@keyframes ob-ch-pulse { 0%, 100% { scale: 1; } 50% { scale: 1.14; } }
@keyframes ob-ch-wander1 { 0%, 100% { translate: 0 0; } 50% { translate: 7% -6%; } }
@keyframes ob-ch-wander2 { 0%, 100% { translate: 0 0; } 50% { translate: -8% 5%; } }
.ob-ch-go { box-shadow: 0 6px 24px rgba(var(--ob-ch-a), 0.35); transition: transform .45s ${EASE}, box-shadow .45s ${EASE}; }
.ob-ch-go svg { transition: transform .45s ${EASE}; }
.ob-ch-door:hover:not(:disabled) .ob-ch-go { transform: scale(1.08); box-shadow: 0 14px 40px rgba(var(--ob-ch-a), 0.45); }
.ob-ch-door:hover:not(:disabled) .ob-ch-go svg { transform: translateX(3px); }
.ob-ch-door:disabled .ob-ch-go { box-shadow: none; }
.ob-ch-box { background: #f4f3ef; transition: background-color .4s ${EASE}; }
.ob-ch-door-text:hover:not(:disabled) .ob-ch-box { background: #efeee9; }
.ob-ch-btn { box-shadow: 0 6px 24px rgba(var(--ob-ch-a), 0.35); transition: transform .25s ${EASE}, box-shadow .25s ${EASE}; }
.ob-ch-btn:hover:not(:disabled) { transform: scale(1.04); box-shadow: 0 14px 40px rgba(var(--ob-ch-a), 0.45); }
.ob-ch-btn:active:not(:disabled) { transform: scale(0.97); }
.ob-ch-skip { color: ${TEXT_MUTED}; text-decoration: underline; text-underline-offset: 4px; text-decoration-thickness: 1.5px; transition: color .2s; cursor: pointer; }
.ob-ch-skip:hover:not(:disabled) { color: var(--ob-ch-ink); }
.ob-ch-skip:disabled { text-decoration: none; cursor: default; }
@media (prefers-reduced-motion: reduce) {
  .ob-ch-root *, .ob-ch-root *::before, .ob-ch-root *::after { transition: none !important; }
  .ob-ch-orb i { animation: none !important; }
  .ob-ch-door:hover:not(:disabled), .ob-ch-door:active:not(:disabled), .ob-ch-btn:hover:not(:disabled), .ob-ch-btn:active:not(:disabled),
  .ob-ch-door:hover:not(:disabled) .ob-ch-orb, .ob-ch-door:hover:not(:disabled) .ob-ch-go, .ob-ch-door:hover:not(:disabled) .ob-ch-go svg { transform: none; }
}
html.ob-still .ob-ch-root *, html.ob-still .ob-ch-root *::before, html.ob-still .ob-ch-root *::after { transition: none !important; animation: none !important; }
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-ob-ch]")) {
  const el = document.createElement("style");
  el.dataset.obCh = "";
  el.textContent = CH_CSS;
  document.head.appendChild(el);
}

/** A media query as state: matchMedia plus a change listener. */
function useMedia(query) {
  const [on, setOn] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const handler = (e) => setOn(e.matches);
    setOn(mql.matches);
    mql.addEventListener("change", handler);
    return () => mql.removeEventListener("change", handler);
  }, [query]);
  return on;
}

/** Cut a name at a word boundary so it fits on one line, with "…" when cut. */
function cutName(name, max = 40) {
  const s = String(name || "").trim();
  if (s.length <= max) return s;
  const head = s.slice(0, max + 1);
  const at = head.lastIndexOf(" ");
  return (at > max * 0.5 ? head.slice(0, at) : s.slice(0, max)).replace(/[\s,.;:–-]+$/, "") + "…";
}

/** The line under the orb: the item the call is told to start with. */
function startLine(firstItem) {
  const name = cutName(firstItem);
  if (!name) return null;
  return name.endsWith("…") || /[.?!]$/.test(name) ? `We'll start with ${name}` : `We'll start with ${name}.`;
}

/** The bubble in the typing room: what the typed interview walks through. */
function coversLine(listed) {
  const names = (listed || []).map((n) => cutName(n, 32)).filter(Boolean);
  if (names.length === 0) return "A few questions about what you listed.";
  if (names.length === 1) return `A few questions about ${names[0]}.`;
  if (names.length === 2) return `A few questions about ${names[0]} and ${names[1]}.`;
  return `A few questions about ${names[0]}, ${names[1]} and ${names.length - 2} more you listed.`;
}

// ─── The small pastel orb on the talking door ────────────────────────────────
// The mock's orb (sets/channel/a.html): a soft glow, one rim, and a white core
// with three blurred blobs (pink, lilac, cyan) turning and pulsing, a bright
// heart and an inner rim. Fixed art: the palette does not follow the accent.
// It idles on its CSS keyframes only (the mock's per-word swell was timed to a
// quoted opening line, which the app cannot know); the keyframes stop under
// reduced motion and in still screenshots.

function DoorOrb({ size, phone }) {
  return (
    <span className="ob-ch-orb" style={{ "--s": `${size}px` }}>
      <i className="ob-ch-orb-glow" style={phone ? { inset: "-22%" } : undefined} />
      <i className="ob-ch-orb-ring" />
      <i className="ob-ch-orb-core">
        <i className="ob-ch-orb-spin">
          <i className="ob-ch-blob ob-ch-blob-pink" />
          <i className="ob-ch-blob ob-ch-blob-lilac" />
          <i className="ob-ch-blob ob-ch-blob-cyan" />
        </i>
        <i className="ob-ch-orb-heart" />
        <i className="ob-ch-orb-rim" />
      </i>
    </span>
  );
}

// ─── The page ────────────────────────────────────────────────────────────────

export default function ChannelPick({ onPick, skipping, canTalk, onBackToForm, firstItem, listed }) {
  const ink = useIntakeInk();
  const A = hexToRgbString(ink.accent);
  // Accent text straight on the warm ground (the wordmark, Skip's hover):
  // ink.text is tuned for white and falls just under 4.5:1 on #faf8f4 for
  // some accents (sky, emerald), so darken it for this ground.
  const groundText = readableOn(ink.accent, CHANNEL_GROUND, 4.5);
  const reduce = useReducedMotion();
  const oneCol = useIsMobile(861);                                  // 860px or narrower
  const phone = useIsMobile(600);                                   // 599px or narrower
  const short = useMedia("(min-width: 861px) and (max-height: 800px)");
  const empty = !canTalk;

  const rise = (delay) => (reduce
    ? { initial: false }
    : { initial: { opacity: 0, y: 24 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.8, ease: EASE_ARR, delay } });

  // ── Sizes by window ──
  const orbSize = phone ? 74 : oneCol ? 100 : short ? 104 : 138;
  const titleSize = oneCol ? "2.4rem" : short ? "clamp(2.2rem, 3.9vw, 3.3rem)" : "clamp(2.35rem, 4.6vw, 4.1rem)";
  const subStyle = oneCol
    ? { fontSize: "1.02rem", lineHeight: 1.55 }
    : { fontSize: short ? "1.1rem" : "1.2rem", lineHeight: 1.6 };
  const doorRadius = phone ? PHONE_DOOR_RADIUS : oneCol ? ONE_COL_DOOR_RADIUS : DOOR_RADIUS;

  const sceneFor = (kind) => {
    if (phone) return { flex: "none", minHeight: 0, padding: 0, width: 88, height: 88, display: "flex", alignItems: "center", justifyContent: "center" };
    let minHeight, padding;
    if (oneCol) {
      minHeight = 0;
      padding = empty ? "26px 20px 18px" : kind === "text" ? "24px 20px 20px" : "34px 20px 20px";
    } else if (short) {
      minHeight = empty ? 120 : 0;
      padding = empty ? "30px 40px 6px" : "26px 40px 14px";
    } else {
      minHeight = empty ? "clamp(120px, 15vh, 150px)" : "clamp(264px, 37.4vh, 340px)";
      padding = empty ? "30px 40px 6px" : "36px 40px 16px";
    }
    return {
      position: "relative", flex: "1 0 auto", display: "flex", flexDirection: "column", alignItems: "center",
      justifyContent: "center", minHeight, padding, boxSizing: "border-box",
    };
  };

  const doorStyle = (kind) => ({
    position: "relative", isolation: "isolate", overflow: "hidden", width: "100%", flex: 1, margin: 0,
    display: "flex", flexDirection: phone ? "row" : "column", alignItems: phone ? "center" : "stretch",
    gap: phone ? 12 : 0, padding: phone ? "14px 14px 14px 12px" : 0, textAlign: "left",
    fontFamily: SANS, color: TEXT, borderWidth: 1, borderStyle: "solid", borderRadius: doorRadius,
    boxSizing: "border-box",
    background: kind === "voice"
      ? (empty ? VOICE_EMPTY_BG : phone ? VOICE_WASH_PHONE : VOICE_WASH)
      : (empty ? TEXT_EMPTY_BG : TEXT_DOOR_BG),
  });

  const offLine = (
    <span style={{ display: "block", fontFamily: SANS, fontSize: "1rem", fontWeight: 500, color: TEXT_MUTED, textAlign: "center" }}>
      Needs an activity or award first
    </span>
  );

  const iconDisc = (kind) => (
    <span style={{
      display: "grid", placeItems: "center", width: 74, height: 74, borderRadius: "50%",
      background: empty ? GREY_DISC : `rgba(${A},0.10)`, color: empty ? TEXT_MUTED : ink.text,
    }}>
      <Glyph kind={kind} size={30} />
    </span>
  );

  const label = ({ name, blurb, meta }) => {
    const nameSize = phone ? "1.4rem" : oneCol ? "1.65rem" : short ? "1.9rem" : "2.25rem";
    const goSize = phone ? 44 : oneCol ? 48 : short ? 50 : 54;
    const metaItems = meta.map(([icon, words]) => (
      <span key={words} style={{
        display: "inline-flex", alignItems: "center", gap: phone ? 5 : 8, fontFamily: SANS, fontWeight: 600,
        fontSize: phone ? "0.9rem" : oneCol ? "0.95rem" : "0.98rem", color: empty ? TEXT_MUTED : TEXT,
        whiteSpace: phone ? "nowrap" : undefined,
      }}>
        <Glyph kind={icon} size={phone ? 16 : 20} style={{ flex: "none", color: empty ? TEXT_MUTED : ink.text }} />
        {words}
      </span>
    ));
    const go = (
      <span className="ob-ch-go" aria-hidden="true" style={{
        flex: "none", width: goSize, height: goSize, borderRadius: "50%", display: "grid", placeItems: "center",
        background: empty ? GREY_DISC : ink.button.bg, color: empty ? TEXT_MUTED : ink.button.fg,
        ...(phone ? { gridColumn: 2, gridRow: "1 / span 2" } : null),
      }}>
        <ArrowGlyph size={phone ? 20 : 22} />
      </span>
    );
    const nameEl = (
      <span style={{
        display: "block", fontFamily: SANS, fontWeight: 800, fontSize: nameSize, lineHeight: 1.1, letterSpacing: "-0.03em",
        color: empty ? TEXT_MUTED : TEXT, ...(phone ? { gridColumn: 1 } : null),
      }}>{name}</span>
    );

    if (phone) {
      return (
        <span style={{ flex: 1, minWidth: 0, padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "center", columnGap: 10 }}>
          {nameEl}
          <span style={{ gridColumn: 1, gridRow: 2, display: "flex", flexDirection: "column", gap: 2, marginTop: 4, minWidth: 0 }}>
            {metaItems}
          </span>
          {go}
        </span>
      );
    }
    return (
      <span style={{ display: "block", padding: oneCol ? "0 22px 20px" : `0 40px ${short ? 22 : 30}px` }}>
        {nameEl}
        <span style={{
          display: "block", marginTop: oneCol || short ? 6 : 10, maxWidth: "30em", fontFamily: SANS,
          fontSize: oneCol ? "1.04rem" : short ? "1.08rem" : "1.2rem", lineHeight: 1.5, color: TEXT_MUTED, textWrap: "pretty",
        }}>
          {blurb.map((line, k) => (
            <span key={k} style={{ display: oneCol ? "inline" : "block" }}>{k > 0 && oneCol ? " " : null}{line}</span>
          ))}
        </span>
        <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, marginTop: oneCol ? 10 : short ? 8 : 14 }}>
          <span style={{ display: "flex", flexWrap: "wrap", gap: oneCol ? "4px 18px" : "6px 24px", minWidth: 0 }}>{metaItems}</span>
          {go}
        </span>
      </span>
    );
  };

  // ── The talking room ──
  const said = startLine(firstItem);
  let voiceScene;
  if (phone) {
    voiceScene = empty ? iconDisc("mic") : <DoorOrb size={orbSize} phone />;
  } else if (empty) {
    voiceScene = offLine;
  } else {
    voiceScene = (
      <>
        <DoorOrb size={orbSize} />
        {said && (
          <span style={{
            display: "block", marginTop: oneCol ? 24 : short ? 26 : 34, whiteSpace: "nowrap", textAlign: "center",
            fontFamily: SANS, fontWeight: 600, fontSize: "1.05rem", lineHeight: 1.3, color: TEXT_MID,
          }}>{said}</span>
        )}
      </>
    );
  }

  // ── The typing room ──
  let textScene;
  if (phone) {
    textScene = iconDisc("chat");
  } else if (empty) {
    textScene = offLine;
  } else {
    const imgSize = oneCol ? 30 : 36;
    textScene = (
      <span style={{ width: "100%", display: "flex", flexDirection: "column", gap: oneCol ? 14 : short ? 16 : 22 }}>
        <span style={{ display: "flex", alignItems: "flex-end", gap: oneCol ? 9 : 12 }}>
          <img src="/favicon.png" alt="" width={imgSize} height={imgSize} style={{ width: imgSize, height: imgSize, borderRadius: "50%", flex: "none" }} />
          <span style={{
            maxWidth: "19em", fontFamily: SANS, fontWeight: 500, lineHeight: 1.42, letterSpacing: "-0.005em", color: TEXT,
            background: `rgba(${A},0.07)`,
            ...(oneCol
              ? { padding: "12px 16px", fontSize: "1.04rem", borderRadius: "20px 20px 20px 6px" }
              : short
                ? { padding: "13px 20px 14px", fontSize: "1.16rem", borderRadius: BUBBLE_RADIUS }
                : { padding: "17px 24px 18px", fontSize: "1.3rem", borderRadius: BUBBLE_RADIUS }),
          }}>{coversLine(listed)}</span>
        </span>
        <span className="ob-ch-box" style={{
          display: "flex", flexDirection: "column", justifyContent: "space-between",
          ...(oneCol
            ? { minHeight: 0, gap: 6, padding: "14px 10px 10px 16px", borderRadius: 18 }
            : short
              ? { minHeight: 90, gap: 6, padding: "14px 13px 13px 22px", borderRadius: BOX_RADIUS }
              : { minHeight: 108, gap: 10, padding: "18px 13px 13px 22px", borderRadius: BOX_RADIUS }),
        }}>
          <span style={{
            minWidth: 0, fontFamily: SANS, fontWeight: 500, color: TEXT_MUTED, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
            fontSize: oneCol ? "1.04rem" : short ? "1.06rem" : "1.15rem",
          }}>Type your answer…</span>
          <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <span style={{ minWidth: 0, fontFamily: SANS, fontSize: "0.95rem", fontWeight: 500, color: TEXT_MUTED }}>Short answers are fine.</span>
            <span style={{
              width: oneCol ? 40 : 42, height: oneCol ? 40 : 42, borderRadius: "50%", flex: "none", display: "grid", placeItems: "center",
              background: WHITE, color: ink.text,
            }}>
              <Glyph kind="arrowUp" size={20} />
            </span>
          </span>
        </span>
      </span>
    );
  }

  const logoSize = oneCol ? 30 : 34;

  return (
    <div className="ob-ch-root" style={{
      minHeight: "100vh", background: CHANNEL_GROUND, fontFamily: SANS, color: TEXT,
      ...ringVar(ink), "--ob-ch-a": A, "--ob-ch-ink": groundText,
    }}>
      <div style={{
        maxWidth: 1296, margin: "0 auto", minHeight: "100vh", display: "flex", flexDirection: "column", boxSizing: "border-box",
        padding: oneCol ? "16px 16px 26px" : short ? "20px 48px 18px" : "28px 48px 30px",
      }}>
        <header style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <img src="/favicon.png" alt="" width={logoSize} height={logoSize} style={{ width: logoSize, height: logoSize, borderRadius: "50%", display: "block" }} />
          <span style={{ fontFamily: SANS, fontWeight: 700, fontSize: "1.15rem", letterSpacing: "-0.03em", color: groundText }}>mentorable</span>
        </header>

        <main style={{
          flex: 1, display: "flex", flexDirection: "column", justifyContent: oneCol ? "flex-start" : "center",
          paddingTop: phone ? 18 : oneCol ? 22 : short ? 14 : 26,
        }}>
          <div style={{
            display: "grid", gridTemplateColumns: oneCol ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))",
            columnGap: 24, rowGap: oneCol ? 12 : 0, alignItems: "last baseline",
            marginBottom: phone ? 18 : oneCol ? 20 : short ? 22 : 34,
          }}>
            <motion.h1 {...rise(0)} style={{
              margin: 0, maxWidth: "9.6em", fontFamily: SANS, fontWeight: 800, fontSize: titleSize, lineHeight: 1.02,
              letterSpacing: "-0.032em", wordSpacing: "0.05em", color: TEXT, textWrap: "balance",
            }}>
              Now let's talk it through
            </motion.h1>
            <motion.p {...rise(0.06)} style={{
              margin: 0, maxWidth: "30em", fontFamily: SANS, fontWeight: 500, color: TEXT_MUTED, textWrap: "pretty", ...subStyle,
            }}>
              {canTalk
                ? "We have your list. Now we just need a bit more detail on what you actually did. Pick whichever is easier for you."
                : "This conversation goes through the activities and awards you listed, one at a time."}
            </motion.p>
          </div>

          {empty && (
            <motion.div {...rise(0.1)} id={NOTE_ID} role="note" style={{
              display: "flex", alignItems: "center", gap: 16, marginBottom: 20, background: AMBER_BG,
              border: `1px solid ${AMBER_LINE}`, color: AMBER_TEXT,
              ...(oneCol
                ? { flexWrap: "wrap", padding: 16, borderRadius: 20 }
                : { padding: "14px 16px 14px 22px", borderRadius: NOTE_RADIUS }),
            }}>
              <Glyph kind="alert" size={24} style={{ flex: "none", color: AMBER_TEXT }} />
              <p style={{
                flex: oneCol ? "1 1 70%" : 1, minWidth: 0, margin: 0, fontFamily: SANS, fontSize: "1.02rem", fontWeight: 500,
                lineHeight: 1.5, color: AMBER_TEXT,
              }}>
                <strong style={{ fontWeight: 800 }}>You need at least one activity or award for the conversation.</strong>{" "}
                You didn't list any, so there is nothing for it to ask about yet.
              </p>
              <button type="button" onClick={onBackToForm} className={`ob-ch-btn ${FOCUS_CLASS}`} style={{
                flex: "none", minHeight: 44, padding: "0.7rem 1.4rem", border: "none", borderRadius: PILL, cursor: "pointer",
                background: ink.button.bg, color: ink.button.fg, fontFamily: SANS, fontWeight: 600, fontSize: "0.9rem", lineHeight: 1.2,
              }}>
                Add one
              </button>
            </motion.div>
          )}

          <div className="ob-ch-doors" style={{
            display: "grid", gridTemplateColumns: oneCol ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))",
            gap: phone ? 12 : oneCol ? 14 : 24,
          }}>
            <motion.div {...rise(0.12)} style={{ display: "flex", minWidth: 0 }}>
              <button type="button" disabled={empty} aria-describedby={empty ? NOTE_ID : undefined}
                onClick={() => { if (canTalk) onPick("voice"); }}
                className={`ob-ch-door ob-ch-door-voice ${FOCUS_CLASS}`} style={doorStyle("voice")}>
                <span aria-hidden="true" style={sceneFor("voice")}>{voiceScene}</span>
                {label({
                  name: "Talk out loud",
                  blurb: ["A quick call with Mentorable.", "Usually the fastest way to get through it."],
                  meta: [["clock", "About 3 minutes"], ["mic", "Needs a microphone"]],
                })}
              </button>
            </motion.div>
            <motion.div {...rise(0.2)} style={{ display: "flex", minWidth: 0 }}>
              <button type="button" disabled={empty} aria-describedby={empty ? NOTE_ID : undefined}
                onClick={() => { if (canTalk) onPick("text"); }}
                className={`ob-ch-door ob-ch-door-text ${FOCUS_CLASS}`} style={doorStyle("text")}>
                <span aria-hidden="true" style={sceneFor("text")}>{textScene}</span>
                {label({
                  name: "Type it out",
                  blurb: ["A short back and forth.", "Take as long as you like on each answer."],
                  meta: [["clock", "About 5 minutes"]],
                })}
              </button>
            </motion.div>
          </div>

          {/* Deliberately a quiet line, not a third door: skipping is supported
              but it costs the student advice quality. */}
          <motion.p {...rise(0.3)} style={{
            display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0 12px", margin: 0,
            marginTop: oneCol ? 12 : short ? 8 : 16,
          }}>
            <button type="button" onClick={() => onPick("skip")} disabled={skipping}
              className={`ob-ch-skip ${FOCUS_CLASS}`} style={{
                minHeight: 44, marginLeft: -10, padding: "0 10px", background: "none", border: "none", borderRadius: 10,
                fontFamily: SANS, fontWeight: 700, fontSize: "1rem",
              }}>
              {skipping ? SKIPPING_LABEL : "Skip for now"}
            </button>
            <span style={{ fontFamily: SANS, fontSize: "0.96rem", lineHeight: 1.5, color: TEXT_MUTED }}>
              {canTalk
                ? "We'll only know the names of your activities, so early advice will be more general. You can add the detail any time."
                : "You can add activities and awards from your Portfolio any time."}
            </span>
          </motion.p>
        </main>
      </div>
    </div>
  );
}
