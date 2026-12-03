import { random, useCurrentFrame } from "remotion";
import { PhoneFrame, SCREEN } from "../../../kit/PhoneFrame.jsx";
import { PLAN, STREAK_DAY } from "../demoData.js";
import { Insert, Page, placeAt } from "./appKit.jsx";
import { DoneCallout, Plate, Stone, TopBar, popScale } from "./questParts.jsx";

// 2.2 s, under "I had a streak to keep." Quest's map (QuestPage.jsx with
// QuestMap.jsx and the TopBar), the moment the check-in sheet has closed on
// day 46: the bar pinned at the top with the streak lit, 46, beside the
// campfire flame (a week in, the flame grows from one tongue to three); today's
// stone pops as it fills (frames 3 to 18); today's callout says what it earned
// and quotes the first sentence he wrote. Day 46 is in milestone 3, Test every
// fountain, so its plate is just above. The climb's sky behind the map is at
// dusk this high up, as the app draws it (SkyBackdrop.jsx): stars and a rocket.

const POP_AT = 3;
const BAR_BOTTOM = 149;     // the pinned bar's bottom edge on the screen (measured on a still)

// The milestones by slot (60 days: 7, 5, 36, 6, 6).
const RANGES = { 3: [13, 48], 4: [49, 54] };
const TODAY = STREAK_DAY.slot;

/** The first sentence of what he wrote (QuestMap firstLine). */
function firstLine(text, max = 110) {
  const t = (text || "").trim().split("\n")[0];
  const m = t.match(/^.+?[.!?](?=\s|$)/);
  const line = m ? m[0] : t;
  return line.length > max ? `${line.slice(0, max).replace(/\s+\S*$/, "")}...` : line;
}

// ─── The sky (SkyBackdrop.jsx), at this height of the climb ─────────────────

const SKY_STOPS = [[0, "#0d1433"], [0.16, "#1c2457"], [0.3, "#3d3f86"], [0.4, "#8d6aa8"], [0.47, "#e7a3a0"],
  [0.54, "#f6cfa8"], [0.6, "#b9dcf6"], [0.8, "#8fc6f0"], [1, "#cfeafb"]];
const SKY_H = 4600;          // the whole climb, for a 60-day quest on a phone
// Where this stretch of the map sits in it: today's callout (about 700px down
// this stretch) lands near 29% of the climb, where the app's sky is dusk.
const SKY_AT = 630;

function Rocket({ x, y, s = 1, angle = -32, frame }) {
  const flicker = 0.75 + 0.4 * (0.5 + 0.5 * Math.sin((frame / 30) * Math.PI * 2 / 0.56));
  return (
    <g transform={`translate(${x} ${y}) rotate(${angle}) scale(${s})`}>
      <path d="M0 46 Q-12 74 0 98 Q12 74 0 46 Z" fill="url(#qs-flame)" transform={`translate(0 46) scale(1 ${flicker}) translate(0 -46)`} />
      <path d="M-16 20 L-30 46 L-14 40 Z" fill="#e86f6f" />
      <path d="M16 20 L30 46 L14 40 Z" fill="#e86f6f" />
      <path d="M0 -58 C20 -36 22 0 16 46 L-16 46 C-22 0 -20 -36 0 -58 Z" fill="#f4f6fb" />
      <path d="M0 -58 C8 -48 14 -38 17 -26 L-17 -26 C-14 -38 -8 -48 0 -58 Z" fill="#e86f6f" />
      <circle cx="0" cy="-6" r="9" fill="#3a6fd0" stroke="#c9d3e6" strokeWidth="3" />
      <path d="M-15 30 L15 30" stroke="#c9d3e6" strokeWidth="3" />
    </g>
  );
}

function Sky({ width, frame }) {
  const stars = [];
  for (let i = 0; i < 70; i += 1) {
    const fy = Math.pow(random(`star-y-${i}`), 1.6) * 0.42;
    const y = fy * SKY_H - SKY_AT;
    if (y < -20 || y > 1400) continue;
    const tw = i % 3 === 0;
    const o = tw ? 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(((frame / 30) / 4.5) * Math.PI * 2 + i)) : 0.75;
    stars.push(<circle key={i} cx={random(`star-x-${i}`) * width} cy={y} r={0.8 + random(`star-r-${i}`) * 1.6} fill="#fff" opacity={o} />);
  }
  const rise = Math.sin(((frame / 30) / 5.5) * Math.PI) * 0.5 + 0.5;    // qs-rise, alternating
  return (
    <div style={{ position: "absolute", inset: 0, zIndex: -1, overflow: "hidden", borderRadius: 28 }}>
      <div style={{ position: "absolute", left: 0, right: 0, top: -SKY_AT, height: SKY_H,
        background: `linear-gradient(to bottom, ${SKY_STOPS.map(([f, c]) => `${c} ${f * 100}%`).join(", ")})` }} />
      <svg width={width} height={1400} style={{ position: "absolute", left: 0, top: 0 }}>
        <defs>
          <linearGradient id="qs-flame" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffe08a" /><stop offset="1" stopColor="#f27a3a" stopOpacity="0" />
          </linearGradient>
        </defs>
        {stars}
        <g transform={`translate(${10 * rise} ${-22 * rise})`}>
          <Rocket x={width - 40} y={0.3 * SKY_H - SKY_AT} s={0.45} angle={-48} frame={frame} />
        </g>
      </svg>
    </div>
  );
}

// ─── The map, from milestone 4's plate down past today ──────────────────────

function Map({ frame }) {
  const stones = [];
  for (let slot = RANGES[4][1]; slot >= RANGES[4][0]; slot -= 1) stones.push({ slot, state: "future" });
  const below = [];
  for (let slot = RANGES[3][1]; slot >= 36; slot -= 1) {
    below.push({ slot, state: slot > TODAY ? "future" : "done", title: slot <= TODAY ? "Test the fountains" : null });
  }
  const said = firstLine(STREAK_DAY.checkin);
  return (
    <div style={{ position: "relative", padding: "8px 0 24px" }}>
      <Plate position={4} title={PLAN.milestones[3].title} state="locked" />
      {stones.map((s) => <Stone key={s.slot} slot={s.slot} state={s.state} />)}
      <Plate position={3} title={PLAN.milestones[2].title} state="current" mark="plate" />
      {below.map((s) => (
        s.slot === TODAY ? (
          <div key={s.slot}>
            <DoneCallout mark="callout" slot={TODAY} streak={STREAK_DAY.streak} xp={STREAK_DAY.xpGained} said={said}
              nextLine="Your next task opens tomorrow." />
            <Stone slot={TODAY} state="done" todayDone title={STREAK_DAY.taskTitle} scale={popScale(frame, POP_AT)} mark="today" />
          </div>
        ) : <Stone key={s.slot} slot={s.slot} state={s.state} title={s.title} />
      ))}
    </div>
  );
}

export default function QuestStreak() {
  const frame = useCurrentFrame();
  const coverWidth = SCREEN.width - 32;
  return (
    <Insert>
      <PhoneFrame seed="quest-streak" time="11:48">
        {/* Today's callout just under the pinned bar, its stone under it. */}
        <Page pad="0 16px 160px" scroll={(m) => placeAt(m, "callout", BAR_BOTTOM + 3)}>
          <div style={{ position: "relative", isolation: "isolate", marginTop: 10, padding: "10px 10px 0" }}>
            <Sky width={coverWidth} frame={frame} />
            <Map frame={frame} />
          </div>
        </Page>
        {/* The bar, stuck at the top of the screen as the map scrolls under it. */}
        <div style={{ position: "absolute", left: 26, width: coverWidth - 20, top: SCREEN.statusBar + 10, zIndex: 4 }}>
          <TopBar title={PLAN.title} streakLit
            stats={{ streak: STREAK_DAY.streak, level: STREAK_DAY.level }}
            progress={`Milestone ${STREAK_DAY.milestone} of ${PLAN.milestones.length} · Day ${TODAY} of ${PLAN.totalDays}`} />
        </div>
      </PhoneFrame>
    </Insert>
  );
}

