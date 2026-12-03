import { Easing, Img, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { CLAMP } from "../../../kit/motion.js";
import { PhoneFrame, SCREEN } from "../../../kit/PhoneFrame.jsx";
import { Tap } from "../../../kit/Tap.jsx";
import { Insert, SANS } from "./appKit.jsx";
// The landing page's own photo (Billy Huynh on Unsplash, Unsplash License).
import heroClouds from "../../../../../public/hero-clouds.jpg";

// 4.2 s, under "Then I found Mentorable, an app that helps high schoolers get
// ready for college applications."
// The first thing a new student sees: mentorable.net on a phone
// (src/pages/LandingPage.jsx, Navbar and Hero at a phone's width), the
// wordmark top left. It plays the page's own first load: the headline, the
// line under it and the two buttons rise and fade in on their own delays
// (0.05, 0.22 and 0.38 s after the 60 ms the page waits), the headline's
// shimmer runs, and a thumb presses Get Started in the bar at the end.
//
// The landing page keeps its own fixed blue, not the student's accent: no one
// has signed in yet. Its tokens live inside LandingPage.jsx (which imports the
// Supabase client), so the few it uses are copied here.

const P = "#1d4ed8";
const BG = "#faf8f4";
const FG = "#141413";

// iOS Safari sizes 100vh to the page with its bars tucked away, so the hero
// runs a little past what shows under the status bar at first.
const HERO_H = 716;
const SHOWN_AT = 0.06;          // the page flips `shown` after 60 ms
const ENTER = 0.9;              // each block's rise, in seconds
const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const TAP = 102;                // Get Started, pressed

function ArrowRight({ color = "#fff", size = 17 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
    </svg>
  );
}

/** The page's enter(delay): opacity and a 24px rise over 0.9 s. */
function useEnter(delay) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = interpolate(frame / fps, [SHOWN_AT + delay, SHOWN_AT + delay + ENTER], [0, 1], { ...CLAMP, easing: EASE });
  return { opacity: p, transform: `translateY(${(1 - p) * 24}px)` };
}

function SolidBtn({ children, style, pressed = false }) {
  return (
    <span style={{ fontFamily: SANS, fontSize: "0.92rem", fontWeight: 600, color: "#fff", background: P, borderRadius: 999,
      padding: "0.9rem 1.9rem", display: "inline-flex", alignItems: "center", gap: 8, whiteSpace: "nowrap",
      boxShadow: "0 6px 24px rgba(37,99,235,0.35)", transform: pressed ? "scale(0.97)" : undefined, ...style }}>
      {children}
    </span>
  );
}

function Navbar({ pressed = false }) {
  return (
    <div style={{ position: "absolute", top: 0, left: 0, right: 0, zIndex: 5, padding: "1.05rem 20px", display: "flex",
      alignItems: "center", justifyContent: "space-between", gap: "0.75rem" }}>
      <div style={{ fontFamily: SANS, fontWeight: 700, fontSize: "1.15rem", letterSpacing: "-0.03em", color: P }}>mentorable</div>
      <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
        <span style={{ fontFamily: SANS, fontSize: "0.92rem", fontWeight: 500, color: "#1a1a1a", whiteSpace: "nowrap" }}>Log In</span>
        <SolidBtn pressed={pressed} style={{ padding: "0.62rem 1.05rem", fontSize: "0.82rem", gap: 6 }}>Get Started <ArrowRight /></SolidBtn>
      </div>
    </div>
  );
}

function Hero({ frame, fps }) {
  const head = useEnter(0.05);
  const line = useEnter(0.22);
  const buttons = useEnter(0.38);
  // The headline's shimmer: background-position -200% to 200% every 5 s.
  const shimmer = -200 + ((frame / fps / 5) % 1) * 400;
  const bob = Math.sin(((frame / fps) / 1.6) * Math.PI * 2 - Math.PI / 2) * 4.5 + 4.5;
  return (
    <section style={{ position: "relative", height: HERO_H, overflow: "hidden", background: "#cfe0f2" }}>
      <Img src={heroClouds} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover",
        filter: "brightness(1.07) saturate(0.92)" }} />
      <div style={{ position: "absolute", inset: 0,
        background: "linear-gradient(to bottom, rgba(255,255,255,0.72) 0%, rgba(255,255,255,0.6) 25%, rgba(255,255,255,0.3) 50%, rgba(250,248,244,0.7) 75%, #faf8f4 100%)" }} />
      <div style={{ position: "absolute", inset: 0,
        background: "radial-gradient(ellipse 80% 55% at 50% 42%, rgba(255,255,255,0.42) 0%, transparent 62%)" }} />
      <div style={{ position: "relative", zIndex: 2, height: "100%", display: "flex", flexDirection: "column", alignItems: "center",
        justifyContent: "center", textAlign: "center", padding: "0 1.5rem", paddingBottom: HERO_H * 0.06, boxSizing: "border-box" }}>
        <h1 style={{ ...head, fontFamily: SANS, fontWeight: 700, fontSize: "3.2rem", lineHeight: 1.05, letterSpacing: "-0.04em",
          margin: 0, maxWidth: "14ch", paddingBottom: "0.08em",
          background: "linear-gradient(110deg, #1d3fbb 0%, #1d4ed8 30%, #60a5fa 48%, #1d4ed8 66%, #1a36a8 100%)",
          backgroundSize: "200% auto", backgroundPosition: `${shimmer}% center`, WebkitBackgroundClip: "text",
          backgroundClip: "text", WebkitTextFillColor: "transparent", color: "transparent",
          filter: "drop-shadow(0 2px 32px rgba(29,78,216,0.25))" }}>
          Expert guidance for every student.
        </h1>
        <p style={{ ...line, fontFamily: SANS, fontSize: "1rem", lineHeight: 1.7, color: "#000000", fontWeight: 600,
          maxWidth: 540, margin: "1.8rem 0 0", textShadow: "0 1px 18px rgba(255,255,255,0.7)" }}>
          Your personal college application advisor. Closing the gap between expert guidance and what families can afford.
        </p>
        <div style={{ ...buttons, display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 14, marginTop: "2.4rem" }}>
          <SolidBtn>Get Started <ArrowRight /></SolidBtn>
          <span style={{ fontFamily: SANS, fontSize: "0.92rem", fontWeight: 600, color: P, background: "rgba(255,255,255,0.6)",
            border: `1.5px solid ${P}`, borderRadius: 999, padding: "0.9rem 1.9rem", display: "inline-flex", alignItems: "center",
            gap: 8 }}>
            How it works
          </span>
        </div>
      </div>
      <div style={{ position: "absolute", bottom: "2.2rem", left: "50%", transform: `translateX(-50%) translateY(${bob}px)`,
        zIndex: 2, opacity: 0.5 }}>
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="rgba(45,75,140,0.75)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </div>
    </section>
  );
}

export default function Intro() {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <Insert>
      <PhoneFrame seed="intro" time="10:47" screenBg={BG}>
        <div style={{ position: "absolute", left: 0, top: SCREEN.statusBar, width: SCREEN.width, height: HERO_H,
          overflow: "hidden", background: BG, color: FG }}>
          <Hero frame={frame} fps={fps} />
          <Navbar pressed={frame >= TAP && frame < TAP + 4} />
        </div>
        <Tap at={TAP} x={TAP_AT.x} y={TAP_AT.y} />
      </PhoneFrame>
    </Insert>
  );
}

// The bar's Get Started on the screen (SCREEN px), read off a still: the
// hero's own buttons sit below the band a viewer can read.
const TAP_AT = { x: 290, y: 81 };
