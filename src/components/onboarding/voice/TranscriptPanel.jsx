// The call's transcript, ported from the picked "Call window" layout
// (.claude/mockups/onboarding-options/voice/layouts/window.js, the side window).
// On a desktop it is a second, narrower window beside the call; on a phone it
// rises from the bottom as a sheet (the scrim behind it belongs to CallWindow).
// CallWindow owns the open state and passes the geometry; this file draws the
// window, its list of turns, and handles Escape and focus on open.
//
// Every turn here is something the SDK has already sent as final text: the
// advisor's whole turn, and the student's once it is transcribed. Nothing is
// shown while the student is still talking. See the spec, section 5.

import { useEffect, useLayoutEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";
import { SANS, TEXT, TEXT_MUTED, WHITE, useIntakeInk } from "../intakeTheme.js";
import { FOCUS_CLASS } from "../../ui/tokens.js";
import { Glyph } from "../../ui/Icons.jsx";
import { hexToRgbString } from "../../../lib/theme.js";

const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const HAIR_WARM = "rgba(20,20,19,0.08)";
const BAR_BG = "rgba(250,249,245,0.7)";
const USER_BAR = "rgba(217,115,154,0.6)";   // the student's voice: fixed pink, as in the mock
const USER_NAME = "#9d3d63";
const R_DESK = 24;
const R_PHONE = 26;

const CSS = `
.ob-cw-x { transition: background 0.2s, color 0.2s; }
.ob-cw-x:hover { background: rgba(var(--ob-cw-a), 0.06) !important; color: var(--ob-cw-ink) !important; }
.ob-cw-turn-new { animation: ob-cw-turn-in 0.5s ${EASE} both; }
@keyframes ob-cw-turn-in { from { opacity: 0; transform: translateY(8px); } }
html.ob-still .ob-cw-side, html.ob-still .ob-cw-side * { animation: none !important; transition: none !important; }
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-ob-cw-side]")) {
  const el = document.createElement("style");
  el.dataset.obCwSide = "";
  el.textContent = CSS;
  document.head.appendChild(el);
}

export const formatTime = (s) => {
  const v = Math.max(0, Math.floor(Number(s) || 0));
  return Math.floor(v / 60) + ":" + String(v % 60).padStart(2, "0");
};

/**
 * @param {{ open: boolean, onClose: () => void, transcript: Array<{ id: any, role: "agent"|"user", message: string, at?: number }>,
 *           phone: boolean, top: number, left: number, width: number, height: number, still?: boolean, id?: string,
 *           closeRef?: { current: HTMLElement|null } }} props
 */
export default function TranscriptPanel({ open, onClose, transcript, phone, top, left, width, height, still = false, id, closeRef }) {
  const ink = useIntakeInk();
  const A = hexToRgbString(ink.accent);
  const reduced = !!useReducedMotion();
  const listRef = useRef(null);
  const ownCloseRef = useRef(null);
  const xRef = closeRef || ownCloseRef;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Turns already there when the panel first renders come in still; later ones slide up.
  // A new turn keeps its entrance class until its animation ends (`animatingRef`),
  // so a re-render a moment later (the mode tick, the elapsed clock) cannot cut it short.
  const seenRef = useRef(null);
  if (seenRef.current === null) seenRef.current = new Set((transcript || []).map((t) => t.id));
  const animatingRef = useRef(new Set());
  const animate = !still && !reduced;

  const turns = Array.isArray(transcript) ? transcript : [];
  if (animate) {
    for (const t of turns) if (!seenRef.current.has(t.id)) animatingRef.current.add(t.id);
  } else if (animatingRef.current.size) {
    animatingRef.current.clear();
  }
  const lastId = turns.length ? turns[turns.length - 1].id : null;

  // The newest turn in view: on every new turn and on open.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastId, turns.length, open]);

  // Remember what has been shown, after it rendered with or without its entrance.
  useEffect(() => {
    for (const t of turns) seenRef.current.add(t.id);
  });

  // Opening moves focus to the close button (not on the first render, so a panel
  // that starts open does not grab focus).
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open && !wasOpen.current) {
      try { xRef.current?.focus({ preventScroll: true }); } catch { /* focus is best effort */ }
    }
    wasOpen.current = open;
  }, [open, xRef]);

  // Escape closes, only while open.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape" || e.key === "Esc") {
        e.preventDefault();
        onCloseRef.current?.();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const dur = reduced ? "0.01s" : null;
  const transition = open
    ? (dur ? `opacity ${dur}, transform ${dur}, visibility 0s` : `opacity 0.5s ${EASE} 0.12s, transform 0.7s ${EASE}, visibility 0s`)
    : (dur ? `opacity ${dur}, transform ${dur}, visibility 0s linear ${dur}` : `opacity 0.4s ${EASE}, transform 0.7s ${EASE}, visibility 0s linear 0.7s`);

  const place = phone
    ? {
        left: 12, right: 12, bottom: 12, top: "auto", width: "auto", height,
        borderRadius: R_PHONE,
        opacity: 1,
        transform: open ? "none" : "translateY(calc(100% + 24px))",
        transformOrigin: "center bottom",
        boxShadow: `0 0 0 1px rgba(${A},0.07), 0 -12px 48px -12px rgba(${A},0.28)`,
      }
    : {
        top, left, width, height,
        borderRadius: R_DESK,
        opacity: open ? 1 : 0,
        transform: open ? "none" : "translateX(-48px) scale(0.96)",
        transformOrigin: "left center",
        boxShadow: `0 0 0 1px rgba(${A},0.07), 0 14px 32px -8px rgba(${A},0.14), 0 40px 80px -24px rgba(${A},0.2)`,
      };

  return (
    <aside id={id} aria-label="Transcript" className="ob-cw-side" inert={!open}
      style={{
        position: "absolute", zIndex: 3, background: WHITE, display: "flex", flexDirection: "column", overflow: "hidden",
        visibility: open ? "visible" : "hidden", transition, fontFamily: SANS, color: TEXT,
        "--ob-cw-a": A, "--ob-cw-ink": ink.text,
        ...place,
      }}>
      <div style={{
        flex: "none", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, height: 64,
        padding: "0 10px 0 22px", borderBottom: `1px solid ${HAIR_WARM}`, background: BAR_BG,
      }}>
        <div style={{ minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: "1rem", fontWeight: 700, letterSpacing: "-0.01em", color: TEXT }}>Transcript</h2>
          <p style={{ margin: 0, fontSize: "0.9rem", color: TEXT_MUTED }}>Everything said so far</p>
        </div>
        <button ref={xRef} type="button" className={`${FOCUS_CLASS} ob-cw-x`} aria-label="Close the transcript" onClick={() => onCloseRef.current?.()}
          style={{
            flex: "none", width: 44, height: 44, borderRadius: "50%", border: 0, background: "transparent", color: TEXT_MUTED,
            display: "grid", placeItems: "center", cursor: "pointer", padding: 0,
          }}>
          <Glyph kind="close" size={20} />
        </button>
      </div>

      <div ref={listRef} style={{
        flex: 1, minHeight: 0, overflowY: "auto", padding: "8px 22px 22px", display: "flex", flexDirection: "column",
        overscrollBehavior: "contain",
      }}>
        {turns.length === 0 ? (
          <p style={{ margin: "auto 0", textAlign: "center", color: TEXT_MUTED, fontSize: "0.95rem", lineHeight: 1.6, padding: "0 12px" }}>
            Nothing yet. What you and Mentorable say will show up here.
          </p>
        ) : turns.map((t, i) => {
          const user = t.role === "user";
          const fresh = animate && animatingRef.current.has(t.id);
          return (
            <div key={t.id} className={fresh ? "ob-cw-turn-new" : undefined}
              onAnimationEnd={fresh ? (e) => { if (e.target === e.currentTarget) animatingRef.current.delete(t.id); } : undefined}
              style={{ position: "relative", padding: "14px 0 14px 18px", borderBottom: i < turns.length - 1 ? "1px solid rgba(20,20,19,0.05)" : 0 }}>
              <span aria-hidden="true" style={{
                position: "absolute", left: 0, top: 18, bottom: 16, width: 3, borderRadius: 3,
                background: user ? USER_BAR : `rgba(${A},0.55)`,
              }} />
              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, marginBottom: 4 }}>
                <span style={{ fontSize: "0.9rem", fontWeight: 700, color: user ? USER_NAME : ink.text }}>{user ? "You" : "Mentorable"}</span>
                <span style={{ fontSize: "0.9rem", fontWeight: 500, color: TEXT_MUTED, fontVariantNumeric: "tabular-nums" }}>{formatTime(t.at)}</span>
              </div>
              <p style={{ margin: 0, fontSize: "1rem", lineHeight: 1.6, color: user ? TEXT_MUTED : TEXT, overflowWrap: "anywhere" }}>{t.message}</p>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
