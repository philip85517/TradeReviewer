import { describe, expect, it } from "vitest";
import type { StrategyInput, StrategyPoint } from "./strategy-registry";
import { builtInMethods } from "./catalog-packages";
import { evaluateMethod } from "./catalog-evaluate";

const method = (name: string) => {
  const found = builtInMethods.find((item) => item.name === name);
  if (!found) throw new Error(`missing method ${name}`);
  return found;
};

const input = (overrides: Partial<StrategyInput> = {}): StrategyInput => ({
  asOf: "2026-12-26",
  market: "CN-SH",
  currency: "CNY",
  cash: "100000",
  holdings: {},
  state: {},
  series: {
    A: [
      { date: "2026-12-25", close: "100", low: "98", weekEnd: false },
      { date: "2026-12-26", close: "104", low: "100", weekEnd: false },
    ],
    B: [
      { date: "2026-12-25", close: "100", low: "99", weekEnd: false },
      { date: "2026-12-26", close: "103", low: "101", weekEnd: false },
    ],
  },
  ...overrides,
});

describe("evaluateMethod", () => {
  it("uses exact decimal ranking and the strict entry boundary", () => {
    const plan = evaluateMethod(method("日涨幅轮动"), input(), {});
    expect(plan.targets).toEqual([{ instrumentId: "A", quantity: 100 }]);
    expect(plan.candidates.slice(0, 2).map((candidate) => candidate.instrumentId)).toEqual(["A", "B"]);

    const exact = evaluateMethod(
      method("日涨幅轮动"),
      input({ series: { A: input().series.A.map((point, index) => index ? { ...point, close: "103" } : point), B: input().series.B } }),
      {},
    );
    expect(exact.candidates.find((candidate) => candidate.instrumentId === "A")?.reason).toContain("买入未触发");
  });

  it("applies inclusive entry and selects the leading candidate by id on ties", () => {
    const plan = evaluateMethod(
      method("强势突破"),
      input({
        series: {
          A: input().series.A.map((point, index) => index ? { ...point, close: "105", low: "100" } : point),
          B: input().series.B.map((point, index) => index ? { ...point, close: "105", low: "100" } : point),
        },
      }),
      {},
    );
    expect(plan.targets).toEqual([{ instrumentId: "A", quantity: 100 }]);
    expect(plan.candidates[0]?.instrumentId).toBe("A");
  });

  it("lets a completed-close exit override daily rebalance", () => {
    const plan = evaluateMethod(
      method("日涨幅轮动"),
      input({
        holdings: { A: 100, B: 100 },
        series: { ...input().series, B: input().series.B.map((point, index) => index ? { ...point, close: "104" } : point) },
      }),
      { A: "120", B: "100" },
    );
    expect(plan.targets).toEqual([{ instrumentId: "B", quantity: 100 }]);
    expect(plan.candidates.find((candidate) => candidate.instrumentId === "A")?.reason).toContain("收盘止损");
  });

  it("preserves a suspended holding instead of selling it for missing execution data", () => {
    const series = input().series;
    const suspended = { ...series.A.at(-1)!, suspended: true } as unknown as StrategyPoint;
    series.A = series.A.slice(0, -1).concat(suspended);
    const plan = evaluateMethod(method("日涨幅轮动"), input({ series, holdings: { A: 100 } }), {});
    expect(plan.targets).toEqual([{ instrumentId: "A", quantity: 100 }]);
  });

  it("holds an initialized position until an exit, while blocking incompatible packages", () => {
    expect(evaluateMethod(method("初选持有"), input({ holdings: { A: 100 } }), { A: "100" }).targets).toBeNull();
    const custom = structuredClone(method("日涨幅轮动"));
    custom.source = "我的策略";
    custom.quantity = 200;
    custom.slots.screen.value = 4;
    expect(evaluateMethod(custom, input(), {}).targets).toEqual([{ instrumentId: "A", quantity: 200 }]);
    const incompatible = structuredClone(method("初选持有"));
    incompatible.packages.entry = { ...incompatible.packages.entry, compatibility: "other-v1" };
    expect(() => evaluateMethod(incompatible, input(), {})).toThrow(/compatibility/);
  });
});
