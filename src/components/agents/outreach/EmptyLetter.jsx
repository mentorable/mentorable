import { useEffect, useState } from "react";
import Mascot from "../Mascot.jsx";

// The art behind the empty board's letter (BoardEmpty): the opened envelope
// it was pulled from, and the red stamp with Beaker inside. Decoration only:
// nothing here carries meaning, so the red never stands for anything (due is
// amber everywhere else), and every piece is hidden from screen readers.

export const PAPER = "#fffcf4";       // the letter
const ENVELOPE = "#f1e4c9";           // a warm cream envelope, a shade darker than the letter
const ENVELOPE_SHADE = "#e6d6b6";
const ENVELOPE_INSIDE = "#e9dbbd";
const AIR_RED = "#c4463c";            // the airmail stripes, toned down
const AIR_BLUE = "#33609f";
const STAMP_RED = "#a3221d";
const STAMP_RED_DEEP = "#8a1b17";
const STAMP_FRAME = "#f6ead2";
const POSTMARK_INK = "#3b3446";

// A faint paper grain (an SVG noise tile), kept so quiet text stays crisp on it.
export const GRAIN = "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.35 0 0 0 0 0.27 0 0 0 0 0.16 0 0 0 0.55 0'/></filter><rect width='160' height='160' filter='url(%23n)' opacity='0.16'/></svg>\")";

/** The opened envelope behind the letter, seen from the back: its flap open
 *  upward, the side and bottom flap seams, and thin airmail stripes along the
 *  edge only. Fills its positioned parent; `flapH` is how far the open flap
 *  rises above the envelope's top edge. */
export function OpenEnvelope({ flapH = 150 }) {
  return (
    <div aria-hidden="true" style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
      {/* The open flap: its inside faces us, with a faint security tint. */}
      <svg width="100%" height={flapH} viewBox="0 0 100 100" preserveAspectRatio="none"
        style={{ position: "absolute", left: 0, top: -flapH + 1, display: "block", overflow: "visible" }}>
        <defs>
          <pattern id="bl-tint" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(30)">
            <rect width="3" height="3" fill={ENVELOPE_INSIDE} />
            <rect width="3" height="0.9" fill="#d9c9a6" />
          </pattern>
          <linearGradient id="bl-flapShade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fff" stopOpacity="0.25" />
            <stop offset="1" stopColor="#7a5a2a" stopOpacity="0.14" />
          </linearGradient>
        </defs>
        <path d="M0 100 L46.5 4 Q50 -1.5 53.5 4 L100 100 Z" fill="url(#bl-tint)" />
        <path d="M0 100 L46.5 4 Q50 -1.5 53.5 4 L100 100 Z" fill="url(#bl-flapShade)" />
        <path d="M0 100 L46.5 4 Q50 -1.5 53.5 4 L100 100" fill="none" stroke="#cdb98f" strokeWidth="1"
          vectorEffect="non-scaling-stroke" />
      </svg>

      {/* The body: stripes on the edge, then the back of the envelope inset. */}
      <div style={{ position: "absolute", inset: 0, borderRadius: 6,
        background: `repeating-linear-gradient(-45deg, ${AIR_RED} 0 10px, ${ENVELOPE} 10px 16px, ${AIR_BLUE} 16px 26px, ${ENVELOPE} 26px 32px)`,
        boxShadow: "0 1px 2px rgba(70,48,20,0.14), 0 18px 34px -16px rgba(70,48,20,0.32)" }}>
        <div style={{ position: "absolute", inset: 6, borderRadius: 3, background: ENVELOPE, backgroundImage: GRAIN,
          overflow: "hidden" }}>
          <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" style={{ display: "block" }}>
            {/* Side flaps (a touch darker), then the bottom flap over them. */}
            <path d="M0 0 L41 56 L0 100 Z" fill={ENVELOPE_SHADE} opacity="0.55" />
            <path d="M100 0 L59 56 L100 100 Z" fill={ENVELOPE_SHADE} opacity="0.55" />
            <path d="M0 100 L46 47 Q50 43 54 47 L100 100 Z" fill="#f6ebd4" />
            <path d="M0 0 L41 56 M100 0 L59 56" stroke="#cdb98f" strokeWidth="1" vectorEffect="non-scaling-stroke" fill="none" />
            <path d="M0 100 L46 47 Q50 43 54 47 L100 100" stroke="#c9b48a" strokeWidth="1.2"
              vectorEffect="non-scaling-stroke" fill="none" />
          </svg>
          {/* The shadow under the hinge, where the open flap folds back. */}
          <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: 10,
            background: "linear-gradient(to bottom, rgba(90,64,26,0.18), rgba(90,64,26,0))" }} />
        </div>
      </div>
    </div>
  );
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() =>
    typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const mql = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!mql) return undefined;
    const onChange = (e) => setReduced(e.matches);
    mql.addEventListener?.("change", onChange);
    return () => mql.removeEventListener?.("change", onChange);
  }, []);
  return reduced;
}

// Beaker's round in the stamp: stands, flies off, comes back with a letter.
const CYCLE = [["idle", 3600], ["flying", 2000], ["delivering", 3200]];

/** Beaker cycling idle, flying and delivering; still (standing) under
 *  reduced motion. */
function StampBeaker({ size }) {
  const reduced = usePrefersReducedMotion();
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (reduced) return undefined;
    const id = setTimeout(() => setStep((s) => (s + 1) % CYCLE.length), CYCLE[step][1]);
    return () => clearTimeout(id);
  }, [step, reduced]);
  const state = reduced ? "idle" : CYCLE[step][0];
  return <Mascot agent="beaker" state={state} size={size} title="" animate={!reduced} />;
}

/** Bites along every edge of a w by h stamp, `gap` apart, radius `r`. */
function perforations(w, h, gap, r) {
  const out = [];
  const along = (len) => {
    const n = Math.max(2, Math.round(len / gap));
    const step = len / n;
    return Array.from({ length: n + 1 }, (_, i) => i * step);
  };
  along(w).forEach((x) => { out.push([x, 0]); out.push([x, h]); });
  along(h).forEach((y) => { out.push([0, y]); out.push([w, y]); });
  return out.map(([cx, cy], i) => <circle key={i} cx={cx} cy={cy} r={r} fill="#000" />);
}

/** The red stamp with Beaker inside and a postmark over its left edge.
 *  `small` is the phone size. */
export function BeakerStamp({ small = false }) {
  const w = small ? 100 : 128;
  const h = small ? 120 : 152;
  const inset = small ? 8 : 10;
  const beaker = small ? 64 : 96;
  const ring = small ? 27 : 36;            // the postmark's radius
  const lead = small ? 4 : 60;             // room left of the ring for the cancel lines
  const dent = small ? 6 : 10;             // how far the ring's centre sits left of the stamp's edge
  const maskId = small ? "bl-perf-s" : "bl-perf-l";
  const frame = { x: inset, y: inset, w: w - inset * 2, h: h - inset * 2 };
  // Where Beaker stands: centred across, a little high so the frame's foot shows.
  const beakerTop = Math.round(inset + (frame.h - beaker) / 2) - (small ? 2 : 4);

  return (
    <div aria-hidden="true" style={{ position: "relative", width: w, height: h, flexShrink: 0 }}>
      <div style={{ position: "absolute", inset: 0,
        filter: "drop-shadow(0 1px 1px rgba(60,20,10,0.22)) drop-shadow(0 5px 7px rgba(70,30,15,0.18))" }}>
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: "block" }}>
          <defs>
            <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width={w} height={h}>
              <rect width={w} height={h} fill="#fff" />
              {perforations(w, h, small ? 9 : 10, small ? 3.2 : 3.8)}
            </mask>
            <radialGradient id={`${maskId}-glow`} cx="50%" cy="42%" r="70%">
              <stop offset="0" stopColor={STAMP_RED} />
              <stop offset="1" stopColor={STAMP_RED_DEEP} />
            </radialGradient>
            <pattern id={`${maskId}-engrave`} width="4" height="4" patternUnits="userSpaceOnUse">
              <rect width="4" height="1" fill="#000" opacity="0.08" />
            </pattern>
          </defs>
          <g mask={`url(#${maskId})`}>
            {/* The stamp paper, then the red printed inside a white margin. */}
            <rect width={w} height={h} fill={STAMP_FRAME} />
            <rect x="5" y="5" width={w - 10} height={h - 10} fill={`url(#${maskId}-glow)`} />
            <rect x="5" y="5" width={w - 10} height={h - 10} fill={`url(#${maskId}-engrave)`} />
          </g>
          {/* The cream inner frame, with small corner diamonds. */}
          <rect x={frame.x} y={frame.y} width={frame.w} height={frame.h} fill="none" stroke={STAMP_FRAME}
            strokeWidth={small ? 1.5 : 2} rx="1" />
          <rect x={frame.x + 3} y={frame.y + 3} width={frame.w - 6} height={frame.h - 6} fill="none"
            stroke={STAMP_FRAME} strokeOpacity="0.45" strokeWidth="0.8" />
          {[[frame.x, frame.y], [frame.x + frame.w, frame.y], [frame.x, frame.y + frame.h], [frame.x + frame.w, frame.y + frame.h]]
            .map(([x, y], i) => (
              <rect key={i} x={x - 2.5} y={y - 2.5} width="5" height="5" fill={STAMP_FRAME} transform={`rotate(45 ${x} ${y})`} />
            ))}
          {/* A strip of pixel waves along the frame's foot. */}
          <g fill={STAMP_FRAME} opacity="0.75">
            {Array.from({ length: Math.floor((frame.w - 12) / 8) }, (_, i) => (
              <rect key={i} x={frame.x + 7 + i * 8} y={frame.y + frame.h - (small ? 7 : 9) - (i % 2 ? 2 : 0)}
                width="4" height="2" />
            ))}
          </g>
        </svg>
        <div style={{ position: "absolute", top: beakerTop, left: Math.round((w - beaker) / 2) }}>
          <StampBeaker size={beaker} />
        </div>
      </div>

      {/* The postmark: two rings and a few cancel lines, over the left edge. */}
      <svg width={ring * 2 + (small ? 8 : 64)} height={ring * 2 + 8} viewBox={`0 0 ${ring * 2 + (small ? 8 : 64)} ${ring * 2 + 8}`}
        style={{ position: "absolute", left: -(ring + lead + dent), top: Math.round(h * (small ? 0.04 : 0.06)),
          overflow: "visible", transform: "rotate(-9deg)", transformOrigin: `${lead + ring}px ${ring + 4}px`,
          pointerEvents: "none" }}>
        <g fill="none" stroke={POSTMARK_INK} strokeLinecap="round" opacity="0.62">
          <circle cx={lead + ring} cy={ring + 4} r={ring} strokeWidth="2.4" strokeDasharray="38 3 22 2 60 4" />
          <circle cx={lead + ring} cy={ring + 4} r={ring - (small ? 6 : 8)} strokeWidth="1.2" />
          <path d={`M${lead + ring - ring * 0.55} ${ring + 4} h${ring * 1.1}`} strokeWidth="1.6" />
          <g strokeWidth="1.3">
            {[-0.28, 0.28].map((k, i) => (
              <path key={i} d={`M${lead + ring - ring * 0.38} ${ring + 4 + ring * k} h${ring * 0.76}`}
                strokeDasharray="3 3" />
            ))}
          </g>
          {!small && [0, 1, 2, 3].map((i) => (
            <path key={i} strokeWidth="1.8"
              d={`M2 ${ring - 9 + i * 8} q7 -5 14 0 t14 0 t14 0 t14 0`} opacity={i === 3 ? 0.7 : 1} />
          ))}
        </g>
      </svg>
    </div>
  );
}
