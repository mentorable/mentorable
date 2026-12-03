import { Easing, interpolate } from "remotion";
import { CLAMP } from "../../../kit/motion.js";

// Scrolls for the inserts: a slow drag eases in and out, as a thumb moving a
// page does; a page that follows new content (a chat log) settles faster.

export const DRAG = Easing.inOut(Easing.cubic);
export const SETTLE = Easing.bezier(0.2, 0.9, 0.25, 1);

/** From `from` to `to` (CSS px) between frames `a` and `b`. */
export function glide(frame, a, b, from, to, easing = DRAG) {
  return interpolate(frame, [a, b], [from, to], { ...CLAMP, easing });
}
