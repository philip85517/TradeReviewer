import { expect, it } from "vitest";
import type { TradeEpisodeMetrics } from "./episode-metrics";
import { buildTradeEpisodes } from "./episodes";
import type { DailyCandleRecord } from "../market/contracts";
import { prepareLibraryAssessment, summarizeLibraryAssessments, summarizeLibraryPerformance } from "../reviews/library-performance";
import { buildInstrumentTradeSummaries } from "./instruments";
import { buildTradeLibraryEntries, markIndexedHolding, prepareIndexedHolding } from "./library";
import type { TradeExecution } from "./types";

const instrument = { id: "US:SNDK", market: "US", symbol: "SNDK", name: "闪迪", currency: "USD" };
function fill(day: string, side: TradeExecution["side"], quantity: string, price: string): TradeExecution {
  return {
    id: day, instrument, accountId: "A", accountLabel: "A", executedAt: day + "T16:00:00Z",
    side, quantity, price, fee: "1", source: { platform: "fixture", row: 1, tradingNature: "live" },
  };
}
const candle: DailyCandleRecord = {
  instrumentId: instrument.id, tradingDate: "2026-11-20", currency: "USD", adjustmentMode: "raw",
  open: "15", high: "15", low: "15", close: "15", volume: "1", provider: "tencent",
  providerSymbol: "SNDK", fetchedAt: "2026-11-21T00:00:00Z",
};

const splitNote = "拆股推算：1 拆 8，2026-11-20 日收按原回合单位换算；余仓毛浮盈不含费用";
function holdingQuote(close: string) {
  return { instrumentId: instrument.id, market: "US", tradingDate: "2026-11-20", provider: "tencent", close };
}

// Small examples checked against independent calculations. Display rows now
// also retain the raw close, while serialized assessments carry amounts only.
function rows(fills: TradeExecution[], metrics: TradeEpisodeMetrics[], mark?: DailyCandleRecord) {
  const entries = buildTradeLibraryEntries(buildInstrumentTradeSummaries(fills), {
    [instrument.id]: mark ? [mark] : [],
  }, {});
  const reversal = metrics.length === 2;
  const episodes = buildTradeEpisodes(fills).reverse().map((episode, index) => ({
    episode, metrics: metrics[index], reviewStatus: "pending", confirmedTagIds: [], tagDictionaryVersion: 1, rMultiple: null,
    ...(episode.status === "open" && metrics[index].unrealizedPnl !== null && mark
      ? { valuationNote: splitNote, holdingQuote: holdingQuote(mark.close) } : {}),
  }));
  expect(episodes).toHaveLength(metrics.length);
  expect(entries).toEqual([{
    scopeKey: "live", tradeNature: "live", groupId: "US:SNDK|live", tradingLabel: "实盘", instrument,
    executions: fills, episodes, accountCount: 1, tradeCount: fills.length, episodeCount: metrics.length,
    firstTradeAt: fills[0].executedAt, lastTradeAt: fills[fills.length - 1].executedAt,
    status: metrics[0].soldQuantity === "2" ? "closed" : "open",
    netPnl: reversal ? "98" : metrics[0].netPnl,
    returnPercent: reversal ? "28.823529411764705882" : metrics[0].returnPercent,
    reviewedEpisodeCount: 0, confirmedTagIds: [], cumulativeR: null,
    ...(mark ? { latestQuote: { price: mark.close, currency: mark.currency, quoteDate: mark.tradingDate,
      fetchedAt: mark.fetchedAt, provider: mark.provider, status: "not-requested" } } : {}),
  }]);
  return entries.flatMap(entry => entry.episodes.map(item => ({ entry, item })));
}

function wire<T>(input: T): T {
  const serialized = JSON.stringify(input);
  expect(serialized).not.toMatch(/"(row|executions|source|positionEvents)":/);
  return JSON.parse(serialized);
}

// Both samples have one open position. The reversal adds one profitable
// close and one excluded close. Only that profit is eligible for conversion.
function expectedSummary(unrealizedPnl: string | null, reversal = false, fx = false, target = "CNY", close?: string) {
  const total = reversal ? 3 : 1;
  const trusted = reversal ? 1 : 0;
  const converted = fx ? trusted : 0;
  const scope = { tradeNature: "live", simulationRunId: null };
  const usd = { ...scope, currency: "USD", key: "live||USD" };
  const open = { count: 1, unrealizedPnl, withUnrealizedPnl: unrealizedPnl === null ? 0 : 1,
    unavailable: unrealizedPnl === null ? 1 : 0 };
  function group(currency: string) {
    const raw = currency === "USD";
    const wins = raw ? trusted : converted;
    const missingFx = reversal && !raw && !fx;
    const reasons = { open: 1, ...(reversal ? { "unknown-fees": 1 } : {}), ...(missingFx ? { "missing-fx": 1 } : {}) };
    const net = !wins ? null : raw ? "78.333333333333333333" : currency === "CNY" ? "548.33333333333333333" : "609.25925925925925926";
    const unavailable = wins ? "无亏损样本" : "无盈利样本";
    return {
      ...(raw ? usd : { ...scope, key: "live|", currency, sourceCurrencies: ["USD"] }),
      sampleCount: total, closedCount: total - 1, openCount: 1, netPnl: net, returnSampleNetPnl: net,
      grossExposure: !wins ? null : raw ? "200" : currency === "CNY" ? "1400" : "1555.5555555555555556",
      weightedReturn: !wins ? null : raw ? "39.166666666666666667" : "39.166666666666666666",
      netPnlSampleCount: wins, returnSampleCount: wins, wins, losses: 0, breakEven: 0,
      winRate: wins ? { wins: 1, denominator: 1 } : null, grossProfit: net, grossLoss: wins ? "0" : null,
      averageWin: net, averageLoss: null, payoff: null, payoffReason: unavailable + "，无法计算盈亏比",
      profitFactor: null, profitFactorReason: unavailable + "，无法计算利润因子",
      excludedCount: total - wins, exclusionReasons: reasons, returnExcludedCount: total - wins, returnExclusionReasons: reasons,
    };
  }
  const availability = { scopeCount: 1, available: converted === 1, reason: converted ? null : reversal ? "missing-fx" : "no-trusted-closed" };
  return {
    sample: { total, closed: total - 1, open: 1, trustedClosed: trusted, returnEligible: trusted,
      cnyNetPnlEligible: converted, cnyReturnEligible: converted, excluded: total - trusted, returnExcluded: total - trusted },
    rawCurrencyGroups: [group("USD")], comparableGroups: [group("CNY")],
    cny: { ...group("CNY"), ...availability }, target: { ...group(target), ...availability },
    open: { ...open, groups: [{ ...usd, ...open, ...(close ? { holdingQuotes: [holdingQuote(close)] } : {}) }] },
  };
}

const unmarked = { netPnl: null, returnPercent: null, unrealizedPnl: null, holdingMilliseconds: null };

it("keeps realized and open PnL separate after partial sale, split, repricing and withdrawal", () => {
  const fills = [fill("2026-11-16", "buy", "3", "100"), fill("2026-11-17", "sell", "1", "110")];
  const base = { ...unmarked, buyCount: 1, sellCount: 1, boughtQuantity: "3", soldQuantity: "1",
    grossExposure: "300", fees: "2", realizedPnl: "10" };
  const row = rows(fills, [base])[0];
  const holding = wire(prepareIndexedHolding(row.item.episode));
  const assessment = wire(prepareLibraryAssessment(row));
  // Two remaining shares at 8 times the new close, plus 10 realized less 2 fees.
  for (const [quote, metrics] of [
    [candle, { ...base, unrealizedPnl: "40", netPnl: "48", returnPercent: "16" }],
    [{ ...candle, close: "16" }, { ...base, unrealizedPnl: "56", netPnl: "64", returnPercent: "21.333333333333333333" }],
    [{ ...candle, currency: "HKD" }, base], [{ ...candle, tradingDate: "2026-11-16" }, base], [undefined, base],
  ] as const) {
    const result = markIndexedHolding(holding, quote);
    const full = rows(fills, [metrics], quote);
    expect(result).toEqual({ metrics, ...(metrics.unrealizedPnl === null ? {} : { valuationNote: splitNote }) });
    expect(summarizeLibraryAssessments([{ ...assessment, unrealizedPnl: result.metrics.unrealizedPnl }]))
      .toEqual(expectedSummary(metrics.unrealizedPnl));
    expect(summarizeLibraryPerformance(full)).toEqual(expectedSummary(metrics.unrealizedPnl, false, false, "CNY",
      metrics.unrealizedPnl === null ? undefined : quote?.close));
  }
});

it("rejects mixed split units, later source dates and missing fees without a stale note", () => {
  const before = fill("2026-11-18", "buy", "1", "100");
  const after = fill("2026-11-20", "buy", "1", "10");
  const base = { ...unmarked, buyCount: 1, sellCount: 0, boughtQuantity: "1", soldQuantity: "0",
    grossExposure: "100", fees: "1", realizedPnl: "0" };
  const cases: [TradeExecution[], TradeEpisodeMetrics][] = [
    [[before, after], { ...base, buyCount: 2, boughtQuantity: "2", grossExposure: "110", fees: "2" }],
    [[{ ...before, source: { ...before.source, tradingDate: "2026-11-21" } }], base],
    [[{ ...before, source: { ...before.source, feeStatus: "unknown" } }], { ...base, pnlAvailable: false }],
  ];
  for (const [fills, metrics] of cases) {
    const row = rows(fills, [metrics], candle)[0];
    expect(markIndexedHolding(wire(prepareIndexedHolding(row.item.episode)), candle)).toEqual({ metrics });
  }
});

it("preserves short reversal, exclusions, FX conversion and return coverage after JSON", () => {
  const buy = fill("2026-11-16", "buy", "2", "100");
  const sell = fill("2026-11-17", "sell", "3", "140");
  // The sale closes two long shares (2/3 fee) and shorts one (1/3 fee).
  const short = { buyCount: 0, sellCount: 1, boughtQuantity: "0", soldQuantity: "1", grossExposure: "140",
    fees: "0.33333333333333333333", realizedPnl: "0", unrealizedPnl: "20", netPnl: "19.666666666666666667",
    returnPercent: "14.047619047619047619", holdingMilliseconds: null };
  const long = { buyCount: 1, sellCount: 1, boughtQuantity: "2", soldQuantity: "2", grossExposure: "200",
    fees: "1.6666666666666666667", realizedPnl: "80", unrealizedPnl: "0", netPnl: "78.333333333333333333",
    returnPercent: "39.166666666666666667", holdingMilliseconds: 86400000 };
  const reversal = rows([buy, sell], [short, long], candle);
  expect(reversal[0].item.episode.direction).toBe("short");
  expect(markIndexedHolding(wire(prepareIndexedHolding(reversal[0].item.episode)), candle))
    .toEqual({ metrics: short, valuationNote: splitNote });
  const excluded = rows([{ ...buy, source: { ...buy.source, feeStatus: "unknown" } }, { ...sell, quantity: "2" }],
    [{ ...long, ...unmarked, pnlAvailable: false, fees: "2", realizedPnl: "0" }]);
  const all = [...reversal, ...excluded];
  const records = wire(all.map(prepareLibraryAssessment));
  expect(records[2].closedPnlReason).toBe("unknown-fees");
  const fx = { id: "fx", baseCurrency: "CNY", asOf: "2026-11-20", source: "bank", status: "complete",
    rates: { "USD/CNY": "7", "HKD/CNY": "0.9" } } as const;
  for (const snapshot of [undefined, fx]) for (const currency of ["CNY", "HKD"] as const) {
    expect(summarizeLibraryAssessments(records, snapshot, currency)).toEqual(expectedSummary("20", true, !!snapshot, currency));
    expect(summarizeLibraryPerformance(all, snapshot, currency)).toEqual(expectedSummary("20", true, !!snapshot, currency, "15"));
  }
});
