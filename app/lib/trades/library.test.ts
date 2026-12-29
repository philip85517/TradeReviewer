import { createEmptyEpisodeReviewRecord } from "../reviews/review-metrics";
import { parseBrokerStatement } from "../import/dispatcher";
import { fileFor } from "../import/__fixtures__/tradingview";
import { describe, expect, it, vi } from "vitest";

import type { DailyCandleRecord } from "../market/contracts";
import { createImmutableDailyCandles } from "../market/immutable-daily-candles";
import type { EpisodeReviewRecord } from "../reviews/types";
import { buildInstrumentTradeSummaries } from "./instruments";
import { buildTradeEpisodes } from "./episodes";
import { buildTradeLibraryEntries, selectTradeLibraryMarket } from "./library";
import type { Instrument, TradeExecution } from "./types";

const xpev: Instrument = {
  id: "US:XPEV",
  symbol: "XPEV",
  name: "小鹏汽车",
  market: "US",
  currency: "USD",
};

const xiaomi: Instrument = {
  id: "HK:1810",
  symbol: "1810",
  name: "小米集团-W",
  market: "HK",
  currency: "HKD",
};

function fill(
  instrument: Instrument,
  accountId: string,
  side: "buy" | "sell",
  executedAt: string,
  quantity: string,
  price: string,
): TradeExecution {
  return {
    id: `${instrument.id}-${accountId}-${side}-${executedAt}`,
    source: { platform: "fixture", row: 1 },
    accountId,
    accountLabel: accountId === "a" ? "主账户" : "备用账户",
    instrument,
    side,
    executedAt,
    quantity,
    price,
    fee: "0",
  };
}

function candle(
  instrumentId: string,
  tradingDate: string,
  close: string,
): DailyCandleRecord {
  return {
    instrumentId,
    tradingDate,
    open: close,
    high: close,
    low: close,
    close,
    volume: "1000",
    currency: instrumentId.startsWith("HK:") ? "HKD" : "USD",
    provider: "tencent",
    providerSymbol: instrumentId,
    adjustmentMode: "raw",
    fetchedAt: "2025-02-01T00:00:00Z",
  };
}

describe("selectTradeLibraryMarket", () => {
  it("reuses immutable candle validation without rescanning each frozen row", () => {
    const rows = createImmutableDailyCandles([
      candle(xpev.id, "2025-01-01", "10"),
      candle(xpev.id, "2025-01-03", "12"),
    ]);
    const descriptor = vi.spyOn(Object, "getOwnPropertyDescriptor");
    try {
      expect(selectTradeLibraryMarket(xpev, rows)).toEqual({ latestCandle: rows[1], holdingCandle: rows[1] });
      expect(descriptor.mock.calls.some(([target]) => target === rows[0] || target === rows[1])).toBe(false);
    } finally {
      descriptor.mockRestore();
    }
  });

  it("keeps the latest quote and last valid holding while avoiding obsolete date validation", () => {
    const early = candle(xpev.id, "2025-01-01", "10");
    const middle = candle(xpev.id, "2025-01-02", "11");
    const late = candle(xpev.id, "2025-01-03", "12");
    const parse = vi.spyOn(Date, "parse");
    try {
      const result = selectTradeLibraryMarket(xpev, [early, middle, late]);
      expect(result.latestCandle).toBe(late);
      expect(result.holdingCandle).toBe(late);
      expect(parse).toHaveBeenCalledTimes(1);
    } finally {
      parse.mockRestore();
    }
  });

  it("handles ties, invalid rows, disorder and subsequent mutation", () => {
    const first = candle(xpev.id, "2025-01-03", "15");
    const lastValid = candle(xpev.id, "2025-01-03", "16");
    const invalid = candle(xpev.id, "2025-01-03", "0");
    const later = { ...candle(xpev.id, "2025-01-04", "20"), currency: "HKD" };
    const rows = [first, later, lastValid, invalid, candle(xpev.id, "2025-01-02", "9")];
    expect(selectTradeLibraryMarket(xpev, rows)).toEqual({ latestCandle: later, holdingCandle: lastValid });
    lastValid.close = "0";
    expect(selectTradeLibraryMarket(xpev, rows)).toEqual({ latestCandle: later, holdingCandle: first });
    later.currency = "USD";
    expect(selectTradeLibraryMarket(xpev, rows)).toEqual({ latestCandle: later, holdingCandle: later });
    expect(selectTradeLibraryMarket(xpev, [])).toEqual({ latestCandle: undefined, holdingCandle: undefined });
  });

  it("preserves legacy behavior for accessor, non-string and custom array methods", () => {
    const early = candle(xpev.id, "2025-01-01", "10");
    const later = candle(xpev.id, "2025-01-03", "11");
    const accessor = { ...early };
    Object.defineProperty(accessor, "close", { get: () => "10", enumerable: true });
    const rows = [accessor, later];
    expect(selectTradeLibraryMarket(xpev, rows)).toEqual({ latestCandle: later, holdingCandle: later });
    const numeric = { ...early, tradingDate: 123 } as unknown as DailyCandleRecord;
    expect(() => selectTradeLibraryMarket(xpev, [later, numeric])).toThrow();
    for (const name of ["filter", "sort"] as const) {
      const custom = [early, later];
      Object.defineProperty(custom, name, { value: () => { throw new Error("unused array method"); } });
      expect(selectTradeLibraryMarket(xpev, custom)).toEqual({ latestCandle: later, holdingCandle: later });
    }
    const customIterator = [early, later];
    customIterator[Symbol.iterator] = function* () { yield early; return undefined; };
    expect(selectTradeLibraryMarket(xpev, customIterator)).toEqual({ latestCandle: early, holdingCandle: early });
  });
});

describe("buildTradeLibraryEntries", () => {
  it("uses verified broker evidence for display without changing historical episode scope", () => {
    const executions = [
      fill(xpev, "a", "buy", "2025-01-02T14:30:00Z", "100", "10"),
      fill(xpev, "a", "sell", "2025-01-03T14:30:00Z", "100", "11"),
    ];
    executions.forEach((execution, row) => {
      execution.source = {
        ...execution.source,
        platform: "futu",
        // A broker name alone is not provenance. Keep this historical fixture
        // live by using the same supported statement contract as the importer.
        fileFingerprint: "a".repeat(64),
        formatRuleId: "futu/pdf/f1-execution@1",
        row: row + 1,
      };
    });
    const historicalEpisode = buildTradeEpisodes(executions)[0];

    const [entry] = buildTradeLibraryEntries(
      buildInstrumentTradeSummaries(executions),
      {},
      { "US:XPEV": "source-unavailable" },
    );

    expect(entry).toMatchObject({
      tradeNature: "live",
      tradingLabel: "实盘",
    });
    expect(entry.scopeKey).toBeUndefined();
    expect(entry.episodes[0].episode).toMatchObject({
      id: historicalEpisode.id,
      tradeNature: "unknown",
    });
  });

  it("merges a credentialed buy with an explicitly live sell and keeps the historical result", () => {
    const buy = fill(xpev, "a", "buy", "2025-01-02T14:30:00Z", "100", "10");
    buy.source = {
      ...buy.source,
      platform: "futu",
      fileFingerprint: "b".repeat(64),
      formatRuleId: "futu/pdf/f1-execution@1",
    };
    const sell = fill(xpev, "a", "sell", "2025-01-03T14:30:00Z", "100", "12");
    sell.source = { ...sell.source, platform: "futu", tradeNature: "live" };
    buy.fee = sell.fee = "1";

    const [entry] = buildTradeLibraryEntries(
      buildInstrumentTradeSummaries([buy, sell]),
      {},
      { "US:XPEV": "complete" },
    );

    expect(entry).toMatchObject({
      tradeNature: "live",
      status: "closed",
      netPnl: "198",
      tradeCount: 2,
    });
    expect(entry.episodes).toHaveLength(1);
    expect(entry.episodes[0].episode).toMatchObject({
      accountId: "a",
      status: "closed",
      remainingQuantity: "0",
    });
    expect(entry.episodes[0].episode.executions.map(({ id }) => id)).toEqual([buy.id, sell.id]);
  });

  it.each([
    ["missing credential", { platform: "futu", row: 2 }],
    ["conflicting nature", { platform: "futu", row: 2, tradeNature: "live" as const, tradingNature: "simulated" as const }],
  ] as const)("does not let a %s sell mutate a live buy", (_label, source) => {
    const buy = fill(xpev, "a", "buy", "2025-01-02T14:30:00Z", "100", "10");
    buy.source = {
      ...buy.source,
      platform: "futu",
      fileFingerprint: "c".repeat(64),
      formatRuleId: "futu/pdf/f1-execution@1",
    };
    const sell = fill(xpev, "a", "sell", "2025-01-03T14:30:00Z", "100", "12");
    sell.source = source;

    const entries = buildTradeLibraryEntries(
      buildInstrumentTradeSummaries([buy, sell]),
      {},
      { "US:XPEV": "complete" },
    );
    const live = entries.find(entry => entry.tradeNature === "live");
    expect(live).toMatchObject({ status: "open", tradeCount: 1 });
    expect(live?.episodes).toHaveLength(1);
    expect(live?.episodes[0].episode).toMatchObject({
      status: "open",
      remainingQuantity: "100",
    });
    expect(live?.episodes[0].episode.executions.map(({ id }) => id)).toEqual([buy.id]);
    expect(entries.some(entry => entry.tradeNature === "unknown" &&
      entry.episodes.some(({ episode }) => episode.executions.some(({ id }) => id === sell.id)))).toBe(true);
  });

  it("keeps a source with no live evidence visible as unknown", () => {
    const unknown = fill(xpev, "a", "buy", "2025-01-02T14:30:00Z", "100", "10");
    unknown.source = { platform: "futu", row: 1 };
    const [entry] = buildTradeLibraryEntries(
      buildInstrumentTradeSummaries([unknown]),
      {},
      { "US:XPEV": "complete" },
    );
    expect(entry).toMatchObject({ tradeNature: "unknown", tradingLabel: "交易性质未知" });
    expect(entry.executions.map(({ id }) => id)).toEqual([unknown.id]);
  });

  it("keeps live and simulated summaries separate for the same instrument", () => {
    const liveEntry = fill(xpev, "a", "buy", "2025-01-02T14:30:00Z", "100", "10");
    liveEntry.source.tradeNature = "live";
    const liveExit = fill(xpev, "a", "sell", "2025-01-03T14:30:00Z", "100", "11");
    liveExit.source.tradeNature = "live";
    const simulationEntry = fill(xpev, "simulation-account", "buy", "2025-01-02T14:30:00Z", "100", "10");
    simulationEntry.source = {
      ...simulationEntry.source,
      platform: "tradingview",
      tradeNature: "simulation",
      simulationRunId: "tradingview:run-a",
    };
    const simulationExit = fill(xpev, "simulation-account", "sell", "2025-01-03T14:30:00Z", "100", "12");
    simulationExit.source = {
      ...simulationExit.source,
      platform: "tradingview",
      tradeNature: "simulation",
      simulationRunId: "tradingview:run-a",
    };

    const entries = buildTradeLibraryEntries(
      buildInstrumentTradeSummaries([liveEntry, liveExit, simulationEntry, simulationExit]),
      {},
      { "US:XPEV": "complete" },
    );

    expect(entries).toHaveLength(2);
    expect(entries.map((entry) => entry.tradeNature).sort()).toEqual([
      "live",
      "simulation",
    ]);
    expect(entries.map((entry) => entry.tradeCount).sort()).toEqual([2, 2]);
    expect(entries.map((entry) => entry.netPnl).sort()).toEqual(["100", "200"]);
  });

  it("separates account episodes, rolls up marked PnL, and sorts recent stocks first", () => {
    const summaries = buildInstrumentTradeSummaries([
      fill(xpev, "a", "buy", "2025-01-02T14:30:00Z", "100", "10"),
      fill(xpev, "a", "sell", "2025-01-03T14:30:00Z", "100", "12"),
      fill(xpev, "b", "buy", "2025-01-05T14:30:00Z", "50", "20"),
      fill(xiaomi, "a", "buy", "2025-01-10T02:00:00Z", "10", "30"),
    ]);

    const entries = buildTradeLibraryEntries(summaries, {
      "US:XPEV": [candle("US:XPEV", "2025-01-06", "22")],
      "HK:1810": [candle("HK:1810", "2025-01-10", "31")],
    }, {
      "US:XPEV": "complete",
      "HK:1810": "complete",
    });

    expect(entries.map((entry) => entry.instrument.id)).toEqual([
      "HK:1810",
      "US:XPEV",
    ]);
    const entry = entries[1];
    expect(entry).toMatchObject({
      accountCount: 2,
      tradeCount: 3,
      episodeCount: 2,
      status: "open",
      netPnl: "300",
      returnPercent: "15",
    });
    expect(entry.episodes.map(({ episode }) => episode.accountId)).toEqual([
      "b",
      "a",
    ]);
  });

  it("leaves aggregate PnL unknown when an open episode has no local mark", () => {
    const summaries = buildInstrumentTradeSummaries([
      fill(xpev, "a", "buy", "2025-01-02T14:30:00Z", "100", "10"),
    ]);

    const [entry] = buildTradeLibraryEntries(
      summaries,
      {},
      { "US:XPEV": "complete" },
    );

    expect(entry.netPnl).toBeNull();
    expect(entry.returnPercent).toBeNull();
  });

  it("rejects pre-trade marks but values valid closes independently of coverage", () => {
    const summaries = buildInstrumentTradeSummaries([
      fill(xpev, "a", "buy", "2025-01-10T14:30:00Z", "100", "10"),
    ]);

    const [stale] = buildTradeLibraryEntries(
      summaries,
      { "US:XPEV": [candle("US:XPEV", "2025-01-01", "22")] },
      { "US:XPEV": "complete" },
    );
    const [partial] = buildTradeLibraryEntries(
      summaries,
      { "US:XPEV": [candle("US:XPEV", "2025-01-11", "22")] },
      { "US:XPEV": "partial" },
    );

    expect(stale.netPnl).toBeNull();
    expect(partial.netPnl).toBe("1200");
  });

  it("projects a valid local quote and values holdings with partial coverage", () => {
    const summaries = buildInstrumentTradeSummaries([
      fill(xpev, "a", "buy", "2025-01-02T14:30:00Z", "100", "10"),
    ]);

    const [entry] = buildTradeLibraryEntries(
      summaries,
      { "US:XPEV": [candle("US:XPEV", "2025-01-06", "22")] },
      { "US:XPEV": "partial" },
    );

    expect(entry.latestQuote).toMatchObject({
      price: "22",
      currency: "USD",
      quoteDate: "2025-01-06",
      provider: "tencent",
      status: "partial",
    });
    expect(entry.netPnl).toBe("1200");
  });

  it("requires a valid mark on or after the latest add-on trading day", () => {
    const summaries = buildInstrumentTradeSummaries([
      fill(xpev, "a", "buy", "2025-01-10T14:30:00Z", "100", "10"),
      fill(xpev, "a", "buy", "2025-01-13T14:30:00Z", "100", "12"),
    ]);

    const [entry] = buildTradeLibraryEntries(
      summaries,
      { "US:XPEV": [candle("US:XPEV", "2025-01-10", "22")] },
      { "US:XPEV": "complete" },
    );

    expect(entry.netPnl).toBeNull();
  });

  it("uses the market-local date when validating an open mark", () => {
    const summaries = buildInstrumentTradeSummaries([
      fill(xpev, "a", "buy", "2025-01-01T01:00:00Z", "100", "10"),
    ]);

    const [entry] = buildTradeLibraryEntries(
      summaries,
      { "US:XPEV": [candle("US:XPEV", "2024-12-31", "12")] },
      { "US:XPEV": "complete" },
    );

    expect(entry.netPnl).toBe("200");
  });

  it("values the approved current holdings examples without relaxing cost trust", () => {
    const syntheticCn: Instrument = { id: "CN-SH:900007", symbol: "900007", name: "Synthetic Beta", market: "CN-SH", currency: "CNY" };
    const sndk: Instrument = { ...xpev, id: "US:SNDK", symbol: "SNDK", name: "Synthetic Alpha" };
    const executions = [
      fill(syntheticCn, "a", "buy", "2027-04-07T07:00:00Z", "30", "18.5"),
      fill(sndk, "a", "buy", "2026-05-05T14:15:00Z", "2", "24"),
      fill(sndk, "a", "sell", "2026-05-12T14:00:00Z", "1", "32"),
    ];
    const entries = buildTradeLibraryEntries(buildInstrumentTradeSummaries(executions), {
      [syntheticCn.id]: [{ ...candle(syntheticCn.id, "2027-04-20", "17.1"), currency: "CNY" }],
      [sndk.id]: [candle(sndk.id, "2026-11-20", "4.25")],
    }, { [syntheticCn.id]: "latest-available", [sndk.id]: "partial" });
    expect(entries.find(entry => entry.instrument.id === syntheticCn.id)?.episodes[0].metrics.unrealizedPnl).toBe("-42");
    const projected = entries.find(entry => entry.instrument.id === sndk.id)!;
    expect(projected.episodes[0].metrics.unrealizedPnl).toBe("10");
    expect(projected.episodes[0].valuationNote).toContain("拆股推算");
    expect(projected.executions).toEqual(executions.filter(fill => fill.instrument.id === sndk.id));
    executions[0].source.feeStatus = "unknown";
    expect(buildTradeLibraryEntries(buildInstrumentTradeSummaries(executions), {
      [syntheticCn.id]: [{ ...candle(syntheticCn.id, "2027-04-20", "17.1"), currency: "CNY" }],
    }, {}) .find(entry => entry.instrument.id === syntheticCn.id)?.episodes[0].metrics.unrealizedPnl).toBeNull();
  });

  it("rejects invalid local closes and mixed split-unit executions", () => {
    const sndk: Instrument = { ...xpev, id: "US:SNDK", symbol: "SNDK" };
    const mixed = buildInstrumentTradeSummaries([
      fill(sndk, "a", "buy", "2026-05-05T14:15:00Z", "4", "24"),
      fill(sndk, "a", "buy", "2026-11-20T16:00:00Z", "2", "4.25"),
    ]);
    expect(buildTradeLibraryEntries(mixed, { [sndk.id]: [candle(sndk.id, "2026-11-20", "4.25")] }, {})[0].netPnl).toBeNull();
    const summaries = buildInstrumentTradeSummaries([fill(xpev, "a", "buy", "2025-01-10T14:30:00Z", "100", "10")]);
    for (const price of ["0", "-1", "NaN", "Infinity", "invalid"]) {
      expect(buildTradeLibraryEntries(summaries, { [xpev.id]: [candle(xpev.id, "2025-01-11", price)] }, {})[0].netPnl).toBeNull();
    }
  });

  it("projects confirmed review status, tags, and exact R by episode id", () => {
    const executions = [
      fill(xpev, "a", "buy", "2025-01-02T14:30:00Z", "100", "10"),
      fill(xpev, "a", "sell", "2025-01-03T14:30:00Z", "100", "12"),
    ];
    const [episode] = buildTradeEpisodes(executions);
    const review: EpisodeReviewRecord = {
      version: 1,
      episodeId: episode.id,
      instrumentId: "US:XPEV",
      updatedAt: "2025-01-04T00:00:00.000Z",
      plan: {
        thesis: "等待突破",
        expectedPath: "",
        invalidationCondition: "",
        targetRange: "",
        plannedRiskAmount: "100",
        confidence: 4,
      },
      review: {
        decisionQuality: 4,
        executionQuality: 4,
        riskManagement: "",
        psychology: "",
        reusableRule: "",
        completed: true,
      },
      confirmedTagIds: ["breakout", "planned"],
    };

    const [entry] = buildTradeLibraryEntries(
      buildInstrumentTradeSummaries(executions),
      {},
      { "US:XPEV": "complete" },
      { [episode.id]: review },
    );

    expect(entry).toMatchObject({
      reviewedEpisodeCount: 1,
      confirmedTagIds: ["breakout", "planned"],
      cumulativeR: "2",
    });
    expect(entry.episodes[0]).toMatchObject({
      reviewStatus: "completed",
      confirmedTagIds: ["breakout", "planned"],
      rMultiple: "2",
      review,
    });
  });
});

 it("separates simulation statistics from live trades for the same security", async () => {
   const {records}=await parseBrokerStatement(fileFor());
   const live=records.map(r=>({...r,id:'live:'+r.id,source:{...r.source,platform:'futu',row:r.source.row,
     tradeNature:'live' as const, fileFingerprint:'d'.repeat(64), formatRuleId:'futu/pdf/f1-execution@1'},accountId:'live'}));
   const entries=buildTradeLibraryEntries(buildInstrumentTradeSummaries([...records,...live]),{},{});
   expect(entries).toHaveLength(2);
   expect(entries.map(e=>e.tradeCount)).toEqual([2,2]);
   expect(entries.every(e=>e.netPnl==='99.4')).toBe(true);
 });

describe("persisted Recall library projection", () => {
  it.each(["completed", "in-progress", "needs-confirmation"] as const)("uses saved %s state over legacy completion", status => {
    const fills = [fill(xpev, "a", "buy", "2026-09-01", "2", "10"), fill(xpev, "a", "sell", "2026-09-02", "2", "12")];
    const summaries = buildInstrumentTradeSummaries(fills);
    const episodeId = buildTradeEpisodes(fills)[0].id;
    const recall = { episodeId, status, updatedAt: "2026-09-25T08:00:00Z", text: "保留趋势证据", snapshotCount: 2 };
    const legacy = createEmptyEpisodeReviewRecord(episodeId, xpev.id);
    legacy.review.completed = true;
    const result = buildTradeLibraryEntries(summaries, {}, {}, { [episodeId]: legacy }, { [episodeId]: recall });
    expect(result[0].episodes[0].recallReview).toEqual(recall);
    expect(result[0].episodes[0].reviewStatus).toBe(status === "completed" ? "completed" : "pending");
    expect(result[0].reviewedEpisodeCount).toBe(status === "completed" ? 1 : 0);
  });
});

it("rejects mismatched Recall identity and retains legacy completion without a matching saved summary", () => {
  const fills = [fill(xpev, "a", "buy", "2026-09-01", "2", "10"), fill(xpev, "a", "sell", "2026-09-02", "2", "12")];
  const episodeId = buildTradeEpisodes(fills)[0].id;
  const legacy = createEmptyEpisodeReviewRecord(episodeId, xpev.id);
  legacy.review.completed = true;
  const result = buildTradeLibraryEntries(buildInstrumentTradeSummaries(fills), {}, {}, { [episodeId]: legacy }, {
    [episodeId]: { episodeId: "other-account-episode", status: "in-progress", updatedAt: "2026-09-25", text: "别的回合", snapshotCount: 1 },
  });
  expect(result[0].episodes[0].recallReview).toBeUndefined();
  expect(result[0].episodes[0].reviewStatus).toBe("completed");
});
