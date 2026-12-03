import "./reactGlobal.js";
import story from "../../../../town/stories/003-the-transcript/story.json";
import Intro from "./Intro.jsx";
import Record from "./Record.jsx";
import QuestSetupInsert from "./QuestSetupInsert.jsx";
import QuestGoal from "./QuestGoal.jsx";
import QuestTalk from "./QuestTalk.jsx";
import QuestPlan from "./QuestPlan.jsx";
import TalonListing from "./TalonListing.jsx";
import PoiseReport from "./PoiseReport.jsx";
import BeakerDraft from "./BeakerDraft.jsx";
import QuestStreak from "./QuestStreak.jsx";
import AgentsHub from "./AgentsHub.jsx";

// Story 003's app inserts: the app on a phone, with one light action, keyed
// as story.json keys them. Story003 draws each on the phone in Theo's hands
// (PhoneFrame's ScreenOnly mode, mapped onto the tracked screen); on their
// own (Story003Inserts) they are full 1080x1920 frames. Each is timed for
// exactly its `frames`; render it inside a <Sequence> of that length so its
// clock starts at 0. Theo's demo data is in ../demoData.js.

export const INSERTS = {
  intro: { component: Intro, frames: 126 },
  record: { component: Record, frames: 120 },
  questSetup: { component: QuestSetupInsert, frames: 144 },
  questGoal: { component: QuestGoal, frames: 84 },
  questTalk: { component: QuestTalk, frames: 96 },
  questPlan: { component: QuestPlan, frames: 126 },
  agentsHub: { component: AgentsHub, frames: 174 },
  talonListing: { component: TalonListing, frames: 114 },
  poiseReport: { component: PoiseReport, frames: 90 },
  beakerDraft: { component: BeakerDraft, frames: 108 },
  questStreak: { component: QuestStreak, frames: 66 },
};

/** The order they play in the story. */
export const INSERT_ORDER = story.beats.flatMap((b) => b.inserts.map((i) => i.key));

// The scenes are timed to these lengths. story.json (fitted to the voice)
// may play one faster, and keeps the authored length as sceneFrames; say so
// if that no longer matches the scene.
for (const b of story.beats) {
  for (const i of b.inserts) {
    const scene = i.sceneFrames ?? i.frames;
    if (!INSERTS[i.key]) console.warn(`[003 inserts] story.json has an insert "${i.key}" with no scene`);
    else if (INSERTS[i.key].frames !== scene) {
      console.warn(`[003 inserts] "${i.key}" is ${scene} frames in story.json but its scene is timed for ${INSERTS[i.key].frames}`);
    }
  }
}
