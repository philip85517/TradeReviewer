import type { IChartApi, ISeriesApi } from "lightweight-charts";

/** The three approved replay density presets. Undefined keeps the legacy chart. */
export type ReplayChartDensity = 180 | 200 | 220;

/**
 * The reference chart uses a little less spacing as the requested visible-bar
 * budget grows. These are CSS-pixel spacing values, rather than a zoom factor,
 * so a side panel can be opened without stretching the remaining candles.
 */
export type ReplayChartGeometry = {
  count: number;
  spacing: number;
  /** Vertical pixels per price unit divided by horizontal pixels per bar. */
  ratio: number;
  clipped: boolean;
};

// Below the 1080 reference viewport reduce the visible count, never merge bodies.
export function replayDensitySpacing(density?: ReplayChartDensity, plotWidth = 1312) {
  return density === undefined ? undefined : Math.max(952, plotWidth) / (density + 4);
}

/** Count only real candle rows in the visible logical range (whitespace markers
 * do not become synthetic bars or inflate the status reported to the shell). */
export function visibleReplayCandleCount(
  chart: IChartApi,
  candleCount: number,
  timeline?: readonly { open?: number }[],
) {
  const range = chart.timeScale().getVisibleLogicalRange?.();
  if (!range || candleCount <= 0) return candleCount;
  const from = Math.max(0, Math.ceil(range.from - 1e-6));
  const to = Math.min((timeline?.length ?? candleCount) - 1, Math.floor(range.to + 1e-6));
  if (timeline && timeline.length !== candleCount) {
    let count = 0;
    for (let i = from; i <= to; i++) if (timeline[i].open !== undefined) count++;
    return count;
  }
  return Math.max(0, to - from + 1);
}

export function replayChartGeometry(
  chart: IChartApi,
  series: ISeriesApi<"Candlestick"> | null,
  candleCount: number,
  paneHeight?: number,
  timeline?: readonly { open?: number; high?: number; low?: number }[],
): ReplayChartGeometry {
  const timeScale = chart.timeScale();
  // A few embedders expose the read/write time-scale methods but omit the
  // options getter. Geometry reporting must remain best-effort in that case;
  // the legacy chart itself is still fully usable.
  const options = (timeScale as unknown as { options?: () => { barSpacing?: number } }).options?.() ?? {};
  const spacing = Number(options.barSpacing);
  const visibleRange = series?.priceScale().getVisibleRange?.();
  const height = Number.isFinite(paneHeight) && paneHeight && paneHeight > 0
    ? paneHeight
    : 0;
  const priceSpan = visibleRange && Number.isFinite(visibleRange.from) && Number.isFinite(visibleRange.to)
    ? Math.abs(visibleRange.to - visibleRange.from)
    : 0;
  const fromY = visibleRange && series ? series.priceToCoordinate(visibleRange.from) : null;
  const toY = visibleRange && series ? series.priceToCoordinate(visibleRange.to) : null;
  const coordinateSpan = fromY !== null && toY !== null && Number.isFinite(fromY) && Number.isFinite(toY)
    ? Math.abs(toY - fromY)
    : height;
  const q = coordinateSpan > 0 && priceSpan > 0 ? coordinateSpan / priceSpan : 0;
  let clipped = false;
  const logical = timeScale.getVisibleLogicalRange?.();
  if (timeline && logical && visibleRange && priceSpan > 0) {
    const end = Math.min(timeline.length - 1, Math.floor(logical.to));
    for (let i = Math.max(0, Math.ceil(logical.from)); i <= end; i++) {
      const { high, low } = timeline[i];
      if (high !== undefined && low !== undefined && (high > visibleRange.to || low < visibleRange.from)) {
        clipped = true;
        break;
      }
    }
  }
  return {
    clipped,
    count: visibleReplayCandleCount(chart, candleCount, timeline),
    spacing: Number.isFinite(spacing) ? spacing : 0,
    ratio: q > 0 && Number.isFinite(spacing) && spacing > 0 ? q / spacing : 0,
  };
}


// LWC represents the inclusive first/last logical indices. A pane resize
// changes the number of visible slots, never the spacing of existing bars.
export function anchoredWindow(right: number, width: number, spacing: number) {
  return { from: right + 1 - width / spacing, to: right };
}

export function priceWindow(
  rows: readonly { high: number; low: number }[],
  paneHeight: number,
  spacing: number,
  baseSpacing: number,
  volume: boolean,
) {
  let high = -Infinity, low = Infinity;
  for (const row of rows.slice(-200)) {
    high = Math.max(high, row.high);
    low = Math.min(low, row.low);
  }
  if (!Number.isFinite(high - low)) return null;
  // Keep the same reference swing at all three densities. Volume is placed
  // below the prices by translating the anchor, without scaling the candles.
  const span = Math.max(high - low, Math.abs(high) * 0.001, 0.01) * baseSpacing / spacing;
  const center = (high + low) / 2 - (volume ? span * 0.07 : 0);
  const padding = Math.max(0.0215, 16 / Math.max(1, paneHeight));
  return { from: center - span * (0.5 + padding), to: center + span * (0.5 + padding) };
}
