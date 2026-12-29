import { describe, expect, it } from "vitest";

import type { TradeLibraryEntry } from "../trades/library";
import type { Instrument, TradeExecution } from "../trades/types";
import {
  buildGlobalNotifications,
  globalDataIssue,
  globalFactNotifications,
  searchGlobalFacts,
  searchGlobalInstruments,
  type GlobalEpisodeFact,
} from "./trading-room-global-entries";

const baseInstrument: Instrument = {
  id: "HK:0005",
  symbol: "0005",
  name: "汇丰控股",
  market: "HK",
  currency: "HKD",
};

function entry(options: {
  id?: string;
  accountId?: string;
  nature?: "live" | "simulation" | "unknown";
  runId?: string;
  status?: "open" | "closed";
  pending?: boolean;
  accuracy?: boolean;
  market?: string;
  platform?: string;
} = {}): TradeLibraryEntry {
  const instrument = options.market ? { ...baseInstrument, id: options.market, symbol: options.market } : baseInstrument;
  const execution: TradeExecution = {
    id: `${options.id ?? instrument.id}:buy`,
    accountId: options.accountId ?? "account-1",
    accountLabel: "主账户",
    instrument,
    side: "buy",
    executedAt: "2026-01-04T00:00:00.000Z",
    quantity: "1",
    price: "10",
    fee: "0",
    source: {
      platform: options.platform ?? "fixture",
      row: 1,
      tradeNature: options.nature ?? "live",
      ...(options.runId ? { simulationRunId: options.runId } : {}),
      ...(options.accuracy ? { historyIncomplete: ["statement-1"] } : {}),
    },
  };
  const episode = {
    id: `${options.id ?? instrument.id}:episode`,
    accountId: execution.accountId,
    accountLabel: execution.accountLabel,
    instrument,
    tradeNature: options.nature ?? "live",
    ...(options.runId ? { simulationRunId: options.runId } : {}),
    direction: "long" as const,
    status: options.status ?? "closed",
    startedAt: execution.executedAt,
    endedAt: "2026-01-05T00:00:00.000Z",
    openingQuantity: "1",
    remainingQuantity: options.status === "open" ? "1" : "0",
    executions: [execution],
    ...(options.accuracy ? { accuracy: { pnl: "unavailable" as const, reasons: ["history-incomplete"] } } : {}),
  };
  return {
    groupId: `${instrument.id}|${execution.accountId}`,
    tradeNature: options.nature ?? "live",
    simulationRunId: options.runId,
    instrument,
    executions: [execution],
    episodes: [{
      episode,
      metrics: {
        buyCount: 1, sellCount: 0, boughtQuantity: "1", soldQuantity: "0", grossExposure: "10", fees: "0",
        realizedPnl: "0", unrealizedPnl: null, netPnl: "0", returnPercent: null, holdingMilliseconds: null,
      },
      review: options.pending === false ? { review: { completed: true } } as never : undefined,
      reviewStatus: options.pending === false ? "completed" : "pending",
      confirmedTagIds: [], tagDictionaryVersion: 1, rMultiple: null,
    }],
    accountCount: 1, tradeCount: 1, episodeCount: 1, firstTradeAt: execution.executedAt, lastTradeAt: execution.executedAt,
    status: options.status ?? "closed", netPnl: options.accuracy ? null : "0", returnPercent: null, reviewedEpisodeCount: options.pending === false ? 1 : 0,
    confirmedTagIds: [], cumulativeR: null,
  };
}

describe("trading-room-global-entries", () => {
  it("keeps account-spanning episodes, localized search and notification order without executions", () => {
    const glass: Instrument = {
      id: "CN-SH:600660", symbol: "600660", market: "CN-SH", currency: "CNY", name: "Fuyao Glass",
      localizedName: { name: "福耀玻璃", locale: "zh-CN", source: "fixture", resolvedAt: "2026-01-01" },
    };
    const closed: GlobalEpisodeFact = {
      instrument: glass, episodeId: "z:episode", status: "closed", startedAt: "2026-01-04T00:00:00.000Z",
      endedAt: "2026-01-05T00:00:00.000Z", dataIssue: null, pending: true,
    };
    const facts: GlobalEpisodeFact[] = [
      { ...closed, instrument: baseInstrument, episodeId: "hk:episode", pending: false },
      closed,
      { ...closed, episodeId: "a:episode", dataIssue: "交易盈亏证据待核对" },
      { ...closed, episodeId: "old:episode", status: "open", endedAt: undefined, dataIssue: "费用证据待核对" },
      { ...closed, episodeId: "done:episode", pending: false },
    ];
    const entries = facts.map((fact, index) => {
      const row = entry({ id: fact.episodeId.split(":")[0], status: fact.status, pending: fact.pending,
        accountId: index % 2 ? "first" : "second", accuracy: fact.episodeId === "a:episode" });
      row.instrument = fact.instrument;
      row.episodes[0].episode.endedAt = fact.endedAt;
      if (fact.status === "open") row.executions[0].source.feeStatus = "unknown";
      return row;
    });
    const scope = { nature: "live" as const, accountIds: ["first", "second"], simulationRunId: null };
    entries.push(entry({ accountId: "other" }));
    const results = searchGlobalFacts(facts, " 福耀 ");
    expect(results).toEqual([{
      instrumentId: glass.id, symbol: "600660", name: glass.name, market: "CN-SH", currency: "CNY",
      episodeId: "a:episode", episodeCount: 4, openEpisodeCount: 1, pendingEpisodeCount: 2,
    }]);
    expect(searchGlobalFacts(facts, "600660")).toEqual(results);
    expect(searchGlobalInstruments(entries, scope, "FUYAO")).toEqual(results);
    const options = { marketDataLabels: { [glass.id]: "行情可更新" } };
    const notifications = globalFactNotifications(facts, options);
    expect(notifications).toEqual(buildGlobalNotifications(entries, scope, options));
    expect(notifications.items.map(item => item.id)).toEqual([
      "data:a:episode", "data:old:episode", "market:HK:0005", "market:CN-SH:600660",
      "pending-review:a:episode", "pending-review:z:episode",
    ]);
    expect(notifications.items[3].description).toBe("行情可更新");
    expect(globalFactNotifications(facts, { marketDataStatuses: { [glass.id]: "ready", "HK:0005": "complete" } }).items)
      .toEqual(notifications.items.filter(item => item.kind !== "market"));
  });

  it("prefers unavailable P&L, then history, then unknown fees in a single issue", () => {
    const item = entry({ accuracy: true }).episodes[0];
    const source = item.episode.executions[0].source;
    source.feeStatus = "unknown";
    expect(globalDataIssue(item)).toBe("交易盈亏证据待核对");
    delete item.episode.accuracy;
    expect(globalDataIssue(item)).toBe("历史证据覆盖待核对");
    delete source.historyIncomplete;
    expect(globalDataIssue(item)).toBe("费用证据待核对");
    source.feeStatus = "reported";
    expect(globalDataIssue(item)).toBeNull();
  });

  it("searches all dates in the current identity and keeps the exact instrument", () => {
    const rows = [entry(), entry({ market: "US:AAPL" }), entry({ nature: "simulation", runId: "run-a", market: "SIM:0005" })];
    const result = searchGlobalInstruments(rows, { nature: "live", accountIds: [], simulationRunId: null }, "0005");
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual(expect.objectContaining({ instrumentId: "HK:0005", symbol: "0005", episodeId: "HK:0005:episode" }));
  });

  it("prioritizes an exact normalized symbol over substring matches in both search paths", () => {
    const ifbh: Instrument = {
      id: "HK:IFBH", symbol: "IFBH", market: "HK", currency: "HKD", name: "IFBH",
    };
    const fb: Instrument = {
      id: "US:FB", symbol: "FB", market: "US", currency: "USD", name: "Meta Platforms, Inc. (historical FB)",
    };
    const facts: GlobalEpisodeFact[] = [
      { instrument: ifbh, episodeId: "ifbh:episode", status: "closed", startedAt: "2026-01-04T00:00:00.000Z", endedAt: "2026-01-05T00:00:00.000Z", dataIssue: null, pending: false },
      { instrument: fb, episodeId: "fb:episode", status: "closed", startedAt: "2026-01-04T00:00:00.000Z", endedAt: "2026-01-05T00:00:00.000Z", dataIssue: null, pending: false },
    ];
    const query = "  fB ";

    expect(searchGlobalFacts(facts, query).map(result => result.instrumentId)).toEqual(["US:FB", "HK:IFBH"]);

    const entries = facts.map((fact, index) => {
      const row = entry({ id: `search-${index}` });
      row.instrument = fact.instrument;
      row.episodes[0].episode.instrument = fact.instrument;
      return row;
    });
    expect(searchGlobalInstruments(entries, { nature: "live", accountIds: [], simulationRunId: null }, query)
      .map(result => result.instrumentId)).toEqual(["US:FB", "HK:IFBH"]);
  });

  it("requires one simulation run instead of merging runs", () => {
    const rows = [entry({ nature: "simulation", runId: "run-a" }), entry({ nature: "simulation", runId: "run-b", market: "SIM:0005" })];
    expect(searchGlobalInstruments(rows, { nature: "simulation", accountIds: [], simulationRunId: null }, "0005")).toEqual([]);
    expect(searchGlobalInstruments(rows, { nature: "simulation", accountIds: [], simulationRunId: "run-a" }, "0005")).toHaveLength(1);
  });

  it("builds real data, market, and pending review items without dashboard date filters", () => {
    const rows = [entry({ accuracy: true }), entry({ pending: false, market: "US:AAPL" })];
    const result = buildGlobalNotifications(rows, { nature: "live", accountIds: [], simulationRunId: null }, { marketDataStatuses: { "HK:0005": "partial", "US:AAPL": "complete" } });
    expect(result.state).toBe("ready");
    expect(result.items.map(item => item.kind)).toEqual(["data", "market", "pending-review"]);
    expect(result.items.find(item => item.kind === "pending-review")?.episodeId).toBe("HK:0005:episode");
  });

  it("keeps open holding data issues and de-duplicates market notices by instrument", () => {
    const openIssue = entry({ id: "open-issue", status: "open", accuracy: true });
    const sameInstrumentSecondAccount = entry({ id: "second-account", accountId: "account-2" });
    const result = buildGlobalNotifications(
      [openIssue, sameInstrumentSecondAccount],
      { nature: "live", accountIds: [], simulationRunId: null },
      { marketDataStatuses: { "HK:0005": "partial" } },
    );
    expect(result.items.filter(item => item.kind === "data")).toHaveLength(1);
    expect(result.items.filter(item => item.kind === "market")).toHaveLength(1);
    expect(result.items.find(item => item.kind === "data")?.description).toContain("证据待核对");
  });

  it("does not report zero items when a simulation run is not selected", () => {
    const result = buildGlobalNotifications([entry({ nature: "simulation", runId: "run-a" })], { nature: "simulation", accountIds: [], simulationRunId: null });
    expect(result).toEqual({ state: "needs-scope", items: [] });
  });

  it("reports canonical simulation notifications without including legacy runs", () => {
    const canonical = entry({ id: "canonical", accountId: "tradingview:simulation:default", nature: "simulation", runId: "run-a", platform: "tradingview", accuracy: true });
    const legacy = entry({ id: "legacy", nature: "simulation", runId: "run-b", market: "US:LEGACY" });
    const result = buildGlobalNotifications([canonical, legacy], { nature: "simulation", accountIds: [], simulationRunId: null }, { marketDataLabels: { "HK:0005": "最新行情说明" } });
    expect(result.state).toBe("ready");
    expect(result.items.map(item => [item.id, item.description])).toEqual([
      ["data:canonical:episode", "交易盈亏证据待核对"],
      ["market:HK:0005", "最新行情说明"],
      ["pending-review:canonical:episode", "已平仓 · 2026-01-05"],
    ]);
  });
});
