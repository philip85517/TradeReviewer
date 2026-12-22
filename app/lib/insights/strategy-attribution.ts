import Decimal from "decimal.js";
import type { RecallActualMetrics } from "../recall/actual-metrics";
import type { RecallStrategyBinding, RecallStrategyExitCheck } from "../recall/strategy-binding";
import type { RecallDocument } from "../recall/types";

export type StrategyAttributionAdherence = "as-planned" | "deviated" | "no-plan" | null;
export type StrategyAttributionStatus = "as-planned" | "deviated" | "no-plan" | "unrated";

export type StrategyAttributionExit = {
  decisionId: string | null;
  executionIds: string[];
  adherence: StrategyAttributionAdherence;
  status: StrategyAttributionStatus;
  comparedPlanVersionId: string | null;
  netPnl: string | null;
  currency: string | null;
  netPnlReason: string | null;
};

export type StrategyAttributionEpisode = {
  episodeId: string;
  accountId: string;
  instrumentId: string;
  instrumentSymbol: string;
  instrumentName: string;
  market: string;
  startedAt: string | null;
  endedAt: string | null;
  strategyId: string | null;
  strategyVersionId: string | null;
  strategyVersion: number | null;
  strategyName: string | null;
  currency: string | null;
  netPnl: string | null;
  netPnlReason: string | null;
  exits: StrategyAttributionExit[];
};

export type StrategyAttributionGroup = {
  strategyId: string | null;
  strategyVersionId: string | null;
  strategyVersion: number | null;
  strategyName: string | null;
  currency: string | null;
  episodeCount: number;
  exitCount: number;
  asPlannedCount: number;
  deviatedCount: number;
  noPlanCount: number;
  unratedCount: number;
  netPnl: string | null;
  asPlannedNetPnl: string | null;
  deviatedNetPnl: string | null;
  noPlanNetPnl: string | null;
  unratedNetPnl: string | null;
  asPlannedWinRate: string | null;
  deviatedWinRate: string | null;
  netPnlKnownCount: number;
  unknownCount: number;
  episodeIds: string[];
};

export type StrategyAttributionExclusion = {
  episodeId: string;
  reason: "malformed-formal" | "stale" | "missing-execution" | "simulated";
};

export type StrategyAttributionResponse = {
  version: 1;
  generatedAt: string;
  episodes: StrategyAttributionEpisode[];
  groups: StrategyAttributionGroup[];
  exclusions: StrategyAttributionExclusion[];
};

export type StrategyAttributionExecution = {
  id: string;
  simulated: boolean;
};

export type StrategyAttributionRecord = {
  episodeId: string;
  document: unknown;
  accountId: string;
  authoritativeExecutionIds?: string[];
  startedAt?: string | null;
  endedAt?: string | null;
  authoritativeExitChecks?: Array<{ decisionId: string; executionIds: string[] }>;
  /** Optional server-computed metrics for the current authoritative episode. */
  actualMetrics?: readonly RecallActualMetrics[];
  instrument: {
    id: string;
    symbol: string;
    name: string;
    market: string;
    currency: string | null;
  };
  executions: StrategyAttributionExecution[];
};

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as JsonRecord
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function arrayOfText(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => text(item) !== null) : [];
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

function asFormal(value: unknown): RecallDocument | null {
  const doc = record(value);
  if (!doc || doc.status !== "completed" || !text(doc.completedAt) || !Array.isArray(doc.decisions)) return null;
  return doc as unknown as RecallDocument;
}

function bindingOf(document: RecallDocument): RecallStrategyBinding | null {
  const binding = record(document.strategyBinding);
  if (!binding || !text(binding.strategyId) || !text(binding.strategyVersionId) || !text(binding.name)) return null;
  const version = numberValue(binding.strategyVersion);
  if (version === null) return null;
  return binding as unknown as RecallStrategyBinding;
}

function actualMetricBundles(document: RecallDocument, additional: readonly RecallActualMetrics[] = []): RecallActualMetrics[] {
  return [...additional, ...(document.retainedBundles ?? [])
    .map((bundle) => bundle.actualMetrics)
    .filter((metrics): metrics is RecallActualMetrics => Boolean(metrics))
  ];
}

function actualAllocations(document: RecallDocument, allowedExecutionIds: ReadonlySet<string>, additional: readonly RecallActualMetrics[] = []): Map<string, { value: string | null; currency: string | null; reason: string | null }> {
  const result = new Map<string, { value: string | null; currency: string | null; reason: string | null }>();
  for (const metrics of actualMetricBundles(document, additional)) {
    for (const allocation of metrics.exitAllocations ?? []) {
      const executionId = text(allocation.executionId);
      if (!executionId || !allowedExecutionIds.has(executionId)) continue;
      const decisionId = text(allocation.decisionId) ?? "";
      const key = `${decisionId}\u0000${executionId}`;
      if (result.has(key)) continue;
      result.set(key, {
        value: allocation.netPnl?.value ?? null,
        currency: allocation.netPnl?.currency ?? null,
        reason: allocation.netPnl?.reason ?? null,
      });
    }
  }
  return result;
}

function episodeNet(document: RecallDocument, additional: readonly RecallActualMetrics[] = []): { value: string | null; currency: string | null; reason: string | null } {
  const metrics = actualMetricBundles(document, additional).at(-1)?.metrics.netPnl;
  return {
    value: metrics?.value ?? null,
    currency: metrics?.currency ?? null,
    reason: metrics?.reason ?? (metrics ? null : "missing-retained-metric"),
  };
}

function checksOf(document: RecallDocument, binding: RecallStrategyBinding | null): RecallStrategyExitCheck[] {
  if (binding) return [...(binding.exitChecks ?? [])];
  const state = record(document.exitEvaluations);
  const versions = state?.versions;
  if (!Array.isArray(versions)) return [];
  return versions.flatMap((raw) => {
    const version = record(raw);
    if (!version) return [];
    const decisionId = text(version.decisionId);
    const executionIds = arrayOfText(version.executionIds);
    if (!decisionId || executionIds.length === 0) return [];
    return [{
      decisionId,
      executionIds,
      adherence: version.adherence === "as-planned" || version.adherence === "deviated" || version.adherence === "no-plan" || version.adherence === null ? version.adherence : null,
      comparedPlanVersionId: text(version.comparedPlanVersionId),
    } as RecallStrategyExitCheck];
  });
}

function withUnratedActualExits(
  checks: RecallStrategyExitCheck[],
  allocations: Map<string, { value: string | null; currency: string | null; reason: string | null }>,
): RecallStrategyExitCheck[] {
  const actualByDecision = new Map<string, string[]>();
  for (const key of allocations.keys()) {
    const [decisionId, executionId] = key.split("\u0000");
    const list = actualByDecision.get(decisionId) ?? [];
    list.push(executionId);
    actualByDecision.set(decisionId, list);
  }
  const covered = new Set<string>();
  for (const check of checks) for (const executionId of check.executionIds) covered.add(`${check.decisionId}\u0000${executionId}`);
  const additions: RecallStrategyExitCheck[] = [];
  for (const [decisionId, executionIds] of actualByDecision) {
    const missing = executionIds.filter((executionId) => !covered.has(`${decisionId}\u0000${executionId}`));
    if (missing.length) additions.push({
      decisionId,
      executionIds: missing,
      adherence: null,
      recordedPhase: "post-review",
      comparedRuleIds: [],
      comparedPlanVersionId: null,
      recordedAt: "1970-01-01T00:00:00.000Z",
    });
  }
  return [...checks, ...additions];
}

function groupKey(episode: StrategyAttributionEpisode): string {
  return [episode.strategyId ?? "", episode.strategyVersionId ?? "", episode.currency ?? ""].join("\u0000");
}

function addMoney(current: string | null, next: string): string {
  try {
    const left = current === null ? new Decimal(0) : new Decimal(current);
    const right = new Decimal(next);
    return left.plus(right).toString();
  } catch {
    return next;
  }
}

function winRate(wins: number, known: number): string | null {
  return known === 0 ? null : String((wins / known) * 100);
}

/** Re-aggregates an already filtered episode set without reading storage. */
export function summarizeStrategyAttribution(
  episodes: readonly StrategyAttributionEpisode[],
): StrategyAttributionGroup[] {
  const groups = new Map<string, StrategyAttributionGroup>();
  const unknownStatuses = new Map<string, Set<StrategyAttributionStatus>>();
  const emptyGroup = (episode: StrategyAttributionEpisode, currency: string | null): StrategyAttributionGroup => ({
    strategyId: episode.strategyId,
    strategyVersionId: episode.strategyVersionId,
    strategyVersion: episode.strategyVersion,
    strategyName: episode.strategyName,
    currency,
    episodeCount: 0,
    exitCount: 0,
    asPlannedCount: 0,
    deviatedCount: 0,
    noPlanCount: 0,
    unratedCount: 0,
    netPnl: null,
    asPlannedNetPnl: null,
    deviatedNetPnl: null,
    noPlanNetPnl: null,
    unratedNetPnl: null,
    asPlannedWinRate: null,
    deviatedWinRate: null,
    netPnlKnownCount: 0,
    unknownCount: 0,
    episodeIds: [],
  });
  for (const episode of episodes) {
    for (const exit of episode.exits) {
      const key = groupKey({ ...episode, currency: exit.currency ?? episode.currency });
      const group = groups.get(key) ?? emptyGroup(episode, exit.currency ?? episode.currency);
      if (!group.episodeIds.includes(episode.episodeId)) {
        group.episodeIds.push(episode.episodeId);
        group.episodeCount += 1;
      }
      group.exitCount += 1;
      if (exit.status === "as-planned") group.asPlannedCount += 1;
      else if (exit.status === "deviated") group.deviatedCount += 1;
      else if (exit.status === "no-plan") group.noPlanCount += 1;
      else group.unratedCount += 1;
      if (exit.netPnl === null) {
        group.unknownCount += 1;
        const statuses = unknownStatuses.get(key) ?? new Set<StrategyAttributionStatus>();
        statuses.add(exit.status);
        unknownStatuses.set(key, statuses);
      } else {
        group.netPnl = addMoney(group.netPnl, exit.netPnl);
        if (exit.status === "as-planned") group.asPlannedNetPnl = addMoney(group.asPlannedNetPnl, exit.netPnl);
        else if (exit.status === "deviated") group.deviatedNetPnl = addMoney(group.deviatedNetPnl, exit.netPnl);
        else if (exit.status === "no-plan") group.noPlanNetPnl = addMoney(group.noPlanNetPnl, exit.netPnl);
        else group.unratedNetPnl = addMoney(group.unratedNetPnl, exit.netPnl);
        group.netPnlKnownCount += 1;
      }
      groups.set(key, group);
    }
    if (episode.exits.length === 0) {
      const key = groupKey(episode);
      const group = groups.get(key) ?? emptyGroup(episode, episode.currency);
      if (!group.episodeIds.includes(episode.episodeId)) {
        group.episodeIds.push(episode.episodeId);
        group.episodeCount += 1;
      }
      groups.set(key, group);
    }
  }
  for (const [key, group] of groups) {
    let asPlannedKnown = 0;
    let asPlannedWins = 0;
    let deviatedKnown = 0;
    let deviatedWins = 0;
    for (const episode of episodes) {
      for (const exit of episode.exits) {
        if (groupKey({ ...episode, currency: exit.currency ?? episode.currency }) !== key || exit.netPnl === null) continue;
        if (exit.status === "as-planned") {
          asPlannedKnown += 1;
          asPlannedWins += Number(exit.netPnl) > 0 ? 1 : 0;
        } else if (exit.status === "deviated") {
          deviatedKnown += 1;
          deviatedWins += Number(exit.netPnl) > 0 ? 1 : 0;
        }
      }
    }
    const unknown = unknownStatuses.get(key);
    group.asPlannedWinRate = winRate(asPlannedWins, asPlannedKnown);
    group.deviatedWinRate = winRate(deviatedWins, deviatedKnown);
    if (unknown?.size) {
      group.netPnl = null;
      if (unknown.has("as-planned")) {
        group.asPlannedNetPnl = null;
        group.asPlannedWinRate = null;
      }
      if (unknown.has("deviated")) {
        group.deviatedNetPnl = null;
        group.deviatedWinRate = null;
      }
      if (unknown.has("no-plan")) group.noPlanNetPnl = null;
      if (unknown.has("unrated")) group.unratedNetPnl = null;
    }
  }
  return [...groups.values()];
}

export function buildStrategyAttribution(
  records: readonly StrategyAttributionRecord[],
  generatedAt = new Date().toISOString(),
): StrategyAttributionResponse {
  const episodes: StrategyAttributionEpisode[] = [];
  const exclusions: StrategyAttributionExclusion[] = [];
  const seenEpisodes = new Set<string>();

  for (const input of records) {
    if (seenEpisodes.has(input.episodeId)) continue;
    seenEpisodes.add(input.episodeId);
    const document = asFormal(input.document);
    if (!document) {
      exclusions.push({ episodeId: input.episodeId, reason: "malformed-formal" });
      continue;
    }
    if (document.reconciliation?.stale) {
      exclusions.push({ episodeId: input.episodeId, reason: "stale" });
      continue;
    }
    const ids = [...new Set(document.decisions.flatMap((decision) => arrayOfText(decision.executionIds)))];
    if (input.authoritativeExecutionIds &&
      [...new Set(input.authoritativeExecutionIds)].sort().join("\u0000") !== ids.sort().join("\u0000")) {
      exclusions.push({ episodeId: input.episodeId, reason: "stale" });
      continue;
    }
    const rowsById = new Map(input.executions.map((execution) => [execution.id, execution]));
    if (ids.some((id) => !rowsById.has(id))) {
      exclusions.push({ episodeId: input.episodeId, reason: "missing-execution" });
      continue;
    }
    if (ids.some((id) => rowsById.get(id)?.simulated)) {
      exclusions.push({ episodeId: input.episodeId, reason: "simulated" });
      continue;
    }

    const binding = bindingOf(document);
    const net = episodeNet(document, input.actualMetrics ?? []);
    const allocationMap = actualAllocations(document, new Set(ids), input.actualMetrics ?? []);
    const authorityChecks = (input.authoritativeExitChecks ?? []).map((check) => ({
      ...check,
      adherence: null,
      recordedPhase: "post-review" as const,
      comparedRuleIds: [],
      comparedPlanVersionId: null,
      recordedAt: "1970-01-01T00:00:00.000Z",
    }));
    const checks = withUnratedActualExits([...checksOf(document, binding), ...authorityChecks], allocationMap);
    const consumedAllocations = new Set<string>();
    const consumedExecutionIds = new Set<string>();
    const uniqueChecks = new Map<string, RecallStrategyExitCheck>();
    for (const check of checks) {
      const executionIds = [...new Set(arrayOfText(check.executionIds))];
      const decisionId = text(check.decisionId);
      if (!decisionId || executionIds.length === 0) continue;
      const previous = uniqueChecks.get(decisionId);
      if (!previous) uniqueChecks.set(decisionId, { ...check, decisionId, executionIds });
      else previous.executionIds = [...new Set([...previous.executionIds, ...executionIds])];
    }
    const exits: StrategyAttributionExit[] = [...uniqueChecks.values()].map((check) => {
      let currency: string | null = null;
      let sum: Decimal | null = new Decimal(0);
      let reason: string | null = null;
      for (const executionId of check.executionIds) {
        const allocationKey = `${check.decisionId}\u0000${executionId}`;
        const fallbackAllocationKey = `\u0000${executionId}`;
        const selectedKey = allocationMap.has(allocationKey) ? allocationKey : fallbackAllocationKey;
        if (consumedAllocations.has(selectedKey) || consumedExecutionIds.has(executionId)) {
          sum = null;
          reason = "duplicate-exit-allocation";
          continue;
        }
        const allocation = allocationMap.get(selectedKey);
        if (!allocation || allocation.value === null) {
          sum = null;
          reason = allocation?.reason ?? (net.reason === "position-gap" ? net.reason : "missing-exit-metric");
          continue;
        }
        consumedAllocations.add(selectedKey);
        consumedExecutionIds.add(executionId);
        currency ??= allocation.currency;
        let numeric: Decimal;
        try { numeric = new Decimal(allocation.value); } catch {
          sum = null;
          reason = "invalid-exit-metric";
          continue;
        }
        if (sum !== null) sum = sum.plus(numeric);
      }
      const adherence = check.adherence ?? null;
      return {
        decisionId: text(check.decisionId),
        executionIds: check.executionIds,
        adherence,
        status: adherence ?? "unrated",
        comparedPlanVersionId: text(check.comparedPlanVersionId),
        netPnl: sum === null ? null : sum.toString(),
        currency: currency ?? net.currency ?? input.instrument.currency,
        netPnlReason: sum === null ? reason : null,
      };
    });
    episodes.push({
      episodeId: input.episodeId,
      accountId: input.accountId,
      instrumentId: input.instrument.id,
      instrumentSymbol: input.instrument.symbol,
      instrumentName: input.instrument.name,
      market: input.instrument.market,
      startedAt: input.startedAt ?? null,
      endedAt: input.endedAt ?? text(document.completedAt),
      strategyId: binding?.strategyId ?? null,
      strategyVersionId: binding?.strategyVersionId ?? null,
      strategyVersion: binding?.strategyVersion ?? null,
      strategyName: binding?.name ?? null,
      currency: net.currency ?? input.instrument.currency,
      netPnl: net.value,
      netPnlReason: net.reason,
      exits,
    });
  }

  return { version: 1, generatedAt, episodes, groups: summarizeStrategyAttribution(episodes), exclusions };
}
