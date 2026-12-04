import Mascot from "../Mascot.jsx";
import AtWork, { EndStamp } from "../screen/AtWork.jsx";
import { RADIUS, TEXT, WHITE, useAgentInk } from "../agentUi.js";
import { TALON_LINES } from "../../../lib/agents/registry.js";
import { TALON } from "./finderUi.js";

// Step 4, while the search runs: the scouting sky. Talon flies back and forth
// over a soft sky tinted from the student's accent. Everything else (the Now
// strip, the screen, the stamps, what is announced) is the shared AtWork
// (screen/AtWork.jsx), the same for every agent. Leaving is fine: the search
// runs on the server and lands on the board.

const EMPTY = [];

// The flight: one crossing each way in 32s, eased so Talon slows at each end
// before it turns, a slow bob on its own beat, and the turn itself a flip on
// the beat the crossing ends (step-end, so it never squashes mid-turn). Under
// reduced motion everything holds still with Talon most of the way across, on
// a whole pixel where round() is supported (a half pixel blurs the art).
const SKY_CSS = `
@keyframes ts-cross { 0% { transform: translateX(0); } 50% { transform: translateX(100%); } 100% { transform: translateX(0); } }
@keyframes ts-turn { 0% { transform: scaleX(1); } 50% { transform: scaleX(-1); } 100% { transform: scaleX(1); } }
@keyframes ts-bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-5px); } }
.ts-move { animation: ts-cross 32s ease-in-out infinite; }
.ts-turn { animation: ts-turn 32s step-end infinite; }
.ts-bob { animation: ts-bob 3.4s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .ts-move, .ts-turn, .ts-bob { animation: none; }
  .ts-move { transform: translateX(72%); transform: translateX(round(72%, 1px)); }
}
/* Done: Talon lands mid-crossing and holds up its find. */
.ts-still { transform: translateX(72%); transform: translateX(round(72%, 1px)); }
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-talon-sky]")) {
  const el = document.createElement("style");
  el.dataset.talonSky = "";
  el.textContent = SKY_CSS;
  document.head.appendChild(el);
}

// A flat pixel cloud: a 16px bar with stepped shoulders, as in the mockup.
const CLOUD_CLIP = "polygon(0 50%,8px 50%,8px 25%,16px 25%,16px 0,calc(100% - 24px) 0,calc(100% - 24px) 25%,"
  + "calc(100% - 8px) 25%,calc(100% - 8px) 50%,100% 50%,100% 100%,0 100%)";
// left, top as a share of the sky's height, width on a wide screen and on a phone.
const CLOUDS = [
  { left: "6%", top: 0.11, wide: 72, narrow: 56 },
  { left: "62%", top: 0.07, wide: 96, narrow: 72 },
  { left: "80%", top: 0.48, wide: 64, narrow: 48 },
  { left: "24%", top: 0.77, wide: 56, narrow: 48 },
];
const SKY_PAD = 12;   // Talon never flies closer than this to either side

function Sky({ ink, isMobile, running = true }) {
  const size = isMobile ? 64 : 96;      // whole-number art: 2x and 3x the 32px sprite
  const height = isMobile ? 88 : 200;   // a short band (a phone, or done): Talon, its end pose and the check
  const top = isMobile ? 12 : 56;
  const trail = isMobile ? 84 : 150;
  return (
    <div style={{ position: "relative", height, overflow: "hidden", boxSizing: "border-box",
      borderRadius: RADIUS.card, border: `1px solid ${ink.soft}`,
      background: `linear-gradient(180deg, ${ink.soft} 0%, ${ink.softer} 70%, ${WHITE} 100%)` }}>
      {CLOUDS.map((c) => (
        <span key={c.left} aria-hidden="true" style={{ position: "absolute", left: c.left, top: Math.round(c.top * height),
          width: isMobile ? c.narrow : c.wide, height: 16, background: WHITE, opacity: 0.95, clipPath: CLOUD_CLIP }} />
      ))}
      {/* The track is the room Talon has: its width is the sky less the
          padding and Talon itself, and the mover crosses 100% of it, so the
          bird stays inside the panel at every width. */}
      <div style={{ position: "absolute", left: SKY_PAD, right: SKY_PAD + size, top, height: size }}>
        <div className={running ? "ts-move" : "ts-still"} style={{ width: "100%", height: "100%" }}>
          <div className={running ? "ts-bob" : undefined}>
            <div className={running ? "ts-turn" : undefined} style={{ position: "relative", width: size, height: size }}>
              {/* A fading dotted wake behind the tail (the tail's tip is on art
                  rows 21 and 22 of the level wingbeat); it turns with Talon. */}
              {running && <span aria-hidden="true" style={{ position: "absolute", right: "100%", marginRight: 2,
                top: Math.round(size * 0.67), width: trail, height: 2, opacity: 0.6,
                background: `linear-gradient(90deg, ${ink.ring} 50%, transparent 50%) left top / 6px 2px repeat-x`,
                WebkitMaskImage: `linear-gradient(90deg, transparent, ${TEXT})`,
                maskImage: `linear-gradient(90deg, transparent, ${TEXT})` }} />}
              <Mascot agent={TALON} state={running ? "flying" : "delivering"} size={size} />
              {!running && <EndStamp style={{ top: 18, right: -30 }} />}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The strip once done, from what the screen really holds: the searches
 *  that ran and the pages that opened. What landed on the board is the
 *  results step's to say. */
export function doneLine(shots) {
  const tabs = Array.isArray(shots) ? shots : [];
  const searches = tabs.filter((t) => t.kind === "search" && t.status === "done").length;
  const pages = tabs.filter((t) => t.kind === "page" && t.status === "done").length;
  if (!searches && !pages) return "Talon finished scouting.";
  const did = [searches && `ran ${plural(searches, "search", "searches")}`, pages && `read ${plural(pages, "page")}`]
    .filter(Boolean).join(" and ");
  return `Talon finished scouting: it ${did}.`;
}

/** lines: the merged progress lines. shots: Talon's screen (mergeScreen).
 *  onLeave(): back to the board. isMobile: the short sky band on a phone
 *  (short at every width once done). running: false once the find has answered. */
export default function TalonAtWork({ lines, shots = EMPTY, onLeave, isMobile = false, running = true }) {
  const ink = useAgentInk();
  return (
    <AtWork agent="talon" name="Talon" lines={lines} shots={shots} running={running} isMobile={isMobile}
      scene={(on, compact) => <Sky ink={ink} isMobile={compact} running={on} />} sayings={TALON_LINES.searching}
      idle="Talon's searches and the pages it reads open here as it scouts."
      doneText={doneLine(shots)} headingLevel={3} lookBack="Look back at what Talon found"
      footer="This usually takes a minute or two. You can leave this page: Talon keeps going, and what it finds lands on your board."
      secondary={onLeave ? { label: "Go to your board", onClick: onLeave } : null} />
  );
}
