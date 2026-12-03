import { AbsoluteFill, Sequence } from "remotion";
import { BG } from "../../../brand/brand.js";
import { RALEWAY } from "../../../brand/fonts.js";
import { SafeZoneGuide } from "../../../kit/SafeZoneGuide.jsx";
import { INSERTS, INSERT_ORDER } from "./index.js";

// Story 003's app inserts, played back to back for checking them: not a
// video. The story (../index.jsx) cuts each one in at its place in
// story.json. `guides` shades what TikTok and Reels cover.

const ORDER = INSERT_ORDER.map((key) => ({ key, ...INSERTS[key] }));
let at = 0;
for (const s of ORDER) { s.from = at; at += s.frames; }

/** Where each insert starts in the preview, for stills: { key: frame }. */
export const PREVIEW_FROM = Object.fromEntries(ORDER.map((s) => [s.key, s.from]));

export const STORY_003_INSERTS = {
  id: "Story003Inserts",
  durationInFrames: at,
  defaultProps: { guides: false },
};

export function Story003Inserts({ guides = false }) {
  return (
    <AbsoluteFill style={{ background: BG, fontFamily: RALEWAY }}>
      {ORDER.map(({ key, component: Insert, from, frames }) => (
        <Sequence key={key} name={key} from={from} durationInFrames={frames}>
          <Insert />
        </Sequence>
      ))}
      {guides && <SafeZoneGuide />}
    </AbsoluteFill>
  );
}
