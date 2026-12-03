import { useCurrentFrame } from "remotion";
import { PhoneFrame } from "../../../kit/PhoneFrame.jsx";
import { PLAN } from "../demoData.js";
import { BAND, Insert, Page, placeAt } from "./appKit.jsx";
import { PlanScreen } from "./questScreens.jsx";
import { Thumb } from "./Thumb.jsx";
import { glide } from "./motion.js";

// 4.2 s, under "then made the plan: test every fountain in my district."
// The drafted plan (QuestSetup.jsx DraftReview), as it arrives after Quest
// maps it. Five milestones with their descriptions are taller than the band
// a viewer can read on a phone, so it is read in two holds:
//   0    "Milestones 5", 60 days at 30 minutes a day, and milestones 1 and 2
//        (Learn to test water, Get permission), held 1.6 s
//   48   a slow drag up
//   72   milestones 3 to 5 (Test every fountain, Map the results, Show the
//        school board), held to the end (1.8 s); "Test every fountain"
//        arrives as the line says it

const AT = { drag: 48, dragEnd: 72 };

export default function QuestPlan() {
  const frame = useCurrentFrame();
  const scroll = (m) => glide(frame, AT.drag, AT.dragEnd,
    placeAt(m, "milestones", BAND.top + 2),
    m.m5 ? m.m5.bottom + BAND.top - (BAND.bottom - 4) : 0);
  return (
    <Insert>
      <PhoneFrame seed="quest-plan" time="10:58">
        <Page scroll={scroll}><PlanScreen plan={PLAN} /></Page>
        <Thumb at={AT.drag} end={AT.dragEnd} x={236} y={400} dy={-250} />
      </PhoneFrame>
    </Insert>
  );
}
