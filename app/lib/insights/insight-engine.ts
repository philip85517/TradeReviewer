import Decimal from "decimal.js";

import { reviewTagLabel } from "../reviews/review-tags";
import type {
  InsightEpisodeExclusion,
  InsightEpisodeFact,
} from "./episode-facts";
import {
  buildOutcomeStructureReport,
  type OutcomeStructureReport,
} from "./outcome-structure";
import {
  buildOutcomeDiagnosticsReport,
  type OutcomeDiagnosticsReport,
} from "./outcome-diagnostics";
import {
  buildIpoBreakdownReport,
  type IpoBreakdownReport,
} from "./ipo-breakdown";
import {
  buildMarketBreakdownReport,
  type MarketBreakdownReport,
} from "./market-breakdown";
import type { InsightSampleChain } from "./outcome-structure";

export type InsightMetricBasis = "r-multiple" | "return-percent";
export type InsightConfidence =
  | "early-signal"
  | "usable"
  | "high-confidence";
export type InsightCategory =
  | "condition"
  | "pattern"
  | "execution-psychology";

export type InsightDimension = {
  kind: "market" | "direction" | "holding-period" | "confirmed-tag";
  id: string;
  value: string;
  label: string;
};

export type PatternInsight = {
  id: string;
  category: InsightCategory;
  dimension: InsightDimension;
  confidence: InsightConfidence;
  metricBasis: InsightMetricBasis;
  sampleCount: number;
  baselineCount: number;
  sampleChain?: InsightSampleChain;
  timeRange: { start: string; end: string };
  medianTagged: string;
  medianBaseline: string | null;
  medianDifference: string | null;
  winRate: string;
  netPnl: string;
  pathSampleCount: number;
  medianMfePercent: string | null;
  medianMaePercent: string | null;
  medianGivebackPercent: string | null;
  planAdherenceRate: string | null;
  evidenceEpisodeIds: string[];
  counterexampleEpisodeIds: string[];
  baselineEpisodeIds: string[];
  conclusion: string;
  tagDictionaryVersion: number | null;
  ruleVersions: Array<{ ruleId: string; ruleVersion: number }>;
  calculationVersion: 1;
};

export type PatternInsightReport = {
  metricBasis: InsightMetricBasis;
  formalInsights: PatternInsight[];
  earlySignals: PatternInsight[];
  descriptiveStatistics: PatternInsight[];
  excluded: InsightEpisodeExclusion[];
  sampleChain?: InsightSampleChain;
  outcomeStructure?: OutcomeStructureReport;
  outcomeDiagnostics?: OutcomeDiagnosticsReport;
  ipoBreakdown?: IpoBreakdownReport;
  marketBreakdown?: MarketBreakdownReport;
  calculationVersion: 1;
};

type CandidateDefinition = {
  id: string;
  category: InsightCategory;
  dimension: InsightDimension;
  matches: (fact: InsightEpisodeFact) => boolean;
  eligible?: (fact: InsightEpisodeFact) => boolean;
  tagDictionaryVersion?: number;
};

const PATTERN_TAGS = new Set([
  "breakout",
  "pullback",
  "bull-flag",
  "trading-range",
]);
const EXECUTION_TAGS = new Set([
  "planned",
  "scale-in",
  "fomo",
  "fear",
]);

function metricValue(
  fact: InsightEpisodeFact,
  basis: InsightMetricBasis,
) {
  return basis === "r-multiple" ? fact.rMultiple : fact.returnPercent;
}

function median(values: string[]) {
  const sorted = values
    .map((value) => new Decimal(value))
    .sort((a, b) => a.comparedTo(b));
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return sorted[middle - 1].plus(sorted[middle]).div(2);
}

function nullableMedian(values: Array<string | null>) {
  const available = values.filter((value): value is string => value !== null);
  return available.length > 0 ? median(available).toString() : null;
}

function displayMetric(value: Decimal) {
  return value.toDecimalPlaces(2).toString();
}

function confidenceFor(
  sampleCount: number,
  baselineCount: number,
): InsightConfidence {
  if (sampleCount < 5) return "early-signal";
  if (sampleCount >= 10 && baselineCount >= 3) {
    return "high-confidence";
  }
  return "usable";
}

function conditionCandidates(facts: InsightEpisodeFact[]) {
  const markets = [...new Set(facts.map(({ market }) => market))].sort();
  const marketLabels: Record<string, string> = {
    US: "美股",
    HK: "港股",
    "CN-SH": "沪市",
    "CN-SZ": "深市",
  };
  const candidates: CandidateDefinition[] = markets.map((market) => ({
    id: `market:${market}`,
    category: "condition",
    dimension: {
      kind: "market",
      id: "market",
      value: market,
      label: marketLabels[market] ?? market,
    },
    matches: (fact) => fact.market === market,
  }));
  for (const direction of ["long", "short"] as const) {
    candidates.push({
      id: `direction:${direction}`,
      category: "condition",
      dimension: {
        kind: "direction",
        id: "direction",
        value: direction,
        label: direction === "long" ? "多头回合" : "空头回合",
      },
      matches: (fact) => fact.direction === direction,
    });
  }
  candidates.push(
    {
      id: "holding-period:short",
      category: "condition",
      dimension: {
        kind: "holding-period",
        id: "holding-period",
        value: "short",
        label: "短持（≤5天）",
      },
      matches: (fact) => new Decimal(fact.holdingDays).lte(5),
    },
    {
      id: "holding-period:long",
      category: "condition",
      dimension: {
        kind: "holding-period",
        id: "holding-period",
        value: "long",
        label: "长持（>5天）",
      },
      matches: (fact) => new Decimal(fact.holdingDays).gt(5),
    },
  );
  return candidates;
}

function tagCandidates(facts: InsightEpisodeFact[]) {
  const tags = [
    ...new Set(facts.flatMap(({ confirmedTagIds }) => confirmedTagIds)),
  ].sort();
  return tags.flatMap<CandidateDefinition>((tagId) => {
    const category = PATTERN_TAGS.has(tagId)
      ? "pattern"
      : EXECUTION_TAGS.has(tagId)
        ? "execution-psychology"
        : null;
    if (!category) return [];
    const dictionaryVersions = [
      ...new Set(
        facts
          .filter(({ confirmedTagIds }) =>
            confirmedTagIds.includes(tagId),
          )
          .flatMap((fact) =>
            factTagDictionaryVersions(fact, tagId),
          ),
      ),
    ].sort((a, b) => a - b);
    return dictionaryVersions.map((dictionaryVersion) => ({
      id: `tag:${tagId}:dictionary-v${dictionaryVersion}`,
      category,
      dimension: {
        kind: "confirmed-tag",
        id: "confirmed-tag",
        value: tagId,
        label: reviewTagLabel(tagId),
      },
      matches: (fact) => {
        const versions = factTagDictionaryVersions(fact, tagId);
        return (
          fact.confirmedTagIds.includes(tagId) &&
          versions.length === 1 &&
          versions[0] === dictionaryVersion
        );
      },
      eligible: (fact) => {
        if (!fact.confirmedTagIds.includes(tagId)) {
          return fact.tagDictionaryVersion === dictionaryVersion;
        }
        const versions = factTagDictionaryVersions(fact, tagId);
        return (
          versions.length === 1 &&
          versions[0] === dictionaryVersion
        );
      },
      tagDictionaryVersion: dictionaryVersion,
    }));
  });
}

function factTagDictionaryVersions(
  fact: InsightEpisodeFact,
  tagId: string,
) {
  const suggestionVersions = fact.confirmedRuleVersions
    .filter((item) => item.tagId === tagId)
    .map((item) => item.tagDictionaryVersion);
  return suggestionVersions.length > 0
    ? [...new Set(suggestionVersions)]
    : [fact.tagDictionaryVersion];
}

function uniqueRuleVersions(
  sample: InsightEpisodeFact[],
  tagId: string,
) {
  const values = sample
    .flatMap(({ confirmedRuleVersions }) => confirmedRuleVersions)
    .filter((item) => item.tagId === tagId)
    .map(({ ruleId, ruleVersion }) => ({ ruleId, ruleVersion }));
  return [
    ...new Map(
      values.map((item) => [
        `${item.ruleId}:${item.ruleVersion}`,
        item,
      ]),
    ).values(),
  ].sort(
    (a, b) =>
      a.ruleId.localeCompare(b.ruleId) ||
      a.ruleVersion - b.ruleVersion,
  );
}

function buildInsight(
  definition: CandidateDefinition,
  facts: InsightEpisodeFact[],
  basis: InsightMetricBasis,
  upstreamExclusions: InsightEpisodeExclusion[] = [],
): PatternInsight | null {
  const eligibleFacts = definition.eligible
    ? facts.filter(definition.eligible)
    : facts;
  const sample = eligibleFacts.filter(definition.matches);
  if (sample.length < 3) return null;
  const baseline = eligibleFacts.filter(
    (fact) => !definition.matches(fact),
  );
  const sampleMetrics = sample.map(
    (fact) => metricValue(fact, basis) as string,
  );
  const medianTagged = median(sampleMetrics);
  const hasBaseline = baseline.length >= 3;
  const medianBaseline = hasBaseline
    ? median(
        baseline.map((fact) => metricValue(fact, basis) as string),
      )
    : null;
  const difference = medianBaseline
    ? medianTagged.minus(medianBaseline)
    : null;
  const positive = sample.filter((fact) =>
    new Decimal(metricValue(fact, basis) as string).gt(0),
  );
  const comparisonThreshold = medianBaseline ?? new Decimal(0);
  const supportsConclusion = (fact: InsightEpisodeFact) => {
    const value = new Decimal(metricValue(fact, basis) as string);
    return difference?.isNegative()
      ? value.lt(comparisonThreshold)
      : value.gt(comparisonThreshold);
  };
  const evidence = sample.filter(supportsConclusion);
  const counterexamples = sample.filter(
    (fact) => !supportsConclusion(fact),
  );
  const plannedCount = sample.filter((fact) =>
    fact.confirmedTagIds.includes("planned"),
  ).length;
  const metricLabel = basis === "r-multiple" ? "R" : "收益率";
  const metricUnit = basis === "r-multiple" ? "R" : "%";
  const differenceUnit = basis === "r-multiple" ? "R" : "个百分点";
  const conclusion =
    medianBaseline === null
      ? `${definition.dimension.label}当前仅显示描述统计，中位${metricLabel}为 ${displayMetric(medianTagged)}${metricUnit}；基准样本不足，不比较差异。`
      : `${definition.dimension.label}样本的中位${metricLabel}为 ${displayMetric(medianTagged)}${metricUnit}，与基准组相差 ${displayMetric(difference as Decimal)}${differenceUnit}；这是描述性相关，不代表因果或未来结果。`;
  const isTag = definition.dimension.kind === "confirmed-tag";

  return {
    id: definition.id,
    category: definition.category,
    dimension: definition.dimension,
    confidence: confidenceFor(sample.length, baseline.length),
    metricBasis: basis,
    sampleCount: sample.length,
    baselineCount: baseline.length,
    sampleChain: {
      rangeCount: new Set([...facts.map(({ episodeId }) => episodeId), ...upstreamExclusions.map(({ episodeId }) => episodeId)]).size,
      eligibleCount: eligibleFacts.length,
      excludedCount: upstreamExclusions.length + facts.length - eligibleFacts.length,
      eligibleEpisodeIds: eligibleFacts.map(({ episodeId }) => episodeId),
      excluded: upstreamExclusions,
    },
    timeRange: {
      start: sample
        .map(({ startedAt }) => startedAt)
        .sort()[0],
      end: sample
        .map(({ endedAt }) => endedAt)
        .sort()
        .at(-1) as string,
    },
    medianTagged: medianTagged.toString(),
    medianBaseline: medianBaseline?.toString() ?? null,
    medianDifference: difference?.toString() ?? null,
    winRate: new Decimal(positive.length)
      .div(sample.length)
      .times(100)
      .toString(),
    netPnl: sample
      .reduce(
        (total, fact) => total.plus(fact.netPnl),
        new Decimal(0),
      )
      .toString(),
    pathSampleCount: sample.filter(
      ({ mfePercent, maePercent, givebackPercent }) =>
        mfePercent !== null &&
        maePercent !== null &&
        givebackPercent !== null,
    ).length,
    medianMfePercent: nullableMedian(
      sample.map(({ mfePercent }) => mfePercent),
    ),
    medianMaePercent: nullableMedian(
      sample.map(({ maePercent }) => maePercent),
    ),
    medianGivebackPercent: nullableMedian(
      sample.map(({ givebackPercent }) => givebackPercent),
    ),
    planAdherenceRate:
      plannedCount === 0
        ? null
        : new Decimal(plannedCount)
            .div(sample.length)
            .times(100)
            .toString(),
    evidenceEpisodeIds: evidence.map(({ episodeId }) => episodeId),
    counterexampleEpisodeIds: counterexamples.map(
      ({ episodeId }) => episodeId,
    ),
    baselineEpisodeIds: baseline.map(({ episodeId }) => episodeId),
    conclusion,
    tagDictionaryVersion: isTag
      ? definition.tagDictionaryVersion ?? null
      : null,
    ruleVersions: isTag
      ? uniqueRuleVersions(sample, definition.dimension.value)
      : [],
    calculationVersion: 1,
  };
}

function rank(a: PatternInsight, b: PatternInsight) {
  const confidenceRank: Record<InsightConfidence, number> = {
    "early-signal": 1,
    usable: 2,
    "high-confidence": 3,
  };
  const confidenceDifference =
    confidenceRank[b.confidence] - confidenceRank[a.confidence];
  if (confidenceDifference !== 0) return confidenceDifference;
  const effectA = new Decimal(a.medianDifference ?? 0).abs();
  const effectB = new Decimal(b.medianDifference ?? 0).abs();
  const effectDifference = effectB.comparedTo(effectA);
  if (effectDifference !== 0) return effectDifference;
  const smallerDifference =
    Math.min(b.sampleCount, b.baselineCount) -
    Math.min(a.sampleCount, a.baselineCount);
  if (smallerDifference !== 0) return smallerDifference;
  const recencyDifference = b.timeRange.end.localeCompare(a.timeRange.end);
  if (recencyDifference !== 0) return recencyDifference;
  return a.id.localeCompare(b.id);
}

export function buildPatternInsightReport(
  inputFacts: InsightEpisodeFact[],
  upstreamExclusions: InsightEpisodeExclusion[],
): PatternInsightReport {
  const rCoverage =
    inputFacts.length === 0
      ? 0
      : inputFacts.filter(({ rMultiple }) => rMultiple !== null).length /
        inputFacts.length;
  const metricBasis: InsightMetricBasis =
    rCoverage >= 0.8 ? "r-multiple" : "return-percent";
  const facts: InsightEpisodeFact[] = [];
  const missing: InsightEpisodeExclusion[] = [];
  const ambiguous = inputFacts
    .filter((fact) =>
      fact.confirmedTagIds.some(
        (tagId) =>
          factTagDictionaryVersions(fact, tagId).length > 1,
      ),
    )
    .map<InsightEpisodeExclusion>((fact) => ({
      episodeId: fact.episodeId,
      instrumentId: fact.instrumentId,
      instrumentName: fact.instrumentName,
      startedAt: fact.startedAt,
      endedAt: fact.endedAt,
      reason: "ambiguous-tag-provenance",
      reasonLabel: "标签版本归属不唯一，未进入该标签比较",
    }));
  for (const fact of inputFacts) {
    if (metricValue(fact, metricBasis) !== null) {
      facts.push(fact);
      continue;
    }
    missing.push({
      episodeId: fact.episodeId,
      instrumentId: fact.instrumentId,
      instrumentName: fact.instrumentName,
      startedAt: fact.startedAt,
      endedAt: fact.endedAt,
      reason: "missing-comparison-metric",
      reasonLabel: "缺少当前统计口径所需指标",
    });
  }

  const candidates = [
    ...conditionCandidates(facts),
    ...tagCandidates(facts),
  ]
    .map((definition) => buildInsight(definition, facts, metricBasis, [...upstreamExclusions, ...missing, ...ambiguous]))
    .filter((insight): insight is PatternInsight => insight !== null);

  const outcomeStructure = buildOutcomeStructureReport(inputFacts, upstreamExclusions);
  const outcomeDiagnostics = buildOutcomeDiagnosticsReport(outcomeStructure, inputFacts);
  const ipoBreakdown = buildIpoBreakdownReport(inputFacts, upstreamExclusions);
  const marketBreakdown = buildMarketBreakdownReport(
    inputFacts,
    upstreamExclusions,
    outcomeStructure,
    outcomeDiagnostics,
  );

  return {
    metricBasis,
    formalInsights: candidates
      .filter(
        ({ sampleCount, baselineCount }) =>
          sampleCount >= 5 && baselineCount >= 3,
      )
      .sort(rank),
    earlySignals: candidates
      .filter(
        ({ sampleCount }) => sampleCount >= 3 && sampleCount <= 4,
      )
      .sort(rank),
    descriptiveStatistics: candidates
      .filter(
        ({ sampleCount, baselineCount }) =>
          sampleCount >= 5 && baselineCount < 3,
      )
      .sort(rank),
    excluded: [...upstreamExclusions, ...missing, ...ambiguous],
    sampleChain: {
      rangeCount: new Set([...inputFacts.map(({ episodeId }) => episodeId), ...upstreamExclusions.map(({ episodeId }) => episodeId), ...missing.map(({ episodeId }) => episodeId), ...ambiguous.map(({ episodeId }) => episodeId)]).size,
      eligibleCount: facts.length,
      excludedCount: upstreamExclusions.length + missing.length + ambiguous.length,
      eligibleEpisodeIds: facts.map(({ episodeId }) => episodeId),
      excluded: [...upstreamExclusions, ...missing, ...ambiguous],
    },
    outcomeStructure,
    outcomeDiagnostics,
    ipoBreakdown,
    marketBreakdown,
    calculationVersion: 1,
  };
}
