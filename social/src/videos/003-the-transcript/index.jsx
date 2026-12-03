import { AbsoluteFill, Audio, OffthreadVideo, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";
import story from "../../../town/stories/003-the-transcript/story.json";
import voiceFit from "../../../town/stories/003-the-transcript/voice.json";
import phoneTrack from "../../../town/stories/003-the-transcript/phone_track.json";
import { COLUMN, InkProvider, RIGHT_RAIL, SANS, TEXT, TEXT_MUTED, WHITE, inkFor, lighten, useInk } from "../../brand/brand.js";
import { BEAKER, TALON } from "../../brand/sprites.js";
import { POISE } from "../../../../src/components/agents/sprites/poise.js";
import { Wordmark } from "../../kit/Brand.jsx";
import { FrameSprite } from "../../kit/FrameSprite.jsx";
import { SCREEN_PX, ScreenOnly } from "../../kit/PhoneFrame.jsx";
import { ACCENT } from "./demoData.js";
import { INSERTS } from "./inserts/index.js";

// Video #3, "The transcript": the In this town story. The picture is the
// Blender render (social/town/stories/003-the-transcript, copied to
// public/town/story003.mp4); on top go the app-screen cutaways, the captions
// (one word at a time, the trend's style), the name tags, the day tally, the
// end card and the narration. Every frame number comes from story.json, which
// the Blender build reads too, so the two never drift; town/scripts/fit_voice.py
// fits story.json to the voice take and writes voice.json (each caption word's
// frame) and public/town/story003_voice.m4a. Story frames count from 1;
// Remotion's from 0.

const ALL_INSERTS = story.beats.flatMap((b) => b.inserts);
const NAMES = new Set(["mentorable", "mentorable's", "quest", "talon", "poise", "beaker", "agents"]);

export const STORY_003 = {
  id: "Story003",
  durationInFrames: story.totalFrames,
  defaultProps: { accent: ACCENT, voice: "town/story003_voice.m4a" },
};

/** CSS matrix3d taking a w x h box (origin at its top left) onto the quad q,
 *  [top-left, top-right, bottom-right, bottom-left] in frame pixels: the
 *  square-to-quad projective map, scaled down to the box. */
function quadMatrix(w, h, q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / den;
  const k = (dx1 * dy3 - dx3 * dy1) / den;
  const a = x1 - x0 + g * x1, b = x3 - x0 + k * x3;
  const d = y1 - y0 + g * y1, e = y3 - y0 + k * y3;
  return `matrix3d(${[a / w, d / w, 0, g / w, b / h, e / h, 0, k / h, 0, 0, 1, 0, x0, y0, 0, 1].join(",")})`;
}

/** An app insert drawn on the phone in Theo's hands: Blender tracks the
 *  screen's corners every frame (phone_track.json), and the insert's screen
 *  is mapped onto them. A frame with no track shows the insert full frame. */
function OnPhone({ children }) {
  const frame = useCurrentFrame();
  const q = phoneTrack.frames[String(frame + 1)];
  if (!q) return children;
  return (
    <div style={{ position: "absolute", left: 0, top: 0, width: SCREEN_PX.width, height: SCREEN_PX.height,
      transformOrigin: "0 0", transform: quadMatrix(SCREEN_PX.width, SCREEN_PX.height, q), overflow: "hidden" }}>
      <ScreenOnly.Provider value>{children}</ScreenOnly.Provider>
      {/* a little glass: a soft sheen from the top left */}
      <div style={{ position: "absolute", inset: 0, pointerEvents: "none",
        background: "linear-gradient(150deg, rgba(255,255,255,0.12), rgba(255,255,255,0) 38%)" }} />
    </div>
  );
}

/** The centred column a block at `top` (up to `height` tall) may use: full
 *  width above the share rail, the phone's 780 px column beside it. */
function column(top, height) {
  return top + height <= RIGHT_RAIL.top ? COLUMN.top : COLUMN.beside;
}

function insertAt(frame) {
  const f = frame + 1;
  return ALL_INSERTS.find((i) => f >= i.start && f < i.start + i.frames);
}

function overlayAt(frame, kind) {
  const f = frame + 1;
  return story.overlays.find((o) => o.kind === kind && f >= o.start && f < o.start + o.frames);
}

// Each word shows from the frame the narrator says it until the next one;
// a null word clears the caption between lines.
const clean = (w) => w.replace(/^["“]|["”.,:!?]+$/g, "").replace(/["”]$/, "");
const WORDS = voiceFit.words.map((w) => ({ text: w.text && clean(w.text), start: w.start }));

function Caption() {
  const frame = useCurrentFrame();
  const ink = useInk();
  if (overlayAt(frame, "endcard")) return null;
  let current = null;
  for (const w of WORDS) {
    if (w.start <= frame) current = w;
    else break;
  }
  if (!current || !current.text) return null;
  const since = frame - current.start;
  const scale = interpolate(since, [0, 3], [0.84, 1], { extrapolateRight: "clamp" });
  const hi = NAMES.has(current.text.toLowerCase());
  const top = insertAt(frame) || overlayAt(frame, "captionTop") ? 230 : 1100;
  return (
    <div style={{ position: "absolute", ...column(top, 200), top, height: 200, display: "flex",
      alignItems: "center", justifyContent: "center" }}>
      <span style={{ fontFamily: SANS, fontWeight: 800, fontSize: 132, lineHeight: 1, letterSpacing: "-0.01em",
        color: hi ? lighten(ink.accent, 0.3) : WHITE, WebkitTextStroke: "16px #121212", paintOrder: "stroke fill",
        textShadow: "0 9px 0 rgba(0,0,0,0.35)", transform: `scale(${scale})`, whiteSpace: "nowrap" }}>
        {current.text}
      </span>
    </div>
  );
}

function Tag() {
  const frame = useCurrentFrame();
  const ink = useInk();
  const o = overlayAt(frame, "tag");
  if (!o) return null;
  const since = frame + 1 - o.start;
  const left = o.start + o.frames - 1 - (frame + 1);
  const shown = Math.min(interpolate(since, [0, 6], [0, 1], { extrapolateRight: "clamp" }),
    interpolate(left, [0, 5], [0, 1], { extrapolateRight: "clamp" }));
  const top = insertAt(frame) || overlayAt(frame, "captionTop") ? 425 : 1290;
  return (
    <div style={{ position: "absolute", ...COLUMN.beside, top, display: "flex", justifyContent: "center",
      opacity: shown, transform: `translateY(${(1 - shown) * 18}px)` }}>
      <div style={{ background: WHITE, borderRadius: 26, padding: "18px 30px", maxWidth: COLUMN.beside.width,
        boxSizing: "border-box", textAlign: "center",
        boxShadow: "0 10px 30px rgba(0,0,0,0.25)" }}>
        <div style={{ fontFamily: SANS, fontWeight: 800, fontSize: 46, color: ink.title, lineHeight: 1.1 }}>{o.title}</div>
        <div style={{ fontFamily: SANS, fontWeight: 600, fontSize: 34, color: TEXT, lineHeight: 1.25, marginTop: 6 }}>{o.sub}</div>
      </div>
    </div>
  );
}

function Tally() {
  const frame = useCurrentFrame();
  const o = overlayAt(frame, "tally");
  if (!o) return null;
  const since = frame + 1 - o.start;
  const shown = interpolate(since, [0, 6], [0, 1], { extrapolateRight: "clamp" });
  return (
    <div style={{ position: "absolute", ...COLUMN.top, top: 300, display: "flex", justifyContent: "center", opacity: shown }}>
      <div style={{ background: WHITE, borderRadius: 26, padding: "20px 34px", fontFamily: SANS, fontWeight: 800,
        fontSize: 50, color: TEXT, boxShadow: "0 10px 30px rgba(0,0,0,0.25)" }}>{o.title}</div>
    </div>
  );
}

function EndCard() {
  const frame = useCurrentFrame();
  const o = overlayAt(frame, "endcard");
  if (!o) return null;
  const since = frame + 1 - o.start;
  const shown = interpolate(since, [0, 10], [0, 1], { extrapolateRight: "clamp" });
  return (
    <AbsoluteFill style={{ background: `rgba(245,245,245,${0.96 * shown})`, alignItems: "center", justifyContent: "center" }}>
      <div style={{ opacity: shown, display: "flex", flexDirection: "column", alignItems: "center", gap: 46, marginTop: -120 }}>
        <Wordmark size={120} />
        <div style={{ display: "flex", gap: 30, alignItems: "flex-end" }}>
          <FrameSprite sprite={TALON} state="celebrating" scale={6} />
          <FrameSprite sprite={POISE} state="celebrating" scale={6} offset={5} />
          <FrameSprite sprite={BEAKER} state="celebrating" scale={6} offset={9} />
        </div>
        <div style={{ fontFamily: SANS, fontWeight: 700, fontSize: 58, color: TEXT }}>Link in bio</div>
        <div style={{ fontFamily: SANS, fontWeight: 500, fontSize: 36, color: TEXT_MUTED }}>College applications, planned with you</div>
      </div>
    </AbsoluteFill>
  );
}

export function Story003({ accent = ACCENT, voice = STORY_003.defaultProps.voice }) {
  return (
    <InkProvider value={inkFor(accent)}>
      <AbsoluteFill style={{ background: "#000" }}>
        <OffthreadVideo src={staticFile("town/story003.mp4")} muted />
        {ALL_INSERTS.map((i) => {
          // Each scene is animated for sceneFrames; the voice fit may give it
          // fewer, so its clock runs faster (durationInFrames is in its clock).
          const Insert = INSERTS[i.key].component;
          const scene = i.sceneFrames ?? i.frames;
          return (
            <OnPhone key={i.key}>
              <Sequence from={i.start - 1} durationInFrames={scene} playbackRate={scene / i.frames}>
                <Insert />
              </Sequence>
            </OnPhone>
          );
        })}
        <Tally />
        <Tag />
        <Caption />
        <EndCard />
        {voice ? <Audio src={staticFile(voice)} /> : null}
      </AbsoluteFill>
    </InkProvider>
  );
}
