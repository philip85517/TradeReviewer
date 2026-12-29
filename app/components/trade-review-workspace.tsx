"use client";

import { createWorkspaceViewActions, useWorkspaceRoomState, useWorkspaceRooms } from "./workspace/use-workspace-rooms";
import { useWorkspaceEvidence, useDirectoryAuthority } from "./workspace/use-directory-authority";
import { DirectReviewEntry, type StrategyReviewTarget } from "./workspace/strategy-review-entry";
import { WorkspaceDataPage } from "./workspace/workspace-data-page";
import { WorkspaceSettingsPage } from "./workspace/workspace-settings-page";
import { WorkspaceInsightsPage } from "./workspace/workspace-insights-page";
import { useWorkspaceStorage, useWorkspaceMetadata } from "./workspace/use-workspace-storage";
import { useWorkspaceMarketSession } from "./workspace/use-workspace-market-session";
import { useWorkspaceChartSession } from "./workspace/use-workspace-chart-session";
import { useWorkspaceScopeChange, useWorkspaceScopeState } from "./workspace/use-workspace-scope";
import { useWorkspaceInstruments } from "./workspace/use-workspace-instruments";
import { useWorkspaceLibraryModel } from "./workspace/use-workspace-library-model";
import { useWorkspaceReviews } from "./workspace/use-workspace-reviews";
import { useWorkspaceCash } from "./workspace/use-workspace-cash";
import { useWorkspaceNavigation } from "./workspace/use-workspace-navigation";
import { useReviewLayout, WorkspaceReviewHeader } from "./workspace/use-review-layout";
import { WorkspaceRecallHost } from "./workspace/workspace-recall-host";
import { createWorkspaceReviewExtras } from "./workspace/workspace-review-extras";
import { createWorkspaceDemoReview } from "./workspace/workspace-demo-review";
import { createWorkspaceEpisodeSidebar } from "./workspace/workspace-episode-sidebar";
import { createWorkspaceDataChecks, type DataCheckTarget } from "./workspace/workspace-data-checks";
import { createWorkspaceLibraryEntry } from "./workspace/workspace-library-entry";
import { createWorkspaceReviewRouting } from "./workspace/workspace-review-routing";
import { useWorkspaceReload, useWorkspaceRevisions } from "./workspace/use-workspace-revisions";
import { useToast } from "./ui/toast-provider";
import { useImportOrchestrator } from "./workspace/use-import-orchestrator";
import type { WorkspaceView, StorageState } from "./workspace/workspace-bootstrap";
import { createWorkspaceReviewSelection } from "./workspace/workspace-review-selection";
import { REVIEW_ID } from "./workspace/demo-session";
import { useDemoChartModel } from "./workspace/use-demo-chart-model";
import { useWorkspacePlayback } from "./workspace/use-workspace-playback";
import { isDefaultDirectoryLocation } from "./workspace/bootstrap-scope";
import { WorkspaceNavigation } from "./workspace/workspace-navigation";
import { useWorkspaceRecovery } from "./workspace/use-workspace-recovery";
import { useLiveDirectory } from "./workspace/use-live-directory";
import { useLibraryMarketView } from "./workspace/use-library-market-view";
import { useWorkspaceTagSuggestions } from "./workspace/use-workspace-tag-suggestions";
import { useWorkspaceInsights } from "./workspace/use-workspace-insights";
import { useLibraryDataScope } from './workspace/library-data-scope';
import { useWorkspaceReplay } from "./workspace/use-workspace-replay";
import { useWorkspaceMarketReads } from "./workspace/use-workspace-market-reads";
import { useWorkspaceDrawings } from "./workspace/use-workspace-drawings";
import { useLiveListLocation } from "./workspace/use-live-list-location";
import { libraryModeHref } from "../lib/navigation/library-mode";
import { fullLibraryBrowse } from './home/full-library';
import { roomTodayKey } from "../lib/reviews/trading-room-scope";
import { BookOpenCheck } from "lucide-react";
import { WorkspaceStockData } from "./workspace/workspace-stock-data";
import { WorkspaceModuleLoading } from "./workspace-connecting";
import { WorkspaceDashboardPage, WorkspaceDashboardFooter } from "./workspace/workspace-dashboard-page";
import { useWorkspaceGlobalTools } from "./workspace/workspace-global-tools";
import { tradeRepairClient } from "../lib/storage/trade-repair-client";
import {
  useLayoutEffect,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import type { DemoReplayFrame } from "../lib/demo/replay-frame";
import type { TagSuggestionRecord } from "../lib/insights/types";
import { episodePlanAtCursor } from "../lib/reviews/review-metrics";
import type { EpisodeReviewRecord } from "../lib/reviews/types";
import type { ActiveAliasLoader } from "../lib/storage/migration-browser-alias";
import type { SqliteHttpClient } from "../lib/storage/sqlite-http-client";
import { buildTradeEpisodes } from "../lib/trades/episodes";
import type { TradeExecution } from "../lib/trades/types";
import type { ScreenshotImportDependencies } from "./import/use-screenshot-import";
import type { TradeLibraryTarget, TradeLibraryBrowseState } from "./library/trade-library";
import { FxPanel } from "./data-management/fx-panel";
import type { SharedScope } from "../lib/reviews/shared-scope";
import { toRoomFxSnapshot } from "../lib/fx/room-contracts";
import { useFxRates } from "../lib/fx/use-fx-rates";
import { useMarketRefreshController } from "./workspace/use-market-refresh-controller";
import { useWorkspaceBootstrap } from "./workspace/use-workspace-bootstrap";
import {
  useWorkspaceImportInputs,
  WorkspaceImportDialogs,
  WorkspaceImportInputs,
} from "./workspace/workspace-import";
import type { ReviewDashboardProps } from "./workspace/workspace-dashboard-contract";

const exportLegacyBrowserState: NonNullable<TradeReviewWorkspaceProps["legacyStateExporter"]> = async options => {
  const legacy = await import("../lib/storage/browser-state-export");
  return legacy.exportLegacyBrowserState(options);
};

// Start alongside directory hydration. Rendering a new lazy boundary only
// after the directory commits would add a second fallback frame to cold visits.
function useLibraryPage(active: boolean) {
  type Page = typeof import("./workspace/workspace-library-page");
  const [page, setPage] = useState<Page | { error: unknown }>();
  useEffect(() => {
    if (!active || page) return;
    let current = true;
    void import("./workspace/workspace-library-page").then(
      module => { if (current) setPage(module); },
      error => { if (current) setPage({ error }); },
    );
    return () => { current = false; };
  }, [active, page]);
  if (page && "error" in page) throw page.error;
  return page;
}

function WorkspaceLazyFallback() {
  return <div aria-hidden="true" style={{ minWidth: 0, minHeight: "100%", flex: "1 1 auto" }} />;
}

export { defaultAccountIdForInstrument, accountIdForQualityCheck } from "./workspace/account-quality";

export type TradeReviewWorkspaceProps = {
  initialFrame: DemoReplayFrame;
  showDemo?: boolean;
  formalSimulationEntry?: boolean;
  initialView?: "insights" | "data" | "settings";
  homeLibraryEntry?: {
    accounts: string[]; market: string; from: string | null; to: string | null;
    strategyReview?: StrategyReviewTarget;
    holdingReview?: { holdingId: string; version: string };
    instrumentId?: string; returnTo?: string; notice?: string;
    browse?: Partial<TradeLibraryBrowseState>; reportCurrency?: SharedScope["reportCurrency"];
  };
  /** Optional future data-management module, such as the FX updater. */
  fxSlot?: ReactNode;
  screenshotImportDependencies?: Partial<ScreenshotImportDependencies>;
  /** Injectable only for integration tests; production creates the HTTP client. */
  storageClient?: SqliteHttpClient;
  legacyStateExporter?: (options?: { excludeDemo?: boolean }) => Promise<import("../lib/storage/sqlite-contracts").BrowserStatePayload | null>;
  /** The active migration alias read is injectable for deterministic workspace tests. */
  activeAliasLoader?: ActiveAliasLoader;
};

type TradeReviewWorkspaceCoreProps = TradeReviewWorkspaceProps & (
  | { Dashboard: ComponentType<ReviewDashboardProps> }
  | { Dashboard?: never; homeLibraryEntry: NonNullable<TradeReviewWorkspaceProps["homeLibraryEntry"]> }
);


export function TradeReviewWorkspace({
  Dashboard,
  initialFrame,
  homeLibraryEntry,
  formalSimulationEntry = false,
  showDemo = true,
  initialView,
  fxSlot,
  screenshotImportDependencies,
  storageClient: storageClientOverride,
  legacyStateExporter = exportLegacyBrowserState,
  activeAliasLoader: activeAliasLoaderOverride,
}: TradeReviewWorkspaceCoreProps) {
  const storage = useWorkspaceStorage(storageClientOverride, activeAliasLoaderOverride);
  const {
    storageClient, ownsDecodedBootstrap, activeAliasLoader, metadataRepository,
    storedInstruments, setStoredInstruments, localizedMetadataFailures,
  } = storage;
  const invalidateBootstrapRef = useRef<() => void>(() => {});
  const onScopeReadStart = useCallback(() => invalidateBootstrapRef.current(), []);
  const libraryDataScope = useLibraryDataScope(storageClient, homeLibraryEntry, onScopeReadStart);
  const {
    ensureFull, isScoped, read: readLibraryData, complete: completeLibraryDataScope,
    fail: failLibraryDataScope, reloadKey: libraryDataReloadKey, context: libraryDataScopeContext,
    fullRequested: libraryDataScopeFullRequested, request: libraryDataScopeRequest,
  } = libraryDataScope;
  const {
    marketDataRepository, marketReadScheduler, directoryPage, setDirectoryPage, claimDirectoryMount,
    quoteOwner, quoteBatch, detailDailyId, setDetailDailyId, marketStates, marketDataJobs,
    marketDataRefresh, failedMarketDataIds, hydratedMarketIds, marketIntradayReadyKeys,
    setMarketIntradayReadyKeys, marketReadAttempt, setMarketReadAttempt, marketDataRequestSequences,
    marketDataAbortControllers, refreshCancellation, bootstrapQuotes, bootstrapMarket,
  } = useWorkspaceMarketSession(storageClient);
  const {
    marketDataJobsRef, acceptedInitial, marketHydrationKeys, marketHydrationInFlight, marketIntradayKeys,
  } = bootstrapQuotes;
  const { setMarketStates, setQuoteBatch, setHydratedMarketIds } = bootstrapMarket;

  const reviewLayout = useReviewLayout();
  const [summaryEpisode, setSummaryEpisode] = useState<string | null>(null);
  const reviewStageRef = useRef<HTMLDivElement>(null);
  const {
    layout, stockDrawerOpen, setStockDrawerOpen, setDrawerOpen, setImportManagementOpen,
  } = reviewLayout;
  const [dataTarget, setDataTarget] = useState<DataCheckTarget>();
  const {
    homeActivityRange, setHomeActivityRange, sharedScope, setSharedScope, setSharedScopeRestored,
    sharedScopeRef, sharedScopeChangeGeneration, sharedScopeInitialized, sharedScopeByNature,
    sharedScopeRequestGeneration, focusInteractionGeneration, libraryFocusRestoreOverride,
    setLibraryFocusRestoreOverride, libraryFocusReturnTrigger, setLibraryFocusReturnTrigger,
    aliasRecoveryState, setAliasRecoveryState, aliasRecoveryError, setAliasRecoveryError,
    aliasRecoveryAttempt, setAliasRecoveryAttempt,
    activeAliases, setActiveAliases,
  } = useWorkspaceScopeState(homeLibraryEntry);
  const liveList = useLiveListLocation(formalSimulationEntry && !showDemo, sharedScope, homeActivityRange);
  const { showToast } = useToast();
  const notify = useCallback((message: string) => {
    showToast({ message });
  }, [showToast]);
  const initialWorkspaceView: WorkspaceView = initialView ??
    (homeLibraryEntry || !Dashboard ? "library" : showDemo ? "review" : "dashboard");
  const roomState = useWorkspaceRoomState({
    sharedScope,
    initialWorkspaceView,
    initialDashboardOpened: Boolean(Dashboard) && !showDemo && !homeLibraryEntry,
    initialReviewReturnView: Dashboard && !showDemo ? "dashboard" : "library",
    initialLibraryBrowseState: () => homeLibraryEntry ? {
      ...fullLibraryBrowse(homeLibraryEntry), ...homeLibraryEntry.browse, scrollTop: liveList.position?.scrollTop ?? 0,
    } : undefined,
    initialLibraryFocus: liveList.position?.focus,
  });
  const {
    libraryBrowseState, setLibraryBrowseState, libraryBrowseByNature, libraryFocusByNature, setLibraryFocusByNature,
    librarySourceSnapshot, setLibrarySourceSnapshot, dashboardRestoreContext, setDashboardRestoreContext,
    reviewQueueIds, setReviewQueueIds, navigationNotice, setNavigationNotice, activeView,
    libraryQueueSelection, setLibraryQueueSelection,
    dashboardOpened, settingsOpened, reviewReturnView, setReviewReturnView, dataTab: selectedDataTab, setDataTab,
    recallLeaveGuardRef, dataCheckAliveRef, fullDataRevealHandlerRef, navigationAttemptRef,
    liveRevision, reloadForNavigation, workspaceRoot, notificationOrigin,
    registerFullDataRevealHandler, registerRecallLeaveGuard,
  } = roomState;
  const fxRates = useFxRates({
    enabled: !showDemo,
    shouldTransitionInitialGet: () => !showDemo && ownsDecodedBootstrap && Boolean(homeLibraryEntry) &&
      isDefaultDirectoryLocation(),
  });
  const { libraryFx, acceptLibraryFx } = fxRates;
  const fxSnapshot = useMemo(
    () => fxRates.apiSnapshot ?? toRoomFxSnapshot(fxRates.state),
    [fxRates.apiSnapshot, fxRates.state],
  );
  const liveLibrary = !showDemo && sharedScope.nature === "live";
  // A previous day's pair is a fallback only after the automatic GET settles.
  // Today's recorded attempt (including a failure) and manual refresh keep it.
  const libraryFxUpdating = liveLibrary && fxRates.loading && libraryFx?.attemptDay !== roomTodayKey();
  const libraryFxSnapshot = libraryFxUpdating ? null : libraryFx?.snapshot ?? null;
  const resolvedFxSlot = fxSlot ?? (
    !showDemo ? (
      <FxPanel
        state={fxRates.state}
        loading={fxRates.loading}
        refreshing={fxRates.refreshing}
        error={fxRates.error}
        onRefresh={fxRates.refresh}
      />
    ) : undefined
  );
  const {
    timeframe, setTimeframe, legacyTimeframe, setLegacyTimeframe, historyMode, setHistoryMode,
    frame, setFrame, chartTools, drawingHistory, setDrawingHistory, activePanelTab, setActivePanelTab,
    settings, setSettings, selectedInstrumentId, setSelectedInstrumentId, selectedEpisodeId,
    setSelectedEpisodeId, currentSelectionRef, locateRequest, setLocateRequest, importedCursor,
    setImportedCursor, reviewStates, setReviewStates, drawingDraftsRef, drawingSaveErrorsRef,
    drawingEpisodeRef, importedReplaySelectionGeneration, importedReplayInteractionGeneration,
    pendingImportedReplayRestore, onReplaySelectionChange, invalidatePendingImportedReplayRestore, bootstrapSelection,
  } = useWorkspaceChartSession(initialFrame, showDemo);
  const { setActiveTool, setSelectedDrawingId, setLayersOpen } = chartTools;
  const [importedExecutions, setImportedExecutions] = useState<TradeExecution[]>([]);
  const [importError, setImportError] = useState<string | null>(null);
  const [chartSettingsError, setChartSettingsError] = useState<string | null>(null);
  const [reviewsHydrated, setReviewsHydrated] = useState(false);
  const [suggestionDecisions, setSuggestionDecisions] = useState<TagSuggestionRecord[]>([]);
  const [suggestionsHydrated, setSuggestionsHydrated] = useState(false);
  const [libraryTarget, setLibraryTarget] = useState<TradeLibraryTarget>();
  const [hydrated, setHydrated] = useState(false);
  const [storageState, setStorageState] = useState<StorageState>("loading");
  const libraryPage = useLibraryPage(activeView === "library");
  const {
    episodeReviews, setEpisodeReviews, recallSummariesByEpisode,
    setRecallSummariesByEpisode, handleRecallSaved, saveReview,
  } = useWorkspaceReviews({ storageClient, activeView, storageState, isScoped });
  const [storageError, setStorageError] = useState<string | null>(null);
  const { evidencePublication, setEvidencePublication, evidencePublicationRef, initialOwner } =
    useWorkspaceEvidence(storageState);
  const reload = useWorkspaceReload({
    reloadKey: libraryDataScope.reloadKey, invalidateBootstrapRef, sharedScopeChangeGeneration,
    evidencePublicationRef, setEvidencePublication,
  });
  const {
    bootstrapAttempt, setBootstrapAttempt, bootstrapGeneration, bootstrapController, pendingMigrationReloads,
    currentExecutionSnapshot, importedExecutionsRef, rawExecutionsRef, rawGenerationRef,
    retained, setRetained, currentBootstrapEffect, revisionDisplayOwner, retainedDisplayRef, currentDisplayReloadKey,
    reloadOwnerMounted, startRevisionAwareReload, reloadAfterMigrationCommit,
  } = reload;
  const { directoryUpgradeRef: directoryUpgrade, requireAuthoritative } = useDirectoryAuthority({
    directoryPage: Boolean(directoryPage), ensureFull, startRevisionAwareReload, setNavigationNotice,
  });
  const libraryTargetSequence = useRef(0);

  const [libraryCandidateIds, setLibraryCandidateIds] = useState<ReadonlySet<string>>();
  const {
    currentPublication, currentDisplay, rawImportedInstruments, rawImportedInstrumentHydrationKey,
    holdingResult, importedInstruments, instrumentMetadata, selectedRawImportedInstrument,
    selectedImportedInstrument, episodes: instrumentEpisodes, selectedEpisode, selectedReplayIdentity,
    searchableInstruments, instrumentSummaryCacheRef,
  } = useWorkspaceInstruments({
    evidencePublication, importedExecutions, retained, reloadKey: libraryDataScope.reloadKey,
    selectedInstrumentId, selectedEpisodeId, storedInstruments, showDemo,
  });
  // Evidence may grow from a scoped read to a full publication. Resolve the active
  // ID against the evidence, but never use that upgrade to broaden navigation.
  const episodes = useMemo(() => libraryCandidateIds && activeView === "review"
    ? instrumentEpisodes.filter(episode => libraryCandidateIds.has(episode.id))
    : instrumentEpisodes, [activeView, instrumentEpisodes, libraryCandidateIds]);
  useEffect(() => {
    onReplaySelectionChange();
  }, [selectedReplayIdentity, onReplaySelectionChange]);
  const {
    activeCursor, selectedImportedInstrumentId, selectedMarketState,
    selectedMarketHydrationKey, selectedIntradayReady, importedAvailability, recallCandlesByTimeframe,
    effectiveImportedCursor, importedTimelineCandles, importedReplay, importedCanGoForward,
    demoSnapshot, legacyChartData,
  } = useWorkspaceReplay({
    selectedImportedInstrument, selectedRawImportedInstrument, selectedEpisode, marketStates,
    marketIntradayReadyKeys, marketIntradayKeys, timeframe, importedCursor, historyMode, frame,
  });
  const {
    playing, setPlaying, stepping, stopDemoPlayback, restoring, setRestoring,
    replayError, setReplayError, speed, setSpeed, replayRequestSequence, requestFrame, demoRevealRequest,
  } = useWorkspacePlayback({
    frame, setFrame, selectedImportedInstrument, importedCanGoForward,
    importedTimelineCandles, activeCursor, setImportedCursor,
  });
  const currentDataCursorRef = useRef(activeCursor);
  useLayoutEffect(() => { currentDataCursorRef.current = activeCursor; }, [activeCursor]);
  const activeEpisodeId = selectedImportedInstrument
    ? selectedEpisode?.id ?? selectedEpisodeId
    : REVIEW_ID;
  const activeReview = episodeReviews[activeEpisodeId];
  const activePlan = episodePlanAtCursor(activeReview, activeCursor);
  const demoModel = useDemoChartModel({
    legacyChartData, frame, activeCursor, selectedEpisode,
    activePlan, timeframe, stepping, restoring, replayError,
  });

  const quotedEntry = directoryPage ?? (quoteOwner && quoteOwner === currentPublication ? quoteOwner : undefined);
  const marketRefreshController = useMarketRefreshController({
    resumeScopeKey: JSON.stringify([sharedScope.nature, sharedScope.simulationRunId, [...sharedScope.accountIds].sort()]),
    storageClient,
    marketDataRepository,
    metadataRepository,
    marketReadScheduler,
    currentExecutionSnapshot,
    marketStates,
    setMarketStates,
    setMarketDataJobs: bootstrapMarket.setMarketDataJobs,
    setMarketDataRefresh: bootstrapMarket.setMarketDataRefresh,
    setFailedMarketDataIds: bootstrapMarket.setFailedMarketDataIds,
    setHydratedMarketIds,
    setImportError,
    setStoredInstruments,
    notify,
    quotedEntry,
    evidencePublicationRef,
    marketDataRequestSequences,
    marketDataJobsRef,
    marketDataAbortControllers,
    refreshCancellation,
    marketHydrationKeys,
    marketHydrationInFlight,
  });
  const { startMarketDataUpdate } = marketRefreshController;
  const { selectImportedSummary, selectInstrument, selectEpisode } = createWorkspaceReviewSelection({
    activeView, currentDisplay, drawingDraftsRef, drawingEpisodeRef, frame, importedInstruments,
    marketStates, navigationAttemptRef, recallLeaveGuardRef, replayRequestSequence, reviewStates,
    selectedMarketState, episodes, showDemo, invalidatePendingImportedReplayRestore,
    setActivePanelTab, setActiveTool, setDrawerOpen, setDrawingHistory, setImportManagementOpen,
    setImportedCursor, setLayersOpen, setLocateRequest, setPlaying, setReplayError, setRestoring,
    setReviewQueueIds, setSelectedDrawingId, setSelectedEpisodeId, setSelectedInstrumentId,
    setLibraryCandidateIds, libraryCandidateIds, selectedInstrumentId,
    stopDemoPlayback, setTimeframe, setFrame,
  });

  const importOrchestrator = useImportOrchestrator({
    currentExecutionSnapshot,
    metadataRepository,
    storageClient,
    reviewing: activeView === "review",
    screenshotImportDependencies,
    notify,
    setImportError,
    selectImportedSummary,
    commitImportedExecutions,
    applyCorrectedExecutions,
    startMarketDataUpdate,
  });
  const {
    beginSupplement, pendingImport, importing, importHistory, setImportHistory,
  } = importOrchestrator;

  const listBatch = quotedEntry && quotedEntry === quoteBatch?.owner ? quoteBatch : undefined;
  const {
    marketDataCandles, dailyCoverageByInstrument, listQuotes,
    marketDataStatuses, marketDataLabels, marketDataDailyStatuses,
  } = useLibraryMarketView({
    pageInstruments: directoryPage?.liveDirectory.instruments ?? importedInstruments,
    importedInstruments,
    marketStates,
    marketDataJobs,
    hydratedMarketIds,
    listBatch,
    showLiveCoverage: activeView === "library" && liveLibrary,
  });
  const dataTab = selectedDataTab ?? (importedInstruments.length ? "market" : "import");
  const directory = useLiveDirectory(directoryPage, {
    metadata: storedInstruments, reviews: episodeReviews, recalls: recallSummariesByEpisode,
    fx: libraryFxSnapshot ?? undefined, projections: listQuotes, candles: marketDataCandles,
    statuses: marketDataStatuses,
  });
  const {
    tradeLibraryEntries, scopedTradeLibraryEntries, episodeNumbers,
    sharedAccountOptions, qualityAccounts, sharedSimulationRunOptions,
    sharedSimulationHasMissingRun, holdingsQuotesByInstrument, holdingsAsOf, currentEpisodeIds,
  } = useWorkspaceLibraryModel({
    importedInstruments, marketDataCandles, marketDataStatuses, episodeReviews,
    recallSummariesByEpisode, currentDisplay, listQuotes, homeActivityRange, sharedScope,
    activeView, dataTab, selectedImportedInstrumentId, episodes,
    directoryAccounts: directoryPage?.liveDirectory.accounts,
    directory: libraryDataScope.directory,
  });
  const reviewInstrumentIds = useMemo(() => {
    if (activeView !== "review" || !libraryCandidateIds) return;
    return new Set(tradeLibraryEntries
      .filter(entry => entry.episodes.some(({ episode }) => libraryCandidateIds.has(episode.id)))
      .map(entry => entry.instrument.id));
  }, [activeView, libraryCandidateIds, tradeLibraryEntries]);
  const reviewInstruments = useMemo(() => reviewInstrumentIds
    ? searchableInstruments.filter(item => reviewInstrumentIds.has(item.id))
    : searchableInstruments, [reviewInstrumentIds, searchableInstruments]);
  const { updateSharedScope } = useWorkspaceScopeChange({
    setScope: setSharedScope, scopeRef: sharedScopeRef,
    scopeChangeGeneration: sharedScopeChangeGeneration,
    scopeRequestGeneration: sharedScopeRequestGeneration,
    scopeByNature: sharedScopeByNature, focusInteractionGeneration,
    isScoped, ensureFull, setRetained, libraryBrowseByNature,
    setLibraryBrowseState, setLibraryFocusRestoreOverride, setLibraryQueueSelection,
  });

  useEffect(() => {
    if (libraryDataScope.isScoped || tradeLibraryEntries.length === 0 || sharedScope.nature !== "simulation" || !sharedScope.simulationRunId) return;
    if (!sharedSimulationRunOptions.some(option => option.id === sharedScope.simulationRunId)) {
      // Keep a restored scope safe when its account no longer contains the run.
      updateSharedScope({ simulationRunId: null });
    }
  }, [libraryDataScope.isScoped, sharedScope.nature, sharedScope.simulationRunId, sharedSimulationRunOptions, tradeLibraryEntries.length, updateSharedScope]);
  const cash = useWorkspaceCash({
    activeView, settingsOpened, showDemo, sharedScope, sharedAccountOptions,
    initialCashReady: hydrated,
    instrumentMetadata, fxSnapshot, importedExecutions,
  });
  const qualityInput = useMemo(
    () => ({
      marketDataStatuses,
      marketDataDailyStatuses,
      marketDataCandles,
      marketDataLabels,
      marketDataJobs,
      fxState: fxRates.state,
      fxSnapshot,
    }),
    [fxRates.state, fxSnapshot, marketDataCandles, marketDataDailyStatuses, marketDataJobs, marketDataLabels, marketDataStatuses],
  );

  const pendingReviewInstrumentIds = useMemo(() => tradeLibraryEntries.filter((entry) => entry.reviewedEpisodeCount < entry.episodeCount).map((entry) => entry.instrument.id), [tradeLibraryEntries]);
  const needsTagSuggestions = activeView === "library" || activeView === "insights" ||
    (activeView === "review" && !selectedImportedInstrument);
  const { tagSuggestions, confirmSuggestion, editSuggestion, rejectSuggestion, revokeSuggestion } =
    useWorkspaceTagSuggestions({
      needsTagSuggestions, tradeLibraryEntries, marketDataCandles, storageClient,
      suggestionDecisions, setSuggestionDecisions, episodeReviews, setEpisodeReviews,
    });
  const insights = useWorkspaceInsights({
    activeView, directory: libraryDataScope.directory,
    tradeLibraryEntries,
    needsInsightEpisodeContexts: needsTagSuggestions,
    marketDataCandles,
    marketDataStatuses,
    marketDataDailyStatuses,
    hydratedMarketIds,
    suggestionDecisions,
    dailyCoverageByInstrument,
  });
  // These actions run after render, once the room history and review routing are connected.
  const { requestRoomNavigation, setActiveView } = createWorkspaceViewActions({
    ...roomState, reloadOwnerMounted, sharedScopeRef, demoModel: Boolean(demoModel),
    dashboardAvailable: Boolean(Dashboard), directoryPage: Boolean(directoryPage),
    requireAuthoritative, isScoped, ensureFull, invalidatePendingImportedReplayRestore,
    stopDemoPlayback, setLocateRequest, prepareInsightReturn: () => prepareInsightReturn(),
    commitHistory: next => workspaceHistory.commit(next),
    cancelTraversal: () => workspaceHistory.cancelTraversal(),
  });
  const libraryNavigation = {
    libraryBrowseByNature, libraryBrowseState, libraryTargetSequence, sharedScope, updateSharedScope,
    setActiveView, setDashboardRestoreContext, setLibraryBrowseState, setLibrarySourceSnapshot,
    setLibraryTarget, setNavigationNotice, setPlaying,
  };
  // eslint-disable-next-line react-hooks/refs -- Browse history is read on entry.
  const { showSearchResult, openLibraryQueue } = createWorkspaceLibraryEntry(libraryNavigation);
  const {
    withCurrentTrades, changeLibraryScope, openInsightEpisode, requireCurrentStock, openGlobalSearchResult,
    insightsPage, resumeMarket, prepareInsightReturn,
  } = useWorkspaceNavigation({
    activeView, reviewReturnView, sharedScope, isScoped, insightScope: JSON.stringify([insights.summaryScope, insights.summaryFilters]),
    directoryPage: Boolean(directoryPage), directory, directoryUpgrade, getCommitted: () => getCommitted(),
    requireAuthoritative, deferNavigation: action => deferNavigation(action), updateSharedScope, showSearchResult,
    // Review routing uses the navigation guard returned by this hook. Resolve the handler on interaction.
    openLibraryEpisode: (...args) => openLibraryEpisode(...args),
    focusInteractionGeneration, navigationAttemptRef, liveRevision, sharedScopeChangeGeneration,
    reload, reloadForNavigation, recallLeaveGuardRef, setNavigationNotice,
    cancelTraversal: () => workspaceHistory.cancelTraversal(),
  });
  // eslint-disable-next-line react-hooks/refs -- Notification origin is read on return.
  const reviewRouting = createWorkspaceReviewRouting({
    ...libraryNavigation, activeEpisodeId, activeView, hasDashboard: Boolean(Dashboard),
    importedInstruments, librarySourceSnapshot, notificationOrigin, reviewQueueIds, reviewReturnView,
    selectedEpisode, selectedEpisodeId, selectedImportedInstrumentId, tradeLibraryEntries,
    selectImportedSummary, withCurrentTrades, notify, setActivePanelTab, setHistoryMode,
    setHomeActivityRange, setImportManagementOpen, setLibraryFocusByNature,
    setLibraryFocusReturnTrigger, setReviewQueueIds, setReviewReturnView,
  });

  const {
    openLibraryEpisode, returnToLibrary, clearHomeActivityRange,
    returnToDashboardSource, returnFromReview: returnToWorkspace,
  } = reviewRouting;

  const { selectionIdentityRef, reviseCurrentTrades } = useWorkspaceRevisions({
    reload, libraryDataScope, invalidateBootstrapRef, sharedScopeChangeGeneration, evidencePublicationRef,
    instrumentSummaryCacheRef, selectedInstrumentId, selectedEpisodeId, selectedAccountId: selectedEpisode?.accountId,
    activeView, dataTarget, marketReadScheduler, setNavigationNotice, showDemo,
  });

  useWorkspaceBootstrap({
    runtime: {
      directoryPage, formalSimulationEntry, homeLibraryEntry, initialWorkspaceView,
      hydrated, isScoped, marketDataJobs, ownsDecodedBootstrap, storageState,
    },
    lifecycle: {
      acceptLibraryFx, activeAliasLoader, aliasRecoveryAttempt, bootstrapAttempt,
      initialFrameCursor: initialFrame.cursor, legacyStateExporter, showDemo, storageClient,
      libraryDataReloadKey, readLibraryData, completeLibraryDataScope, failLibraryDataScope,
      libraryDataScopeContext, libraryDataScopeFullRequested, libraryDataScopeRequest,
    },
    refs: {
      request: { bootstrapGeneration, bootstrapController, pendingMigrationReloads, reloadForNavigation },
      display: {
        currentBootstrapEffect, revisionDisplayOwner, retainedDisplayRef, currentDisplayReloadKey,
        rawGenerationRef, evidencePublicationRef, rawExecutionsRef, importedExecutionsRef,
        initialOwner, liveRevision, instrumentSummaryCacheRef,
      },
      scope: { sharedScopeRef, sharedScopeInitialized, sharedScopeChangeGeneration },
      quotes: bootstrapQuotes,
      cursor: { drawingEpisodeRef, currentSelectionRef, selectionIdentityRef, recallLeaveGuardRef },
    },
    actions: {
      recovery: {
        setStorageState, setStorageError, setRestoring, setHydrated,
        aliasStatus(state, message) {
          setAliasRecoveryState(state);
          if (message !== undefined) setAliasRecoveryError(message);
        },
      },
      directory: {
        setStoredInstruments, setRecallSummariesByEpisode, setDirectoryPage,
        setSharedScope, setSharedScopeRestored, setActiveAliases,
      },
      publication: { setEvidencePublication, setImportedExecutions, setImportHistory, setRetained },
      reviews: {
        setEpisodeReviews, setSettings,
        hydrateReviews(states, reviews, suggestions, alreadyLoaded) {
          setReviewStates(current => alreadyLoaded ? { ...states, ...current } : states);
          setEpisodeReviews(reviews);
          setReviewsHydrated(true);
          setSuggestionDecisions(suggestions);
          setSuggestionsHydrated(true);
        },
      },
      market: bootstrapMarket,
      selection: { ...bootstrapSelection, setNavigationNotice, setReplayError },
    },
    currentExecutionSnapshot,
  });
  const localizeVisibleOnly = Boolean(homeLibraryEntry) && !showDemo;
  const localizeLibraryPage = useWorkspaceMetadata(storage, { localizeVisibleOnly, isScoped, hydrated });

  const { selectedMarketHydrated, retryMarketRead } = useWorkspaceMarketReads({
    holdingResult, currentDisplay, rawImportedInstruments, analysisHistoryKey: insights.historyKey,
    selectedImportedInstrument, selectedRawImportedInstrument, selectedEpisode, selectedReplayIdentity,
    timeframe, setTimeframe, importedCursor, setImportedCursor, reviewStates,
    importedReplaySelectionGeneration, importedReplayInteractionGeneration, pendingImportedReplayRestore,
    hydrated, activeView, directoryPage, quotedEntry, listBatch, acceptedInitial, setQuoteBatch,
    dataTarget, detailDailyId, marketStates, setMarketStates, hydratedMarketIds, setHydratedMarketIds,
    rawImportedInstrumentHydrationKey, selectedMarketHydrationKey, marketReadAttempt,
    marketHydrationKeys, marketHydrationInFlight, marketIntradayKeys, setMarketIntradayReadyKeys,
    marketReadScheduler, marketDataRepository, marketDataJobsRef, marketDataAbortControllers,
    marketDataRequestSequences,
  });

  const {
    drawingSaveErrors, drawingSavePending, awaitReviewState, retryDrawingState,
    flushLatestDrawingState, getDrawingSaveError, enqueueImportedTimeframeState,
  } = useWorkspaceDrawings({
    storageClient, libraryDataScope, activeView, hydrated, restoring, showDemo,
    activeEpisodeId, selectedEpisode, selectedImportedInstrument, quotedEntry, selectedMarketHydrated,
    activeCursor, effectiveImportedCursor, timeframe, activePanelTab, reviewStates, setReviewStates,
    drawingHistory, setDrawingHistory, drawingDraftsRef, drawingSaveErrorsRef, drawingEpisodeRef,
  });
  const activeDrawingSaveError = drawingSaveErrors[activeEpisodeId];
  const activeDrawingSavePending = Boolean(drawingSavePending[activeEpisodeId]);

  useEffect(
    () => () => {
      refreshCancellation.current.cancelAll();
      for (const controller of Object.values(
        marketDataAbortControllers.current,
      )) {
        controller.abort();
      }
    },
    [marketDataAbortControllers, refreshCancellation],
  );

  function openAccountAndCurrency() {
    setPlaying(false);
    setActiveView("settings");
  }
  function commitImportedExecutions(executions: TradeExecution[]) {
    rawGenerationRef.current++; rawExecutionsRef.current = null;
    setRetained(undefined);
    importedExecutionsRef.current = executions;
    setImportedExecutions(executions);
  }

  function applyCorrectedExecutions(executions: TradeExecution[]) {
    commitImportedExecutions(executions);
    if (selectedEpisodeId && !buildTradeEpisodes(executions).some(episode => episode.id === selectedEpisodeId)) {
      setNavigationNotice("成交已修订，原回合身份发生变化。请重新选择回合；原笔记和绘图已保留，可在数据检查中核对。");
    }
  }

  // eslint-disable-next-line react-hooks/refs -- Capture the review identity when a check starts.
  const { openDataCheck, retryDataQuality, openQualityDataCheck } = createWorkspaceDataChecks({
    activeView, selectedEpisode, activeCursor, importedInstruments, storedInstruments, importedExecutions,
    tradeLibraryEntries, libraryDataScope, selectionIdentityRef, sharedScopeChangeGeneration,
    dataCheckAliveRef, currentDataCursorRef, fullDataRevealHandlerRef, marketDataJobsRef,
    setPlaying, setDrawerOpen, setStockDrawerOpen, setDataTarget, setActiveView,
    fxRefresh: fxRates.refresh, startMarketDataUpdate,
  });

  function saveEpisodeReview(record: EpisodeReviewRecord) {
    return saveReview(record, {
      version: 2,
      episodeId: activeEpisodeId,
      replayCursor: selectedImportedInstrument ? effectiveImportedCursor : activeCursor,
      timeframe,
      activePanelTab,
      drawings: drawingHistory.present,
    }, getDrawingSaveError(record.episodeId), flushLatestDrawingState);
  }

  const prepareImportPage = () => {
    if (!libraryDataScope.isScoped) return false;
    setActiveView("data", "import");
    return true;
  };
  const importPanelVisible = activeView === "data" && dataTab === "import";
  const importStatus = importing && (
    <p role="status" className={importPanelVisible ? undefined : "global-import-status"}>正在处理导入记录…</p>
  );
  const { refs: importRefs, actions: importActions } = useWorkspaceImportInputs(importOrchestrator, prepareImportPage);

  const {
    getCommitted, deferNavigation, openGlobalNotification,
    workspaceGlobalSearch, workspaceGlobalUtilities, workspaceScopeControls,
  } = useWorkspaceGlobalTools({
    directoryPage, storageState, evidencePublication, evidencePublicationRef, rawExecutionsRef,
    directoryUpgradeRef: directoryUpgrade, model: directory.model, navigationAttemptRef,
    reloadOwnerMounted, liveRevision, requireAuthoritative, setNavigationNotice,
    libraryDataScope, sharedScope, sharedAccountOptions, sharedSimulationRunOptions, updateSharedScope,
    tradeLibraryEntries, scopedTradeLibraryEntries, marketDataStatuses, marketDataLabels,
    withCurrentTrades, changeLibraryScope, showSearchResult, openGlobalSearchResult,
    openDataCheck, openLibraryEpisode, startMarketDataUpdate, openQualityDataCheck,
    openAccountAndCurrency, defaultReturnView: Dashboard ? "dashboard" : "library",
  });

  const { blockingView, aliasNotice } = useWorkspaceRecovery({
    runtime: {
      directoryPage: Boolean(directoryPage), formalSimulationEntry, showDemo, activeView,
      storageState, storageError, aliasRecoveryState, aliasRecoveryError,
    },
    actions: {
      setStorageState, setBootstrapAttempt, setAliasRecoveryAttempt, bootstrapController,
      ensureFull: isScoped ? ensureFull : undefined,
    },
  });

  const [directSource, setDirectSource] = useState<"home" | "strategy" | "consumed">();
  const strategySource = directSource === "strategy" && activeView === "review" && reviewReturnView === "library";
  const navigationView = activeView === "review" && !showDemo && selectedImportedInstrument ? reviewReturnView : activeView;
  const currentRoom = navigationView === "dashboard" ? "home" : navigationView === "review" ? null : navigationView;
  // A notification can switch rooms before the dialog mounts. Its original
  // trigger may have been unmounted by the time normal modal cleanup runs.
  const restoreNotificationFocus = useRef(false);
  useLayoutEffect(() => {
    if (dataTarget || !restoreNotificationFocus.current) return;
    restoreNotificationFocus.current = false;
    if (activeView === "data" && document.activeElement === document.body) {
      workspaceRoot.current?.querySelector<HTMLButtonElement>("[data-notification-trigger]")?.focus({ preventScroll: true });
    }
  }, [activeView, dataTarget, workspaceRoot]);

  const navInert = stockDrawerOpen || Boolean(dataTarget);
  const { shell, workspaceHistory, selectRoom, leaveWorkspace } = useWorkspaceRooms({
    enabled: Boolean(formalSimulationEntry && !showDemo),
    contentReady: Boolean(directoryPage || storageState === "ready") && (activeView !== "library" || Boolean(libraryPage)),
    current: strategySource ? "strategy" : currentRoom ?? "library", inert: navInert, activeView, root: workspaceRoot,
    homeReturnTo: homeLibraryEntry?.returnTo, librarySourceSnapshot,
    onReturnToDashboardSource: returnToDashboardSource,
    onReturnToLibrary: () => {
      if (activeView !== "review") setLibrarySourceSnapshot(null);
      returnToLibrary();
    },
    onRoomView: setActiveView, setPlaying, requestRoomNavigation, saveList: liveList.savePosition,
  });

  const holdingOpened = directSource === "home";
  const returnFromReview = strategySource ? () => requestRoomNavigation("策略", () =>
    leaveWorkspace("/strategy?reviewReturn=" + encodeURIComponent(homeLibraryEntry!.strategyReview!.episodeId))) : holdingOpened && reviewReturnView === "dashboard"
    ? () => selectRoom("home") : returnToWorkspace;
  if (directSource === "strategy" && activeView !== "review") setDirectSource("consumed");
  if (blockingView) return blockingView;
  if (!directSource && activeView === "library" && (homeLibraryEntry?.holdingReview || homeLibraryEntry?.strategyReview)) {
    return <DirectReviewEntry entry={homeLibraryEntry} entries={scopedTradeLibraryEntries} selectRoom={selectRoom}
      scopeRevision={() => libraryDataScope.context.current?.revision} openLibraryEpisode={openLibraryEpisode}
      opened={(source, id) => {
        setLibraryCandidateIds(new Set([id]));
        setReviewQueueIds([id]);
        setDirectSource(source);
      }} />;
  }

  const reviewExtras = createWorkspaceReviewExtras({
    tradeLibraryEntries, suggestionsHydrated, reviewsHydrated, tagSuggestions, openLibraryEpisode,
    episodeContexts: insights.insightEpisodeContexts, confirmSuggestion, editSuggestion, rejectSuggestion, revokeSuggestion,
  });
  const sidebars = activeView === "review" ? createWorkspaceEpisodeSidebar({
    hideTradeSummary: !showDemo && !!selectedEpisode && summaryEpisode !== selectedEpisode.id,
    reviewLayout, pendingReviewInstrumentIds, importedInstruments, reviewInstrumentIds, showDemo, importError, importOrchestrator,
    revealedDemoExecutions: demoSnapshot.executions, selectedInstrumentId, selectInstrument,
    marketDataStatuses, marketDataLabels, startMarketDataUpdate, failedMarketDataIds, marketDataRefresh,
  }) : null;
  const demoReview = activeView === "review" && showDemo ? createWorkspaceDemoReview({
    fallback: <WorkspaceLazyFallback />, initialFrame, chartTools, layout: reviewLayout,
    playback: { requestFrame, setPlaying, setHistoryMode },
    actions: { activeCursor, timeframe, storageClient, setDrawingHistory, setImportError, setChartSettingsError, setSettings },
    chart: {
      revealRequest: demoRevealRequest, playing, speed, drawingHistory, settings,
      instruments: reviewInstruments, review: activeReview, visiblePlan: activePlan,
      activePanelTab, locateRequest, onEpisodeChange: selectEpisode, onSelectInstrument: selectInstrument,
      onSpeedChange: setSpeed, onActivePanelTabChange: setActivePanelTab,
    },
    demoModel, importedInstrument: selectedImportedInstrument?.instrument, episodes, selectedEpisode,
    importedReplay, invalidatePendingImportedReplayRestore, setImportedCursor, setTimeframe,
    setLocateRequest, setNavigationNotice, returnFromReview, reviewReturnView, ensureFull,
    saveEpisodeReview, reviewExtras,
  }) : null;

  return (
    <main ref={workspaceRoot} className={`trade-review-app ${activeView === "review" ? "is-review" : ""} ${activeView === "library" ? "is-library" : ""}`}
    >
      <WorkspaceImportInputs state={importOrchestrator} refs={importRefs} />
      {!shell.shared && <WorkspaceNavigation
        current={currentRoom}
        inert={navInert}
        roomRail={formalSimulationEntry && !showDemo && activeView !== "review"}
        library={activeView === "library"}
        onSelect={selectRoom}
      />}
      <div className="app-content">
      {aliasNotice}
      <WorkspaceReviewHeader
        reviewLayout={reviewLayout}
        inert={navInert}
        showDemo={showDemo}
        inReview={activeView === "review"}
        hasImportedInstrument={Boolean(selectedImportedInstrument)}
        onReturnToReview={() => setActiveView("review")}
      />
      {importError && !pendingImport && activeView !== "data" && <p role="alert" className="navigation-notice">{importError}</p>}
      {chartSettingsError && activeView !== "data" && <p role="alert" className="navigation-notice chart-settings-save-error chart-settings-save-error-global">{chartSettingsError}</p>}
      {activeDrawingSaveError && !selectedImportedInstrument && <p role="alert" className="navigation-notice">复盘状态保存失败 · {activeDrawingSaveError}<button type="button" disabled={activeDrawingSavePending} onClick={() => void retryDrawingState(activeEpisodeId).catch(() => undefined)}>重试保存复盘状态</button></p>}
      {!importPanelVisible && importStatus}
      {navigationNotice && activeView !== "data" && <p role="alert" className="navigation-notice">{navigationNotice}<button type="button" onClick={() => setNavigationNotice(null)}>关闭提示</button></p>}
      <div
        inert={Boolean(dataTarget)}
        className={`workspace ${activeView === "review" && !showDemo && selectedImportedInstrument ? "recall-mode" : ""} ${activeView === "review" ? `${layout.left ? "" : "layout-left-hidden"} ${layout.right ? "" : "layout-right-hidden"}` : ""} ${!showDemo && importedInstruments.length === 0 && activeView === "review" ? "empty-mode" : ""} ${
          activeView === "dashboard"
            ? "dashboard-mode"
            : activeView === "library"
            ? "library-mode"
            : activeView === "insights"
              ? "insights-mode"
              : activeView === "data" || activeView === "settings"
                ? "data-management-mode"
              : ""
        }`}
      >
        {Dashboard && dashboardOpened && (
          <WorkspaceDashboardPage
            Dashboard={Dashboard}
            visible={activeView === "dashboard"}
            fallback={<WorkspaceLazyFallback />}
            dashboard={{
              sharedScope, onSharedScopeChange: updateSharedScope, sharedAccountOptions,
              entries: tradeLibraryEntries, colorScheme: settings.colorScheme, instrumentMetadata,
              fxSnapshot, principalEnabled: !showDemo, holdingsQuotesByInstrument,
              holdingsCandlesByInstrument: marketDataCandles, holdingsAsOf,
              qualityInput: showDemo ? undefined : qualityInput,
              onOpenPrincipalSettings: openAccountAndCurrency, onRetryDataQuality: retryDataQuality,
              onOpenDataCheck: openQualityDataCheck, onOpenSearchResult: openGlobalSearchResult,
              onOpenGlobalNotification: openGlobalNotification, onOpenAccountAndCurrency: openAccountAndCurrency,
              restoreBrowseContext: dashboardRestoreContext, globalEntryStatus: "ready",
            }}
            {...{
              cash, importedInstruments, selectImportedSummary, withCurrentTrades, openLibraryQueue,
              setNavigationNotice, setReviewQueueIds, setHistoryMode, setActivePanelTab,
              setReviewReturnView, setLibraryTarget, setActiveView,
            }}
          />
        )}
        {activeView === "data" && (
          <WorkspaceDataPage
            fallback={<WorkspaceModuleLoading title="正在加载数据管理" message="正在准备导入记录与行情更新…" />}
            data={{
              showDemo, ownsDecodedBootstrap, importedExecutions, importHistory, importActions,
              scopeControls: workspaceScopeControls, globalTools: workspaceGlobalUtilities("data"),
              scopeTools: workspaceGlobalSearch, activeTab: dataTab, onTabChange: setDataTab,
              importStatus: importPanelVisible ? importStatus : null,
              retainedInstruments: storedInstruments,
              activeInstrumentIds: importedInstruments.map(item => item.instrument.id),
              onOpenDataCheck: instrumentId => openDataCheck(instrumentId, ""),
              onOpenLibrary: returnToLibrary,
              importError, pendingImport: Boolean(pendingImport), navigationNotice, setImportError, setNavigationNotice,
            }}
            market={{
              controller: marketRefreshController, marketDataRefresh, failedMarketDataIds,
              marketHydrationKeys, setHydratedMarketIds, setMarketReadAttempt,
            }}
            quality={{
              entries: tradeLibraryEntries, sharedScope, accountLabelsByEpisode: qualityAccounts?.byEpisode,
              asOf: holdingsAsOf, instrumentMetadata, quotes: holdingsQuotesByInstrument, input: qualityInput,
              hydratedIds: hydratedMarketIds, marketStates, accountState: aliasRecoveryState,
              fxLoading: fxRates.loading, fxError: fxRates.error,
              onRetryDataQuality: retryDataQuality, onOpenDataCheck: openQualityDataCheck,
            }}
          />
        )}
        {settingsOpened && (
          <WorkspaceSettingsPage
            active={activeView === "settings"}
            demo={showDemo}
            instrumentCount={importedInstruments.length}
            scopeControls={workspaceScopeControls}
            globalTools={workspaceGlobalUtilities("settings")}
            scopeTools={workspaceGlobalSearch}
            fxSlot={resolvedFxSlot}
            onCommitted={reloadAfterMigrationCommit}
            activeAliases={initialWorkspaceView === "settings" && !storageClientOverride && !activeAliasLoaderOverride
              ? activeAliases : undefined}
            accountOptions={sharedAccountOptions}
            entries={scopedTradeLibraryEntries}
            sharedScope={sharedScope}
            cash={cash}
            fallback={<WorkspaceModuleLoading title="正在加载设置" message="正在准备账户与参考资本配置…" />}
          />
        )}
        {activeView === "library" ? (
          !libraryPage ? <WorkspaceLazyFallback /> : (
            <libraryPage.WorkspaceLibraryPage
              {...{
                homeLibraryEntry, libraryDataScope, directoryPage, formalSimulationEntry, showDemo,
                tradeLibraryEntries, homeActivityRange, localizeVisibleOnly, hydrated, quotedEntry: Boolean(quotedEntry),
                hydratedMarketIds, marketDataDailyStatuses, librarySourceSnapshot, libraryBrowseState,
                libraryFocusRestoreOverride, libraryFocusByNature, libraryFocusReturnTrigger, selectRoom,
                returnToDashboardSource, clearHomeActivityRange, requireAuthoritative, saveEpisodeReview,
                openDataCheck, startMarketDataUpdate, localizeLibraryPage, changeLibraryScope, claimDirectoryMount,
                requireCurrentStock, setDetailDailyId, deferNavigation, withCurrentTrades,
                importedInstruments, selectImportedSummary, setNavigationNotice, setReviewQueueIds, setLibraryCandidateIds,
                queueSelection: libraryQueueSelection, onQueueSelectionChange: setLibraryQueueSelection,
                setHistoryMode, setActivePanelTab, setReviewReturnView, setLibraryTarget, setActiveView,
                setLibraryFocusByNature, liveList, libraryBrowseByNature, setLibraryFocusRestoreOverride,
                setLibraryFocusReturnTrigger, sharedScope, sharedAccountOptions, sharedSimulationRunOptions,
                sharedSimulationHasMissingRun, instrumentMetadata, marketDataStatuses, marketDataLabels,
                localizedMetadataFailures, reviewsHydrated, reviewExtras,
              }}
              directory={directory.model}
              entries={directoryPage ? directory.entries : scopedTradeLibraryEntries}
              onOpenSimulation={() => leaveWorkspace(libraryModeHref("simulation"))}
              roomFxSnapshot={liveLibrary ? libraryFxSnapshot : fxSnapshot}
              roomFxUpdating={libraryFxUpdating}
              roomFxUpdateFailed={liveLibrary && !libraryFxUpdating && Boolean(libraryFx?.failed || fxRates.error)}
              candlesByInstrument={marketDataCandles}
              timeframe={legacyTimeframe}
              onTimeframeChange={next => {
                if (next === "1D" || next === "1W") setLegacyTimeframe(next);
              }}
              target={libraryTarget}
              globalSearch={workspaceGlobalSearch}
              globalTools={workspaceGlobalUtilities("library")}
            />
          )
        ) : activeView !== "dashboard" && activeView === "insights" ? (
          <WorkspaceInsightsPage
            insights={insights}
            insightsPage={insightsPage}
            fallback={<WorkspaceLazyFallback />}
            summary={{
              fxSnapshot: fxSnapshot ?? undefined, fxLoading: fxRates.loading,
              globalTools: workspaceGlobalUtilities("insights"),
              scopeTools: workspaceGlobalSearch,
              onImport: () => setActiveView("data", "import"),
              entries: insights.patternInputs.scopedTradeLibraryEntries,
              accountOptions: insights.analysis.accountOptions,
              onOpenEpisode: openInsightEpisode,
            }}
            pattern={{
              historyReadIssue: id => marketStates[id]?.dailyReadIssue,
              onRetryHistory: ids => {
                const retry = new Set(ids);
                for (const id of retry) marketHydrationKeys.current.delete(id);
                setHydratedMarketIds(current => new Set([...current].filter(id => !retry.has(id))));
                setMarketReadAttempt(attempt => attempt + 1);
              },
              suggestions: tagSuggestions,
              suggestionsReady: suggestionsHydrated && reviewsHydrated,
              onConfirmSuggestion: confirmSuggestion,
              onEditSuggestion: editSuggestion,
              onRejectSuggestion: rejectSuggestion,
              onRevokeSuggestion: revokeSuggestion,
              initialOutcomeView: resumeMarket?.view ?? "overall",
              initialEpisodeGroups: resumeMarket?.episodeGroups,
            }}
          />
        ) : activeView === "review" ? (
          <div ref={reviewStageRef} className="review-stage">
            {sidebars?.stockDrawer}
            <div className="review-content" inert={navInert}>
            {demoReview?.navigation}
            {!showDemo && !selectedImportedInstrument ? (
              <section
                className="review-workspace review-workspace-empty"
                aria-label="开始交易复盘"
              >
                <BookOpenCheck size={36} />
                <h1>{importedInstruments.length ? "请选择其他股票继续复盘" : "从一笔真实交易开始复盘"}</h1>
                {importedInstruments.length ? <button onClick={() => setStockDrawerOpen(true)}>选择复盘股票</button> : <p>前往数据管理导入成交记录，选择交易回合，逐步回放当时的行情与判断。</p>}
                <button type="button" className="primary-action" onClick={() => setActiveView("data")}>前往数据管理</button>
              </section>
            ) : selectedImportedInstrument && !selectedEpisode ? (
              <section className="review-workspace review-workspace-empty" role="alert">
                <p>原交易回合已变化，请重新选择。</p>
                <button type="button" className="secondary-action" onClick={returnToLibrary}>前往交易库选择回合</button>
              </section>
            ) : selectedImportedInstrument &&
            (!hydratedMarketIds.has(
              selectedImportedInstrument.instrument.id,
            ) || !selectedIntradayReady) ? (
              <section
                className="review-workspace review-workspace-loading"
                aria-label="交易复盘图表工作区"
                aria-busy="true"
              >
                正在读取本地行情与回放状态…
              </section>
            ) : selectedImportedInstrument ? (
              <WorkspaceRecallHost
                layout={reviewLayout}
                fallback={<WorkspaceLazyFallback />}
                episodeSidebar={sidebars?.managementSidebar}
                storageClient={storageClient}
                workspace={{
                  fullscreenTarget: reviewStageRef,
                  onTradeSummaryEpisodeChange: setSummaryEpisode,
                  evidencePublication: currentPublication,
                  evidenceClient: storageClient,
                  reloadEvidence: reloadAfterMigrationCommit,
                  onSaved: handleRecallSaved,
                  onLeaveGuardChange: registerRecallLeaveGuard,
                  reviewStateSave: {
                    pending: activeDrawingSavePending,
                    error: activeDrawingSaveError,
                    wait: awaitReviewState,
                    retry: () => void retryDrawingState(activeEpisodeId).catch(() => undefined),
                  },
                  onFullDataRevealHandlerChange: registerFullDataRevealHandler,
                  episode: selectedEpisode!,
                  showHoldingAccount: holdingOpened && reviewReturnView === "dashboard",
                  episodes,
                  episodeNumbers,
                  instrument: selectedImportedInstrument.instrument,
                  instruments: reviewInstruments,
                  importedTimelineCandles,
                  candlesByTimeframe: recallCandlesByTimeframe,
                  settings,
                  chartSettingsError,
                  initialDrawings: drawingHistory.present,
                  onEpisodeChange: selectEpisode,
                  onInstrumentChange: selectInstrument,
                }}
                {...{
                  importedAvailability, selectedMarketState, retryMarketRead, marketDataJobs,
                  invalidatePendingImportedReplayRestore, setTimeframe, enqueueImportedTimeframeState,
                  setSettings, setImportError, setChartSettingsError, startMarketDataUpdate, openDataCheck,
                  returnFromReview, reviewReturnView: strategySource ? "strategy" : reviewReturnView,
                }}
              />
            ) : demoReview?.chart}
            </div>
          </div>
        ) : null}
      </div>

      {activeView === "dashboard" && (
        <WorkspaceDashboardFooter {...{ marketDataStatuses, importedInstruments, fxSnapshot }} />
      )}

      {dataTarget && (
        <WorkspaceStockData
          target={dataTarget}
          accountLabels={qualityAccounts?.labels}
          quotedEntry={Boolean(quotedEntry)}
          {...{
            importedExecutions, marketDataStatuses, marketDataLabels, marketStates,
            hydratedMarketIds, startMarketDataUpdate, storageClient,
            episodeReviews, reviewStates, currentEpisodeIds,
          }}
          onClose={() => {
            restoreNotificationFocus.current = dataTarget.origin === "notification";
            setDataTarget(undefined);
          }}
          onRevise={reviseCurrentTrades}
          loadHistory={tradeRepairClient.history}
          onSupplement={scope => {
            beginSupplement(scope);
            setDataTarget(undefined);
            importRefs[scope.kind].current?.click();
          }}
        />
      )}

      <WorkspaceImportDialogs
        fallback={<WorkspaceLazyFallback />}
        state={importOrchestrator}
        importedExecutions={importedExecutions}
        importError={importError}
        setImportError={setImportError}
      />
      </div>
    </main>
  );
}
