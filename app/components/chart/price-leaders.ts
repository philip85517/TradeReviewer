import type { ProjectedPoint as Point } from "../../lib/chart/drawing-geometry";
import { crossesInterior } from "./leader-geometry";
import type { PriceBox, ScreenBox } from "./price-boxes";

type Pane = { width: number; height: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

// Finish just inside the card, underneath its fill. The connection can slide
// along an edge without jumping from the centre of one side to another.
function port(p: Point, box: ScreenBox): Point {
  return {
    x: Math.max(box.x + 6, Math.min(box.x + box.w - 6, p.x)),
    y: Math.max(box.y + 6, Math.min(box.y + box.h - 6, p.y)),
  };
}

function pad(box: ScreenBox, amount: number): ScreenBox {
  return { x: box.x - amount, y: box.y - amount, w: box.w + 2 * amount, h: box.h + 2 * amount };
}

// Only blocked leaders need a search. The shortest path around rectangular
// obstacles turns at their corners. Penalise bends, especially switching away
// from the last frame's corners, to keep a stable side during small zooms.
function detour(start: Point, box: ScreenBox, obstacles: ScreenBox[], pane: Pane, previous?: Point[]) {
  const clear = (a: Point, b: Point) => !obstacles.some(o => crossesInterior(a, b, o));
  const target = port(start, box);
  if (clear(start, target)) return [start, target];

  const bends = previous?.slice(1, -1).map(p => ({
    x: start.x + p.x - previous[0].x, y: start.y + p.y - previous[0].y,
  }));
  const node = (point: Point) => {
    const end = port(point, box);
    const penalty = bends?.length ? Math.min(120, ...bends.map(p => distance(p, point))) : 0;
    return { point, end, remaining: distance(point, end), cost: Infinity, penalty, parent: -1, visited: false };
  };
  const nodes = [node(start)];
  nodes[0].cost = 0;
  for (const o of obstacles) {
    for (const x of [o.x, o.x + o.w]) {
      for (const y of [o.y, o.y + o.h]) {
        if (x < 1 || y < 1 || x > pane.width - 1 || y > pane.height - 1) continue;
        const point = { x, y };
        if (!crossesInterior(point, point, box)) nodes.push(node(point));
      }
    }
  }
  for (;;) {
    let current = -1, score = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (!n.visited && n.cost + n.remaining < score) {
        current = i;
        score = n.cost + n.remaining;
      }
    }
    if (current === -1) return;
    const from = nodes[current];
    from.visited = true;
    if (clear(from.point, from.end)) {
      const path = [from.end];
      for (let i = current; i >= 0; i = nodes[i].parent) path.push(nodes[i].point);
      return path.reverse();
    }
    for (const next of nodes) {
      if (next.visited) continue;
      const cost = from.cost + distance(from.point, next.point) + 4 + next.penalty;
      if (cost < next.cost && clear(from.point, next.point)) {
        next.cost = cost;
        next.parent = current;
      }
    }
  }
}

export function routePriceLeaders(
  boxes: ReadonlyMap<string, PriceBox>,
  badges: readonly ScreenBox[],
  plot: Pane,
  previous?: ReadonlyMap<string, PriceBox>,
  editing?: { id: string; frame: ScreenBox },
) {
  const routed = new Map<string, PriceBox>();
  for (const [id, item] of boxes) {
    const anchor = item.leader[0];
    const frame = id === editing?.id ? editing.frame : item;
    const occupied = [...badges];
    for (const [key, other] of boxes) {
      if (key === id) continue;
      occupied.push(key === editing?.id ? editing.frame : other);
      const { x, y } = other.leader[0];
      occupied.push({ x: x - 3, y: y - 3, w: 6, h: 6 });
    }
    // No external path can avoid a box already covering the true anchor.
    // Keep that exact point and let the renderer clip only the buried part.
    const blockers: ScreenBox[] = [];
    for (const obstacle of occupied) {
      if (crossesInterior(anchor, anchor, obstacle)) continue;
      const padded = pad(obstacle, 2.5);
      // An anchor in the clearance margin still needs to avoid the fill.
      blockers.push(crossesInterior(anchor, anchor, padded) ? obstacle : padded);
    }
    const pointed = item.pointed && !blockers.some(o => crossesInterior(anchor, item.tail, o));
    const leader = pointed ? [anchor, item.tail]
      : detour(anchor, frame, blockers, plot, previous?.get(id)?.leader) ?? [anchor, port(anchor, frame)];
    routed.set(id, { ...item, pointed, leader });
  }
  return routed;
}
