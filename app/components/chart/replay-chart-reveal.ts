import type { Time } from "lightweight-charts";

import { markerLogicalPosition } from "../../lib/chart/marker-geometry";
import type { Candle } from "../../lib/market/types";
import { episodeViewport, type EpisodeViewport } from "../../lib/reviews/episode-viewport";
import { chartTime } from "./replay-chart-time";
import type { ChartTimelineData, ReplayChartMarker } from "./replay-execution-markers";

/** The part of a saved chart viewport used to choose a reveal window. */
export type ReplayRevealViewport = {
  logicalRange: { from: number; to: number } | null;
};

export type ReplayRevealRequestLike = {
  time: string;
  timeframeViewport?: ReplayRevealViewport | null;
};

export type ReplayRevealCandle = Pick<Candle, "low" | "high"> & {
  time: Time;
};

export type ReplayRevealLogicalRange = { from: number; to: number };

export type ReplayRevealPlan = {
  targetTimestamp: Time;
  targetSeconds: number;
  targetCandle: ReplayRevealCandle;
  targetLogical: number;
  currentLogicalRange: ReplayRevealLogicalRange | null | undefined;
  nextLogicalRange: ReplayRevealLogicalRange | null;
  restoreViewport: boolean;
  restoreAutoScale: boolean;
  targetPriceValues: number[];
};

export function numericChartTime(time: Time) {
  if (typeof time === "number") return time;
  if (typeof time === "string") {
    const parsed = Date.parse(time);
    return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
  }
  return Date.UTC(time.year, time.month - 1, time.day) / 1000;
}

export function nearestCandleIndex(candles: readonly ChartTimelineData[], target: Time) {
  const timestamp = numericChartTime(target);
  if (timestamp === null || candles.length === 0) return null;
  let nearest = 0;
  let distance = Math.abs(Number(candles[0].time) - timestamp);
  for (let index = 1; index < candles.length; index += 1) {
    const nextDistance = Math.abs(Number(candles[index].time) - timestamp);
    if (nextDistance < distance) {
      nearest = index;
      distance = nextDistance;
    }
  }
  return nearest;
}

/** Project a known timestamp into the chart's logical timeline. */
export function logicalPositionForTime(candles: readonly ChartTimelineData[], target: Time) {
  const targetSeconds = numericChartTime(target);
  return targetSeconds === null
    ? null
    : markerLogicalPosition(candles.map((candle) => Number(candle.time)), targetSeconds);
}

/** Keep the current logical span while bringing a newly revealed target into view. */
export function logicalRangeIncludingIndex(
  current: ReplayRevealLogicalRange | null | undefined,
  targetIndex: number,
  candleCount: number,
) {
  if (!current || current.to <= current.from) {
    const padding = Math.max(3, Math.ceil(candleCount * 0.04));
    return { from: -padding, to: candleCount - 1 + padding };
  }
  const span = current.to - current.from;
  if (targetIndex >= current.from && targetIndex <= current.to) return current;
  if (targetIndex < current.from) return { from: targetIndex, to: targetIndex + span };
  return { from: targetIndex - span, to: targetIndex };
}

export function priceRangeIncludingValues(
  current: { from: number; to: number } | null | undefined,
  values: readonly number[],
) {
  const finiteValues = values.filter(Number.isFinite);
  if (finiteValues.length === 0) return null;
  const low = Math.min(...finiteValues);
  const high = Math.max(...finiteValues);
  if (current && current.to > current.from && [current.from, current.to].every(Number.isFinite)) {
    if (low >= current.from && high <= current.to) return current;
    const padding = Math.max((high - low) * 0.1, Math.abs(high) * 0.01, 0.000001);
    const span = current.to - current.from;
    if (high - low + padding * 2 >= span) return { from: low - padding, to: high + padding };
    if (low < current.from) {
      const from = low - padding;
      return { from, to: from + span };
    }
    const to = high + padding;
    return { from: to - span, to };
  }
  const padding = Math.max((high - low) * 0.1, Math.abs(high) * 0.01, 0.000001);
  return { from: low - padding, to: high + padding };
}

type RevealMarkerFacts = Pick<ReplayChartMarker, "time" | "price" | "executionIds">;

/**
 * Resolve one replay reveal without touching chart state. The caller still
 * owns the one-shot ref and applies the resulting range in the original
 * layout effect, which keeps stale-request and effect ordering semantics.
 */
export function calculateReplayRevealPlan({
  request,
  validCandleData,
  timelineData,
  markerData,
  currentLogicalRange,
  focusRange,
  validChartCandles,
}: {
  request: ReplayRevealRequestLike;
  validCandleData: readonly ReplayRevealCandle[];
  timelineData: readonly ChartTimelineData[];
  markerData: readonly RevealMarkerFacts[];
  currentLogicalRange: ReplayRevealLogicalRange | null | undefined;
  focusRange?: EpisodeViewport;
  validChartCandles: Candle[];
}): ReplayRevealPlan | null {
  const targetTimestamp = chartTime(request.time);
  if (targetTimestamp === null) return null;
  const targetSeconds = numericChartTime(targetTimestamp);
  if (targetSeconds === null) return null;

  let targetIndex = -1;
  for (let index = 0; index < validCandleData.length; index += 1) {
    if (Number(validCandleData[index].time) <= targetSeconds) targetIndex = index;
    else break;
  }
  // A request before its first available candle must wait for data; it must
  // never navigate to a future candle as a fallback.
  if (targetIndex < 0) return null;

  const targetCandle = validCandleData[targetIndex];
  const targetCandleLogical = logicalPositionForTime(timelineData, targetCandle.time);
  const requestedLogical = timelineData.some((point) => numericChartTime(point.time) === targetSeconds)
    ? logicalPositionForTime(timelineData, targetTimestamp)
    : null;
  const latestKnownExecutionTime = markerData
    .flatMap((marker) => {
      if (!marker.executionIds?.length) return [];
      const markerSeconds = numericChartTime(marker.time);
      return markerSeconds !== null && markerSeconds <= targetSeconds ? [markerSeconds] : [];
    })
    .reduce((latest, time) => Math.max(latest, time), Number.NEGATIVE_INFINITY);
  const latestKnownExecutionLogical = Number.isFinite(latestKnownExecutionTime)
    ? logicalPositionForTime(timelineData, latestKnownExecutionTime as Time)
    : null;
  const targetLogicals = [targetCandleLogical, requestedLogical, latestKnownExecutionLogical]
    .filter((logical): logical is number => logical !== null && Number.isFinite(logical));
  const targetLogical = targetLogicals.length > 0 ? Math.max(...targetLogicals) : null;
  if (targetLogical === null) return null;

  const { timeframeViewport } = request;
  const rangeForNavigation = timeframeViewport === undefined
    ? currentLogicalRange
    : timeframeViewport?.logicalRange;
  const seedRange = rangeForNavigation && rangeForNavigation.to > rangeForNavigation.from
    ? rangeForNavigation
    : focusRange
      ? episodeViewport(validChartCandles, focusRange)
      : rangeForNavigation;
  const restoreViewport = Boolean(timeframeViewport?.logicalRange);
  const nextLogicalRange = restoreViewport
    ? null
    : logicalRangeIncludingIndex(seedRange, targetLogical, timelineData.length);

  const targetExecutionPrices = markerData
    .flatMap((marker) => {
      if (!marker.executionIds?.length || !Number.isFinite(marker.price)) return [];
      const markerSeconds = numericChartTime(marker.time);
      return markerSeconds !== null && markerSeconds <= targetSeconds
        ? [{ time: markerSeconds, price: marker.price }]
        : [];
    });
  const latestExecutionTime = Math.max(...targetExecutionPrices.map((item) => item.time), Number.NEGATIVE_INFINITY);
  const latestExecutionPrices = targetExecutionPrices
    .filter((item) => item.time === latestExecutionTime)
    .map((item) => item.price);
  const targetPriceValues = [targetCandle.low, targetCandle.high, ...latestExecutionPrices];

  return {
    targetTimestamp,
    targetSeconds,
    targetCandle,
    targetLogical,
    currentLogicalRange: rangeForNavigation,
    nextLogicalRange,
    restoreViewport,
    restoreAutoScale: timeframeViewport === null,
    targetPriceValues,
  };
}
