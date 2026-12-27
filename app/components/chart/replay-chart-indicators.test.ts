import { describe, expect, it } from "vitest";

import type { Candle } from "../../lib/market/types";
import { replayMovingAverageData, replayMovingAverageLatest } from "./replay-chart-indicators";
import { chartTime } from "./replay-chart-time";

const candles: Candle[] = Array.from({ length: 5 }, (_, index) => ({
  time: new Date(Date.UTC(2025, 0, 1, 9, index)).toISOString(),
  open: index + 1,
  high: index + 1,
  low: index + 1,
  close: index + 1,
  volume: 1,
}));

describe("replay moving averages", () => {
  it("omits warm-up rows and averages only the known close window", () => {
    expect(replayMovingAverageData(candles, 5)).toEqual([
      { time: chartTime(candles[4].time), value: 3 },
    ]);
    expect(replayMovingAverageLatest(candles)[5]).toBe(3);
  });

  it("does not invent MA20 or MA60 values before their replay-visible warm-up", () => {
    const latest = replayMovingAverageLatest(candles);
    expect(latest).toEqual({ 5: 3, 20: undefined, 60: undefined });
    expect(replayMovingAverageData(candles, 20)).toEqual([]);
    expect(replayMovingAverageData(candles, 60)).toEqual([]);
  });
});
