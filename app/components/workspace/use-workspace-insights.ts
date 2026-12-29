import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from "react";

import type { CoverageSegment, DailyCandleRecord } from "../../lib/market/contracts";
import type { MarketDataSyncStatus } from "../../lib/market/sync-status";
import type { TagSuggestionRecord } from "../../lib/insights/types";
import { formatBeijingDate } from "../../lib/replay/format-time";
import { createReviewSummaryClient } from "../../lib/storage/review-summary-client";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import {
  reviewScopeOptions,
  reviewAggregateId,
  filterTradeLibraryEntriesByScope,
} from "../../lib/reviews/review-summary";
import { rangeFor, reviewSummaryRangeIssue } from "../insights/review-summary-state";
import { readAnalysisDraftState, readAnalysisSession, writeAnalysisSession, writeAnalysisDrafts } from "../insights/analysis-session";
import { filterEntriesBySharedScope, type SharedScope } from "../../lib/reviews/shared-scope";
import { buildSharedSimulationRunState } from "../../lib/trades/library-simulation-scope";
import { formatSimulationRunLabel } from "../library/library-filter-options";
import { buildWorkspaceAccountOptions } from "./review-selection-model";
import type { ReviewSummaryReturnState } from "../insights/review-summary";
import type { Category } from "../insights/pattern-insights";

export type WorkspaceInsightStrategyReturn = {
  filter: string;
  episodeId: string;
  top: number;
  outcomeView: "overall" | "market" | "ipo";
};

type WorkspaceInsightsInput = {
  activeView: string;
  directory: Parameters<typeof buildWorkspaceAccountOptions>[0]["directory"];
  tradeLibraryEntries: TradeLibraryEntry[];
  needsInsightEpisodeContexts: boolean;
  marketDataCandles: Record<string, DailyCandleRecord[]>;
  marketDataStatuses: Record<string, MarketDataSyncStatus>;
  marketDataDailyStatuses: Record<string, MarketDataSyncStatus>;
  hydratedMarketIds: ReadonlySet<string>;
  suggestionDecisions: TagSuggestionRecord[];
  dailyCoverageByInstrument: Record<string, CoverageSegment[]>;
};

export function useWorkspaceInsights({
  activeView,
  directory,
  tradeLibraryEntries,
  needsInsightEpisodeContexts,
  marketDataCandles,
  marketDataStatuses,
  marketDataDailyStatuses,
  hydratedMarketIds,
  suggestionDecisions,
  dailyCoverageByInstrument,
}: WorkspaceInsightsInput) {
  const strategyReturn = useRef<WorkspaceInsightStrategyReturn | null>(null);
  const previousActiveView = useRef(activeView);
  const [summaryReturn, setSummaryReturn] = useState<ReviewSummaryReturnState | null>(null);
  useLayoutEffect(() => {
    if (activeView !== "review" && activeView !== "insights") strategyReturn.current = null;
    previousActiveView.current = activeView;
  }, [activeView]);
  const captureSummaryReturn = useCallback((state: ReviewSummaryReturnState) => {
    setSummaryReturn(state);
  }, []);
  const consumeSummaryReturn = useCallback(() => {
    setSummaryReturn(null);
  }, []);
  const [initial] = useState(readAnalysisSession);
  const [analysisScope, setAnalysisScope] = useState(initial.scope);
  const [summaryFilters, setSummaryFilters] = useState(initial.filters);
  const [initialDraftState] = useState(readAnalysisDraftState);
  const [summaryDrafts, setSummaryDrafts] = useState(initialDraftState.drafts);
  const [insightsTab, setInsightsTab] = useState(initial.tab);
  const [sessionIssue, setSessionIssue] = useState(initial.sessionIssue);
  const [patternCategory, setPatternCategory] = useState<Category>("all");
  const [market, setRequestedSummaryScope] = useState(initial.market);
  const summaryClient = useMemo(() => createReviewSummaryClient(), []);
  const active = activeView === "insights";
  useEffect(() => {
    if (active && !sessionIssue) writeAnalysisSession({ scope: analysisScope, market, filters: summaryFilters, tab: insightsTab });
  }, [active, analysisScope, market, summaryFilters, insightsTab, sessionIssue]);
  const [draftWriteIssue, setDraftWriteIssue] = useState<"write-failed">();
  useEffect(() => {
    if (initialDraftState.issue || summaryDrafts === initialDraftState.drafts) return;
    const saved = writeAnalysisDrafts(summaryDrafts);
    let current = true;
    queueMicrotask(() => {
      if (current) setDraftWriteIssue(saved ? undefined : "write-failed");
    });
    return () => { current = false; };
  }, [initialDraftState, summaryDrafts]);
  const accountOptions = useMemo(() => active ? buildWorkspaceAccountOptions({
    directoryAccounts: undefined, directory, tradeLibraryEntries, nature: analysisScope.nature,
  }) : [], [active, analysisScope.nature, directory, tradeLibraryEntries]);
  const runOptions = useMemo(() => active
    ? buildSharedSimulationRunState(tradeLibraryEntries, analysisScope, formatSimulationRunLabel).options : [],
  [active, tradeLibraryEntries, analysisScope]);
  const scopedTradeLibraryEntries = useMemo(() => active
    ? filterEntriesBySharedScope(tradeLibraryEntries, analysisScope) : [], [active, tradeLibraryEntries, analysisScope]);
  const markets = useMemo(() => reviewScopeOptions(scopedTradeLibraryEntries, accountOptions),
    [scopedTradeLibraryEntries, accountOptions]);
  const account = analysisScope.accountIds[0];
  const aggregate = reviewAggregateId(analysisScope.nature, analysisScope.simulationRunId, account ?? null);
  const leaf = markets.find(option => option.id === market);
  const invalidAccount = Boolean(account && !accountOptions.some(option => option.id === account));
  const invalid = invalidAccount || Boolean(market && !leaf)
    || Boolean(analysisScope.simulationRunId && !runOptions.some(option => option.id === analysisScope.simulationRunId));
  const rangeIssue = reviewSummaryRangeIssue(summaryFilters);
  const summaryScope = market || aggregate;
  const today = new Intl.DateTimeFormat("sv-SE").format(new Date());
  // Stable across quote updates. Only the visible pattern sample needs daily
  // history for MFE/MAE. Summary accounting is derived from executions.
  const historyKey = useMemo(() => {
    if (!active || invalid || rangeIssue || sessionIssue || insightsTab !== "patterns") return "[]";
    const { preset, customStart, customEnd } = summaryFilters;
    const range = rangeFor(preset, today, customStart, customEnd);
    const selected = filterTradeLibraryEntriesByScope(scopedTradeLibraryEntries, summaryScope, range);
    return JSON.stringify([...new Set(selected.map(entry => entry.instrument.id))].sort());
  }, [active, invalid, insightsTab, rangeIssue, scopedTradeLibraryEntries, sessionIssue, summaryFilters, summaryScope, today]);
  const changeScope = (patch: Partial<SharedScope>) => {
    setSessionIssue(undefined);
    if (patch.accountIds || patch.nature || "simulationRunId" in patch) setRequestedSummaryScope("");
    // Account drill-down and its inverse stay in the same simulation run.
    // An incompatible account shows the unavailable scope until explicitly reset.
    setAnalysisScope(current => ({ ...current, ...patch }));
  };
  const confirmSession = useCallback(() => setSessionIssue(undefined), []);
  const analysis = {
    scope: analysisScope, accountOptions, runOptions, markets, market, leaf, changeScope,
    invalid, invalidAccount, rangeIssue, sessionIssue,
    draftStorageIssue: initialDraftState.issue ?? draftWriteIssue,
    confirmSession,
    empty: tradeLibraryEntries.length === 0,
  };
  const updateSummaryFilters = useCallback((next: SetStateAction<typeof summaryFilters>) => {
    setSessionIssue(undefined);
    setSummaryFilters(next);
  }, []);
  const updateInsightsTab = useCallback((next: typeof insightsTab) => {
    setInsightsTab(next);
  }, []);
  const updateRequestedSummaryScope = useCallback((next: string) => {
    setSessionIssue(undefined);
    setRequestedSummaryScope(next);
  }, []);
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
    analysis,
    historyKey,
    today,
    strategyReturn,
    // This transition latch is read during render so the remounted page receives
    // the snapshot on the first commit after review returns to insights.
    // eslint-disable-next-line react-hooks/refs
    summaryReturn: activeView === "insights" && previousActiveView.current === "review" ? summaryReturn : null,
    captureSummaryReturn,
    consumeSummaryReturn,
    summaryFilters,
    setSummaryFilters: updateSummaryFilters,
    summaryDrafts,
    setSummaryDrafts,
    insightsTab,
    setInsightsTab: updateInsightsTab,
    patternCategory,
    setPatternCategory,
    setRequestedSummaryScope: updateRequestedSummaryScope,
    summaryClient,
    summaryScope,
    insightEpisodeContexts,
    patternInputs: {
      scopedTradeLibraryEntries,
      marketDataCandles,
      marketDataStatuses,
      marketDataDailyStatuses,
      hydratedMarketIds,
      suggestionDecisions,
      dailyCoverageByInstrument,
    },
  };
}
