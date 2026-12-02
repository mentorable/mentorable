// Pixel drawing helpers for the scene props (Beaker's beach, Talon's ridge,
// Quill's night desk, Poise's marsh). The in-app pages no longer draw scenes;
// the landing page's agent cards still do, so the props and these helpers live
// on for it. Everything drawn is decoration (aria-hidden), and the small
// animations (twinkles, drifting clouds, rising bubbles) stop under reduced
// motion.

const SCENE_CLASS = "ag-scene";
const SCENE_CSS = `
.${SCENE_CLASS}-focus:focus-visible { outline: 3px solid #ffffff; outline-offset: 2px; }
.${SCENE_CLASS}-twinkle { animation: ag-twinkle 5s ease-in-out infinite; }
@keyframes ag-twinkle { 0%, 100% { opacity: 0.5; } 50% { opacity: 1; } }
.${SCENE_CLASS}-drift { animation: ag-drift 14s ease-in-out infinite alternate; }
@keyframes ag-drift { from { transform: translateX(0); } to { transform: translateX(28px); } }
.${SCENE_CLASS}-rise { animation: ag-rise 3.2s ease-in infinite; opacity: 0; }
@keyframes ag-rise { 0% { transform: translateY(0); opacity: 0; } 15% { opacity: 1; } 100% { transform: translateY(-34px); opacity: 0; } }
.${SCENE_CLASS}-bob { animation: ag-bob 3s ease-in-out infinite alternate; }
@keyframes ag-bob { from { transform: translateY(0); } to { transform: translateY(-3px); } }
@media (prefers-reduced-motion: reduce) {
  .${SCENE_CLASS}-twinkle, .${SCENE_CLASS}-drift, .${SCENE_CLASS}-bob { animation: none; }
  .${SCENE_CLASS}-rise { animation: none; opacity: 0; }
}
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-agent-scene]")) {
  const el = document.createElement("style");
  el.dataset.agentScene = "";
  el.textContent = SCENE_CSS;
  document.head.appendChild(el);
}

/** Class names for a prop's animation: "twinkle", "drift", "rise", "bob". */
export const sceneAnim = (name) => `${SCENE_CLASS}-${name}`;

/** A grid of characters (one a pixel, "." empty) as crisp rects. Decorative. */
export function Pixels({ grid, ink, px, style, className }) {
  const rects = [];
  grid.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      let end = x + 1;
      while (end < row.length && row[end] === ch) end += 1;
      if (ink[ch]) rects.push(<rect key={`${y}-${x}`} x={x} y={y} width={end - x} height={1} fill={ink[ch]} />);
      x = end;
    }
  });
  return (
    <svg aria-hidden="true" focusable="false" width={grid[0].length * px} height={grid.length * px} className={className}
      viewBox={`0 0 ${grid[0].length} ${grid.length}`} shapeRendering="crispEdges" style={{ display: "block", ...style }}>
      {rects}
    </svg>
  );
}

/** A mountain range or a line of hills: columns of `px` pixels whose heights
 *  (in pixels of the grid) come from `heightAt(column)`. Spans `cols` columns
 *  from the left; the band clips what runs past its edge. */
export function Ridge({ cols, px, color, heightAt, style }) {
  const heights = Array.from({ length: cols }, (_, i) => Math.max(0, Math.round(heightAt(i))));
  const tall = Math.max(1, ...heights);
  return (
    <svg aria-hidden="true" focusable="false" width={cols * px} height={tall * px} viewBox={`0 0 ${cols} ${tall}`}
      shapeRendering="crispEdges" style={{ display: "block", ...style }}>
      {heights.map((h, i) => (h > 0 ? <rect key={i} x={i} y={tall - h} width={1} height={h} fill={color} /> : null))}
    </svg>
  );
}
