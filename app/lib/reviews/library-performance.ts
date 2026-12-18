import Decimal from "decimal.js";

import type { FxSnapshot } from "../fx/contracts";
import type { RoomFxSnapshot, RoomTargetCurrency } from "./trading-room-scope";
import {
  hasSettlementCurrencyMismatch,
  tradeNatureOf as executionTradeNatureOf,
  type TradeNature,
} from "../trades/types";
import { tradingViewEpisodeBusinessScope } from "../trades/tradingview-account-identity";
import type { ReviewQueueItem } from "./review-queue";
import type { HoldingQuote } from "../trades/library";

/** FX snapshots accepted by the library. Room data is the preferred shared source. */
export type LibraryFxSnapshot = FxSnapshot | RoomFxSnapshot;

/** Reasons are split between closed-PnL coverage and weighted-return coverage. */
export type LibraryPerformanceExclusionReason =
  | "open"
  | "unknown-fees"
  | "currency-conversion"
  | "history-incomplete"
  | "accuracy"
  | "pnl-unavailable"
  | "missing-pnl"
  | "invalid-pnl"
  | "invalid-exposure"
  | "missing-fx"
  | "invalid-fx";

export type LibraryPerformanceExclusions = Partial<
  Record<LibraryPerformanceExclusionReason, number>
>;

export type LibraryPerformanceScope = {
  key: string;
  tradeNature: TradeNature;
  simulationRunId: string | null;
  /** Canonical account scope is distinct from a legacy run-null scope. */
  canonicalAccount?: "tradingview";
};

export type LibraryPerformanceSortAvailability = {
  allowed: boolean;
  reason: string | null;
};

export type LibraryPerformanceMetricSet = {
  /** Sum of trusted, closed, finite net PnL values in this metric's currency. */
  netPnl: string | null;
  /** Sum of opening exposure from the weighted-return sample only. */
  grossExposure: string | null;
  /** `returnSampleNetPnl / grossExposure * 100`. */
  weightedReturn: string | null;
  /** PnL numerator restricted to the same rows used by weightedReturn. */
  returnSampleNetPnl: string | null;
  /** Number of rows contributing to netPnl. */
  netPnlSampleCount: number;
  /** Number of rows contributing to both returnSampleNetPnl and grossExposure. */
  returnSampleCount: number;
  wins: number;
  losses: number;
  breakEven: number;
  winRate: { wins: number; denominator: number } | null;
  grossProfit: string | null;
  grossLoss: string | null;
  averageWin: string | null;
  averageLoss: string | null;
  payoff: string | null;
  payoffReason: string | null;
  profitFactor: string | null;
  profitFactorReason: string | null;
  /** Rows excluded from netPnl and their first applicable reason. */
  excludedCount: number;
  exclusionReasons: LibraryPerformanceExclusions;
  /** Rows excluded from weightedReturn and their first applicable reason. */
  returnExcludedCount: number;
  returnExclusionReasons: LibraryPerformanceExclusions;
};

export type LibraryPerformanceCurrencyGroup = LibraryPerformanceMetricSet & {
  key: string;
  currency: string;
  tradeNature: TradeNature;
  simulationRunId: string | null;
  canonicalAccount?: "tradingview";
  sampleCount: number;
  closedCount: number;
  openCount: number;
};

export type LibraryPerformanceComparableGroup = LibraryPerformanceMetricSet & {
  key: string;
  currency: "CNY";
  tradeNature: TradeNature;
  simulationRunId: string | null;
  canonicalAccount?: "tradingview";
  sourceCurrencies: string[];
  sampleCount: number;
  closedCount: number;
  openCount: number;
};

export type LibraryPerformanceTargetGroup = Omit<LibraryPerformanceComparableGroup, "currency"> & {
  currency: RoomTargetCurrency;
};

export type LibraryPerformanceCnySummary = LibraryPerformanceComparableGroup & {
  currency: "CNY";
  available: boolean;
  /** Why a single CNY metric cannot be displayed, when it is unavailable. */
  reason: "empty" | "multiple-scopes" | "missing-fx" | "no-trusted-closed" | null;
  scopeCount: number;
};

export type LibraryPerformanceTargetSummary = LibraryPerformanceTargetGroup & {
  available: boolean;
  reason: LibraryPerformanceCnySummary["reason"];
  scopeCount: number;
};

export type LibraryPerformanceOpenGroup = {
  key: string;
  currency: string;
  tradeNature: TradeNature;
  simulationRunId: string | null;
  canonicalAccount?: "tradingview";
  count: number;
  withUnrealizedPnl: number;
  unavailable: number;
  unrealizedPnl: string | null;
  holdingQuotes?: HoldingQuote[];
};

export type LibraryPerformanceOpen = {
  count: number;
  withUnrealizedPnl: number;
  unavailable: number;
  /** Set only when all open rows share one raw currency/nature/run scope. */
  unrealizedPnl: string | null;
  groups: LibraryPerformanceOpenGroup[];
};

export type LibraryPerformanceSampleCoverage = {
  total: number;
  closed: number;
  open: number;
  trustedClosed: number;
  /** Raw-currency return coverage, before FX availability is considered. */
  returnEligible: number;
  /** Rows with trusted finite closed PnL after applying FX per comparable group. */
  cnyNetPnlEligible: number;
  /** Rows with valid PnL, valid positive exposure, and FX per comparable group. */
  cnyReturnEligible: number;
  excluded: number;
  returnExcluded: number;
};

export type LibraryPerformanceSummary = {
  sample: LibraryPerformanceSampleCoverage;
  rawCurrencyGroups: LibraryPerformanceCurrencyGroup[];
  /** One group per nature/run scope; no values are combined across runs. */
  comparableGroups: LibraryPerformanceComparableGroup[];
  /** Top-level CNY metric, available only when all rows share one nature/run scope. */
  cny: LibraryPerformanceCnySummary;
  /** Selected shared report target; CNY remains available in `cny` for compatibility. */
  target?: LibraryPerformanceTargetSummary;
  open: LibraryPerformanceOpen;
};

type Assessment<Amount = Decimal> = {
  holdingQuote?: HoldingQuote;
  status: "open" | "closed";
  currency: string;
  scope: LibraryPerformanceScope;
  pnl: Amount | null;
  exposure: Amount | null;
  closedPnlReason?: LibraryPerformanceExclusionReason;
  exposureReason?: LibraryPerformanceExclusionReason;
  unrealizedPnl: Amount | null;
};

/** Source-independent valuation inputs for one already scoped review row. */
export type LibraryAssessmentRecord = Omit<Assessment<string>, "holdingQuote">;

type Conversion = {
  rate: Decimal | null;
  reason?: "missing-fx" | "invalid-fx";
};

const EMPTY_METRIC_SET: LibraryPerformanceMetricSet = {
  netPnl: null,
  grossExposure: null,
  weightedReturn: null,
  returnSampleNetPnl: null,
  netPnlSampleCount: 0,
  returnSampleCount: 0,
  wins: 0,
  losses: 0,
  breakEven: 0,
  winRate: null,
  grossProfit: null,
  grossLoss: null,
  averageWin: null,
  averageLoss: null,
  payoff: null,
  payoffReason: null,
  profitFactor: null,
  profitFactorReason: null,
  excludedCount: 0,
  exclusionReasons: {},
  returnExcludedCount: 0,
  returnExclusionReasons: {},
};

function normalizedCurrency(value: string | undefined): string {
  const currency = value?.trim().toUpperCase() ?? "";
  if (currency === "人民币" || currency === "RMB") return "CNY";
  if (currency === "港币" || currency === "HK$" || currency === "HKD") return "HKD";
  if (currency === "美元" || currency === "US$" || currency === "USD") return "USD";
  return currency || "UNKNOWN";
}

function parseDecimal(value: string | null | undefined): Decimal | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  try {
    const parsed = new Decimal(value);
    return parsed.isFinite() ? parsed : null;
  } catch {
    return null;
  }
}

function tradeNatureOf(row: ReviewQueueItem): TradeNature {
  return row.entry.tradeNature ??
    row.item.episode.tradeNature ??
    (row.item.episode.executions[0]
      ? executionTradeNatureOf(row.item.episode.executions[0])
      : undefined) ??
    "unknown";
}

function simulationRunIdOf(row: ReviewQueueItem): string | null {
  const businessScope = tradeNatureOf(row) === "simulation"
    ? tradingViewEpisodeBusinessScope(row.item.episode)
    : null;
  if (businessScope) return businessScope.simulationRunId;
  return row.item.episode.simulationRunId ??
    row.entry.simulationRunId ??
    row.item.episode.executions[0]?.source.simulationRunId ??
    null;
}

function encodePart(value: string): string {
  return encodeURIComponent(value);
}

function scopeOf(row: ReviewQueueItem): LibraryPerformanceScope {
  const tradeNature = tradeNatureOf(row);
  const businessScope = tradeNature === "simulation"
    ? tradingViewEpisodeBusinessScope(row.item.episode)
    : null;
  const simulationRunId = simulationRunIdOf(row);
  const canonicalAccount = businessScope ? "tradingview" as const : undefined;
  return {
    key: canonicalAccount
      ? `${encodePart(tradeNature)}|${encodePart(simulationRunId ?? "")}|${encodePart(canonicalAccount)}`
      : `${encodePart(tradeNature)}|${encodePart(simulationRunId ?? "")}`,
    tradeNature,
    simulationRunId,
    ...(canonicalAccount ? { canonicalAccount } : {}),
  };
}

function increment(
  reasons: LibraryPerformanceExclusions,
  reason: LibraryPerformanceExclusionReason,
) {
  reasons[reason] = (reasons[reason] ?? 0) + 1;
}

function closedPnlExclusionReason(row: ReviewQueueItem): LibraryPerformanceExclusionReason {
  const episode = row.item.episode;
  const executions = episode.executions;
  if (executions.some(execution => execution.source.feeStatus === "unknown")) return "unknown-fees";
  if (executions.some(execution => (execution.source.historyIncomplete?.length ?? 0) > 0)) return "history-incomplete";
  if (executions.some(hasSettlementCurrencyMismatch)) return "currency-conversion";
  if (episode.accuracy?.reasons.length) return "accuracy";
  return row.item.metrics.pnlAvailable === false ? "pnl-unavailable" : "missing-pnl";
}

function assess(row: ReviewQueueItem, forDisplay = false): Assessment {
  const episode = row.item.episode;
  const metrics = row.item.metrics;
  const currency = normalizedCurrency(episode.instrument.currency || row.entry.instrument.currency);
  const scope = scopeOf(row);
  const unrealizedPnl = episode.status === "open" && metrics.pnlAvailable !== false
    ? parseDecimal(metrics.unrealizedPnl)
    : null;
  if (episode.status === "open") {
    return {
      ...(forDisplay && unrealizedPnl !== null && scope.tradeNature !== "simulation" && row.item.holdingQuote
        ? { holdingQuote: row.item.holdingQuote } : {}),
      status: episode.status,
      currency,
      scope,
      pnl: null,
      exposure: parseDecimal(metrics.grossExposure),
      closedPnlReason: "open",
      unrealizedPnl,
    };
  }
  if (metrics.pnlAvailable === false) {
    return {
      status: episode.status,
      currency,
      scope,
      pnl: null,
      exposure: parseDecimal(metrics.grossExposure),
      closedPnlReason: closedPnlExclusionReason(row),
      unrealizedPnl,
    };
  }
  const pnl = parseDecimal(metrics.netPnl);
  const exposure = parseDecimal(metrics.grossExposure);
  return {
    status: episode.status,
    currency,
    scope,
    pnl,
    exposure,
    ...(pnl === null
      ? { closedPnlReason: metrics.netPnl === null ? "missing-pnl" as const : "invalid-pnl" as const }
      : {}),
    ...(pnl !== null && (!exposure || !exposure.gt(0))
      ? { exposureReason: "invalid-exposure" as const }
      : {}),
    unrealizedPnl,
  };
}

export function prepareLibraryAssessment(row: ReviewQueueItem): LibraryAssessmentRecord {
  const assessed = assess(row);
  return {
    ...assessed,
    pnl: assessed.pnl?.toString() ?? null,
    exposure: assessed.exposure?.toString() ?? null,
    unrealizedPnl: assessed.unrealizedPnl?.toString() ?? null,
  };
}

function isRoomFxSnapshot(snapshot: LibraryFxSnapshot): snapshot is RoomFxSnapshot {
  return typeof snapshot.source === "string";
}

function parseRate(value: unknown): Decimal | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  try {
    const parsed = new Decimal(value);
    return parsed.isFinite() && parsed.gt(0) ? parsed : null;
  } catch {
    return null;
  }
}

function snapshotRate(snapshot: LibraryFxSnapshot, currency: string): Decimal | null {
  if (currency === "CNY") return new Decimal(1);
  const rates = snapshot.rates;
  if (!rates || typeof rates !== "object") return null;
  const keys = isRoomFxSnapshot(snapshot)
    ? [`${currency}/CNY`, `${currency}:CNY`, currency]
    : [currency];
  const raw = keys
    .map(key => (rates as Readonly<Record<string, unknown>>)[key])
    .find(value => value !== undefined);
  return parseRate(raw);
}

export function fxConversion(currency: string, targetCurrency: RoomTargetCurrency, snapshot?: LibraryFxSnapshot): Conversion {
  if (currency === targetCurrency) return { rate: new Decimal(1) };
  if (!snapshot) return { rate: null, reason: "missing-fx" };
  if (isRoomFxSnapshot(snapshot) && snapshot.status !== "complete") {
    return { rate: null, reason: "missing-fx" };
  }
  const sourceRate = snapshotRate(snapshot, currency);
  const targetRate = snapshotRate(snapshot, targetCurrency);
  if (!sourceRate || !targetRate) {
    return { rate: null, reason: "invalid-fx" };
  }
  return { rate: sourceRate.div(targetRate) };
}

function reasonText(kind: "payoff" | "profitFactor", wins: number, losses: number): string {
  if (wins === 0) return kind === "payoff" ? "无盈利样本，无法计算盈亏比" : "无盈利样本，无法计算利润因子";
  if (losses === 0) return kind === "payoff" ? "无亏损样本，无法计算盈亏比" : "无亏损样本，无法计算利润因子";
  return "可计算样本不足，无法计算" + (kind === "payoff" ? "盈亏比" : "利润因子");
}

function calculateMetricSet(
  assessments: Assessment[],
  options: { targetCurrency?: RoomTargetCurrency; snapshot?: LibraryFxSnapshot } = {},
): LibraryPerformanceMetricSet {
  const metrics: LibraryPerformanceMetricSet = {
    ...EMPTY_METRIC_SET,
    exclusionReasons: {},
    returnExclusionReasons: {},
  };
  let net = new Decimal(0);
  let returnNet = new Decimal(0);
  let exposure = new Decimal(0);
  let grossProfit = new Decimal(0);
  let grossLoss = new Decimal(0);
  let positiveCount = 0;
  let negativeCount = 0;
  let breakEvenCount = 0;
  for (const assessment of assessments) {
    const isClosed = assessment.status === "closed";
    const conversion = options.targetCurrency
      ? fxConversion(assessment.currency, options.targetCurrency, options.snapshot)
      : { rate: new Decimal(1) };
    let trustedForMetric = false;
    let convertedPnl: Decimal | null = null;

    if (!isClosed) {
      increment(metrics.exclusionReasons, "open");
      increment(metrics.returnExclusionReasons, "open");
    } else if (assessment.pnl === null || assessment.closedPnlReason) {
      const reason = assessment.closedPnlReason ?? "invalid-pnl";
      increment(metrics.exclusionReasons, reason);
      increment(metrics.returnExclusionReasons, reason);
    } else if (!conversion.rate) {
      const reason = conversion.reason ?? "missing-fx";
      increment(metrics.exclusionReasons, reason);
      increment(metrics.returnExclusionReasons, reason);
    } else {
      trustedForMetric = true;
      convertedPnl = assessment.pnl.times(conversion.rate);
      metrics.netPnlSampleCount += 1;
      net = net.plus(convertedPnl);
      if (convertedPnl.gt(0)) {
        positiveCount += 1;
        grossProfit = grossProfit.plus(convertedPnl);
      } else if (convertedPnl.lt(0)) {
        negativeCount += 1;
        grossLoss = grossLoss.plus(convertedPnl.abs());
      } else {
        breakEvenCount += 1;
      }
    }

    const validExposure = assessment.exposure !== null && assessment.exposure.gt(0);
    if (trustedForMetric && validExposure && conversion.rate && convertedPnl) {
      const convertedExposure = assessment.exposure!.times(conversion.rate);
      if (convertedExposure.isFinite() && convertedExposure.gt(0)) {
        metrics.returnSampleCount += 1;
        returnNet = returnNet.plus(convertedPnl);
        exposure = exposure.plus(convertedExposure);
        continue;
      }
      increment(metrics.returnExclusionReasons, "invalid-exposure");
      continue;
    }

    if (trustedForMetric) {
      if (!conversion.rate) {
        increment(metrics.returnExclusionReasons, conversion.reason ?? "missing-fx");
      } else {
        increment(metrics.returnExclusionReasons, assessment.exposureReason ?? "invalid-exposure");
      }
    }
  }

  metrics.netPnl = metrics.netPnlSampleCount > 0 ? net.toString() : null;
  metrics.grossExposure = metrics.returnSampleCount > 0 ? exposure.toString() : null;
  metrics.returnSampleNetPnl = metrics.returnSampleCount > 0 ? returnNet.toString() : null;
  metrics.weightedReturn = metrics.returnSampleCount > 0 && exposure.gt(0)
    ? returnNet.div(exposure).times(100).toString()
    : null;
  metrics.wins = positiveCount;
  metrics.losses = negativeCount;
  metrics.breakEven = breakEvenCount;
  const denominator = positiveCount + negativeCount + breakEvenCount;
  metrics.winRate = denominator > 0 ? { wins: positiveCount, denominator } : null;
  metrics.grossProfit = metrics.netPnlSampleCount > 0 ? grossProfit.toString() : null;
  metrics.grossLoss = metrics.netPnlSampleCount > 0 ? grossLoss.toString() : null;
  metrics.averageWin = positiveCount > 0 ? grossProfit.div(positiveCount).toString() : null;
  metrics.averageLoss = negativeCount > 0 ? grossLoss.div(negativeCount).toString() : null;
  metrics.payoff = positiveCount > 0 && negativeCount > 0 && !grossLoss.isZero()
    ? grossProfit.div(positiveCount).div(grossLoss.div(negativeCount)).toString()
    : null;
  metrics.payoffReason = metrics.payoff === null
    ? reasonText("payoff", positiveCount, negativeCount)
    : null;
  metrics.profitFactor = negativeCount > 0 && !grossLoss.isZero()
    ? grossProfit.div(grossLoss).toString()
    : null;
  metrics.profitFactorReason = metrics.profitFactor === null
    ? reasonText("profitFactor", positiveCount, negativeCount)
    : null;
  metrics.excludedCount = assessments.length - metrics.netPnlSampleCount;
  metrics.returnExcludedCount = assessments.length - metrics.returnSampleCount;
  return metrics;
}

function groupAssessments(
  assessments: Assessment[],
  keyFor: (assessment: Assessment) => string,
) {
  const groups = new Map<string, Assessment[]>();
  for (const assessment of assessments) {
    const key = keyFor(assessment);
    const group = groups.get(key);
    if (group) group.push(assessment);
    else groups.set(key, [assessment]);
  }
  return groups;
}

function rawGroup(
  key: string,
  assessments: Assessment[],
): LibraryPerformanceCurrencyGroup {
  const first = assessments[0];
  const metrics = calculateMetricSet(assessments);
  return {
    key,
    currency: first.currency,
    tradeNature: first.scope.tradeNature,
    simulationRunId: first.scope.simulationRunId,
    ...(first.scope.canonicalAccount ? { canonicalAccount: first.scope.canonicalAccount } : {}),
    sampleCount: assessments.length,
    closedCount: assessments.filter(({ status }) => status === "closed").length,
    openCount: assessments.filter(({ status }) => status === "open").length,
    ...metrics,
  };
}

function comparableGroup(
  key: string,
  assessments: Assessment[],
  snapshot?: LibraryFxSnapshot,
): LibraryPerformanceComparableGroup {
  const first = assessments[0];
  const metrics = calculateMetricSet(assessments, { targetCurrency: "CNY", snapshot });
  return {
    key,
    currency: "CNY",
    tradeNature: first.scope.tradeNature,
    simulationRunId: first.scope.simulationRunId,
    ...(first.scope.canonicalAccount ? { canonicalAccount: first.scope.canonicalAccount } : {}),
    sourceCurrencies: [...new Set(assessments.map(assessment => assessment.currency))].sort(),
    sampleCount: assessments.length,
    closedCount: assessments.filter(({ status }) => status === "closed").length,
    openCount: assessments.filter(({ status }) => status === "open").length,
    ...metrics,
  };
}

function targetGroup(
  key: string,
  assessments: Assessment[],
  snapshot: LibraryFxSnapshot | undefined,
  targetCurrency: RoomTargetCurrency,
): LibraryPerformanceTargetGroup {
  const group = comparableGroup(key, assessments, snapshot);
  return {
    ...group,
    currency: targetCurrency,
    ...calculateMetricSet(assessments, { targetCurrency, snapshot }),
  };
}

function blankCnySummary(
  assessments: Assessment[],
  reason: LibraryPerformanceCnySummary["reason"],
  scopeCount: number,
): LibraryPerformanceCnySummary {
  const sample = assessments.length;
  const closed = assessments.filter(({ status }) => status === "closed").length;
  const open = sample - closed;
  const first = assessments[0];
  return {
    key: "cny",
    currency: "CNY",
    tradeNature: first?.scope.tradeNature ?? "unknown",
    simulationRunId: first?.scope.simulationRunId ?? null,
    ...(first?.scope.canonicalAccount ? { canonicalAccount: first.scope.canonicalAccount } : {}),
    sourceCurrencies: [...new Set(assessments.map(assessment => assessment.currency))].sort(),
    sampleCount: sample,
    closedCount: closed,
    openCount: open,
    ...EMPTY_METRIC_SET,
    exclusionReasons: {},
    returnExclusionReasons: {},
    available: false,
    reason,
    scopeCount,
  };
}

function blankTargetSummary(
  assessments: Assessment[],
  targetCurrency: RoomTargetCurrency,
  reason: LibraryPerformanceTargetSummary["reason"],
  scopeCount: number,
): LibraryPerformanceTargetSummary {
  const sample = assessments.length;
  const closed = assessments.filter(({ status }) => status === "closed").length;
  const first = assessments[0];
  return {
    key: targetCurrency.toLowerCase(),
    currency: targetCurrency,
    tradeNature: first?.scope.tradeNature ?? "unknown",
    simulationRunId: first?.scope.simulationRunId ?? null,
    ...(first?.scope.canonicalAccount ? { canonicalAccount: first.scope.canonicalAccount } : {}),
    sourceCurrencies: [...new Set(assessments.map(assessment => assessment.currency))].sort(),
    sampleCount: sample,
    closedCount: closed,
    openCount: sample - closed,
    ...EMPTY_METRIC_SET,
    exclusionReasons: {},
    returnExclusionReasons: {},
    available: false,
    reason,
    scopeCount,
  };
}

function summarizeTargetGroups(
  assessments: Assessment[],
  groups: LibraryPerformanceTargetGroup[],
  targetCurrency: RoomTargetCurrency,
): LibraryPerformanceTargetSummary {
  if (groups.length === 0) return blankTargetSummary(assessments, targetCurrency, "empty", 0);
  if (groups.length > 1) return blankTargetSummary(assessments, targetCurrency, "multiple-scopes", groups.length);
  const group = groups[0];
  const reason = group.netPnlSampleCount === 0
    ? group.exclusionReasons["missing-fx"] !== undefined || group.exclusionReasons["invalid-fx"] !== undefined
      ? "missing-fx" as const
      : "no-trusted-closed" as const
    : null;
  return { ...group, available: reason === null, reason, scopeCount: 1 };
}

function openGroup(
  key: string,
  assessments: Assessment[],
): LibraryPerformanceOpenGroup {
  const first = assessments[0];
  const withUnrealized = assessments.filter(({ unrealizedPnl }) => unrealizedPnl !== null);
  const total = withUnrealized.reduce(
    (sum, assessment) => sum.plus(assessment.unrealizedPnl!),
    new Decimal(0),
  );
  const holdingQuotes = withUnrealized.flatMap(item => item.holdingQuote ? [item.holdingQuote] : []);
  return {
    key,
    currency: first.currency,
    tradeNature: first.scope.tradeNature,
    simulationRunId: first.scope.simulationRunId,
    ...(first.scope.canonicalAccount ? { canonicalAccount: first.scope.canonicalAccount } : {}),
    count: assessments.length,
    withUnrealizedPnl: withUnrealized.length,
    unavailable: assessments.length - withUnrealized.length,
    unrealizedPnl: withUnrealized.length > 0 ? total.toString() : null,
    ...(holdingQuotes.length > 0 ? { holdingQuotes } : {}),
  };
}

/**
 * Summarize a queue slice without changing trade facts. Closed PnL comes from
 * summarizeTradeEpisode's trusted metrics; this layer only selects samples,
 * converts one immutable FX snapshot, and aggregates the selected values.
 */
export function summarizeLibraryPerformance(
  rows: ReviewQueueItem[],
  fxSnapshot?: LibraryFxSnapshot,
  targetCurrency: RoomTargetCurrency = "CNY",
): LibraryPerformanceSummary {
  return summarizeAssessments(rows.map(row => assess(row, true)), fxSnapshot, targetCurrency);
}

export function summarizeLibraryAssessments(
  records: readonly Assessment<string>[],
  fxSnapshot?: LibraryFxSnapshot,
  targetCurrency: RoomTargetCurrency = "CNY",
): LibraryPerformanceSummary {
  return summarizeAssessments(records.map(record => ({
    ...record,
    pnl: parseDecimal(record.pnl),
    exposure: parseDecimal(record.exposure),
    unrealizedPnl: parseDecimal(record.unrealizedPnl),
  })), fxSnapshot, targetCurrency);
}

function summarizeAssessments(
  assessments: Assessment[],
  fxSnapshot: LibraryFxSnapshot | undefined,
  targetCurrency: RoomTargetCurrency,
): LibraryPerformanceSummary {
  const rawCurrencyGroups = [...groupAssessments(
    assessments,
    assessment => `${assessment.scope.key}|${encodePart(assessment.currency)}`,
  ).entries()]
    .map(([key, group]) => rawGroup(key, group))
    .sort((left, right) => left.key.localeCompare(right.key));
  const comparableGroups = [...groupAssessments(assessments, assessment => assessment.scope.key).entries()]
    .map(([key, group]) => comparableGroup(key, group, fxSnapshot))
    .sort((left, right) => left.key.localeCompare(right.key));
  const targetGroups: LibraryPerformanceTargetGroup[] = targetCurrency === "CNY"
    ? comparableGroups
    : [...groupAssessments(assessments, assessment => assessment.scope.key).entries()]
      .map(([key, group]) => targetGroup(key, group, fxSnapshot, targetCurrency))
      .sort((left, right) => left.key.localeCompare(right.key));

  let cny: LibraryPerformanceCnySummary;
  if (comparableGroups.length === 0) {
    cny = blankCnySummary(assessments, "empty", 0);
  } else if (comparableGroups.length > 1) {
    cny = blankCnySummary(assessments, "multiple-scopes", comparableGroups.length);
  } else {
    const group = comparableGroups[0];
    const unavailableReason = group.netPnlSampleCount === 0
      ? group.exclusionReasons["missing-fx"] !== undefined || group.exclusionReasons["invalid-fx"] !== undefined
        ? "missing-fx" as const
        : "no-trusted-closed" as const
      : null;
    cny = {
      ...group,
      available: unavailableReason === null,
      reason: unavailableReason,
      scopeCount: 1,
    };
  }

  const rawTrusted = assessments.filter(assessment => assessment.pnl !== null && !assessment.closedPnlReason);
  const rawReturnEligible = rawTrusted.filter(assessment => assessment.exposure !== null && assessment.exposure.gt(0));
  const cnyNetPnlEligible = comparableGroups.reduce((sum, group) => sum + group.netPnlSampleCount, 0);
  const cnyReturnEligible = comparableGroups.reduce((sum, group) => sum + group.returnSampleCount, 0);
  const sample: LibraryPerformanceSampleCoverage = {
    total: assessments.length,
    closed: assessments.filter(({ status }) => status === "closed").length,
    open: assessments.filter(({ status }) => status === "open").length,
    trustedClosed: rawTrusted.length,
    returnEligible: rawReturnEligible.length,
    cnyNetPnlEligible,
    cnyReturnEligible,
    excluded: assessments.length - rawTrusted.length,
    returnExcluded: assessments.length - rawReturnEligible.length,
  };

  const openAssessments = assessments.filter(({ status }) => status === "open");
  const openGroups = [...groupAssessments(
    openAssessments,
    assessment => `${assessment.scope.key}|${encodePart(assessment.currency)}`,
  ).entries()]
    .map(([key, group]) => openGroup(key, group))
    .sort((left, right) => left.key.localeCompare(right.key));
  const openWithPnl = openAssessments.filter(({ unrealizedPnl }) => unrealizedPnl !== null);
  const openComparable = openGroups.length === 1 && openWithPnl.length > 0;
  const open: LibraryPerformanceOpen = {
    count: openAssessments.length,
    withUnrealizedPnl: openWithPnl.length,
    unavailable: openAssessments.length - openWithPnl.length,
    unrealizedPnl: openComparable ? openGroups[0].unrealizedPnl : null,
    groups: openGroups,
  };

  const target = targetCurrency === "CNY" ? cny : summarizeTargetGroups(assessments, targetGroups, targetCurrency);
  return { sample, rawCurrencyGroups, comparableGroups, cny, target, open };
}

/**
 * Returns whether one library slice can be ordered by comparable performance.
 * Canonical TradingView rows are account-scoped: their source runs remain
 * provenance and therefore do not require a run selection.
 */
export function canSortLibraryPerformance(
  rows: ReviewQueueItem[],
  selectedRunId: string | null,
): LibraryPerformanceSortAvailability {
  if (rows.length === 0) return { allowed: false, reason: "没有可排序的回合" };

  const scopes = rows.map(scopeOf);
  const scopeKeys = new Set(scopes.map(scope => scope.key));
  if (scopeKeys.size > 1) {
    return { allowed: false, reason: "当前范围包含多个交易性质或模拟运行" };
  }

  const scope = scopes[0];
  if (scope.tradeNature === "simulation") {
    const selected = selectedRunId?.trim().toLocaleLowerCase() ?? "";
    if (scope.canonicalAccount === "tradingview") {
      return selected && selected !== "all"
        ? { allowed: false, reason: "所选模拟运行与当前回合不一致" }
        : { allowed: true, reason: null };
    }
    if (!selected || selected === "all") {
      return { allowed: false, reason: "请先选择模拟运行" };
    }
    if (scope.simulationRunId !== selectedRunId) {
      return { allowed: false, reason: "所选模拟运行与当前回合不一致" };
    }
  }

  return { allowed: true, reason: null };
}

/** Alias for callers that name aggregate builders consistently with the queue. */
export const buildLibraryPerformance = summarizeLibraryPerformance;
