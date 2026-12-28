import { expect, it } from "vitest";
import { projectReplay, isPartialWeek, rangeForReplay } from "./replay-chart-data";

const t0 = { date: "2024-06-14", revision: 0, book: { netAsset: "100000", fills: [] } };
const first = {
  date: "2024-06-17",
  revision: 1,
  book: {
    netAsset: "100100",
    fills: [{ instrumentId: "A", side: "buy" as const }],
  },
};
const bar = { date: t0.date, open: "10", high: "11", low: "10", close: "11", weekEnd: true };
const bars = { A: [bar, { ...bar, date: first.date, weekEnd: false }] };

it("clips candles at V and maps only actual fills to their original event index", () => {
  const start = projectReplay({ days: [t0], bars }, "A");
  expect(start.points.map((p) => p.time)).toEqual([t0.date]);
  expect(start.trades).toEqual([]);
  const data = { days: [t0, first], bars };
  expect(projectReplay(data, "").line.map((p) => p.value)).toEqual([1, 1.001]);
  expect(projectReplay(data, "A").trades).toEqual([
    { time: first.date, side: "buy", fills: [{ revision: 1, event: 0 }] },
  ]);
  expect(projectReplay(data, "B").points).toEqual([]);
});

it("aggregates through V only and keeps the original day and fill on a weekly marker", () => {
  const tue = {
    date: "2024-06-18",
    revision: 2,
    book: {
      netAsset: "99900",
      fills: [
        { instrumentId: "B", side: "sell" as const },
        { instrumentId: "A", side: "buy" as const },
      ],
    },
  };
  const data = {
    days: [t0, first, tue],
    bars: {
      A: [
        ...bars.A,
        { date: tue.date, open: "11", high: "12", low: "8", close: "9", weekEnd: false },
        { date: "2024-06-20", open: "9", high: "500", low: "1", close: "300", weekEnd: true },
      ],
    },
  };
  const week = projectReplay(data, "A", true);
  expect(week.candles).toEqual([
    { time: t0.date, open: 10, high: 11, low: 10, close: 11 },
    { time: tue.date, open: 10, high: 12, low: 8, close: 9 },
  ]);
  expect(week.trades).toEqual([
    {
      time: tue.date,
      side: "buy",
      fills: [
        { revision: 1, event: 0 },
        { revision: 2, event: 1 },
      ],
    },
  ]);
  expect(week.revisions.get(tue.date)).toBe(2);
  expect(projectReplay(data, "", true).line).toEqual([
    { time: t0.date, value: 1 },
    { time: tue.date, value: 0.999 },
  ]);
  for (const symbol of ["", "A"]) {
    expect(isPartialWeek(data, symbol)).toBe(true);
    expect(isPartialWeek({ ...data, days: [t0] }, symbol)).toBe(false);
  }
});

it("restores a panned range unless the date changes or the same event is requested", () => {
  const saved = { date: first.date, range: { from: 2, to: 5 } };
  expect(rangeForReplay(saved, 10, first.date, false)).toEqual(saved.range);
  expect(rangeForReplay(saved, 10, first.date, true)).toEqual({ from: 6.5, to: 9.5 });
  expect(rangeForReplay(saved, 1, t0.date, false)).toEqual({ from: -0.5, to: 2.5 });
});

it("keeps both end markers inside the plot as an untouched cash-only viewport fills", () => {
  const initial = rangeForReplay(undefined, 1, t0.date, false);
  const range = rangeForReplay({ date: t0.date, range: initial, automatic: true }, 6, first.date, false);
  expect(range.from).toBeLessThan(-1);
  expect(range.to).toBeGreaterThan(6);
});
