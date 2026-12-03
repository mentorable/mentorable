import { useCurrentFrame } from "remotion";
import { pop } from "../../../kit/motion.js";
import { PhoneFrame } from "../../../kit/PhoneFrame.jsx";
import { Tap } from "../../../kit/Tap.jsx";
import { GOAL, TALK } from "../demoData.js";
import { BAND, Insert, Page } from "./appKit.jsx";
import { TalkScreen } from "./questScreens.jsx";
import { SETTLE, glide } from "./motion.js";

// 3.2 s, under "It asked me a few questions". The few quick questions before
// the plan (QuestSetup.jsx Talk, POST /quest/talk), one at a time:
//   0    his advisor's first question, his answer (what he wants at the end:
//        a real answer about what's in the water), and the second question
//        (what he's starting from), with his reply typed in the box below
//   40   a thumb presses Send: his reply joins the log and "Thinking..."
//        shows while the next turn is on its way; the page follows the new
//        lines up (42 to 60)
//   60   the second question and his answer (good at chemistry, never tested
//        water) held to the end (1.2 s)

const AT = { send: 40, sent: 42, settled: 60 };

export default function QuestTalk() {
  const frame = useCurrentFrame();
  const sent = frame >= AT.sent;
  const messages = (sent ? TALK : TALK.slice(0, 3)).map((m, i) => (
    i === 3 ? { ...m, style: pop(frame, AT.sent, { dur: 6, rise: 8 }) } : m
  ));
  const scroll = (m) => {
    // Before: the first question at the band's top. After: the thinking line on the band's bottom.
    const before = m.m1 ? m.m1.top + BAND.top - (BAND.top + 8) : 0;
    const after = m.thinking ? m.thinking.bottom + BAND.top - (BAND.bottom - 6) : before;
    return glide(frame, AT.sent, AT.settled, before, Math.max(before, after), SETTLE);
  };
  return (
    <Insert>
      <PhoneFrame seed="quest-talk" time="10:57">
        <Page scroll={scroll} layoutKey={String(sent)}
          // Send sits under the box, just below the band; the thumb presses it there.
          overlay={(m, onPage) => (!sent && m.send ? <Tap at={AT.send} x={52} y={onPage(m.send.top + 22)} /> : null)}>
          <TalkScreen title={GOAL} messages={messages} thinking={sent}
            thinkingStyle={pop(frame, AT.sent + 2, { dur: 6, rise: 6 })}
            answer={sent ? null : TALK[3].content} sendPressed={frame >= AT.send && frame < AT.send + 3} />
        </Page>
      </PhoneFrame>
    </Insert>
  );
}
