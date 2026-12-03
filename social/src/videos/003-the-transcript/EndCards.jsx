import { AbsoluteFill, Easing, Img, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { loadFont } from "@remotion/google-fonts/Outfit";
import { CLAMP } from "../../kit/motion.js";
// The landing page's own photo (Billy Huynh on Unsplash, Unsplash License) and logo.
import heroClouds from "../../../../public/hero-clouds.jpg";
import logo from "../../../../public/favicon.png";
import heldPhone from "../../../town/stories/003-the-transcript/held_phone.json";

// Story 003's end card, in the website's look (src/pages/LandingPage.jsx):
// its blue, warm off-white and Outfit, its pill buttons, its sky, its
// footer's wave and logo. It comes in as the narrator says "Mentorable.",
// and mentorable.net pops up a moment later and holds. Five directions, picked
// with Story003's `endCard` prop. Everything readable sits in the safe area
// (y 220 to 1440, and x 150 to 930 beside the share buttons).

const { fontFamily: OUTFIT } = loadFont("normal", { weights: ["300", "400", "500", "600", "700", "800"], subsets: ["latin"] });
const SANS = `${OUTFIT}, 'Raleway', sans-serif`;
const P = "#1d4ed8";
const BLUE = "#2563eb";
const BG = "#faf8f4";
const FG = "#141413";
const MUT = "#4b5563";
const GRAD = "linear-gradient(135deg,#1d4ed8,#60a5fa)";
const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const URL_AT = 0.55;            // seconds into the card that mentorable.net pops up

export const END_CARDS = ["sky", "wave", "browser", "logo", "phone"];

function useClock(from) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return { t: (frame - from) / fps, f: frame - from, fps };
}

/** The site's enter(delay): opacity and a rise over 0.9 s. */
function enter(t, delay, rise = 40) {
  const p = interpolate(t, [delay, delay + 0.9], [0, 1], { ...CLAMP, easing: EASE });
  return { opacity: p, transform: `translateY(${(1 - p) * rise}px)` };
}

/** A spring pop: 0 to 1 with a little overshoot. */
function pop(f, fps, at) {
  return spring({ frame: f - Math.round(at * fps), fps, config: { damping: 11, stiffness: 170, mass: 0.8 } });
}

function Arrow({ color = "#fff", size = 44 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
    </svg>
  );
}

/** mentorable.net as one of the site's pill buttons, popping up. */
function UrlPill({ clock, kind = "solid", at = URL_AT, size = 62, style }) {
  const s = pop(clock.f, clock.fps, at);
  const look = {
    solid: { background: P, color: "#fff", boxShadow: "0 16px 48px rgba(37,99,235,0.42)" },
    white: { background: "#fff", color: P, boxShadow: "0 18px 50px rgba(10,30,100,0.3)" },
    ghost: { background: "rgba(255,255,255,0.75)", color: P, border: `4px solid ${P}`, boxShadow: "0 12px 36px rgba(37,99,235,0.18)" },
  }[kind];
  return (
    <div style={{ display: "flex", justifyContent: "center", ...style }}>
      <div style={{ fontFamily: SANS, fontWeight: 700, fontSize: size, letterSpacing: "-0.02em", borderRadius: 999,
        padding: `${size * 0.42}px ${size * 0.9}px`, display: "inline-flex", alignItems: "center", gap: size * 0.3,
        whiteSpace: "nowrap", boxSizing: "border-box", opacity: Math.min(1, s * 1.5), transform: `scale(${0.55 + 0.45 * s})`,
        ...look }}>
        mentorable.net
        <Arrow color={look.color} size={size * 0.72} />
      </div>
    </div>
  );
}

/** The hero headline's blue with its shimmer running across. */
function shimmer(t) {
  const x = ((t / 5) % 1) * 400 - 200;
  return {
    background: "linear-gradient(110deg, #1d3fbb 0%, #1d4ed8 30%, #60a5fa 48%, #1d4ed8 66%, #1a36a8 100%)",
    backgroundSize: "200% auto", backgroundPosition: `${x}% center`,
    WebkitBackgroundClip: "text", backgroundClip: "text", WebkitTextFillColor: "transparent", color: "transparent",
  };
}

function Sky({ t, zoom = true }) {
  return (
    <AbsoluteFill style={{ background: "#cfe0f2", overflow: "hidden" }}>
      <Img src={heroClouds} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover",
        filter: "brightness(1.07) saturate(0.92)",
        transform: zoom ? `scale(${interpolate(t, [0, 3], [1.08, 1], { ...CLAMP, easing: EASE })})` : undefined }} />
      <AbsoluteFill style={{ background: "linear-gradient(to bottom, rgba(255,255,255,0.72) 0%, rgba(255,255,255,0.6) 25%, rgba(255,255,255,0.3) 50%, rgba(250,248,244,0.7) 75%, #faf8f4 100%)" }} />
      <AbsoluteFill style={{ background: "radial-gradient(ellipse 80% 55% at 50% 42%, rgba(255,255,255,0.42) 0%, transparent 62%)" }} />
    </AbsoluteFill>
  );
}

function Dots({ glow = true }) {
  return (
    <AbsoluteFill style={{ background: BG }}>
      <AbsoluteFill style={{ backgroundImage: "radial-gradient(circle, rgba(59,130,246,0.09) 2px, transparent 2px)",
        backgroundSize: "44px 44px" }} />
      {glow && <AbsoluteFill style={{ background: "radial-gradient(ellipse 70% 40% at 50% 40%, rgba(37,99,235,0.13), transparent 70%)" }} />}
    </AbsoluteFill>
  );
}

// 1 · The hero: the site's first screen, as a phone shows it, with
// mentorable.net where Get Started would be.
function HeroCard({ clock }) {
  const { t } = clock;
  return (
    <AbsoluteFill>
      <Sky t={t} />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", textAlign: "center", paddingBottom: 120 }}>
        <div style={{ ...enter(t, 0.0), fontFamily: SANS, fontWeight: 700, fontSize: 60, letterSpacing: "-0.03em", color: P,
          marginBottom: 70 }}>mentorable</div>
        <h1 style={{ ...enter(t, 0.05), ...shimmer(t), fontFamily: SANS, fontWeight: 700, fontSize: 118, lineHeight: 1.04,
          letterSpacing: "-0.04em", margin: 0, width: 780, paddingBottom: "0.08em",
          filter: "drop-shadow(0 2px 32px rgba(29,78,216,0.25))" }}>
          Expert<br />guidance for<br />every student.
        </h1>
        <p style={{ ...enter(t, 0.22), fontFamily: SANS, fontWeight: 600, fontSize: 40, lineHeight: 1.5, color: "#000",
          width: 760, margin: "50px 0 0", textShadow: "0 1px 18px rgba(255,255,255,0.7)" }}>
          Your personal college application advisor.
        </p>
        <UrlPill clock={clock} style={{ marginTop: 70 }} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

// 2 · The footer: the blue wave rising out of the page, the logo across its
// edge with its two rings, and the site's closing line.
function WaveCard({ clock }) {
  const { t, f, fps } = clock;
  const rise = interpolate(t, [0, 0.8], [520, 0], { ...CLAMP, easing: EASE });
  const s = pop(f, fps, 0.2);
  const D = 400;
  const cy = 860;
  return (
    <AbsoluteFill>
      <Dots glow={false} />
      <div style={{ position: "absolute", left: 0, right: 0, top: 290, textAlign: "center", ...enter(t, 0.0) }}>
        <div style={{ fontFamily: SANS, fontWeight: 800, fontSize: 96, letterSpacing: "-0.04em", color: P, lineHeight: 1 }}>mentorable</div>
        <div style={{ fontFamily: SANS, fontWeight: 500, fontSize: 36, color: MUT, marginTop: 22 }}>
          College application guidance for high school students.
        </div>
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, transform: `translateY(${rise}px)` }}>
        <svg viewBox="0 0 1080 220" preserveAspectRatio="none" style={{ position: "absolute", left: 0, top: 890, width: 1080, height: 220 }}>
          <path fill={BLUE} d="M0,220 L0,120 C200,50 480,4 760,8 C910,10 1010,40 1080,70 L1080,220 Z" />
        </svg>
        <div style={{ position: "absolute", left: 0, right: 0, top: 1108, bottom: 0, background: BLUE }} />
      </div>
      {[2, 1].map((k) => (
        <div key={k} style={{ position: "absolute", left: 540 - D / 2 - k * 56, top: cy - D / 2 - k * 56, width: D + k * 112,
          height: D + k * 112, borderRadius: "50%", background: k === 2 ? "rgba(59,130,246,0.06)" : "rgba(59,130,246,0.1)",
          transform: `scale(${0.6 + 0.4 * pop(f, fps, 0.28 + k * 0.06)})` }} />
      ))}
      <Img src={logo} style={{ position: "absolute", left: 540 - D / 2, top: cy - D / 2, width: D, height: D, borderRadius: "50%",
        boxShadow: "0 24px 60px rgba(15,40,120,0.28)", transform: `scale(${s})` }} />
      <div style={{ position: "absolute", left: 150, width: 780, top: 1150, textAlign: "center", ...enter(t, 0.3) }}>
        <div style={{ fontFamily: SANS, fontWeight: 700, fontSize: 84, letterSpacing: "-0.035em", lineHeight: 1.08, color: "#fff" }}>
          Ready to get started?
        </div>
      </div>
      <UrlPill clock={clock} kind="white" at={URL_AT + 0.1} style={{ position: "absolute", left: 0, right: 0, top: 1300 }} />
    </AbsoluteFill>
  );
}

// 3 · The browser: a window in the site's own frame (MacFrame), mentorable.net
// typed into its address bar, and the site loading under it.
function BrowserCard({ clock }) {
  const { t } = clock;
  const URL = "mentorable.net";
  const typed = Math.round(interpolate(t, [0.25, 0.85], [0, URL.length], CLAMP));
  const loaded = interpolate(t, [0.95, 1.6], [0, 1], { ...CLAMP, easing: EASE });
  const win = interpolate(t, [0, 0.6], [0, 1], { ...CLAMP, easing: EASE });
  const caret = typed < URL.length || Math.floor(t * 2.2) % 2 === 0;
  return (
    <AbsoluteFill>
      <Dots />
      <div style={{ position: "absolute", left: 120, width: 840, top: 330, height: 1110, borderRadius: 36, overflow: "hidden",
        background: "#fff", border: "2px solid rgba(37,99,235,0.14)", boxShadow: "0 30px 90px rgba(37,99,235,0.2), 0 4px 12px rgba(0,0,0,0.06)",
        opacity: win, transform: `translateY(${(1 - win) * 60}px) scale(${0.96 + 0.04 * win})` }}>
        <div style={{ height: 150, background: "linear-gradient(180deg,#f8f6f1,#efece4)", borderBottom: "2px solid rgba(0,0,0,0.06)",
          display: "flex", alignItems: "center", gap: 22, padding: "0 34px", boxSizing: "border-box" }}>
          {["#ff5f57", "#febc2e", "#28c840"].map((c) => (
            <span key={c} style={{ width: 22, height: 22, borderRadius: "50%", background: c, flexShrink: 0 }} />
          ))}
          <div style={{ flex: 1, height: 92, marginLeft: 18, borderRadius: 999, background: "#fff", border: `3px solid ${typed ? P : "rgba(0,0,0,0.08)"}`,
            display: "flex", alignItems: "center", justifyContent: "center", gap: 14, fontFamily: SANS, fontWeight: 600, fontSize: 50,
            color: FG, letterSpacing: "-0.01em" }}>
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke={MUT} strokeWidth="2.4" strokeLinecap="round">
              <rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </svg>
            <span>{URL.slice(0, typed)}<span style={{ display: "inline-block", width: 4, height: 54, marginLeft: 3, verticalAlign: "middle",
              background: P, opacity: caret ? 1 : 0 }} /></span>
          </div>
        </div>
        <div style={{ position: "relative", height: 958, opacity: loaded }}>
          <div style={{ position: "absolute", inset: 0 }}><Sky t={t - 0.95} zoom={false} /></div>
          <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center",
            justifyContent: "center", textAlign: "center", paddingBottom: 90 }}>
            <div style={{ ...enter(t, 1.0, 30), fontFamily: SANS, fontWeight: 700, fontSize: 44, letterSpacing: "-0.03em", color: P,
              marginBottom: 56 }}>mentorable</div>
            <div style={{ ...enter(t, 1.0, 30), ...shimmer(t), fontFamily: SANS, fontWeight: 700, fontSize: 104, lineHeight: 1.05,
              letterSpacing: "-0.04em", width: 680, paddingBottom: "0.08em" }}>Expert guidance for every student.</div>
            <div style={{ ...enter(t, 1.08, 30), fontFamily: SANS, fontWeight: 600, fontSize: 33, lineHeight: 1.5, color: "#000",
              width: 740, marginTop: 36, whiteSpace: "nowrap" }}>Your personal college application advisor.</div>
            <div style={{ ...enter(t, 1.15, 30), marginTop: 44, fontFamily: SANS, fontWeight: 600, fontSize: 38, color: "#fff",
              background: P, borderRadius: 999, padding: "22px 46px", display: "inline-flex", alignItems: "center", gap: 14,
              boxShadow: "0 10px 30px rgba(37,99,235,0.35)" }}>
              Get Started <Arrow size={34} />
            </div>
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
}

// 4 · The logo: the round logo popping in with rings rippling out, the
// wordmark in the site's gradient, and mentorable.net as its outlined pill.
function LogoCard({ clock }) {
  const { t, f, fps } = clock;
  const s = pop(f, fps, 0.0);
  const D = 380;
  const cy = 680;
  return (
    <AbsoluteFill>
      <Dots />
      {[0, 1, 2].map((k) => {
        const u = ((t - 0.15 + k * 0.6) / 1.8) % 1;
        const live = t > 0.15 - k * 0.6 ? 1 : 0;
        const r = D / 2 + u * 260;
        return <div key={k} style={{ position: "absolute", left: 540 - r, top: cy - r, width: r * 2, height: r * 2, borderRadius: "50%",
          border: `4px solid rgba(37,99,235,${0.32 * (1 - u) * live})` }} />;
      })}
      <Img src={logo} style={{ position: "absolute", left: 540 - D / 2, top: cy - D / 2, width: D, height: D, borderRadius: "50%",
        boxShadow: "0 28px 70px rgba(15,40,120,0.3)", transform: `scale(${s})` }} />
      <div style={{ position: "absolute", left: 0, right: 0, top: 940, textAlign: "center", ...enter(t, 0.2) }}>
        <span style={{ fontFamily: SANS, fontWeight: 800, fontSize: 150, letterSpacing: "-0.045em", lineHeight: 1,
          background: GRAD, WebkitBackgroundClip: "text", backgroundClip: "text", WebkitTextFillColor: "transparent", color: "transparent" }}>
          mentorable
        </span>
      </div>
      <UrlPill clock={clock} kind="ghost" size={58} style={{ position: "absolute", left: 0, right: 0, top: 1150 }} />
      <div style={{ position: "absolute", left: 150, width: 780, top: 1330, textAlign: "center", fontFamily: SANS, fontWeight: 500,
        fontSize: 36, color: MUT, ...enter(t, URL_AT + 0.25, 20) }}>
        Expert guidance for every student.
      </div>
    </AbsoluteFill>
  );
}

// 5 · His phone: the story's last shot stays, the site loads on the phone
// he is holding up (its glowing screen, found frame by frame in the film:
// town/stories/003-the-transcript/held_phone.json), and mentorable.net pops
// up above his head.
const SCREEN_W = 748;           // the site at a phone's width (374 CSS px), drawn 2x
const SCREEN_H = 1324;

function SiteOnPhone({ t }) {
  const loaded = interpolate(t, [0.05, 0.4], [0, 1], { ...CLAMP, easing: EASE });
  return (
    <div style={{ position: "absolute", left: 0, top: 0, width: SCREEN_W, height: SCREEN_H, overflow: "hidden", background: "#fff" }}>
      <div style={{ position: "absolute", inset: 0, opacity: loaded }}>
        <Sky t={t} zoom={false} />
        <div style={{ position: "absolute", left: 0, right: 0, top: 150, textAlign: "center", ...enter(t, 0.15, 30) }}>
          <div style={{ fontFamily: SANS, fontWeight: 700, fontSize: 44, letterSpacing: "-0.03em", color: P }}>mentorable</div>
          <div style={{ ...shimmer(t), fontFamily: SANS, fontWeight: 700, fontSize: 104, lineHeight: 1.04, letterSpacing: "-0.04em",
            margin: "70px auto 0", width: 640, paddingBottom: "0.08em" }}>Expert guidance for every student.</div>
          <div style={{ fontFamily: SANS, fontWeight: 600, fontSize: 34, lineHeight: 1.5, color: "#000", width: 600, margin: "36px auto 0" }}>
            Your personal college application advisor.
          </div>
          <div style={{ marginTop: 48, display: "inline-flex", alignItems: "center", gap: 12, fontFamily: SANS, fontWeight: 600,
            fontSize: 34, color: "#fff", background: P, borderRadius: 999, padding: "22px 44px", boxShadow: "0 8px 26px rgba(37,99,235,0.35)" }}>
            Get Started <Arrow size={32} />
          </div>
        </div>
      </div>
      {/* Safari's bar, with the address */}
      <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: 118, background: "rgba(246,246,246,0.96)",
        borderBottom: "2px solid rgba(0,0,0,0.06)", display: "flex", alignItems: "flex-end", justifyContent: "center", paddingBottom: 16,
        boxSizing: "border-box" }}>
        <div style={{ width: 640, height: 70, borderRadius: 20, background: "rgba(0,0,0,0.06)", display: "flex", alignItems: "center",
          justifyContent: "center", gap: 10, fontFamily: SANS, fontWeight: 600, fontSize: 32, color: FG }}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={MUT} strokeWidth="2.6" strokeLinecap="round">
            <rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" />
          </svg>
          mentorable.net
        </div>
      </div>
    </div>
  );
}

function PhoneCard({ clock }) {
  const frame = useCurrentFrame();
  const keys = Object.keys(heldPhone.frames).map(Number).sort((a, b) => a - b);
  const q = heldPhone.frames[String(Math.min(Math.max(frame + 1, keys[0]), keys[keys.length - 1]))];
  const first = heldPhone.frames[String(keys[0])];
  const aspect = (first[3][1] - first[0][1]) / (first[1][0] - first[0][0]);    // the screen's shape before it runs off the frame
  const w = q[1][0] - q[0][0];
  return (
    <AbsoluteFill>
      <div style={{ position: "absolute", left: q[0][0], top: q[0][1], width: SCREEN_W, height: SCREEN_H, transformOrigin: "0 0",
        transform: `scale(${w / SCREEN_W}, ${(w * aspect) / SCREEN_H})` }}>
        <SiteOnPhone t={clock.t} />
      </div>
      <UrlPill clock={clock} at={URL_AT} size={66} style={{ position: "absolute", left: 0, right: 0, top: 300 }} />
    </AbsoluteFill>
  );
}

const CARDS = { sky: HeroCard, wave: WaveCard, browser: BrowserCard, logo: LogoCard, phone: PhoneCard };

/** The end card `kind`, starting at video frame `from`. Takeover cards fade in
 *  over the film; the phone card plays on it. */
export function EndCard({ kind = "sky", from, label }) {
  const clock = useClock(from);
  const Card = CARDS[kind] || HeroCard;
  const fade = kind === "phone" ? 1 : interpolate(clock.t, [0, 0.25], [0, 1], CLAMP);
  return (
    <AbsoluteFill style={{ opacity: fade, fontFamily: SANS }}>
      <Card clock={clock} />
      {label && (
        <div style={{ position: "absolute", left: 0, right: 0, top: 120, textAlign: "center" }}>
          <span style={{ fontFamily: SANS, fontWeight: 700, fontSize: 40, color: "#fff", background: "rgba(20,20,19,0.78)",
            borderRadius: 999, padding: "10px 30px" }}>{label}</span>
        </div>
      )}
    </AbsoluteFill>
  );
}
