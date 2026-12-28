import { describe, expect, it } from "vitest";
import {
  evaluateStrategy,
  listStrategyPlugins,
  validateStrategyPlan,
  type StrategyInput,
} from "./strategy-registry";

const input = (overrides: Partial<StrategyInput> = {}): StrategyInput => ({
  asOf: "2024-06-14",
  market: "CN-SH",
  currency: "CNY",
  cash: "100000",
  holdings: {},
  state: {},
  series: {
    A: [
      { date: "2024-06-13", close: "10", low: "9.8", weekEnd: true },
      { date: "2024-06-14", close: "11", low: "10.8", weekEnd: true },
    ],
    B: [
      { date: "2024-06-13", close: "20.4", low: "20", weekEnd: true },
      { date: "2024-06-14", close: "20.8", low: "20.5", weekEnd: true },
    ],
  },
  ...overrides,
});

describe("strategy registry", () => {
  it("declares versioned deterministic plugins and units", () => {
    expect(listStrategyPlugins().map((plugin) => plugin.key)).toEqual([
      "leader@1.0.0",
      "threshold@1.0.0",
      "ema20@1.0.0",
      "ema20-hold@1.0.0",
      "hold@1.0.0",
    ]);
    expect(listStrategyPlugins().every((p) => p.availability === "fixture-only")).toBe(true);
    expect(listStrategyPlugins()[0]).toMatchObject({ deterministic: true, seed: "none", hostApiVersion: "1.0" });
    expect(listStrategyPlugins()[0].requiredFields).toContain("close");
  });

  it("selects the best positive return with exact decimal ranking and a 100-share target", () => {
    const plan = evaluateStrategy("leader@1.0.0", input());
    expect(plan.targets).toEqual([{ instrumentId: "A", quantity: 100 }]);
    expect(plan.candidates.map((candidate) => candidate.instrumentId)).toEqual(["A", "B"]);
    expect(plan.candidates[0]?.score).toBe("0.1");
  });

  it("uses a strict decimal threshold, so exactly 10% is excluded", () => {
    const exact = evaluateStrategy("threshold@1.0.0", input());
    expect(exact.targets).toEqual([]);
    expect(exact.candidates[0]?.reason).toContain("10%");
    const above = evaluateStrategy(
      "threshold@1.0.0",
      input({
        series: {
          ...input().series,
          A: [...input().series.A.slice(0, 1), { ...input().series.A[1], close: "11.01" }],
        },
      }),
    );
    expect(above.targets).toEqual([{ instrumentId: "A", quantity: 100 }]);
  });

  it("uses only points at or before asOf and holds after initialization", () => {
    const first = evaluateStrategy("hold@1.0.0", input());
    expect(first.targets).toEqual([{ instrumentId: "A", quantity: 100 }]);
    expect(evaluateStrategy("hold@1.0.0", input({ state: first.state })).targets).toBeNull();
    const withFuture = input({
      series: {
        ...input().series,
        A: [...input().series.A, { date: "2024-06-15", close: "1000", low: "900", weekEnd: true }],
      },
    });
    expect(() => evaluateStrategy("leader@1.0.0", withFuture)).toThrow(/future/);
  });

  it("returns sell-all for no candidates and rejects unknown plugins or invalid weights", () => {
    expect(
      evaluateStrategy(
        "leader@1.0.0",
        input({
          series: {
            A: [
              { date: "2024-06-13", close: "10", low: "9", weekEnd: true },
              { date: "2024-06-14", close: "9", low: "8", weekEnd: true },
            ],
          },
        }),
      ).targets,
    ).toEqual([]);
    expect(() => evaluateStrategy("missing@1.0.0", input())).toThrow(/unknown strategy plugin/);
    expect(() => evaluateStrategy("leader@1.0.0", input({ holdings: { A: -1 } }))).toThrow(/holdings/);
    expect(() =>
      validateStrategyPlan({ targets: [{ instrumentId: "A", quantity: -1 }], candidates: [], state: {} }),
    ).toThrow(/quantity/);
    expect(() =>
      validateStrategyPlan({
        targets: [{ instrumentId: "A", quantity: 1, weight: "0.5" }],
        candidates: [],
        state: {},
      }),
    ).toThrow(/exactly one/);
    expect(evaluateStrategy("hold@1.0.0", input({ holdings: { A: 100 } })).targets).toBeNull();
  });
});
