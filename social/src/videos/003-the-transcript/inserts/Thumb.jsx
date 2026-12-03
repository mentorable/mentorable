import { interpolate, useCurrentFrame } from "remotion";
import { CLAMP } from "../../../kit/motion.js";
import { DRAG } from "./motion.js";

/** A thumb dragging the page, drawn like the kit's Tap (a soft grey disc with
 *  a white edge): it lands a few frames before `at`, rides from `y` to
 *  `y + dy` with the scroll's own easing until `end`, and lifts off. */
export function Thumb({ at, end, x, y, dy, size = 44, easing = DRAG }) {
  const frame = useCurrentFrame();
  if (frame < at - 4 || frame > end + 5) return null;
  const opacity = interpolate(frame, [at - 4, at - 1, end, end + 5], [0, 0.42, 0.36, 0], CLAMP);
  const move = interpolate(frame, [at, end], [0, dy], { ...CLAMP, easing });
  return (
    <div style={{ position: "absolute", left: x - size / 2, top: y + move - size / 2, width: size, height: size,
      borderRadius: "50%", background: "rgba(40,40,40,1)", border: "2px solid rgba(255,255,255,0.7)",
      boxSizing: "border-box", opacity, pointerEvents: "none", zIndex: 50 }} />
  );
}
