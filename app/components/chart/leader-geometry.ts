import type { ProjectedPoint } from "../../lib/chart/drawing-geometry";
import type { ScreenBox } from "./price-boxes";

/**
 * Reports whether a segment or single point enters the open
 * interior of an axis-aligned screen box. Touching an edge or a corner alone
 * is deliberately excluded so a leader that merely terminates at a label is
 * not treated as hidden by that label.
 */
export function crossesInterior(
  start: ProjectedPoint,
  end: ProjectedPoint,
  box: ScreenBox,
): boolean {
  const right = box.x + box.w;
  const bottom = box.y + box.h;
  if (!(box.w > 0 && box.h > 0)) return false;
  if (start.x === end.x && start.y === end.y) {
    return start.x > box.x && start.x < right && start.y > box.y && start.y < bottom;
  }

  let lower = 0;
  let upper = 1;
  const constrain = (origin: number, delta: number, min: number, max: number) => {
    if (delta === 0) return origin > min && origin < max;
    let first = (min - origin) / delta;
    let last = (max - origin) / delta;
    if (first > last) {
      const swap = first;
      first = last;
      last = swap;
    }
    if (first > lower) lower = first;
    if (last < upper) upper = last;
    return true;
  };

  if (!constrain(start.x, end.x - start.x, box.x, right)) return false;
  if (!constrain(start.y, end.y - start.y, box.y, bottom)) return false;
  return Math.max(0, lower) < Math.min(1, upper);
}
