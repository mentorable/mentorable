import { interpolate, useCurrentFrame } from "remotion";
import { CLAMP, progress } from "../../../kit/motion.js";
import { PhoneFrame } from "../../../kit/PhoneFrame.jsx";
import { Tap } from "../../../kit/Tap.jsx";
import { Keyboard } from "../../../screens/outreach/ui.jsx";
import { SUGGESTIONS } from "../demoData.js";
import { BAND, Insert, Page } from "./appKit.jsx";
import { PickScreen } from "./questScreens.jsx";
import { Thumb } from "./Thumb.jsx";
import { glide } from "./motion.js";

// 4.8 s, under "Its Quest turns one goal into milestones, with one small task
// a day." Quest's start screen, Pick your quest (QuestSetup.jsx):
//   0    "Finding ideas that fit you..." while the suggestions load
//   14   three ideas drawn from his record land (a chemistry experiment, a
//        calculus study group, a chemistry competition), held to read
//   62   a slow drag down past them to "Write your own"
//   98   a thumb taps it: the card takes the accent, its box opens with the
//        starters, and the keyboard rises (iOS raises it for a tap)
//   100  held to the end (1.5 s); the next insert types his goal into it.

const AT = { ideas: 14, drag: 62, dragEnd: 90, tap: 98 };

export default function QuestSetupInsert() {
  const frame = useCurrentFrame();
  const open = frame >= AT.tap + 2;
  const scroll = (m) => glide(frame, AT.drag, AT.dragEnd, 0,
    // "Write your own" a little above the band's middle, so its open box and starters fit under it.
    m.own ? m.own.top + BAND.top - 150 : 0);
  return (
    <Insert>
      <PhoneFrame seed="quest-setup" time="10:55">
        <Page scroll={scroll} layoutKey={`${frame >= AT.ideas}-${open}`}
          overlay={(m, onPage) => (m.ownTitle
            ? <Tap at={AT.tap} x={150} y={onPage(m.ownTitle.top + m.ownTitle.height / 2)} /> : null)}>
          <PickScreen ideas={frame >= AT.ideas ? SUGGESTIONS : null}
            appear={interpolate(frame, [AT.ideas, AT.ideas + 4], [0, 1], CLAMP)}
            own={open ? { text: "", focused: true, typing: false } : null} />
        </Page>
        <Thumb at={AT.drag} end={AT.dragEnd} x={240} y={410} dy={-300} />
        <Keyboard shown={progress(frame, AT.tap + 2, 9)} suggestions={["I", "The", "I'm"]} />
      </PhoneFrame>
    </Insert>
  );
}
