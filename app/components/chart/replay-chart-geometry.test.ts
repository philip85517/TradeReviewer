import { replayCandleWidth } from "./replay-spaced-candles";
import { expect, it } from "vitest";
import { anchoredWindow, priceWindow, replayDensitySpacing, visibleReplayCandleCount } from "./replay-chart-geometry";

it.each([
  [1312, 992, 150],
  [1152, 832, 143],
  [1792, 1472, 163],
  [952, 952, 200],
])("preserves the current bar, four spare slots and real history at %i px", (width, docked, remaining) => {
  const spacing = replayDensitySpacing(200, width)!;
  const count = (w: number) => {
    const range = anchoredWindow(503, w, spacing);
    expect(range.to).toBe(503);
    const chart = { timeScale: () => ({ getVisibleLogicalRange: () => range }) };
    return visibleReplayCandleCount(chart as unknown as Parameters<typeof visibleReplayCandleCount>[0], 500);
  };
  expect(count(width)).toBe(200);
  expect(count(docked)).toBe(remaining);
});

it("keeps the same swing proportions across densities without including future candles", () => {
  const candles = [{ low: 64, high: 86 }];
  const base = replayDensitySpacing(200)!;
  const ratios = ([180, 200, 220] as const).map(density => {
    const p = replayDensitySpacing(density)!;
    const range = priceWindow(candles, 760, p, base, false)!;
    return 760 / (range.to - range.from) / p;
  });
  expect(ratios[0]).toBeCloseTo(ratios[1], 8);
  expect(ratios[2]).toBeCloseTo(ratios[1], 8);
  expect(priceWindow([], 760, base, base, false)).toBeNull();
});

it("excludes whitespace and keeps candles legible on narrow screens", () => {
  const chart = { timeScale: () => ({ getVisibleLogicalRange: () => ({ from: 1, to: 4 }) }) };
  const rows = [{ open: 1 }, {}, { open: 2 }, {}, { open: 3 }];
  expect(visibleReplayCandleCount(chart as unknown as Parameters<typeof visibleReplayCandleCount>[0], 3, rows)).toBe(2);
  expect(replayDensitySpacing(220, 266)).toBeGreaterThanOrEqual(4);
});

it("separates neighboring full OHLC bodies after rounding at every approved width and DPR", () => {
  for (const dpr of [1, 1.25, 2]) {
    for (const width of [952, 1152, 1312, 1792]) {
      for (const density of [180, 200, 220] as const) {
        const pitch = replayDensitySpacing(density, width)!;
        const { body, wick } = replayCandleWidth(pitch, dpr);
        expect(Math.floor(pitch * dpr) - body).toBeGreaterThanOrEqual(1);
        expect(body).toBeGreaterThanOrEqual(wick);
        expect((body - wick) % 2).toBe(0);
      }
    }
  }
});
