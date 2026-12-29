"use client";
import { useEffect } from "react";

import { defaultStatistics } from "../../lib/navigation/statistics-selection";
import { liveStatisticsInput } from "../../lib/reviews/live-statistics";
import { buildStatistics } from "../../lib/library-statistics";
import { LiveFillList } from "./live-fill-list";
import { fullLibraryActivityEntries } from "../home/full-library";
import { StatisticsPanel } from "./statistics-panel";
import { formatLibraryMoney as money } from "./library-money";

import { Database } from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { DailyCandleRecord } from "../../lib/market/contracts";
import type { FxSnapshot } from "../../lib/fx/contracts";
import {
  marketDataStatusLabel,
  type MarketDataSyncStatus,
} from "../../lib/market/sync-status";
import type { EpisodeReviewRecord } from "../../lib/reviews/types";
import { filterEntriesBySharedScope } from "../../lib/reviews/shared-scope";
import { reviewTagLabel } from "../../lib/reviews/review-tags";
import type { Timeframe } from "../../lib/market/types";
import {
  type TradeLibraryEntry,
} from "../../lib/trades/library";
import { loadRecallWorkspace } from "../workspace/workspace-recall-loader";
import type { EpisodeNotesProps } from "../review/episode-notes-panel";
import type { TradeEpisode } from "../../lib/trades/types";
import type { LiveDirectoryModel } from "../../lib/trades/live-directory-client";
import {
  buildSharedSimulationRunState,
  resolveSharedSimulationRun,
} from "../../lib/trades/library-simulation-scope";
import { reviewState } from "../../lib/reviews/review-queue";
import { sortLibraryItems } from "../../lib/reviews/library-sorting";
import {
  fxConversion,
  type LibraryFxSnapshot,
  type LibraryPerformanceSummary,
} from "../../lib/reviews/library-performance";
import {
  dashboardMarketFilterOptions,
} from "../../lib/reviews/dashboard";
import { ReviewQueue } from "./review-queue";
import {
  buildLibraryFilterOptions,
  formatSimulationRunLabel,
} from "./library-filter-options";
import {
  LibraryStockRounds,
  liveInstrumentRoundNumbers,
  StockMarketContext,
} from "./library-stock-rounds";
import {
  createTradeLibraryBrowseCache,
  type TradeLibraryBrowseState,
} from "./library-browse-state";
import {
  libraryFocusKey,
  useTradeLibraryBrowseController,
  useTradeLibraryFocusRestore,
  useTradeLibraryScrollRestore,
} from "./library-orchestration";
export { libraryFocusKey };
import {
  buildTradeLibraryBrowseModel,
  createBrowseProjection,
  isLibraryPerformanceSort,
  type TradeLibraryBrowseDerivedModel,
} from "./library-browse-model";
import {
  displayEpisodePerformance,
  displayInstrumentPerformance,
  pageSlice,
  selectLibraryDisplayMetricRows,
} from "./library-display-metrics";
import type { SharedScope } from "../../lib/reviews/shared-scope";
import type { RoomFxSnapshot, TradingRoomMetadataInput } from "../../lib/reviews/trading-room-scope";
import { LibraryScopeControls } from "./library-scope-controls";
import { LibraryEpisodeDetail } from "./library-episode-detail";
import { LibraryHeader, type LibraryHeaderData, type LibraryHeaderState, type LibraryHeaderActions } from "./library-header";
import { useLibraryFilterActions } from "./library-filter-actions";
import { useLibraryFilterState } from "./library-filter-state";
import { LibraryEmptyState } from "./library-empty-state";
import {
  useReviewQueueActions,
  useLibraryQueueSelection,
  type LibraryQueueSelectionSnapshot,
  entryKey,
} from "./library-queue-orchestration";
import { clearLibraryHistoryTransient } from "./library-history-transient";
import "./trade-library.css";

const EMPTY_SIMULATION_RUN_OPTIONS: readonly { id: string; label: string }[] = [];
const EMPTY_QUEUE_CANDIDATES: readonly string[] = [];

let reviewWorkspacePreload: Promise<void> | null = null;

/** Start the already-approved review host chunks on an explicit open click.
 * This is a best-effort warm-up only; the real host keeps its own Suspense
 * imports and error path when the user reaches the review route. */
function preloadReviewWorkspace() {
  if (reviewWorkspacePreload) return;
  reviewWorkspacePreload = Promise.all([
    loadRecallWorkspace(),
    import("lightweight-charts"),
  ]).then(() => undefined, () => {
    reviewWorkspacePreload = null;
  });
}

export type { TradeLibraryBrowseState } from "./library-browse-state";

type Props = {
  /** Default live scope only. entries contains just the detail groups loaded so far. */
  directory?: LiveDirectoryModel;
  directoryRevision?: string;
  liveFillList?: boolean;
  homeActivity?: { from: string | null; to: string | null } | null;
  /** Whether another scope has imported trades when no directory index is mounted. */
  hasImportedTrades?: boolean;
  claimDirectoryMount?: () => boolean;
  onRequireStock?: (instrumentId: string) => Promise<void>;
  /** Upgrade a homepage-scoped read before controls can broaden its data universe. */
  onRequireFullData?: () => Promise<void>;
  defaultMode?: "queue" | "stocks";
  reviewExtras?: (episode: TradeEpisode) => Pick<EpisodeNotesProps, "ruleContent" | "suggestions">;
  initialBrowseState?: TradeLibraryBrowseState;
  onBrowseStateChange?: (state: TradeLibraryBrowseState) => void;
  initialFocusKey?: string;
  focusReturnTrigger?: Element | null;
  onFocusKeyChange?: (key: string | null) => void;
  entries: TradeLibraryEntry[];
  /** Homepage activity scope keeps filter options based on the complete shared account scope. */
  scopeFilterEntries?:TradeLibraryEntry[];
  candlesByInstrument: Record<string, DailyCandleRecord[]>;
  dailyReady?: ReadonlySet<string>;
  onRequireDaily?: (id?: string) => void;
  onVisibleInstruments?: (ids: ReadonlySet<string>) => void;
  dailyReadStatuses?: Record<string, MarketDataSyncStatus>;
  marketDataStatuses: Record<string, MarketDataSyncStatus>;
  marketDataLabels?: Record<string, string>;
  localizedMetadataFailures?: ReadonlySet<string>;
  timeframe: Timeframe;
  onTimeframeChange: (timeframe: Timeframe) => void;
  onOpenInReview: (instrumentId: string, episodeId: string, queueIds: string[], candidateIds: string[]) => void;
  /** Workspace navigation performs revision checks before selecting a detail. */
  deferReviewSelection?: boolean;
  onImport?: () => void;
  onInspectData?: (instrumentId: string, accountId: string) => void;
  onRefreshMarketData?: (instrumentId: string) => void;
  onSaveReview: (record: EpisodeReviewRecord) => void | Promise<void>;
  reviewsHydrated: boolean;
  target?: TradeLibraryTarget;
  sharedScope?: SharedScope;
  onSharedScopeChange?: (patch: Partial<SharedScope>) => void;
  onOpenSimulation?: () => void;
  sharedAccountOptions?: readonly { id: string; label: string }[];
  /** Workspace-wide simulation runs for the current nature/account scope. */
  sharedSimulationRunOptions?: readonly { id: string; label: string }[];
  /** Unfiltered workspace entries used only to validate a shared simulation run after account changes. */
  sharedSimulationRunEntries?: readonly TradeLibraryEntry[];
  /** The current shared simulation scope contains executions without a run ID. */
  sharedSimulationHasMissingRun?: boolean;
  /** Existing workspace-owned search/notification/user tools. */
  sourceBar?: ReactNode;
  globalTools?: ReactNode;
  /** Search-only global slot aligned with the shared scope inputs. */
  globalSearch?: ReactNode;
  /** Asset metadata required when inherited room filters select stock/ETF type. */
  instrumentMetadata?: TradingRoomMetadataInput;
  /** Shared room snapshot. `undefined` keeps the legacy library ECB control; null disables fallback. */
  roomFxSnapshot?: RoomFxSnapshot | null;
  roomFxUpdating?: boolean;
  roomFxUpdateFailed?: boolean;
  /** Ephemeral queue selection retained while the library leaves the list. */
  queueSelection?: LibraryQueueSelectionSnapshot;
  onQueueSelectionChange?: (snapshot: LibraryQueueSelectionSnapshot) => void;
  /** Keep a retained selection while the returning list is still hydrating. */
  queueSelectionScopeReady?: boolean;
};

function natureLabel(nature: TradeLibraryEntry["tradeNature"]) {
  return nature === "simulation" ? "模拟盘" : nature === "live" ? "实盘" : "来源未知";
}

export type TradeLibraryTarget = {
  requestId: number;
  instrumentId: string;
  episodeId: string;
  scopeKey?: string;
};

type ExpandedFillScope = {
  id: string;
  instrumentId: string;
  accountId?: string;
  episodeIds?: readonly string[];
};

export type { LibraryDisplayMetricSelection } from "./library-display-metrics";
export { selectLibraryDisplayMetricRows } from "./library-display-metrics";

const EMPTY_BROWSE_STATUSES: Record<string, MarketDataSyncStatus> = Object.freeze({});

export function TradeLibrary({
  dailyReady,
  onRequireDaily,
  onVisibleInstruments,
  dailyReadStatuses,
  onRequireFullData,
  directory,
  directoryRevision,
  liveFillList,
  homeActivity,
  hasImportedTrades,
  claimDirectoryMount,
  onRequireStock,
  entries,
  scopeFilterEntries,
  candlesByInstrument,
  marketDataStatuses,
  marketDataLabels,
  localizedMetadataFailures,
  timeframe,
  onTimeframeChange,
  onOpenInReview,
  deferReviewSelection = false,
  onImport,
  onSaveReview,
  onInspectData,
  onRefreshMarketData,
  reviewsHydrated,
  target,
  initialBrowseState,
  initialFocusKey,
  focusReturnTrigger,
  onFocusKeyChange,
  onBrowseStateChange,
  defaultMode = "stocks",
  reviewExtras,
  sharedScope,
  onSharedScopeChange,
  onOpenSimulation,
  sharedAccountOptions,
  sharedSimulationRunOptions,
  sharedSimulationRunEntries,
  sharedSimulationHasMissingRun,
  sourceBar,
  globalTools,
  globalSearch,
  instrumentMetadata,
  roomFxSnapshot,
  roomFxUpdating,
  roomFxUpdateFailed,
  queueSelection,
  onQueueSelectionChange,
  queueSelectionScopeReady = true,
}: Props) {
  const hasImportedEntries = (directory?.stocks ?? scopeFilterEntries ?? entries).length > 0;
  const hasScopedEmptyState = !hasImportedEntries && sharedScope?.nature === "live" &&
    (directory ? directory.instruments.some(({ tradeCount }) => tradeCount > 0) : hasImportedTrades);
  const activeNature = sharedScope?.nature ?? "unscoped";
  const committedData = { directory, entries, onSaveReview, onSharedScopeChange, onOpenInReview };
  const browseController = useTradeLibraryBrowseController({
    initialFocusKey,
    initialBrowseState,
    defaultMode,
    target,
    activeNature,
    directory,
    liveFillList,
    onRequireFullData,
    committedData,
  });
  const {
    browseState,
    browseGeneration,
    committed,
    draftQuery,
    setDraftQuery,
    queueNotice,
    setQueueNotice,
    updateBrowseState,
    runAfterDirectory,
  } = browseController;
  const [filteredFillEpisodeIds, setFilteredFillEpisodeIds] = useState<string[] | undefined>();
  const onFilteredFillEpisodeIds = useCallback((episodeIds: string[] | undefined) => {
    setFilteredFillEpisodeIds(current => {
      if (current?.length === episodeIds?.length && current?.every((id, index) => id === episodeIds?.[index])) {
        return current;
      }
      return episodeIds;
    });
  }, []);
  const {
    mode,
    selectedInstrumentId,
    selectedEpisodeId,
    expandedStockIds: groupedExpansion,
    includeReviewedStockIds,
    query,
    market,
    account,
    accounts,
    brokers,
    year,
    closeDateFrom,
    closeDateTo,
    roomFilters,
    tradeNature,
    simulationRunId,
    reviewStatus,
    sort,
    positionStatus,
    dataStatus,
    tag,
    scrollTop,
    stockPage,
    roundPage,
  } = browseState;
  const hasFillTab = liveFillList && sharedScope?.nature === "live";
  const showingFills = !!hasFillTab && mode === "stocks" && browseState.showFills !== false && !browseState.statistics;
  const expandedFill = browseState.expandedFill as ExpandedFillScope | undefined;
  const fillInstrument = showingFills ? expandedFill?.instrumentId : undefined;
  const fillEpisodeIds = showingFills ? expandedFill?.episodeIds : undefined;
  const fillAccountId = showingFills ? expandedFill?.accountId : undefined;
  const expandedStockIds = useMemo(() => !showingFills ? groupedExpansion
    : fillInstrument ? [fillInstrument] : [], [showingFills, groupedExpansion, fillInstrument]);
  const searchInput = useRef<HTMLInputElement>(null);
  // Null until first use or after an explicit reset. A closed panel keeps its draft.
  const [filterDrawerOpen, setFilterDrawerOpen] = useState<boolean | null>(null);
  const advancedFilterTriggerRef = useRef<HTMLButtonElement>(null);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [fxSnapshot, setFxSnapshot] = useState<FxSnapshot | null>(null);
  type BrowseTab = TradeLibraryBrowseState["mode"] | "statistics" | "fills";
  const statistics = sharedScope?.nature === "live" ? browseState.statistics : undefined;
  const activeTab: BrowseTab = statistics ? "statistics" : showingFills ? "fills" : mode;
  const browseTabFocusMode = useRef<BrowseTab | null>(null);
  const { sectionRef, captureFocus } = useTradeLibraryFocusRestore({
    selectedInstrumentId,
    selectedEpisodeId,
    initialFocusKey,
    focusReturnTrigger,
    onFocusKeyChange,
    browseState,
    onBrowseStateChange,
    focusRestoreRevision: entries,
  });
  useLayoutEffect(() => {
    if (!browseTabFocusMode.current) return;
    sectionRef.current
      ?.querySelector<HTMLButtonElement>(`[data-mode="${browseTabFocusMode.current}"]`)
      ?.focus();
    browseTabFocusMode.current = null;
  }, [activeTab, sectionRef]);
  const initialDirectory = Boolean(directory && !statistics && !initialFocusKey && !target && !selectedInstrumentId &&
    !selectedEpisodeId && !scrollTop && !expandedStockIds.length && !includeReviewedStockIds.length &&
    mode === "stocks" && stockPage === 1 && sort === "newest" && !query && !accounts.length &&
    !brokers.length && market === "all" && year === "all" && !closeDateFrom && !closeDateTo &&
    !roomFilters && reviewStatus === "all" && positionStatus === "all" && dataStatus === "all" &&
    tag === "all" && sharedScope?.nature === "live" && !sharedScope.accountIds.length &&
    sharedScope.reportCurrency === "CNY");
  useTradeLibraryScrollRestore({
    sectionRef,
    selectedInstrumentId,
    selectedEpisodeId,
    scrollTop,
    initialDirectory,
    claimDirectoryMount,
    updateBrowseState,
  });

  const selectedEntry = entries.find(
    (entry) => entryKey(entry) === selectedInstrumentId
      || (entry.instrument.id === selectedInstrumentId && (!selectedEpisodeId || entry.episodes.some(item=>item.episode.id===selectedEpisodeId))),
  );
  const selectedEpisode = selectedEpisodeId
    ? selectedEntry?.episodes.find(({ episode }) => episode.id === selectedEpisodeId)
    : selectedEntry?.episodes[0];
  const detailId = selectedEpisode && selectedEntry?.instrument.id;
  const pendingDaily = Boolean(detailId && dailyReady && !dailyReady.has(detailId));
  useEffect(() => {
    if (!detailId) return;
    onRequireDaily?.(detailId);
    return () => onRequireDaily?.(undefined);
  }, [detailId, onRequireDaily]);
  const selectionMissing = Boolean(selectedInstrumentId && (!selectedEntry || !selectedEpisode));

  const filterOptions = useMemo(
    () => ({
      marketOptions: directory?.markets ?? dashboardMarketFilterOptions(scopeFilterEntries ?? entries),
    }),
    [directory, entries, scopeFilterEntries],
  );
  const advancedOptions = useMemo(
    () => {
      const options = buildLibraryFilterOptions(entries);
      return sharedAccountOptions?.length ? { ...options, accounts: [...sharedAccountOptions] } : options;
    },
    [entries, sharedAccountOptions],
  );
  // Simulation run choices belong to the shared simulation scope. The live
  // library no longer derives legacy run options from its entry rows.
  const simulationRunOptions = sharedSimulationRunOptions ?? EMPTY_SIMULATION_RUN_OPTIONS;

  const runsForAccounts = useMemo(() => {
    if (sharedScope?.nature !== "simulation" || !sharedSimulationRunEntries) return undefined;
    const current = sharedScope.accountIds;
    return (accountIds: readonly string[]) => {
      if (sharedSimulationRunOptions && current.length === accountIds.length &&
        current.every(id => accountIds.includes(id))) return sharedSimulationRunOptions;
      return buildSharedSimulationRunState(
        sharedSimulationRunEntries, { nature: "simulation", accountIds }, formatSimulationRunLabel,
      ).options;
    };
  }, [sharedScope?.nature, sharedScope?.accountIds, sharedSimulationRunEntries, sharedSimulationRunOptions]);

  const withValidRun = (patch: Partial<SharedScope>): Partial<SharedScope> => {
    const run = sharedScope?.simulationRunId;
    if (!run || !runsForAccounts || !patch.accountIds || patch.simulationRunId !== undefined) return patch;
    return runsForAccounts(patch.accountIds).some(option => option.id === run)
      ? patch
      : { ...patch, simulationRunId: null };
  };

  // The workspace owns nature/account/run. Derive the browse state from that
  // scope so the stock rows and queue cannot keep stale page-local values.
  const effectiveTradeNature = (sharedScope?.nature ?? tradeNature) as TradeLibraryBrowseState["tradeNature"];
  const sharedAccountIds = sharedScope?.accountIds;
  const effectiveAccounts = useMemo(
    () => sharedAccountIds ? [...sharedAccountIds] : accounts,
    [accounts, sharedAccountIds],
  );
  const effectiveAccount = sharedScope
    ? (sharedScope.accountIds.length === 1 ? sharedScope.accountIds[0]! : "all")
    : account;
  const {
    hasCanonicalSimulationScope,
    simulationScopeNeedsRun,
    effectiveSimulationRunId,
  } = resolveSharedSimulationRun(entries, sharedScope, simulationRunId);
  const fillRange = showingFills ? browseState.fillRange : undefined;
  const directoryFillCandidateIds = useMemo(() => {
    if (!directory || !showingFills || !fillRange) return directory
      ? new Set(directory.ordered.map(row => row.episodeId))
      : undefined;
    return filteredFillEpisodeIds ? new Set(filteredFillEpisodeIds) : new Set<string>();
  }, [directory, showingFills, fillRange, filteredFillEpisodeIds]);
  const browseEntries = useMemo(
    () => fillRange ? fullLibraryActivityEntries(entries, fillRange) : hasCanonicalSimulationScope && sharedScope
      ? filterEntriesBySharedScope(entries, sharedScope)
      : entries,
    [entries, fillRange, hasCanonicalSimulationScope, sharedScope],
  );
  const requestedCurrency = sharedScope?.reportCurrency ?? "CNY";
  const performanceTargetCurrency = requestedCurrency === "HKD" ? "HKD" : "CNY";
  const effectiveFxSnapshot: LibraryFxSnapshot | null = roomFxSnapshot === undefined
    ? fxSnapshot
    : roomFxSnapshot;

  const { browseFilterState, allStatusFilterState } = useLibraryFilterState({
    query,
    market,
    effectiveAccount,
    effectiveAccounts,
    brokers,
    year,
    closeDateFrom,
    closeDateTo,
    roomFilters,
    effectiveTradeNature,
    effectiveSimulationRunId,
    reviewStatus,
    sort,
    positionStatus,
    dataStatus,
    tag,
  });

  // Status affects filtering only for a specific data filter. Keep quotes for
  // the original entries and reuse only the equivalent live stock-list facts.
  const separateMarket = effectiveTradeNature === "live" && mode === "stocks" &&
    dataStatus === "all" && expandedStockIds.length === 0 && !selectedInstrumentId && !selectedEpisodeId;
  const projection = useMemo(() => createBrowseProjection(), []);
  const modelEntries = useMemo(
    () => separateMarket ? projection.select(browseEntries) : browseEntries,
    [browseEntries, projection, separateMarket],
  );
  useLayoutEffect(() => {
    projection.commit(separateMarket ? modelEntries : undefined);
  }, [modelEntries, projection, separateMarket]);
  const modelStatuses = separateMarket ? EMPTY_BROWSE_STATUSES : marketDataStatuses;
  const browseModelSource = useMemo(
    () => ({ entries: modelEntries, fxSnapshot: effectiveFxSnapshot, marketDataStatuses: modelStatuses, reviewsHydrated, performanceTargetCurrency, instrumentMetadata }),
    [modelEntries, effectiveFxSnapshot, instrumentMetadata, modelStatuses, performanceTargetCurrency, reviewsHydrated],
  );
  // Recreate the bounded cache whenever source identities change; this is the
  // invalidation boundary for reviews, market status and FX values.
  const browseModelCache = useMemo(
    () => createTradeLibraryBrowseCache<TradeLibraryBrowseDerivedModel>(8),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [browseModelSource],
  );
  const browseModel = useMemo(
    () => buildTradeLibraryBrowseModel({
      directory,
      modelEntries,
      browseFilterState,
      allStatusFilterState,
      browseModelCache,
      effectiveFxSnapshot,
      modelStatuses,
      instrumentMetadata,
      reviewStatus,
      effectiveSimulationRunId,
      performanceTargetCurrency,
    }),
    [
      allStatusFilterState,
      directory,
      modelEntries,
      browseFilterState,
      browseModelCache,
      effectiveFxSnapshot,
      modelStatuses,
      instrumentMetadata,
      reviewStatus,
      effectiveSimulationRunId,
      performanceTargetCurrency,
    ],
  );
  const {
    browseRows,
    allStatusBrowseRows,
    filteredEntries,
    rawStockGroups,
    performanceSummary,
    performanceSortAvailability,
    reviewedCount,
  } = browseModel;
  const missingConversion = roomFxSnapshot === null && requestedCurrency !== "original" &&
    performanceSummary.rawCurrencyGroups.some(group => group.currency !== performanceTargetCurrency);
  // Missing rates must not turn known fees into "missing fee details". Use
  // original currencies for the whole report so totals never mix units.
  const statisticsNeedOriginal = statistics && requestedCurrency !== "original" &&
    performanceSummary.rawCurrencyGroups.some(group =>
      !fxConversion(group.currency, performanceTargetCurrency, effectiveFxSnapshot ?? undefined).rate);
  const reportCurrency = (roomFxUpdating && missingConversion) || statisticsNeedOriginal
    ? "original" : requestedCurrency;
  // Keep the first list paint free of statistics work. The lightweight directory
  // already covers all rounds, even when just one stock page is hydrated.
  const showStatistics = !!statistics && !(roomFxUpdating && missingConversion);
  const statisticsInput = useMemo(() => showStatistics ? liveStatisticsInput({
    directory, rows: browseRows, fx: effectiveFxSnapshot ?? undefined, currency: reportCurrency,
  }) : null, [showStatistics, directory, browseRows, effectiveFxSnapshot, reportCurrency]);
  const statisticsReport = useMemo(() => statisticsInput && statistics
    ? buildStatistics(statisticsInput.samples, "live", statistics,
      { from: closeDateFrom ?? "", to: closeDateTo ?? "" }, statisticsInput.open)
    : null, [statisticsInput, statistics, closeDateFrom, closeDateTo]);
  const pendingBrowseRows = useMemo(
    () => browseRows.filter(row => reviewState(row.item) === "pending"),
    [browseRows],
  );
  const filteredPending = fillRange
    ? directory?.pending.filter(row => directoryFillCandidateIds?.has(row.episodeId))
    : directory?.pending;
  const pendingCount = (filteredPending ?? pendingBrowseRows).length;
  const firstPending = directory ? filteredPending?.[0]?.instrument : pendingBrowseRows[0]?.entry.instrument;
  const stockCount = directory?.stocks.length ?? filteredEntries.length;
  const roundCount = directory?.ordered.length ?? browseRows.length;
  const effectiveSort = isLibraryPerformanceSort(sort) && !performanceSortAvailability.allowed
    ? "newest"
    : sort;
  const stockGroups = useMemo(
    () => directory ? rawStockGroups : sortLibraryItems(
      rawStockGroups.map(group => ({
        id: group.entry.instrument.id,
        rows: group.rows,
        value: group,
      })),
      effectiveSort,
      effectiveFxSnapshot ?? undefined,
      performanceTargetCurrency,
    ).map(({ value }) => value),
    [directory, effectiveFxSnapshot, effectiveSort, performanceTargetCurrency, rawStockGroups],
  );
  const visibleStockGroups = useMemo(
    () => {
      if (!showingFills) return pageSlice(stockGroups, stockPage);
      const matching = stockGroups.filter(group => group.entry.instrument.id === fillInstrument);
      if (!fillEpisodeIds) return matching;
      const episodeIds = new Set(fillEpisodeIds);
      return matching.map(group => ({
        ...group,
        rows: group.rows.filter(row => episodeIds.has(row.item.episode.id) &&
          (!fillAccountId || row.item.episode.accountId === fillAccountId)),
        allRows: group.allRows.filter(row => episodeIds.has(row.item.episode.id) &&
          (!fillAccountId || row.item.episode.accountId === fillAccountId)),
      }));
    },
    [showingFills, stockGroups, stockPage, fillInstrument, fillEpisodeIds, fillAccountId],
  );
  const directoryPage = useMemo(
    () => showingFills ? directory?.stocks.filter(stock => stock.instrument.id === fillInstrument)
      : directory ? pageSlice(directory.stocks, stockPage) : undefined,
    [showingFills, directory, stockPage, fillInstrument],
  );
  const liveRoundNumbers = useMemo(() => {
    if (mode !== "stocks" || effectiveTradeNature !== "live" || !expandedStockIds.length) return;
    const visible = directoryPage ?? visibleStockGroups.map(group => group.entry);
    const expanded = new Set(expandedStockIds);
    const sources = new Map<string, TradeLibraryEntry["episodes"][]>();
    for (const { instrument } of visible) {
      if (expanded.has(instrument.id)) sources.set(instrument.id, []);
    }
    if (!sources.size) return;
    // modelEntries precedes status, search and other page-local filters.
    for (const entry of modelEntries) {
      if (entry.tradeNature === "live") sources.get(entry.instrument.id)?.push(entry.episodes);
    }
    const numbers = new Map<string, number>();
    for (const entries of sources.values()) {
      if (entries.length > 1) liveInstrumentRoundNumbers(entries).forEach((n, id) => numbers.set(id, n));
    }
    return numbers;
  }, [mode, effectiveTradeNature, expandedStockIds, directoryPage, visibleStockGroups, modelEntries]);
  const displayMetricRows = useMemo(
    () => showingFills
      ? visibleStockGroups.flatMap(group => reviewStatus !== "all" && includeReviewedStockIds.includes(group.entry.instrument.id) ? group.allRows : group.rows)
      : directoryPage
      ? stockGroups.flatMap(group => expandedStockIds.includes(group.entry.instrument.id) &&
          directoryPage.some(stock => stock.instrument.id === group.entry.instrument.id) ? group.rows : [])
      : selectLibraryDisplayMetricRows({
      mode,
      queueRows: browseRows,
      roundPage,
      stockGroups,
      stockPage,
      expandedStockIds,
      includeReviewedStockIds,
      reviewStatus,
    }),
    [showingFills, visibleStockGroups, browseRows, directoryPage, expandedStockIds, includeReviewedStockIds, mode, reviewStatus, roundPage, stockGroups, stockPage],
  );
  const viewingStatistics = Boolean(statistics && !selectedEntry);
  useEffect(() => {
    if (!onVisibleInstruments || viewingStatistics) return;
    // A directory upgrade may commit a full snapshot just before applying
    // the deferred navigation. Don't submit the outgoing page on that commit.
    const frame = requestAnimationFrame(() => {
      const page = mode === "queue" && !selectionMissing ? displayMetricRows : visibleStockGroups;
      const ids = new Set(detailId ? [detailId] : page.map(row => row.entry.instrument.id));
      if (ids.size) onVisibleInstruments(ids);
    });
    return () => cancelAnimationFrame(frame);
  }, [detailId, displayMetricRows, mode, onVisibleInstruments, selectionMissing, viewingStatistics, visibleStockGroups]);
  const performanceByInstrument = useMemo(
    () => directory && directoryPage
      ? new Map(directoryPage.map(stock => [stock.instrument.id, directory.performance(stock.rows)]))
      : mode === "stocks"
      ? displayInstrumentPerformance(visibleStockGroups, effectiveFxSnapshot, performanceTargetCurrency)
      : new Map<string, LibraryPerformanceSummary>(),
    [directory, directoryPage, effectiveFxSnapshot, mode, performanceTargetCurrency, visibleStockGroups],
  );
  const performanceByEpisode = useMemo(
    () => displayEpisodePerformance(displayMetricRows, effectiveFxSnapshot, performanceTargetCurrency),
    [displayMetricRows, effectiveFxSnapshot, performanceTargetCurrency],
  );
  const performanceGroupLabels = useMemo(
    () => Object.fromEntries(
      simulationRunOptions.map(option => [
        `simulation|${encodeURIComponent(option.id)}`,
        option.label,
      ]),
    ),
    [simulationRunOptions],
  );
  const detailRows = mode === "stocks" && selectedEntry
    ? browseRows.filter(row => entryKey(row.entry) === entryKey(selectedEntry))
    : browseRows;
  const queueRows = detailRows;
  const detailIds = new Set(queueRows.map(row => row.item.episode.id));
  const queueSelectionCandidates = useMemo(
    () => mode === "queue" ? browseRows.map(row => row.item.episode.id) : EMPTY_QUEUE_CANDIDATES,
    [browseRows, mode],
  );
  const { selectedIds: selectedQueueIds, updateSelection: updateQueueSelection } = useLibraryQueueSelection({
    browseState,
    candidateIds: queueSelectionCandidates,
    sharedScope,
    reportCurrency,
    scopeReady: queueSelectionScopeReady,
    snapshot: queueSelection,
    onSnapshotChange: onQueueSelectionChange,
  });
  // Queue actions share one boundary so candidate capture, focus return and
  // review progression keep the same ordering across row, start and continue.
  const {
    openFilteredReview, openQueued, continueReview, startReview, resetReviewProgress, markPending,
  } = useReviewQueueActions({
    source: {
      directory,
      committed,
      onOpenInReview,
      preloadReviewWorkspace,
    },
    browse: {
      browseState,
      directoryFillCandidateIds,
      showingFills,
      firstDirectoryPending: filteredPending?.[0],
      browseRows,
      pendingBrowseRows,
      queueRows,
      mode,
      reviewStatus,
      includeReviewedStockIds,
      rawStockGroups,
    },
    state: {
      onFocusKeyChange,
      selectedEpisodeId,
      selectedEpisodeForQueue: selectedEpisode?.episode.id,
      updateBrowseState,
      setQueueNotice,
      runAfterDirectory,
      deferSelection: deferReviewSelection,
    },
  });

  const {
    updateSort,
    resetBrowseFilters,
    applyAdvancedFilters,
    removeAdvancedFilter,
  } = useLibraryFilterActions({
    browseState,
    effectiveAccounts,
    sort,
    sharedScope,
    onSharedScopeChange,
    withValidRun,
    performanceSortAvailability,
    updateBrowseState,
    setFilterDrawerOpen,
    setQueueNotice,
    resetReviewProgress,
  });

  const toggleExpandedStock = (instrumentId: string) => {
    const expanded = expandedStockIds.includes(instrumentId)
      ? expandedStockIds.filter(id => id !== instrumentId)
      : [...expandedStockIds, instrumentId];
    if (expanded.length < expandedStockIds.length) clearLibraryHistoryTransient();
    updateBrowseState({ expandedStockIds: expanded });
  };

  const toggleIncludeReviewedStock = (instrumentId: string) => {
    const included = includeReviewedStockIds.includes(instrumentId)
      ? includeReviewedStockIds.filter(id => id !== instrumentId)
      : [...includeReviewedStockIds, instrumentId];
    updateBrowseState({ includeReviewedStockIds: included });
  };

  // The list may outlive a parent render. Events always use the last committed
  // handlers, including the latest full-data guard and review destination.
  const actions = { updateSort, updateBrowseState, toggleExpandedStock, toggleIncludeReviewedStock, openFilteredReview, onRequireStock, continueReview };
  const stockActions = useRef(actions);
  useLayoutEffect(() => { stockActions.current = actions; });
  const stockMarket = useMemo(
    () => separateMarket ? { marketDataLabels, marketDataStatuses } : null,
    [marketDataLabels, marketDataStatuses, separateMarket],
  );
  const bodyLabels = separateMarket ? undefined : marketDataLabels;
  const stockList = useMemo(() => (
    <LibraryStockRounds
      groups={showingFills ? visibleStockGroups : stockGroups}
      roundsOnly={showingFills}
      liveRoundNumbers={liveRoundNumbers}
      // LibraryStockRounds owns stock pagination and needs the complete
      // directory to keep the total/page count stable. Fill mode is a
      // deliberate single-instrument scope, so retain its narrowed list.
      directoryStocks={showingFills ? directoryPage : directory?.stocks}
      onRequireStock={directory ? id => stockActions.current.onRequireStock?.(id) ?? Promise.reject(Error("回合读取不可用")) : undefined}
      expandedStockIds={expandedStockIds}
      includeReviewedStockIds={includeReviewedStockIds}
      reviewStatus={reviewStatus}
      performanceByInstrument={performanceByInstrument}
      performanceByEpisode={performanceByEpisode}
      fxSnapshot={effectiveFxSnapshot}
      sort={effectiveSort}
      onSort={next => stockActions.current.updateSort(next)}
      performanceSortAvailability={performanceSortAvailability}
      page={showingFills ? 1 : stockPage}
      onPageChange={page => stockActions.current.updateBrowseState({ stockPage: page })}
      marketDataLabels={bodyLabels}
      localizedMetadataFailures={localizedMetadataFailures}
      marketDataStatuses={modelStatuses}
      onToggleExpanded={id => stockActions.current.toggleExpandedStock(id)}
      onToggleIncludeReviewed={id => stockActions.current.toggleIncludeReviewedStock(id)}
      onOpenRound={(row, queueIds) => stockActions.current.openFilteredReview(row.entry.instrument.id, row.item.episode.id, queueIds)}
      money={money}
      natureLabel={natureLabel}
      marketDataStatusLabel={marketDataStatusLabel}
      reviewTagLabel={reviewTagLabel}
      reportCurrency={reportCurrency}
    />
  ), [
    directory, directoryPage, showingFills, visibleStockGroups, stockGroups, liveRoundNumbers, expandedStockIds, includeReviewedStockIds, reviewStatus,
    performanceByInstrument, performanceByEpisode, effectiveFxSnapshot, effectiveSort,
    performanceSortAvailability, stockPage, bodyLabels, localizedMetadataFailures, modelStatuses, reportCurrency,
  ]);

  const updateBrowseMode = (nextMode: BrowseTab) => {
    if (nextMode === activeTab) return;
    updateBrowseState(nextMode === "statistics"
      ? { statistics: defaultStatistics }
      : { mode: nextMode === "fills" ? "stocks" : nextMode, statistics: undefined,
        ...(hasFillTab && nextMode !== "queue" ? {showFills: nextMode === "fills"} : {}) });
  };

  const sharedScopeControl = sharedScope && onSharedScopeChange
    ? <LibraryScopeControls scope={sharedScope} accountOptions={directory?.accounts ?? sharedAccountOptions} simulationRunOptions={simulationRunOptions} onChange={patch => runAfterDirectory(() => {
        if (patch.nature === "simulation" && onOpenSimulation) { onOpenSimulation(); return; }
        if (patch.nature && patch.nature !== sharedScope.nature) browseGeneration.current += 1;
        const nextPatch = withValidRun(patch);
        if (directory) committed.current.onSharedScopeChange?.(nextPatch);
        else onSharedScopeChange(nextPatch);
      })} />
    : null;
  const emptyBrowseAction = !hasImportedEntries
    ? onImport && <button type="button" data-library-focus="empty-import" className="primary-action" onClick={onImport}>去导入</button>
    : <button type="button" data-library-focus="empty-reset" className="secondary-action" onClick={resetBrowseFilters}>清除筛选</button>;
  const simulationScopeNotice = simulationScopeNeedsRun
    ? <p className="library-simulation-scope-notice" role="status">请选择模拟运行后查看交易库；不会合并多个模拟运行。</p>
    : null;
  const simulationMissingRunNotice = simulationScopeNeedsRun && simulationRunOptions.length === 0 && sharedSimulationHasMissingRun
    ? <p className="library-simulation-scope-notice" role="status">当前范围的模拟成交缺少可用的运行标识，无法按运行查看。请核对导入记录。</p>
    : null;
  const libraryHeaderData: LibraryHeaderData = {
    activeTab,
    scopeNotice: hasImportedEntries && !viewingStatistics ? simulationScopeNotice : null,
    hasFillTab: Boolean(hasFillTab),
    liveToolbar: sharedScope?.nature === "live" && !!sharedScopeControl,
    stockCount,
    roundCount,
    reviewedCount,
    allStatusRoundCount: directory?.ordered.length ?? allStatusBrowseRows.length,
    performanceGroupLabels,
    performanceSummary,
    performanceSortAvailability,
    effectiveSort,
    requestedCurrency,
    reportCurrency,
    missingConversion,
    roomFxSnapshot,
    roomFxUpdating,
    roomFxUpdateFailed,
    fxSnapshot,
    queueNotice,
    showingFills,
    statistics: Boolean(statistics),
    pendingCount,
    firstPending,
    hasImportedEntries,
    directoryMounted: Boolean(directory),
    sharedScope,
    sharedScopeControl,
    sourceBar,
    globalTools,
    globalSearch,
  };
  const libraryHeaderState: LibraryHeaderState = {
    browseState,
    draftQuery,
    filterDrawerOpen,
    mobileFiltersOpen,
    effectiveAccount,
    effectiveAccounts,
    effectiveTradeNature,
    advancedOptions,
    entries,
    sharedAccountOptions,
    marketOptions: filterOptions.marketOptions,
  };
  const libraryHeaderActions: LibraryHeaderActions = {
    advancedFilterTriggerRef,
    searchInput,
    browseTabFocusMode,
    onUpdateBrowseState: updateBrowseState,
    onUpdateSort: updateSort,
    onResetFilters: resetBrowseFilters,
    onApplyAdvancedFilters: applyAdvancedFilters,
    onRemoveAdvancedFilter: removeAdvancedFilter,
    onSetFilterDrawerOpen: setFilterDrawerOpen,
    onSetMobileFiltersOpen: setMobileFiltersOpen,
    onSetDraftQuery: setDraftQuery,
    onRequireFullData,
    onRunAfterDirectory: runAfterDirectory,
    onSetQueueNotice: setQueueNotice,
    onStartReview: startReview,
    onUpdateMode: updateBrowseMode,
    onFxSnapshotChange: setFxSnapshot,
  };
  const libraryHeader = <LibraryHeader key="library-header" data={libraryHeaderData} state={libraryHeaderState} actions={libraryHeaderActions} />;
  const emptyLibraryState = <LibraryEmptyState hasScopedEmptyState={Boolean(hasScopedEmptyState)} action={emptyBrowseAction} />;
  if (viewingStatistics) {
    return (
      <section ref={sectionRef} className="trade-library" aria-label="交易库" onFocusCapture={captureFocus}>
        {libraryHeader}
        <div className="library-statistics-view">
          {statisticsReport ? <StatisticsPanel report={statisticsReport} searching={!!query.trim()}
            onSelect={selection => updateBrowseState({ statistics: selection })}
            onOpen={(member, button) => {
              if (!member.instrumentId) return;
              button.focus();
              openFilteredReview(member.instrumentId, member.id, [member.id]);
            }} /> : <p role="status">正在读取统计参考汇率…</p>}
        </div>
      </section>
    );
  }

  if (!hasImportedEntries) {
    const emptyScopeNotice = sharedScopeControl && simulationScopeNeedsRun
      ? (simulationRunOptions.length > 0 ? simulationScopeNotice : simulationMissingRunNotice)
      : null;
    return (
      <section ref={sectionRef} className="trade-library" aria-label="交易库" onFocusCapture={captureFocus}>
        {libraryHeader}
        {emptyScopeNotice ?? emptyLibraryState}
      </section>
    );
  }

  if (selectedEntry && selectedEpisode) {
    const selectedIndex = selectedEntry.episodes.findIndex(item => item.episode.id === selectedEpisode.episode.id);
    const selectedNumber = selectedEntry.episodeCount - selectedIndex;
    return <LibraryEpisodeDetail
      selectedEntry={selectedEntry}
      selectedEpisode={selectedEpisode}
      selectedNumber={selectedNumber}
      detailEpisodeIds={detailIds}
      candles={candlesByInstrument[selectedEntry.instrument.id] ?? []}
      dailyReadStatuses={dailyReadStatuses}
      pendingDaily={pendingDaily}
      timeframe={timeframe}
      onTimeframeChange={onTimeframeChange}
      marketDataStatuses={marketDataStatuses}
      onInspectData={onInspectData}
      onRefreshMarketData={onRefreshMarketData}
      openReview={(instrumentId, episodeId, ids) => openFilteredReview(instrumentId, episodeId, ids)}
      queueIds={queueRows.map(row => row.item.episode.id)}
      onSelectEpisode={episodeId => updateBrowseState({ selectedEpisodeId: episodeId })}
      roomFxUpdating={roomFxUpdating}
      requestedCurrency={requestedCurrency}
      performanceTargetCurrency={performanceTargetCurrency}
      effectiveFxSnapshot={effectiveFxSnapshot}
      directory={directory}
      onRequireFullData={onRequireFullData}
      reviewsHydrated={reviewsHydrated}
      onSaveReview={onSaveReview}
      reviewExtras={reviewExtras}
      onComplete={directory ? () => stockActions.current.continueReview() : continueReview}
      markPending={markPending}
      onBack={() => updateBrowseState({ selectedInstrumentId: null, selectedEpisodeId: null })}
    />;
  }

  if (mode === "queue" && !selectionMissing) return (
    <section ref={sectionRef} className="trade-library" aria-label="交易库" onFocusCapture={captureFocus}>
      {libraryHeader}
      <ReviewQueue
        entries={entries}
        rows={browseRows}
        sort={effectiveSort}
        onSort={updateSort}
        performanceSortAvailability={performanceSortAvailability}
        onOpen={openQueued}
        performanceByEpisode={performanceByEpisode}
        page={roundPage}
        onPageChange={page => updateBrowseState({ roundPage: page })}
        reportCurrency={reportCurrency}
        selectedIds={selectedQueueIds}
        onSelectionChange={updateQueueSelection}
      />
      {browseRows.length === 0 && emptyBrowseAction && <div className="library-empty-actions">{emptyBrowseAction}</div>}
    </section>
  );

  return (
    <section ref={sectionRef} className="trade-library" aria-label="交易库" onFocusCapture={captureFocus}>
      {selectionMissing && <p role="alert" className="navigation-notice">原股票或交易回合已变化，请重新选择。<button type="button" onClick={() => updateBrowseState({ selectedInstrumentId: null, selectedEpisodeId: null })}>重新选择</button></p>}
      {libraryHeader}

      {showingFills && hasImportedEntries ? (
        <LiveFillList browse={browseState} update={updateBrowseState} activity={homeActivity}
          directory={directory} revision={directoryRevision} rows={browseRows}
          onFilteredEpisodeIds={onFilteredFillEpisodeIds}>
          <StockMarketContext.Provider value={stockMarket}>{stockList}</StockMarketContext.Provider>
        </LiveFillList>
      ) : stockCount === 0 ? (
        <div className="library-empty">
          <Database size={28} />
          <strong>
            {!hasImportedEntries ? "还没有导入交易" : "没有符合条件的股票"}
          </strong>
          <span>
            {!hasImportedEntries
              ? "使用下方“去导入”添加券商成交记录。"
              : "调整搜索词或筛选条件后再试。"}
          </span>
          {emptyBrowseAction}
        </div>
      ) : (
        <StockMarketContext.Provider value={stockMarket}>
          {stockList}
        </StockMarketContext.Provider>
      )}
    </section>
  );
}
