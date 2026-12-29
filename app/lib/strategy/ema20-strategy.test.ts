import { describe, expect, it } from "vitest";
import { evaluateEma20 } from "./ema20-strategy";
import type { StrategyInput, StrategyPoint } from "./strategy-registry";

function series(overrides: Partial<StrategyPoint> = {}, count = 60): StrategyPoint[] {
  return Array.from({ length: count }, (_, index) => ({
    date: `2024-${String(Math.floor(index / 28) + 1).padStart(2, "0")}-${String((index % 28) + 1).padStart(2, "0")}`,
    close: index < 59 ? "100" : "110.5",
    low: index < 59 ? "100" : "101",
    weekEnd: true,
    turnover: "20000001",
    totalCap: "20000000001",
    ...overrides,
  }));
}

function input(overrides: Partial<StrategyInput> = {}): StrategyInput {
  return {
    asOf: "2024-12-31",
    market: "CN-SH",
    currency: "CNY",
    cash: "100000",
    holdings: {},
    state: {},
    series: { A: series() },
    ...overrides,
  };
}

describe("EMA20 strategy", () => {
  it("requires 60 complete weeks and selects a qualifying stock at 90% weight", () => {
    const plan = evaluateEma20(input(), false);
    expect(plan.targets).toEqual([{ instrumentId: "A", weight: "0.900000000000" }]);
    expect(plan.candidates[0]?.reason).toContain("selected");
  });

  it("applies strict cap and turnover gates, inclusive low bounds, and excludes every failure", () => {
    const plan = evaluateEma20(
      input({
        series: {
          A: series({ totalCap: "20000000000" }),
          B: series({ turnover: "20000000" }),
          C: series({ low: "98.98" }),
        },
      }),
      false,
    );
    expect(plan.targets).toEqual([{ instrumentId: "C", weight: "0.900000000000" }]);
    expect(plan.candidates).toHaveLength(3);
    expect(plan.candidates.find((candidate) => candidate.instrumentId === "A")?.reason).toContain(
      "strictly greater",
    );
    expect(plan.candidates.find((candidate) => candidate.instrumentId === "B")?.reason).toContain(
      "strictly greater",
    );
    expect(plan.candidates.find((candidate) => candidate.instrumentId === "C")?.reason).toContain("selected");
  });

  it("returns no signal for insufficient warmup, flat trend, and close not above EMA", () => {
    expect(() => evaluateEma20(input({ series: { A: series({}, 59) } }), false)).toThrow(/60/);
    const flat = evaluateEma20(input({ series: { A: series({ close: "100" }) } }), false);
    expect(flat.targets).toEqual([]);
    expect(flat.candidates[0]?.reason).toContain("above EMA20");
  });

  it("holds initialized state between week ends and supports re-entry on a later qualifying week", () => {
    const first = evaluateEma20(input(), false);
    expect(
      evaluateEma20(
        input({
          state: first.state,
          series: { A: [...series().slice(0, -1), { ...series().at(-1)!, weekEnd: false }] },
        }),
        false,
      ).targets,
    ).toBeNull();
    expect(evaluateEma20(input({ state: first.state }), true).targets).toBeNull();
  });

  it("rejects non-China markets and non-CNY currency", () => {
    expect(() => evaluateEma20(input({ market: "US" }), false)).toThrow(/China/);
    expect(() => evaluateEma20(input({ currency: "USD" }), false)).toThrow(/CNY/);
  });

  it("keeps only the top ten qualifying candidates and excludes missing required fields", () => {
    const many = Object.fromEntries(
      Array.from({ length: 11 }, (_, index) => [
        String.fromCharCode(65 + index),
        series().map((point, pointIndex) => (pointIndex === 59 ? { ...point, close: `110.${index}` } : point)),
      ]),
    );
    const plan = evaluateEma20(input({ series: many }), false);
    expect(plan.targets).toHaveLength(10);
    expect(plan.candidates.filter((candidate) => candidate.reason.includes("top 10"))).toHaveLength(1);
    expect(() => evaluateEma20(input({ series: { A: series({ turnover: undefined }) } }), false)).toThrow(
      /turnover/,
    );
    const zero = evaluateEma20(input({ series: { A: series({ totalCap: "0" }) } }), false);
    expect(zero.targets).toEqual([]);
    expect(zero.candidates[0]?.reason).toContain("strictly greater");
  });
});

it("uses the full weekly low and both inclusive pullback boundaries", () => {
  const atLow = (low: string) => {
    const points = series();
    points[58].weekEnd = false;
    points[58].close = "110.5";
    points[58].low = low;
    points[59].low = "104";
    points.unshift({ ...points[0], date: "2023-12-31" });
    return evaluateEma20(input({ series: { A: points } }), false).targets;
  };
  expect(["98.97", "98.98", "103.02", "103.03"].map((low) => atLow(low)?.length)).toEqual([0, 1, 1, 0]);
});

it("allocates exactly 90% across seven ties, within one unit at twelve decimal places", () => {
  const tied = Object.fromEntries([..."GFEDCBA"].map((id) => [id, series()]));
  const targets = evaluateEma20(input({ series: tied }), false).targets!;
  expect(targets.map((t) => t.instrumentId)).toEqual([..."ABCDEFG"]);
  const weights = targets.map((t) => Number(t.weight!.replace(".", "")));
  expect(Math.max(...weights) - Math.min(...weights)).toBeLessThanOrEqual(1);
  expect(weights.reduce((a, b) => a + b)).toEqual(900000000000);
});
