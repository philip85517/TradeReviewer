import { expect, it } from "vitest";
import type { Time } from "lightweight-charts";

import {
  calculateReplayRevealPlan,
  logicalRangeIncludingIndex,
  priceRangeIncludingValues,
} from "./replay-chart-reveal";

const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
const candles = [
  { time: 100 as Time, low: 9, high: 11 },
  { time: 200 as Time, low: 10, high: 12 },
  { time: 300 as Time, low: 11, high: 13 },
];

it("waits for the requested candle instead of navigating to a future bar", () => {
  const plan = calculateReplayRevealPlan({
    request: { time: iso(50) },
    validCandleData: candles,
    timelineData: candles,
    markerData: [],
    currentLogicalRange: { from: 0, to: 2 },
    validChartCandles: candles.map((candle) => ({ ...candle, time: iso(Number(candle.time)), open: 10, close: 10, volume: 1 })),
  });

  expect(plan).toBeNull();
});

it("anchors a reveal after the last candle on a registered execution whitespace point", () => {
  const timelineData = [
    ...candles,
    { time: 350 as Time },
  ];
  const plan = calculateReplayRevealPlan({
    request: { time: iso(350) },
    validCandleData: candles,
    timelineData,
    markerData: [{ time: 350 as Time, price: 14, executionIds: ["fill"] }],
    currentLogicalRange: { from: 0, to: 2 },
    validChartCandles: candles.map((candle) => ({ ...candle, time: iso(Number(candle.time)), open: 10, close: 10, volume: 1 })),
  });

  expect(plan).toMatchObject({
    targetLogical: 3,
    nextLogicalRange: { from: 1, to: 3 },
    targetPriceValues: [11, 13, 14],
  });
});

it("restores an explicit saved viewport without replacing it with a reveal range", () => {
  const saved = { logicalRange: { from: -2, to: 4 } };
  const plan = calculateReplayRevealPlan({
    request: { time: iso(200), timeframeViewport: saved },
    validCandleData: candles,
    timelineData: candles,
    markerData: [],
    currentLogicalRange: { from: 0, to: 2 },
    validChartCandles: candles.map((candle) => ({ ...candle, time: iso(Number(candle.time)), open: 10, close: 10, volume: 1 })),
  });

  expect(plan).toMatchObject({
    restoreViewport: true,
    currentLogicalRange: saved.logicalRange,
    nextLogicalRange: null,
  });
});

it("keeps logical and price padding rules independent and deterministic", () => {
  expect(logicalRangeIncludingIndex({ from: 4, to: 8 }, 10, 12)).toEqual({ from: 6, to: 10 });
  expect(priceRangeIncludingValues({ from: 10, to: 20 }, [8, 12])).toEqual({ from: 7.6, to: 17.6 });
});
