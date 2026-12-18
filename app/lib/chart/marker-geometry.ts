/**
 * Map a real marker timestamp onto the chart's logical timeline.
 *
 * This is deliberately independent of OHLC data. A timestamp between two
 * known candles is interpolated within that known interval. A timestamp after
 * the last known point is only addressable when the caller registers that real
 * timestamp as a whitespace point on the same timeline.
 */
export function markerLogicalPosition(
  candleTimes: readonly number[],
  targetSeconds: number,
): number | null {
  const times = candleTimes.filter(Number.isFinite);
  if (!Number.isFinite(targetSeconds) || times.length === 0) return null;

  for (let index = 0; index < times.length; index += 1) {
    const current = times[index];
    if (targetSeconds === current) return index;
    if (targetSeconds < current) {
      if (index === 0) return null;
      const previous = times[index - 1];
      const span = current - previous;
      if (!(span > 0)) return null;
      return index - 1 + (targetSeconds - previous) / span;
    }
  }

  return null;
}

/** Build the shared real-time axis used by the live chart and canonical capture. */
export function markerTimelineTimes(
  candleTimes: readonly number[],
  whitespaceTimes: readonly number[],
): number[] {
  return [...new Set([...candleTimes, ...whitespaceTimes].filter(Number.isFinite))]
    .sort((left, right) => left - right);
}

export type MarkerDisplayGeometry = {
  x: number;
  y: number;
  radius: number;
};

/**
 * Price-axis labels are centered on the plot boundary and can extend into the
 * pane. Reserve the measured axis width as a conservative keep-out for both
 * diamonds and action text. The source time/price anchor remains unchanged.
 */
export function markerRightLabelBoundary(plotWidth: number, priceScaleWidth?: number) {
  if (!Number.isFinite(plotWidth)) return undefined;
  if (!Number.isFinite(priceScaleWidth) || (priceScaleWidth as number) <= 0) return plotWidth;
  return Math.max(0, plotWidth - (priceScaleWidth as number));
}

/**
 * Resolve one marker's media-space geometry after its per-fill lane offset.
 *
 * An anchor outside the pane is left untouched so off-screen facts do not
 * appear at an edge. An anchor inside the pane is clamped after applying its
 * lane offset, keeping the filled diamond wholly inside the plot. Live paint,
 * capture paint, and hit-testing must all use this same projection.
 */
export function markerDisplayGeometry(input: {
  anchorX: number;
  anchorY: number;
  position: "aboveBar" | "belowBar";
  offsetX?: number;
  offsetY?: number;
  maxX?: number;
  rightLabelBoundaryX?: number;
  radius?: number;
}): MarkerDisplayGeometry {
  const radius = input.radius ?? 6;
  const translatedX = input.anchorX + (input.offsetX ?? 0);
  const canClampToPane = Number.isFinite(input.maxX) &&
    input.anchorX >= 0 &&
    input.anchorX <= (input.maxX as number);
  const displayRight = Number.isFinite(input.rightLabelBoundaryX)
    ? Math.min(input.maxX ?? Infinity, input.rightLabelBoundaryX as number)
    : input.maxX;
  const x = canClampToPane
    ? Math.min(
        Math.max(radius, translatedX),
        Math.max(radius, (displayRight as number) - radius),
      )
    : translatedX;
  const y = input.anchorY + (input.position === "aboveBar" ? -10 : 10) + (input.offsetY ?? 0);
  return { x, y, radius };
}

export type MarkerCandlePane = {
  candles: readonly { high?: number; low?: number }[];
  indexAt: (x: number) => number | null;
  xAt: (index: number) => number | null;
  barSpacing: number;
  bottom: number;
};

/** Check just the logical slots under the label, diamond and leader, including
 * partial candles at either edge. Whitespace slots have no price extent. */
export function clearMarkerCandles(
  pane: MarkerCandlePane,
  priceToY: (price: number) => number | null,
  geometry: MarkerDisplayGeometry,
  anchorX: number,
  anchorY: number,
  textEdge: number,
  position: "aboveBar" | "belowBar",
) {
  const { x, y, radius } = geometry;
  const left = Math.min(x - radius, textEdge);
  const right = Math.max(x + radius, textEdge);
  const start = pane.indexAt(Math.min(left, anchorX));
  const end = pane.indexAt(Math.max(right, anchorX));
  if (start === null || end === null) return y;
  const halfBar = Math.max(0.5, pane.barSpacing / 2);
  let conflict = false;
  let safeY = y;
  for (let i = Math.max(0, Math.floor(start) - 1); i <= Math.min(pane.candles.length - 1, Math.ceil(end) + 1); i++) {
    const { high, low } = pane.candles[i];
    if (high === undefined || low === undefined) continue;
    const cx = pane.xAt(i);
    if (cx === null || cx + halfBar < Math.min(left, anchorX) || cx - halfBar > Math.max(right, anchorX)) continue;
    const top = priceToY(high);
    const bottom = priceToY(low);
    if (top === null || bottom === null) continue;
    if (cx + halfBar >= left && cx - halfBar <= right && top <= y + 8 && bottom >= y - 8) conflict = true;
    if (cx > Math.min(anchorX, x) && cx < Math.max(anchorX, x)) {
      const lineY = anchorY + (y - anchorY) * (cx - anchorX) / (x - anchorX);
      if (top <= lineY && bottom >= lineY) conflict = true;
    }
    // 16px label box plus 4px air beyond the most distant wick.
    safeY = position === "belowBar" ? Math.max(safeY, bottom + 12) : Math.min(safeY, top - 12);
  }
  return conflict && safeY >= 10 && safeY <= pane.bottom - 10 ? safeY : y;
}
