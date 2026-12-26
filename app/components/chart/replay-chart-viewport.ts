import type { Time, TickMarkType } from "lightweight-charts";
import { formatBeijingDateTime, formatBeijingUnixSeconds } from "../../lib/replay/format-time";
import type { ChartTimelineData } from "./replay-execution-markers";
import { nearestCandleIndex } from "./replay-chart-reveal";

export type VisibleTimeRange = { from: Time; to: Time };
export type LogicalRange = { from: number; to: number };

function logicalIndexByTime(candles: readonly ChartTimelineData[], target: ChartTimelineData, fallback: number) {
  const exact = candles.findIndex((candle) => candle.time === target.time);
  if (exact >= 0) return exact;
  return nearestCandleIndex(candles, target.time) ?? fallback;
}

export function logicalRangeForUpdatedCandles(
  previousCandles: readonly ChartTimelineData[],
  nextCandles: readonly ChartTimelineData[],
  range: LogicalRange,
) {
  if (previousCandles.length === 0 || nextCandles.length === 0) return null;
  const previousSpan = Math.max(0, range.to - range.from);
  const lastPreviousIndex = previousCandles.length - 1;
  const mapCoordinate = (coordinate: number) => {
    if (coordinate < 0) return logicalIndexByTime(nextCandles, previousCandles[0], 0) + coordinate;
    if (coordinate > lastPreviousIndex)
      return (
        logicalIndexByTime(nextCandles, previousCandles[lastPreviousIndex], nextCandles.length - 1) +
        (coordinate - lastPreviousIndex)
      );
    const lower = Math.floor(coordinate);
    const upper = Math.ceil(coordinate);
    const lowerIndex = logicalIndexByTime(nextCandles, previousCandles[lower], lower);
    if (lower === upper) return lowerIndex;
    const upperIndex = logicalIndexByTime(nextCandles, previousCandles[upper], upper);
    return lowerIndex + (upperIndex - lowerIndex) * (coordinate - lower);
  };
  const mappedFrom = mapCoordinate(range.from);
  const mappedTo = mapCoordinate(range.to);
  const from = Math.min(mappedFrom, mappedTo);
  const to = Math.max(mappedFrom, mappedTo);
  if (previousSpan > 0 && to - from < previousSpan) return { from: mappedTo - previousSpan, to: mappedTo };
  return { from, to };
}

export function logicalRangeForVisibleTimes(candles: readonly ChartTimelineData[], range: VisibleTimeRange) {
  const from = nearestCandleIndex(candles, range.from);
  const to = nearestCandleIndex(candles, range.to);
  return from === null || to === null ? null : { from: Math.min(from, to), to: Math.max(from, to) };
}

export type ViewportLike = {
  version: 1;
  logicalRange: LogicalRange | null;
  rightOffset: number;
  imageFrame?: unknown;
  priceScaleOptions?: { autoScale: boolean };
};

export function correctedWorkingViewport<T extends ViewportLike>(
  viewport: T,
  appliedCandleData: readonly ChartTimelineData[],
) {
  const range = viewport.logicalRange;
  const validRange =
    viewport.version === 1 &&
    range !== null &&
    range !== undefined &&
    Number.isFinite(range.from) &&
    Number.isFinite(range.to) &&
    range.from <= range.to &&
    Number.isFinite(viewport.rightOffset) &&
    viewport.rightOffset >= 0 &&
    viewport.imageFrame === undefined &&
    viewport.priceScaleOptions?.autoScale !== false;
  if (!validRange) return viewport;
  const inferredPreviousEnd = range.to - viewport.rightOffset;
  const inferredEndInSavedRange = inferredPreviousEnd >= Math.max(0, range.from) && inferredPreviousEnd <= range.to;
  if (!inferredEndInSavedRange) return viewport;
  let lastRealCandleIndex = -1;
  for (let index = appliedCandleData.length - 1; index >= 0; index -= 1) {
    const point = appliedCandleData[index];
    if ([point.open, point.high, point.low, point.close].every(Number.isFinite)) {
      lastRealCandleIndex = index;
      break;
    }
  }
  if (lastRealCandleIndex <= range.to) return viewport;
  const shift = lastRealCandleIndex + viewport.rightOffset - range.to;
  return { ...viewport, logicalRange: { from: range.from + shift, to: range.to + shift } };
}

export function chartTimeLabel(time: Time) {
  if (typeof time === "number") return formatBeijingUnixSeconds(time);
  if (typeof time === "string") return formatBeijingDateTime(time);
  return formatBeijingDateTime(
    `${time.year.toString().padStart(4, "0")}-${time.month.toString().padStart(2, "0")}-${time.day.toString().padStart(2, "0")}T00:00:00.000Z`,
  );
}

export function chartTickLabel(time: Time, unit: "year" | "date" | "time" | "seconds"): string;
export function chartTickLabel(time: Time, tickMarkType?: TickMarkType, timeframe?: string): string;
export function chartTickLabel(
  time: Time,
  unitOrType: "year" | "date" | "time" | "seconds" | TickMarkType = 2 as TickMarkType,
  timeframe?: string,
) {
  if (typeof unitOrType === "string") {
    const label = chartTimeLabel(time);
    const parts = /^(\d+)年(\d+)月(\d+)日 (\d+:\d+):(\d+)$/.exec(label);
    if (!parts) return label;
    if (unitOrType === "year") return parts[1];
    if (unitOrType === "date") return `${parts[2]}-${parts[3]}`;
    return unitOrType === "seconds" ? `${parts[4]}:${parts[5]}` : parts[4];
  }
  const iso =
    typeof time === "number"
      ? new Date(time * 1000).toISOString()
      : typeof time === "string"
        ? new Date(time).toISOString()
        : `${time.year.toString().padStart(4, "0")}-${time.month.toString().padStart(2, "0")}-${time.day.toString().padStart(2, "0")}T00:00:00.000Z`;
  const full = formatBeijingDateTime(iso);
  const match = full.match(/^(\d{4})年(\d{2})月(\d{2})日(?:\s+(.*))?$/);
  const year = match?.[1] ?? "日期未知";
  const month = match?.[2] ?? "";
  const day = match?.[3] ?? "";
  const clock = match?.[4] ?? "";
  if (unitOrType === 0) return `${year}年`;
  if (unitOrType === 1) return month ? `${month}月` : "日期未知";
  if (unitOrType === 2) return month && day ? `${month}/${day}` : "日期未知";
  if (unitOrType === 4) return clock;
  if (unitOrType === 3) return clock.slice(0, 5);
  return timeframe === "1D" || timeframe === "1W"
    ? month && day
      ? `${month}/${day}`
      : "日期未知"
    : clock.slice(0, 5);
}

export function timeframeFromViewportKey(key: string) {
  try {
    const parsed: unknown = JSON.parse(key);
    if (Array.isArray(parsed) && typeof parsed[2] === "string") return parsed[2];
  } catch {
    /* opaque keys remain supported */
  }
  const parts = key.split(":");
  return parts.length >= 2 ? parts[1] : undefined;
}

export function viewportIdentity(key: string) {
  try {
    const parsed: unknown = JSON.parse(key);
    if (Array.isArray(parsed) && parsed.length >= 3) return JSON.stringify(parsed.slice(0, 3));
  } catch {
    /* keep opaque keys backwards compatible */
  }
  const parts = key.split(":");
  if (parts.length >= 4) return parts.slice(0, 3).join(":");
  return key;
}
