import { rememberColorScheme } from "../chart/color-scheme-hint";
import type { MarketHydrationInFlight } from "./use-market-refresh-controller";
import { REVIEW_ID, DEFAULT_THESIS, DEMO_INSTRUMENT, defaultReviewRecord, fetchDemoFrame } from "./demo-session";
import { accountRecoveryMessage, storageRecoveryMessage, readPersistedSharedScope, hasSavedSelection, isDefaultDirectoryLocation } from "./bootstrap-scope";
import { EMPTY_GLOBAL_MARKET_REFRESH as EMPTY_MARKET_DATA_REFRESH } from "../global-market-refresh";
import { FX_SETTINGS_KEY } from "../../lib/fx/room-contracts";
import { startTransition, type Dispatch, type RefObject, type SetStateAction } from "react";
import { yieldPublicationCommit } from "../../lib/recall/publication-commit-yield";
import { takeEffective } from "../../lib/trades/live-effective";
import { bindPairs } from "../../lib/trades/live-pair-binding";
import { roomTodayKey } from "../../lib/reviews/trading-room-scope";
import { mergeLocalizedMetadata } from "../../lib/reviews/localized-metadata-hydration";
import { applyMonthlyHistoryEvidence, selectMonthlyEvidenceHistory } from "../../lib/import/statement-evidence";
import { migrateLegacyBrowserState } from "../../lib/storage/browser-state-migration";
import { readAliasedReviewStates, mergeAuthoritativeReviewStates, resolveSharedScopeWithAliases } from "../../lib/storage/migration-browser-alias";
import { summarizePersistedMarketDataJobs } from "../../lib/market/refresh-summary";
import { statementReplayBounds } from "../../lib/market/statement-range";
import { requiredMarketDataRange } from "../../lib/market/sync-range";
import { applyPersistedMarketDataJob, emptyMarketState, initialHoldingBatch, supportedMarket, sortedEpisodes } from "./market-read";
import { cachedBuildInstrumentTradeSummaries } from "../../lib/reviews/instrument-derived-cache";
import { DEFAULT_CHART_SETTINGS, isChartSettings } from "../../lib/storage/chart-settings-contract";
import { prepareEffectivePublication, createFullRecallEvidencePublication, prepareOwnedFullRecallEvidencePublication, yieldPublicationStage, createScopedRecallEvidencePublication, type RecallEvidencePublication, type RecallDisplaySnapshot } from "../../lib/recall/evidence-publication";
import type { LiveDirectoryBootstrap, LibraryScope, LibraryScopeBootstrap, StorageBootstrap, StoredInstrument } from "../../lib/storage/sqlite-contracts";
import type { TradeExecution } from "../../lib/trades/types";
import type { SharedScope } from "../../lib/reviews/shared-scope";
import type { MarketDataJob } from "../../lib/storage/market-data-jobs";
import type { InstrumentMarketState } from "./market-read";
import type { MarketProjection } from "../../lib/market/library-market-client";
import type { DemoReplayFrame } from "../../lib/demo/replay-frame";
import type { ChartSettings } from "../../lib/storage/chart-settings-contract";
import type { ImportHistoryEntry } from "../../lib/storage/import-history";
import type { EpisodeReviewState } from "../../lib/storage/review-storage";
import type { TagSuggestionRecord } from "../../lib/insights/types";
import type { EpisodeReviewRecord } from "../../lib/reviews/types";
import type { RecallReviewSummary } from "../../lib/recall/summary";
import type { GlobalMarketRefreshState } from "../global-market-refresh";
import type { TradeLibraryBrowseState } from "../library/trade-library";
import type { RecallLeaveGuard } from "../recall/recall-workspace";

export type NavigationRead = { current: () => boolean; canLeave: () => Promise<boolean> };

export type WorkspaceView = "dashboard" | "review" | "library" | "insights" | "data" | "settings";
export type StorageState = "migration" | "loading" | "error" | "ready" | "read-retry" | "account-error" | "account-retry";
export type QuoteBatch = {
  owner: RecallEvidencePublication | LiveDirectoryBootstrap;
  day: string;
  values: ReadonlyMap<string, MarketProjection>;
  retryIds: readonly string[];
  initial?: { at: Date; signal: AbortSignal };
};
export type RetainedDisplay = { display: RecallDisplaySnapshot; executions: TradeExecution[]; scopeGeneration: number; rawGeneration: number; reloadKey: number };
export type RevisionDisplayOwner = { display: RetainedDisplay; fromEffect: object; toAttempt?: object; claimed: boolean };
export type InitialOwner = { publication: RecallEvidencePublication; install: () => void };
type SetState<T> = Dispatch<SetStateAction<T>>;

type BootstrapRuntime = {
  directoryPage: LiveDirectoryBootstrap | undefined;
  formalSimulationEntry: boolean;
  homeLibraryEntry: { accounts: string[]; market: string; from: string | null; to: string | null; instrumentId?: string; returnTo?: string; notice?: string; browse?: Partial<TradeLibraryBrowseState>; reportCurrency?: SharedScope["reportCurrency"] } | undefined;
  initialWorkspaceView: WorkspaceView;
  hydrated: boolean;
  isScoped: boolean;
  marketDataJobs: Record<string, MarketDataJob>;
  ownsDecodedBootstrap: boolean;
  storageState: StorageState;
};

type BootstrapLifecycle = {
  bootstrapAttempt: object;
  initialFrameCursor: string;
  showDemo: boolean;
  storageClient: import("../../lib/storage/sqlite-http-client").SqliteHttpClient;
  activeAliasLoader: import("../../lib/storage/migration-browser-alias").ActiveAliasLoader;
  aliasRecoveryAttempt: number;
  legacyStateExporter: (options?: { excludeDemo?: boolean }) => Promise<import("../../lib/storage/sqlite-contracts").BrowserStatePayload | null>;
  readLibraryData: (signal: AbortSignal) => Promise<StorageBootstrap>;
  completeLibraryDataScope: () => void;
  failLibraryDataScope: (failure: unknown) => void;
  libraryDataReloadKey: number;
  libraryDataScopeContext: RefObject<LibraryScopeBootstrap | null>;
  libraryDataScopeFullRequested: RefObject<boolean>;
  libraryDataScopeRequest: LibraryScope | null;
  acceptLibraryFx: (value: unknown) => void;
};

type BootstrapRefs = {
  request: {
    bootstrapGeneration: RefObject<number>;
    bootstrapController: RefObject<AbortController | null>;
    pendingMigrationReloads: RefObject<Array<{ resolve: () => void; reject: (error: unknown) => void }>>;
    reloadForNavigation: RefObject<((read: NavigationRead) => Promise<boolean | undefined>) | undefined>;
  };
  display: {
    currentBootstrapEffect: RefObject<object | undefined>;
    revisionDisplayOwner: RefObject<RevisionDisplayOwner | undefined>;
    retainedDisplayRef: RefObject<RetainedDisplay | undefined>;
    currentDisplayReloadKey: RefObject<number>;
    rawGenerationRef: RefObject<number>;
    evidencePublicationRef: RefObject<RecallEvidencePublication | undefined>;
    rawExecutionsRef: RefObject<TradeExecution[] | null>;
    importedExecutionsRef: RefObject<TradeExecution[] | null>;
    initialOwner: RefObject<InitialOwner | undefined>;
    liveRevision: RefObject<string | undefined>;
    instrumentSummaryCacheRef: RefObject<import("../../lib/reviews/instrument-derived-cache").InstrumentSummaryCache | undefined>;
  };
  scope: {
    sharedScopeRef: RefObject<SharedScope>;
    sharedScopeInitialized: RefObject<boolean>;
    sharedScopeChangeGeneration: RefObject<number>;
  };
  quotes: {
    marketDataJobsRef: RefObject<Record<string, MarketDataJob>>;
    acceptedInitial: RefObject<QuoteBatch | undefined>;
    marketHydrationKeys: RefObject<Map<string, string>>;
    marketHydrationInFlight: RefObject<Map<string, MarketHydrationInFlight>>;
    marketIntradayKeys: RefObject<Map<string, string>>;
  };
  cursor: {
    drawingEpisodeRef: RefObject<string | undefined>;
    currentSelectionRef: RefObject<{ instrumentId: string; episodeId: string }>;
    selectionIdentityRef: RefObject<{ key: string; id: string; generation: number }>;
    recallLeaveGuardRef: RefObject<RecallLeaveGuard | null>;
  };
};

type BootstrapActions = {
  recovery: {
    setStorageState: SetState<StorageState>;
    setStorageError: SetState<string | null>;
    setRestoring: SetState<boolean>;
    aliasStatus: (state: "loading" | "ready" | "error", message?: string | null) => void;
    setHydrated: SetState<boolean>;
  };
  directory: {
    setStoredInstruments: SetState<StoredInstrument[]>;
    setRecallSummariesByEpisode: SetState<Record<string, RecallReviewSummary>>;
    setDirectoryPage: SetState<LiveDirectoryBootstrap | undefined>;
    setSharedScope: SetState<SharedScope>;
    setSharedScopeRestored: SetState<boolean>;
    setActiveAliases: SetState<readonly import("../../lib/storage/tradingview-account-migration-client").TradingViewAccountMigrationAlias[] | null>;
  };
  publication: {
    setEvidencePublication: SetState<RecallEvidencePublication | undefined>;
    setImportedExecutions: SetState<TradeExecution[]>;
    setImportHistory: SetState<ImportHistoryEntry[]>;
    setRetained: SetState<RetainedDisplay | undefined>;
  };
  reviews: {
    setEpisodeReviews: SetState<Record<string, EpisodeReviewRecord>>;
    setSettings: SetState<ChartSettings>;
    hydrateReviews: (
      states: Record<string, EpisodeReviewState>, reviews: Record<string, EpisodeReviewRecord>,
      suggestions: TagSuggestionRecord[], alreadyLoaded: boolean,
    ) => void;
  };
  market: {
    setMarketDataJobs: SetState<Record<string, MarketDataJob>>;
    setMarketStates: SetState<Record<string, InstrumentMarketState>>;
    setQuoteBatch: SetState<QuoteBatch | undefined>;
    setFailedMarketDataIds: SetState<string[]>;
    setMarketDataRefresh: SetState<GlobalMarketRefreshState>;
    setHydratedMarketIds: SetState<Set<string>>;
    setQuoteOwner: SetState<RecallEvidencePublication | undefined>;
  };
  selection: {
    setNavigationNotice: SetState<string | null>;
    restoreEpisode: (instrumentId: string, episodeId: string, startedAt: string, stored?: EpisodeReviewState) => void;
    restoreDemo: (stored: EpisodeReviewState) => void;
    resetSelection: () => void;
    setFrame: SetState<DemoReplayFrame>;
    setReplayError: SetState<string | null>;
  };
};

export type WorkspaceBootstrapInput = {
  runtime: BootstrapRuntime;
  lifecycle: BootstrapLifecycle;
  refs: BootstrapRefs;
  actions: BootstrapActions;
  currentExecutionSnapshot: () => TradeExecution[];
};

export function runWorkspaceBootstrapEffect(input: WorkspaceBootstrapInput): () => void {
  const { runtime, lifecycle, refs, actions, currentExecutionSnapshot } = input;
  const {
    bootstrapAttempt, initialFrameCursor, showDemo, storageClient, activeAliasLoader,
    legacyStateExporter, readLibraryData, completeLibraryDataScope, failLibraryDataScope,
    libraryDataScopeContext, libraryDataScopeFullRequested, libraryDataScopeRequest,
    acceptLibraryFx,
  } = lifecycle;
  const { bootstrapGeneration, bootstrapController, pendingMigrationReloads, reloadForNavigation } = refs.request;
  const { currentBootstrapEffect, revisionDisplayOwner, retainedDisplayRef, currentDisplayReloadKey, rawGenerationRef, evidencePublicationRef, rawExecutionsRef, importedExecutionsRef, initialOwner, liveRevision, instrumentSummaryCacheRef } = refs.display;
  const { sharedScopeRef, sharedScopeInitialized, sharedScopeChangeGeneration } = refs.scope;
  const { marketDataJobsRef, acceptedInitial, marketHydrationKeys, marketHydrationInFlight, marketIntradayKeys } = refs.quotes;
  const { drawingEpisodeRef, currentSelectionRef, selectionIdentityRef, recallLeaveGuardRef } = refs.cursor;
  const { setStorageState, setStorageError, setRestoring, aliasStatus, setHydrated } = actions.recovery;
  const { setStoredInstruments, setRecallSummariesByEpisode, setDirectoryPage, setSharedScope, setSharedScopeRestored, setActiveAliases } = actions.directory;
  const { setEvidencePublication, setImportedExecutions, setImportHistory, setRetained } = actions.publication;
  const { setEpisodeReviews, setSettings, hydrateReviews } = actions.reviews;
  const { setMarketDataJobs, setMarketStates, setQuoteBatch, setFailedMarketDataIds, setMarketDataRefresh, setHydratedMarketIds, setQuoteOwner } = actions.market;
  const { setNavigationNotice, restoreEpisode, restoreDemo, resetSelection, setFrame, setReplayError } = actions.selection;
  const {
    directoryPage, formalSimulationEntry, homeLibraryEntry, initialWorkspaceView,
    hydrated, isScoped, marketDataJobs, ownsDecodedBootstrap, storageState,
  } = runtime;
  // A navigation read reuses this lifetime. Only this attempt may publish its result.
  let active = true;
  const effect = {}; currentBootstrapEffect.current = effect;
  const ownerAtSetup = revisionDisplayOwner.current;
  if (ownerAtSetup) {
    const accepted = !ownerAtSetup.claimed && ownerAtSetup.toAttempt === bootstrapAttempt && retainedDisplayRef.current === ownerAtSetup.display && ownerAtSetup.display.executions === currentExecutionSnapshot() && ownerAtSetup.display.scopeGeneration === sharedScopeChangeGeneration.current && ownerAtSetup.display.rawGeneration === rawGenerationRef.current && ownerAtSetup.display.reloadKey === currentDisplayReloadKey.current;
    if (accepted) ownerAtSetup.claimed = true;
    else { revisionDisplayOwner.current = undefined; retainedDisplayRef.current = undefined; setRetained(undefined); }
  }
  const requestId = ++bootstrapGeneration.current;
  const aliasController = new AbortController();
  bootstrapController.current = aliasController;
  const bootstrapWorkspace = async (navigation?: NavigationRead, allowIndexed = true): Promise<boolean | undefined> => {
    // Navigation reuses this read path without tearing down the visible publication.
    // A newer click, scope, import or authoritative reload owns the next commit.
    const isCurrent = () => active && !aliasController.signal.aborted && requestId === bootstrapGeneration.current
      && (!navigation || navigation.current());
    const alreadyLoaded = Boolean(navigation || hydrated);
    const upgradingScope = alreadyLoaded && isScoped && libraryDataScopeFullRequested.current;
    const reloadRequested = pendingMigrationReloads.current.length > 0 || upgradingScope;
    const retryingAccount = !navigation && storageState === "account-retry";
    try {
      if (!navigation) {
        if (storageState !== "read-retry") {
          if (!reloadRequested && !retryingAccount) setStorageState("loading");
          setStorageError(null);
        }
      }
      // The bare route also receives a synthetic "all live / CNY" entry.
      // A saved selection must be resolved before displaying that directory.
      // An explicit URL, a homepage handoff or a newer choice takes precedence.
      const direct = formalSimulationEntry && location.pathname === "/trades" && !location.search &&
        !homeLibraryEntry?.returnTo && !homeLibraryEntry?.accounts.length;
      const preference = !showDemo && !alreadyLoaded && !reloadRequested &&
        !sharedScopeInitialized.current && !sharedScopeChangeGeneration.current && (!homeLibraryEntry || direct)
        ? readPersistedSharedScope() : null;
      const restore = preference && (!homeLibraryEntry || preference.accountIds.length || preference.simulationRunId)
        ? preference : null;
      const firstLiveEntry = allowIndexed && !restore && !retryingAccount && !alreadyLoaded && !reloadRequested && !showDemo &&
        ownsDecodedBootstrap && homeLibraryEntry && isDefaultDirectoryLocation() &&
        !libraryDataScopeRequest && !libraryDataScopeContext.current && !evidencePublicationRef.current;
      // Only read the rollback copy if SQLite has no completed migration.
      // Both directory and full bootstrap may need the same snapshot.
      let legacySnapshot: ReturnType<typeof legacyStateExporter> | undefined;
      const readLegacy = () => {
        if (navigation || retryingAccount || showDemo) return null;
        legacySnapshot ??= legacyStateExporter({ excludeDemo: true });
        return legacySnapshot;
      };
      if (firstLiveEntry && sharedScopeRef.current.nature === "live" &&
          !sharedScopeRef.current.accountIds.length && sharedScopeRef.current.reportCurrency === "CNY") {
        try {
          void document.fonts?.load('12px "Geist Mono"', "0").catch(() => undefined);
        } catch {
          // A synchronous font API failure must also leave directory loading untouched.
        }
        const page: LiveDirectoryBootstrap | undefined = await fetch("/api/storage/live-directory", {
          signal: aliasController.signal, cache: "no-store",
        }).then(response => response.ok ? response.json() as Promise<LiveDirectoryBootstrap> : undefined).catch(() => undefined);
        if (!isCurrent()) return;
        if (page?.liveDirectory?.stocks?.length && page.liveDirectoryRevision &&
            (page.migration || !await readLegacy())) {
          if (!isCurrent()) return;
          const jobs = Object.fromEntries(page.marketDataJobs.map(job => [job.instrumentId, job]));
          const states = Object.fromEntries(page.liveDirectory.instruments.map(({ instrument: { id } }) =>
            [id, emptyMarketState(jobs[id] ?? "not-requested")]));
          const reviews = Object.fromEntries(page.reviews.filter(r => r.episodeId !== REVIEW_ID).map(r => [r.episodeId, r]));
          const recalls = Object.fromEntries(page.recallSummaries.map(r => [r.episodeId, r]));
          const at = new Date();
          const values = initialHoldingBatch(page, at);
          marketDataJobsRef.current = jobs;
          startTransition(() => {
            setStoredInstruments(page.instruments);
            setEpisodeReviews(reviews);
            setRecallSummariesByEpisode(recalls);
            if (page.settings?.[FX_SETTINGS_KEY] != null) acceptLibraryFx(page.settings[FX_SETTINGS_KEY]);
            if (isChartSettings(page.settings)) {
              rememberColorScheme(page.settings);
              setSettings(page.settings);
            }
            setMarketDataJobs(jobs);
            setMarketStates(states);
            if (values) setQuoteBatch({ owner: page, day: roomTodayKey(at), values, retryIds: [],
              initial: { at, signal: aliasController.signal } });
            setDirectoryPage(page);
            setRestoring(false);
          });
          return;
        }
      }
      let bootstrap = firstLiveEntry && storageClient.getLiveEntry
        ? await storageClient.getLiveEntry(aliasController.signal)
        : await readLibraryData(aliasController.signal);
      if (!isCurrent()) return;
      // Cancellation is available during the read, never during a legacy write.
      if (!navigation && storageState === "read-retry") setStorageState("loading");
      // An account retry only refreshes reads. Browser migration has already
      // completed or was unnecessary before the first alias request.
      if (!navigation && !retryingAccount && !bootstrap.migration) {
        const legacyState = await readLegacy();
        if (!isCurrent()) return;
        if (legacyState) {
          if (!reloadRequested) setStorageState("migration");
          if (libraryDataScopeContext.current || "liveEffective" in bootstrap) {bootstrap = await storageClient.getBootstrap(); if (!isCurrent()) return; libraryDataScopeContext.current=null;libraryDataScopeFullRequested.current=true;}
          await migrateLegacyBrowserState(storageClient, legacyState, {
            ignoreLocalMarker: true,
          });
          if (!isCurrent()) return;
          bootstrap = await storageClient.getBootstrap();
          if (!isCurrent()) return;
        }
      }
      if (!isCurrent()) return;
      // During an upgrade, build and publish from the full read while retaining
      // the old scope context until the commit boundary completes.
      const scopeRead = upgradingScope ? undefined : libraryDataScopeContext.current;
      let indexed: TradeExecution[] | undefined;
      let raw: TradeExecution[] | null = null;
      if ("liveEffective" in bootstrap) {
        if (!firstLiveEntry || !bootstrap.livePairIndex || !bootstrap.liveIndexRevision) {
          if (!allowIndexed) throw Error("Unexpected indexed response");
          return bootstrapWorkspace(navigation, false);
        }
        try { indexed = takeEffective(bootstrap.liveEffective); }
        catch { return bootstrapWorkspace(navigation, false); }
      } else {
        raw = showDemo ? bootstrap.executions : bootstrap.executions.filter(e => e.source.platform !== "demo");
      }
      const requireRaw = () => {
        if (!raw) throw Error("Original fills required");
        return raw;
      };
      const identityExecutions = scopeRead?.effectiveExecutions ?? indexed ?? requireRaw();
      const savedScope = restore && !sharedScopeChangeGeneration.current ? restore : sharedScopeRef.current;
      const scopeGeneration = sharedScopeChangeGeneration.current;
      let aliases: readonly import("../../lib/storage/tradingview-account-migration-client").TradingViewAccountMigrationAlias[] = [];
      let restoredScope: SharedScope | undefined;
      if (showDemo) {
        aliasStatus("ready", null);
      } else {
        if (!navigation && !retryingAccount) {
          aliasStatus("loading", null);
        }
        try {
          aliases = scopeRead ? scopeRead.accountAliases : await activeAliasLoader(aliasController.signal);
          if (!isCurrent()) return;
          if (restore && savedScope === restore) {
            restoredScope = resolveSharedScopeWithAliases(restore, aliases, identityExecutions);
            if (!hasSavedSelection(restoredScope, identityExecutions)) {
              throw new Error("未找到原账户或对应的模拟记录，请核对账户映射后重试。");
            }
          }
          // Publish only a validated, current read. A failed restore must not
          // replace the previous recovery snapshot with a partial alias list.
          if (initialWorkspaceView === "settings" && !scopeRead) setActiveAliases(aliases);
        } catch (error) {
          if (!isCurrent()) return;
          if (navigation) throw error;
          aliasStatus("error", accountRecoveryMessage(error));
          if (!reloadRequested && (!alreadyLoaded || retryingAccount)) {
            setStorageState("account-error");
            return;
          }
          throw error;
        }
      }
      if (!isCurrent()) return;
      const applyScope = () => {
        setStoredInstruments(current => mergeLocalizedMetadata(bootstrap.instruments, current));
        if(scopeRead) setRecallSummariesByEpisode(Object.fromEntries(scopeRead.recallSummaries.map(summary=>[summary.episodeId,summary])));
        const scopeBeforeAlias = scopeGeneration === sharedScopeChangeGeneration.current
          ? savedScope : sharedScopeRef.current;
        const resolvedScope = showDemo ? scopeBeforeAlias
          : restoredScope && scopeBeforeAlias === restore ? restoredScope
          : resolveSharedScopeWithAliases(scopeBeforeAlias, aliases, identityExecutions);
        sharedScopeRef.current = resolvedScope;
        sharedScopeInitialized.current = true;
        setSharedScope(resolvedScope);
        setSharedScopeRestored(true);
        aliasStatus("ready");
        evidencePublicationRef.current?.revoke();
      };
      const deferScope = Boolean(navigation || indexed || restore || retryingAccount || upgradingScope);
      if (!deferScope) applyScope();
      const preparedReloadKey = currentDisplayReloadKey.current;
      const previousSummaryCache = instrumentSummaryCacheRef.current;
      const checkpoint = async (phase: 'beforeSummary' | 'beforeAssembly') => {
        await yieldPublicationStage(phase);
        if (!isCurrent() || preparedReloadKey !== currentDisplayReloadKey.current) throw new DOMException("Publication superseded", "AbortError");
      };
      const publication = !showDemo ? (scopeRead
        ? createScopedRecallEvidencePublication({ effectiveExecutions: scopeRead.effectiveExecutions, evidenceEpisodes: scopeRead.evidenceEpisodes, tokens: bootstrap.recallEvidenceTokens ?? [] })
        : indexed
          ? await prepareEffectivePublication({ effectiveExecutions: indexed, importHistory: bootstrap.importHistory, tokens: bootstrap.recallEvidenceTokens ?? [] }, checkpoint)
        : ownsDecodedBootstrap
          ? await prepareOwnedFullRecallEvidencePublication({ executions: requireRaw(), importHistory: bootstrap.importHistory, tokens: bootstrap.recallEvidenceTokens ?? [], previousSummaryCache }, checkpoint)
          : createFullRecallEvidencePublication({ executions: requireRaw(), importHistory: bootstrap.importHistory, tokens: bootstrap.recallEvidenceTokens ?? [], previousSummaryCache })) : undefined;
      let boundIndex = false;
      if (publication && !scopeRead) {
        try {
          if (ownsDecodedBootstrap && bootstrap.livePairIndex) {
            boundIndex = bindPairs(publication.summaries, bootstrap.livePairIndex);
            if (indexed && !boundIndex) {
              publication.revoke();
              return bootstrapWorkspace(navigation, false);
            }
          }
          await yieldPublicationCommit();
          if (upgradingScope && !navigation && isCurrent()) {
            const { instrumentId, episodeId } = currentSelectionRef.current;
            const selectionAtGuard = selectionIdentityRef.current;
            const episodeStillExists = Boolean(instrumentId && episodeId) &&
              publication.episodesForInstrument(instrumentId).some(episode => episode.id === episodeId);
            const recallLeaveGuard = recallLeaveGuardRef.current;
            if (!episodeStillExists && recallLeaveGuard) {
              // Account aliases have resolved even if the draft prevents publication.
              aliasStatus("ready");
              if (!(await recallLeaveGuard())) {
                throw new Error("复盘尚未保存，请重试保存后再检查数据。");
              }
              if (!isCurrent() || selectionIdentityRef.current !== selectionAtGuard) {
                throw new DOMException("Publication superseded", "AbortError");
              }
            }
          }
          if (navigation && isCurrent() && !(await navigation.canLeave())) {
            publication.revoke();
            return false;
          }
          if (!isCurrent() || preparedReloadKey !== currentDisplayReloadKey.current) throw new DOMException("Publication superseded", "AbortError");
        } catch (error) { publication.revoke(); throw error; }
      }
      if (deferScope) {
        if (!isCurrent()) { publication?.revoke(); return false; }
        applyScope();
      }
      const authoritativeExecutions = publication?.effectiveExecutions ?? (scopeRead ? scopeRead.effectiveExecutions : applyMonthlyHistoryEvidence(requireRaw(), selectMonthlyEvidenceHistory(bootstrap.importHistory)));
      const storedSummaries = publication?.summaries ?? cachedBuildInstrumentTradeSummaries(authoritativeExecutions);
      // A saved `syncing` job is an unfinished snapshot. Loading the page
      // must not turn it into a terminal failure or write a new job; the
      // user can decide whether to recover it after seeing its last attempt.
      const savedJobs = bootstrap.marketDataJobs;
      const jobs = Object.fromEntries(
        savedJobs.map((job) => [job.instrumentId, job]),
      );
      const inventory = storedSummaries.map(({ instrument }) => ({
        instrumentId: instrument.id,
        symbol: instrument.symbol,
        market: instrument.market,
      }));
      const savedRefreshSummary = summarizePersistedMarketDataJobs(
        savedJobs,
        inventory,
      );
      const hasSavedMarketDataJobs = savedJobs.some((job) =>
        storedSummaries.some(
          (summary) => summary.instrument.id === job.instrumentId,
        ),
      );
      const sqliteStates = Object.fromEntries(
        bootstrap.reviewStates.filter((state) => showDemo || state.episodeId !== REVIEW_ID).map((state) => [state.episodeId, state]),
      );
      let browserStates: ReturnType<typeof readAliasedReviewStates> = [];
      if (!showDemo && typeof window !== "undefined") {
        try {
          browserStates = readAliasedReviewStates(window.localStorage, aliases);
        } catch {
          // SQLite review state remains authoritative when browser storage is unavailable.
        }
      }
      const states = mergeAuthoritativeReviewStates(sqliteStates, browserStates);
      const reviews = Object.fromEntries(
        bootstrap.reviews.filter((record) => showDemo || record.episodeId !== REVIEW_ID).map((record) => [record.episodeId, record]),
      );
      if (showDemo && !reviews[REVIEW_ID]) {
        reviews[REVIEW_ID] = defaultReviewRecord(
          REVIEW_ID,
          DEMO_INSTRUMENT.id,
          DEFAULT_THESIS,
        );
      }
      const concurrentEntry = boundIndex && !alreadyLoaded && !reloadRequested && !showDemo &&
        homeLibraryEntry && isDefaultDirectoryLocation() &&
        !evidencePublicationRef.current && pendingMigrationReloads.current.length === 0;
      // A formal settings entry can still carry the verified full live index
      // from bootstrap. Publish its quote owner so settings' pending-item
      // status labels use the same checked batch projection as the library.
      const settingsQuotes = boundIndex && !alreadyLoaded && !reloadRequested && !showDemo &&
        formalSimulationEntry && initialWorkspaceView === "settings" && homeLibraryEntry &&
        !evidencePublicationRef.current && pendingMigrationReloads.current.length === 0;
      // A restored filter or sort needs the complete list, not the default
      // directory's fixed totals. A verified full index still supports batch
      // quotes. Keep scoped reads, reloads and raw fallbacks on their own path.
      const restoredListQuotes = boundIndex && !alreadyLoaded && !reloadRequested &&
        formalSimulationEntry && initialWorkspaceView === "library" && homeLibraryEntry?.browse &&
        !homeLibraryEntry.notice && location.pathname === "/trades" && Boolean(location.search);
      let drawingOwner: string | undefined;
      const install = () => {
        revisionDisplayOwner.current = undefined;
        retainedDisplayRef.current = undefined;
        setRetained(undefined);
        liveRevision.current = publication && ownsDecodedBootstrap && !scopeRead
          ? bootstrap.liveIndexRevision : undefined;
        evidencePublicationRef.current = publication;
        marketDataJobsRef.current = jobs;
        rawGenerationRef.current++;
        rawExecutionsRef.current = scopeRead ? null : raw;
        importedExecutionsRef.current = authoritativeExecutions;
        if (drawingOwner !== undefined) drawingEpisodeRef.current = drawingOwner;
        if (concurrentEntry) reloadForNavigation.current = bootstrapWorkspace;
      };
      const storedDemo = states[REVIEW_ID];
      const enqueueSnapshot = () => {
        const sameIndex = directoryPage && directoryPage.liveIndexRevision === bootstrap.liveIndexRevision;
        setDirectoryPage(undefined);
        setQuoteOwner(concurrentEntry || settingsQuotes || restoredListQuotes || (directoryPage && boundIndex) ? publication : undefined);
        const now = new Date();
        const quoteDay = roomTodayKey(now);
        const canCarryQuote = (id: string) => {
          const previous = marketDataJobs[id];
          const next = jobs[id];
          return previous?.requestedAt === next?.requestedAt && previous?.status === next?.status &&
            previous?.intervals.length === next?.intervals.length &&
            (!previous || previous.intervals.every((item, i) =>
              item.interval === next?.intervals[i]?.interval && item.status === next?.intervals[i]?.status));
        };
        // A detail read can mask a newer quote even when the trade-count
        // hydration key is unchanged. Ordinary batches have no source seal,
        // so only a verified directory seed can carry a holding across.
        const initial = acceptedInitial.current;
        const expired = new Set<string>();
        if (directoryPage) {
          const revision = directoryPage.holdingQuoteRevision;
          const sameSource = sameIndex && boundIndex && initial?.owner === directoryPage && initial.day === quoteDay &&
            typeof revision === "string" && revision.length > 0 && revision === bootstrap.holdingQuoteRevision;
          for (const { instrument: { id }, open } of directoryPage.liveDirectory.instruments) {
            if (!open) continue;
            const quote = sameSource && initial.values.get(id);
            const summary = quote && canCarryQuote(id) && storedSummaries.find(item => item.instrument.id === id);
            if (quote && summary && summary.instrument.market === quote.market && summary.instrument.currency === quote.currency) {
              try {
                // Shanghai day equality alone does not cover a US/HK/CN session close.
                const bounds = statementReplayBounds(summary, true);
                const range = requiredMarketDataRange(bounds.firstAt, bounds.lastAt,
                  { open: true, market: supportedMarket(quote.market), now });
                if (range.startDate === quote.startDate && range.endDate === quote.endDate) continue;
              } catch { /* Uncertain ranges require the normal market read. */ }
            }
            expired.add(id);
            marketHydrationKeys.current.delete(id);
            marketHydrationInFlight.current.delete(id);
            marketIntradayKeys.current.delete(id);
          }
        }
        setQuoteBatch(current => {
          if (!sameIndex || !publication || !current || current.owner !== directoryPage || current.day !== quoteDay) return undefined;
          const values = new Map(current.values);
          for (const id of values.keys()) if (!canCarryQuote(id) || expired.has(id)) values.delete(id);
          return { owner: publication, day: quoteDay, values, retryIds: [] };
        });
        setEvidencePublication(publication);
        setImportedExecutions(authoritativeExecutions);
        setImportHistory(bootstrap.importHistory);
        hydrateReviews(states, reviews, bootstrap.tagSuggestions.filter(
          suggestion => showDemo || suggestion.episodeId !== REVIEW_ID,
        ), alreadyLoaded);
        if (showDemo) acceptLibraryFx(null);
        else if (bootstrap.settings?.[FX_SETTINGS_KEY] != null) acceptLibraryFx(bootstrap.settings[FX_SETTINGS_KEY]);
        if (isChartSettings(bootstrap.settings)) rememberColorScheme(bootstrap.settings);
        setSettings(isChartSettings(bootstrap.settings) ? bootstrap.settings : DEFAULT_CHART_SETTINGS);
        setMarketDataJobs(jobs);
        setFailedMarketDataIds(
          hasSavedMarketDataJobs
            ? savedRefreshSummary.retryableInstrumentIds
            : [],
        );
        setMarketDataRefresh(
          hasSavedMarketDataJobs
            ? {
                ...EMPTY_MARKET_DATA_REFRESH,
                total: savedRefreshSummary.total,
                processed: savedRefreshSummary.processed,
                completed: savedRefreshSummary.completed,
                partial: savedRefreshSummary.partial,
                failed: savedRefreshSummary.failed,
                retryable: savedRefreshSummary.retryable,
                partialInstrumentIds: savedRefreshSummary.partialInstrumentIds,
                partialDetails: savedRefreshSummary.partialDetails,
                retryableInstrumentIds: savedRefreshSummary.retryableInstrumentIds,
                failureDetails: savedRefreshSummary.failureDetails,
                unfinishedInstrumentIds: savedRefreshSummary.unfinishedInstrumentIds,
                unfinishedDetails: savedRefreshSummary.unfinishedDetails,
                restored: true,
              }
            : EMPTY_MARKET_DATA_REFRESH,
        );
        // Scope expansion changes the inventory, not the already-read market
        // cache. A matching completed hydration key must keep its data as well
        // as its key; otherwise that key suppresses the only daily reload.
        const retainedMarketIds = new Set(storedSummaries.filter(summary =>
          !expired.has(summary.instrument.id) &&
          (alreadyLoaded || (sameIndex && canCarryQuote(summary.instrument.id))) && marketHydrationKeys.current.get(summary.instrument.id) ===
            `${summary.instrument.id}:${summary.tradeCount}:${summary.firstTradeAt}:${summary.lastTradeAt}`,
        ).map(summary => summary.instrument.id));
        setMarketStates(current => Object.fromEntries(storedSummaries.map(summary => {
          const id = summary.instrument.id;
          const previous = retainedMarketIds.has(id) ? current[id] : undefined;
          return [id, previous
            ? applyPersistedMarketDataJob(previous, jobs[id])
            : emptyMarketState(jobs[id] ?? "not-requested")];
        })));
        if (alreadyLoaded || directoryPage) {
          // A wider history/changed trade range needs a fresh read and may not
          // advertise old readiness while the new coverage is being checked.
          setHydratedMarketIds(current => new Set([...current].filter(id => retainedMarketIds.has(id))));
          for (const summary of storedSummaries) {
            if (!retainedMarketIds.has(summary.instrument.id)) {
              marketHydrationKeys.current.delete(summary.instrument.id);
              marketIntradayKeys.current.delete(summary.instrument.id);
            }
          }
        }
        const firstSummary = storedSummaries[0];
        const newestEpisode = firstSummary && publication ? publication.episodesForInstrument(firstSummary.instrument.id)[0] : sortedEpisodes(firstSummary)[0];
        const { instrumentId: currentInstrumentId, episodeId: currentEpisodeId } = currentSelectionRef.current;
        if (alreadyLoaded && currentInstrumentId && currentEpisodeId && !(publication ? publication.episodesForInstrument(currentInstrumentId) : sortedEpisodes(storedSummaries.find(s => s.instrument.id === currentInstrumentId))).some(episode => episode.id === currentEpisodeId)) {
          if (upgradingScope && !navigation) {
            // Invalidate the pending data check before ensureFull resolves.
            const selection = selectionIdentityRef.current;
            selectionIdentityRef.current = { ...selection, generation: selection.generation + 1 };
          }
          setNavigationNotice("成交已修订，原回合身份发生变化。请重新选择回合；原笔记和绘图已保留，可在数据检查中核对。");
        } else if (!alreadyLoaded && firstSummary && newestEpisode) {
          const stored = states[newestEpisode.id];
          drawingOwner = newestEpisode.id;
          restoreEpisode(firstSummary.instrument.id, newestEpisode.id, newestEpisode.startedAt, stored);
        } else if (!alreadyLoaded && showDemo && storedDemo) {
          drawingOwner = REVIEW_ID;
          restoreDemo(storedDemo);
        }
      };
      if (concurrentEntry && publication) {
        const owner = initialOwner.current = {
          publication,
          install() {
            if (isCurrent() && preparedReloadKey === currentDisplayReloadKey.current) install();
            else publication.revoke();
          },
        };
        // React reports exceptions thrown from a transition separately. Keep
        // preparation failures on the normal bootstrap recovery path.
        let failure: { cause: unknown } | undefined;
        startTransition(() => {
          try {
            enqueueSnapshot();
            setRestoring(false);
            setHydrated(true);
            setStorageState("ready");
          } catch (cause) {
            failure = { cause };
          }
        });
        if (failure) {
          if (initialOwner.current === owner) initialOwner.current = undefined;
          publication.revoke();
          throw failure.cause;
        }
        // A direct full read already has phase=full and no pending upgrade.
        return;
      }
      enqueueSnapshot();
      install();
      try {
        if (showDemo && storedDemo?.replayCursor && storedDemo.replayCursor !== initialFrameCursor) {
          const restoredFrame = await fetchDemoFrame("restore", storedDemo.replayCursor);
          if (isCurrent()) setFrame(restoredFrame);
        }
      } catch {
        if (isCurrent()) {
          setReplayError("上次回放位置无法恢复，已从安全起点开始。");
        }
      }
      if (navigation) return true;
      if (isCurrent()) {
        reloadForNavigation.current = bootstrapWorkspace;
        setRestoring(false);
        setHydrated(true);
        setStorageState("ready");
        completeLibraryDataScope();
        const pending = pendingMigrationReloads.current.splice(0);
        for (const request of pending) request.resolve();
      }
    } catch (error) {
      if (!isCurrent()) return;
      if (navigation) throw error;
      if (revisionDisplayOwner.current) { revisionDisplayOwner.current = undefined; retainedDisplayRef.current = undefined; setRetained(undefined); }
      failLibraryDataScope(error);
      const pending = pendingMigrationReloads.current.splice(0);
      if (pending.length > 0) {
        const message = error instanceof Error ? error.message : "无法刷新迁移后的页面数据";
        aliasStatus("error", message);
        setStorageError(message);
        for (const request of pending) request.reject(error);
      } else if (!upgradingScope) {
        setRestoring(false);
        setStorageState("error");
        setStorageError(storageRecoveryMessage(error));
      }
    }
  };
  void bootstrapWorkspace();
  return () => {
    active = false;
    if (initialOwner.current) {
      // Supersede the pending transition in the same state queues. Revoking
      // its credentials alone does not cancel a rebased React update.
      initialOwner.current.publication.revoke();
      initialOwner.current = undefined;
      setHydrated(false);
      setRestoring(true);
      setStorageState("loading");
      setImportedExecutions([]);
      setStoredInstruments([]);
      resetSelection();
    }
    reloadForNavigation.current = undefined;
    aliasController.abort();
    const owner = revisionDisplayOwner.current;
    const keep = owner && !owner.claimed && owner.toAttempt && owner.fromEffect === effect && retainedDisplayRef.current === owner.display && owner.display.executions === currentExecutionSnapshot() && owner.display.scopeGeneration === sharedScopeChangeGeneration.current && rawGenerationRef.current === owner.display.rawGeneration && owner.display.reloadKey === currentDisplayReloadKey.current;
    if (!keep) { revisionDisplayOwner.current = undefined; retainedDisplayRef.current = undefined; setRetained(undefined); }
    if (currentBootstrapEffect.current === effect) currentBootstrapEffect.current = undefined;
    bootstrapGeneration.current += 1;
    evidencePublicationRef.current?.revoke();
    evidencePublicationRef.current = undefined;
    setEvidencePublication(undefined);
  };
}
