import { describe, expect, it } from "vitest";

import type { TradeLibraryEntry } from "../trades/library";
import { TRADINGVIEW_CANONICAL_ACCOUNT_ID } from "../trades/tradingview-account-identity";
import type { TradeExecution } from "../trades/types";
import type { EpisodeReviewRecord } from "./types";
import {
  buildReviewPhaseSummary,
  filterTradeLibraryEntriesByScope,
  reviewScopeOptions,
  reviewAggregateId,
  trackedRuleCandidates,
  updateRuleCheck,
  type ReviewSummaryRange,
} from "./review-summary";

function review(
  episodeId: string,
  overrides: Partial<EpisodeReviewRecord["review"]> = {},
): EpisodeReviewRecord {
  return {
    version: 1,
    episodeId,
    instrumentId: "US:AAA",
    updatedAt: "2026-08-02T00:00:00.000Z",
    plan: {
      thesis: "",
      expectedPath: "",
      invalidationCondition: "",
      targetRange: "",
      plannedRiskAmount: "",
      confidence: null,
    },
    review: {
      decisionQuality: null,
      executionQuality: null,
      riskManagement: "",
      psychology: "",
      reusableRule: "",
      completed: false,
      ...overrides,
    },
    confirmedTagIds: [],
  };
}

function entry(input: {
  id: string;
  accountId?: string;
  market?: string;
  currency?: string;
  nature?: "live" | "simulation" | "unknown";
  run?: string;
  startedAt?: string;
  endedAt?: string;
  netPnl?: string | null;
  fees?: string;
  pnlAvailable?: false;
  review?: EpisodeReviewRecord;
}): TradeLibraryEntry {
  const market = input.market ?? "US";
  const currency = input.currency ?? "USD";
  const accountId = input.accountId ?? "account-a";
  const nature = input.nature ?? "live";
  const startedAt = input.startedAt ?? "2026-08-01T15:00:00.000Z";
  const endedAt = input.endedAt;
  const instrument = {
    id: `${market}:${input.id}`,
    symbol: input.id,
    name: input.id,
    market,
    currency,
  };
  return {
    groupId: `${instrument.id}|${nature}|${input.run ?? ""}`,
    scopeKey: nature === "simulation" ? `simulation:${input.run}` : nature,
    tradeNature: nature,
    ...(input.run ? { simulationRunId: input.run } : {}),
    instrument,
    executions: [],
    episodes: [
      {
        episode: {
          id: input.id,
          accountId,
          accountLabel: accountId === "account-a" ? "主账户" : "其他账户",
          instrument,
          tradeNature: nature,
          ...(input.run ? { simulationRunId: input.run } : {}),
          direction: "long",
          status: endedAt ? "closed" : "open",
          startedAt,
          ...(endedAt ? { endedAt } : {}),
          openingQuantity: "1",
          remainingQuantity: endedAt ? "0" : "1",
          executions: [],
        },
        metrics: {
          ...(input.pnlAvailable === false ? { pnlAvailable: false as const } : {}),
          buyCount: 1,
          sellCount: endedAt ? 1 : 0,
          boughtQuantity: "1",
          soldQuantity: endedAt ? "1" : "0",
          grossExposure: "100",
          fees: input.fees ?? "1",
          realizedPnl: input.netPnl ?? "0",
          unrealizedPnl: endedAt ? "0" : null,
          netPnl: input.netPnl === undefined ? (endedAt ? "10" : null) : input.netPnl,
          returnPercent: input.netPnl === null ? null : "10",
          holdingMilliseconds: endedAt ? 86_400_000 : null,
        },
        review: input.review,
        reviewStatus: input.review?.review.completed ? "completed" : "pending",
        confirmedTagIds: [],
        tagDictionaryVersion: 1,
        rMultiple: null,
      },
    ],
    accountCount: 1,
    tradeCount: 2,
    episodeCount: 1,
    firstTradeAt: startedAt,
    lastTradeAt: endedAt ?? startedAt,
    status: endedAt ? "closed" : "open",
    netPnl: input.netPnl === undefined ? (endedAt ? "10" : null) : input.netPnl,
    returnPercent: input.netPnl === null ? null : "10",
    reviewedEpisodeCount: input.review?.review.completed ? 1 : 0,
    confirmedTagIds: [],
    cumulativeR: null,
  };
}

const ALL: ReviewSummaryRange = {
  id: "all",
  label: "全部",
  startDate: null,
  endDate: null,
};

describe("review phase summary", () => {
  it("keeps conflicting execution evidence out of live totals in both analysis tabs", () => {
    const row = entry({ id: "conflict", endedAt: "2026-08-02T15:00:00Z" });
    const conflict = {
      id: "source-conflict", accountId: "account-a", instrument: row.instrument,
      source: { tradeNature: "live", simulationRunId: "unexpected" },
    } as TradeExecution;
    row.executions = [conflict];
    row.episodes[0].episode.executions = [conflict];
    const live = reviewAggregateId("live", null, null);
    const unknown = reviewAggregateId("unknown", null, null);
    expect(buildReviewPhaseSummary([row], live, ALL)).toMatchObject({
      episodeCount: 0,
      trustedClosedCount: 0,
      episodeIds: [],
      excluded: [],
    });
    expect(filterTradeLibraryEntriesByScope([row], live, ALL)).toEqual([]);
    expect(buildReviewPhaseSummary([row], unknown, ALL)).toMatchObject({
      episodeIds: ["conflict"],
      trustedClosedCount: 1,
      netPnl: "10",
      excluded: [],
    });
    expect(filterTradeLibraryEntriesByScope([row], unknown, ALL)).toHaveLength(1);
  });

  it("totals trusted closed accounting without candles and isolates account, nature, run, market, and currency", () => {
    const desired = [
      entry({
        id: "one",
        endedAt: "2026-08-02T15:00:00.000Z",
        netPnl: "20",
        fees: "2",
        review: review("one", { completed: true, planAdherence: "followed" }),
      }),
      entry({
        id: "two",
        endedAt: "2026-08-04T15:00:00.000Z",
        netPnl: "-5",
        fees: "1",
        review: review("two", { planAdherence: "deviated" }),
      }),
      entry({ id: "open", startedAt: "2026-08-05T15:00:00.000Z" }),
    ];
    const incompatible = [
      entry({ id: "other-account", accountId: "account-b", endedAt: "2026-08-02T15:00:00.000Z", netPnl: "999" }),
      entry({ id: "hkd", currency: "HKD", endedAt: "2026-08-02T15:00:00.000Z", netPnl: "999" }),
      entry({ id: "simulation-a", nature: "simulation", run: "run-a", endedAt: "2026-08-02T15:00:00.000Z", netPnl: "999" }),
      entry({ id: "simulation-b", nature: "simulation", run: "run-b", endedAt: "2026-08-02T15:00:00.000Z", netPnl: "999" }),
      entry({ id: "hk-usd", market: "HK", endedAt: "2026-08-02T15:00:00.000Z", netPnl: "999" }),
      // A reported amount with an untrusted fee/cost basis must not enter either total.
      entry({ id: "untrusted", endedAt: "2026-08-06T15:00:00.000Z", netPnl: "999", fees: "99", pnlAvailable: false }),
    ];
    const entries = [...desired, ...incompatible];
    const scope = reviewScopeOptions(entries).find(
      (option) =>
        option.scope.accountId === "account-a" &&
        option.scope.market === "US" &&
        option.scope.currency === "USD" &&
        option.scope.tradeNature === "live",
    );

    expect(scope).toBeDefined();
    const summary = buildReviewPhaseSummary(entries, scope!.id, ALL);

    expect(summary.scopeLabel).toContain("主账户");
    expect(summary.scopeLabel).toContain("实盘");
    expect(summary.scopeLabel).toContain("USD");
    expect(summary.episodeCount).toBe(4);
    expect(summary.reviewedCount).toBe(1);
    expect(summary.trustedClosedCount).toBe(2);
    expect(summary.netPnl).toBe("15");
    expect(summary.fees).toBe("3");
    expect(summary.excluded).toEqual(expect.arrayContaining([
      expect.objectContaining({ episodeId: "open", reason: "未平仓" }),
      expect.objectContaining({ episodeId: "untrusted", reason: "净盈亏不可核实" }),
    ]));
    expect(summary.planAdherence).toEqual({
      followed: 1,
      deviated: 1,
      noPlan: 0,
      unassessed: 2,
    });
  });

  it("uses episode end dates, and start dates only for open episodes", () => {
    const entries = [
      entry({ id: "closed", startedAt: "2026-01-01T15:00:00.000Z", endedAt: "2026-02-03T15:00:00.000Z" }),
      entry({ id: "open", startedAt: "2026-02-04T15:00:00.000Z" }),
    ];
    const scopeId = reviewScopeOptions(entries)[0].id;
    const summary = buildReviewPhaseSummary(entries, scopeId, {
      id: "custom:2026-02-01:2026-02-04",
      label: "2026-02-01—2026-02-04",
      startDate: "2026-02-01",
      endDate: "2026-02-04",
    });

    expect(summary.episodeIds).toEqual(["open", "closed"]);
  });
});

describe("review scope and tracked rules", () => {
  it("uses the shared stable account aliases in scope options and summary labels", () => {
    const entries = [
      entry({ id: "account-z", accountId: "account-z", endedAt: "2026-08-02T15:00:00.000Z" }),
      entry({ id: "account-a", accountId: "account-a", endedAt: "2026-08-03T15:00:00.000Z" }),
    ];
    const accountOptions = [
      { id: "account-a", label: "同名账户（账户1）" },
      { id: "account-z", label: "同名账户（账户2）" },
    ];

    const scopes = reviewScopeOptions(entries, accountOptions);
    expect(scopes.map(option => option.scope.accountLabel)).toEqual([
      "同名账户（账户1）",
      "同名账户（账户2）",
    ]);

    const accountZ = scopes.find(option => option.scope.accountId === "account-z");
    expect(accountZ).toBeDefined();
    expect(buildReviewPhaseSummary(entries, accountZ!.id, ALL, accountOptions).scopeLabel)
      .toContain("同名账户（账户2）");
  });

  it("keeps canonical account and run identity separate from its display label", () => {
    const accountId = TRADINGVIEW_CANONICAL_ACCOUNT_ID;
    const migrated = entry({
      id: "migrated-tv",
      accountId,
      nature: "simulation",
      run: "source-run-legacy",
      endedAt: "2026-08-02T15:00:00.000Z",
      netPnl: "10",
    });
    const sourceFill: TradeExecution = {
      id: "tv-source-fill",
      accountId,
      accountLabel: "TradingView · 模拟盘",
      instrument: migrated.instrument,
      side: "buy",
      executedAt: "2026-08-01T15:00:00.000Z",
      quantity: "1",
      price: "10",
      fee: "0",
      source: {
        platform: "tradingview",
        row: 1,
        tradingDate: "2026-08-01",
        tradeNature: "simulation",
        simulationRunId: "source-run-legacy",
      },
    };
    migrated.executions = [sourceFill];
    migrated.episodes[0].episode.executions = [sourceFill];
    migrated.episodes[0].episode.accountLabel = "旧显示名";

    const accountOptions = [{ id: accountId, label: "TradingView账户（账户1）" }];
    const scope = reviewScopeOptions([migrated], accountOptions)[0];
    const alternateLabelScope = reviewScopeOptions([migrated], [
      { id: accountId, label: "改过的显示名" },
    ])[0];

    expect(scope.scope).toMatchObject({
      accountId,
      accountLabel: "TradingView账户（账户1）",
      tradeNature: "simulation",
      simulationRunId: null,
    });
    expect(alternateLabelScope.id).toBe(scope.id);
    const summary = buildReviewPhaseSummary([migrated], scope.id, ALL, accountOptions);
    expect(summary.scopeLabel).toContain("TradingView账户（账户1）");
    expect(summary).toMatchObject({
      episodeIds: ["migrated-tv"],
      trustedClosedCount: 1,
      netPnl: "10",
      excluded: [],
    });
  });

  it("filters entries before insight computation without retaining incompatible episodes", () => {
    const entries = [
      entry({ id: "wanted", accountId: "account-a", endedAt: "2026-08-02T15:00:00.000Z" }),
      entry({ id: "other", accountId: "account-b", endedAt: "2026-08-02T15:00:00.000Z" }),
    ];
    const scopeId = reviewScopeOptions(entries).find(
      ({ scope }) => scope.accountId === "account-a",
    )!.id;

    expect(
      filterTradeLibraryEntriesByScope(entries, scopeId).flatMap((item) =>
        item.episodes.map(({ episode }) => episode.id),
      ),
    ).toEqual(["wanted"]);
  });

  it("offers only earlier tracked rules in the same account, market, nature, run, and currency", () => {
    const sourceReview = review("source", {
      completed: true,
      reusableRule: "突破后只在回踩确认时加仓",
      ruleTracking: true,
      ruleStatus: "observing",
    });
    const entries = [
      entry({ id: "source", nature: "simulation", run: "run-a", startedAt: "2026-08-01T15:00:00.000Z", endedAt: "2026-08-02T15:00:00.000Z", review: sourceReview }),
      entry({ id: "current", nature: "simulation", run: "run-a", startedAt: "2026-08-05T15:00:00.000Z", endedAt: "2026-08-06T15:00:00.000Z", review: review("current", { reusableRule: "不能成为自己的证据", ruleTracking: true }) }),
      entry({ id: "future", nature: "simulation", run: "run-a", startedAt: "2026-08-07T15:00:00.000Z", review: sourceReview }),
      entry({ id: "other-run", nature: "simulation", run: "run-b", startedAt: "2026-08-01T15:00:00.000Z", review: sourceReview }),
      entry({ id: "other-account", accountId: "account-b", nature: "simulation", run: "run-a", startedAt: "2026-08-01T15:00:00.000Z", review: sourceReview }),
      entry({ id: "other-currency", currency: "HKD", nature: "simulation", run: "run-a", startedAt: "2026-08-01T15:00:00.000Z", review: sourceReview }),
    ];

    expect(trackedRuleCandidates(entries, "current")).toEqual([
      expect.objectContaining({
        sourceEpisodeId: "source",
        ruleText: "突破后只在回踩确认时加仓",
        sourceUpdatedAt: sourceReview.updatedAt,
      }),
    ]);
  });

  it("keeps the first checked rule text and source revision immutable", () => {
    const first = {
      sourceEpisodeId: "source",
      sourceUpdatedAt: "2026-08-02T00:00:00.000Z",
      ruleText: "只在回踩确认时加仓",
      sourceInstrumentId: "US:AAA",
      sourceLabel: "AAA · 2026-08-01",
    };
    const initial = updateRuleCheck([], first, "followed");
    const changedSource = {
      ...first,
      sourceUpdatedAt: "2026-08-09T00:00:00.000Z",
      ruleText: "修改后的规则",
    };

    expect(updateRuleCheck(initial, changedSource, "deviated")).toEqual([
      {
        sourceEpisodeId: "source",
        sourceUpdatedAt: "2026-08-02T00:00:00.000Z",
        ruleText: "只在回踩确认时加仓",
        result: "deviated",
      },
    ]);
  });
  it("uses canonical entry nature for legacy episodes and filters insights by the same end-date range", () => {
    const first = entry({id:"old", endedAt:"2026-08-02T15:00:00Z"});
    first.episodes[0].episode.tradeNature = "unknown";
    const second = entry({id:"new", endedAt:"2026-09-02T15:00:00Z"});
    const entries=[first, second];
    const scopes=reviewScopeOptions(entries);
    expect(scopes).toHaveLength(1);
    expect(scopes[0].scope.tradeNature).toBe("live");
    expect(filterTradeLibraryEntriesByScope(entries, scopes[0].id, {id:"sep",label:"September",startDate:"2026-09-01",endDate:"2026-09-30"}).flatMap(value => value.episodes.map(item => item.episode.id))).toEqual(["new"]);
  });

  it("retains checked snapshots when an older source is cleared or no longer tracked", () => {
    const source = entry({id:"source",endedAt:"2026-08-02T15:00:00Z",review:review("source",{ruleTracking:false,reusableRule:""})});
    const check={sourceEpisodeId:"source",sourceUpdatedAt:"2026-08-02T00:00:00Z",ruleText:"原始规则",result:"followed" as const};
    const later = entry({id:"later",startedAt:"2026-09-01T15:00:00Z",endedAt:"2026-09-02T15:00:00Z",review:review("later",{ruleChecks:[check]})});
    const entries=[source,later];
    const result=buildReviewPhaseSummary(entries,reviewScopeOptions(entries)[0].id,{id:"sep",label:"September",startDate:"2026-09-01",endDate:"2026-09-30"});
    expect(result.trackedRules).toEqual([expect.objectContaining({ruleText:"原始规则",sourceEpisodeId:"source",checks:[{...check,episodeId:"later"}]})]);
  });

});

describe("analysis rollups", () => {
  const endedAt = "2026-08-03T00:00:00Z";
  const rows = [
    entry({ id: "a", market: "SH", currency: "CNY", netPnl: "100", endedAt }),
    entry({ id: "b", market: "HK", currency: "HKD", netPnl: "-50", endedAt }),
    entry({ id: "c", accountId: "b", netPnl: "10", endedAt }),
    entry({ id: "d", accountId: "b", market: "SZ", currency: "CNY", netPnl: "0", fees: "0", endedAt }),
    entry({ id: "e", accountId: "b", market: "SZ", currency: "CNY" }),
  ];
  const fx = { id: "rates", baseCurrency: "CNY", source: "fixture", asOf: endedAt, status: "complete",
    rates: { "HKD/CNY": "0.90", "USD/CNY": "7.20" } } as const;
  const all = reviewAggregateId("live", null, null);
  const a = reviewAggregateId("live", null, "account-a");
  it("counts a round once across presentation paths and never combines runs or raw currencies", () => {
    const entries = [...rows, rows[0], entry({ id: "sim", nature: "simulation", run: "r", endedAt })];
    const result = buildReviewPhaseSummary(entries, all, ALL, [], "CNY", fx);
    expect(result).toMatchObject({ episodeCount: 5, trustedClosedCount: 4, netPnl: "127", wins: 2, losses: 1,
      originalNet: { CNY: "100", HKD: "-50", USD: "10" }, excluded: [{ episodeId: "e", reason: "未平仓" }] });
    expect(result.episodeIds).toEqual(expect.arrayContaining(["a", "b", "c", "d", "e"]));
    expect(result.episodeIds).toHaveLength(5);
    // Stage-effective denominator is 4; the non-flat win-rate denominator is 3.
    expect(result.wins + result.losses).toBe(3);
    expect(result.trustedClosedCount - result.wins - result.losses).toBe(1);
    expect(filterTradeLibraryEntriesByScope(entries, all, ALL).flatMap(e => e.episodes)).toHaveLength(5);
    expect(buildReviewPhaseSummary(entries, all, ALL).netPnl).toBeNull();
    expect(buildReviewPhaseSummary(entries, all, ALL, [], "HKD", fx).netPnl).toBe("141.11");
    expect(buildReviewPhaseSummary(entries, a, ALL, [], "CNY", fx).netPnl).toBe("55");
    const oldRun = buildReviewPhaseSummary(entries, reviewAggregateId("simulation", "r", null), ALL);
    expect(oldRun).toMatchObject({ episodeIds: ["sim"], episodeCount: 1, trustedClosedCount: 1, netPnl: "10" });
    expect(buildReviewPhaseSummary(entries, reviewAggregateId("simulation", "other", null), ALL).episodeIds).toEqual([]);
  });
  it("withholds incomplete totals and distinguishes zero from no eligible amounts", () => {
    const missing = { ...fx, rates: { "HKD/CNY": "0.9" } };
    expect(buildReviewPhaseSummary(rows, all, ALL, [], "CNY", missing)).toMatchObject({
      netPnl: null, convertedCount: 3, missingCurrencies: ["USD"],
    });
    expect(buildReviewPhaseSummary([rows[3]], all, ALL, [], "CNY")).toMatchObject({
      episodeIds: ["d"],
      trustedClosedCount: 1,
      netPnl: "0",
      fees: "0",
      wins: 0,
      losses: 0,
    });
    expect(buildReviewPhaseSummary([rows[4]], all, ALL, [], "CNY").netPnl).toBeNull();
    const small = ["x", "y"].map(id => entry({ id, netPnl: "0.01", endedAt }));
    expect(buildReviewPhaseSummary(small, all, ALL, [], "CNY", { ...fx, rates: { "USD/CNY": "0.60" } }).netPnl).toBe("0.02");
  });
});
