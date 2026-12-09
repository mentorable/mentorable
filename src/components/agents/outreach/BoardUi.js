import { readableOn } from "../../../lib/theme.js";

// Shared bits for Beaker's board (the /agents/outreach page and its parts):
// a few tokens on top of agentUi.js, and the handful of rules inline styles
// cannot express (hover, the skeleton shimmer, reduced motion, focus on
// inputs, the envelopes' tilt and focus ring). Injected once, like agentUi's.

export const COLUMN_BG   = "#ecebe7";   // a quiet well (Quill's piles and Talon's chips use it too)
export const NEUTRAL_TAG = "#efedea";   // quiet pills
export const COLUMN_MIN  = 172;         // px; the loading skeleton's wells
export const COLUMN_GAP  = 10;

// ─── The pin board ────────────────────────────────────────────────────────────
// A cork board in a thin wooden frame; every card is an envelope pinned to it.
// Text never sits on the cork itself: the zone labels are on masking tape and
// everything else is on the envelopes' cream paper, where the usual ink reads.

export const ENV_W     = 228;           // px: an envelope, a fixed 3 to 2 (the height is set, not a minimum)
export const ENV_H     = 152;
export const ENV_GAP_X = 22;
export const ENV_GAP_Y = 30;            // room for the pins and the labels that hang off an edge
export const PAPER     = "#fbf6ea";     // envelope cream; TEXT_MUTED is 8:1 on it
export const PAPER_EDGE = "rgba(120, 92, 52, 0.22)";
export const FLAP_LINE = "rgba(126, 98, 58, 0.34)";
export const TAPE      = "rgba(239, 228, 198, 0.96)";   // masking tape
export const TAPE_DUE  = "#fbe1a3";                    // the Follow up now tape: amber, never red
export const STAMP_BLUE = "#2b5797";    // postal blue on every accent, so a stamp is never read as amber
export const CORK      = "#cfa775";
export const WOOD      = "linear-gradient(135deg, #9c6b3c 0%, #b5824f 38%, #8d5e33 62%, #a8743f 100%)";

// Fine grain for the cork (low contrast, so it stays quiet) and a fainter one
// for the paper. Inline SVG noise, tiled.
const noise = (freq, rgb, alpha, size) => `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size}'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='${freq}' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 ${rgb[0]} 0 0 0 0 ${rgb[1]} 0 0 0 0 ${rgb[2]} 0 0 0 ${alpha} 0'/></filter><rect width='100%' height='100%' filter='url(#n)'/></svg>`,
)}")`;
export const CORK_GRAIN  = noise(0.85, [0.33, 0.2, 0.08], 0.5, 180);
export const CORK_FLECKS = noise(0.16, [0.98, 0.88, 0.7], 0.32, 260);
export const PAPER_GRAIN = noise(1.1, [0.45, 0.36, 0.22], 0.07, 140);
export const TOAST_Z     = 600;
export const DRAWER_Z    = 450;
export const MENU_Z      = 470;         // above the drawer's backdrop, in case one is ever opened from it

export const SR_ONLY = {
  position: "absolute", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden",
  clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0,
};

export const CARD_CLASS  = "ob-card";
export const SKEL_CLASS  = "ob-skel";
export const INPUT_CLASS = "ob-input";
export const ITEM_CLASS  = "ob-item";
export const SCROLL_CLASS = "ob-scroll";
export const ENV_CLASS   = "ob-env";        // the envelope (an li), tilted by --tilt
export const OPEN_CLASS  = "ob-env-open";   // its name button, stretched over the whole envelope
export const TOOLS_CLASS = "ob-env-tools";  // Move to and the "..." button (positioned), above the stretched button

const BOARD_CSS = `
.${CARD_CLASS} { transition: box-shadow 0.15s, border-color 0.15s, opacity 0.15s; }
.${CARD_CLASS}:hover { box-shadow: 0 3px 12px rgba(20,20,19,0.08); }
.${CARD_CLASS}[draggable="true"] { cursor: grab; }
.${CARD_CLASS}[draggable="true"]:active { cursor: grabbing; }
.${SKEL_CLASS} { background: linear-gradient(90deg, #e3e0db 25%, #eeebe7 50%, #e3e0db 75%); background-size: 480px 100%;
  animation: ob-shimmer 1.4s linear infinite; }
@keyframes ob-shimmer { 0% { background-position: -480px 0; } 100% { background-position: 480px 0; } }
.${INPUT_CLASS}:focus { outline: 3px solid var(--ag-ring, #1d4ed8); outline-offset: 1px; }
.${ITEM_CLASS}:hover:not([aria-disabled="true"]), .${ITEM_CLASS}:focus { background: rgba(20,20,19,0.06); }
.${ITEM_CLASS}:focus-visible { outline: 3px solid var(--ag-ring, #1d4ed8); outline-offset: -3px; }
.${SCROLL_CLASS} { scrollbar-width: thin; scrollbar-color: #bdb8b0 transparent; }
.${ENV_CLASS} { transform: rotate(var(--tilt, 0deg)); transition: transform 0.18s ease, box-shadow 0.18s ease, opacity 0.15s;
  box-shadow: 0 1px 1px rgba(70,45,15,0.16), 0 7px 14px -6px rgba(70,45,15,0.42); }
.${ENV_CLASS}:hover { transform: rotate(var(--tilt, 0deg)) translateY(-2px);
  box-shadow: 0 1px 1px rgba(70,45,15,0.14), 0 14px 22px -8px rgba(70,45,15,0.45); }
.${ENV_CLASS}[draggable="true"] { cursor: grab; }
.${ENV_CLASS}[draggable="true"]:active { cursor: grabbing; }
.${OPEN_CLASS} { outline: none; }
.${OPEN_CLASS}::after { content: ""; position: absolute; inset: 0; z-index: 1; border-radius: 3px; cursor: pointer; }
.${OPEN_CLASS}:focus-visible::after { box-shadow: 0 0 0 3px #ffffff, 0 0 0 6px var(--ag-ring, #1d4ed8); }
.${TOOLS_CLASS} { z-index: 2; }
.${TOOLS_CLASS} [data-move-for] { background: transparent !important; border-color: transparent !important;
  padding: 0 8px !important; color: #3d3d3a !important; }
.${TOOLS_CLASS} [data-move-for]:hover:not([aria-disabled="true"]), .${TOOLS_CLASS} .ob-env-more:hover {
  background: rgba(120,92,52,0.1) !important; }
.${TOOLS_CLASS} [data-move-for][aria-expanded="true"] { background: rgba(120,92,52,0.12) !important; }
@media (prefers-reduced-motion: reduce) {
  .${CARD_CLASS} { transition: none; }
  .${SKEL_CLASS} { animation: none; }
  .${ENV_CLASS}, .${ENV_CLASS}:hover { transform: none; transition: none; }
}
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-outreach-board]")) {
  const el = document.createElement("style");
  el.dataset.outreachBoard = "";
  el.textContent = BOARD_CSS;
  document.head.appendChild(el);
}

/** A stable tilt for an envelope, from its id: at most 1.5 degrees either way. */
export function tiltFor(id) {
  let h = 2166136261;
  for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const step = ((h >>> 0) % 31) - 15;          // -15..15
  return step / 10;
}

/** The focus ring and drop line for the board: the accent darkened just
 *  enough for 3:1 on the column wells, the darkest surface either sits on
 *  (agentUi's ring is tuned for white, and amber or sky fall short on grey). */
export function boardRing(accent) {
  return readableOn(accent, COLUMN_BG, 3);
}
