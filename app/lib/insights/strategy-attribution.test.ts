import { describe, expect, it } from "vitest";

import { buildStrategyAttribution, summarizeStrategyAttribution } from "./strategy-attribution";

function record(episodeId: string, document: Record<string, unknown>, executions = ["x1", "x2"]) {
  return {
    episodeId,
    accountId: "acct-main",
    document: { status: "completed", completedAt: "2026-12-21T09:00:00Z", decisions: [{ id: "d1", executionIds: executions }], ...document },
    instrument: { id: "i-cny", symbol: "600000", name: "浦发银行", market: "CN", currency: "CNY" },
    executions: executions.map((id) => ({ id, simulated: false })),
  };
}

const binding = {
  strategyId: "s-1",
  strategyVersionId: "s-1-v1",
  strategyVersion: 1,
  name: "趋势策略",
  exitChecks: [
    { decisionId: "d1", executionIds: ["x1"], adherence: "as-planned", comparedPlanVersionId: "p1" },
    { decisionId: "d2", executionIds: ["x2"], adherence: "deviated", comparedPlanVersionId: "p1" },
  ],
};

function withMetrics(document: Record<string, unknown>) {
  return {
    ...document,
    retainedBundles: [{ actualMetrics: {
      metrics: { netPnl: { value: "5", currency: "CNY", reason: null } },
      exitAllocations: [
        { executionId: "x1", decisionId: "d1", netPnl: { value: "2", currency: "CNY", reason: null } },
        { executionId: "x2", decisionId: "d2", netPnl: { value: "3", currency: "CNY", reason: null } },
      ],
    } }],
  };
}

describe("strategy attribution", () => {
  it("keeps immutable strategy version and allocates each exit once", () => {
    const response = buildStrategyAttribution([
      record("e1", withMetrics({ strategyBinding: binding })),
    ]);
    expect(response.episodes[0]).toMatchObject({ accountId: "acct-main", strategyId: "s-1", strategyVersionId: "s-1-v1" });
    expect(response.episodes[0].exits.map((exit) => [exit.decisionId, exit.netPnl])).toEqual([["d1", "2"], ["d2", "3"]]);
    expect(response.groups[0]).toMatchObject({ exitCount: 2, netPnl: "5", asPlannedNetPnl: "2", deviatedNetPnl: "3", asPlannedWinRate: "100", deviatedWinRate: "100" });
  });

  it("does not double count overlapping exit identities", () => {
    const document = withMetrics({
      strategyBinding: { ...binding, exitChecks: [
        { decisionId: "d1", executionIds: ["x1"], adherence: "as-planned" },
        { decisionId: "d2", executionIds: ["x1"], adherence: "deviated" },
      ] },
    });
    const response = buildStrategyAttribution([record("e1", document, ["x1"])]);
    expect(response.groups[0].netPnl).toBeNull();
    expect(response.episodes[0].exits[1].netPnlReason).toBe("duplicate-exit-allocation");
  });

  it("merges same-decision exit fragments and does not borrow ordinary evaluations when binding has no exit checks", () => {
    const mergedDocument = withMetrics({
      strategyBinding: { ...binding, exitChecks: [
        { decisionId: "d1", executionIds: ["x1"], adherence: "as-planned" },
        { decisionId: "d1", executionIds: ["x2"], adherence: "as-planned" },
      ] },
    });
    (mergedDocument.retainedBundles as Array<{ actualMetrics: { exitAllocations: unknown[] } }>)[0].actualMetrics.exitAllocations = [
      { executionId: "x1", decisionId: "d1", netPnl: { value: "2", currency: "CNY", reason: null } },
      { executionId: "x2", decisionId: "d1", netPnl: { value: "3", currency: "CNY", reason: null } },
    ];
    const merged = buildStrategyAttribution([record("merged", mergedDocument)]);
    expect(merged.episodes[0].exits).toHaveLength(1);
    expect(merged.episodes[0].exits[0]).toMatchObject({ decisionId: "d1", executionIds: ["x1", "x2"], netPnl: "5" });

    const boundWithoutChecks = buildStrategyAttribution([record("bound-no-checks", {
      strategyBinding: { ...binding, exitChecks: undefined },
      exitEvaluations: { versions: [{ decisionId: "d1", executionIds: ["x1"], adherence: "as-planned" }] },
    })]);
    expect(boundWithoutChecks.episodes[0].exits).toHaveLength(0);
  });

  it("excludes drafts, stale formal records, and simulated executions", () => {
    const response = buildStrategyAttribution([
      { ...record("draft", { status: "in-progress" }), document: { status: "in-progress" } },
      { ...record("stale", { reconciliation: { stale: true } }), document: { status: "completed", completedAt: "2026-12-21T09:00:00Z", decisions: [{ id: "d1", executionIds: ["x1", "x2"] }], ...withMetrics({ reconciliation: { stale: true }, strategyBinding: binding }) } },
      { ...record("sim", withMetrics({ strategyBinding: binding })), executions: [{ id: "x1", simulated: true }, { id: "x2", simulated: false }] },
    ]);
    expect(response.episodes).toHaveLength(0);
    expect(response.exclusions.map((item) => item.reason)).toEqual(["malformed-formal", "stale", "simulated"]);
  });

  it("returns unknown strategy and exit metrics honestly for legacy formal records", () => {
    const response = buildStrategyAttribution([record("legacy", { exitEvaluations: { versions: [{ decisionId: "d1", executionIds: ["x1"], adherence: null }] } })]);
    expect(response.episodes[0]).toMatchObject({ strategyId: null, strategyVersionId: null, netPnl: null, netPnlReason: "missing-retained-metric" });
    expect(response.episodes[0].exits[0]).toMatchObject({ status: "unrated", netPnl: null, netPnlReason: "missing-exit-metric" });
  });

  it("keeps authoritative exits unrated when no exit check or retained metric exists", () => {
    const response = buildStrategyAttribution([{ ...record("legacy-exit", {}), authoritativeExitChecks: [{ decisionId: "d1", executionIds: ["x1"] }] }]);
    expect(response.episodes[0].exits).toEqual([expect.objectContaining({ decisionId: "d1", status: "unrated", netPnl: null, netPnlReason: "missing-exit-metric" })]);
  });

  it("accepts current server-computed metrics without mutating the formal document", () => {
    const response = buildStrategyAttribution([{ ...record("computed", { strategyBinding: binding }), actualMetrics: [{
      metrics: { netPnl: { value: null, currency: "CNY", reason: "position-gap" } },
      exitAllocations: [{ executionId: "x1", decisionId: "d1", netPnl: { value: "2.50", currency: "CNY", reason: null } }],
    }] as never }]);
    expect(response.episodes[0]).toMatchObject({ netPnl: null, netPnlReason: "position-gap" });
    expect(response.episodes[0].exits[0]).toMatchObject({ netPnl: "2.5", currency: "CNY" });
  });

  it("keeps partial unknown totals unknown and re-summarizes a filtered episode set", () => {
    const response = buildStrategyAttribution([record("partial", {
      strategyBinding: binding,
    })]);
    const summary = summarizeStrategyAttribution([{ ...response.episodes[0], exits: [
      { ...response.episodes[0].exits[0], netPnl: "2", netPnlReason: null },
      { ...response.episodes[0].exits[1], netPnl: null, netPnlReason: "position-gap" },
    ] }]);
    expect(summary[0]).toMatchObject({ netPnl: null, asPlannedNetPnl: "2", deviatedNetPnl: null, unknownCount: 1, netPnlKnownCount: 1 });
  });
});
