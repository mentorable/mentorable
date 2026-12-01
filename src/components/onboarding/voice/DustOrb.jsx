// "Globe of dust": the voice call's orb, ported from the picked mock
// (.claude/mockups/onboarding-options/voice/orbs/particles.js). A few thousand
// fine dots in blue, lilac and pink on a sphere that turns slowly in 3D, over a
// soft pastel glow. The advisor's voice pulses it outward, the student's draws
// it in, thinking sends bright bands round it, connecting gathers it under a
// scanning band, and idle it turns and breathes. The palette is fixed art: it
// does not follow the student's accent.
//
// The maths and constants are the mock's, unchanged. What is new is the frame:
// one requestAnimationFrame per orb that stops when unmounted, while the tab is
// hidden and while the canvas is off screen; a canvas capped at 1400 backing
// pixels; a dot count that drops if frames run slow; and, under reduced motion,
// the mock's frozen pose at 30 frames a second.

import { useEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";

// ── The mock's constants ────────────────────────────────────────────────────
// Blue to lilac to pink, pastel enough to stay calm, deep enough to read on the light ground.
const KEYS = [
  [62, 112, 230],
  [96, 140, 238],
  [128, 126, 238],
  [162, 116, 232],
  [204, 108, 206],
  [232, 110, 164],
];
const NH = 12, NA = 10;                 // colour buckets x alpha buckets
const GLOBE = 5200, VOLUME = 520;       // surface dots, dots inside the globe
const TOTAL = GLOBE + VOLUME;
const TILT = 0.42, ROLL = -0.32;        // the globe's axis leans back and to the side
const REACH = 1.15;                     // nothing is drawn past this many globe radii

const MAX_BACKING = 1400;               // px: the canvas's backing side never exceeds this
const MIN_WANT = 700;                   // the frame budget never drops the surface below this many dots
const BUDGET_MS = 10;                   // average draw() time above which the dot count drops
const BUDGET_FRAMES = 60;

function hash(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
function frac(x) { return x - Math.floor(x); }
function smooth(a, b, x) { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

function ramp(t) {
  const p = Math.max(0, Math.min(0.9999, t)) * (KEYS.length - 1), i = Math.floor(p), f = p - i;
  const a = KEYS[i], b = KEYS[i + 1];
  return [0, 1, 2].map((c) => Math.round(a[c] + (b[c] - a[c]) * f));
}

// A smooth noise field on the sphere: sines along a few fixed directions, summed.
const WAVES = [
  { d: [0.62, 0.55, 0.56], f: 2.3, p: 0.4, w: 1 },
  { d: [-0.71, 0.28, 0.65], f: 2.9, p: 2.1, w: 0.8 },
  { d: [0.2, -0.86, 0.47], f: 3.6, p: 4.0, w: 0.6 },
  { d: [-0.45, -0.38, -0.81], f: 4.7, p: 1.3, w: 0.42 },
  { d: [0.9, 0.1, -0.42], f: 6.1, p: 5.2, w: 0.3 },
];
const WSUM = WAVES.reduce((s, w) => s + w.w, 0);
function field(x, y, z) {
  let s = 0;
  for (let k = 0; k < WAVES.length; k++) {
    const w = WAVES[k];
    s += w.w * Math.sin(w.f * (w.d[0] * x + w.d[1] * y + w.d[2] * z) + w.p);
  }
  return s / WSUM;
}

const FILL = Array.from({ length: NH }, (_, h) => "rgb(" + ramp((h + 0.5) / NH).join(",") + ")");
// The three pastel washes behind the dust (pink, lilac, cyan), as rgb strings.
const SPOT_RGB = ["246, 170, 204", "190, 176, 246", "156, 212, 242"];
const SPOT_A = [2.2, 0.1, 4.3];

// Built once and shared by every mount: positions on the unit sphere and per-dot constants.
let P = null;
function build() {
  if (P) return P;
  P = {
    x: new Float32Array(TOTAL), y: new Float32Array(TOTAL), z: new Float32Array(TOTAL),
    r: new Float32Array(TOTAL), hue: new Float32Array(TOTAL), lon: new Float32Array(TOTAL),
    h1: new Float32Array(TOTAL), h2: new Float32Array(TOTAL), h3: new Float32Array(TOTAL),
  };
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < TOTAL; i++) {
    let y, rad, x, z, rr;
    if (i < GLOBE) {
      // Surface: a Fibonacci sphere in a scrambled order (1597 is coprime with 5200),
      // nudged off the lattice so the globe reads as dust, not as rows.
      const k = (i * 1597) % GLOBE;
      y = 1 - (k + 0.5 + (hash(i * 6.1) - 0.5) * 1.6) / GLOBE * 2;
      y = Math.max(-1, Math.min(1, y));
      rad = Math.sqrt(1 - y * y);
      const lon = golden * k + (hash(i * 8.3) - 0.5) * 0.9;
      x = Math.cos(lon) * rad; z = Math.sin(lon) * rad;
      rr = 1 + (hash(i * 3.1) - 0.5) * 0.03;
    } else {
      const u = hash(i * 1.7) * 2 - 1, th = hash(i * 2.3) * Math.PI * 2;
      rad = Math.sqrt(1 - u * u);
      x = Math.cos(th) * rad; y = u; z = Math.sin(th) * rad;
      rr = 0.3 + 0.62 * Math.pow(hash(i * 4.9), 0.6);
    }
    P.x[i] = x; P.y[i] = y; P.z[i] = z; P.r[i] = rr;
    P.lon[i] = Math.atan2(z, x);
    P.h1[i] = hash(i * 7.7); P.h2[i] = hash(i * 9.3); P.h3[i] = hash(i * 5.3);
    const h = 0.5 + 0.85 * field(x, y, z) + (P.h3[i] - 0.5) * 0.16;
    P.hue[i] = Math.max(0, Math.min(0.999, h));
  }
  return P;
}

// The colour and depth buckets. Drawing is synchronous, so every orb on the
// page fills and empties the same scratch lists within its own draw() call.
const NB = NH * NA;
let BUCKETS = null;
function buckets() {
  if (BUCKETS) return BUCKETS;
  BUCKETS = { x: [], y: [], s: [], n: new Int32Array(NB) };
  for (let b = 0; b < NB; b++) {
    BUCKETS.x.push(new Float32Array(TOTAL)); BUCKETS.y.push(new Float32Array(TOTAL)); BUCKETS.s.push(new Float32Array(TOTAL));
  }
  return BUCKETS;
}

/** One orb's renderer: eased state carried between frames, and draw(). No React. */
function createRenderer(canvas) {
  const D = build();
  const B = buckets();
  const ctx = canvas.getContext("2d");
  let W = 0, H = 0;

  // Eased values, carried between frames.
  let lvl = 0, out = 0, inward = 0, small = 0, think = 0, conn = 0, warm = 0, cool = 0, rest = 1;
  let rot = 0, sweep = 0;
  let wantCap = GLOBE;
  // The cursor: where it is (backing pixels, eased) and how hard it pushes (0 to 1, eased).
  let mx = 0, my = 0, push = 0;
  let pushR = 0, pushK = 0, pushT = 0;

  // Per-frame values read by put(), set at the top of draw() (no closure per frame).
  let cx = 0, cy = 0, G = 0, lim = 0, fade0 = 0, scanY = 0;
  let cr = 1, sr = 0, hueShift = 0;
  const ct = Math.cos(TILT), st = Math.sin(TILT);
  const cl = Math.cos(ROLL), sl = Math.sin(ROLL);

  function fit(side, dpr) {
    const w = Math.max(2, Math.round(side * 1.6 * dpr));
    if (w !== W || w !== H) { W = H = w; canvas.width = w; canvas.height = w; }
  }

  function blob(x, y, r, rgb, alpha) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, "rgba(" + rgb + "," + alpha + ")");
    g.addColorStop(0.5, "rgba(" + rgb + "," + alpha * 0.45 + ")");
    g.addColorStop(1, "rgba(" + rgb + ",0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // The light behind the dust: a faint cool halo and three pastel washes that turn
  // with the globe, all fading out before the globe's edge.
  function glow() {
    const g = ctx.createRadialGradient(cx, cy, G * 0.3, cx, cy, G * 1.22);
    g.addColorStop(0, "rgba(232, 236, 252, " + (0.5 + 0.2 * out) + ")");
    g.addColorStop(0.7, "rgba(232, 236, 252, " + (0.22 + 0.12 * out) + ")");
    g.addColorStop(1, "rgba(240, 242, 252, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(cx - G * 1.3, cy - G * 1.3, G * 2.6, G * 2.6);
    const base = 0.2 + 0.12 * out + 0.05 * think;
    const kk0 = 1 - 0.6 * cool, kk1 = 1 + 0.25 * think, kk2 = 1 + 0.7 * cool;
    for (let i = 0; i < 3; i++) {
      const a = SPOT_A[i] + rot * 0.6 + 0.3 * Math.sin(rot * 0.4 + i * 2);
      const k = i === 0 ? kk0 : i === 1 ? kk1 : kk2;
      blob(cx + Math.cos(a) * G * 0.33, cy + Math.sin(a) * G * 0.3, G * 0.74, SPOT_RGB[i], base * k);
    }
    blob(cx - G * 0.12, cy - G * 0.1, G * 0.5, "255, 255, 255", 0.45);
  }

  function put(px, py, pz, rr, hue, alpha, size, scan, jit) {
    // Rotate about the globe's own axis (y), lean back (x), roll (z), project.
    const x1 = px * cr - pz * sr, z1 = px * sr + pz * cr;
    const y2 = py * ct - z1 * st, z2 = py * st + z1 * ct;
    const x3 = x1 * cl - y2 * sl, y3 = x1 * sl + y2 * cl;
    let persp = 1 + z2 * rr * 0.08;
    const dz = (z2 + 1) / 2;
    // Depth: back dots faint and small, front dots bright and a touch larger.
    let a = alpha * (0.08 + 0.92 * Math.pow(dz, 1.4));
    let sz = size * (0.55 + 0.65 * dz);
    if (scan) {
      // Connecting: a level band of light sweeps down the globe as it gathers.
      let near = Math.max(0, 1 - Math.abs(y3 - scanY) / 0.15);
      near *= near;
      a *= 1 - 0.5 * conn + near * conn * 1.5;
      sz *= 1 + near * conn * 0.4;
      persp *= 1 + near * conn * 0.04;
    }
    let sx = x3 * rr * G * persp, sy = y3 * rr * G * persp;
    // The cursor: dust near it is pushed away and drifts back as the push eases
    // off. The pocket is not a circle: its edge is a few slow waves round the
    // cursor that keep turning, each dot reaches its own distance, and the push
    // carries a slight swirl, so the hole wobbles and frays.
    if (push > 0.002) {
      const dx = cx + sx - mx, dy = cy + sy - my, d2 = dx * dx + dy * dy;
      const far = pushR * 1.5;
      if (d2 < far * far) {
        const d = Math.sqrt(d2) + 0.001, ang = Math.atan2(dy, dx);
        const edge = pushR * (0.74
          + 0.24 * Math.sin(3 * ang + pushT * 1.3)
          + 0.15 * Math.sin(5 * ang - pushT * 2.1 + 1.7)
          + 0.1 * Math.sin(2 * ang + pushT * 0.6 + 4.2)
          + (jit - 0.5) * 0.4);
        if (d < edge) {
          const f = 1 - d / edge, k = push * f * f * pushK * (0.65 + 0.7 * jit) / d;
          const swirl = 0.45 * Math.sin(pushT * 0.8 + jit * 6.28);
          sx += (dx - dy * swirl) * k; sy += (dy + dx * swirl) * k;
          a *= 1 + 0.35 * push * f;
        }
      }
    }
    // Fade with distance from the centre, and never past the reach.
    const dist = Math.sqrt(sx * sx + sy * sy);
    if (dist > lim) return;
    if (dist > fade0) a *= 1 - smooth(fade0, lim, dist);
    if (a < 0.03) return;
    const hb = Math.max(0, Math.min(NH - 1, Math.floor((hue + hueShift) * NH)));
    const ab = Math.max(0, Math.min(NA - 1, Math.floor(a * NA)));
    const k = hb * NA + ab, n = B.n[k]++;
    B.x[k][n] = cx + sx; B.y[k][n] = cy + sy; B.s[k][n] = sz;
  }

  function draw(s, side, dpr) {
    ctx.clearRect(0, 0, W, H);
    if (side < 4) return;
    cx = W / 2; cy = H / 2;
    const R = side * 0.36;
    const calm = s.reduced ? 0.3 : 1;
    // Reduced motion: every drift is frozen at one pose; only a small level response remains.
    const clock = s.reduced ? 2 : s.clock;

    // Dot size and how many to draw, from the globe's size: dense enough to read as a
    // globe at 96px, fine even dust at 560px.
    const dot = Math.max(0.6 * dpr, Math.min(1.05 * dpr, R * 0.005));
    const want = Math.min(GLOBE, wantCap, Math.max(MIN_WANT, 0.5 * R * R / (dot * dot)));
    const stride = GLOBE / want;

    // The whole globe's scale: the student's turn shrinks it, the advisor's lifts it.
    const breathe = s.reduced ? 0 : Math.sin(clock * 1.1) * 0.012 * rest;
    G = R * (1 + breathe) * (1 - 0.2 * small - 0.08 * inward) * (1 + 0.05 * out);
    lim = R * REACH; fade0 = R * (REACH - 0.1);
    pushR = G * 0.55; pushK = G * 0.26; pushT = clock;

    glow();

    cr = Math.cos(rot); sr = Math.sin(rot);
    hueShift = 0.06 * warm - 0.24 * cool;
    const pulse = clock * 3.2;                      // outward waves across the surface
    const scanP = Math.min(1, s.modeAge / 1.2);
    scanY = -Math.cos(scanP * Math.PI) * 1.05;
    const gather = 1 - scanP * scanP * (3 - 2 * scanP);
    const bandAt = sweep - rot;                     // the thinking bands, in the globe's own longitude
    const scan = conn > 0.002;

    B.n.fill(0);

    let i, f;
    // The globe's surface.
    for (let j = 0; j < want; j++) {
      i = Math.floor(j * stride);
      let r = D.r[i], a = 1, sz = dot, hue = D.hue[i];
      // Rest: a slow breath of individual dots.
      r += Math.sin(clock * 0.9 + D.h2[i] * 40) * 0.01 * calm;
      // Advisor: a travelling wave of outward pushes, sparks that lift off and fade.
      if (out > 0.002) {
        const wave = 0.5 + 0.5 * Math.sin(D.y[i] * 5 + D.x[i] * 2.5 - pulse);
        r += out * (0.025 + 0.085 * wave * wave) * calm;
        if (D.h1[i] < 0.28) {
          f = frac(clock * 0.55 + D.h2[i]);
          r += out * f * 0.16 * calm;
          a *= (1 - f) * (1 + 0.6 * out);
        }
        // Shimmer: dots glint with the voice, briefly larger and fully lit.
        let tw = 0.5 + 0.5 * Math.sin(clock * 13 + D.h3[i] * 80);
        tw = tw * tw; tw = tw * tw * tw;
        sz *= 1 + 0.5 * out * tw * calm;
        a *= 1 - 0.15 * out * (1 - tw) + 0.35 * out * tw;
      }
      // Student: dust falls in from a faint halo to the surface.
      if (inward > 0.002 && D.h1[i] < 0.24) {
        f = frac(clock * 0.45 + D.h2[i]);
        r += inward * (1 - f) * 0.42 * calm;
        a *= Math.min(1, f * 1.6) * (0.35 + 0.65 * f);
      }
      // Thinking: two bright bands travel round the globe along the latitude lines.
      if (think > 0.002) {
        const c1 = Math.cos(D.lon[i] + 0.35 * D.y[i] - bandAt);
        const band = Math.pow(Math.max(0, c1), 40) + 0.75 * Math.pow(Math.max(0, -c1), 40);
        a *= 1 - 0.5 * think + band * think * 2.2;
        sz *= 1 + band * think * 0.5;
        hue += (0.2 - hue) * Math.min(1, band * 1.6) * think;   // the band is one clear blue
        r += band * think * 0.03 * calm;
      }
      // Connecting: the dust wakes, drifts loose and gathers back into the globe.
      if (scan) r += conn * gather * (0.03 + 0.13 * D.h2[i] * D.h2[i]) * calm;
      put(D.x[i], D.y[i], D.z[i], r, hue, a, sz, scan, D.h2[i]);
    }
    // A little volume, faint, so the globe has depth inside.
    const vEvery = Math.max(1, Math.round(stride));
    for (i = GLOBE; i < TOTAL; i += vEvery) {
      put(D.x[i], D.y[i], D.z[i], D.r[i] * (1 + 0.06 * out), D.hue[i], 0.55, dot * 0.8, false, D.h2[i]);
    }

    // Draw back to front: faint buckets first. Dots are tiny squares; a rare glint is round.
    for (let ab = 0; ab < NA; ab++) {
      ctx.globalAlpha = (ab + 0.5) / NA;
      for (let hb = 0; hb < NH; hb++) {
        const k = hb * NA + ab, n = B.n[k];
        if (!n) continue;
        const X = B.x[k], Y = B.y[k], S = B.s[k];
        ctx.fillStyle = FILL[hb];
        ctx.beginPath();
        for (let mI = 0; mI < n; mI++) {
          const rs = S[mI];
          if (rs < 1.2) ctx.rect(X[mI] - rs, Y[mI] - rs, rs * 2, rs * 2);
          else { ctx.moveTo(X[mI] + rs, Y[mI]); ctx.arc(X[mI], Y[mI], rs, 0, 6.2832); }
        }
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    return want;
  }

  const approach = (cur, target, rate, s) => (s.still ? target : cur + (target - cur) * (1 - Math.exp(-rate * s.dt)));

  /** One frame: ease toward the state, then draw. `s` = { mode, live, level, clock, dt, modeAge, still, reduced }. */
  function frame(s, side, dpr) {
    fit(side, dpr);
    const calm = s.reduced ? 0.3 : 1;
    // Fast attack, slower release: a pulse per syllable that never jitters.
    lvl = approach(lvl, s.level, s.level > lvl ? 24 : 8, s);
    out = approach(out, s.mode === "agent" ? lvl * calm : 0, 14, s);
    inward = approach(inward, s.mode === "user" ? lvl * calm : 0, 10, s);
    small = approach(small, s.mode === "user" ? 1 : 0, 4, s);
    think = approach(think, s.mode === "thinking" ? 1 : 0, 3, s);
    conn = approach(conn, s.mode === "connecting" ? 1 : 0, 6, s);
    warm = approach(warm, s.mode === "agent" ? 1 : 0, 2.5, s);
    cool = approach(cool, s.mode === "user" ? 1 : 0, 2.5, s);
    rest = approach(rest, s.live ? 0.5 : 1, 2, s);
    // The cursor, in backing pixels. A fresh push starts where the cursor is
    // rather than sweeping in from where the last one ended.
    const on = !!(s.pointer && s.pointer.in && !s.still && !s.reduced);
    if (on) {
      const tx = s.pointer.x * W, ty = s.pointer.y * H;
      if (push < 0.02) { mx = tx; my = ty; }
      else { mx = approach(mx, tx, 16, s); my = approach(my, ty, 16, s); }
    }
    push = approach(push, on ? 1 : 0, on ? 6 : 2.4, s);
    if (s.reduced) {
      rot = 0.6; sweep = 1.25;
    } else if (s.still) {
      rot = s.clock * 0.16;
      sweep = 1.3;                      // one band just right of the front, mid-journey
    } else {
      // Thinking turns the globe faster, and the bands travel faster still.
      rot += s.dt * (0.14 + 0.18 * conn + 0.32 * think + 0.1 * out - 0.04 * small);
      sweep += s.dt * (0.4 + 0.9 * think);
    }
    return draw(s, side * dpr, dpr);
  }

  return {
    frame,
    /** The frame budget lowered the dot count: never below MIN_WANT, never above the mock's. */
    lower(currentWant) { wantCap = Math.max(MIN_WANT, Math.round(Math.min(wantCap, currentWant) * 0.7)); return wantCap; },
    clear() { if (W && H) ctx.clearRect(0, 0, W, H); },
  };
}

/**
 * The orb. Fills the square host it is given; the canvas overhangs it by 30%
 * on every side so the glow is never clipped (the host is overflow: visible).
 */
export default function DustOrb({
  mode = "idle",
  live = false,
  getAgentLevel,
  getUserLevel,
  still = false,
  clock = 10,
  modeAge = 0.6,
  interactive = false,
}) {
  const reduced = !!useReducedMotion();
  const boxRef = useRef(null);
  const canvasRef = useRef(null);

  // Everything the loop reads, current on every render.
  const props = useRef({});
  props.current = { mode, live, getAgentLevel, getUserLevel, still, clock, modeAge, reduced, interactive };
  // When the mode last changed, on the loop's own clock (seconds since mount).
  const modeRef = useRef({ mode, since: 0 });
  const api = useRef(null);   // { redraw } from the effect below

  if (modeRef.current.mode !== mode) {
    modeRef.current = { mode, since: api.current ? api.current.clockNow() : 0 };
  }

  useEffect(() => {
    const box = boxRef.current, canvas = canvasRef.current;
    if (!box || !canvas) return undefined;
    const r = createRenderer(canvas);
    const t0 = performance.now();
    const clockNow = () => (performance.now() - t0) / 1000;
    let side = 0;
    let raf = 0, alive = true, visible = true, onScreen = true;
    let last = 0, skip = false;
    let costSum = 0, costN = 0;
    // Where the cursor is over the canvas, as fractions of its box (0 to 1 inside it).
    const ptr = { x: 0, y: 0, in: false };
    const onMove = (e) => {
      if (!props.current.interactive) return;
      const b = canvas.getBoundingClientRect();
      if (b.width < 1) return;
      ptr.x = (e.clientX - b.left) / b.width;
      ptr.y = (e.clientY - b.top) / b.height;
      ptr.in = ptr.x >= 0 && ptr.x <= 1 && ptr.y >= 0 && ptr.y <= 1;
    };
    const onOut = () => { ptr.in = false; };
    window.addEventListener("pointermove", onMove, { passive: true });
    // A finger lifting leaves no hover behind, so the push ends with the touch.
    const onUp = (e) => { if (e.pointerType === "touch") onOut(); };
    window.addEventListener("pointerup", onUp, { passive: true });
    document.addEventListener("pointerleave", onOut);
    window.addEventListener("blur", onOut);

    const dprFor = (s) => {
      const d = Math.min(window.devicePixelRatio || 1, 2);
      return s > 0 ? Math.min(d, MAX_BACKING / (s * 1.6)) : d;
    };

    const levelFor = (p) => {
      try {
        if (p.mode === "agent") return clamp01(+(p.getAgentLevel ? p.getAgentLevel() : 0) || 0);
        if (p.mode === "user") return clamp01(+(p.getUserLevel ? p.getUserLevel() : 0) || 0);
      } catch { /* a level getter that throws reads as silence */ }
      return 0;
    };

    // Still: three frames with the same state, as the lab does, then nothing until asked again.
    const drawStill = () => {
      if (side < 1) { r.clear(); return; }
      const p = props.current;
      const s = { mode: p.mode, live: p.live, level: levelFor(p), clock: p.clock, dt: 1 / 60, modeAge: p.modeAge, still: true, reduced: p.reduced };
      const dpr = dprFor(side);
      for (let k = 0; k < 3; k++) r.frame(s, side, dpr);
    };

    const tick = (ts) => {
      raf = 0;
      if (!alive) return;
      const p = props.current;
      if (p.still) { drawStill(); return; }
      if (!visible || !onScreen) return;          // restarted by the observers
      raf = requestAnimationFrame(tick);
      // Reduced motion: 30 frames a second (skip alternate frames; dt carries over).
      if (p.reduced) { skip = !skip; if (skip) return; }
      const dt = last ? Math.min(0.25, (ts - last) / 1000) : 1 / 60;
      last = ts;
      if (side < 1) return;                       // hidden: draw nothing, never size a canvas to 0
      const clock = clockNow();
      const s = { mode: p.mode, live: p.live, level: levelFor(p), clock, dt, modeAge: Math.max(0, clock - modeRef.current.since), still: false, reduced: p.reduced, pointer: p.interactive ? ptr : null };
      const c0 = performance.now();
      const want = r.frame(s, side, dprFor(side));
      costSum += performance.now() - c0;
      if (++costN >= BUDGET_FRAMES) {
        if (costSum / costN > BUDGET_MS && want > MIN_WANT) r.lower(want);
        costSum = 0; costN = 0;
      }
    };

    const start = () => {
      if (!alive || raf) return;
      if (props.current.still) { drawStill(); return; }
      if (!visible || !onScreen) return;
      last = 0;
      raf = requestAnimationFrame(tick);
    };
    const stop = () => { if (raf) cancelAnimationFrame(raf); raf = 0; };

    const measure = () => {
      // Layout size, not the transformed one: an entrance scale must not resize the canvas.
      side = Math.max(0, Math.min(box.clientWidth, box.clientHeight));
    };
    measure();

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => {
      const before = side;
      measure();
      if (props.current.still && Math.abs(before - side) > 0.5) drawStill();
      else if (side < 1) r.clear();
    }) : null;
    if (ro) ro.observe(box);

    const io = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver((entries) => {
      onScreen = entries[entries.length - 1].isIntersecting;
      if (onScreen) start(); else stop();
    }) : null;
    if (io) io.observe(canvas);

    const onVis = () => {
      visible = !document.hidden;
      if (visible) start(); else stop();
    };
    document.addEventListener("visibilitychange", onVis);
    visible = !document.hidden;

    api.current = { clockNow, redraw: () => { measure(); if (props.current.still) drawStill(); else start(); } };
    start();

    return () => {
      alive = false;
      stop();
      if (ro) ro.disconnect();
      if (io) io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointerleave", onOut);
      window.removeEventListener("blur", onOut);
      api.current = null;
    };
  }, []);

  // Still frames follow their props; a live loop picks props up by itself.
  useEffect(() => {
    if (api.current) api.current.redraw();
  }, [still, mode, live, clock, modeAge, reduced]);

  return (
    <div ref={boxRef} style={{ position: "relative", width: "100%", height: "100%" }}>
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        style={{ position: "absolute", left: "-30%", top: "-30%", width: "160%", height: "160%", pointerEvents: "none" }}
      />
    </div>
  );
}

function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
