"use client";

import { lazy, Suspense, useMemo, type ComponentProps, type ReactNode, type RefObject } from "react";

import type { CoverageSegment, DailyCandleRecord } from "../../lib/market/contracts";
import type { MarketDataSyncStatus } from "../../lib/market/sync-status";
import { buildInsightEpisodeFacts } from "../../lib/insights/episode-facts";
import { buildPatternInsightReport } from "../../lib/insights/insight-engine";
import type { TagSuggestionRecord } from "../../lib/insights/types";
import { filterTradeLibraryEntriesByScope, type ReviewSummaryRange } from "../../lib/reviews/review-summary";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import type { PatternInsights, Category } from "../insights/pattern-insights";
import type { WorkspaceInsightStrategyReturn } from "./use-workspace-insights";

const LazyPatternInsights = lazy(() => import("../insights/pattern-insights").then(module => ({ default: module.PatternInsights })));
type PatternInsightsProps = ComponentProps<typeof PatternInsights>;

export type WorkspaceInsightsPatternsProps = Pick<PatternInsightsProps,
  | "onConfirmSuggestion"
  | "onEditSuggestion"
  | "onRejectSuggestion"
  | "onRevokeSuggestion"
  | "initialOutcomeView"
> & {
  range: ReviewSummaryRange;
  summaryScope: string;
  scopedTradeLibraryEntries: TradeLibraryEntry[];
  marketDataCandles: Record<string, DailyCandleRecord[]>;
  marketDataStatuses: Record<string, MarketDataSyncStatus>;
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
  fallback: ReactNode;
};

export function WorkspaceInsightsPatterns({
  range,
  summaryScope,
  scopedTradeLibraryEntries,
  marketDataCandles,
  marketDataStatuses,
  suggestionDecisions,
  dailyCoverageByInstrument,
  strategyReturn,
  suggestions,
  suggestionsReady,
  insightEpisodeContexts,
  onOpenEpisode,
  category,
  onCategoryChange,
  fallback,
  ...actions
}: WorkspaceInsightsPatternsProps) {
  // The cache intentionally belongs to this mounted, lazy analysis boundary.
  // It is discarded whenever a source changes, matching the former hook cache.
  // eslint-disable-next-line react-hooks/immutability
  const resolveAnalysis = useMemo(() => {
    const cache = new Map<string, {
      facts: ReturnType<typeof buildInsightEpisodeFacts>["facts"];
      excluded: ReturnType<typeof buildInsightEpisodeFacts>["excluded"];
      report: ReturnType<typeof buildPatternInsightReport>;
      ids: Set<string>;
    }>();
    return (selectedRange: ReviewSummaryRange) => {
      const key = JSON.stringify([summaryScope, selectedRange.id, selectedRange.startDate, selectedRange.endDate]);
      const cached = cache.get(key);
      if (cached) return cached;
      const entries = filterTradeLibraryEntriesByScope(scopedTradeLibraryEntries, summaryScope, selectedRange);
      const ids = new Set(entries.flatMap(entry => entry.episodes.map(item => item.episode.id)));
      const result = buildInsightEpisodeFacts(entries, marketDataCandles, marketDataStatuses, suggestionDecisions, dailyCoverageByInstrument);
      const value = {
        facts: result.facts,
        excluded: result.excluded,
        report: buildPatternInsightReport(result.facts, result.excluded),
        ids,
      };
      cache.set(key, value);
      return value;
    };
  }, [dailyCoverageByInstrument, marketDataCandles, marketDataStatuses, scopedTradeLibraryEntries, suggestionDecisions, summaryScope]);
  const analysis = resolveAnalysis(range);

  return (
    <Suspense fallback={fallback}>
      <LazyPatternInsights
        {...actions}
        report={analysis.report}
        facts={analysis.facts}
        strategyReturn={strategyReturn}
        scopedEpisodeIds={analysis.ids}
        suggestions={suggestionsReady ? suggestions.filter(suggestion => analysis.ids.has(suggestion.episodeId)) : []}
        episodeContexts={insightEpisodeContexts}
        onOpenEpisode={onOpenEpisode}
        category={category}
        onCategoryChange={onCategoryChange}
      />
    </Suspense>
  );
}
