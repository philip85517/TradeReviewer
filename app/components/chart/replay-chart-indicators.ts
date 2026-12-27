import type { Time } from "lightweight-charts";
import type { Candle } from "../../lib/market/types";
import { chartTime } from "./replay-chart-time";

export const REPLAY_MOVING_AVERAGES = [5, 20, 60] as const;
export type ReplayMovingAveragePeriod = (typeof REPLAY_MOVING_AVERAGES)[number];

export type ReplayMovingAveragePoint = { time: Time; value: number };

/**
 * Calculate simple close-price moving averages from the currently known bars.
 * Warm-up rows are omitted: a 20-period line never invents a value for its
 * first 19 bars, and the input is already the replay-visible candle set.
 */
export function replayMovingAverageData(
  candles: readonly Candle[],
  period: ReplayMovingAveragePeriod,
): ReplayMovingAveragePoint[] {
  const points: ReplayMovingAveragePoint[] = [];
  let sum = 0;
  const closes: number[] = [];
  for (const candle of candles) {
    if (!Number.isFinite(candle.close)) continue;
    const time = chartTime(candle.time);
    if (time === null) continue;
    closes.push(candle.close);
    sum += candle.close;
    if (closes.length > period) sum -= closes[closes.length - period - 1];
    if (closes.length >= period) points.push({ time, value: sum / period });
  }
  return points;
}

export function replayMovingAverageLatest(
  candles: readonly Candle[],
): Record<ReplayMovingAveragePeriod, number | undefined> {
  return Object.fromEntries(
    REPLAY_MOVING_AVERAGES.map(period => [period, replayMovingAverageData(candles, period).at(-1)?.value]),
  ) as Record<ReplayMovingAveragePeriod, number | undefined>;
}
