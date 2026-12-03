import "./reactGlobal.js";
import { Easing, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { darken, lighten, useInk } from "../../../brand/brand.js";
import { CLAMP } from "../../../kit/motion.js";
// The stone and its picture rule are pure (QuestStone.jsx imports only the
// line icons), so they come straight from the app.
import { LIP, QuestStone, kindOf } from "../../../../../src/components/quest/QuestStone.jsx";
import {
  Button, Card, Glyph, Heading, RADIUS, SANS, StampTile, SURFACE, TEXT, TEXT_MID, TEXT_MUTED, WHITE,
} from "./appKit.jsx";

export { LIP, QuestStone, kindOf };

// Quest's own pieces (src/components/quest/questUi.jsx, QuestPanels.jsx,
// QuestMap.jsx), rebuilt for video. Quest's files pull in ThemeContext and
// framer-motion, and the flame moves by CSS keyframes, so the shapes are
// copied here (paths word for word) and every motion runs on the video clock.

const LINE = "#e6dfd8";       // questUi LINE (= BORDER)
export const STONE = "#e6e3de";
export const STONE_EDGE = "#cfcac2";

// ─── The streak flame (questUi.jsx Flame) ───────────────────────────────────
// Real fire colours, never the accent. Under a week it is one sticker tongue;
// from FLAME_GROWS_AT on, a three-tongue campfire.

export const FLAME_GROWS_AT = 7;
export const FLAME_GOLD = "#ffdc8f";

const TONGUE = "M33 3C37 13 51 21 51 39C51 52 43 61 32 61C21 61 13 52 13 40C13 31 18 25 22 20C23 26 25 29 28 31C27 21 29 12 33 3Z";
const STICKER = {
  viewBox: "-3 -3 70 72",
  emberY: 12,
  layers: [
    { beat: "sway", paths: [
      { d: TONGUE, on: "#C24E00", off: "#bdbcb9", transform: "translate(0 4)" },
      { d: TONGUE, on: "#FF8A00", off: "#d6d5d2", stroke: ["#C24E00", "#bdbcb9"] },
    ], glint: true },
    { beat: "core", paths: [
      { d: "M32 27C35 34 42 38 42 47C42 54 37 58 32 58C27 58 22 54 22 47C22 41 28 36 32 27Z", on: "#FFD23F", off: "#eceae7" },
    ] },
  ],
};
const CAMPFIRE = {
  viewBox: "0 0 64 64",
  emberY: 8,
  layers: [
    { beat: "sway", paths: [{ d: "M32 2C38 12 48 16 50 30C54 26 55 20 54 16C60 24 62 34 60 42C58 54 46 62 32 62C18 62 6 54 4 42C2 32 6 24 11 18C11 24 13 28 16 30C16 18 24 10 32 2Z", on: "#F2542D", off: "#cfcecb" }] },
    { beat: "sway-fast", paths: [{ d: "M32 15C36 23 44 27 45 37C48 34 49 31 49 28C53 34 54 40 53 45C51 54 43 59 32 59C21 59 13 54 11 45C10 39 12 34 15 30C16 34 18 37 21 38C21 28 26 22 32 15Z", on: "#FF9A1F", off: "#dcdbd8" }] },
    { beat: "core", paths: [{ d: "M32 31C35 37 41 41 41 48C41 54 37 58 32 58C27 58 23 54 23 48C23 42 29 38 32 31Z", on: "#FFD84A", off: "#eceae7" }] },
  ],
};
const EMBERS = [[-6, 27, 0, 3.4], [7, 38, 0.6, 3], [-3, 32, 1.2, 2.6]];

const EASE = Easing.bezier(0.42, 0, 0.58, 1);   // CSS ease-in-out, per keyframe leg

/** A CSS keyframe loop at time t (s): keys [[pct, values...]], `reverse` plays it backwards. */
function loop(t, period, keys, reverse = false) {
  let p = ((t / period) % 1 + 1) % 1;
  if (reverse) p = 1 - p;
  const pct = p * 100;
  let i = 0;
  while (i + 1 < keys.length && keys[i + 1][0] <= pct) i += 1;
  const a = keys[i];
  const b = keys[Math.min(i + 1, keys.length - 1)];
  if (a === b) return a.slice(1);
  const k = EASE((pct - a[0]) / (b[0] - a[0]));
  return a.slice(1).map((v, j) => v + (b[j + 1] - v) * k);
}

const SWAY = [[0, 0, 1], [25, -6, 1.06], [50, 2, 0.97], [75, 5, 1.05], [100, 0, 1]];
const CORE = [[0, 1, 1], [30, 0.88, 1.16], [60, 1.08, 0.92], [100, 1, 1]];

function beatTransform(beat, t) {
  if (beat === "core") {
    const [sx, sy] = loop(t, 0.8, CORE);
    return `scale(${sx}, ${sy})`;
  }
  const [skew, sy] = beat === "sway-fast" ? loop(t, 1.05, SWAY, true) : loop(t, 1.5, SWAY);
  return `skewX(${skew}deg) scaleY(${sy})`;
}

export function Flame({ size = 22, lit = true, animate = false, streak = 0, offset = 0 }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const stage = streak >= FLAME_GROWS_AT ? CAMPFIRE : STICKER;
  const live = animate && lit;
  const t = (frame + offset) / fps;
  const origin = { transformBox: "fill-box", transformOrigin: "50% 100%" };
  return (
    <svg width={size} height={size} viewBox={stage.viewBox} style={{ display: "block", overflow: "visible" }}>
      {stage.layers.map((layer) => (
        <g key={layer.beat} style={live ? { ...origin, transform: beatTransform(layer.beat, t) } : undefined}>
          {layer.paths.map((p, i) => (
            <path key={i} d={p.d} fill={lit ? p.on : p.off} transform={p.transform}
              stroke={p.stroke ? p.stroke[lit ? 0 : 1] : undefined} strokeWidth={p.stroke ? 3.5 : undefined}
              strokeLinejoin="round" />
          ))}
          {layer.glint && (
            <ellipse cx="22" cy="42" rx="3" ry="6" transform="rotate(20 22 42)" fill="#fff" opacity={lit ? 0.7 : 0.5} />
          )}
        </g>
      ))}
      {live && EMBERS.map(([dx, x, delay, r]) => {
        // qf-ember: 1.8 s ease-out, in by 15%, rising 30px and shrinking as it fades.
        const p = (((t - delay) / 1.8) % 1 + 1) % 1;
        if (t < delay) return null;
        const e = Easing.out(Easing.quad)(p);
        const opacity = p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85;
        return (
          <circle key={x} cx={x} cy={stage.emberY} r={r} fill="#FFB020" stroke="#F2542D" strokeWidth="1"
            style={{ ...origin, opacity, transform: `translate(${dx * e}px, ${-30 * e}px) scale(${1 - 0.65 * e})` }} />
        );
      })}
    </svg>
  );
}

// ─── Buttons ────────────────────────────────────────────────────────────────

/** questUi Chunky: the kit Button at the kit's size. */
export function Chunky({ children, tone = "accent", full = false, style, ...rest }) {
  const kind = { accent: "primary", quiet: "secondary", amber: "warn", danger: "danger" }[tone] || "primary";
  return <Button kind={kind} style={{ width: full ? "100%" : undefined, ...style }} {...rest}>{children}</Button>;
}

// ─── The top bar (QuestPanels.jsx TopBar, on a phone) ───────────────────────

/** stats: { streak, level }. progress: the one line under the title. */
export function TopBar({ title, stats, streakLit, progress }) {
  const ink = useInk();
  const glass = "rgba(255,255,255,0.12)";
  const glassLine = "rgba(255,255,255,0.2)";
  return (
    <div style={{ boxSizing: "border-box", padding: "10px 10px 10px 14px", borderRadius: RADIUS.dialog,
      background: "rgba(38,50,112,0.96)", border: "1px solid rgba(255,255,255,0.28)",
      boxShadow: "0 12px 32px rgba(12,16,44,0.28)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <p style={{ flex: 1, minWidth: 0, margin: 0, fontFamily: SANS, fontWeight: 800, fontSize: "1.1rem", color: WHITE,
          letterSpacing: "-0.02em", lineHeight: 1.25, overflowWrap: "anywhere" }}>
          {title}
        </p>
        <span style={{ display: "flex", alignItems: "center", gap: 5, flexShrink: 0, fontFamily: SANS, fontWeight: 800,
          fontSize: "1rem", color: streakLit ? FLAME_GOLD : WHITE, fontVariantNumeric: "tabular-nums", background: glass,
          border: `1px solid ${glassLine}`, borderRadius: RADIUS.pill, padding: "3px 10px 3px 7px" }}>
          <Flame size={20} lit={streakLit} animate={streakLit} streak={stats.streak} /> {stats.streak}
        </span>
        <span style={{ width: 44, height: 44, borderRadius: RADIUS.control, border: `1px solid ${glassLine}`, background: glass,
          display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, boxSizing: "border-box" }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill={WHITE}>
            <circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" />
          </svg>
        </span>
      </div>
      {progress && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6, minWidth: 0 }}>
          {/* LevelChip, compact on the dark glass. */}
          <span style={{ fontFamily: SANS, fontWeight: 800, fontSize: "0.9rem", color: ink.button.fg, whiteSpace: "nowrap",
            background: ink.button.bg, borderRadius: RADIUS.pill, padding: "2px 7px", lineHeight: 1.35,
            fontVariantNumeric: "tabular-nums" }}>
            Lv {stats.level}
          </span>
          <p style={{ margin: 0, minWidth: 0, fontFamily: SANS, fontSize: "0.9rem", fontWeight: 700, color: WHITE,
            lineHeight: 1.35, fontVariantNumeric: "tabular-nums" }}>
            {progress}
          </p>
        </div>
      )}
    </div>
  );
}

// ─── The map (QuestMap.jsx) ─────────────────────────────────────────────────

const ZIG = 0.9;
export const AMP = 58;   // a phone's amplitude
export const offsetFor = (slot, amp = AMP) => Math.round(Math.sin((slot - 1) * ZIG) * amp);
const GAP = 6;
function padTopFor(slot, amp, size) {
  const reach = Math.ceil(Math.hypot(amp * ZIG, 56 + 2 * GAP)) + 1;
  const dx = Math.abs(offsetFor(slot, amp) - offsetFor(slot - 1, amp));
  const rise = Math.sqrt(Math.max(0, reach * reach - dx * dx));
  return Math.max(GAP, Math.round(rise - size - GAP));
}

/** One day as a raised stone. state: done | today | future. `scale`: the
 *  justDone pop (0.55 → 1.15 → 1 over 0.5 s), driven by the scene. */
export function Stone({ slot, state, title, todayDone = false, scale = 1, mark }) {
  const ink = useInk();
  const isToday = state === "today" || todayDone;
  const cells = isToday ? 18 : state === "future" ? 12 : 14;
  const size = cells * 4;
  const c = { accent: ink.accent, edge: darken(ink.accent, 0.28), soft: lighten(ink.accent, 0.55) };
  const picture = title ? kindOf(title) : "upcoming";
  let look = { fill: STONE, edge: STONE_EDGE, ink: STONE_EDGE, picture };
  if (state === "done") look = { ...look, fill: c.accent, edge: c.edge, ink: WHITE };
  else if (state === "today") look = { fill: WHITE, edge: c.edge, ink: c.accent, picture: "star", ring: "solid", ringColor: c.accent };
  return (
    <div data-mark={mark} style={{ display: "flex", justifyContent: "center", padding: `${padTopFor(slot, AMP, size)}px 0 ${GAP}px` }}>
      <div style={{ position: "relative", transform: `translateX(${offsetFor(slot)}px)` }}>
        <div style={{ width: size, height: size + LIP, transform: `scale(${scale})` }}>
          <QuestStone size={size} {...look} />
        </div>
      </div>
    </div>
  );
}

/** Today's callout, once today is done: what it earned, the student's own
 *  first sentence, and when the next task opens. */
export function DoneCallout({ slot, streak, xp, said, nextLine, mark }) {
  const ink = useInk();
  const shift = Math.max(-AMP, Math.min(AMP, offsetFor(slot)));
  const line = ink.soft;
  return (
    <div data-mark={mark} style={{ display: "flex", justifyContent: "center", padding: "6px 0 2px" }}>
      <div style={{ position: "relative", width: "min(320px, 100%)", transform: `translateX(${shift * 0.35}px)`,
        background: WHITE, borderRadius: RADIUS.card, padding: "14px 16px 16px", boxSizing: "border-box",
        border: `1px solid ${line}` }}>
        <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.95rem", fontWeight: 800, color: ink.text, display: "flex",
          alignItems: "center", gap: 6 }}>
          <Flame size={16} streak={streak} /> Done for today, +{xp} XP
        </p>
        <p style={{ margin: "6px 0 0", fontFamily: SANS, fontSize: "1rem", fontWeight: 600, color: TEXT, lineHeight: 1.45 }}>
          You wrote: &ldquo;{said}&rdquo;
        </p>
        <p style={{ margin: "6px 0 0", fontFamily: SANS, fontSize: "1rem", fontWeight: 500, color: TEXT_MID, lineHeight: 1.45 }}>
          {nextLine}
        </p>
        <Button kind="quiet" style={{ marginTop: 6, marginLeft: -18 }}>Read today's check-in</Button>
        <span style={{ position: "absolute", left: `calc(50% + ${shift * 0.65}px - 9px)`, bottom: -9, width: 16, height: 16,
          background: WHITE, transform: "rotate(45deg)", borderRight: `1px solid ${line}`, borderBottom: `1px solid ${line}` }} />
      </div>
    </div>
  );
}

/** A milestone plate. state: done | current | locked. */
export function Plate({ position, title, state, mark }) {
  const ink = useInk();
  const done = state === "done";
  const current = state === "current";
  const locked = state === "locked";
  return (
    <div data-mark={mark} style={{ display: "flex", justifyContent: "center", padding: "14px 0" }}>
      <div style={{ width: "min(420px, 100%)", boxSizing: "border-box", display: "flex", alignItems: "center", gap: 14,
        background: done ? ink.softer : current ? WHITE : SURFACE, color: TEXT, borderRadius: RADIUS.card,
        padding: "14px 16px", border: `1px solid ${done ? ink.soft : current ? ink.text : LINE}` }}>
        <StampTile kind="flag" size={42} lit={!locked} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.9rem", fontWeight: 700,
            color: done ? ink.onSoft : current ? ink.text : TEXT_MUTED }}>
            {current ? `Milestone ${position}, in progress` : `Milestone ${position}`}
          </p>
          <p style={{ margin: "2px 0 0", fontFamily: SANS, fontSize: "1rem", fontWeight: 800, lineHeight: 1.3,
            color: locked ? TEXT_MID : TEXT }}>
            {title}
          </p>
        </div>
        {done && <Glyph kind="check" size={24} style={{ color: ink.text }} />}
        {locked && <Glyph kind="lock" size={16} style={{ color: TEXT_MUTED }} />}
      </div>
    </div>
  );
}

// ─── The plan (QuestSetup.jsx DraftReview) ──────────────────────────────────

export function MilestoneCard({ m, mark }) {
  return (
    <Card data-mark={mark}>
      <span style={{ display: "block", fontFamily: SANS, fontWeight: 700, fontSize: "0.9rem", color: TEXT_MUTED }}>
        Milestone {m.position} · {m.days} day{m.days === 1 ? "" : "s"}
      </span>
      <Heading level={3} style={{ marginTop: 2 }}>{m.title}</Heading>
      {m.description && (
        <span style={{ display: "block", fontFamily: SANS, fontSize: "1rem", fontWeight: 500, color: TEXT_MID,
          lineHeight: 1.5, marginTop: 3 }}>
          {m.description}
        </span>
      )}
    </Card>
  );
}

/** The justDone pop on a stone: 0.55 → 1.15 → 1 over 0.5 s from `at`. */
export function popScale(frame, at, fps = 30) {
  const end = at + 0.5 * fps;
  return interpolate(frame, [at, at + 0.5 * fps * 0.45, end], [0.55, 1.15, 1],
    { ...CLAMP, easing: Easing.bezier(0.22, 1, 0.36, 1) });
}
