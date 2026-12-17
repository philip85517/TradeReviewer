import { expect, it } from "vitest";
import type { HoldingQuote } from "../../lib/trades/library";
import type { LibraryPerformanceOpenGroup } from "../../lib/reviews/library-performance";
import { completedClosingDates, holdingValuation } from "./holding-valuation";

const gold: HoldingQuote = {
  instrumentId: "CN-SH:990141", market: "CN-SH", tradingDate: "2026-06-10", close: "3.217", provider: "tencent",
};
function group(...holdingQuotes: HoldingQuote[]): LibraryPerformanceOpenGroup {
  return {
    key: "live||CNY", tradeNature: "live", simulationRunId: null, currency: "CNY",
    count: holdingQuotes.length, unavailable: 0, withUnrealizedPnl: holdingQuotes.length,
    unrealizedPnl: "-18420.75", holdingQuotes,
  };
}

it("marks the same close as historical only when the next local market day closes", () => {
  const before = completedClosingDates(new Date("2026-06-11T06:59:00Z"));
  const after = completedClosingDates(new Date("2026-06-11T07:00:00Z"));
  expect(holdingValuation([group(gold)], before)).toMatchObject({ label: "2026-06-10 收盘 · 未扣费", warning: null });
  expect(holdingValuation([group(gold)], after)).toMatchObject({ label: "2026-06-10 收盘参考 · 未扣费", warning: "现价待更新" });
  expect(holdingValuation([group({ ...gold, tradingDate: "2026-06-11" })], before)?.warning).toBe("估值日期待核实");
});

it("does not turn a mixed or incomplete group into a single dated price", () => {
  const dates = new Map([["CN-SH", "2026-06-10"]]);
  const mixed = group(gold, { ...gold, instrumentId: "CN-SH:990142", tradingDate: "2026-05-20" });
  expect(holdingValuation([mixed], dates)).toEqual({
    label: "2026-05-20 至 2026-06-10 · 不同收盘日参考 · 未扣费", warning: "现价待更新", quote: null,
  });
  expect(holdingValuation([{ ...mixed, holdingQuotes: [gold] }], dates)?.quote).toBeNull();
  expect(holdingValuation([{ ...mixed, unrealizedPnl: null }], dates)).toBeNull();
  expect(holdingValuation([{ ...mixed, tradeNature: "simulation" }], dates)).toBeNull();
});
