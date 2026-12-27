import { routePriceLeaders } from "./price-leaders";
import type { ProjectedPoint } from "../../lib/chart/drawing-geometry";
import type { DrawingAnchor, NormalizedDrawing } from "../../lib/chart/drawings";
import { estimatedTextWidth, textCardLayout } from "../../lib/chart/text-geometry";

export type ScreenBox = { x: number; y: number; w: number; h: number };
export type PriceBox = ScreenBox & {
  label: string;
  lines: string[];
  center: ProjectedPoint;
  target: ProjectedPoint;
  source: DrawingAnchor;
  tail: ProjectedPoint;
  leader: ProjectedPoint[];
  left: boolean;
  pointed: boolean;
};
type Plot = { width: number; height: number };
const gap = 6;

// In a narrow replay pane the two quote rows and MA legend occupy the
// top 49 + 18px (recall-b.css). Reserve the strip for labels only.
export function narrowLegend(plot: Plot): ScreenBox[] {
  return plot.width < 620 && plot.height >= 260
    ? [{ x: 0, y: 0, w: plot.width, h: 67 }] : [];
}

export function contains(box: ScreenBox, point: ProjectedPoint) {
  return point.x >= box.x && point.x <= box.x + box.w &&
    point.y >= box.y && point.y <= box.y + box.h;
}

export function anchorBounds({ x, y }: ProjectedPoint): ScreenBox {
  return { x: x - 3, y: y - 3, w: 6, h: 6 };
}

// Opposite edge calculations can differ by a fraction of a CSS pixel.
const clearance = gap - 1e-6;
export function fits(box: ScreenBox, occupied: readonly ScreenBox[]) {
  return !occupied.some(other =>
    box.x < other.x + other.w + clearance && box.x + box.w + clearance > other.x &&
    box.y < other.y + other.h + clearance && box.y + box.h + clearance > other.y);
}

// Closest available position on a row lies at the requested x or at
// an obstacle edge. Only rows where an obstacle enters/leaves need testing.
export function placeBox(box: ScreenBox, plot: Plot, occupied: readonly ScreenBox[], dragStart?: ScreenBox) {
  const { w, h } = box;
  const x = Math.max(0, Math.min(plot.width - w, box.x));
  const y = Math.max(0, Math.min(plot.height - h, box.y));
  let best = { x, y, w, h };
  if (dragStart && fits(dragStart, occupied)) {
    // Slide along the near edge. As the pointer clears a corner, release
    // the blocked axis gradually instead of jumping a whole card height.
    const release = (side: number, beyond: number) => 1.8 * Math.hypot(side, Math.max(0, beyond));
    let left = x, top = y;
    for (const o of occupied) {
      if (dragStart.y >= o.y + o.h + clearance || dragStart.y + h + clearance <= o.y) continue;
      const side = Math.max(0, y - o.y - o.h - gap, o.y - y - h - gap);
      const before = o.x - gap - w, after = o.x + o.w + gap;
      if (dragStart.x < o.x) left = Math.min(left, before + release(side, x - after));
      else left = Math.max(left, after - release(side, before - x));
    }
    for (const o of occupied) {
      const side = Math.max(0, left - o.x - o.w - gap, o.x - left - w - gap);
      const above = o.y - gap - h, below = o.y + o.h + gap;
      if (dragStart.y >= o.y + o.h + clearance) top = Math.max(top, below - release(side, above - y));
      else if (dragStart.y + h + clearance <= o.y) top = Math.min(top, above + release(side, y - below));
    }
    const slide = { x: left, y: top, w, h };
    if (fits(slide, occupied)) return slide;
  }
  if (fits(best, occupied)) return best;
  let distance = Infinity;
  const rows = [y, ...occupied.flatMap(o => [o.y - gap - h, o.y + o.h + gap])];
  for (const top of rows) {
    if (top < 0 || top + h > plot.height || Math.abs(top - y) >= distance) continue;
    const blockers = occupied.filter(o => top < o.y + o.h + clearance && top + h + clearance > o.y);
    for (const left of [x, ...blockers.flatMap(o => [o.x - gap - w, o.x + o.w + gap])]) {
      if (left < 0 || left + w > plot.width) continue;
      const delta = Math.hypot(left - x, top - y);
      const candidate = { x: left, y: top, w, h };
      if (delta < distance && fits(candidate, blockers)) {
        best = candidate;
        distance = delta;
      }
    }
  }
  return best;
}

export function resolvePriceBoxes(
  drawings: readonly NormalizedDrawing[],
  pointFor: (anchor: DrawingAnchor) => ProjectedPoint,
  plot: Plot,
  badges: readonly ScreenBox[],
  previous?: ReadonlyMap<string, PriceBox>,
  movingId?: string,
) {
  const boxes = new Map<string, PriceBox>();
  const occupied = [...badges];
  const visible = drawings.filter(d => !d.hidden && d.anchors.length &&
    (d.tool === "price-label" || d.tool === "price-note") &&
    contains({ x: 0, y: 0, w: plot.width, h: plot.height }, pointFor(d.anchors[0])));
  for (const item of visible) {
    occupied.push(anchorBounds(pointFor(item.anchors[0])));
    // A dragged note must not displace its neighbours as it passes.
    const fixed = movingId && item.id !== movingId && previous?.get(item.id);
    if (fixed) {
      occupied.push(fixed);
      boxes.set(item.id, fixed);
    }
  }
  // Labels need a short pointer. Notes already have a free leader and can
  // move farther. Never write a screen-space correction into either anchor.
  for (const tool of ["price-label", "price-note"] as const) {
    for (const drawing of visible) {
      if (drawing.tool !== tool || boxes.has(drawing.id)) continue;
      const [anchor, position] = drawing.anchors.map(pointFor);
      const label = drawing.anchors[0].price.toFixed(2);
      const lines = tool === "price-note" && drawing.text
        ? textCardLayout(drawing.text, 188, 12, plot.width - 12, true, 62).lines : [];
      const w = Math.min(plot.width, Math.max(52, label.length * 7.5 + 16,
        ...lines.map(line => Math.ceil(estimatedTextWidth(line, 12)) + 20)));
      const h = lines.length ? 30 + lines.length * 18 : 22;
      const right = anchor.x + 4, left = anchor.x - 4 - w;
      const above = anchor.y - h - 10, below = anchor.y + 10;
      const options = [above, below].flatMap(y => [right, left].map(x => ({ x, y, w, h })));

      if (tool === "price-note" && !position) continue;
      const preferred = tool === "price-note"
        ? { x: position.x - w / 2, y: position.y - h / 2, w, h } : options[0];
      const target = position ? {
        x: Math.max(w / 2, Math.min(plot.width - w / 2, position.x)),
        y: Math.max(h / 2, Math.min(plot.height - h / 2, position.y)),
      } : anchor;
      const source = drawing.anchors[1] ?? drawing.anchors[0];
      const last = previous?.get(drawing.id);
      // Reproject the last offset instead of flipping sides when two free
      // positions trade places by a subpixel. Explicit edits use the new target.
      const carried = last && last.w === w && last.h === h &&
        last.source.price === source.price && last.source.time === source.time
        ? { x: last.x + (target.x - last.target.x), y: last.y + (target.y - last.target.y), w, h }
        : undefined;
      const nearby = (b: ScreenBox) => !carried || Math.hypot(b.x - carried.x, b.y - carried.y) <= 12;
      // Keep a narrow passage beside dense fills at the price axis.
      const bounds = tool === "price-label" && visible.length > 1 && plot.width > w + gap
        ? { ...plot, width: plot.width - gap } : plot;
      const direct = tool === "price-label" && options.find(b => b.x >= 0 && b.y >= 0 &&
        b.x + w <= bounds.width && b.y + h <= plot.height && nearby(b) && fits(b, occupied));
      const dragging = movingId === drawing.id && tool === "price-note" &&
        last && (last.source.time !== source.time || last.source.price !== source.price);
      const rect = direct || placeBox(carried && !nearby(preferred) ? carried : preferred,
        bounds, occupied, dragging ? last : undefined);
      const { x, y } = rect;
      const center = { x: x + w / 2, y: y + h / 2 };
      const tail = direct
        ? { x: x === left ? x + w - 4 : x + 4, y: y === below ? y : y + h }
        : center;
      boxes.set(drawing.id, { ...rect, target, source, center, label, lines, tail, leader: [anchor, tail], left: x === left, pointed: !!direct });
      occupied.push(rect);
    }
  }
  return routePriceLeaders(boxes, badges, plot, previous);
}
