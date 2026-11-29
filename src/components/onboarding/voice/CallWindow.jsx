// The voice call, "Call window" (picked mock: .claude/mockups/onboarding-options/
// voice/layouts/window.js, with the "Globe of dust" orb and the "Blue ink fill"
// spoken line). The call lives in one large rounded window over a soft pastel
// ground: a slim bar on top (the live dot, a chip saying who is talking with a
// small level meter, the timer, a hairline filling over the three minutes), the
// orb on the left and the line being said on the right, and round controls
// under the window. The transcript is a second window that opens beside it (on
// a phone, a sheet from the bottom).
//
// One component for both phases, so the orb carries on from the ready screen
// into the call: "ready" replaces VoiceConfirmPhase (the microphone note, Start
// the call with its loading state, Type it out instead) and "live" replaces
// ActivePhase (the timer with its last thirty seconds, the wrapping-up notice,
// the transcript, End conversation). Every size comes from this component's
// own box (ResizeObserver), never the viewport. See the spec, section 5.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { AMBER_BG, AMBER_TEXT, SANS, TEXT, TEXT_MUTED, WHITE, useIntakeInk } from "../intakeTheme.js";
import { AMBER_EDGE, FOCUS_CLASS, ringVar } from "../../ui/tokens.js";
import { Glyph } from "../../ui/Icons.jsx";
import { Notice } from "../../ui/kit.jsx";
import Spinner from "../../common/Spinner.jsx";
import { hexToRgbString, readableOn } from "../../../lib/theme.js";
import DustOrb from "./DustOrb.jsx";
import SpokenLine from "./SpokenLine.jsx";
import TranscriptPanel, { formatTime } from "./TranscriptPanel.jsx";
import { levelOf } from "./useSpokenLine.js";

const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const HAIR_WARM = "rgba(20,20,19,0.08)";
const BAR_BG = "rgba(250,249,245,0.7)";
const R_WIN = 28;
const R_WIN_PHONE = 26;

// The ground, verbatim from window.js (fixed art).
const GROUND = [
  "radial-gradient(ellipse 60% 50% at 50% 46%, rgba(255, 255, 255, 0.75) 0%, rgba(255, 255, 255, 0) 70%)",
  "radial-gradient(ellipse 70% 60% at 12% 0%, rgba(214, 210, 243, 0.55) 0%, rgba(214, 210, 243, 0) 60%)",
  "radial-gradient(ellipse 70% 60% at 92% 100%, rgba(247, 211, 218, 0.45) 0%, rgba(247, 211, 218, 0) 60%)",
  "linear-gradient(180deg, #eceff8 0%, #f1eff4 55%, #f5f0eb 100%)",
].join(", ");
// The window body's glow pooled behind the orb; --ob-cw-glow is written by the frame loop.
const BODY_DESK = [
  "radial-gradient(ellipse 38% 72% at 22% 50%, rgba(219, 214, 248, var(--ob-cw-glow, 0.3)) 0%, rgba(244, 228, 240, calc(var(--ob-cw-glow, 0.3) * 0.45)) 44%, rgba(255, 255, 255, 0) 76%)",
  "radial-gradient(ellipse 50% 60% at 100% 100%, rgba(243, 236, 228, 0.55) 0%, rgba(255, 255, 255, 0) 70%)",
  "#fff",
].join(", ");
const BODY_PHONE = [
  "radial-gradient(ellipse 70% 46% at 50% 34%, rgba(219, 214, 248, var(--ob-cw-glow, 0.3)) 0%, rgba(244, 228, 240, calc(var(--ob-cw-glow, 0.3) * 0.45)) 44%, rgba(255, 255, 255, 0) 76%)",
  "#fff",
].join(", ");

// The student's voice is pink in the chip, as in the mock (fixed art).
const USER_CHIP = "rgba(217,115,154,0.12)";
const USER_BARS = "#d9739a";
const WAIT_CHIP = "rgba(20,20,19,0.05)";
const WAIT_BARS = "#b8bccb";

const SHAPE = [0.7, 1, 0.85, 0.55];
const BAR_REST = 0.22;

const CSS = `
.ob-cw-dot-live { animation: ob-cw-beat 2.4s ease-in-out infinite; }
@keyframes ob-cw-beat { 50% { box-shadow: 0 0 0 7px rgba(var(--ob-cw-a), 0.05); } }
.ob-cw-ctl { -webkit-tap-highlight-color: transparent; }
.ob-cw-ctl.${FOCUS_CLASS}:focus-visible { outline: none; }
.ob-cw-ctl.${FOCUS_CLASS}:focus-visible .ob-cw-disc { outline: 3px solid var(--ag-ring); outline-offset: 3px; }
.ob-cw-disc { transition: transform .25s ${EASE}, background .2s, color .2s, box-shadow .25s;
  box-shadow: 0 0 0 1px rgba(var(--ob-cw-a), 0.08), 0 10px 26px -6px rgba(var(--ob-cw-a), 0.22); }
.ob-cw-end .ob-cw-disc { box-shadow: 0 12px 28px -8px rgba(20, 20, 19, 0.45); }
.ob-cw-start .ob-cw-disc { box-shadow: 0 0 0 8px rgba(var(--ob-cw-a), 0.16), 0 0 0 18px rgba(var(--ob-cw-a), 0.07), 0 16px 40px -6px rgba(var(--ob-cw-a), 0.6); }
.ob-cw-start.ob-cw-phone .ob-cw-disc { box-shadow: 0 0 0 6px rgba(var(--ob-cw-a), 0.16), 0 0 0 13px rgba(var(--ob-cw-a), 0.07), 0 12px 30px -6px rgba(var(--ob-cw-a), 0.6); }
.ob-cw-ctl:hover:not(:disabled) .ob-cw-disc { transform: translateY(-2px); box-shadow: 0 0 0 1px rgba(var(--ob-cw-a), 0.14), 0 16px 32px -8px rgba(var(--ob-cw-a), 0.3); }
.ob-cw-ctl:active:not(:disabled) .ob-cw-disc { transform: scale(0.96); }
.ob-cw-ctl.ob-cw-end:hover:not(:disabled) .ob-cw-disc { box-shadow: 0 12px 28px -8px rgba(20, 20, 19, 0.45); }
.ob-cw-ctl.ob-cw-start:hover:not(:disabled) .ob-cw-disc { box-shadow: 0 0 0 9px rgba(var(--ob-cw-a), 0.2), 0 0 0 20px rgba(var(--ob-cw-a), 0.09), 0 20px 44px -6px rgba(var(--ob-cw-a), 0.7); }
.ob-cw-ctl.ob-cw-start.ob-cw-phone:hover:not(:disabled) .ob-cw-disc { box-shadow: 0 0 0 7px rgba(var(--ob-cw-a), 0.2), 0 0 0 15px rgba(var(--ob-cw-a), 0.09), 0 14px 34px -6px rgba(var(--ob-cw-a), 0.7); }
.ob-cw-ping::after { content: ""; position: absolute; inset: 0; border-radius: 50%; border: 2px solid rgba(var(--ob-cw-a), 0.55);
  opacity: 0; animation: ob-cw-ping 2.4s cubic-bezier(0.2, 0.6, 0.35, 1) infinite; pointer-events: none; }
@keyframes ob-cw-ping { 0% { transform: scale(1); opacity: 0.8; } 100% { transform: scale(1.75); opacity: 0; } }
.ob-cw-fade { animation: ob-cw-fade 0.3s ${EASE} both; }
@keyframes ob-cw-fade { from { opacity: 0; transform: translate(-50%, 6px); } to { opacity: 1; transform: translate(-50%, 0); } }
@media (prefers-reduced-motion: reduce) {
  .ob-cw-dot-live, .ob-cw-ping::after, .ob-cw-fade { animation: none !important; }
  .ob-cw-disc { transition-duration: .01s !important; }
  .ob-cw-ctl:hover:not(:disabled) .ob-cw-disc, .ob-cw-ctl:active:not(:disabled) .ob-cw-disc { transform: none; }
}
html.ob-still .ob-cw-root, html.ob-still .ob-cw-root *, html.ob-still .ob-cw-root *::before, html.ob-still .ob-cw-root *::after { animation: none !important; transition: none !important; }
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-ob-cw]")) {
  const el = document.createElement("style");
  el.dataset.obCw = "";
  el.textContent = CSS;
  document.head.appendChild(el);
}

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const safe = (fn) => { try { const v = Number(fn ? fn() : 0); return Number.isFinite(v) ? v : 0; } catch { return 0; } };

/** The chip bars' and glow's targets for one frame (the mock's frame(), window.js L354 to L367). */
function targets({ live, mode, level, clock, reduced, still }) {
  const k = reduced ? 0.35 : 1;
  const lv = live ? level : 0;
  const bars = SHAPE.map((sh, i) => {
    const wob = still || reduced ? 0 : 0.18 * Math.sin(clock * (7 + i * 2.3) + i * 1.7);
    let t = BAR_REST + k * clamp01(lv * sh * (1 + wob)) * 0.78;
    if (live && (mode === "thinking" || mode === "connecting")) {
      t = BAR_REST + 0.12 * (still ? 0.5 : 0.5 + 0.5 * Math.sin(clock * 3 - i * 0.9));
    }
    return t;
  });
  const glow = (live ? 0.3 : 0.22) + (mode === "agent" ? 0.3 : mode === "user" ? 0.18 : 0) * (0.45 + 0.55 * lv) * k;
  return { bars, glow };
}

/**
 * @param {{
 *   phase: "ready"|"live", loading?: boolean, mode: "idle"|"connecting"|"agent"|"user"|"thinking",
 *   elapsed: number, maxSeconds: number, transcript: Array<{ id: any, role: "agent"|"user", message: string, at?: number }>,
 *   sampleLine: () => object, getOutputVolume: () => number, getInputVolume: () => number,
 *   onStart: () => void, onTypeInstead: () => void, onEnd: () => void,
 *   defaultPanelOpen?: boolean, still?: boolean, stillClock?: number, stillModeAge?: number,
 * }} props
 */
export default function CallWindow({
  phase = "ready",
  loading = false,
  mode = "idle",
  elapsed = 0,
  maxSeconds = 180,
  transcript = [],
  sampleLine,
  getOutputVolume,
  getInputVolume,
  onStart,
  onTypeInstead,
  onEnd,
  defaultPanelOpen = false,
  still = false,
  stillClock,      // harness only: the orb's clock in a still frame (the lab uses 4 + t)
  stillModeAge,    // harness only: seconds since the mode began, in a still frame
}) {
  const ink = useIntakeInk();
  const A = hexToRgbString(ink.accent);
  const reduced = !!useReducedMotion();
  const live = phase === "live";
  const panelId = useId();

  // ── The box ──────────────────────────────────────────────────────────────
  const rootRef = useRef(null);
  const [box, setBox] = useState({ W: 0, H: 0 });
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const read = () => {
      const r = el.getBoundingClientRect();
      const W = Math.round(r.width), H = Math.round(r.height);
      setBox((b) => (b.W === W && b.H === H ? b : { W, H }));
    };
    read();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", read);
      return () => window.removeEventListener("resize", read);
    }
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { W, H } = box;
  const compact = W <= 1100;
  const phone = W <= 760;

  // The geometry is written in the root's container units (the root is a size
  // container), so it follows the box on the very frame it changes; the
  // ResizeObserver only decides which of the three layouts applies.
  const winH = phone ? "max(240px, 100cqh - 198px)" : "clamp(380px, 100cqh - 236px, 624px)";
  const winW = phone ? "(100cqw - 24px)" : compact ? "(100cqw - 64px)" : "min(1100px, 100cqw - 112px)";
  const T = phone ? "(100cqw - 24px)" : compact ? "(100cqw - 64px)" : "min(1240px, 100cqw - 112px)";
  const pw = compact ? 340 : 372;
  const GAP = 20;
  const colTop = phone ? "70px" : `calc((100cqh - ${winH} - 124px) / 2 + 10px)`;

  // ── The transcript panel ─────────────────────────────────────────────────
  const [panelOpen, setPanelOpen] = useState(!!defaultPanelOpen);
  const open = live && panelOpen;
  const trBtnRef = useRef(null);
  const closePanel = useCallback(() => setPanelOpen(false), []);
  const togglePanel = useCallback(() => setPanelOpen((o) => !o), []);
  // Closing (the close button, Escape or the scrim) gives focus back to the Transcript control.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open && live) {
      const a = typeof document !== "undefined" ? document.activeElement : null;
      const lost = !a || a === document.body || !rootRef.current?.contains(a) || a.closest?.(".ob-cw-side");
      if (lost) { try { trBtnRef.current?.focus({ preventScroll: true }); } catch { /* best effort */ } }
    }
    wasOpen.current = open;
  }, [open, live]);

  const colLeft = phone ? "12px" : open ? `calc((100cqw - ${T}) / 2)` : `calc((100cqw - ${winW}) / 2)`;
  const colWidth = phone ? `calc${winW}` : open ? `calc(${T} - ${pw + GAP}px)` : `calc(${winW})`;
  const panelLeft = `calc((100cqw - ${T}) / 2 + ${T} - ${pw}px)`;
  const sheetH = "min(74cqh, 620px)";

  // ── Levels, normalised for the orb (stable getters reading refs) ─────────
  const outRef = useRef(getOutputVolume);
  const inRef = useRef(getInputVolume);
  outRef.current = getOutputVolume;
  inRef.current = getInputVolume;
  const getAgentLevel = useCallback(() => levelOf(safe(outRef.current), "out"), []);
  const getUserLevel = useCallback(() => levelOf(safe(inRef.current), "in"), []);

  // ── The frame loop: the chip's bars and the body's glow, through refs ────
  const barRefs = useRef([]);
  const bodyRef = useRef(null);
  const loopState = useRef({ mode, live, reduced });
  loopState.current = { mode, live, reduced };
  const measured = W > 0 && H > 0;

  // The bars' and glow's current values, kept across loop restarts; written to the DOM only when they change.
  const anim = useRef({ lv: [BAR_REST, BAR_REST, BAR_REST, BAR_REST], glow: 0.3, shown: { bars: ["", "", "", ""], glow: "" } });
  const writeAnim = useCallback(() => {
    const a = anim.current;
    for (let i = 0; i < 4; i++) {
      const v = "scaleY(" + a.lv[i].toFixed(3) + ")";
      const el = barRefs.current[i];
      if (el && a.shown.bars[i] !== v) { a.shown.bars[i] = v; el.style.transform = v; }
    }
    const g = a.glow.toFixed(3);
    if (bodyRef.current && a.shown.glow !== g) { a.shown.glow = g; bodyRef.current.style.setProperty("--ob-cw-glow", g); }
  }, []);
  const levelNow = useCallback((m) => (m === "agent" ? getAgentLevel() : m === "user" ? getUserLevel() : 0), [getAgentLevel, getUserLevel]);

  // Ready, or a still frame: one settled frame, no loop.
  useLayoutEffect(() => {
    if (!measured || (live && !still)) return;
    const a = anim.current;
    a.shown = { bars: ["", "", "", ""], glow: "" };
    const t = targets({ live, mode, level: levelNow(mode), clock: 0, reduced, still: true });
    for (let i = 0; i < 4; i++) a.lv[i] = t.bars[i];
    a.glow = t.glow;
    writeAnim();
  }, [measured, live, still, mode, reduced, phone, levelNow, writeAnim]);

  // Live: one animation frame loop, stopped when hidden and on unmount. Mode and motion are read from a ref.
  useEffect(() => {
    if (!measured || !live || still) return undefined;
    anim.current.shown = { bars: ["", "", "", ""], glow: "" };
    let raf = 0, alive = true, last = 0;
    const t0 = performance.now();
    const tick = (ts) => {
      raf = 0;
      if (!alive || document.hidden) return;
      raf = requestAnimationFrame(tick);
      const dt = last ? Math.min(0.25, (ts - last) / 1000) : 1 / 60;
      last = ts;
      const s = loopState.current;
      const a = anim.current;
      const t = targets({ live: s.live, mode: s.mode, level: levelNow(s.mode), clock: (ts - t0) / 1000, reduced: s.reduced, still: false });
      const kb = 1 - Math.exp(-18 * dt), kg = 1 - Math.exp(-4 * dt);
      for (let i = 0; i < 4; i++) a.lv[i] += (t.bars[i] - a.lv[i]) * kb;
      a.glow += (t.glow - a.glow) * kg;
      writeAnim();
    };
    const start = () => { if (alive && !raf && !document.hidden) { last = 0; raf = requestAnimationFrame(tick); } };
    const onVis = () => { if (document.hidden) { if (raf) cancelAnimationFrame(raf); raf = 0; } else start(); };
    start();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      if (raf) cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [measured, live, still, phone, levelNow, writeAnim]);

  // ── What the bar says ────────────────────────────────────────────────────
  const max = Math.max(1, maxSeconds || 180);
  const shownElapsed = clamp(Math.floor(elapsed || 0), 0, max);
  const low = live && elapsed >= max - 30;
  const wrapping = live && elapsed >= max - 5;
  const chip = live && mode === "agent" ? "agent" : live && mode === "user" ? "user" : "wait";
  const chipBg = chip === "agent" ? `rgba(${A},0.07)` : chip === "user" ? USER_CHIP : WAIT_CHIP;
  const barsBg = chip === "agent" ? ink.accent : chip === "user" ? USER_BARS : WAIT_BARS;
  const fillPct = !live ? 0 : low ? 100 : clamp01(shownElapsed / max) * 100;

  const orbSize = phone
    ? (live ? "min(44cqh, 80cqw)" : "min(34cqh, 60cqw)")
    : (live ? "min(360px, 33cqw, 68cqh)" : "min(320px, 30cqw, 60cqh)");
  const move = reduced ? "0.01s" : `0.7s ${EASE}`;

  return (
    <div ref={rootRef} className="ob-cw-root"
      style={{
        position: "relative", width: "100%", height: "100%", overflow: "hidden", containerType: "size",
        background: GROUND, color: TEXT, fontFamily: SANS, ...ringVar(ink), "--ob-cw-a": A, "--ob-cw-ink": ink.text,
      }}>
      {measured && (
        <>
          {/* Brand */}
          <div style={{ position: "absolute", zIndex: 4, top: phone ? 22 : 24, left: phone ? 22 : compact ? 24 : 32, display: "flex", alignItems: "center", gap: 10 }}>
            <img src="/favicon.png" alt="" width={phone ? 30 : 34} height={phone ? 30 : 34}
              style={{ width: phone ? 30 : 34, height: phone ? 30 : 34, borderRadius: "50%", display: "block" }} />
            <span style={{ fontFamily: SANS, fontWeight: 700, fontSize: "1.15rem", letterSpacing: "-0.03em", color: readableOn(ink.accent, "#e1e1f6", 4.5) }}>mentorable</span>
          </div>

          {/* The call column: the window and the controls under it */}
          <div style={{
            position: "absolute", zIndex: 2, top: colTop, left: colLeft, width: colWidth,
            display: "flex", flexDirection: "column", alignItems: "center", gap: phone ? 16 : 22,
            transition: `left ${move}, width ${move}`,
          }}>
            <section aria-label="Mentorable call" style={{
              position: "relative", width: "100%", height: `calc(${winH})`, borderRadius: phone ? R_WIN_PHONE : R_WIN, background: WHITE,
              display: "flex", flexDirection: "column", overflow: "hidden", isolation: "isolate",
              boxShadow: `inset 0 1px 0 rgba(255,255,255,0.9), 0 0 0 1px rgba(${A},0.07), 0 2px 4px rgba(20,20,19,0.04), 0 14px 32px -8px rgba(${A},0.14), 0 48px 96px -24px rgba(${A},0.22)`,
            }}>
              {/* The bar */}
              <header style={{
                flex: "none", position: "relative", height: phone ? 54 : 64, display: "flex", alignItems: "center", justifyContent: "space-between",
                gap: 16, padding: phone ? "0 10px 0 18px" : "0 16px 0 24px", borderBottom: `1px solid ${HAIR_WARM}`, background: BAR_BG, overflow: "hidden",
              }}>
                <div style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}>
                  <span aria-hidden="true" className={live ? "ob-cw-dot-live" : undefined} style={{
                    flex: "none", width: 9, height: 9, borderRadius: "50%",
                    background: live ? ink.accent : "#c7c9d4",
                    boxShadow: live ? `0 0 0 4px rgba(${A},0.16)` : "0 0 0 4px rgba(199,201,212,0.25)",
                  }} />
                  <div aria-hidden="true" style={{
                    display: "inline-flex", alignItems: "center", gap: 9, height: phone ? 34 : 36, padding: "0 15px 0 12px", borderRadius: 999,
                    background: chipBg, fontSize: "0.95rem", fontWeight: 700, color: TEXT, whiteSpace: "nowrap", transition: "background .3s",
                  }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 3, height: 18 }}>
                      {SHAPE.map((_, i) => (
                        <i key={i} ref={(el) => { barRefs.current[i] = el; }} style={{
                          display: "block", width: 3, height: 18, borderRadius: 2, background: barsBg,
                          transform: `scaleY(${BAR_REST})`, transformOrigin: "center", transition: "background .3s",
                        }} />
                      ))}
                    </span>
                    <span>{chip === "user" ? "You" : "Mentorable"}</span>
                  </div>
                </div>

                <span role="timer" style={{
                  display: "inline-flex", alignItems: "baseline", gap: 6, height: 38, lineHeight: "38px", padding: "0 14px", borderRadius: 999,
                  fontWeight: 700, fontSize: "1rem", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap",
                  color: !live ? TEXT_MUTED : low ? AMBER_TEXT : TEXT,
                  background: !live ? "transparent" : low ? AMBER_BG : `rgba(${A},0.05)`,
                  transition: "background .3s, color .3s",
                }}>
                  {low ? (
                    <>
                      {formatTime(max - shownElapsed)}
                      <small style={{ fontSize: "0.92rem", fontWeight: 500, color: AMBER_TEXT }}>left</small>
                    </>
                  ) : (
                    <>
                      {formatTime(live ? shownElapsed : 0)}
                      {!phone && <small style={{ fontSize: "0.92rem", fontWeight: 500, color: TEXT_MUTED }}>of {formatTime(max)}</small>}
                    </>
                  )}
                </span>

                {/* The hairline: fills over the call; amber and full width in the last thirty seconds */}
                <div aria-hidden="true" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: low ? 3 : 2 }}>
                  <div style={{
                    height: "100%", width: fillPct + "%", borderRadius: low ? 0 : "0 2px 2px 0",
                    background: low ? `linear-gradient(90deg, rgba(217,119,6,0.55), ${AMBER_EDGE} 40%)` : `linear-gradient(90deg, rgba(${A},0.5), ${ink.accent})`,
                    transition: "width 1s linear",
                  }} />
                </div>
              </header>

              {/* The body: orb left, line right (stacked on a phone) */}
              <div ref={bodyRef} style={{
                position: "relative", flex: 1, minHeight: 0, containerType: "size",
                background: phone ? BODY_PHONE : BODY_DESK, "--ob-cw-glow": live ? 0.3 : 0.22,
              }}>
                <div style={phone ? {
                  position: "absolute", inset: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gridTemplateRows: "auto auto",
                  justifyItems: "center", alignContent: "center", rowGap: "clamp(14px, 4cqh, 32px)", padding: "2cqh 22px 4cqh",
                } : {
                  position: "absolute", inset: 0, display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", alignItems: "center",
                  columnGap: "5.5cqw", padding: "0 6.5cqw 0 5cqw",
                }}>
                  <div style={{
                    gridColumn: 1, gridRow: 1, flex: "none", position: "relative", overflow: "visible",
                    width: orbSize, height: orbSize, transition: `width ${move}, height ${move}`,
                  }}>
                    <DustOrb mode={mode} live={live} getAgentLevel={getAgentLevel} getUserLevel={getUserLevel}
                      still={still} clock={stillClock ?? 10} modeAge={stillModeAge ?? 0.6} />
                  </div>

                  {live ? (
                    <div style={{
                      gridColumn: phone ? 1 : 2, gridRow: phone ? 2 : 1, minWidth: 0, width: "100%", minHeight: "2.6em",
                      textAlign: phone ? "center" : "left", color: TEXT,
                      fontSize: phone ? "clamp(1.4rem, 6.6cqw, 1.8rem)" : "clamp(1.5rem, 4.5cqw, 3.2rem)",
                    }}>
                      <SpokenLine mode={mode} sample={sampleLine} still={still} />
                    </div>
                  ) : (
                    <div style={{
                      gridColumn: phone ? 1 : 2, gridRow: phone ? 2 : 1, display: "flex", flexDirection: "column",
                      alignItems: phone ? "center" : "flex-start", textAlign: phone ? "center" : "left", gap: phone ? 12 : 18, maxWidth: "34rem",
                    }}>
                      <h1 style={{
                        margin: 0, fontWeight: 800, fontSize: phone ? "2.1rem" : "clamp(2rem, 5cqw, 3.6rem)", lineHeight: 1.02,
                        letterSpacing: "-0.035em", color: TEXT,
                      }}>Ready when you are</h1>
                      <p style={{
                        margin: 0, maxWidth: "30rem", fontSize: phone ? "1rem" : "clamp(1.05rem, 1.7cqw, 1.2rem)", lineHeight: 1.6, color: TEXT_MUTED,
                      }}>Your browser will ask for microphone access, then we'll start straight away.</p>
                    </div>
                  )}
                </div>

                {wrapping && (
                  <div className="ob-cw-fade" style={{ position: "absolute", left: "50%", bottom: 20, transform: "translateX(-50%)", width: "max-content", maxWidth: "90%", zIndex: 1 }}>
                    <Notice tone="warn">You've reached the maximum time for this call. Wrapping up now.</Notice>
                  </div>
                )}
              </div>
            </section>

            {/* The controls */}
            <div style={{
              display: "flex", alignItems: "flex-start", justifyContent: "center", minHeight: phone ? 96 : 102,
              gap: live ? (phone ? 28 : 40) : (phone ? 40 : 56),
            }}>
              {live ? (
                <>
                  <Control ref={trBtnRef} label="Transcript" onClick={togglePanel} ariaExpanded={open} ariaControls={panelId}
                    disc={{ background: open ? ink.button.bg : WHITE, color: open ? ink.button.fg : TEXT }}>
                    <Glyph kind="lines" size={22} />
                  </Control>
                  <Control label="End conversation" className="ob-cw-end" onClick={() => onEnd?.()}
                    disc={{ background: TEXT, color: "#fff" }}>
                    <Glyph kind="hangup" size={24} />
                  </Control>
                </>
              ) : (
                <>
                  <Control label="Type it out instead" onClick={() => onTypeInstead?.()} disabled={loading}
                    gap={phone ? 18 : 24} style={{ opacity: loading ? 0.55 : 1 }}
                    disc={{ margin: phone ? "2px 0" : "8px 0" }}>
                    <Glyph kind="keyboard" size={22} />
                  </Control>
                  <Control label={loading ? "Connecting…" : "Start the call"} onClick={() => onStart?.()} disabled={loading} busy={loading}
                    className={`ob-cw-start${phone ? " ob-cw-phone" : ""}`} gap={phone ? 18 : 24}
                    labelStyle={{ color: TEXT, fontWeight: 700, fontSize: "1rem" }}
                    discClass={loading ? undefined : "ob-cw-ping"}
                    disc={{
                      position: "relative", width: phone ? 64 : 76, height: phone ? 64 : 76, margin: 0,
                      background: ink.button.bg, color: ink.button.fg,
                    }}>
                    {loading ? <Spinner size={22} color="#ffffff" /> : <Glyph kind="mic" size={26} />}
                  </Control>
                </>
              )}
            </div>
          </div>

          {/* The phone's scrim behind the transcript sheet */}
          {phone && (
            <div aria-hidden="true" className="ob-cw-scrim" onClick={closePanel} style={{
              position: "absolute", inset: 0, zIndex: 3, background: "rgba(28,32,52,0.22)",
              opacity: open ? 1 : 0, pointerEvents: open ? "auto" : "none", transition: reduced ? "opacity .01s" : "opacity .4s",
            }} />
          )}

          {live && (
            <TranscriptPanel id={panelId} open={open} onClose={closePanel} transcript={transcript} phone={phone}
              top={colTop} left={panelLeft} width={pw} height={phone ? sheetH : `calc(${winH})`} still={still} />
          )}
        </>
      )}
    </div>
  );
}

/** One round control: a disc with its label under it, all one button. */
function Control({ ref, label, onClick, disabled = false, busy = false, className = "", disc, discClass, gap = 8, labelStyle, style,
  ariaExpanded, ariaControls, children }) {
  return (
    <button ref={ref} type="button" onClick={onClick} disabled={disabled} aria-busy={busy || undefined}
      aria-expanded={ariaExpanded === undefined ? undefined : ariaExpanded} aria-controls={ariaControls}
      className={`${FOCUS_CLASS} ob-cw-ctl ${className}`.trim()}
      style={{
        display: "flex", flexDirection: "column", alignItems: "center", gap, border: 0, background: "none", padding: 0,
        color: TEXT_MUTED, fontFamily: SANS, fontWeight: 600, fontSize: "0.92rem", lineHeight: "normal", whiteSpace: "nowrap",
        cursor: disabled ? "default" : "pointer", minWidth: 44, transition: "opacity .2s", ...style,
      }}>
      <span aria-hidden="true" className={`ob-cw-disc${discClass ? " " + discClass : ""}`} style={{
        width: 60, height: 60, borderRadius: "50%", display: "grid", placeItems: "center", background: WHITE, color: TEXT,
        margin: "6px 0", ...disc,
      }}>
        {children}
      </span>
      <span style={labelStyle}>{label}</span>
    </button>
  );
}
