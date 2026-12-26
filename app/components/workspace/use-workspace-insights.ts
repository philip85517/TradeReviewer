import { useLayoutEffect, useMemo, useRef, useState } from "react";

import type { CoverageSegment, DailyCandleRecord } from "../../lib/market/contracts";
import type { MarketDataSyncStatus } from "../../lib/market/sync-status";
import type { TagSuggestionRecord } from "../../lib/insights/types";
import { formatBeijingDate } from "../../lib/replay/format-time";
import { createReviewSummaryClient } from "../../lib/storage/review-summary-client";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import {
  reviewScopeOptions,
  type ReviewAccountOption,
} from "../../lib/reviews/review-summary";
import {
  initialReviewSummaryFilters,
  type ReviewSummaryDrafts,
} from "../insights/review-summary-state";
import type { Category } from "../insights/pattern-insights";

export type WorkspaceInsightStrategyReturn = {
  filter: string;
  episodeId: string;
  top: number;
  outcomeView: "overall" | "market" | "ipo";
};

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
  const strategyReturn = useRef<WorkspaceInsightStrategyReturn | null>(null);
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
    patternInputs: {
      scopedTradeLibraryEntries,
      marketDataCandles,
      marketDataStatuses,
      suggestionDecisions,
      dailyCoverageByInstrument,
    },
  };
}
