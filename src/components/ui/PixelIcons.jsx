// The Agents nav icon, drawn as a pixel grid in `currentColor`. Every other
// icon in the app is a line icon (ui/Icons.jsx); this one stays pixel because
// it is the mascots' own mark.

// The Agents nav icon: a pelican's head, big bill and sagging pouch, on a
// 20 by 20 grid with 2px strokes so it sits beside the Sidebar's line icons.
const BEAK = [
  "....................",
  ".....xxxx...........",
  "...xxxxxxxx.........",
  "..xxx....xxx........",
  "..xx.......xxxxxxxxx",
  ".xx...xx....xxxxxxxx",
  ".xx...xx.........xxx",
  ".xx........xxxxxxxx.",
  "..xx.......xxxxxx...",
  "..xx...........xx...",
  "..xx..........xx....",
  "..xx.....xx...xx....",
  "..xx....xxxx..xx....",
  "..xx...xx..xxxxx....",
  "..xx...xx...xxx.....",
  "..xx...xx...........",
  "..xx...xx...........",
  "..xx...xx...........",
  "..xx...xx...........",
  "..xx...xx...........",
];

// One path per tone for the whole grid: a 1-pixel-tall rectangle per run of
// "x" (the main tone) or "o" (the soft tone, drawn as a tint of the same colour).
const PATHS = new WeakMap();
function pathFor(grid, ch = "x") {
  let byTone = PATHS.get(grid);
  if (!byTone) { byTone = {}; PATHS.set(grid, byTone); }
  if (byTone[ch] !== undefined) return byTone[ch];
  let d = "";
  grid.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (row[x] !== ch) { x += 1; continue; }
      let end = x;
      while (end < row.length && row[end] === ch) end += 1;
      d += `M${x} ${y}h${end - x}v1h${x - end}z`;
      x = end;
    }
  });
  byTone[ch] = d;
  return d;
}

// The box is always `size` square; the art inside is drawn at a whole number
// of CSS pixels per grid pixel and centered, so a 20-pixel icon asked for at
// 22px stays crisp instead of smearing across uneven pixels.
function GridIcon({ grid, size, title, style }) {
  const w = grid[0].length;
  const h = grid.length;
  const unit = size >= w ? Math.floor(size / w) : size / w;
  const view = size / unit;
  const padX = (view - w) / 2;
  const padY = (view - h) / 2;
  return (
    <svg width={size} height={size} viewBox={`${-padX} ${-padY} ${view} ${view}`} shapeRendering="crispEdges" focusable="false"
      role={title ? "img" : undefined} aria-label={title || undefined} aria-hidden={title ? undefined : true}
      style={{ display: "block", flexShrink: 0, ...style }}>
      {title && <title>{title}</title>}
      <path d={pathFor(grid)} fill="currentColor" />
      {grid.some((r) => r.includes("o")) && <path d={pathFor(grid, "o")} fill="currentColor" opacity={0.42} />}
    </svg>
  );
}

/** The Agents nav icon: the pelican's head. It is the one pixel mark outside
 *  the mascots' own art. Decorative: the nav item's label names it. */
export function PixelBeakIcon({ size = 20 }) {
  return <GridIcon grid={BEAK} size={size} />;
}
