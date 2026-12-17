import { describe, expect, it } from "vitest";

import type { DailyCandleRecord } from "../market/contracts";
import { buildInstrumentTradeSummaries } from "../trades/instruments";
import { buildTradeLibraryEntries, buildTradeLibraryInstrumentFacts, projectTradeLibraryInstrument } from "../trades/library";
import type { TradeExecution } from "../trades/types";
import { buildCachedTradeLibraryEntries } from "./trade-library-entry-cache";
import { createScopedRecallEvidencePublication } from "../recall/evidence-publication";
import { prepareLibraryAssessment, summarizeLibraryPerformance } from "./library-performance";
function execution(id: string, instrument: TradeExecution["instrument"]): TradeExecution {
  return {
    id,
    instrument,
    accountId: "account-1",
    accountLabel: "测试账户",
    source: { platform: "fixture", row: 1, tradingNature: "live" },
    side: "buy",
    executedAt: "2026-01-02T14:30:00.000Z",
    quantity: "1",
    price: "10",
    fee: "0",
  };
}

describe("trade library entry cache", () => {
  it("keeps the actual raw holding candle on live open performance groups", () => {
    const instrument = { id: "US:AAA", symbol: "AAA", name: "AAA", market: "US", currency: "USD" } as const;
    const summary = buildInstrumentTradeSummaries([execution("buy", instrument)])[0]!;
    const holding: DailyCandleRecord = { instrumentId: instrument.id, tradingDate: "2026-01-03", open: "12", high: "12", low: "12", close: "12", volume: "1", currency: "USD", provider: "yahoo", providerSymbol: "AAA", adjustmentMode: "raw", fetchedAt: "old" };
    const wrongCurrency = { ...holding, tradingDate: "2026-01-05", currency: "HKD", close: "17" };
    const entry = buildTradeLibraryEntries([summary], { [instrument.id]: [holding, wrongCurrency] }, {})[0]!;
    expect(entry.latestQuote?.quoteDate).toBe("2026-01-05");
    expect(prepareLibraryAssessment({ entry, item: entry.episodes[0]! })).not.toHaveProperty("holdingQuote");
    const result = summarizeLibraryPerformance([{ entry, item: entry.episodes[0]! }]);
    expect(result.open.groups[0]?.holdingQuotes).toEqual([{
      instrumentId: instrument.id,
      market: instrument.market,
      tradingDate: holding.tradingDate,
      close: holding.close,
      provider: holding.provider,
    }]);
    const removed = buildTradeLibraryEntries([summary], { [instrument.id]: [wrongCurrency] }, {})[0]!;
    const open = summarizeLibraryPerformance([{ entry: removed, item: removed.episodes[0]! }]).open;
    expect(open.unrealizedPnl).toBeNull();
    expect(open.groups[0].holdingQuotes).toBeUndefined();
  });

  it("selects compatibility market once and skips publication proof on a stable hit", () => {
    const instrument = { id: "US:AAA", symbol: "AAA", name: "AAA", market: "US", currency: "USD" } as const;
    const summaries = buildInstrumentTradeSummaries([execution("buy", instrument)]);
    const candle: DailyCandleRecord = { instrumentId: instrument.id, tradingDate: "2026-01-03", open: "12", high: "12", low: "12", close: "12", volume: "1", currency: "USD", provider: "yahoo", providerSymbol: "AAA", adjustmentMode: "raw", fetchedAt: "old" };
    let scans = 0;
    const candles = [candle];
    candles[Symbol.iterator] = function () { scans++; return Array.prototype[Symbol.iterator].call(this); };
    const daily = { [instrument.id]: candles };
    const reviews = {};
    const recalls = {};
    const first = buildCachedTradeLibraryEntries(undefined, summaries, daily, {}, reviews, recalls);
    expect(scans).toBe(2);
    const publication = { get summaries() { throw new Error("stable hit must not read proof"); } } as unknown as ReturnType<typeof createScopedRecallEvidencePublication>;
    const second = buildCachedTradeLibraryEntries(first.cache, summaries, daily, {}, reviews, recalls, publication);
    expect(second.entries).toBe(first.entries);
    expect(scans).toBe(2);
  });
  it("reprojects current reviews while reusing proven immutable episode facts", () => {
    const instrument = { id: "US:AAA", symbol: "AAA", name: "AAA", market: "US", currency: "USD" } as const;
    const buy = { ...execution("buy", instrument), quantity: "2" };
    const sell = { ...execution("sell", instrument), side: "sell" as const, quantity: "2", price: "12", executedAt: "2026-01-03T14:30:00.000Z" };
    const publication = createScopedRecallEvidencePublication({ effectiveExecutions: [buy, sell], evidenceEpisodes: [], tokens: [] });
    const reviews = {};
    const recalls = {};
    const first = buildCachedTradeLibraryEntries(undefined, publication.summaries, {}, {}, reviews, recalls, publication);
    const episode = first.entries[0].episodes[0];
    expect(first.entries[0].netPnl).toBe("4");
    const review = { version: 1 as const, episodeId: episode.episode.id, instrumentId: instrument.id, updatedAt: "2026-01-04", plan: { thesis: "", expectedPath: "", invalidationCondition: "", targetRange: "", plannedRiskAmount: "2", confidence: null }, review: { decisionQuality: null, executionQuality: null, riskManagement: "", psychology: "", reusableRule: "", completed: true }, confirmedTagIds: ["x", "y"] };
    const pending = { [episode.episode.id]: { episodeId: episode.episode.id, status: "in-progress" as const, updatedAt: "2026-01-04", text: "", snapshotCount: 0 } };
    const second = buildCachedTradeLibraryEntries(first.cache, publication.summaries, {}, {}, { [episode.episode.id]: review }, pending, publication);
    expect(second.entries[0].episodes[0].metrics).toBe(episode.metrics);
    expect(second.entries[0].cumulativeR).toBe("2");
    expect(second.entries[0].reviewedEpisodeCount).toBe(0);
    review.plan.plannedRiskAmount = "4";
    review.confirmedTagIds = ["y"];
    const third = buildCachedTradeLibraryEntries(second.cache, publication.summaries, {}, {}, second.cache.reviewsByEpisode, { [episode.episode.id]: { episodeId: "wrong", status: "in-progress", updatedAt: "", text: "", snapshotCount: 0 } }, publication);
    expect(third.entries[0].cumulativeR).toBe("1");
    expect(third.entries[0].confirmedTagIds).toEqual(["y"]);
    expect(third.entries[0].reviewedEpisodeCount).toBe(1);
    expect(third.entries[0].episodes[0].recallReview).toBeUndefined();
    const fourth = buildCachedTradeLibraryEntries(third.cache, publication.summaries, {}, {}, {}, {}, publication);
    expect(fourth.entries[0].cumulativeR).toBeNull();
    expect(fourth.entries[0].reviewedEpisodeCount).toBe(0);
    expect(fourth.entries).toEqual(buildTradeLibraryEntries(publication.summaries, {}, {}));
  });

  it("reobserves mutable market data and rebuilds when the holding mark changes", () => {
    const instrument = { id: "US:AAA", symbol: "AAA", name: "AAA", market: "US", currency: "USD" } as const;
    const publication = createScopedRecallEvidencePublication({ effectiveExecutions: [execution("buy", instrument)], evidenceEpisodes: [], tokens: [] });
    const mark: DailyCandleRecord = { instrumentId: instrument.id, tradingDate: "2026-01-03", open: "12", high: "12", low: "12", close: "12", volume: "1", currency: "USD", provider: "yahoo", providerSymbol: "AAA", adjustmentMode: "raw", fetchedAt: "old" };
    const quote: DailyCandleRecord = { ...mark, close: "15", currency: "CNY" };
    const candles = { [instrument.id]: [mark, quote] };
    const first = buildCachedTradeLibraryEntries(undefined, publication.summaries, candles, {}, {}, {}, publication);
    expect(first.entries[0].netPnl).toBe("2");
    expect(first.entries[0].latestQuote?.price).toBe("15");
    mark.close = "13";
    const second = buildCachedTradeLibraryEntries(first.cache, publication.summaries, candles, {}, {}, {}, publication);
    expect(second.entries[0].netPnl).toBe("3");
    expect(second.entries[0].latestQuote?.price).toBe("15");
    quote.fetchedAt = "new";
    const third = buildCachedTradeLibraryEntries(second.cache, publication.summaries, candles, {}, {}, {}, publication);
    expect(third.entries[0].latestQuote?.fetchedAt).toBe("new");
    expect(third.entries[0].episodes[0].metrics).toBe(second.entries[0].episodes[0].metrics);
    expect(third.entries).toEqual(buildTradeLibraryEntries(publication.summaries, candles, {}));
  });

  it("reobserves mutable candle dates and same-date order on invalidation", () => {
    const instrument = { id: "US:AAA", symbol: "AAA", name: "AAA", market: "US", currency: "USD" } as const;
    const publication = createScopedRecallEvidencePublication({ effectiveExecutions: [execution("buy", instrument)], evidenceEpisodes: [], tokens: [] });
    const firstCandle: DailyCandleRecord = { instrumentId: instrument.id, tradingDate: "2026-01-03", open: "12", high: "12", low: "12", close: "12", volume: "1", currency: "USD", provider: "yahoo", providerSymbol: "AAA", adjustmentMode: "raw", fetchedAt: "old" };
    const candles = [firstCandle];
    const reviews = {}, recalls = {};
    const call = (previous?: ReturnType<typeof buildCachedTradeLibraryEntries>["cache"]) => buildCachedTradeLibraryEntries(previous, publication.summaries, { [instrument.id]: candles }, {}, reviews, { ...recalls }, publication);
    const first = call();
    expect(first.entries[0].netPnl).toBe("2");
    firstCandle.tradingDate = "2026-01-01";
    const dated = call(first.cache);
    expect(dated.entries[0].netPnl).toBeNull();
    expect(dated.entries).toEqual(buildTradeLibraryEntries(publication.summaries, { [instrument.id]: candles }, {}));
    firstCandle.tradingDate = "2026-01-03";
    candles.push({ ...firstCandle, close: "13" });
    const ordered = call(dated.cache);
    expect(ordered.entries[0].netPnl).toBe("3");
    candles.reverse();
    const reversed = call(ordered.cache);
    expect(reversed.entries[0].netPnl).toBe("2");
    expect(reversed.entries[0].latestQuote?.price).toBe("12");
    expect(reversed.entries).toEqual(buildTradeLibraryEntries(publication.summaries, { [instrument.id]: candles }, {}));
  });

  it("reuses closed facts and revalues only open facts on market misses", () => {
    const instrument = { id: "US:AAA", symbol: "AAA", name: "AAA", market: "US", currency: "USD" } as const;
    const buy = { ...execution("buy", instrument), quantity: "2" };
    const sell = { ...execution("sell", instrument), side: "sell" as const, quantity: "2", price: "12", executedAt: "2026-01-03T14:30:00.000Z" };
    const open = { ...execution("open", instrument), executedAt: "2026-01-04T14:30:00.000Z" };
    const publication = createScopedRecallEvidencePublication({ effectiveExecutions: [buy, sell, open], evidenceEpisodes: [], tokens: [] });
    const mark: DailyCandleRecord = { instrumentId: instrument.id, tradingDate: "2026-01-05", open: "12", high: "12", low: "12", close: "12", volume: "1", currency: "USD", provider: "yahoo", providerSymbol: "AAA", adjustmentMode: "raw", fetchedAt: "old" };
    const reviews = {}, recalls = {};
    const first = buildCachedTradeLibraryEntries(undefined, publication.summaries, { [instrument.id]: [mark] }, {}, reviews, recalls, publication);
    expect(first.entries[0].netPnl).toBe("6");
    const closed = first.entries[0].episodes.find(e => e.episode.status === "closed")!;
    const opened = first.entries[0].episodes.find(e => e.episode.status === "open")!;
    const same = buildCachedTradeLibraryEntries(first.cache, publication.summaries, { [instrument.id]: [{ ...mark, fetchedAt: "new", provider: "tencent" }] }, { [instrument.id]: "ready" }, reviews, recalls, publication);
    expect(same.entries[0].episodes.find(e => e.episode.status === "open")!.metrics).toBe(opened.metrics);
    expect(same.entries[0].latestQuote).toMatchObject({ fetchedAt: "new", provider: "tencent", status: "ready" });
    const changed = { ...mark, close: "13" };
    const next = buildCachedTradeLibraryEntries(same.cache, publication.summaries, { [instrument.id]: [changed] }, {}, reviews, recalls, publication);
    expect(next.entries[0].netPnl).toBe("7");
    expect(next.entries[0].episodes.find(e => e.episode.status === "closed")!.metrics).toBe(closed.metrics);
    expect(next.entries[0].episodes.find(e => e.episode.status === "closed")!.episode).toBe(closed.episode);
    expect(next.entries).toEqual(buildTradeLibraryEntries(publication.summaries, { [instrument.id]: [changed] }, {}));
    const missing = buildCachedTradeLibraryEntries(next.cache, publication.summaries, {}, {}, reviews, recalls, publication);
    expect(missing.entries[0].netPnl).toBeNull();
    expect(missing.entries).toEqual(buildTradeLibraryEntries(publication.summaries, {}, {}));
    const invalid = { ...mark, close: "invalid" };
    const invalidated = buildCachedTradeLibraryEntries(next.cache, publication.summaries, { [instrument.id]: [invalid] }, {}, reviews, recalls, publication);
    expect(invalidated.entries[0].netPnl).toBeNull();
    expect(invalidated.entries).toEqual(buildTradeLibraryEntries(publication.summaries, { [instrument.id]: [invalid] }, {}));
  });

  it("removes a stale split valuation note when the holding mark disappears", () => {
    const instrument = { id: "US:SNDK", symbol: "SNDK", name: "Synthetic Alpha", market: "US", currency: "USD" } as const;
    const buy = { ...execution("buy", instrument), executedAt: "2026-05-05T14:00:00Z", price: "24", quantity: "2" };
    const publication = createScopedRecallEvidencePublication({ effectiveExecutions: [buy], evidenceEpisodes: [], tokens: [] });
    const candle: DailyCandleRecord = { instrumentId: instrument.id, tradingDate: "2026-11-20", open: "4.25", high: "4.25", low: "4.25", close: "4.25", volume: "1", currency: "USD", provider: "yahoo", providerSymbol: "SNDK", adjustmentMode: "raw", fetchedAt: "now" };
    const reviews = {}, recalls = {};
    const first = buildCachedTradeLibraryEntries(undefined, publication.summaries, { [instrument.id]: [candle] }, {}, reviews, recalls, publication);
    expect(first.entries[0].episodes[0].valuationNote).toContain("拆股推算");
    const next = buildCachedTradeLibraryEntries(first.cache, publication.summaries, {}, {}, reviews, recalls, publication);
    expect(next.entries[0].episodes[0].valuationNote).toBeUndefined();
    expect(next.entries).toEqual(buildTradeLibraryEntries(publication.summaries, {}, {}));
  });

  it("rebuilds mutable executions and newly published same-id executions", () => {
    const instrument = { id: "US:AAA", symbol: "AAA", name: "AAA", market: "US", currency: "USD" } as const;
    const buy = { ...execution("buy", instrument), quantity: "2" };
    const sell = { ...execution("sell", instrument), side: "sell" as const, quantity: "2", price: "12", executedAt: "2026-01-03T14:30:00.000Z" };
    const summaries = buildInstrumentTradeSummaries([buy, sell]);
    const first = buildCachedTradeLibraryEntries(undefined, summaries, {}, {}, {}, {});
    expect(first.entries[0].netPnl).toBe("4");
    sell.fee = "1";
    const second = buildCachedTradeLibraryEntries(first.cache, summaries, {}, {}, {}, {});
    expect(second.entries[0].netPnl).toBe("3");
    const oldPublication = createScopedRecallEvidencePublication({ effectiveExecutions: [{ ...buy }, { ...sell, fee: "0" }], evidenceEpisodes: [], tokens: [] });
    const old = buildCachedTradeLibraryEntries(undefined, oldPublication.summaries, {}, {}, {}, {}, oldPublication);
    const newPublication = createScopedRecallEvidencePublication({ effectiveExecutions: [{ ...buy }, { ...sell }], evidenceEpisodes: [], tokens: [] });
    const next = buildCachedTradeLibraryEntries(old.cache, newPublication.summaries, {}, {}, {}, {}, newPublication);
    expect(next.entries[0].netPnl).toBe("3");
    expect(next.entries).toEqual(buildTradeLibraryEntries(newPublication.summaries, {}, {}));
  });

  it("projects duplicate episode IDs independently across scope occurrences", () => {
    const instrument = { id: "US:AAA", symbol: "AAA", name: "AAA", market: "US", currency: "USD" } as const;
    const buy = { ...execution("buy", instrument), quantity: "2" };
    const sell = { ...execution("sell", instrument), side: "sell" as const, quantity: "2", price: "12", executedAt: "2026-01-03T14:30:00.000Z" };
    const facts = buildTradeLibraryInstrumentFacts(buildInstrumentTradeSummaries([buy, sell])[0]);
    const original = facts[0];
    const id = original.episodes[0].episode.id;
    const duplicate = { ...original, scopeKey: "other", episodes: [{ ...original.episodes[0], metrics: { ...original.episodes[0].metrics, netPnl: "8" } }] };
    const review = { version: 1 as const, episodeId: id, instrumentId: instrument.id, updatedAt: "2026-01-04", plan: { thesis: "", expectedPath: "", invalidationCondition: "", targetRange: "", plannedRiskAmount: "2", confidence: null }, review: { decisionQuality: null, executionQuality: null, riskManagement: "", psychology: "", reusableRule: "", completed: true }, confirmedTagIds: ["x"] };
    const entries = projectTradeLibraryInstrument([original, duplicate], instrument, undefined, "not-requested", { [id]: review }, {});
    expect(entries.map(entry => entry.cumulativeR)).toEqual(["2", "4"]);
    expect(entries.map(entry => entry.reviewedEpisodeCount)).toEqual([1, 1]);
    expect(entries.map(entry => entry.confirmedTagIds)).toEqual([["x"], ["x"]]);
  });
  it("reuses entries for instruments whose daily input did not change", () => {
    const xpev = { id: "US:XPEV", symbol: "XPEV", name: "小鹏汽车", market: "US", currency: "USD" } as const;
    const msft = { id: "US:MSFT", symbol: "MSFT", name: "微软", market: "US", currency: "USD" } as const;
    const summaries = buildInstrumentTradeSummaries([execution("xpev-buy", xpev), execution("msft-buy", msft)]);
    const statuses = { "US:XPEV": "ready" as const, "US:MSFT": "ready" as const };
    const unchangedMsft: DailyCandleRecord[] = [];
    const reviews = {};
    const recallSummaries = {};
    const first = buildCachedTradeLibraryEntries(undefined, summaries, { "US:XPEV": [], "US:MSFT": unchangedMsft }, statuses, reviews, recallSummaries);
    const changedXpev = [{
      instrumentId: "US:XPEV",
      tradingDate: "2026-01-02",
      open: "10",
      high: "11",
      low: "9",
      close: "10.5",
      volume: "1",
      currency: "USD",
      provider: "yahoo" as const,
      providerSymbol: "XPEV",
      adjustmentMode: "raw" as const,
      fetchedAt: "2026-01-03T00:00:00.000Z",
    }];
    const second = buildCachedTradeLibraryEntries(first.cache, summaries, { "US:XPEV": changedXpev, "US:MSFT": unchangedMsft }, statuses, reviews, recallSummaries);
    expect(second.entries.find(entry => entry.instrument.id === "US:XPEV")).not.toBe(first.entries.find(entry => entry.instrument.id === "US:XPEV"));
    expect(second.entries.find(entry => entry.instrument.id === "US:MSFT")).toBe(first.entries.find(entry => entry.instrument.id === "US:MSFT"));
  });

  it("keeps the canonical library order while reusing per-instrument entries", () => {
    const early = { id: "US:AAA", symbol: "AAA", name: "早期标的", market: "US", currency: "USD" } as const;
    const late = { id: "US:BBB", symbol: "BBB", name: "晚期标的", market: "US", currency: "USD" } as const;
    const scoped = { id: "US:CCC", symbol: "CCC", name: "同日标的", market: "US", currency: "USD" } as const;
    const executions = [
      execution("early-buy", early),
      { ...execution("late-buy", late), executedAt: "2026-01-03T14:30:00.000Z" },
      {
        ...execution("scope-a", scoped),
        executedAt: "2026-01-02T14:30:00.000Z",
        source: { ...execution("scope-a-source", scoped).source, tradingNature: "simulated" as const, simulationRunId: "run-a" },
      },
      {
        ...execution("scope-b", scoped),
        executedAt: "2026-01-02T14:30:00.000Z",
        source: { ...execution("scope-b-source", scoped).source, tradingNature: "simulated" as const, simulationRunId: "run-b" },
      },
    ];
    const summaries = buildInstrumentTradeSummaries(executions);
    const candles: Record<string, DailyCandleRecord[]> = {
      "US:AAA": [],
      "US:BBB": [],
      "US:CCC": [],
    };
    const statuses = {
      "US:AAA": "ready" as const,
      "US:BBB": "ready" as const,
      "US:CCC": "ready" as const,
    };
    const expected = buildTradeLibraryEntries(summaries, candles, statuses);
    const actual = buildCachedTradeLibraryEntries(undefined, summaries, candles, statuses);

    expect(actual.entries).toEqual(expected);
    expect(actual.entries.map(entry => `${entry.instrument.symbol}:${entry.scopeKey ?? ""}`))
      .toEqual(expected.map(entry => `${entry.instrument.symbol}:${entry.scopeKey ?? ""}`));
    const updated = buildCachedTradeLibraryEntries(actual.cache, summaries.filter(s => s.instrument.id !== "US:BBB"), candles, statuses, {}, {});
    expect(updated.entries).toEqual(buildTradeLibraryEntries(summaries.filter(s => s.instrument.id !== "US:BBB"), candles, statuses));
    expect(updated.cache.byInstrument.has("US:BBB")).toBe(false);
  });
});
