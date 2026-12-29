"use client";

import { memo, useMemo, type ComponentProps, type RefObject } from "react";

import type { CoverageSegment, DailyCandleRecord } from "../../lib/market/contracts";
import type { MarketReadIssue } from "../../lib/market/types";
import type { MarketDataSyncStatus } from "../../lib/market/sync-status";
import { buildInsightEpisodeFacts } from "../../lib/insights/episode-facts";
import { buildPatternInsightReport } from "../../lib/insights/insight-engine";
import type { TagSuggestionRecord } from "../../lib/insights/types";
import { filterTradeLibraryEntriesByScope, type ReviewSummaryRange } from "../../lib/reviews/review-summary";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import { PatternInsights, type Category, type PathDataState } from "../insights/pattern-insights";
import styles from "../insights/pattern-insights.module.css";
import type { WorkspaceInsightStrategyReturn } from "./use-workspace-insights";

type PatternInsightsProps = ComponentProps<typeof PatternInsights>;

const DAILY_READ_FAILURES = new Set<MarketDataSyncStatus>([
  "storage-error", "source-unavailable", "source-forbidden", "source-rate-limited",
  "invalid-response", "error",
]);

function pathDataStateForInstrumentIds(
  instrumentIds: ReadonlySet<string>,
  dailyStatuses: Record<string, MarketDataSyncStatus>,
  hydratedMarketIds: ReadonlySet<string>,
): PathDataState {
  const ids = [...instrumentIds];
  const statuses = ids.map(id => dailyStatuses[id]);
  if (statuses.some(status => status !== undefined && DAILY_READ_FAILURES.has(status))) return "failed";
  if (ids.some(id => !hydratedMarketIds.has(id)) || statuses.some(status => status === "syncing")) return "loading";
  return "ready";
}

export type WorkspaceInsightsPatternsProps = Pick<PatternInsightsProps,
  | "onConfirmSuggestion"
  | "onEditSuggestion"
  | "onRejectSuggestion"
  | "onRevokeSuggestion"
  | "initialOutcomeView"
  | "initialEpisodeGroups"
> & {
  historyReadIssue?: (id: string) => MarketReadIssue | undefined;
  onRetryHistory?: (ids: string[]) => void;
  range: ReviewSummaryRange;
  summaryScope: string;
  scopedTradeLibraryEntries: TradeLibraryEntry[];
  marketDataCandles: Record<string, DailyCandleRecord[]>;
  marketDataStatuses: Record<string, MarketDataSyncStatus>;
  marketDataDailyStatuses: Record<string, MarketDataSyncStatus>;
  hydratedMarketIds: ReadonlySet<string>;
  suggestionDecisions: TagSuggestionRecord[];
  dailyCoverageByInstrument: Record<string, CoverageSegment[]>;
  strategyReturn: RefObject<WorkspaceInsightStrategyReturn | null>;
  suggestions: TagSuggestionRecord[];
  suggestionsReady: boolean;
  insightEpisodeContexts: Record<string, {
    instrumentId: string;
    instrumentName: string;
    instrumentSymbol: string;
    episodeLabel: string;
    dateRange: string;
  }>;
  onOpenEpisode: (instrumentId: string, episodeId: string) => void;
  category: Category;
  onCategoryChange: (category: Category) => void;
};

export const WorkspaceInsightsPatterns = memo(function WorkspaceInsightsPatterns({
  range,
  historyReadIssue,
  onRetryHistory,
  summaryScope,
  scopedTradeLibraryEntries,
  marketDataCandles,
  marketDataStatuses,
  marketDataDailyStatuses,
  hydratedMarketIds,
  suggestionDecisions,
  dailyCoverageByInstrument,
  strategyReturn,
  suggestions,
  suggestionsReady,
  insightEpisodeContexts,
  onOpenEpisode,
  category,
  onCategoryChange,
  ...actions
}: WorkspaceInsightsPatternsProps) {
  // The cache intentionally belongs to this mounted, lazy analysis boundary.
  // It is discarded whenever a source changes, matching the former hook cache.
  const resolveAnalysis = useMemo(() => {
    const cache = new Map<string, {
      facts: ReturnType<typeof buildInsightEpisodeFacts>["facts"];
      excluded: ReturnType<typeof buildInsightEpisodeFacts>["excluded"];
      report: ReturnType<typeof buildPatternInsightReport>;
      ids: Set<string>;
      instrumentIds: Set<string>;
    }>();
    return (selectedRange: ReviewSummaryRange) => {
      const key = JSON.stringify([summaryScope, selectedRange.id, selectedRange.startDate, selectedRange.endDate]);
      const cached = cache.get(key);
      if (cached) return cached;
      const entries = filterTradeLibraryEntriesByScope(scopedTradeLibraryEntries, summaryScope, selectedRange);
      const ids = new Set(entries.flatMap(entry => entry.episodes.map(item => item.episode.id)));
      const instrumentIds = new Set(entries.map(entry => entry.instrument.id));
      const result = buildInsightEpisodeFacts(entries, marketDataCandles, marketDataStatuses, suggestionDecisions, dailyCoverageByInstrument);
      const value = {
        facts: result.facts,
        excluded: result.excluded,
        report: buildPatternInsightReport(result.facts, result.excluded),
        ids,
        instrumentIds,
      };
      cache.set(key, value);
      return value;
    };
  }, [dailyCoverageByInstrument, marketDataCandles, marketDataStatuses, scopedTradeLibraryEntries, suggestionDecisions, summaryScope]);
  const analysis = resolveAnalysis(range);
  const pathDataState: PathDataState = useMemo(() => {
    const state = pathDataStateForInstrumentIds(analysis.instrumentIds, marketDataDailyStatuses, hydratedMarketIds);
    if (state !== "ready") return state;
    return analysis.report.formalInsights.concat(analysis.report.earlySignals, analysis.report.descriptiveStatistics)
      .some(item => item.pathSampleCount < item.sampleCount) ? "incomplete" : "ready";
  }, [analysis.instrumentIds, analysis.report, hydratedMarketIds, marketDataDailyStatuses]);
  const pathDataStateByInsight = useMemo(() => {
    const factsByEpisode = new Map(analysis.facts.map(fact => [fact.episodeId, fact]));
    const insights = analysis.report.formalInsights.concat(analysis.report.earlySignals, analysis.report.descriptiveStatistics);
    return Object.fromEntries(insights.map(insight => {
      const instrumentIds = new Set(
        [...insight.evidenceEpisodeIds, ...insight.counterexampleEpisodeIds]
          .map(id => factsByEpisode.get(id)?.instrumentId)
          .filter((id): id is string => Boolean(id)),
      );
      const state = pathDataStateForInstrumentIds(instrumentIds.size > 0 ? instrumentIds : analysis.instrumentIds, marketDataDailyStatuses, hydratedMarketIds);
      return [insight.id, state === "ready" && insight.pathSampleCount < insight.sampleCount ? "incomplete" : state];
    }));
  }, [analysis.facts, analysis.instrumentIds, analysis.report, hydratedMarketIds, marketDataDailyStatuses]);

  const failed: string[] = [];
  let denied = 0;
  let calendar = 0;
  for (const id of analysis.instrumentIds) {
    switch (historyReadIssue?.(id)) {
      case "failed": failed.push(id); break;
      case "denied": denied++; break;
      case "calendar": calendar++; break;
    }
  }
  const retrying = failed.some(id => !hydratedMarketIds.has(id));
  return (
    <>
      {(failed.length > 0 || denied > 0 || calendar > 0) && (
        <div role="status" className={styles.readIssue}>
          <span>
            {failed.length > 0 && `本范围有 ${failed.length} 个标的日线读取失败。`}
            {denied > 0 && `无权读取 ${denied} 个标的的日线。`}
            {calendar > 0 && `交易日历信息不足，无法确认 ${calendar} 个标的的日线范围。`}
            部分交易路径可能不完整。
          </span>
          {failed.length > 0 && onRetryHistory && (
            <button type="button" className="secondary-action" disabled={retrying} onClick={() => onRetryHistory(failed)}>
              {retrying ? "正在重试…" : "重试读取行情"}
            </button>
          )}
        </div>
      )}
      <PatternInsights
        {...actions}
        report={analysis.report}
        facts={analysis.facts}
        strategyReturn={strategyReturn}
        scopedEpisodeIds={analysis.ids}
        pathDataState={pathDataState}
        pathDataStateByInsight={pathDataStateByInsight}
        suggestions={suggestionsReady ? suggestions.filter(suggestion => analysis.ids.has(suggestion.episodeId)) : []}
        episodeContexts={insightEpisodeContexts}
        onOpenEpisode={onOpenEpisode}
        category={category}
        onCategoryChange={onCategoryChange}
      />
    </>
  );
});
