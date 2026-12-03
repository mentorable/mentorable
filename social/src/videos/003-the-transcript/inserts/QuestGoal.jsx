import { useCurrentFrame } from "remotion";
import { PhoneFrame } from "../../../kit/PhoneFrame.jsx";
import { useTyping } from "../../../kit/typing.jsx";
import { Keyboard } from "../../../screens/outreach/ui.jsx";
import { GOAL, SUGGESTIONS } from "../demoData.js";
import { BAND, Insert, Page } from "./appKit.jsx";
import { PickScreen } from "./questScreens.jsx";

// 2.8 s, at the end of "My goal: find out why the fountain water at school
// tastes like metal." The same screen as questSetup, where it left off: Write
// your own is open and focused, and the story's shot before this one showed
// his thumbs typing, so the box already holds most of the goal. The last
// words land key by key (4 to about 38), the starters having gone with the
// first letter, Continue turns on, and the whole goal holds to the end (1.5 s).

const TYPED = "Find out why the fountain water at school tastes";
const REST = GOAL.slice(TYPED.length);           // " like metal"
const START = 4;

/** The predictive bar for the word under the caret. */
function suggestionsFor(text) {
  const word = text.split(" ").pop().toLowerCase();
  if (!word) return ["like", "a", "so"];
  if ("like".startsWith(word)) return ["like", "likes", "liked"];
  if ("metal".startsWith(word)) return ["metal", "metallic", "metals"];
  if (word === "tastes") return ["tastes", "taste", "tasted"];
  return [word, "", ""];
}

export default function QuestGoal() {
  const frame = useCurrentFrame();
  const typed = useTyping([{ text: REST }], { start: START, seed: "quest-goal" });
  const text = TYPED + typed.value;
  return (
    <Insert>
      <PhoneFrame seed="quest-goal" time="10:56">
        <Page scroll={(m) => (m.own ? m.own.top + BAND.top - 150 : 0)}>
          <PickScreen ideas={SUGGESTIONS} own={{ text, focused: true, typing: typed.typing || frame < START }} />
        </Page>
        <Keyboard shown={1} suggestions={suggestionsFor(text)} />
      </PhoneFrame>
    </Insert>
  );
}
