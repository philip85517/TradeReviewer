import { describe, expect, it } from "vitest";
import { packageKinds } from "../contracts/strategy-catalog";
import { builtInMethods, rulePackages } from "./catalog-packages";

const latest = (kind: (typeof packageKinds)[number], id: string) =>
  rulePackages.find((pkg) => pkg.kind === kind && pkg.id === id && pkg.version === "1.0");

describe("sample-v1 catalog packages", () => {
  it("declares the six independent screen parameters", () => {
    const screens = rulePackages.filter((pkg) => pkg.kind === "screen" && pkg.version === "1.0");
    expect(screens.map((pkg) => pkg.id)).toEqual([
      "price-min",
      "price-max",
      "return-min",
      "return-max",
      "drawdown-max",
      "rebound-min",
    ]);
    expect(new Set(screens.map((pkg) => pkg.parameter)).size).toBe(6);
    expect(screens.every((pkg) => pkg.presets.默认 !== undefined && Object.keys(pkg.presets).length === 2)).toBe(true);
  });

  it("keeps the boundary formulas and execution semantics explicit", () => {
    expect(latest("screen", "price-min")?.semantics).toContain("close >= threshold");
    expect(latest("screen", "price-max")?.semantics).toContain("close <= threshold");
    expect(latest("screen", "return-min")?.semantics).toContain("dailyReturn >= threshold");
    expect(latest("screen", "return-max")?.semantics).toContain("dailyReturn <= threshold");
    expect(latest("screen", "drawdown-max")?.semantics).toContain("(1 - close / prevClose)");
    expect(latest("screen", "rebound-min")?.semantics).toContain("(close / low - 1)");

    expect(latest("entry", "strict-return")?.semantics).toContain("dailyReturn > threshold");
    expect(latest("entry", "strict-return")?.semantics).toContain("threshold >= 0%");
    expect(latest("entry", "inclusive-return")?.semantics).toContain("dailyReturn >= threshold");
    expect(latest("exit", "stop-loss")?.semantics).toContain("lossPercent >= threshold");
    expect(latest("exit", "stop-loss")?.semantics).toContain("不看盘中 low");
    expect(latest("exit", "take-profit")?.semantics).toContain("profitPercent >= threshold");
    expect(latest("exit", "take-profit")?.semantics).toContain("不看盘中 high");
  });

  it("uses only sample-v1 metadata and keeps one historical version per kind", () => {
    expect(rulePackages.every((pkg) =>
      pkg.compatibility === "sample-v1" &&
      pkg.market === "CN-SH" &&
      pkg.source === "内置样本" &&
      pkg.publishedAt === "2026-12-26" &&
      pkg.firstDevelopedAt === "2026-12-26" &&
      pkg.importedAt === null,
    )).toBe(true);

    expect(rulePackages.filter((pkg) => pkg.version === "0.9").map((pkg) => pkg.kind)).toEqual([
      "screen",
      "entry",
      "exit",
    ]);

    for (const id of new Set(rulePackages.map((pkg) => pkg.id))) {
      const versions = rulePackages.filter((pkg) => pkg.id === id).map((pkg) => pkg.version);
      expect(versions).toEqual([...versions].sort((a, b) => Number.parseFloat(b) - Number.parseFloat(a)));
    }
  });

  it("provides three complete contrasting methods with aligned slots", () => {
    expect(builtInMethods.map((method) => method.name)).toEqual(["日涨幅轮动", "强势突破", "初选持有"]);
    expect(builtInMethods).toHaveLength(3);

    for (const method of builtInMethods) {
      expect(method.quantity).toBe(100);
      expect(method.source).toBe("内置样本");
      expect(Object.keys(method.packages).sort()).toEqual(["entry", "exit", "screen"]);
      for (const kind of packageKinds) {
        const pkg = method.packages[kind];
        const slot = method.slots[kind];
        expect(pkg.version).toBe("1.0");
        expect(slot).toMatchObject({ id: pkg.id, version: pkg.version });
        expect(pkg.presets[slot.preset]).toBe(slot.value);
      }
    }

    expect(builtInMethods.map((method) => method.rebalance)).toEqual(["daily", "daily", "hold"]);
    expect(builtInMethods.every((method) => method.experiments === null)).toBe(true);
  });
});
