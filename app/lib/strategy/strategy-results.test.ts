import { expect, it } from "vitest";
import type { ReplayDay } from "../contracts/strategy-replay";
import {
  executeResearchDay,
  initialBook,
  type ExecutionModel,
  type ResearchQuote,
} from "./research-execution";
import { buildStrategyResults } from "./strategy-results";

const free: ExecutionModel = {
  market: "CN-SH",
  currency: "CNY",
  version: "sample-v1",
  feeRate: "0",
  slippage: "0",
  sellTaxRate: "0",
};
const quote = (instrumentId: string, open: string, close: string): ResearchQuote => ({
  instrumentId,
  open,
  close,
  lot: 1,
  maxVolume: 100,
  actions: [],
  status: "trading",
});
type Targets = ReplayDay["plan"]["targets"];

function replay(targets: Targets, model = free) {
  const days: ReplayDay[] = [];
  function append(quotes: ResearchQuote[], next: Targets = null) {
    const revision = days.length;
    const date = "2024-06-1" + (revision + 4);
    const prior = days[revision - 1];
    const book = prior
      ? executeResearchDay(prior.book, prior.plan.targets, quotes, model)
      : initialBook("100");
    days.push({
      revision,
      date,
      at: date + "T15:00:00+08:00",
      executionThrough: revision ? date : null,
      book,
      plan: { targets: next, candidates: [], state: {} },
    });
  }
  append([], targets);
  return { days, append };
}

it("uses prior equity for one-way turnover, historical peaks, and a new close for interval attribution", () => {
  const { days, append } = replay([
    { instrumentId: "A", weight: "0.12" },
    { instrumentId: "B", quantity: 1 },
  ]);
  append([quote("A", "12", "25"), quote("B", "8", "5")]);
  append([quote("A", "25", "14"), quote("B", "5", "5")]);
  append([quote("A", "14", "23"), quote("B", "5", "5")]);
  const result = buildStrategyResults(days);
  expect(result.days.map((d) => d.netAsset)).toEqual(["100", "110", "99", "108"]);
  expect(result).toMatchObject({
    returnPct: "8",
    maxDrawdownPct: "-10",
    turnoverPct: "10",
    winRatePct: null,
    pnl: "8",
    realized: "0",
    unrealized: "8",
    rebalanceCount: 1,
    fillCount: 2,
    contributions: [
      { instrumentId: "A", net: "11" },
      { instrumentId: "B", net: "-3" },
    ],
  });
  expect(result.days[1].weights[0].targetPct).toBe("12");
  expect(result.days[1].weights[1].targetPct).toBeNull();
  expect(result.days[2].drawdownPct).toBe("-10");
  const partial = buildStrategyResults(days, 2);
  expect(partial).toMatchObject({
    baseAsset: "99",
    baseUnrealized: "-1",
    pnl: "9",
    turnoverPct: "0",
    fillCount: 0,
    contributions: [{ net: "9" }, { net: "0" }],
  });
  expect(partial.days[0]).toMatchObject({ nav: "0.99", returnPct: "0", marketValue: "19" });
});

it("tracks a single round across a split and partial sales, keeping dividends and embedded slippage separate", () => {
  const { days, append } = replay([{ instrumentId: "A", quantity: 2 }], {
    ...free,
    feeRate: "0.01",
    sellTaxRate: "0.02",
    slippage: "0.1",
  });
  append([quote("A", "10", "12")], [{ instrumentId: "A", quantity: 2 }]);
  append(
    [
      {
        ...quote("A", "9", "8"),
        actions: [
          { type: "split", factor: 2 },
          { type: "dividend", amount: "0.5", eligibleQuantity: 2 },
        ],
      },
    ],
    [],
  );
  expect(buildStrategyResults(days)).toMatchObject({
    closedRounds: 0,
    winRatePct: null,
    realized: "4.604",
    unrealized: "4.89",
    pnl: "10.494",
  });
  append([quote("A", "10", "10")]);
  expect(buildStrategyResults(days)).toMatchObject({
    closedRounds: 1,
    winRatePct: "100",
    closedPnl: "10.954",
    realized: "10.954",
    unrealized: "0",
    fees: "1.246",
    slippage: "5.8",
    cashContribution: "1",
    pnl: "11.954",
    contributions: [{ gross: "12.2", fees: "1.246", net: "10.954", pct: "10.954" }],
  });
  expect(buildStrategyResults(days, 2)).toMatchObject({
    pnl: "1.46",
    baseUnrealized: "4.89",
    realized: "6.35",
    closedPnl: "10.954",
    cashContribution: "0",
    fees: "0.54",
    slippage: "2",
    contributions: [{ net: "1.46" }],
  });
});

it("keeps missing marks distinct from real zero and does not borrow future prices", () => {
  const { days, append } = replay([{ instrumentId: "A", quantity: 1 }]);
  append([quote("A", "10", "10")]);
  const bars = {
    A: [{ date: days[1].date, open: "10", high: "10", low: "10", close: "10", weekEnd: false }],
  };
  expect(buildStrategyResults(days, 0, bars).days[1]).toMatchObject({
    cashPct: "90",
    positionPct: "10",
    weights: [{ actualPct: "10", targetPct: null, deviationPct: null }],
  });
  const expanded = buildStrategyResults(days, 0, {
    A: [{ ...bars.A[0], date: days[0].date, close: "8" }, ...bars.A],
    B: bars.A,
    future: [{ ...bars.A[0], date: "2025-01-01" }],
  });
  expect(expanded.days[1].weights).toMatchObject([
    { instrumentId: "A", targetPct: "8", actualPct: "10", deviationPct: "2" },
    { instrumentId: "B", targetPct: "0", actualPct: "0", deviationPct: "0" },
  ]);
  expect(expanded.contributions.map((c) => c.net)).toEqual(["0", "0"]);
  delete days[1].book.holdings.A.mark;
  const result = buildStrategyResults(days);
  expect(result.days[1]).toMatchObject({ netAsset: null, marketValue: null, cashPct: null, nav: null });
  expect(result).toMatchObject({
    pnl: null,
    unrealized: null,
    returnPct: null,
    maxDrawdownPct: null,
    contributions: [{ net: null }],
  });
});
