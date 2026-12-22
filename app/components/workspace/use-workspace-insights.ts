import { useLayoutEffect, useMemo, useRef, useState } from "react";

import type { CoverageSegment, DailyCandleRecord } from "../../lib/market/contracts";
import type { MarketDataSyncStatus } from "../../lib/market/sync-status";
import { buildInsightEpisodeFacts } from "../../lib/insights/episode-facts";
import { buildPatternInsightReport } from "../../lib/insights/insight-engine";
import type { TagSuggestionRecord } from "../../lib/insights/types";
import { formatBeijingDate } from "../../lib/replay/format-time";
import { createReviewSummaryClient } from "../../lib/storage/review-summary-client";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import {
  filterTradeLibraryEntriesByScope,
  reviewScopeOptions,
  type ReviewAccountOption,
  type ReviewSummaryRange,
} from "../../lib/reviews/review-summary";
import {
  initialReviewSummaryFilters,
  type ReviewSummaryDrafts,
} from "../insights/review-summary";
import type { Category } from "../insights/pattern-insights";

type WorkspaceInsightsInput = {
  activeView: string;
  scopedTradeLibraryEntries: TradeLibraryEntry[];
  sharedAccountOptions: readonly ReviewAccountOption[];
  tradeLibraryEntries: TradeLibraryEntry[];
  needsInsightEpisodeContexts: boolean;
  marketDataCandles: Record<string, DailyCandleRecord[]>;
  marketDataStatuses: Record<string, MarketDataSyncStatus>;
  suggestionDecisions: TagSuggestionRecord[];
  dailyCoverageByInstrument: Record<string, CoverageSegment[]>;
};

export function useWorkspaceInsights({
  activeView,
  scopedTradeLibraryEntries,
  sharedAccountOptions,
  tradeLibraryEntries,
  needsInsightEpisodeContexts,
  marketDataCandles,
  marketDataStatuses,
  suggestionDecisions,
  dailyCoverageByInstrument,
}: WorkspaceInsightsInput) {
  const strategyReturn = useRef<{
    filter: string; episodeId: string; top: number; outcomeView: "overall" | "market" | "ipo";
  } | null>(null);
  useLayoutEffect(() => {
    if (activeView !== "review" && activeView !== "insights") strategyReturn.current = null;
  }, [activeView]);
  const [summaryFilters, setSummaryFilters] = useState(initialReviewSummaryFilters);
  const [summaryDrafts, setSummaryDrafts] = useState<ReviewSummaryDrafts>({});
  const [insightsTab, setInsightsTab] = useState<"summary" | "patterns">("summary");
  const [patternCategory, setPatternCategory] = useState<Category>("all");
  const [requestedSummaryScope, setRequestedSummaryScope] = useState("");
  const summaryClient = useMemo(() => createReviewSummaryClient(), []);
  const summaryScopes = useMemo(
    () => reviewScopeOptions(scopedTradeLibraryEntries, sharedAccountOptions),
    [scopedTradeLibraryEntries, sharedAccountOptions],
  );
  const summaryScope = summaryScopes.some(scope => scope.id === requestedSummaryScope)
    ? requestedSummaryScope : summaryScopes[0]?.id ?? "";
  const insightEpisodeContexts = useMemo(
    () =>
      !needsInsightEpisodeContexts ? {} : Object.fromEntries(
        tradeLibraryEntries.flatMap((entry) =>
          entry.episodes.map((item, index) => [
            item.episode.id,
            {
              instrumentId: entry.instrument.id,
              instrumentName: entry.instrument.name,
              instrumentSymbol: entry.instrument.symbol,
              episodeLabel: `第 ${entry.episodes.length - index} 次交易`,
              dateRange: `${formatBeijingDate(item.episode.startedAt)}—${
                item.episode.endedAt
                  ? formatBeijingDate(item.episode.endedAt)
                  : "持仓中"
              }`,
            },
          ]),
        ),
      ),
    [tradeLibraryEntries, needsInsightEpisodeContexts],
  );
  // The cache intentionally belongs to this memoized range resolver and is
  // discarded whenever one of its source inputs changes.
  // eslint-disable-next-line react-hooks/immutability
  const scopedInsightForRange = useMemo(() => {
    const cache = new Map<string, {
      facts: ReturnType<typeof buildInsightEpisodeFacts>["facts"];
      excluded: ReturnType<typeof buildInsightEpisodeFacts>["excluded"];
      report: ReturnType<typeof buildPatternInsightReport>;
      ids: Set<string>;
    }>();
    return (range: ReviewSummaryRange) => {
      const key = JSON.stringify([summaryScope, range.id, range.startDate, range.endDate]);
      const cached = cache.get(key);
      if (cached) return cached;
      const entries = filterTradeLibraryEntriesByScope(scopedTradeLibraryEntries, summaryScope, range);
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

  return {
    strategyReturn,
    summaryFilters,
    setSummaryFilters,
    summaryDrafts,
    setSummaryDrafts,
    insightsTab,
    setInsightsTab,
    patternCategory,
    setPatternCategory,
    setRequestedSummaryScope,
    summaryClient,
    summaryScope,
    insightEpisodeContexts,
    scopedInsightForRange,
  };
}
