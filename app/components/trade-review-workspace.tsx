"use client";
import { providerLabel } from "../lib/market/provider-label";
import { RoomNavIcon } from "./room-navigation";
import { WorkspaceRecovery } from "./workspace/account-recovery";
import { renderWorkspaceConnecting } from "./workspace-connecting";
import { DirectoryExpired, useLiveDirectory } from "./workspace/use-live-directory";
import type { LiveDirectoryBootstrap } from "../lib/storage/sqlite-contracts";
import { createImmutableDailyCandles } from "../lib/market/immutable-daily-candles";
import { yieldPublicationCommit } from "../lib/recall/publication-commit-yield";
import { checkedHoldingQuotes, readMarketBatch, type MarketProjection } from "../lib/market/library-market-client";
import { takeEffective } from "../lib/trades/live-effective";
import { bindPairs } from "../lib/trades/live-pair-binding";
import { prepareTradeRevisionDelta } from "../lib/storage/prepare-trade-revision-delta";
import {useLibraryDataScope} from './workspace/library-data-scope';
import { useLiveListLocation } from "./workspace/use-live-list-location";
import { libraryModeHref } from "../lib/navigation/library-mode";
import {fullLibraryActivityEntriesForNature,fullLibraryBrowse} from './homepage-preview/full-library';
import { summarizeRecallDocument, type RecallReviewSummary } from "../lib/recall/summary";
import { fetchRecallReviewSummaries } from "../lib/recall/summary-client";
import type { RecallDocument } from "../lib/recall/types";
import { roomTodayKey } from "../lib/reviews/trading-room-scope";
import {
  applyScopedMonthlyEvidence,
  scopeStatementParseResult,
  scopedRecords,
  supplementChangeSummary,
  supplementChanges,
  type SupplementScope,
} from "../lib/import/scoped-supplement";

import {
  BarChart3,
  BookOpenCheck,
  Database,
  LayoutDashboard,
  Menu,
  Settings2,
  Workflow,
  X,
  Sparkles,
} from "lucide-react";
import { StockDataDialog } from "./review/stock-data-dialog";
import { createEpisodeIdentityVerifier } from "../lib/reviews/episode-identity-verifier";
import { tradeRepairClient } from "../lib/storage/trade-repair-client";
import { createTradeRevisionDeltaApplier } from "../lib/storage/apply-trade-revision-delta";
import type { TradeRevisionRequest } from "../lib/storage/trade-revisions";
import { StockEpisodeNavigation } from "./review/stock-episode-navigation";
import { startTransition, useLayoutEffect, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";

import {
  applyDrawingCommand,
  redoDrawingAtCursor,
  createDrawingHistory,
  setAllDrawingsLockedAtCursor,
  undoDrawingAtCursor,
  type DrawingCommand,
  type DrawingHistory,
} from "../lib/chart/drawing-commands";
import type { DrawingTool } from "../lib/chart/drawings";
import type {
  DemoReplayFrame,
  DemoReplayMode,
} from "../lib/demo/replay-frame";
import type {
  StatementParseResult,
  TradingViewSimulationContext,
} from "../lib/import/contracts";
import {
  enrichStatementImport,
  type EnrichedImportResult,
} from "../lib/import/enrich-import";
import { applyMonthlyHistoryEvidence, selectMonthlyEvidenceHistory } from "../lib/import/statement-evidence";
import { belongsToMonthlyDocument } from "../lib/import/statement-identity";
import { assessMonthlyReimport } from "../lib/import/monthly-reimport";
import type { MonthlyStatement, StatementTimeOptions } from "../lib/import/monthly-statement";
import { MonthlyStatementReview } from "./import/monthly-statement-review";
import { TradingViewContextDialog } from "./import/tradingview-context-dialog";
import {
  applyReconciliationDecisions,
  reconcileExecutions,
  type ReconciliationDecision,
} from "../lib/import/execution-reconciliation";
import {
  createImportPreview,
  type ImportPreview,
} from "../lib/import/import-preview";
import { buildInsightEpisodeFacts } from "../lib/insights/episode-facts";
import { buildPatternInsightReport } from "../lib/insights/insight-engine";
import {
  buildCachedTagSuggestions,
  type TagSuggestionCache,
} from "../lib/insights/tag-suggestion-cache";
import type { TagSuggestionRecord } from "../lib/insights/types";
import { aggregateCandles } from "../lib/market/aggregate";
import {
  resolveTimeframeAvailability,
  type TimeframeAvailability,
} from "../lib/market/availability";
import type {
  CoverageSegment,
  DailyCandleRecord,
  IntervalCoverageSegment,
  MarketCandleRecord,
  NativeIntradayInterval,
  SupportedMarket,
} from "../lib/market/contracts";
import type { IntradayTimeRange } from "../lib/market/intraday-sync-service";
import { buildIntradaySyncRanges } from "../lib/market/intraday-sync-ranges";
import { normalizeProviderLatestTails, reconcileDailyCoverage } from "../lib/market/coverage-tail";
import {
  combinedMarketDataStatus,
  coverageStatusForDateRange,
  coverageStatusForTimeRanges,
  displayMarketDataStatus,
  marketDataStatusLabel,
  type MarketDataSyncStatus,
} from "../lib/market/sync-status";
import {
  requiredMarketDataRange,
  requiredRangeExpanded,
} from "../lib/market/sync-range";
import { CalendarOutOfRangeError } from "../lib/market/calendar";
import { statementReplayBounds } from "../lib/market/statement-range";
import { createMarketDataFetcher } from "../lib/market/market-data-fetch";
import {
  failedRefreshItems,
  runRefreshQueue,
} from "../lib/market/refresh-queue";
import {
  classifyMarketDataRefreshStatus,
  failureDetailForReason,
  summarizePersistedMarketDataJobs,
  type GlobalMarketRefreshInventoryItem,
  type GlobalMarketRefreshFailureDetail,
} from "../lib/market/refresh-summary";
import { refreshMarketData } from "../lib/market/market-data-service";
import {
  type HomeMarketReadPriority,
  type HomeMarketReadScheduler,
} from "../lib/market/home-market-read-scheduler";
import { useHomeMarketReadScheduler } from "./workspace/use-home-market-read-scheduler";
import { canonicalInstrumentId } from "../lib/instruments/display-name";
import { tradingViewEpisodeBusinessScope, tradingViewSourceRun } from "../lib/trades/tradingview-account-identity";
import type { ResolvedInstrument } from "../lib/instruments/metadata-contracts";
import { resolveHistoricalInstrumentIdentity } from "../lib/instruments/historical-instrument-identity";
import { resolveInstrumentMetadataBatch, refreshInstrumentMetadata } from "../lib/instruments/resolve-service";
import {
  LocalizedMetadataHydrationQueue,
  mergeLocalizedMetadata,
  mergeLocalizedMetadataFailures,
} from "../lib/reviews/localized-metadata-hydration";
import {
  marketCalendarDateOffset,
  marketTradingDate,
} from "../lib/market/trading-date";
import {
  candleKnowledgeAt,
  dailyRecordToChartCandle,
  marketRecordToChartCandle,
  type Candle,
  type Timeframe,
} from "../lib/market/types";
import {
  createImportedReplay,
  latestImportedHistoryCursor,
} from "../lib/replay/imported-replay";
import { formatBeijingDate } from "../lib/replay/format-time";
import { calculatePositionPathMetrics } from "../lib/replay/position-path-metrics";
import { intradayReplayRestriction } from "../lib/replay/replay-precision";
import { createReplaySnapshot } from "../lib/replay/replay-engine";
import {
  createEmptyEpisodeReviewRecord,
  episodePlanAtCursor,
} from "../lib/reviews/review-metrics";
import type { EpisodeReviewRecord } from "../lib/reviews/types";
import type { ChartSettings } from "../lib/storage/chart-settings";
import type { ImportHistoryEntry } from "../lib/storage/import-history";
import type {
  MarketDataErrorDetail,
  MarketDataJob,
} from "../lib/storage/market-data-jobs";
import {
  mergeExecutions,
} from "../lib/storage/import-library";
import { mergeTradingViewReimports } from "../lib/import/tradingview-reimport";
import type { EpisodeReviewState } from "../lib/storage/review-storage";
import {
  createActiveAliasLoader,
  mergeAuthoritativeReviewStates,
  readAliasedReviewStates,
  resolveSharedScopeWithAliases,
  writeCanonicalSharedScope,
  type ActiveAliasLoader,
} from "../lib/storage/migration-browser-alias";
import type { MarketDataRepository } from "../lib/storage/market-data-repository";
import {
  ApiEpisodeReviewRepository,
  ApiInstrumentMetadataRepository,
  ApiMarketDataRepository,
  ApiTagSuggestionRepository,
} from "../lib/storage/sqlite-repositories";
import {
  createSqliteHttpClient,
  StorageHttpError,
  type SqliteHttpClient,
} from "../lib/storage/sqlite-http-client";
import { exportLegacyBrowserState } from "../lib/storage/browser-state-export";
import {
  migrateLegacyBrowserState,
} from "../lib/storage/browser-state-migration";
import { buildTradeEpisodes } from "../lib/trades/episodes";
import {
  buildInstrumentTradeSummaries,
  type InstrumentTradeSummary,
} from "../lib/trades/instruments";
import {
  buildCachedTradeLibraryEntries,
  type TradeLibraryEntryCache,
} from "../lib/reviews/trade-library-entry-cache";
import { tradingNatureLabel, displayTradeNature } from "../lib/trades/trading-nature";
import { buildReviewQueue, stableAccountDisplayLabels } from "../lib/reviews/review-queue";
import { localizedInstrumentOverlay } from "../lib/reviews/instrument-display-overlay";
import {
  buildCachedInstrumentSummaries, seedInstrumentSummaryCache, buildCachedHoldingIds, buildCachedInstrumentOverlay,
  type InstrumentSummaryCache, type InstrumentHoldingCache, type InstrumentOverlayCache,
} from "../lib/reviews/instrument-derived-cache";
import type {
  TradingRoomInstrumentMetadata,
  TradingRoomMetadataInput,
} from "../lib/reviews/trading-room-scope";
import type {
  Instrument,
  TradeEpisode,
  TradeExecution,
} from "../lib/trades/types";
import type { StoredInstrument } from "../lib/storage/sqlite-contracts";
import type { MarketDataDetails } from "./chart/market-data-popover";
import { ImportConfirmDialog } from "./import/import-confirm-dialog";
import { ImportHistoryDialog } from "./import/import-history-dialog";
import { ImportManagementDrawer } from "./import/import-management-drawer";
import { ScreenshotReviewDialog } from "./import/screenshot-review-dialog";
import {
  useScreenshotImport,
  type PreparedScreenshotImport,
  type ScreenshotImportDependencies,
} from "./import/use-screenshot-import";
import {
  EpisodeSidebar,
  type ImportPhase,
} from "./review/episode-sidebar";
import {
  TradeLibrary,
  libraryFocusKey,
  type TradeLibraryTarget,
  type TradeLibraryBrowseState,
} from "./library/trade-library";
import { normalizeTradeLibraryBrowseState } from "./library/library-browse-state";
import { liveInstrumentRoundNumbers } from "./library/library-stock-rounds";
import { formatSimulationRunLabel } from "./library/library-filter-options";
import { DataManagement } from "./data-management/data-management";
import { CashBaselinePanel } from "./data-management/cash-baseline-panel";
import { FxPanel } from "./data-management/fx-panel";
import { QualityDetails, ScopedQualityDetails } from "./data-management/quality-details";
import { TradingViewAccountMigrationPanel } from "./data-management/tradingview-account-migration-panel";
import { TradingRoomPrincipalSlot } from "./data-management/trading-room-principal-slot";
import { useModalFocus } from "./import/use-modal-focus";
import { ReviewSummary, initialReviewSummaryFilters, type ReviewSummaryDrafts } from "./insights/review-summary";
import { ReviewDashboard } from "./dashboard/review-dashboard";
import { LibraryScopeControls } from "./library/library-scope-controls";
import {
  DEFAULT_SHARED_SCOPE,
  filterEntriesBySharedScope,
  filterExecutionHistoryForEpisode,
  isCanonicalTradingViewSharedScope,
  normalizeSharedScope,
  sharedScopeMatchesEpisode,
  sharedScopeStorageKey,
  sharedScopeV2StorageKey,
  type SharedScope,
} from "../lib/reviews/shared-scope";
import { TagSuggestionPanel } from "./insights/tag-suggestion-panel";
import { RuleChecks } from "./review/rule-checks";
import type { EpisodeNotesProps } from "./review/episode-notes-panel";
import { createReviewSummaryClient } from "../lib/storage/review-summary-client";
import { filterTradeLibraryEntriesByScope, reviewScopeOptions, trackedRuleCandidates, type ReviewSummaryRange } from "../lib/reviews/review-summary";
import { captureMarketReturn, restoreMarketReturn } from "./insights/market-breakdown";
import { PatternInsights, type Category } from "./insights/pattern-insights";
import {
  ReviewChartWorkspace,
  type EpisodeOption,
  type ReviewChartViewModel,
} from "./review/review-chart-workspace";
import { RecallWorkspace } from "./recall/recall-workspace";
import { prepareEffectivePublication, createFullRecallEvidencePublication, prepareOwnedFullRecallEvidencePublication, preparedDisplaySummaryCache, yieldPublicationStage, createScopedRecallEvidencePublication, type RecallEvidencePublication, type RecallDisplaySnapshot } from "../lib/recall/evidence-publication";
import type {
  ReviewChartLocateRequest,
  ReviewChartLocateResult,
} from "../lib/replay/chart-location";
import {
  EMPTY_GLOBAL_MARKET_REFRESH,
  type GlobalMarketRefreshState,
} from "./global-market-refresh";
import { RefreshCancellationService } from "../lib/market/refresh-cancellation";
import { withGlobalMarketRefreshLock } from "../lib/market/refresh-lock";
import { retryMarketData } from "../lib/market/retry-market-data";
import { composeAbortSignals } from "../lib/instruments/abort-signal";
import { FX_SETTINGS_KEY, toRoomFxSnapshot } from "../lib/fx/room-contracts";
import { useFxRates } from "../lib/fx/use-fx-rates";
import type {
  TradingRoomQualityDimensionId,
  TradingRoomQualityModel,
} from "../lib/reviews/trading-room-quality";
import type { TradingRoomQuote } from "../lib/reviews/trading-room-holdings";
import {
  cashBaselineKey,
  type CashBaselineState,
  type CashScope,
  type CashSummary,
  type CashNature,
} from "../lib/cash/cash-model";
import { createCashClient, type CashClient } from "../lib/cash/cash-client";
import {
  emptyCashBaselineStorageState,
  type CashBaselineMutation,
  type CashBaselineStorageState,
} from "../lib/cash/cash-baseline-contracts";
import {
  roomFiltersFromScope,
  type PendingLibraryNavigationRequest,
  type HistoryLibraryNavigationRequest,
  type RoomPendingSourceSnapshot,
} from "../lib/reviews/trading-room-pending";
import {
  buildGlobalNotifications,
  type GlobalNotification,
  type GlobalSearchResult,
} from "../lib/reviews/trading-room-global-entries";
import {
  TradingRoomGlobalSearch,
  TradingRoomGlobalUtilities,
} from "./dashboard/trading-room-global-tools";

const REVIEW_ID = "demo-xpev-2025";
const DEFAULT_THESIS =
  "宽通道上升后的第一次深度回撤。等待重新站上短期高点，确认买盘跟随后分批进入；如果跌破前低则逻辑失效。";
const DEMO_INSTRUMENT: Instrument = {
  id: "US:XPEV",
  symbol: "XPEV",
  name: "小鹏汽车",
  market: "US",
  currency: "USD",
};
const SUPPORTED_MARKETS = new Set<SupportedMarket>([
  "US",
  "HK",
  "CN-SH",
  "CN-SZ",
]);
const ALL_TIMEFRAMES: TimeframeAvailability = {
  "15m": { enabled: true },
  "1h": { enabled: true },
  "4h": { enabled: true },
  "1D": { enabled: true },
  "1W": { enabled: true },
};

type InstrumentMarketState = {
  /** A local read failed. A saved provider error is not a read failure. */
  dailyReadFailed?: boolean;
  dailyReadIssue?: "denied" | "failed";
  intradayReadIssue?: "denied" | "failed";
  daily: DailyCandleRecord[];
  intraday: MarketCandleRecord[];
  intradayInterval: NativeIntradayInterval;
  dailyStatus: MarketDataSyncStatus;
  intradayStatus: MarketDataSyncStatus;
  intradayCoverage: IntervalCoverageSegment[];
  retainedIntradayAfterEmptyRead?: boolean;
  dailyCoverage: CoverageSegment[];
  dailyMessage?: string;
  intradayMessage?: string;
  dailyError?: MarketDataErrorDetail;
  intradayError?: MarketDataErrorDetail;
};

type Props = {
  initialFrame: DemoReplayFrame;
  showDemo?: boolean;
  formalSimulationEntry?: boolean;
  initialView?: "insights" | "data" | "settings";
  homeLibraryEntry?: {
    accounts: string[]; market: string; from: string | null; to: string | null;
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

function sharedEpisodeNature(entryNature: SharedScope["nature"] | undefined, episode: TradeEpisode): SharedScope["nature"] {
  if (episode.tradeNature && episode.tradeNature !== "unknown") return episode.tradeNature;
  return entryNature ?? "unknown";
}

function legacyEpisodeSimulationRunId(entryRunId: string | null | undefined, episode: TradeEpisode): string | null {
  return episode.simulationRunId ??
    entryRunId ??
    episode.executions.find(execution => execution.source.simulationRunId)?.source.simulationRunId ??
    null;
}

function storageRecoveryMessage(error: unknown) {
  if (error instanceof Error && "status" in error && typeof error.status === "number") {
    if (error.status === 401 || error.status === 403) return "无权读取交易数据，请确认访问权限后重试。";
    return `交易数据读取失败（HTTP ${error.status}），请稍后重试。`;
  }
  return error instanceof Error && /[一-龥]/.test(error.message)
    ? error.message : "暂时无法连接交易数据服务，请检查连接后重试。";
}

function accountRecoveryMessage(error: unknown): string {
  if (error instanceof Error && "status" in error) {
    if ("code" in error && error.code === "invalid-response") return "账户映射数据格式有误，请重新读取。";
    if (error.status === 403) return "无权读取账户映射，请确认访问权限后重试。";
    return `暂时无法读取账户映射（HTTP ${error.status}），请稍后重试。`;
  }
  return error instanceof Error && !(error instanceof TypeError) && error.message
    ? error.message : "无法连接账户映射服务，请检查连接后重试。";
}

// A successful (possibly empty) alias response does not establish that a
// retired account still exists. Check the same snapshot the page will use.
function hasSavedSelection(scope: SharedScope, executions: readonly TradeExecution[]): boolean {
  const { accountIds, nature, simulationRunId } = scope;
  const missing = new Set(accountIds);
  let foundRun = !simulationRunId;
  for (const fill of executions) {
    if (!missing.size && foundRun) return true;
    if (displayTradeNature(fill) !== nature) continue;
    missing.delete(fill.accountId);
    if (!foundRun && (!accountIds.length || accountIds.includes(fill.accountId)) &&
        tradingViewSourceRun(fill) === simulationRunId) foundRun = true;
  }
  return !missing.size && foundRun;
}

function readPersistedSharedScope(): SharedScope | null {
  if (typeof window === "undefined") return null;
  try {
    const storage = window.localStorage;
    const serializedValues = [
      storage.getItem(sharedScopeV2StorageKey()),
      storage.getItem(sharedScopeStorageKey()),
    ];
    for (const serialized of serializedValues) {
      if (!serialized) continue;
      try {
        return normalizeSharedScope(JSON.parse(serialized));
      } catch {
        // A malformed v2 value must not hide a readable legacy preference.
      }
    }
  } catch {
    // Disabled or private browser storage must not block SQLite hydration.
  }
  return null;
}


type ReviewReturnView = "dashboard" | "library" | "insights" | "data";
type WorkspaceView = "dashboard" | "review" | "library" | "insights" | "data";
type DataTab = "import" | "quality" | "settings";

// Only the list presentation differs. The explicit stocks link still takes
// precedence over a saved scope, so preference restoration stays bare-route only.
function isDefaultDirectoryLocation() {
  return location.pathname === "/trades" && !location.hash &&
    (!location.search || location.search === "?mode=stocks");
}

function syncFormalWorkspaceViewUrl(view: WorkspaceView, dataTab: DataTab) {
  if (typeof window === "undefined" || window.location.pathname !== "/trades") return;
  const url = new URL(window.location.href);
  const currentView = url.searchParams.get("view");
  if (currentView === "simulation") return;
  if (view === "insights") url.searchParams.set("view", "insights");
  else if (view === "data") url.searchParams.set("view", dataTab === "settings" ? "settings" : "data");
  else if (currentView === "insights" || currentView === "data" || currentView === "settings") url.searchParams.delete("view");
  const nextUrl = `${url.pathname}${url.search}${url.hash}`;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (nextUrl !== currentUrl) window.history.replaceState(window.history.state, "", nextUrl);
}

const DEFAULT_CHART_SETTINGS: ChartSettings = {
  version: 1,
  showGrid: true,
  showVolume: true,
  showExecutions: true,
  showAverageCost: true,
  colorScheme: "teal-red",
};

function isChartSettings(value: Record<string, unknown>): value is ChartSettings {
  return value.version === 1 &&
    typeof value.showGrid === "boolean" &&
    typeof value.showVolume === "boolean" &&
    typeof value.showExecutions === "boolean" &&
    typeof value.showAverageCost === "boolean" &&
    (value.colorScheme === "teal-red" || value.colorScheme === "green-red" || value.colorScheme === "blue-orange");
}

function displaySavedMarketDataStatus(status: MarketDataSyncStatus) {
  return status === "syncing" ? "not-requested" as const : status;
}

// A partial segment can record only gaps. Use the matching interval's
// failure for display once a projection or a full read confirms zero bars.
function marketIntervalDisplayStatuses(
  state: InstrumentMarketState | undefined,
  job: MarketDataJob | undefined,
  quote?: MarketProjection,
) {
  const daily = state?.dailyStatus ?? "not-requested";
  const intraday = state?.intradayStatus ?? "not-requested";
  const emptyDaily = quote ? !quote.hasDaily : state?.daily.length === 0 && state.dailyCoverage.length > 0;
  const emptyHourly = state?.intradayInterval === "1h" && !state.intraday.length && state.intradayCoverage.length > 0;
  const dailyJob = daily === "partial" && emptyDaily ? job?.intervals.find(item => item.interval === "1D") : undefined;
  const hourlyJob = intraday === "partial" && emptyHourly ? job?.intervals.find(item => item.interval === "1h") : undefined;
  return {
    daily: dailyJob && isHardMarketDataFailure(dailyJob.status) ? dailyJob.status : daily,
    intraday: hourlyJob && isHardMarketDataFailure(hourlyJob.status) ? hourlyJob.status : intraday,
  };
}

// A saved job can supply a status even when this range has no coverage.
// Qualify the text only, keeping the business statuses used by notifications.
function liveLibraryMarketLabel(
  state: InstrumentMarketState | undefined,
  quote: MarketProjection | undefined,
  dailyRead: boolean,
  job: MarketDataJob | undefined,
) {
  const { daily, intraday: hourly } = marketIntervalDisplayStatuses(state, job, quote);
  let dailyLabel: string = marketDataStatusLabel(daily);
  let hourlyLabel: string = marketDataStatusLabel(hourly);
  if (daily === "complete" || daily === "ready") {
    const verified = dailyRead
      ? daily === "complete" && Boolean(state?.dailyCoverage.length)
      : quote?.hasCoverage && quote.dailyStatus === "complete";
    if (!verified) dailyLabel = dailyRead || quote ? "覆盖未确认" : "正在核对行情";
  }
  const hourlyComplete = hourly === "complete" || hourly === "ready";
  if (state?.intradayInterval === "15m" &&
      (hourlyComplete || hourly === "partial" || hourly === "stale" || hourly === "latest-available")) {
    hourlyLabel = "覆盖未确认";
  } else if (hourlyComplete) {
    if (state?.retainedIntradayAfterEmptyRead) hourlyLabel = "覆盖未确认";
    else if (!state?.intradayCoverage.length) hourlyLabel = "上次同步完整";
    else if (hourly !== "complete" || !state.intradayCoverage.every(segment => segment.interval === "1h")) {
      hourlyLabel = "覆盖未确认";
    }
  }
  return `日线：${dailyLabel}；1H：${hourlyLabel}`;
}

function isUnfinishedMarketDataJob(job: MarketDataJob | undefined) {
  return Boolean(
    job &&
      (job.status === "syncing" ||
        job.status === "not-requested" ||
        job.intervals.some(
          (interval) =>
            interval.status === "syncing" ||
            interval.status === "not-requested",
        )),
  );
}

function emptyMarketState(
  jobOrStatus: MarketDataJob | MarketDataSyncStatus = "not-requested",
): InstrumentMarketState {
  const job = typeof jobOrStatus === "string" ? undefined : jobOrStatus;
  const dailyJob = job?.intervals.find((item) => item.interval === "1D");
  const intradayJob = job?.intervals.find((item) => item.interval === "1h");
  return {
    daily: [],
    intraday: [],
    intradayInterval: "1h",
    dailyStatus:
      displaySavedMarketDataStatus(dailyJob?.status ??
        (typeof jobOrStatus === "string" ? jobOrStatus : job?.status ?? "not-requested")),
    intradayStatus: displaySavedMarketDataStatus(intradayJob?.status ?? "not-requested"),
    intradayCoverage: [],
    dailyCoverage: [],
    dailyMessage: dailyJob?.status === "syncing"
      ? "上次日线更新未结束，可重新尝试"
      : dailyJob?.message ?? job?.message,
    intradayMessage: intradayJob?.status === "syncing"
      ? "上次 1 小时更新未结束，可重新尝试"
      : intradayJob?.message,
    dailyError: dailyJob?.error ?? job?.error,
    intradayError: intradayJob?.error,
  };
}

function marketReadFailure(
  error: unknown,
  fallbackCode: string,
  fallbackMessage: string,
): MarketDataErrorDetail {
  if (error instanceof CalendarOutOfRangeError) {
    return { code: "calendar-out-of-range", message: error.message };
  }
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return { code: "read-timeout", message: "本地行情读取超过 10 秒预算" };
  }
  if (error instanceof Error && error.message) {
    return { code: fallbackCode, message: error.message };
  }
  return { code: fallbackCode, message: fallbackMessage };
}

function failedMarketRead(previous: InstrumentMarketState, intraday: boolean, error: unknown): InstrumentMarketState {
  const denied = error instanceof StorageHttpError && (error.status === 401 || error.status === 403);
  const issue = denied ? "denied" : "failed";
  const failure = marketReadFailure(
    error instanceof CalendarOutOfRangeError || error instanceof DOMException ? error : undefined,
    "storage-error",
    denied ? "无权读取本地行情" : intraday ? "无法读取本地分时缓存" : "无法读取本地日线缓存",
  );
  const retained = intraday ? previous.intraday.length || previous.intradayCoverage.length : previous.daily.length;
  const message = retained ? `${failure.message}，已保留原有行情` : failure.message;
  return intraday
    ? { ...previous, intradayReadIssue: issue, intradayStatus: "storage-error", intradayMessage: message, intradayError: failure }
    : { ...previous, dailyReadIssue: issue, dailyReadFailed: true, dailyStatus: "storage-error", dailyMessage: message, dailyError: failure };
}

function isAbortError(error: unknown) {
  return (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError");
}

function applyPersistedMarketDataJob(
  state: InstrumentMarketState,
  job: MarketDataJob | undefined,
  dailyPresent?: boolean,
): InstrumentMarketState {
  if (!job) return state;
  const dailyJob = job.intervals.find((item) => item.interval === "1D");
  const intradayJob = job.intervals.find((item) => item.interval === "1h");
  const hasDailyData = dailyPresent ?? (state.daily.length > 0 || state.dailyCoverage.length > 0);
  const hasIntradayData =
    state.intraday.length > 0 || state.intradayCoverage.length > 0;
  return {
    ...state,
    dailyStatus:
      state.dailyStatus === "not-requested" && dailyJob
        ? dailyJob.status === "syncing" ? "not-requested" : dailyJob.status
        : state.dailyStatus,
    intradayStatus:
      state.intradayStatus === "not-requested" && intradayJob
        ? intradayJob.status === "syncing" ? "not-requested" : intradayJob.status
        : state.intradayStatus,
    dailyMessage: state.dailyStatus === "complete"
      ? "日线覆盖已完整"
      : state.dailyMessage ??
        (dailyJob?.status === "syncing"
          ? "上次日线更新未结束，可重新尝试"
          : dailyJob?.message ?? job.message),
    intradayMessage: state.intradayMessage ?? intradayJob?.message,
    dailyError: state.dailyStatus === "complete" ? undefined : state.dailyError ?? dailyJob?.error ?? job.error,
    intradayError: state.intradayError ?? intradayJob?.error,
    ...(hasDailyData || hasIntradayData ? {} : {
      dailyStatus: displaySavedMarketDataStatus(dailyJob?.status ?? job.status),
    }),
  };
}

function supportedMarket(value: string) {
  const normalized = value.toUpperCase() as SupportedMarket;
  return SUPPORTED_MARKETS.has(normalized) ? normalized : undefined;
}

type MarketHistorySource = InstrumentTradeSummary | LiveDirectoryBootstrap["liveDirectory"]["instruments"][number];

function initialHoldingBatch(page: LiveDirectoryBootstrap, now: Date) {
  const quotes = page.initialHoldingQuotes;
  if (!Array.isArray(quotes) || !quotes.length || quotes.length > 8) return;
  try {
    const holdings = page.liveDirectory.instruments.filter(item => item.open === true);
    if (holdings.length !== quotes.length) return;
    const requests = holdings.map(({ instrument: { id, market, currency }, firstAt, lastAt }) => {
      const exchange = supportedMarket(market);
      if (!exchange) throw Error("Unsupported holding market");
      return { id, market, currency, ...requiredMarketDataRange(firstAt, lastAt, { open: true, market: exchange, now }) };
    });
    return checkedHoldingQuotes(requests, quotes);
  } catch {
    // A missing calendar or malformed optional quote cannot invalidate the directory.
    return;
  }
}

function marketRanges(summary: MarketHistorySource, openHint?: boolean) {
  const market = supportedMarket(summary.instrument.market);
  const bounds = "executions" in summary ? statementReplayBounds(summary, openHint) : summary;
  const daily = requiredMarketDataRange(
    bounds.firstAt,
    bounds.lastAt,
    {
      open: bounds.open,
      market,
    },
  );
  return {
    daily,
    intraday: {
      startTime: `${daily.startDate}T00:00:00.000Z`,
      endTime: `${daily.endDate}T23:59:59.999Z`,
    } satisfies IntradayTimeRange,
  };
}

async function readInstrumentMarketState(
  summary: MarketHistorySource,
  repository: MarketDataRepository,
  options: {
    includeIntraday?: boolean;
    includeDaily?: boolean;
    rawEpisodes?: TradeEpisode[];
    openHint?: boolean;
    signal?: AbortSignal;
    scheduler?: HomeMarketReadScheduler;
    priority?: HomeMarketReadPriority;
  } = {},
): Promise<InstrumentMarketState> {
  const ranges = marketRanges(summary, options.openHint);
  const market = supportedMarket(summary.instrument.market);
  const scheduleRead = <T,>(
    key: string,
    task: (signal?: AbortSignal) => Promise<T>,
    signal = options.signal,
  ) => options.scheduler
    ? options.scheduler.read(key, (readSignal) => task(readSignal), signal, options.priority)
    : task(signal);
  const dailyKey = [
    "daily",
    summary.instrument.id,
    ranges.daily.startDate,
    ranges.daily.endDate,
  ].join(":");
  const dailyCandlesKey = `${dailyKey}:candles`;
  const dailyCoverageKey = `${dailyKey}:coverage`;
  const readDaily = async (signal?: AbortSignal): Promise<InstrumentMarketState> => {
    const dailyResult = repository.getDailyMarketData
      ? await scheduleRead(
          dailyKey,
          (readSignal) => repository.getDailyMarketData!(
            summary.instrument.id,
            ranges.daily.startDate,
            ranges.daily.endDate,
            readSignal,
          ),
          signal,
        )
      : await Promise.all([
          scheduleRead(
            dailyCandlesKey,
            (readSignal) => repository.getDailyCandles(
              summary.instrument.id,
              ranges.daily.startDate,
              ranges.daily.endDate,
              readSignal,
            ),
            signal,
          ),
          scheduleRead(
            dailyCoverageKey,
            (readSignal) => repository.getCoverage(summary.instrument.id, readSignal),
            signal,
          ),
        ]).then(([candles, coverage]) => ({ candles, coverage }));
    const { candles: daily, coverage: dailyCoverage } = dailyResult;
    if (signal?.aborted) throw signal.reason ?? new DOMException("行情读取已取消", "AbortError");
    const normalizedDailyCoverage = market
      ? normalizeProviderLatestTails(market, reconcileDailyCoverage(market, ranges.daily, dailyCoverage, daily), daily)
      : dailyCoverage;
    return {
      ...emptyMarketState(),
      daily: createImmutableDailyCandles(daily),
      dailyStatus: coverageStatusForDateRange(
        ranges.daily,
        normalizedDailyCoverage,
      ),
      dailyCoverage: normalizedDailyCoverage,
    };
  };
  const readIntraday = async (signal?: AbortSignal): Promise<InstrumentMarketState> => {
    if (!("executions" in summary)) throw Error("分时行情需要完整成交");
    const intradayRanges = market
      ? buildIntradaySyncRanges(options.rawEpisodes ? [...options.rawEpisodes].sort((left, right) => right.startedAt.localeCompare(left.startedAt)) : sortedEpisodes(summary), market)
      : [ranges.intraday];
    const readInterval = async (
      interval: NativeIntradayInterval,
    ): Promise<{ candles: MarketCandleRecord[]; coverage: IntervalCoverageSegment[] }> => {
      const intervalKey = [
        "intraday",
        summary.instrument.id,
        interval,
        ranges.intraday.startTime,
        ranges.intraday.endTime,
      ].join(":");
      if (repository.getIntervalMarketData) {
        return scheduleRead(
          intervalKey,
          (readSignal) => repository.getIntervalMarketData!(
            summary.instrument.id,
            interval,
            ranges.intraday.startTime,
            ranges.intraday.endTime,
            readSignal,
          ),
          signal,
        );
      }
      const [candles, coverage] = await Promise.all([
        scheduleRead(
          `${intervalKey}:candles`,
          (readSignal) => repository.getCandles(
            summary.instrument.id,
            interval,
            ranges.intraday.startTime,
            ranges.intraday.endTime,
            readSignal,
          ),
          signal,
        ),
        scheduleRead(
          `${intervalKey}:coverage`,
          (readSignal) => repository.getIntervalCoverage(summary.instrument.id, interval, readSignal),
          signal,
        ),
      ]);
      return { candles, coverage };
    };
    const hourly = await readInterval("1h");
    const useHourly = hourly.candles.length > 0 || hourly.coverage.length > 0;
    const selected = useHourly ? hourly : await readInterval("15m");
    if (signal?.aborted) throw signal.reason ?? new DOMException("行情读取已取消", "AbortError");
    return {
      ...emptyMarketState(),
      intraday: selected.candles,
      intradayInterval: useHourly ? "1h" : "15m",
      intradayStatus: coverageStatusForTimeRanges(
        intradayRanges,
        selected.coverage,
      ),
      intradayCoverage: selected.coverage,
    };
  };

  const daily = options.includeDaily === false
    ? emptyMarketState()
    : await readDaily(options.signal);
  if (!options.includeIntraday) return daily;
  const intraday = await readIntraday(options.signal);
  return {
    ...daily,
    intraday: intraday.intraday,
    intradayInterval: intraday.intradayInterval,
    intradayStatus: intraday.intradayStatus,
    intradayCoverage: intraday.intradayCoverage,
    intradayMessage: intraday.intradayMessage,
    intradayError: intraday.intradayError,
  };
}

function intervalRecordToCandle(record: MarketCandleRecord): Candle {
  return marketRecordToChartCandle(record);
}

function dailyRecordToKnowledgeCandle(record: DailyCandleRecord): Candle {
  return dailyRecordToChartCandle(record);
}

function sourceCandlesForTimeframe(
  marketState: InstrumentMarketState,
  timeframe: Timeframe,
) {
  if (timeframe === "15m" && marketState.intradayInterval !== "15m") {
    return [];
  }
  return timeframe === "15m" || timeframe === "1h" || timeframe === "4h"
    ? marketState.intraday.map(intervalRecordToCandle)
    : marketState.daily.map(dailyRecordToKnowledgeCandle);
}

function isIntradayTimeframe(timeframe: Timeframe | undefined): timeframe is "15m" | "1h" | "4h" {
  return timeframe === "15m" || timeframe === "1h" || timeframe === "4h";
}

function replayCursorForEpisode(source: Candle[], episodeStartedAt: string) {
  const sorted = [...source].sort(
    (left, right) =>
      Date.parse(candleKnowledgeAt(left)) -
      Date.parse(candleKnowledgeAt(right)),
  );
  const prior = sorted.findLast(
    (candle) => Date.parse(candleKnowledgeAt(candle)) < Date.parse(episodeStartedAt),
  );
  return prior ? candleKnowledgeAt(prior) : new Date(Date.parse(episodeStartedAt) - 1).toISOString();
}

function replayHistoryStartsAfter(source: Candle[], cursor: string, episodeStartedAt?: string) {
  if (episodeStartedAt && Date.parse(cursor) === Date.parse(episodeStartedAt) && !source.some(candle => Date.parse(candleKnowledgeAt(candle)) <= Date.parse(cursor))) return true;
  const first = [...source].sort(
    (left, right) => Date.parse(left.time) - Date.parse(right.time),
  )[0];
  return Boolean(first && Date.parse(first.time) > Date.parse(cursor));
}

function aggregateVisibleCandles(
  source: Candle[],
  timeframe: Timeframe,
  market: string,
  sourceInterval: NativeIntradayInterval,
) {
  if (
    timeframe === "15m" ||
    timeframe === "1D" ||
    (timeframe === "1h" && sourceInterval === "1h")
  ) {
    return [...source].sort((left, right) => left.time.localeCompare(right.time));
  }
  return aggregateCandles(source, timeframe, {
    sourceInterval:
      timeframe === "1h" || timeframe === "4h" ? sourceInterval : "1D",
    market,
  });
}

const INTRADAY_BAR_MILLISECONDS: Record<NativeIntradayInterval, number> = {
  "15m": 15 * 60 * 1000,
  "1h": 60 * 60 * 1000,
};
const INTRADAY_PRE_ENTRY_CONTEXT_DAYS = 7;

function containingIntradayBarEnd(
  timestamp: string,
  interval: NativeIntradayInterval = "1h",
) {
  const milliseconds = Date.parse(timestamp);
  if (!Number.isFinite(milliseconds)) return timestamp;
  const barStart =
    Math.floor(milliseconds / INTRADAY_BAR_MILLISECONDS[interval]) *
    INTRADAY_BAR_MILLISECONDS[interval];
  return new Date(
    barStart + INTRADAY_BAR_MILLISECONDS[interval] - 1,
  ).toISOString();
}

function latestIso(values: string[], fallback: string) {
  return values.reduce(
    (latest, value) => (value > latest ? value : latest),
    fallback,
  );
}

function endOfIsoDate(value: string) {
  return `${value.slice(0, 10)}T23:59:59.999Z`;
}

function intradayContextStart(timestamp: string, market: string) {
  return marketCalendarDateOffset(
    timestamp,
    market,
    -INTRADAY_PRE_ENTRY_CONTEXT_DAYS,
  );
}

function episodeWindow(
  state: InstrumentMarketState,
  episode: TradeEpisode,
) {
  const market = episode.instrument.market;
  const lastExecutionAt = latestIso(
    episode.executions.map((execution) => execution.executedAt),
    episode.startedAt,
  );
  const holdingEnd = episode.endedAt ?? lastExecutionAt;
  const intradayInterval = state.intradayInterval;
  const dailyRange = requiredMarketDataRange(
    episode.startedAt,
    holdingEnd,
    { market: supportedMarket(market) },
  );
  // Seven calendar days normally provide roughly five completed sessions of
  // chart context without letting unrelated older episodes enable intraday.
  const intradayStart = intradayContextStart(episode.startedAt, market);
  const holdingEndTime = containingIntradayBarEnd(holdingEnd, intradayInterval);
  const holdingEndDate = marketTradingDate(holdingEnd, market);

  if (episode.status === "closed") {
    return {
      intradayStart,
      intradayEnd: holdingEndTime,
      intradayInterval,
      dailyStartDate: dailyRange.startDate,
      dailyEndDate: dailyRange.endDate,
    };
  }

  const completeIntradayCoverage = state.intradayCoverage.flatMap(
    (segment) => {
      if (segment.actualEnd) {
        return [containingIntradayBarEnd(segment.actualEnd, intradayInterval)];
      }
      return segment.status === "complete"
        ? [containingIntradayBarEnd(segment.requestedEnd, intradayInterval)]
        : [];
    },
  );
  const completeDailyCoverage = state.dailyCoverage
    .filter((segment) => segment.status === "complete")
    .map((segment) => segment.endDate);
  const end = latestIso(
    [
      ...state.intraday.map((candle) =>
        containingIntradayBarEnd(candle.timestamp, intradayInterval),
      ),
      ...completeIntradayCoverage,
      ...state.daily.map((candle) =>
        endOfIsoDate(candle.tradingDate),
      ),
      ...completeDailyCoverage.map(endOfIsoDate),
    ],
    holdingEndTime,
  );
  const endDate = latestIso(
    [
      ...state.intraday.map((candle) =>
        marketTradingDate(candle.timestamp, market),
      ),
      ...state.intradayCoverage.flatMap((segment) => {
        const coveredEnd =
          segment.actualEnd ??
          (segment.status === "complete"
            ? segment.requestedEnd
            : undefined);
        return coveredEnd
          ? [marketTradingDate(coveredEnd, market)]
          : [];
      }),
      ...state.daily.map((candle) => candle.tradingDate),
      ...completeDailyCoverage,
    ],
    holdingEndDate,
  );
  return {
    intradayStart,
    intradayEnd: end,
    intradayInterval,
    dailyStartDate: dailyRange.startDate,
    dailyEndDate: latestIso([dailyRange.endDate, endDate], dailyRange.endDate),
  };
}

function coverageOverlapsEpisode(
  segment: IntervalCoverageSegment,
  window: ReturnType<typeof episodeWindow>,
) {
  const start = segment.requestedStart;
  const end = containingIntradayBarEnd(
    segment.requestedEnd,
    window.intradayInterval,
  );
  return (
    start <= window.intradayEnd &&
    end >= window.intradayStart
  );
}

function resolveEpisodeTimeframeAvailability(
  state: InstrumentMarketState,
  episode: TradeEpisode | undefined,
) {
  if (!episode) {
    return resolveTimeframeAvailability({
      intradayCandles: state.intraday,
      dailyCandles: state.daily,
      intradayCoverage: state.intradayCoverage,
      intradayInterval: state.intradayInterval,
    });
  }
  const window = episodeWindow(state, episode);
  const intradayCandles = state.intraday.filter(
    (candle) =>
      candle.timestamp <= window.intradayEnd &&
      containingIntradayBarEnd(candle.timestamp, state.intradayInterval) >=
        window.intradayStart,
  );
  const dailyCandles = state.daily.filter(
    (candle) =>
      candle.tradingDate >= window.dailyStartDate &&
      candle.tradingDate <= window.dailyEndDate,
  );
  const intradayCoverage = state.intradayCoverage.filter((segment) =>
    coverageOverlapsEpisode(segment, window),
  );
  const availability = resolveTimeframeAvailability({
    intradayCandles,
    dailyCandles,
    intradayCoverage,
    intradayInterval: state.intradayInterval,
  });
  if (
    intradayCandles.length === 0 &&
    intradayCoverage.length === 0 &&
    state.intraday.length > 0
  ) {
    for (const timeframe of ["15m", "1h", "4h"] as const) {
      availability[timeframe] = {
        enabled: false,
        reason:
          state.intradayInterval === "1h"
            ? "该交易回合没有可用的 1 小时行情"
            : "该交易回合没有可用的 15 分钟行情",
      };
    }
  }
  const precisionRestriction = intradayReplayRestriction(episode);
  if (precisionRestriction) {
    for (const tf of ["15m", "1h", "4h"] as const) availability[tf] = { enabled: false, reason: precisionRestriction };
  }
  return availability;
}

function marketDataDetails(
  state: InstrumentMarketState,
  availability: TimeframeAvailability,
  job: MarketDataJob | undefined,
): MarketDataDetails[] {
  const { daily, intraday } = marketIntervalDisplayStatuses(state, job);
  const firstDaily = state.daily[0];
  const lastDaily = state.daily.at(-1);
  const firstIntraday = state.intraday[0];
  const lastIntraday = state.intraday.at(-1);
  return [
    {
      providerLabel: providerLabel(firstIntraday?.provider),
      nativeInterval: state.intradayInterval,
      coverageStart:
        firstIntraday?.timestamp ??
        state.intradayCoverage.find((segment) => segment.actualStart)
          ?.actualStart,
      coverageEnd:
        lastIntraday?.timestamp ??
        state.intradayCoverage.findLast((segment) => segment.actualEnd)
          ?.actualEnd,
      fetchedAt:
        lastIntraday?.fetchedAt ??
        state.intradayCoverage.findLast((segment) => segment.fetchedAt)
          ?.fetchedAt,
      status: intraday,
      limitationReason:
        state.intradayMessage ??
        (availability[state.intradayInterval].enabled
          ? undefined
          : availability[state.intradayInterval].reason),
      availableTimeframes: (
        ["15m", "1h", "4h"] as const
      ).filter((timeframe) => availability[timeframe].enabled),
    },
    {
      providerLabel: providerLabel(firstDaily?.provider),
      nativeInterval: "1D",
      coverageStart: firstDaily?.tradingDate,
      coverageEnd: lastDaily?.tradingDate,
      fetchedAt:
        lastDaily?.fetchedAt ??
        state.dailyCoverage.findLast((segment) => segment.fetchedAt)
          ?.fetchedAt,
      status: daily,
      limitationReason: state.dailyMessage,
      availableTimeframes: (["1D", "1W"] as const).filter(
        (timeframe) => availability[timeframe].enabled,
      ),
    },
  ];
}

function defaultReviewRecord(
  episodeId: string,
  instrumentId: string,
  thesis = "",
): EpisodeReviewRecord {
  return {
    version: 1,
    episodeId,
    instrumentId,
    updatedAt: new Date(0).toISOString(),
    plan: {
      thesis,
      expectedPath: "",
      invalidationCondition: "",
      targetRange: "",
      plannedRiskAmount: "",
      confidence: null,
    },
    review: {
      decisionQuality: null,
      executionQuality: null,
      riskManagement: "",
      psychology: "",
      reusableRule: "",
      completed: false,
    },
    confirmedTagIds: [],
  };
}

function sortedEpisodes(summary: InstrumentTradeSummary | undefined) {
  return summary
    ? buildTradeEpisodes(summary.executions).sort((left, right) =>
        right.startedAt.localeCompare(left.startedAt),
      )
    : [];
}

function episodeOptions(episodes: TradeEpisode[], reviews: Record<string, EpisodeReviewRecord>): EpisodeOption[] {
  const chronological = new Map(
    [...episodes]
      .sort((left, right) => left.startedAt.localeCompare(right.startedAt))
      .map((episode, index) => [episode.id, index + 1]),
  );
  return episodes.map((episode) => ({
    id: episode.id,
    label: `第 ${chronological.get(episode.id) ?? 1} 次交易${displayTradeNature(episode.executions[0]) === "simulation" ? ` · ${episode.accountLabel}` : ""}`,
    contextLabel: `${marketTradingDate(episode.startedAt, episode.instrument.market)} · ${episode.executions[0]?.accountLabel ?? "账户未记录"} · ${reviews[episode.id]?.review.completed ? "已复盘" : "待复盘"}`,
    startedAt: episode.startedAt,
    endedAt: episode.endedAt,
    status: episode.status,
  }));
}

async function fetchDemoFrame(
  mode: DemoReplayMode,
  cursor: string,
) {
  const params = new URLSearchParams({ cursor, mode });
  const response = await fetch(`/api/demo-replay?${params}`, {
    cache: "no-store",
  });
  if (!response.ok) throw new Error("replay request failed");
  return (await response.json()) as DemoReplayFrame;
}

const EMPTY_MARKET_DATA_REFRESH: GlobalMarketRefreshState =
  EMPTY_GLOBAL_MARKET_REFRESH;

type ActiveMarketRefreshRun = {
  key: string;
  controller: AbortController;
  promise: Promise<void>;
  snapshotIds: ReadonlySet<string>;
  globalRefresh: boolean;
  includeIntraday: boolean;
};

type MarketDataUpdateOptions = {
  executions?: TradeExecution[];
  refreshMetadata?: boolean;
  batch?: boolean;
  automaticImport?: boolean;
  /** Homepage quote retry only refreshes the current holding's daily data. */
  includeIntraday?: boolean;
  priority?: HomeMarketReadPriority;
};

type MarketHydrationInFlight = {
  key: string;
  runId: number;
};

type PendingImportedReplayRestore = {
  instrumentId: string;
  episodeId: string;
  generation: number;
  interactionGeneration: number;
  desiredTimeframe?: Timeframe;
  desiredCursor?: string;
  baselineTimeframe: Timeframe;
  baselineCursor: string;
  episodeStartedAt: string;
};

type MarketDataRefreshOutcome = {
  status: MarketDataSyncStatus;
  /** At least one interval failed and can be retried for this instrument. */
  retryable: boolean;
};

type MarketDataRefreshSnapshot = {
  state: InstrumentMarketState;
  sequence: number;
  job?: MarketDataJob;
};

function isHardMarketDataFailure(status: unknown) {
  return (
    status === "source-rate-limited" ||
    status === "source-forbidden" ||
    status === "source-unavailable" ||
    status === "invalid-response" ||
    status === "storage-error" ||
    status === "error" ||
    status === "needs-provider"
  );
}

/** Select an existing account before opening a quality check for an instrument.
 * Quality actions currently carry instrument ids only, so use the first
 * concrete imported account as the dialog's starting scope instead of the
 * empty id which would hide that account's executions and repair actions.
 */
export function defaultAccountIdForInstrument(
  instrumentId: string,
  executions: ReadonlyArray<TradeExecution>,
): string {
  return executions.find(
    execution =>
      execution.instrument.id === instrumentId &&
      execution.accountId.trim().length > 0,
  )?.accountId ?? "";
}

export function accountIdForQualityCheck(
  instrumentId: string,
  executions: ReadonlyArray<TradeExecution>,
  episodeAccountId?: string,
): string {
  const accountId = episodeAccountId?.trim();
  return accountId || defaultAccountIdForInstrument(instrumentId, executions);
}

function qualityModelSignature(model: TradingRoomQualityModel): string {
  return JSON.stringify(model);
}

type CashDataRequest = {
  nature: CashNature;
  simulationRunId: string | null;
  targetCurrency: "CNY" | "HKD";
  today: string;
  accountIds: readonly string[];
};

type CashDataResponse = {
  baselineState: CashBaselineState | CashBaselineStorageState;
  summary: CashSummary;
};

const CASH_SUMMARY_REFRESH_NOTICE = "已保存现金基准，摘要暂未刷新";

type CashSavedFact = { scopeKey: symbol };
type CashSummaryRefreshError = { scopeKey: symbol; message: string };

async function fetchCashData(client: CashClient, request: CashDataRequest): Promise<CashDataResponse> {
  const scope: CashScope = {
    nature: request.nature,
    simulationRunId: request.simulationRunId,
  };
  const accountId = request.accountIds.length === 1 ? request.accountIds[0] : undefined;
  const baselineFilter = {
    nature: request.nature,
    simulationRunId: request.simulationRunId,
    ...(accountId ? { accountId } : {}),
  } as const;
  const [baselineState, summary] = await Promise.all([
    client.readBaselines(baselineFilter),
    client.readSummary(scope, {
      accountIds: request.accountIds,
      targetCurrency: request.targetCurrency,
      today: request.today,
    }),
  ]);
  return { baselineState, summary };
}

export function TradeReviewWorkspace({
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
}: Props) {
  const [{ storageClient, ownsDecodedBootstrap }] = useState(() => ({
    storageClient: storageClientOverride ?? createSqliteHttpClient(),
    ownsDecodedBootstrap: storageClientOverride === undefined,
  }));
  const invalidateBootstrapRef = useRef<() => void>(() => {});
  const onScopeReadStart = useCallback(() => invalidateBootstrapRef.current(), []);
  const libraryDataScope = useLibraryDataScope(storageClient, homeLibraryEntry, onScopeReadStart);
  const [activeAliasLoader] = useState<ActiveAliasLoader>(() =>
    activeAliasLoaderOverride ?? (storageClientOverride ? async () => [] : createActiveAliasLoader()),
  );
  const cashClient = useMemo(() => createCashClient(), []);
  const marketDataRepository = useMemo(
    () => new ApiMarketDataRepository(storageClient),
    [storageClient],
  );
  const marketReadScheduler = useHomeMarketReadScheduler(marketDataRepository);
  const reviewRepository = useMemo(
    () => new ApiEpisodeReviewRepository(storageClient),
    [storageClient],
  );
  const suggestionRepository = useMemo(
    () => new ApiTagSuggestionRepository(storageClient),
    [storageClient],
  );
  const metadataRepository = useMemo(
    () => new ApiInstrumentMetadataRepository(storageClient),
    [storageClient],
  );

  const [storedInstruments, setStoredInstruments] = useState<StoredInstrument[]>([]);
  const [localizedMetadataFailures, setLocalizedMetadataFailures] = useState<ReadonlySet<string>>(() => new Set());
  const [mobileTradesOpen, setMobileTradesOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [dataTarget, setDataTarget] = useState<{ instrument: Instrument; accountId: string; cursor?: string; reveal?: () => boolean }>();
  const [layout, setLayout] = useState({ left: true, right: true });
  const [focusedChart, setFocusedChart] = useState(false);
  const revisionDeltaApplierRef = useRef<ReturnType<typeof createTradeRevisionDeltaApplier> | null>(null);
  if (revisionDeltaApplierRef.current === null) revisionDeltaApplierRef.current = createTradeRevisionDeltaApplier();
  const layoutBeforeFocus = useRef(layout);
  function toggleFocus() {
    if (focusedChart) setLayout(layoutBeforeFocus.current);
    else { layoutBeforeFocus.current = layout; setLayout({ left: false, right: false }); setDrawerOpen(false); setMobileTradesOpen(false); }
    setFocusedChart(!focusedChart);
  }
  const [stockDrawerOpen, setStockDrawerOpen] = useState(false);
  const stockDrawerRef = useModalFocus(() => setStockDrawerOpen(false), stockDrawerOpen);
  const tradingViewInputRef = useRef<HTMLInputElement>(null);
  const importFileRef = useRef<HTMLInputElement>(null);
  const importScreenshotRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const media = window.matchMedia?.("(min-width: 1060px)");
    if (!media) return;
    const closeOnDesktop = () => { if (media.matches) { setStockDrawerOpen(false); setMobileTradesOpen(false); } };
    media.addEventListener("change", closeOnDesktop);
    return () => media.removeEventListener("change", closeOnDesktop);
  }, []);
  const [homeActivityRange,setHomeActivityRange]=useState(homeLibraryEntry?{from:homeLibraryEntry.from,to:homeLibraryEntry.to}:null);
  const [sharedScope, setSharedScope] = useState<SharedScope>(() => homeLibraryEntry ? {
    ...DEFAULT_SHARED_SCOPE, reportCurrency: homeLibraryEntry.reportCurrency ?? "CNY", accountIds: homeLibraryEntry.accounts,
  } : DEFAULT_SHARED_SCOPE);
  const liveList = useLiveListLocation(formalSimulationEntry && !showDemo, sharedScope, homeActivityRange);
  const [libraryBrowseState, setLibraryBrowseState] = useState<TradeLibraryBrowseState | undefined>(() => {
    if (!homeLibraryEntry) return;
    return {
      ...fullLibraryBrowse(homeLibraryEntry),
      ...homeLibraryEntry.browse,
      scrollTop: liveList.position?.scrollTop ?? 0,
    };
  });
  const libraryBrowseByNature = useRef(new Map<SharedScope["nature"], TradeLibraryBrowseState>());
  const libraryFocusByNature = useRef(new Map<SharedScope["nature"], string>(
    liveList.position?.focus ? [["live", liveList.position.focus]] : [],
  ));
  const [librarySourceSnapshot, setLibrarySourceSnapshot] = useState<RoomPendingSourceSnapshot | null>(null);
  const [dashboardRestoreContext, setDashboardRestoreContext] = useState<RoomPendingSourceSnapshot | null>(null);
  const [sharedScopeRestored, setSharedScopeRestored] = useState(false);
  const sharedScopeRef = useRef(sharedScope);
  const sharedScopeChangeGeneration = useRef(0);
  const sharedScopeInitialized = useRef(false);
  const sharedScopeByNature = useRef(new Map<SharedScope["nature"], SharedScope>());
  const sharedScopeRequestGeneration = useRef(0);
  const focusInteractionGeneration = useRef(0);
  const [libraryFocusRestoreOverride, setLibraryFocusRestoreOverride] = useState<string | null | undefined>(undefined);
  const [libraryFocusReturnTrigger, setLibraryFocusReturnTrigger] = useState<Element | null>(null);
  useEffect(() => {
    const markInteraction = () => { focusInteractionGeneration.current += 1; };
    document.addEventListener("focusin", markInteraction, true);
    document.addEventListener("pointerdown", markInteraction, true);
    document.addEventListener("keydown", markInteraction, true);
    return () => {
      document.removeEventListener("focusin", markInteraction, true);
      document.removeEventListener("pointerdown", markInteraction, true);
      document.removeEventListener("keydown", markInteraction, true);
    };
  }, []);
  const [aliasRecoveryState, setAliasRecoveryState] = useState<"loading" | "ready" | "error">("loading");
  const [aliasRecoveryError, setAliasRecoveryError] = useState<string | null>(null);
  const [aliasRecoveryAttempt, setAliasRecoveryAttempt] = useState(0);
  useEffect(() => {
    if (!sharedScopeRestored) return;
    try {
      writeCanonicalSharedScope(window.localStorage, sharedScope);
    } catch {
      // A disabled browser store must not affect the hydrated SQLite ledger.
    }
  }, [sharedScope, sharedScopeRestored]);
  const [reviewQueueIds, setReviewQueueIds] = useState<string[]>();
  const [navigationNotice, setNavigationNotice] = useState<string | null>(null);
  const [qualityModel, setQualityModel] = useState<TradingRoomQualityModel | null>(null);
  const updateQualityModel = useCallback((next: TradingRoomQualityModel) => {
    setQualityModel(current => current && qualityModelSignature(current) === qualityModelSignature(next)
      ? current
      : next);
  }, []);
  const initialWorkspaceView: WorkspaceView = initialView === "insights"
    ? "insights"
    : initialView === "data" || initialView === "settings"
      ? "data"
      : homeLibraryEntry ? "library" : showDemo ? "review" : "dashboard";
  const initialDataTab: DataTab = initialView === "settings" ? "settings" : "import";
  const [activeView, setActiveViewState] = useState<WorkspaceView>(initialWorkspaceView);
  // A homepage deep link opens the real library, not the hidden legacy dashboard.
  // Retain each panel after its first visit so its drafts and local state survive.
  const [dashboardOpened, setDashboardOpened] = useState(!showDemo && !homeLibraryEntry);
  const [dataOpened, setDataOpened] = useState(!homeLibraryEntry || initialWorkspaceView === "data");
  const recallLeaveGuardRef = useRef<(() => Promise<boolean>) | null>(null);
  const dataCheckAliveRef = useRef(false);
  useEffect(() => { dataCheckAliveRef.current = true; return () => { dataCheckAliveRef.current = false; }; }, []);
  const fullDataRevealHandlerRef = useRef<((episodeId: string) => boolean) | null>(null);
  const registerFullDataRevealHandler = useCallback((handler: (episodeId: string) => boolean) => {
    fullDataRevealHandlerRef.current = handler;
    return () => { if (fullDataRevealHandlerRef.current === handler) fullDataRevealHandlerRef.current = null; };
  }, []);
  const navigationAttemptRef = useRef(0);
  const [dataTab, setDataTab] = useState<DataTab>(initialDataTab);
  const liveRevision = useRef<string | undefined>(undefined);
  type NavigationRead = { current: () => boolean; canLeave: () => Promise<boolean> };
  const reloadForNavigation = useRef<((read: NavigationRead) => Promise<boolean | undefined>) | undefined>(undefined);
  const registerRecallLeaveGuard = useCallback((guard: (() => Promise<boolean>) | null) => {
    recallLeaveGuardRef.current = guard;
  }, []);
  function commitActiveView(next: WorkspaceView, nextDataTab?: DataTab) {
    if (next === "dashboard") setDashboardOpened(true);
    if (next === "data") {
      setDataOpened(true);
      if (nextDataTab) setDataTab(nextDataTab);
    }
    if (next === "insights") {
      const position = marketReturn.current;
      setResumeMarket(activeView === "review" && reviewReturnView === "insights" && position?.scope === insightScope ? position.view : null);
    }
    setActiveViewState(next);
  }
  function setActiveView(next: WorkspaceView, nextDataTab?: DataTab, fullDataReady = false) {
    const attempt = ++navigationAttemptRef.current;
    if (directoryPage && next !== "library" && !fullDataReady) {
      void requireAuthoritative().then(() => {
        if (attempt === navigationAttemptRef.current) setActiveView(next, nextDataTab, true);
      }).catch(() => undefined);
      return;
    }
    if (!fullDataReady && libraryDataScope.isScoped && next !== "library" && next !== "review") {
      void libraryDataScope.ensureFull().then(() => { if (attempt === navigationAttemptRef.current) setActiveView(next, nextDataTab, true); }).catch(() => undefined);
      return;
    }
    if (activeView === "library" && next !== "library") {
      const snapshot = libraryBrowseByNature.current.get(sharedScopeRef.current.nature);
      if (snapshot) setLibraryBrowseState(snapshot);
    }
    if (activeView === "review" && next !== "review") {
      invalidatePendingImportedReplayRestore();
    }
    if (activeView !== "review" || next === "review" || !recallLeaveGuardRef.current) {
      commitActiveView(next, nextDataTab);
      return;
    }
    void recallLeaveGuardRef.current().then(allowed => {
      if (allowed && attempt === navigationAttemptRef.current) {
        commitActiveView(next, nextDataTab);
      }
    }).catch(() => setNavigationNotice("复盘尚未保存，请重试保存后再离开。"));
  }
  useEffect(() => {
    if (formalSimulationEntry && !showDemo) syncFormalWorkspaceViewUrl(activeView, dataTab);
  }, [activeView, dataTab, formalSimulationEntry, showDemo]);
  const [reviewReturnView, setReviewReturnView] = useState<ReviewReturnView>(
    showDemo ? "library" : "dashboard",
  );
  const workspaceRoot = useRef<HTMLElement>(null);
  const notificationOrigin = useRef<ReviewReturnView | null>(null);
  useLayoutEffect(() => {
    if (activeView === "review") return;
    const origin = notificationOrigin.current;
    notificationOrigin.current = null;
    // Wait for a successful leave, and respect focus moved by the user.
    if (origin === activeView && document.activeElement === document.body) {
      workspaceRoot.current?.querySelector<HTMLButtonElement>("[data-notification-trigger]")?.focus({ preventScroll: true });
    }
  }, [activeView]);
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
  const [timeframe, setTimeframe] = useState<Timeframe>("1D");
  const [legacyTimeframe, setLegacyTimeframe] = useState<"1D" | "1W">("1D");
  const [historyMode, setHistoryMode] = useState<"history" | "replay">("history");
  const [frame, setFrame] = useState(initialFrame);
  const [playing, setPlaying] = useState(false);
  const [stepping, setStepping] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [replayError, setReplayError] = useState<string | null>(null);
  const [speed, setSpeed] = useState(700);
  const [activeTool, setActiveTool] = useState<DrawingTool>("cursor");
  const [drawingHistory, setDrawingHistory] = useState<DrawingHistory>(
    () => createDrawingHistory(),
  );
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(
    null,
  );
  const [layersOpen, setLayersOpen] = useState(false);
  const [activePanelTab, setActivePanelTab] = useState<"stats" | "notes">(
    "stats",
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [importManagementOpen, setImportManagementOpen] = useState(false);
  const [settings, setSettings] = useState<ChartSettings>(
    DEFAULT_CHART_SETTINGS,
  );
  const [importedExecutions, setImportedExecutions] = useState<
    TradeExecution[]
  >([]);
  const [selectedInstrumentId, setSelectedInstrumentId] = useState(
    showDemo ? "demo" : "",
  );
  const [selectedEpisodeId, setSelectedEpisodeId] = useState(REVIEW_ID);
  const currentSelectionRef = useRef({ instrumentId: selectedInstrumentId, episodeId: selectedEpisodeId });
  currentSelectionRef.current = { instrumentId: selectedInstrumentId, episodeId: selectedEpisodeId };
  const [locateRequest, setLocateRequest] = useState<ReviewChartLocateRequest>();
  const [importedCursor, setImportedCursor] = useState(initialFrame.cursor);
  const supplementScopeRef = useRef<SupplementScope | null>(null);
  const [supplementScope, setSupplementScope] = useState<SupplementScope | null>(null);
  const [supplementExcluded, setSupplementExcluded] = useState(0);
  const supplementSaving = useRef(false);
  const supplementRequestRef = useRef<TradeRevisionRequest | null>(null);
  const [savingSupplement, setSavingSupplement] = useState(false);
  const screenshotExcludedRef = useRef(0);
  function clearSupplement() { supplementRequestRef.current = null; supplementScopeRef.current = null; setSupplementScope(null); setSupplementExcluded(0); }
  const [pendingImport, setPendingImport] = useState<ImportPreview | null>(
    null,
  );
  const [pendingTradingViewFile, setPendingTradingViewFile] =
    useState<File | null>(null);
  const [pendingParsedImport, setPendingParsedImport] =
    useState<StatementParseResult | null>(null);
  const [monthlyReview, setMonthlyReview] = useState<{ file: File; parsed: StatementParseResult } | null>(null);
  const [monthlyConflictDecisions, setMonthlyConflictDecisions] = useState<ReadonlyMap<string, ReconciliationDecision>>(new Map());
  const importFileQueue = useRef<File[]>([]);
  const [pendingEnrichedImport, setPendingEnrichedImport] =
    useState<EnrichedImportResult | null>(null);
  const [pendingImportOriginalExecutions, setPendingImportOriginalExecutions] =
    useState<TradeExecution[] | null>(null);
  const [pendingImportMergeBase, setPendingImportMergeBase] =
    useState<TradeExecution[] | null>(null);
  const [pendingScreenshotDecisions, setPendingScreenshotDecisions] =
    useState<ReadonlyMap<string, ReconciliationDecision> | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importHistory, setImportHistory] = useState<ImportHistoryEntry[]>(
    [],
  );
  const [showImportHistory, setShowImportHistory] = useState(false);
  // A projection belongs to one verified bootstrap, never to the full candle cache.
  const [directoryPage, setDirectoryPage] = useState<LiveDirectoryBootstrap>();
  // A remount, including returning from a detail or another view, must never
  // put an interactive workspace back into the initial loading state.
  const directoryMounted = useRef(false);
  const claimDirectoryMount = useCallback(() => {
    if (directoryMounted.current) return false;
    directoryMounted.current = true;
    return isDefaultDirectoryLocation();
  }, []);
  const [quoteOwner, setQuoteOwner] = useState<RecallEvidencePublication>();
  const [quoteBatch, setQuoteBatch] = useState<{
    owner: RecallEvidencePublication | LiveDirectoryBootstrap;
    day: string;
    values: ReadonlyMap<string, MarketProjection>;
    retryIds: readonly string[];
    initial?: { at: Date; signal: AbortSignal };
  }>();
  // Later batches copy the map and replace its day. Keep the actual seed and
  // its original day only for the directory that committed it.
  const acceptedInitial = useRef<typeof quoteBatch>(undefined);
  useLayoutEffect(() => {
    if (acceptedInitial.current?.owner !== directoryPage) acceptedInitial.current = undefined;
    if (!directoryPage || quoteBatch?.owner !== directoryPage || !quoteBatch.initial) return;
    // A transition may have yielded across a market close. All session and
    // calendar boundaries are on whole seconds. Recheck before first paint.
    const { at, signal } = quoteBatch.initial;
    const now = new Date();
    if (!signal.aborted && (Math.floor(at.getTime() / 1000) === Math.floor(now.getTime() / 1000) ||
        initialHoldingBatch(directoryPage, now))) {
      acceptedInitial.current = quoteBatch;
      return;
    }
    acceptedInitial.current = undefined;
    // Only a cancelled or expired first commit needs synchronous correction.
    // Waiting for a passive effect would paint a quote outside its session.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setQuoteBatch(current => current === quoteBatch ? undefined : current);
  }, [directoryPage, quoteBatch]);
  const [detailDailyId, setDetailDailyId] = useState<string>();
  const [marketStates, setMarketStates] = useState<
    Record<string, InstrumentMarketState>
  >({});
  const [marketDataJobs, setMarketDataJobs] = useState<
    Record<string, MarketDataJob>
  >({});
  const [marketDataRefresh, setMarketDataRefresh] =
    useState<GlobalMarketRefreshState>(EMPTY_MARKET_DATA_REFRESH);
  const [failedMarketDataIds, setFailedMarketDataIds] = useState<string[]>([]);
  const [hydratedMarketIds, setHydratedMarketIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [marketIntradayReadyKeys, setMarketIntradayReadyKeys] = useState<Record<string, string>>({});
  const [episodeReviews, setEpisodeReviews] = useState<
    Record<string, EpisodeReviewRecord>
  >({});
  const [recallSummariesByEpisode, setRecallSummariesByEpisode] = useState<Record<string, RecallReviewSummary>>({});
  const recallSaveSequence = useRef(0);
  const recallSavedEpisodes = useRef<Record<string, number>>({});
  const recallSummariesRequested = useRef(false);
  const handleRecallSaved = useCallback((document: RecallDocument) => {
    const summary = summarizeRecallDocument(document);
    recallSavedEpisodes.current[summary.episodeId] = ++recallSaveSequence.current;
    setRecallSummariesByEpisode(current => ({ ...current, [summary.episodeId]: summary }));
  }, []);
  const [reviewsHydrated, setReviewsHydrated] = useState(false);
  const [suggestionDecisions, setSuggestionDecisions] = useState<
    TagSuggestionRecord[]
  >([]);
  const [suggestionsHydrated, setSuggestionsHydrated] = useState(false);
  const [libraryTarget, setLibraryTarget] =
    useState<TradeLibraryTarget>();
  const [importing, setImporting] = useState(false);
  const [importPhase, setImportPhase] = useState<ImportPhase>("idle");
  const [savingImport, setSavingImport] = useState(false);
  const [retryingUnresolved, setRetryingUnresolved] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [storageState, setStorageState] = useState<
    "loading" | "migration" | "ready" | "error" | "read-retry" | "account-error" | "account-retry"
  >("loading");
  useEffect(() => {
    if (libraryDataScope.isScoped || storageState !== "ready" || (activeView !== "dashboard" && recallSummariesRequested.current)) return;
    recallSummariesRequested.current = true;
    let cancelled = false;
    const requestedAtSequence = recallSaveSequence.current;
    void fetchRecallReviewSummaries().then(summaries => {
      if (cancelled) return;
      setRecallSummariesByEpisode(current => {
        const next = { ...current };
        for (const summary of summaries) {
          // A slow response must not replace a document just saved in this session.
          if ((recallSavedEpisodes.current[summary.episodeId] ?? 0) > requestedAtSequence) continue;
          const previous = current[summary.episodeId];
          if (!previous || Date.parse(summary.updatedAt) > Date.parse(previous.updatedAt)) next[summary.episodeId] = summary;
        }
        return next;
      });
    }).catch(() => {
      // Summaries enhance the homepage; outages retain the last confirmed state.
    });
    return () => { cancelled = true; };
  }, [activeView, storageState, libraryDataScope.isScoped]);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [bootstrapAttempt, setBootstrapAttempt] = useState<object>({});
  const [marketReadAttempt, setMarketReadAttempt] = useState(0);
  const [evidencePublication, setEvidencePublication] = useState<RecallEvidencePublication>();
  const evidencePublicationRef = useRef<RecallEvidencePublication | undefined>(undefined);
  // During the first concurrent render the loading screen is still committed.
  // Only its successor may install write authority and the matching raw snapshot.
  const initialOwner = useRef<{
    publication: RecallEvidencePublication;
    install: () => void;
  } | undefined>(undefined);
  useLayoutEffect(() => {
    const owner = initialOwner.current;
    if (!owner || owner.publication !== evidencePublication || storageState !== "ready") return;
    initialOwner.current = undefined;
    owner.install();
  }, [evidencePublication, storageState]);
  const retainedDisplayRef = useRef<{ display: RecallDisplaySnapshot; executions: TradeExecution[]; scopeGeneration: number; rawGeneration: number; reloadKey: typeof libraryDataScope.reloadKey } | undefined>(undefined);
  const revisionDisplayOwner = useRef<{ display: NonNullable<typeof retainedDisplayRef.current>; fromEffect: object; toAttempt?: object; claimed: boolean } | undefined>(undefined);
  const currentBootstrapEffect = useRef<object | undefined>(undefined);
  const currentDisplayReloadKey = useRef(libraryDataScope.reloadKey); currentDisplayReloadKey.current = libraryDataScope.reloadKey;
  const [, renderDisplayClear] = useState(0);
  const bootstrapGeneration = useRef(0);
  const bootstrapController = useRef<AbortController | null>(null);
  invalidateBootstrapRef.current = () => {
    retainedDisplayRef.current = undefined;
    revisionDisplayOwner.current = undefined;
    bootstrapGeneration.current += 1;
    bootstrapController.current?.abort();
    evidencePublicationRef.current?.revoke();
    evidencePublicationRef.current = undefined;
    setEvidencePublication(undefined);
  };
  const pendingMigrationReloads = useRef<Array<{ resolve: () => void; reject: (error: unknown) => void }>>([]);
  const reloadOwnerMounted = useRef(true);
  useEffect(() => {
    reloadOwnerMounted.current = true;
    return () => {
      reloadOwnerMounted.current = false; revisionDisplayOwner.current = undefined; retainedDisplayRef.current = undefined;
      for (const request of pendingMigrationReloads.current.splice(0)) request.reject(new DOMException("Cancelled", "AbortError"));
    };
  }, []);
  const startRevisionAwareReload = useCallback((owner?: NonNullable<typeof revisionDisplayOwner.current>) => new Promise<void>((resolve, reject) => {
    if (!reloadOwnerMounted.current) {
      reject(new DOMException("Cancelled", "AbortError"));
      return;
    }
    const retained = owner && revisionDisplayOwner.current === owner && retainedDisplayRef.current === owner.display && owner.display.executions === currentExecutionSnapshot() && owner.display.scopeGeneration === sharedScopeChangeGeneration.current && owner.display.rawGeneration === rawGenerationRef.current && owner.display.reloadKey === currentDisplayReloadKey.current ? owner : undefined;
    invalidateBootstrapRef.current();
    const attempt = {};
    if (retained) { retained.toAttempt = attempt; revisionDisplayOwner.current = retained; retainedDisplayRef.current = retained.display; }
    pendingMigrationReloads.current.push({ resolve, reject });
    setBootstrapAttempt(attempt);
  }), []);
  const reloadAfterMigrationCommit = useCallback(() => startRevisionAwareReload(), [startRevisionAwareReload]);
  // A directory has no authority to write. Consume a deferred action only
  // after React has committed the full publication, never in the fetch handler.
  type Upgrade = { promise: Promise<void>; resolve(): void; reject(reason: unknown): void };
  const directoryUpgrade = useRef<Upgrade | null>(null);
  const requireAuthoritative = useCallback(() => {
    if (!directoryPage) return libraryDataScope.ensureFull();
    if (directoryUpgrade.current) return directoryUpgrade.current.promise;
    const request = Promise.withResolvers<void>();
    directoryUpgrade.current = request;
    void startRevisionAwareReload().catch(error => {
      if (directoryUpgrade.current === request) {
        directoryUpgrade.current = null;
        request.reject(error);
        setNavigationNotice("完整交易读取失败，请重试。");
      }
    });
    return request.promise;
  }, [directoryPage, libraryDataScope.ensureFull, startRevisionAwareReload]);
  useEffect(() => () => {
    directoryUpgrade.current?.reject(new DOMException("Cancelled", "AbortError"));
    directoryUpgrade.current = null;
  }, []);
  const [reviewStates, setReviewStates] = useState<
    Record<string, EpisodeReviewState>
  >({});
  const drawingDraftsRef = useRef<Record<string, EpisodeReviewState>>({});
  const drawingSaveQueuesRef = useRef<Record<string, Promise<void>>>({});
  const drawingSaveSequencesRef = useRef<Record<string, number>>({});
  const drawingSaveErrorsRef = useRef<Record<string, string>>({});
  const drawingEpisodeRef = useRef<string | undefined>(
    showDemo ? REVIEW_ID : undefined,
  );
  const [drawingSaveErrors, setDrawingSaveErrors] = useState<Record<string, string>>({});
  const [drawingSavePending, setDrawingSavePending] = useState<Record<string, boolean>>({});
  const replayRequestSequence = useRef(0);
  const importRequestSequence = useRef(0);
  const importedExecutionsRef = useRef<TradeExecution[] | null>(null);
  const marketDataRequestSequences = useRef<Record<string, number>>({});
  const metadataRefreshes = useRef<Record<string, Promise<ResolvedInstrument | undefined>>>({});
  const localizedHydrationAttempted = useRef(new Set<string>());
  const localizedHydrationQueue = useRef<LocalizedMetadataHydrationQueue | null>(null);
  if (!localizedHydrationQueue.current) {
    localizedHydrationQueue.current = new LocalizedMetadataHydrationQueue(localizedHydrationAttempted.current);
  }
  const marketDataJobsRef = useRef<Record<string, MarketDataJob>>({});
  const marketDataAbortControllers = useRef<
    Record<string, AbortController>
  >({});
  const refreshCancellation = useRef(new RefreshCancellationService());
  const activeMarketRefreshRuns = useRef(new Map<string, ActiveMarketRefreshRun>());
  const marketHydrationKeys = useRef(new Map<string, string>());
  const marketHydrationInFlight = useRef(new Map<string, MarketHydrationInFlight>());
  const marketHydrationRunSequence = useRef(0);
  const marketIntradayKeys = useRef(new Map<string, string>());
  const marketIntradayInFlight = useRef(new Map<string, MarketHydrationInFlight>());
  const marketIntradayRunSequence = useRef(0);
  const importedReplaySelectionGeneration = useRef(0);
  const importedReplayInteractionGeneration = useRef(0);
  const pendingImportedReplayRestore = useRef<PendingImportedReplayRestore | undefined>(undefined);
  const tagSuggestionCacheRef = useRef<TagSuggestionCache | undefined>(undefined);
  const [suggestionGeneratedAt] = useState(() => new Date().toISOString());
  const libraryTargetSequence = useRef(0);

  const rawExecutionsRef = useRef<TradeExecution[] | null>(null);
  const rawGenerationRef = useRef(0);
  function currentExecutionSnapshot() {
    return importedExecutionsRef.current ?? [];
  }

  const screenshotImport = useScreenshotImport({
    currentExecutions: currentExecutionSnapshot,
    onPrepared: prepareScreenshotImport,
    transformRecords: records => {
      const filtered = supplementScopeRef.current ? scopedRecords(records, supplementScopeRef.current) : records;
      screenshotExcludedRef.current = records.length - filtered.length; return filtered;
    },
    dependencies: screenshotImportDependencies,
  });
  const instrumentSummaryCacheRef = useRef<InstrumentSummaryCache | undefined>(undefined);
  const currentPublication = evidencePublication?.effectiveExecutions === importedExecutions ? evidencePublication : undefined;
  const retained = retainedDisplayRef.current;
  const currentDisplay = currentPublication?.displaySnapshot ?? (retained && retained.executions === importedExecutions && retained.scopeGeneration === sharedScopeChangeGeneration.current && retained.rawGeneration === rawGenerationRef.current && retained.reloadKey === libraryDataScope.reloadKey ? retained.display : undefined);
  const rawImportedResult = useMemo(
    () => currentDisplay ? undefined : buildCachedInstrumentSummaries(instrumentSummaryCacheRef.current, importedExecutions),
    [currentDisplay, importedExecutions],
  );
  useEffect(() => { if (rawImportedResult) instrumentSummaryCacheRef.current = rawImportedResult.cache; }, [rawImportedResult]);
  const rawImportedInstruments = currentDisplay?.summaries ?? rawImportedResult!.summaries;
  // Metadata overlays can update an execution's display name without changing
  // the market-data range. Keep that update out of the inventory hydration
  // dependency so one rename cannot restart reads for every instrument.
  const rawImportedInstrumentHydrationKey = useMemo(
    () => rawImportedInstruments
      .map((summary) => `${summary.instrument.id}:${summary.tradeCount}:${summary.firstTradeAt}:${summary.lastTradeAt}`)
      .join("|"),
    [rawImportedInstruments],
  );
  const instrumentHoldingCacheRef = useRef<InstrumentHoldingCache | undefined>(undefined);
  const holdingResult = useMemo(
    () => buildCachedHoldingIds(instrumentHoldingCacheRef.current, rawImportedInstruments),
    [rawImportedInstruments],
  );
  useEffect(() => { instrumentHoldingCacheRef.current = holdingResult.cache; }, [holdingResult.cache]);
  const currentHoldingInstrumentIds = holdingResult.ids;
  function currentMarketEpisodes(summary: InstrumentTradeSummary) {
    const item = holdingResult.cache.get(summary.instrument.id);
    return currentDisplay && item?.summary === summary
      ? { rawEpisodes: item.episodes, openHint: item.open }
      : {};
  }
  const trustedMarketEpisodes = useEffectEvent(currentMarketEpisodes);
  const instrumentOverlayCacheRef = useRef<InstrumentOverlayCache | undefined>(undefined);
  const importedResult = useMemo(
    () => buildCachedInstrumentOverlay(instrumentOverlayCacheRef.current, rawImportedInstruments, storedInstruments),
    [rawImportedInstruments, storedInstruments],
  );
  useEffect(() => { instrumentOverlayCacheRef.current = importedResult.cache; }, [importedResult.cache]);
  const importedInstruments = importedResult.summaries;
  const instrumentMetadata = useMemo<TradingRoomMetadataInput>(() => {
    const metadata = new Map<string, TradingRoomInstrumentMetadata>();
    for (const storedInstrument of storedInstruments) {
      const resolved = storedInstrument.metadata;
      if (!resolved) continue;
      metadata.set(storedInstrument.id, {
        market: resolved.market,
        symbol: resolved.symbol,
        assetType: resolved.assetType,
      });
    }
    return metadata;
  }, [storedInstruments]);
  const selectedRawImportedInstrument = rawImportedInstruments.find(
    (item) => item.instrument.id === selectedInstrumentId,
  );
  const selectedImportedInstrument = importedInstruments.find(
    (item) => item.instrument.id === selectedInstrumentId,
  );
  const episodes = useMemo(
    () => currentDisplay && selectedInstrumentId ? currentDisplay.episodesForInstrument(selectedInstrumentId) : sortedEpisodes(selectedImportedInstrument),
    [currentDisplay, selectedInstrumentId, selectedImportedInstrument],
  );
  const selectedEpisode = selectedEpisodeId
    ? episodes.find((episode) => episode.id === selectedEpisodeId)
    : episodes[0];
  const selectedReplayIdentity = `${selectedRawImportedInstrument?.instrument.id ?? ""}:${selectedEpisode?.id ?? ""}`;
  useEffect(() => {
    importedReplaySelectionGeneration.current += 1;
    pendingImportedReplayRestore.current = undefined;
  }, [selectedReplayIdentity]);
  const selectedImportedInstrumentId = selectedImportedInstrument?.instrument.id;
  const selectedImportedInstrumentMarket = selectedImportedInstrument?.instrument.market;
  const hasSelectedImportedInstrument = Boolean(selectedImportedInstrument);
  const selectedMarketState = useMemo(
    () =>
      selectedImportedInstrumentId !== undefined
        ? marketStates[selectedImportedInstrumentId] ??
          emptyMarketState()
        : emptyMarketState("complete"),
    [marketStates, selectedImportedInstrumentId],
  );
  const selectedMarketHydrationKey = selectedRawImportedInstrument
    ? `${selectedRawImportedInstrument.instrument.id}:${selectedRawImportedInstrument.tradeCount}:${selectedRawImportedInstrument.firstTradeAt}:${selectedRawImportedInstrument.lastTradeAt}`
    : undefined;
  const selectedIntradayReady = Boolean(
    selectedRawImportedInstrument &&
      selectedMarketHydrationKey &&
      marketIntradayReadyKeys[selectedRawImportedInstrument.instrument.id] === selectedMarketHydrationKey &&
      marketIntradayKeys.current.get(selectedRawImportedInstrument.instrument.id) === selectedMarketHydrationKey,
  );
  const importedAvailability = useMemo(
    () =>
      resolveEpisodeTimeframeAvailability(
        selectedMarketState,
        selectedEpisode,
      ),
    [selectedEpisode, selectedMarketState],
  );
  const selectedDailySource = useMemo(
    () => hasSelectedImportedInstrument ? selectedMarketState.daily.map(dailyRecordToKnowledgeCandle) : [],
    [hasSelectedImportedInstrument, selectedMarketState.daily],
  );
  const selectedIntradaySource = useMemo(
    () => hasSelectedImportedInstrument ? selectedMarketState.intraday.map(intervalRecordToCandle) : [],
    [hasSelectedImportedInstrument, selectedMarketState.intraday],
  );
  const importedSourceCandles = useMemo(
    () => !hasSelectedImportedInstrument || (timeframe === "15m" && selectedMarketState.intradayInterval !== "15m")
      ? [] : isIntradayTimeframe(timeframe) ? selectedIntradaySource : selectedDailySource,
    [hasSelectedImportedInstrument, timeframe, isIntradayTimeframe(timeframe) ? selectedIntradaySource : selectedDailySource, timeframe === "15m" ? selectedMarketState.intradayInterval : undefined],
  );
  const importedTimelineCandles = useMemo(
    () =>
      hasSelectedImportedInstrument && selectedImportedInstrumentMarket !== undefined
        ? aggregateVisibleCandles(
            importedSourceCandles,
          timeframe,
          selectedImportedInstrumentMarket,
          selectedMarketState.intradayInterval,
        )
        : [],
    [
      importedSourceCandles,
      hasSelectedImportedInstrument,
      selectedImportedInstrumentMarket,
      selectedMarketState.intradayInterval,
      timeframe,
    ],
  );
  const recallIntradayCandles = useMemo<Partial<Record<Timeframe, Candle[]>>>(
    () => {
      if (!hasSelectedImportedInstrument || selectedImportedInstrumentMarket === undefined) return {};
      return Object.fromEntries(
        (["15m", "1h", "4h"] as Timeframe[]).map((nextTimeframe) => [
          nextTimeframe,
          aggregateVisibleCandles(
            nextTimeframe === "15m" && selectedMarketState.intradayInterval !== "15m" ? [] : selectedIntradaySource,
            nextTimeframe,
            selectedImportedInstrumentMarket,
            selectedMarketState.intradayInterval,
          ),
        ]),
      );
    },
    [hasSelectedImportedInstrument, selectedImportedInstrumentMarket, selectedIntradaySource, selectedMarketState.intradayInterval],
  );
  const recallDailyCandles = useMemo<Partial<Record<Timeframe, Candle[]>>>(
    () => {
      if (!hasSelectedImportedInstrument || selectedImportedInstrumentMarket === undefined) return {};
      return Object.fromEntries(
        (["1D", "1W"] as Timeframe[]).map((nextTimeframe) => [
          nextTimeframe,
          aggregateVisibleCandles(
            selectedDailySource,
            nextTimeframe,
            selectedImportedInstrumentMarket,
            selectedMarketState.intradayInterval,
          ),
        ]),
      );
    },
    [hasSelectedImportedInstrument, selectedImportedInstrumentMarket, selectedDailySource],
  );
  const recallCandlesByTimeframe = useMemo<Partial<Record<Timeframe, Candle[]>>>(
    () => ({ ...recallIntradayCandles, ...recallDailyCandles }),
    [recallIntradayCandles, recallDailyCandles],
  );
  const effectiveImportedCursor = importedCursor;
  const selectedReplayExecutions = selectedEpisode?.executions;
  const activeCursor = useMemo(
    () => hasSelectedImportedInstrument
      ? historyMode === "history"
        ? latestImportedHistoryCursor(effectiveImportedCursor, importedTimelineCandles, selectedReplayExecutions ?? [])
        : effectiveImportedCursor
      : frame.cursor,
    [hasSelectedImportedInstrument, historyMode, effectiveImportedCursor, importedTimelineCandles, selectedReplayExecutions, frame.cursor],
  );
  const currentDataCursorRef = useRef(activeCursor);
  currentDataCursorRef.current = activeCursor;
  const importedReplay = useMemo(() => createImportedReplay({
    candles: importedTimelineCandles,
    executions: selectedReplayExecutions ?? [],
    storedCursor: effectiveImportedCursor,
  }), [importedTimelineCandles, selectedReplayExecutions, effectiveImportedCursor]);
  const importedCanGoBack = importedTimelineCandles.some(
    (candle) => candleKnowledgeAt(candle) < activeCursor,
  );
  const importedCanGoForward = importedTimelineCandles.some(
    (candle) => candleKnowledgeAt(candle) > activeCursor,
  );
  const importedCanGoToNextExecution = Boolean(
    selectedEpisode?.executions.some(
      (execution) => execution.executedAt > activeCursor,
    ),
  );

  const demoChartCandles = useMemo(
    () => aggregateCandles(frame.candles15m, timeframe),
    [frame.candles15m, timeframe],
  );
  // The sidebar also consumes the demo snapshot while an imported chart is open.
  const demoSnapshot = useMemo(() => createReplaySnapshot({
    candles: demoChartCandles, executions: frame.executions, cursor: frame.cursor,
  }), [demoChartCandles, frame.executions, frame.cursor]);
  const legacyChartData = useMemo(() => selectedImportedInstrument ? null : {
    snapshot: demoSnapshot,
    positionEvents: [...new Map(demoSnapshot.executions.flatMap(execution => execution.source.positionEvents ?? []).map(event => [event.id, event])).values()],
  }, [selectedImportedInstrument, demoSnapshot]);
  const activeEpisodeId = selectedImportedInstrument
    ? selectedEpisode?.id ?? selectedEpisodeId
    : REVIEW_ID;
  const activeDrawingSaveError = drawingSaveErrors[activeEpisodeId];
  const activeDrawingSavePending = Boolean(drawingSavePending[activeEpisodeId]);
  const activeInstrument = selectedImportedInstrument?.instrument ??
    DEMO_INSTRUMENT;
  const activeReview = episodeReviews[activeEpisodeId];
  const activePlan = episodePlanAtCursor(activeReview, activeCursor);
  const activeMetrics = useMemo(() => {
    if (selectedImportedInstrument) return null;
    return calculatePositionPathMetrics({
      candles: frame.candles15m,
      executions: frame.executions,
      cursor: activeCursor,
      episodeStartedAt: selectedEpisode?.startedAt ?? initialFrame.candles15m[0]?.time ?? initialFrame.cursor,
      episodeEndedAt: selectedEpisode?.endedAt,
      plannedRiskAmount: activePlan?.plannedRiskAmount,
    });
  }, [selectedImportedInstrument, frame.candles15m, frame.executions, activeCursor, selectedEpisode, initialFrame.candles15m, initialFrame.cursor, activePlan?.plannedRiskAmount]);

  const pageInstruments = directoryPage?.liveDirectory.instruments ?? importedInstruments;
  const marketDataCandles = useMemo(
    () =>
      Object.fromEntries(
        pageInstruments.map((summary) => [
          summary.instrument.id,
          marketStates[summary.instrument.id]?.daily ?? [],
        ]),
      ),
    [pageInstruments, marketStates],
  );
  const dailyCoverageByInstrument = useMemo(
    () =>
      Object.fromEntries(
        importedInstruments.map((summary) => [
          summary.instrument.id,
          marketStates[summary.instrument.id]?.dailyCoverage ?? [],
        ]),
      ),
    [importedInstruments, marketStates],
  );
  const quotedEntry = directoryPage ?? (quoteOwner && quoteOwner === currentPublication ? quoteOwner : undefined);
  const listBatch = quotedEntry && quotedEntry === quoteBatch?.owner ? quoteBatch : undefined;
  const listQuotes = useMemo(() => {
    if (!listBatch) return undefined;
    const visible = new Map<string, MarketProjection>();
    for (const [id, item] of listBatch.values) {
      const state = marketStates[id];
      if ((!hydratedMarketIds.has(id) && state?.dailyStatus !== "syncing") ||
          (state?.dailyStatus === "storage-error" && !state.daily.length)) visible.set(id, item);
    }
    return visible;
  }, [listBatch, hydratedMarketIds, marketStates]);
  const listStates = useMemo(() => {
    if (!listQuotes?.size) return marketStates;
    const next = { ...marketStates };
    for (const [id, item] of listQuotes) {
      // A persisted job failure predates the successful projection. Only
      // a completed full read can supersede it with a current read error.
      if (hydratedMarketIds.has(id) && marketStates[id]?.dailyStatus === "storage-error") continue;
      next[id] = applyPersistedMarketDataJob(
        { ...emptyMarketState(), dailyStatus: item.dailyStatus },
        marketDataJobs[id], item.hasDaily || item.hasCoverage,
      );
    }
    return next;
  }, [listQuotes, marketStates, marketDataJobs, hydratedMarketIds]);
  const marketDataStatuses = useMemo(
    () =>
      Object.fromEntries(
        pageInstruments.map((summary) => {
          const state = listStates[summary.instrument.id];
          return [
            summary.instrument.id,
            displayMarketDataStatus(
              state?.dailyStatus ?? ("not-requested" satisfies MarketDataSyncStatus),
              state?.intradayStatus ?? ("not-requested" satisfies MarketDataSyncStatus),
              {
                hasDailyData: listQuotes?.get(summary.instrument.id)?.hasDaily ?? Boolean(state?.daily.length),
                hasIntradayData: Boolean(state?.intraday.length),
                intradayJobStatus: displaySavedMarketDataStatus(
                  marketDataJobs[summary.instrument.id]?.intervals.find(
                    (item) => item.interval === "1h",
                  )?.status ?? "not-requested",
                ),
              },
            ),
          ];
        }),
      ),
    [pageInstruments, marketDataJobs, listStates, listQuotes],
  );
  const showLiveCoverage = activeView === "library" && liveLibrary;
  const marketDataLabels = useMemo(
    () => Object.fromEntries(pageInstruments.map(({ instrument: { id } }) => {
      const state = listStates[id];
      return [id, showLiveCoverage
        ? liveLibraryMarketLabel(state, listQuotes?.get(id), hydratedMarketIds.has(id), marketDataJobs[id])
        : `日线：${marketDataStatusLabel(state?.dailyStatus ?? "not-requested")}；1H：${marketDataStatusLabel(state?.intradayStatus ?? "not-requested")}`];
    })),
    [pageInstruments, listStates, showLiveCoverage, listQuotes, hydratedMarketIds, marketDataJobs],
  );
  const marketDataDailyStatuses = useMemo(
    () => Object.fromEntries(pageInstruments.map(({ instrument }) => [
      instrument.id,
      listStates[instrument.id]?.dailyStatus ?? ("not-requested" satisfies MarketDataSyncStatus),
    ])),
    [pageInstruments, listStates],
  );
  const directory = useLiveDirectory(directoryPage, {
    metadata: storedInstruments, reviews: episodeReviews, recalls: recallSummariesByEpisode,
    fx: libraryFxSnapshot ?? undefined, projections: listQuotes, candles: marketDataCandles,
    statuses: marketDataStatuses,
  });
  const tradeLibraryEntryCacheRef = useRef<TradeLibraryEntryCache | undefined>(undefined);
  const tradeLibraryEntriesResult = useMemo(() => buildCachedTradeLibraryEntries(
      tradeLibraryEntryCacheRef.current,
      importedInstruments,
      marketDataCandles,
      marketDataStatuses,
      episodeReviews,
      recallSummariesByEpisode,
      currentDisplay,
      listQuotes,
  ), [episodeReviews, recallSummariesByEpisode, importedInstruments, marketDataCandles, marketDataStatuses, currentDisplay, listQuotes]);
  useEffect(() => {
    tradeLibraryEntryCacheRef.current = tradeLibraryEntriesResult.cache;
  }, [tradeLibraryEntriesResult.cache]);
  const tradeLibraryEntries = tradeLibraryEntriesResult.entries;
  const scopedTradeLibraryEntries = useMemo(
    () => filterEntriesBySharedScope(fullLibraryActivityEntriesForNature(tradeLibraryEntries,homeActivityRange,sharedScope.nature), sharedScope),
    [tradeLibraryEntries, sharedScope,homeActivityRange],
  );
  const reviewEntries = activeView === "review" && sharedScope.nature === "live" && selectedImportedInstrumentId
    ? tradeLibraryEntriesResult.cache.byInstrument.get(selectedImportedInstrumentId)?.entries
    : undefined;
  const episodeNumbers = useMemo(() => {
    if (!reviewEntries) return;
    // Match the source entry used by LibraryStockRounds, before local row filters.
    // Evidence order varies between full and scoped reads and must remain intact.
    const sources = fullLibraryActivityEntriesForNature(reviewEntries, homeActivityRange, sharedScope.nature)
      .map(entry => entry.episodes.filter(({ episode }) => sharedScopeMatchesEpisode(entry, episode, sharedScope)))
      .filter(rows => rows.length);
    const numbers = liveInstrumentRoundNumbers(sources);
    if (!episodes.some(item => numbers.has(item.id))) return;
    // The selector can include other accounts or dates outside the source scope.
    let next = numbers.size;
    for (let i = episodes.length - 1; i >= 0; i--) {
      const { id } = episodes[i];
      if (!numbers.has(id)) numbers.set(id, ++next);
    }
    return numbers;
  }, [reviewEntries, homeActivityRange, sharedScope, episodes]);
  const sharedAccountOptions = useMemo(() => {
    if (directoryPage) return directoryPage.liveDirectory.accounts;
    const options = libraryDataScope.directory.length > 0 ? libraryDataScope.directory.filter(account=>account.natures.includes(sharedScope.nature)).map(({id,label})=>({id,label})) : [...new Map(tradeLibraryEntries.flatMap(entry => entry.episodes
      .filter(item => sharedEpisodeNature(entry.tradeNature, item.episode) === sharedScope.nature)
      .map(({ episode }) => [episode.accountId, { id: episode.accountId, label: episode.accountLabel || "未命名账户" }] as const))).values()];
    const displayLabels = stableAccountDisplayLabels(options);
    return options.map(option => ({ ...option, label: displayLabels.get(option.id) ?? option.label }));
  }, [directoryPage, tradeLibraryEntries, sharedScope.nature, libraryDataScope.isScoped, libraryDataScope.directory]);
  const qualityAccounts = useMemo(() => {
    if (activeView !== "data" || dataTab !== "quality") return undefined;
    const labels = new Map(sharedAccountOptions.map(({ id, label }) => [id, label] as const));
    const byEpisode = new Map<string, string>();
    for (const entry of tradeLibraryEntries) {
      for (const { episode } of entry.episodes) {
        const label = labels.get(episode.accountId) ?? episode.accountLabel;
        if (label && label !== episode.accountId) byEpisode.set(episode.id, label);
      }
    }
    return { labels, byEpisode };
  }, [activeView, dataTab, sharedAccountOptions, tradeLibraryEntries]);
  const sharedSimulationRunOptions = useMemo(() => {
    if (sharedScope.nature !== "simulation") return [];
    const runs = new Map<string, { instrumentName: string; symbol: string }>();
    for (const entry of tradeLibraryEntries) {
      for (const item of entry.episodes) {
        if (sharedEpisodeNature(entry.tradeNature, item.episode) !== "simulation") continue;
        if (sharedScope.accountIds.length > 0 && !sharedScope.accountIds.includes(item.episode.accountId)) continue;
        // A migrated TradingView episode is a canonical whole-account scope;
        // its source run remains provenance and must not reappear as a business filter.
        if (tradingViewEpisodeBusinessScope(item.episode)) continue;
        const runId = legacyEpisodeSimulationRunId(entry.simulationRunId, item.episode);
        if (runId && !runs.has(runId)) runs.set(runId, { instrumentName: entry.instrument.name, symbol: entry.instrument.symbol });
      }
    }
    return [...runs.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([id, instrument]) => ({ id, label: formatSimulationRunLabel(id, instrument) }));
  }, [tradeLibraryEntries, sharedScope]);

  const updateSharedScope = useCallback((patch: Partial<SharedScope>, fullDataReady = false, explicitSource = false, focusGeneration = focusInteractionGeneration.current) => {
    if (!fullDataReady) {
      const generation = ++sharedScopeRequestGeneration.current;
      if (libraryDataScope.isScoped) {
        void libraryDataScope.ensureFull().then(() => {
          if (generation === sharedScopeRequestGeneration.current) updateSharedScope(patch, true, explicitSource, focusGeneration);
        }).catch(() => undefined);
        return;
      }
    }
    sharedScopeChangeGeneration.current += 1;
    const current = sharedScopeRef.current;
    const switching = patch.nature && patch.nature !== current.nature;
    if (switching) sharedScopeByNature.current.set(current.nature, current);
    const saved = switching ? sharedScopeByNature.current.get(patch.nature!) : undefined;
    const nextPatch = switching ? {
      accountIds: saved?.accountIds ?? [],
      simulationRunId: saved?.simulationRunId ?? null,
      ...patch,
    } : patch;
    const next = normalizeSharedScope({ ...current, ...nextPatch });
    // Validate a run only after the full-data render below. An upgrade's
    // continuation may still close over the previous scoped entries.
    if (switching && !explicitSource) {
      const active = document.activeElement;
      const userMoved = focusGeneration !== focusInteractionGeneration.current;
      const insideLibrary = active?.closest(".trade-library");
      setLibraryFocusRestoreOverride(userMoved ? (insideLibrary && active ? libraryFocusKey(active) : null) : undefined);
      setLibraryBrowseState(libraryBrowseByNature.current.get(next.nature) ??
        normalizeTradeLibraryBrowseState({ tradeNature: next.nature }, "stocks"));
    }
    sharedScopeRef.current = next;
    setSharedScope(next);
  }, [tradeLibraryEntries, libraryDataScope.isScoped, libraryDataScope.ensureFull]);

  useEffect(() => {
    if (libraryDataScope.isScoped || tradeLibraryEntries.length === 0 || sharedScope.nature !== "simulation" || !sharedScope.simulationRunId) return;
    if (!sharedSimulationRunOptions.some(option => option.id === sharedScope.simulationRunId)) {
      // Keep a restored scope safe when its account no longer contains the run.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      updateSharedScope({ simulationRunId: null });
    }
  }, [libraryDataScope.isScoped, sharedScope.nature, sharedScope.simulationRunId, sharedSimulationRunOptions, tradeLibraryEntries.length, updateSharedScope]);
  const cashNature: CashNature | null = sharedScope.nature === "simulation"
    ? "simulation"
    : sharedScope.nature === "live" ? "live" : null;
  const cashSimulationRunId = cashNature === "simulation" ? sharedScope.simulationRunId : null;
  const cashTargetCurrency = sharedScope.reportCurrency === "HKD" ? "HKD" as const : "CNY" as const;
  const [cashTodayKey, setCashTodayKey] = useState(() => roomTodayKey());
  useEffect(() => {
    const refreshTodayKey = () => {
      const next = roomTodayKey();
      setCashTodayKey(current => current === next ? current : next);
    };
    refreshTodayKey();
    const interval = window.setInterval(refreshTodayKey, 60_000);
    document.addEventListener("visibilitychange", refreshTodayKey);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshTodayKey);
    };
  }, []);
  const cashMetadataRevision = useMemo(
    () => JSON.stringify((instrumentMetadata instanceof Map
      ? [...instrumentMetadata.entries()]
      : Object.entries(instrumentMetadata ?? {})).sort(([left], [right]) => left.localeCompare(right))),
    [instrumentMetadata],
  );
  const cashFxRevision = useMemo(() => JSON.stringify({
    status: fxSnapshot?.status,
    asOf: fxSnapshot?.asOf,
    rates: fxSnapshot?.rates,
  }), [fxSnapshot]);
  const cashScopeReady = !showDemo && Boolean(cashNature) && (
    cashNature === "live" ||
    Boolean(cashSimulationRunId) ||
    isCanonicalTradingViewSharedScope(sharedScope)
  );
  const cashScopeParameters = JSON.stringify({
    nature: cashNature,
    simulationRunId: cashSimulationRunId,
    accountIds: [...sharedScope.accountIds].sort(),
    targetCurrency: cashTargetCurrency,
    today: cashTodayKey,
    metadataRevision: cashMetadataRevision,
    fxRevision: cashFxRevision,
  });
  // These dependencies identify when the opaque cash scope must be invalidated.
  // The factory does not read their values; changing either creates a new identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- dependencies intentionally define invalidation identity
  const cashScopeKey = useMemo(() => Symbol("cash scope"), [cashScopeParameters, importedExecutions]);
  const cashDataRequest = useMemo<CashDataRequest | null>(() => {
    if (!cashScopeReady || !cashNature || (homeLibraryEntry && !dashboardOpened && !dataOpened)) return null;
    return {
      nature: cashNature,
      simulationRunId: cashSimulationRunId,
      targetCurrency: cashTargetCurrency,
      today: cashTodayKey,
      accountIds: [...sharedScope.accountIds],
    };
  }, [cashNature, cashScopeReady, cashSimulationRunId, cashTargetCurrency, cashTodayKey, sharedScope.accountIds, homeLibraryEntry, dashboardOpened, dataOpened]);
  const [cashBaselineState, setCashBaselineState] = useState<CashBaselineState | CashBaselineStorageState>(() => emptyCashBaselineStorageState());
  const [cashBaselineScopeKey, setCashBaselineScopeKey] = useState<symbol | null>(null);
  const [cashSummary, setCashSummary] = useState<CashSummary | null>(null);
  const [cashSummaryScopeKey, setCashSummaryScopeKey] = useState<symbol | null>(null);
  const [cashLoading, setCashLoading] = useState(false);
  const [cashSavingScopeKey, setCashSavingScopeKey] = useState<symbol | null>(null);
  const cashSaving = cashSavingScopeKey === cashScopeKey;
  const [cashError, setCashError] = useState<string | null>(null);
  const [cashSavedFact, setCashSavedFact] = useState<CashSavedFact | null>(null);
  const [cashSummaryRefreshError, setCashSummaryRefreshError] = useState<CashSummaryRefreshError | null>(null);
  const cashRequestSequence = useRef(0);
  const cashWriteSequence = useRef(0);
  const cashScopeKeyRef = useRef(cashScopeKey);
  // Keep reload state out of the effect's synchronous body: a repeated scope key
  // must remain pending until the new request's own sequence settles.
  const cashResolvedRequestSequence = useRef(0);
  useEffect(() => {
    if (cashScopeKeyRef.current !== cashScopeKey) {
      cashWriteSequence.current += 1;
    }
    cashScopeKeyRef.current = cashScopeKey;
    const requestId = ++cashRequestSequence.current;
    if (!cashDataRequest) {
      return () => {
        if (requestId === cashRequestSequence.current) cashRequestSequence.current += 1;
      };
    }
    void fetchCashData(cashClient, cashDataRequest).then(({ baselineState, summary }) => {
      if (requestId !== cashRequestSequence.current) return;
      cashResolvedRequestSequence.current = requestId;
      setCashBaselineState(baselineState);
      setCashBaselineScopeKey(cashScopeKey);
      setCashSummary(summary);
      setCashSummaryScopeKey(cashScopeKey);
      setCashError(null);
      setCashSavedFact(null);
      setCashSummaryRefreshError(null);
      setCashLoading(false);
    }).catch(error => {
      if (requestId !== cashRequestSequence.current) return;
      cashResolvedRequestSequence.current = requestId;
      setCashSummaryScopeKey(cashScopeKey);
      setCashError(error instanceof Error ? error.message : "现金数据暂时不可用");
      setCashSummary(null);
      setCashLoading(false);
    });
    return () => {
      if (requestId === cashRequestSequence.current) cashRequestSequence.current += 1;
    };
  }, [cashClient, cashDataRequest, cashScopeKey]);
  const refreshCashData = useCallback(async (): Promise<boolean> => {
    const requestId = ++cashRequestSequence.current;
    if (!cashDataRequest) return false;
    setCashLoading(true);
    setCashError(null);
    setCashSummary(null);
    setCashSummaryScopeKey(null);
    try {
      const { baselineState, summary } = await fetchCashData(cashClient, cashDataRequest);
      if (requestId !== cashRequestSequence.current || cashScopeKey !== cashScopeKeyRef.current) return false;
      cashResolvedRequestSequence.current = requestId;
      setCashBaselineState(baselineState);
      setCashBaselineScopeKey(cashScopeKey);
      setCashSummary(summary);
      setCashSummaryScopeKey(cashScopeKey);
      setCashError(null);
      setCashSavedFact(null);
      setCashSummaryRefreshError(null);
      return true;
    } catch (error) {
      if (requestId !== cashRequestSequence.current || cashScopeKey !== cashScopeKeyRef.current) return false;
      cashResolvedRequestSequence.current = requestId;
      setCashSummaryScopeKey(cashScopeKey);
      const message = error instanceof Error ? error.message : "现金数据暂时不可用";
      setCashError(message);
      setCashSummaryRefreshError({ scopeKey: cashScopeKey, message });
      setCashSummary(null);
      return false;
    } finally {
      if (requestId === cashRequestSequence.current) setCashLoading(false);
    }
  }, [cashClient, cashDataRequest, cashScopeKey]);
  const saveCashBaseline = useCallback(async (draft: CashBaselineMutation): Promise<CashBaselineState | CashBaselineStorageState> => {
    const requestId = ++cashWriteSequence.current;
    const scopeAtWrite = cashScopeKey;
    setCashSavingScopeKey(scopeAtWrite);
    setCashError(null);
    try {
      const nextState = await cashClient.saveBaseline(draft);
      if (requestId !== cashWriteSequence.current || scopeAtWrite !== cashScopeKeyRef.current) return nextState;
      setCashBaselineState(nextState);
      setCashBaselineScopeKey(scopeAtWrite);
      setCashSavedFact({ scopeKey: scopeAtWrite });
      // The baseline changes both the editor state and the calculated total;
      // re-read the summary through the same scope after the write succeeds.
      const refreshed = await refreshCashData();
      if (!refreshed && requestId === cashWriteSequence.current && scopeAtWrite === cashScopeKeyRef.current) {
        setCashError(`${CASH_SUMMARY_REFRESH_NOTICE}；请重试读取`);
      }
      return nextState;
    } catch (error) {
      if (requestId === cashWriteSequence.current && scopeAtWrite === cashScopeKeyRef.current) setCashError(error instanceof Error ? error.message : "现金基准保存失败");
      throw error;
    } finally {
      if (requestId === cashWriteSequence.current) setCashSavingScopeKey(null);
    }
  }, [cashClient, cashScopeKey, refreshCashData]);
  const cashRequestSettledForScope = cashScopeReady &&
    cashScopeKeyRef.current === cashScopeKey &&
    cashResolvedRequestSequence.current === cashRequestSequence.current &&
    cashSummaryScopeKey === cashScopeKey;
  const cashSavedFactForScope = cashSavedFact?.scopeKey === cashScopeKey ? cashSavedFact : null;
  const cashSummaryRefreshErrorForScope = cashSummaryRefreshError?.scopeKey === cashScopeKey ? cashSummaryRefreshError : null;
  const cashBaselineForScope = cashBaselineScopeKey === cashScopeKey &&
    (cashRequestSettledForScope || cashSavedFactForScope !== null)
    ? cashBaselineState
    : emptyCashBaselineStorageState();
  const cashSummaryForScope = cashRequestSettledForScope ? cashSummary : null;
  const cashLoadingForScope = cashScopeReady && (cashLoading || !cashRequestSettledForScope);
  const cashErrorForScope = cashRequestSettledForScope ? cashError : null;
  const cashBaselineDetailsForScope = useMemo(() => {
    if (!cashRequestSettledForScope || cashBaselineScopeKey !== cashScopeKey) return [];
    const summaryByKey = cashSummary?.byScope ?? {};
    return cashBaselineState.records
      .filter(record => record.scope.nature === cashNature && record.scope.simulationRunId === cashSimulationRunId)
      .filter(record => sharedScope.accountIds.length === 0 || sharedScope.accountIds.includes(record.accountId))
      .map(record => {
        const coverage = summaryByKey[cashBaselineKey(record)]?.status ?? cashSummary?.cashTotalStatus ?? "unavailable";
        return {
          accountId: record.accountId,
          accountLabel: sharedAccountOptions.find(account => account.id === record.accountId)?.label,
          currency: record.currency,
          balance: record.balance,
          asOf: record.asOf ?? null,
          source: record.source ?? "legacy",
          revision: record.revision ?? 0,
          coverage,
        };
      });
  }, [cashBaselineScopeKey, cashBaselineState.records, cashNature, cashRequestSettledForScope, cashScopeKey, cashSimulationRunId, cashSummary, sharedAccountOptions, sharedScope.accountIds]);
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
  const holdingsQuotesByInstrument = useMemo<Readonly<Record<string, TradingRoomQuote | undefined>>>(
    () => Object.fromEntries(
      tradeLibraryEntries.map(entry => [
        entry.instrument.id,
        entry.latestQuote
          ? {
              price: entry.latestQuote.price,
              currency: entry.latestQuote.currency,
              quoteDate: entry.latestQuote.quoteDate,
              fetchedAt: entry.latestQuote.fetchedAt,
              provider: entry.latestQuote.provider,
              freshness: "current" as const,
            }
          : undefined,
      ]),
    ),
    [tradeLibraryEntries],
  );
  const [holdingsAsOf, setHoldingsAsOf] = useState(() => roomTodayKey());
  useEffect(() => {
    const refresh = () => setHoldingsAsOf(roomTodayKey());
    const interval = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    const onVisibilityChange = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);
  const currentEpisodeIds = useMemo(
    () => new Set(tradeLibraryEntries.flatMap(entry => entry.episodes.map(({ episode }) => episode.id))),
    [tradeLibraryEntries],
  );
  const searchableInstruments = useMemo(
    () =>
      [
        ...(showDemo
          ? [
              {
                id: "demo",
                name: DEMO_INSTRUMENT.name,
                symbol: DEMO_INSTRUMENT.symbol,
                market: DEMO_INSTRUMENT.market,
              },
            ]
          : []),
        ...importedInstruments.map(({ instrument }) => ({
          id: instrument.id,
          name: instrument.name,
          symbol: instrument.symbol,
          market: instrument.market,
        })),
      ],
    [importedInstruments, showDemo],
  );

  const viewModel: ReviewChartViewModel | null = legacyChartData && activeMetrics ? {
    source: selectedImportedInstrument ? "imported" : "demo",
    tradeNature: selectedImportedInstrument
      ? selectedEpisode?.executions[0] ? displayTradeNature(selectedEpisode.executions[0]) : "unknown"
      : undefined,
    simulationRunId: selectedImportedInstrument
      ? selectedEpisode?.simulationRunId
      : undefined,
    historyMode: selectedImportedInstrument ? historyMode : undefined,
    episodeId: activeEpisodeId,
    instrument: activeInstrument,
    timeframe,
    timeframeAvailability: selectedImportedInstrument
      ? importedAvailability
      : ALL_TIMEFRAMES,
    cursor: activeCursor,
    focusedExecutions: selectedEpisode?.executions,
    candles: legacyChartData.snapshot.candles,
    executions: selectedImportedInstrument && historyMode === "history"
      ? selectedEpisode
        ? filterExecutionHistoryForEpisode(selectedImportedInstrument.executions, selectedEpisode)
        : selectedImportedInstrument.executions
      : legacyChartData.snapshot.executions,
    positionEvents: legacyChartData.positionEvents,
    position: legacyChartData.snapshot.position,
    pathMetrics: activeMetrics,
    canGoBack: selectedImportedInstrument
      ? importedCanGoBack
      : frame.canGoBack && !stepping && !restoring,
    canGoForward: selectedImportedInstrument
      ? importedCanGoForward
      : frame.canGoForward && !stepping && !restoring,
    canGoToNextExecution: selectedImportedInstrument
      ? importedCanGoToNextExecution
      : frame.canGoForward && !stepping && !restoring,
    replayError,
    replayNotice: null,
    dataDetails: selectedImportedInstrument
      ? marketDataDetails(selectedMarketState, importedAvailability, marketDataJobs[selectedImportedInstrument.instrument.id])
      : [
          {
            providerLabel: "内置演示数据",
            nativeInterval: "15m",
            coverageStart: frame.candles15m[0]?.time,
            coverageEnd: frame.candles15m.at(-1)?.time,
            status: "complete",
            availableTimeframes: [
              "15m",
              "1h",
              "4h",
              "1D",
              "1W",
            ],
          },
        ],
    refreshDisabledReason:
      !selectedImportedInstrument && (stepping || restoring)
        ? "正在读取演示回放数据"
      : undefined,
  } : null;
  // The legacy chart remains available for the demo branch below. Keep an
  // alias so its callbacks retain the imported-data behavior if that branch
  // is reached without narrowing the outer Recall branch to `never`.
  const legacySelectedImportedInstrument = selectedImportedInstrument;
  const pendingReviewInstrumentIds = useMemo(() => tradeLibraryEntries.filter((entry) => entry.reviewedEpisodeCount < entry.episodeCount).map((entry) => entry.instrument.id), [tradeLibraryEntries]);
  const needsTagSuggestions = activeView !== "review" || !selectedImportedInstrument;
  const tagSuggestionsResult = useMemo(
    () => needsTagSuggestions ? buildCachedTagSuggestions(
      tagSuggestionCacheRef.current,
      tradeLibraryEntries,
      marketDataCandles,
      suggestionDecisions,
      suggestionGeneratedAt,
    ) : undefined,
    [
      needsTagSuggestions,
      marketDataCandles,
      suggestionDecisions,
      suggestionGeneratedAt,
      tradeLibraryEntries,
    ],
  );
  useEffect(() => {
    if (tagSuggestionsResult) tagSuggestionCacheRef.current = tagSuggestionsResult.cache;
  }, [tagSuggestionsResult]);
  const tagSuggestions = tagSuggestionsResult?.suggestions ?? [];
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
  const insightsPage = useRef<HTMLDivElement>(null);
  const marketReturn = useRef<ReturnType<typeof captureMarketReturn>>(null);
  const [resumeMarket, setResumeMarket] = useState<"market" | "overall" | null>(null);
  const insightScope = useMemo(() => JSON.stringify([summaryScope, summaryFilters]), [summaryScope, summaryFilters]);
  // Only consume the return position after leaving review, never on a rejected save.
  useLayoutEffect(() => {
    if (activeView === "review" && reviewReturnView === "insights") return;
    const position = marketReturn.current;
    marketReturn.current = null;
    if (activeView === "insights" && resumeMarket && insightsPage.current && position?.scope === insightScope) {
      restoreMarketReturn(insightsPage.current, position);
    }
  }, [activeView, insightScope, resumeMarket, reviewReturnView]);
  const needsInsightEpisodeContexts = activeView !== 'review' || !selectedImportedInstrument;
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
  function renderScopedInsights(range: ReviewSummaryRange) {
    const entries = filterTradeLibraryEntriesByScope(scopedTradeLibraryEntries, summaryScope, range);
    const ids = new Set(entries.flatMap(entry => entry.episodes.map(item => item.episode.id)));
    const result = buildInsightEpisodeFacts(entries, marketDataCandles, marketDataStatuses, suggestionDecisions, dailyCoverageByInstrument);
    return <PatternInsights
      report={buildPatternInsightReport(result.facts, result.excluded)} facts={result.facts}
      suggestions={suggestionsHydrated && reviewsHydrated ? tagSuggestions.filter(suggestion => ids.has(suggestion.episodeId)) : []}
      episodeContexts={insightEpisodeContexts} onConfirmSuggestion={confirmSuggestion}
      onEditSuggestion={editSuggestion} onRejectSuggestion={rejectSuggestion} onRevokeSuggestion={revokeSuggestion} onOpenEpisode={openInsightEpisode}
      initialOutcomeView={resumeMarket ?? "overall"}
      category={patternCategory} onCategoryChange={setPatternCategory}
    />;
  }
  function reviewExtras(episode: TradeEpisode): Pick<EpisodeNotesProps, "ruleContent" | "suggestions"> {
    const candidates = trackedRuleCandidates(tradeLibraryEntries, episode.id);
    const suggestions = suggestionsHydrated && reviewsHydrated ? tagSuggestions.filter(item => item.episodeId === episode.id) : [];
    return {
      ruleContent: (draft, update) => <RuleChecks candidates={candidates} checks={draft.review.ruleChecks ?? []} onChange={update} onOpenSource={openLibraryEpisode} />,
      suggestions: suggestions.length ? (onBusyChange) => <details className="review-episode-suggestions"><summary>本回合标签建议（{suggestions.filter(item => item.status === "suggested").length}）</summary><TagSuggestionPanel onBusyChange={onBusyChange} suggestions={suggestions} episodeContexts={insightEpisodeContexts} onConfirm={confirmSuggestion} onEdit={editSuggestion} onReject={rejectSuggestion} onRevoke={revokeSuggestion} onOpenEpisode={openLibraryEpisode} /></details> : undefined,
    };
  }


  async function requestFrame(
    mode: DemoReplayMode,
    requestedCursor = frame.cursor,
  ) {
    if (stepping || restoring) return;
    const requestId = ++replayRequestSequence.current;
    setStepping(true);
    setReplayError(null);
    try {
      const nextFrame = await fetchDemoFrame(mode, requestedCursor);
      if (requestId !== replayRequestSequence.current) return;
      setFrame(nextFrame);
      if (!nextFrame.canGoForward) setPlaying(false);
    } catch {
      if (requestId !== replayRequestSequence.current) return;
      setPlaying(false);
      setReplayError("回放数据暂时无法读取，请重试。");
    } finally {
      if (requestId === replayRequestSequence.current) {
        setStepping(false);
      }
    }
  }

  function restoreEpisodeUi(
    episodeId: string,
    fallbackCursor: string,
    preferredTimeframe: Timeframe,
    source: Candle[] = [],
    episodeStartedAt = fallbackCursor,
  ) {
    const stored = drawingDraftsRef.current[episodeId] ?? reviewStates[episodeId];
    drawingEpisodeRef.current = episodeId;
    setTimeframe(stored?.timeframe ?? preferredTimeframe);
    const storedCursor = stored?.replayCursor;
    setImportedCursor(
      storedCursor &&
        source.length > 0 &&
        replayHistoryStartsAfter(source, storedCursor, episodeStartedAt)
        ? replayCursorForEpisode(source, episodeStartedAt)
        : storedCursor ?? fallbackCursor,
    );
    setActivePanelTab(stored?.activePanelTab ?? "stats");
    setDrawingHistory(createDrawingHistory(stored?.drawings ?? []));
    setActiveTool("cursor");
    setSelectedDrawingId(null);
    setLayersOpen(false);
    setDrawerOpen(false);
  }

  function selectImportedSummary(summary: InstrumentTradeSummary, episodeId?: string) {
    const availableEpisodes = currentDisplay ? currentDisplay.episodesForInstrument(summary.instrument.id) : sortedEpisodes(summary);
    const newest = episodeId
      ? availableEpisodes.find((episode) => episode.id === episodeId)
      : availableEpisodes[0];
    if (!newest) return false;
    invalidatePendingImportedReplayRestore();
    setImportManagementOpen(false);
    setPlaying(false);
    replayRequestSequence.current += 1;
    setStepping(false);
    setReplayError(null);
    setLocateRequest(undefined);
    setSelectedInstrumentId(summary.instrument.id);
    setSelectedEpisodeId(newest.id);
    const state = marketStates[summary.instrument.id] ?? emptyMarketState();
    const availability = resolveEpisodeTimeframeAvailability(
      state,
      newest,
    );
    const preferred =
      state.intradayInterval === "1h" && availability["1h"].enabled
        ? "1h"
        : availability["15m"].enabled
          ? "15m"
          : "1D";
    const source = sourceCandlesForTimeframe(state, preferred);
    const fallback = replayCursorForEpisode(source, newest.startedAt);
    restoreEpisodeUi(newest.id, fallback, preferred, source, newest.startedAt);
    return true;
  }

  function switchReviewObject(select: () => void) {
    const guard = recallLeaveGuardRef.current;
    if (activeView !== "review" || !guard) return select();
    const attempt = ++navigationAttemptRef.current;
    void guard().then(allowed => {
      if (allowed && attempt === navigationAttemptRef.current) select();
    });
  }

  function selectInstrument(instrumentId: string) {
    switchReviewObject(() => selectInstrumentAfterSave(instrumentId));
  }

  function selectInstrumentAfterSave(instrumentId: string) {
    setReviewQueueIds(undefined);
    invalidatePendingImportedReplayRestore();
    if (instrumentId === "demo") {
      if (!showDemo) return;
      setImportManagementOpen(false);
      setPlaying(false);
      setSelectedInstrumentId("demo");
      setSelectedEpisodeId(REVIEW_ID);
      setLocateRequest(undefined);
      const stored = drawingDraftsRef.current[REVIEW_ID] ?? reviewStates[REVIEW_ID];
      drawingEpisodeRef.current = REVIEW_ID;
      setTimeframe(stored?.timeframe ?? "1D");
      setActivePanelTab(stored?.activePanelTab ?? "stats");
      setDrawingHistory(createDrawingHistory(stored?.drawings ?? []));
      setSelectedDrawingId(null);
      setLayersOpen(false);
      setDrawerOpen(false);
      setReplayError(null);
      if (
        stored?.replayCursor &&
        stored.replayCursor !== frame.cursor
      ) {
        const requestId = ++replayRequestSequence.current;
        setRestoring(true);
        void fetchDemoFrame("restore", stored.replayCursor)
          .then((restoredFrame) => {
            if (requestId === replayRequestSequence.current) {
              setFrame(restoredFrame);
            }
          })
          .catch(() => {
            if (requestId === replayRequestSequence.current) {
              setReplayError(
                "上次演示回放位置无法恢复，已保留当前安全位置。",
              );
            }
          })
          .finally(() => {
            if (requestId === replayRequestSequence.current) {
              setRestoring(false);
            }
          });
      }
      return;
    }
    const summary = importedInstruments.find(
      (item) => item.instrument.id === instrumentId,
    );
    if (summary) selectImportedSummary(summary);
  }

  function selectEpisode(episodeId: string) {
    switchReviewObject(() => selectEpisodeAfterSave(episodeId));
  }

  function selectEpisodeAfterSave(episodeId: string) {
    setReviewQueueIds(undefined);
    const episode = episodes.find((item) => item.id === episodeId);
    if (!episode) return;
    invalidatePendingImportedReplayRestore();
    setPlaying(false);
    setLocateRequest(undefined);
    setSelectedEpisodeId(episode.id);
    const availability = resolveEpisodeTimeframeAvailability(
      selectedMarketState,
      episode,
    );
    const preferred =
      selectedMarketState.intradayInterval === "1h" &&
      availability["1h"].enabled
        ? "1h"
        : availability["15m"].enabled
          ? "15m"
          : "1D";
    const source = sourceCandlesForTimeframe(
      selectedMarketState,
      preferred,
    );
    const fallback = replayCursorForEpisode(source, episode.startedAt);
    restoreEpisodeUi(episode.id, fallback, preferred, source, episode.startedAt);
  }

  function requestExecutionLocation(request: ReviewChartLocateRequest) {
    if (
      request.instrumentId !== selectedImportedInstrument?.instrument.id ||
      request.episodeId !== selectedEpisode?.id
    ) {
      return;
    }
    setNavigationNotice(null);
    setLocateRequest(request);
  }

  function handleLocateResult(result: ReviewChartLocateResult) {
    if (result.requestId !== locateRequest?.requestId) return;
    if (result.status === "missing") {
      setNavigationNotice("目标交易日缺少日线行情，未跳转到邻近日；可先更新该股票行情。");
    } else if (result.status === "unavailable") {
      setNavigationNotice(result.reason ?? "该成交当前不可定位，请先补齐行情。");
    }
  }

  useEffect(() => {
    let active = true;
    const effect = {}; currentBootstrapEffect.current = effect;
    const ownerAtSetup = revisionDisplayOwner.current;
    if (ownerAtSetup) {
      const accepted = !ownerAtSetup.claimed && ownerAtSetup.toAttempt === bootstrapAttempt && retainedDisplayRef.current === ownerAtSetup.display && ownerAtSetup.display.executions === currentExecutionSnapshot() && ownerAtSetup.display.scopeGeneration === sharedScopeChangeGeneration.current && ownerAtSetup.display.rawGeneration === rawGenerationRef.current && ownerAtSetup.display.reloadKey === currentDisplayReloadKey.current;
      if (accepted) ownerAtSetup.claimed = true;
      else { revisionDisplayOwner.current = undefined; retainedDisplayRef.current = undefined; renderDisplayClear(value => value + 1); }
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
      const upgradingScope = alreadyLoaded && libraryDataScope.isScoped && libraryDataScope.fullRequested.current;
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
          !libraryDataScope.request && !libraryDataScope.context.current && !evidencePublicationRef.current;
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
              (page.migration || !await legacyStateExporter({ excludeDemo: true }))) {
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
          : await libraryDataScope.read(aliasController.signal);
        if (!isCurrent()) return;
        // Cancellation is available during the read, never during a legacy write.
        if (!navigation && storageState === "read-retry") setStorageState("loading");
        // An account retry only refreshes reads. Browser migration has already
        // completed or was unnecessary before the first alias request.
        if (!navigation && !retryingAccount && !bootstrap.migration) {
          const legacyState = await legacyStateExporter({ excludeDemo: !showDemo });
          if (!isCurrent()) return;
          if (legacyState) {
            if (!reloadRequested) setStorageState("migration");
            if (libraryDataScope.context.current || "liveEffective" in bootstrap) {bootstrap = await storageClient.getBootstrap(); if (!isCurrent()) return; libraryDataScope.context.current=null;libraryDataScope.fullRequested.current=true;}
            await migrateLegacyBrowserState(storageClient, legacyState, {
              ignoreLocalMarker: true,
            });
            if (!isCurrent()) return;
            bootstrap = await storageClient.getBootstrap();
            if (!isCurrent()) return;
          }
        }
        if (!isCurrent()) return;
        const scopeRead = libraryDataScope.context.current;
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
        let aliases: readonly import("../lib/storage/tradingview-account-migration-client").TradingViewAccountMigrationAlias[] = [];
        let restoredScope: SharedScope | undefined;
        if (showDemo) {
          setAliasRecoveryState("ready");
          setAliasRecoveryError(null);
        } else {
          if (!navigation && !retryingAccount) {
            setAliasRecoveryState("loading");
            setAliasRecoveryError(null);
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
          } catch (error) {
            if (!isCurrent()) return;
            if (navigation) throw error;
            setAliasRecoveryState("error");
            setAliasRecoveryError(accountRecoveryMessage(error));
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
          setAliasRecoveryState("ready");
          evidencePublicationRef.current?.revoke();
        };
        const deferScope = Boolean(navigation || indexed || restore || retryingAccount);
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
        const storedSummaries = publication?.summaries ?? buildInstrumentTradeSummaries(authoritativeExecutions);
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
          setQuoteOwner(concurrentEntry || restoredListQuotes || (directoryPage && boundIndex) ? publication : undefined);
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
          setReviewStates(current => alreadyLoaded ? { ...states, ...current } : states);
          setEpisodeReviews(reviews);
          setReviewsHydrated(true);
          setSuggestionDecisions(bootstrap.tagSuggestions.filter((suggestion) => showDemo || suggestion.episodeId !== REVIEW_ID));
          setSuggestionsHydrated(true);
          if (showDemo) acceptLibraryFx(null);
          else if (bootstrap.settings?.[FX_SETTINGS_KEY] != null) acceptLibraryFx(bootstrap.settings[FX_SETTINGS_KEY]);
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
            setNavigationNotice("成交已修订，原回合身份发生变化。请重新选择回合；原笔记和绘图已保留，可在数据检查中核对。");
          } else if (!alreadyLoaded && firstSummary && newestEpisode) {
            const stored = states[newestEpisode.id];
            drawingOwner = newestEpisode.id;
            setSelectedInstrumentId(firstSummary.instrument.id);
            setSelectedEpisodeId(newestEpisode.id);
            setTimeframe(stored?.timeframe ?? "15m");
            setImportedCursor(stored?.replayCursor ?? replayCursorForEpisode([], newestEpisode.startedAt));
            setActivePanelTab(stored?.activePanelTab ?? "stats");
            setDrawingHistory(createDrawingHistory(stored?.drawings ?? []));
          } else if (!alreadyLoaded && showDemo && storedDemo) {
            drawingOwner = REVIEW_ID;
            setTimeframe(storedDemo.timeframe);
            setActivePanelTab(storedDemo.activePanelTab);
            setDrawingHistory(createDrawingHistory(storedDemo.drawings));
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
          if (showDemo && storedDemo?.replayCursor && storedDemo.replayCursor !== initialFrame.cursor) {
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
          libraryDataScope.complete();
          const pending = pendingMigrationReloads.current.splice(0);
          for (const request of pending) request.resolve();
        }
      } catch (error) {
        if (!isCurrent()) return;
        if (navigation) throw error;
        if (revisionDisplayOwner.current) { revisionDisplayOwner.current = undefined; retainedDisplayRef.current = undefined; renderDisplayClear(value => value + 1); }
        libraryDataScope.fail(error);
        const pending = pendingMigrationReloads.current.splice(0);
        if (pending.length > 0) {
          const message = error instanceof Error ? error.message : "无法刷新迁移后的页面数据";
          setAliasRecoveryState("error");
          setAliasRecoveryError(message);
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
        setSelectedInstrumentId("");
        setSelectedEpisodeId(REVIEW_ID);
      }
      reloadForNavigation.current = undefined;
      aliasController.abort();
      const owner = revisionDisplayOwner.current;
      const keep = owner && !owner.claimed && owner.toAttempt && owner.fromEffect === effect && retainedDisplayRef.current === owner.display && owner.display.executions === currentExecutionSnapshot() && owner.display.scopeGeneration === sharedScopeChangeGeneration.current && owner.display.rawGeneration === rawGenerationRef.current && owner.display.reloadKey === currentDisplayReloadKey.current;
      if (!keep) { revisionDisplayOwner.current = undefined; retainedDisplayRef.current = undefined; }
      if (currentBootstrapEffect.current === effect) currentBootstrapEffect.current = undefined;
      bootstrapGeneration.current += 1;
      evidencePublicationRef.current?.revoke();
      evidencePublicationRef.current = undefined;
      setEvidencePublication(undefined);
    };
  }, [acceptLibraryFx, activeAliasLoader, aliasRecoveryAttempt, bootstrapAttempt, initialFrame.cursor, legacyStateExporter, showDemo, storageClient, libraryDataScope.reloadKey, libraryDataScope.read]);

  const localizeVisibleOnly = Boolean(homeLibraryEntry) && !showDemo;
  useEffect(() => {
    if (localizeVisibleOnly || libraryDataScope.isScoped || !hydrated || storedInstruments.length === 0) return;
    localizedHydrationQueue.current?.enqueue(storedInstruments);
  }, [localizeVisibleOnly, hydrated, storedInstruments, libraryDataScope.isScoped]);

  // Only the full publication can persist metadata. Keep page demand separate
  // from the runner so sorting and paging don't abort work already in flight.
  const localizeLibraryPage = useCallback((ids: ReadonlySet<string>) => {
    localizedHydrationQueue.current?.enqueue(storedInstruments.filter(row => ids.has(row.id)));
  }, [storedInstruments]);

  useEffect(() => {
    if (libraryDataScope.isScoped || !hydrated || !storageClient.getInstrumentMetadata || !storageClient.putInstrumentMetadata) return;
    const controller = new AbortController();
    const queue = localizedHydrationQueue.current;
    if (!queue) return () => controller.abort();
    void queue.run({
      repository: metadataRepository,
      fetcher: fetch,
      signal: controller.signal,
      reload: async (ids) => {
        const wanted = new Set(ids);
        return (await storageClient.getInstrumentMetadata!(ids, controller.signal)).instruments.filter(row => wanted.has(row.id));
      },
      onProgress: (refreshed) => setStoredInstruments(current => controller.signal.aborted ? current : mergeLocalizedMetadata(current, refreshed)),
      onSettled: (outcomes) => setLocalizedMetadataFailures(current => controller.signal.aborted
        ? current
        : mergeLocalizedMetadataFailures(current, outcomes)),
    }).catch(() => undefined);
    return () => controller.abort();
  }, [hydrated, metadataRepository, storageClient, libraryDataScope.isScoped]);

  // Read the latest selection only when an inventory hydration completes. Saving a
  // cursor or switching episodes must never re-read every instrument's cache.
  const restoreHydratedEpisode = useEffectEvent((results: Array<{ instrumentId: string; state: InstrumentMarketState }>) => {
      if (!selectedImportedInstrument || !selectedEpisode || hydratedMarketIds.has(selectedImportedInstrument.instrument.id)) return;
      const selectedState = results.find(
        (result) =>
          result.instrumentId ===
          selectedImportedInstrument.instrument.id,
      )?.state;
      if (!selectedState) return;
      const stored = reviewStates[selectedEpisode.id];
      const hasIntradayData = selectedState.intraday.length > 0 || selectedState.intradayCoverage.length > 0;
      // The inventory read is deliberately daily-only. An empty intraday
      // portion at this boundary means "not requested yet", not that a saved
      // intraday replay period has become unavailable. Keep the saved state
      // pending until the replay consumer's read reaches a terminal outcome.
      if (!hasIntradayData && (!stored || isIntradayTimeframe(stored.timeframe))) {
        queuePendingImportedReplayRestore({
          instrumentId: selectedImportedInstrument.instrument.id,
          episodeId: selectedEpisode.id,
          episodeStartedAt: selectedEpisode.startedAt,
          desiredTimeframe: stored?.timeframe,
          desiredCursor: stored?.replayCursor,
        });
        return;
      }
      const availability = resolveEpisodeTimeframeAvailability(
        selectedState,
        selectedEpisode,
      );
      const nextTimeframe = stored?.timeframe ??
        (selectedState.intraday.length > 0 ? selectedState.intradayInterval : "1D");
      const availableTimeframe = availability[nextTimeframe].enabled
        ? nextTimeframe
        : availability["15m"].enabled
          ? "15m"
          : availability["1D"].enabled
            ? "1D"
            : nextTimeframe;
      pendingImportedReplayRestore.current = undefined;
      setTimeframe(availableTimeframe);
      const source = sourceCandlesForTimeframe(selectedState, availableTimeframe);
      if (!stored) {
        setImportedCursor(
          replayCursorForEpisode(source, selectedEpisode.startedAt),
        );
      } else if (
        source.length > 0 &&
        replayHistoryStartsAfter(source, stored.replayCursor, selectedEpisode.startedAt)
      ) {
        setImportedCursor(
          replayCursorForEpisode(source, selectedEpisode.startedAt),
        );
      }
  });

  const selectedHydrationInstrument = useEffectEvent(() => selectedImportedInstrument?.instrument.id);
  const currentMarketState = useEffectEvent(
    (instrumentId: string) => marketStates[instrumentId],
  );
  const queuePendingImportedReplayRestore = useEffectEvent((input: {
    instrumentId: string;
    episodeId: string;
    episodeStartedAt: string;
    desiredTimeframe?: Timeframe;
    desiredCursor?: string;
  }) => {
    pendingImportedReplayRestore.current = {
      ...input,
      generation: importedReplaySelectionGeneration.current,
      interactionGeneration: importedReplayInteractionGeneration.current,
      baselineTimeframe: timeframe,
      baselineCursor: importedCursor,
    };
  });
  const restorePendingImportedReplay = useEffectEvent((state: InstrumentMarketState) => {
    const pending = pendingImportedReplayRestore.current;
    if (!pending) return;
    if (
      pending.generation !== importedReplaySelectionGeneration.current ||
      pending.interactionGeneration !== importedReplayInteractionGeneration.current ||
      selectedRawImportedInstrument?.instrument.id !== pending.instrumentId ||
      selectedEpisode?.id !== pending.episodeId ||
      timeframe !== pending.baselineTimeframe ||
      importedCursor !== pending.baselineCursor
    ) {
      pendingImportedReplayRestore.current = undefined;
      return;
    }
    const availability = resolveEpisodeTimeframeAvailability(state, selectedEpisode);
    const preferredTimeframe =
      state.intradayInterval === "1h" && availability["1h"].enabled
        ? "1h"
        : availability["15m"].enabled
          ? "15m"
          : availability["1h"].enabled
            ? "1h"
            : availability["1D"].enabled
              ? "1D"
              : pending.desiredTimeframe ?? "1D";
    const nextTimeframe = pending.desiredTimeframe && availability[pending.desiredTimeframe].enabled
      ? pending.desiredTimeframe
      : preferredTimeframe;
    const source = sourceCandlesForTimeframe(state, nextTimeframe);
    const nextCursor = pending.desiredCursor && source.length > 0 &&
      replayHistoryStartsAfter(source, pending.desiredCursor, pending.episodeStartedAt)
      ? replayCursorForEpisode(source, pending.episodeStartedAt)
      : pending.desiredCursor ?? replayCursorForEpisode(source, pending.episodeStartedAt);
    pendingImportedReplayRestore.current = undefined;
    setTimeframe(nextTimeframe);
    setImportedCursor(nextCursor);
  });

  function invalidatePendingImportedReplayRestore() {
    importedReplayInteractionGeneration.current += 1;
    pendingImportedReplayRestore.current = undefined;
  }

  // Seed an upgraded owner once. Publications made by this effect are outputs,
  // not reasons to restart the read or forget successful historical quotes.
  // Passive effects of the first commit can run before its corrective render.
  const carriedQuotes = useEffectEvent(() => listBatch?.initial && acceptedInitial.current !== listBatch ? undefined : listBatch?.values);
  // Deliver holdings first, then non-held statuses. Requests are bounded and never
  // imply that a real history was loaded. A failed projection uses the normal reader.
  useEffect(() => {
    if ((!hydrated && !directoryPage) || !quotedEntry) return;
    const controller = new AbortController();
    const { signal } = controller;
    const items = new Map<string, MarketProjection>(carriedQuotes());
    const day = roomTodayKey();
    const failed: string[] = [];
    const publishGroups = async () => {
      for (const holding of [true, false]) {
        const inventory = directoryPage
          ? directoryPage.liveDirectory.instruments.filter(x => x.open === holding)
          : rawImportedInstruments.filter(x => currentHoldingInstrumentIds.has(x.instrument.id) === holding);
        const group = inventory.filter(item => !items.has(item.instrument.id));
        if (!group.length) continue;
        for (let offset = 0; offset < group.length; offset += 8) {
          if (signal.aborted) return;
          const inputs = group.slice(offset, offset + 8).flatMap(summary => {
            const { id, market, currency } = summary.instrument;
            try {
              const range = "executions" in summary
                ? marketRanges(summary, trustedMarketEpisodes(summary).openHint).daily
                : requiredMarketDataRange(summary.firstAt, summary.lastAt, { open: summary.open, market: supportedMarket(market) });
              return [{ id, market, currency, ...range }];
            } catch {
              failed.push(id);
              return [];
            }
          });
          if (!inputs.length) continue;
          const batch = await marketReadScheduler.read(
            "library-market:" + JSON.stringify(inputs),
            readSignal => readMarketBatch(inputs, readSignal), signal, "background",
          ).catch(() => []);
          if (signal.aborted) return;
          if (!batch.length) {
            failed.push(...inputs.map(item => item.id), ...group.slice(offset + 8).map(item => item.instrument.id));
            break;
          }
          inputs.forEach(({ id }, index) => {
            const quote = batch[index];
            if (quote) items.set(id, quote);
            else failed.push(id);
          });
        }
        if (!signal.aborted) setQuoteBatch({ owner: quotedEntry, day, values: new Map(items), retryIds: failed.slice() });
      }
    };
    void publishGroups();
    return () => controller.abort();
  }, [hydrated, directoryPage, quotedEntry, currentHoldingInstrumentIds, rawImportedInstruments, marketReadScheduler]);

  const dialogDailyId = dataTarget?.instrument.id;
  const replayDailyId = activeView === "review" ? selectedRawImportedInstrument?.instrument.id : undefined;
  const limitDaily = Boolean(quotedEntry && (activeView === "library" || activeView === "review"));
  // In full-inventory mode the separate interactive subscriber promotes the
  // selected read. A focus change must not cancel the other stocks in flight.
  const historyPriorityId = limitDaily ? dialogDailyId ?? replayDailyId ?? detailDailyId : undefined;
  const retryKey = JSON.stringify(listBatch?.retryIds ?? []);
  const requestedHistory = useMemo(() => {
    if (!limitDaily) return undefined;
    const ids = new Set<string>(JSON.parse(retryKey));
    if (detailDailyId) ids.add(detailDailyId);
    if (dialogDailyId) ids.add(dialogDailyId);
    if (replayDailyId) ids.add(replayDailyId);
    return ids;
  }, [limitDaily, detailDailyId, dialogDailyId, replayDailyId, retryKey]);

  useEffect(() => {
    if (!hydrated && !directoryPage) return;
    const historyInstruments: MarketHistorySource[] = directoryPage ? directoryPage.liveDirectory.instruments : rawImportedInstruments;
    if (historyInstruments.length === 0) {
      marketHydrationKeys.current.clear();
      marketIntradayKeys.current.clear();
      return;
    }
    let active = true;
    const controller = new AbortController();
    const repository = marketDataRepository;
    if (requestedHistory?.size === 0) return;
    const currentHydrationKeys = new Map(
      historyInstruments.map((summary) => [
        summary.instrument.id,
        `${summary.instrument.id}:${summary.tradeCount}:${summary.firstTradeAt}:${summary.lastTradeAt}`,
      ]),
    );
    const summariesToHydrate = historyInstruments.filter((summary) => {
      const id = summary.instrument.id;
      if (requestedHistory && !requestedHistory.has(id)) return false;
      const key = currentHydrationKeys.get(id);
      return (
        marketHydrationKeys.current.get(id) !== key &&
        marketHydrationInFlight.current.get(id)?.key !== key
      );
    });
    if (summariesToHydrate.length === 0) return;
    const runId = ++marketHydrationRunSequence.current;
    const ownedKeys = new Map(
      summariesToHydrate.map((summary) => {
        const id = summary.instrument.id;
        const key = currentHydrationKeys.get(id)!;
        marketHydrationInFlight.current.set(id, { key, runId });
        return [id, key] as const;
      }),
    );
    const priorityInstrumentId = historyPriorityId ?? selectedHydrationInstrument();
    const selectedSummary = summariesToHydrate.find(summary => summary.instrument.id === priorityInstrumentId);
    const hydrateMarketState = async (summary: MarketHistorySource) => {
      const id = summary.instrument.id;
      const key = ownedKeys.get(id);
      let state: InstrumentMarketState;
      try {
        state = applyPersistedMarketDataJob(
          await readInstrumentMarketState(summary, repository, {
            ...("executions" in summary ? trustedMarketEpisodes(summary) : {}),
            priority: requestedHistory && id === priorityInstrumentId ? "interactive" : undefined,
            signal: controller.signal,
            scheduler: marketReadScheduler,
          }),
          marketDataJobsRef.current[summary.instrument.id],
        );
      } catch (error) {
        if (!active || isAbortError(error)) {
          return;
        }
        state = failedMarketRead(currentMarketState(id) ?? emptyMarketState(), false, error);
      }
      if (
        !active ||
        !key ||
        marketHydrationInFlight.current.get(id)?.runId !== runId
      ) {
        return;
      }
      // Only a successfully owned read may advance the durable hydration key.
      // Cleanup removes this ownership, so an interrupted read is retried by
      // the next inventory effect.
      if (!quotedEntry || state.dailyStatus !== "storage-error") marketHydrationKeys.current.set(id, key);
      marketHydrationInFlight.current.delete(id);
      setMarketStates((current) => ({
        ...current,
        [id]: state,
      }));
      restoreHydratedEpisode([{ instrumentId: id, state }]);
      setHydratedMarketIds(current => new Set([...current, id]));
    };
    const currentHoldingSummaries = summariesToHydrate.filter(summary =>
      currentHoldingInstrumentIds.has(summary.instrument.id),
    );
    const historicalSummaries = summariesToHydrate.filter(summary =>
      !currentHoldingInstrumentIds.has(summary.instrument.id),
    );
    const selectedHolding = currentHoldingSummaries.find(summary => summary === selectedSummary);
    const selectedHistorical = historicalSummaries.find(summary => summary === selectedSummary);
    const orderedSummaries = [
      ...(selectedHolding ? [selectedHolding] : []),
      ...currentHoldingSummaries.filter(summary => summary !== selectedHolding),
      ...(selectedHistorical ? [selectedHistorical] : []),
      ...historicalSummaries.filter(summary => summary !== selectedHistorical),
    ];
    void Promise.all(orderedSummaries.map(hydrateMarketState));
    return () => {
      active = false;
      controller.abort();
      for (const [id, key] of ownedKeys) {
        const current = marketHydrationInFlight.current.get(id);
        if (current?.runId === runId && current.key === key) {
          marketHydrationInFlight.current.delete(id);
        }
      }
    };
  }, [
    hydrated, directoryPage,
    currentHoldingInstrumentIds,
    rawImportedInstrumentHydrationKey,
    requestedHistory,
    quotedEntry, historyPriorityId,
    marketDataRepository,
    marketReadScheduler,
    marketReadAttempt,
  ]);

  const selectedMarketHydrated = selectedRawImportedInstrument
    ? hydratedMarketIds.has(selectedRawImportedInstrument.instrument.id)
    : false;

  const selectedDailySummary = useEffectEvent(() => selectedRawImportedInstrument);
  useEffect(() => {
    if (!hydrated || activeView !== "review") return;
    const summary = selectedDailySummary();
    if (!summary || (selectedMarketHydrated && marketHydrationKeys.current.get(summary.instrument.id) === selectedMarketHydrationKey)) return;
    const controller = new AbortController();
    // Inventory owns publication; this subscriber only promotes the shared read.
    void readInstrumentMarketState(summary, marketDataRepository, {
      ...trustedMarketEpisodes(summary),
      signal: controller.signal,
      scheduler: marketReadScheduler,
      priority: "interactive",
    }).catch(() => undefined);
    return () => controller.abort();
  }, [hydrated, activeView, selectedMarketHydrated, selectedMarketHydrationKey, marketDataRepository, marketReadScheduler]);

  // Intraday data belongs to the replay consumer. The dashboard and library
  // can render from daily candles alone; opening an imported replay starts one
  // bounded, deduplicated intraday read for the selected instrument.
  useEffect(() => {
    if (
      !hydrated ||
      activeView !== "review" ||
      !selectedRawImportedInstrument ||
      !selectedMarketHydrated
    ) {
      return;
    }
    const summary = selectedRawImportedInstrument;
    const instrumentId = summary.instrument.id;
    const key = `${instrumentId}:${summary.tradeCount}:${summary.firstTradeAt}:${summary.lastTradeAt}`;
    if (
      marketIntradayKeys.current.get(instrumentId) === key ||
      marketIntradayInFlight.current.get(instrumentId)?.key === key
    ) {
      return;
    }
    const runId = ++marketIntradayRunSequence.current;
    const controller = new AbortController();
    marketIntradayInFlight.current.set(instrumentId, { key, runId });
    let active = true;
    void readInstrumentMarketState(summary, marketDataRepository, {
      ...trustedMarketEpisodes(summary),
      includeDaily: false,
      includeIntraday: true,
      signal: controller.signal,
      scheduler: marketReadScheduler,
      priority: "interactive",
    })
      .then((intradayState) => {
        if (
          !active ||
          marketIntradayInFlight.current.get(instrumentId)?.runId !== runId
        ) {
          return;
        }
        marketIntradayKeys.current.set(instrumentId, key);
        const previous = currentMarketState(instrumentId) ?? emptyMarketState();
        const hasIntradayData =
          intradayState.intraday.length > 0 ||
          intradayState.intradayCoverage.length > 0;
        const mergedState: InstrumentMarketState = {
          ...previous,
          intradayReadIssue: undefined,
          retainedIntradayAfterEmptyRead: !hasIntradayData,
          intraday: hasIntradayData ? intradayState.intraday : previous.intraday,
          intradayInterval: hasIntradayData
            ? intradayState.intradayInterval
            : previous.intradayInterval,
          // An empty optional read must not erase a persisted provider
          // failure or a previously usable cache.
          intradayStatus: hasIntradayData || previous.intradayStatus === "not-requested"
            ? intradayState.intradayStatus
            : previous.intradayStatus,
          intradayCoverage: hasIntradayData
            ? intradayState.intradayCoverage
            : previous.intradayCoverage,
          intradayMessage: hasIntradayData
            ? intradayState.intradayMessage
            : previous.intradayMessage,
          intradayError: hasIntradayData
            ? intradayState.intradayError
            : previous.intradayError,
        };
        setMarketStates((current) => ({
          ...current,
          [instrumentId]: {
            ...(current[instrumentId] ?? previous),
            ...mergedState,
          },
        }));
        restorePendingImportedReplay(mergedState);
        setMarketIntradayReadyKeys(current => ({ ...current, [instrumentId]: key }));
      })
      .catch((error: unknown) => {
        if (
          !active ||
          isAbortError(error) ||
          marketIntradayInFlight.current.get(instrumentId)?.runId !== runId
        ) {
          return;
        }
        marketIntradayKeys.current.set(instrumentId, key);
        const previous = currentMarketState(instrumentId) ?? emptyMarketState();
        setMarketStates(current => ({
          ...current,
          [instrumentId]: failedMarketRead(current[instrumentId] ?? previous, true, error),
        }));
        restorePendingImportedReplay(failedMarketRead(previous, true, error));
        setMarketIntradayReadyKeys(current => ({ ...current, [instrumentId]: key }));
      })
      .finally(() => {
        if (marketIntradayInFlight.current.get(instrumentId)?.runId === runId) {
          marketIntradayInFlight.current.delete(instrumentId);
        }
      });
    return () => {
      active = false;
      controller.abort();
      const current = marketIntradayInFlight.current.get(instrumentId);
      if (current?.runId === runId && current.key === key) {
        marketIntradayInFlight.current.delete(instrumentId);
      }
    };
  }, [
    activeView,
    hydrated,
    selectedMarketHydrated,
    marketDataRepository,
    marketReadScheduler,
    selectedRawImportedInstrument,
  ]);

  const retryMarketController = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => {
    retryMarketController.current?.abort();
    retryMarketController.current = null;
  }, [activeView, selectedReplayIdentity, selectedMarketHydrationKey, marketDataRepository]);

  async function retryMarketRead(target: Timeframe) {
    const summary = selectedRawImportedInstrument;
    if (!summary || !selectedMarketHydrationKey || retryMarketController.current) return;
    const id = summary.instrument.id;
    const intraday = isIntradayTimeframe(target);
    const inFlight = intraday ? marketIntradayInFlight : marketHydrationInFlight;
    if (inFlight.current.has(id) || marketDataAbortControllers.current[id]) return;
    const sequence = marketDataRequestSequences.current[id];
    const controller = new AbortController();
    retryMarketController.current = controller;
    const stale = () => controller.signal.aborted || marketDataRequestSequences.current[id] !== sequence || inFlight.current.has(id);
    try {
      const state = await readInstrumentMarketState(summary, marketDataRepository, {
        ...currentMarketEpisodes(summary),
        includeDaily: !intraday,
        includeIntraday: intraday,
        signal: controller.signal,
        scheduler: marketReadScheduler,
        priority: "interactive",
      });
      if (stale()) return;
      const keys = intraday ? marketIntradayKeys : marketHydrationKeys;
      keys.current.set(id, selectedMarketHydrationKey);
      const next = applyPersistedMarketDataJob(state, marketDataJobsRef.current[id]);
      setMarketStates(current => {
        const previous = current[id];
        if (!previous) return current;
        const updated = intraday ? {
          ...previous,
          intradayReadIssue: undefined,
          retainedIntradayAfterEmptyRead: !next.intraday.length,
          intraday: next.intraday.length ? next.intraday : previous.intraday,
          intradayInterval: next.intraday.length ? next.intradayInterval : previous.intradayInterval,
          intradayCoverage: next.intraday.length || !previous.intraday.length ? next.intradayCoverage : previous.intradayCoverage,
          intradayStatus: next.intradayStatus,
          intradayMessage: next.intradayMessage,
          intradayError: next.intradayError,
        } : {
          ...previous,
          dailyReadFailed: false,
          dailyReadIssue: undefined,
          daily: next.daily.length ? next.daily : previous.daily,
          dailyCoverage: next.daily.length || !previous.daily.length ? next.dailyCoverage : previous.dailyCoverage,
          dailyStatus: next.dailyStatus,
          dailyMessage: next.dailyMessage,
          dailyError: next.dailyError,
        };
        return { ...current, [id]: updated };
      });
    } catch (error) {
      if (stale() || isAbortError(error)) return;
      setMarketStates(current => current[id]
        ? { ...current, [id]: failedMarketRead(current[id], intraday, error) }
        : current);
    } finally {
      if (retryMarketController.current === controller) retryMarketController.current = null;
    }
  }

  function setDrawingSaveError(episodeId: string, message: string) {
    drawingSaveErrorsRef.current[episodeId] = message;
    setDrawingSaveErrors((current) => ({ ...current, [episodeId]: message }));
  }

  function clearDrawingSaveError(episodeId: string) {
    delete drawingSaveErrorsRef.current[episodeId];
    setDrawingSaveErrors((current) => {
      if (!(episodeId in current)) return current;
      const next = { ...current };
      delete next[episodeId];
      return next;
    });
  }

  function enqueueDrawingState(state: EpisodeReviewState): Promise<void> {
    const episodeId = state.episodeId;
    drawingDraftsRef.current[episodeId] = state;
    const sequence = (drawingSaveSequencesRef.current[episodeId] ?? 0) + 1;
    drawingSaveSequencesRef.current[episodeId] = sequence;
    setDrawingSavePending((current) => ({ ...current, [episodeId]: true }));

    const previous = drawingSaveQueuesRef.current[episodeId] ?? Promise.resolve();
    const operation = previous
      .catch(() => undefined)
      .then(async () => {
        if (drawingSaveSequencesRef.current[episodeId] !== sequence) return;
        await storageClient.putReviewState(state);
        if (drawingSaveSequencesRef.current[episodeId] !== sequence) return;
        setReviewStates((current) => ({ ...current, [episodeId]: state }));
        clearDrawingSaveError(episodeId);
      });
    drawingSaveQueuesRef.current[episodeId] = operation;
    void operation.then(
      () => {
        if (drawingSaveSequencesRef.current[episodeId] === sequence) {
          setDrawingSavePending((current) => ({ ...current, [episodeId]: false }));
        }
      },
      (error) => {
        if (drawingSaveSequencesRef.current[episodeId] === sequence) {
          setDrawingSavePending((current) => ({ ...current, [episodeId]: false }));
          setDrawingSaveError(
            episodeId,
            error?.status === 503 ? "服务暂不可用（503）" : "未收到服务端确认",
          );
        }
      },
    );
    return operation;
  }

  // Observe the latest mirror write without enqueueing a second write on exit.
  const awaitReviewState = useCallback(async (episodeId: string) => {
    let operation;
    do {
      operation = drawingSaveQueuesRef.current[episodeId];
      await operation?.catch(() => undefined);
    } while (operation !== drawingSaveQueuesRef.current[episodeId]);
    return !drawingSaveErrorsRef.current[episodeId];
  }, []);

  function retryDrawingState(episodeId: string): Promise<void> {
    const draft = drawingDraftsRef.current[episodeId];
    return draft ? enqueueDrawingState(draft) : Promise.resolve();
  }

  async function flushLatestDrawingState(state: EpisodeReviewState) {
    let operation = enqueueDrawingState(state);
    let expectedSequence = drawingSaveSequencesRef.current[state.episodeId] ?? 0;
    for (;;) {
      await operation;
      const latestOperation = drawingSaveQueuesRef.current[state.episodeId];
      const latestSequence = drawingSaveSequencesRef.current[state.episodeId] ?? 0;
      if (latestSequence === expectedSequence && latestOperation === operation) {
        return;
      }
      if (latestOperation && latestOperation !== operation) {
        operation = latestOperation;
        expectedSequence = latestSequence;
        continue;
      }
      const candidate = drawingDraftsRef.current[state.episodeId] ?? state;
      operation = enqueueDrawingState(candidate);
      expectedSequence = drawingSaveSequencesRef.current[state.episodeId] ?? 0;
    }
  }

  function enqueueImportedTimeframeState(nextTimeframe: Timeframe) {
    const episodeId = selectedEpisode?.id;
    if (
      activeView !== "review" ||
      libraryDataScope.isScoped ||
      !hydrated ||
      restoring ||
      !episodeId ||
      episodeId !== activeEpisodeId ||
      drawingEpisodeRef.current !== episodeId
    ) return;
    // Recall owns the live chart. Mirror only the explicit period change into
    // the legacy state, retaining that episode's own cursor, panel and drawings.
    const stored = drawingDraftsRef.current[episodeId] ?? reviewStates[episodeId];
    void enqueueDrawingState({
      version: 2,
      episodeId,
      replayCursor: stored?.replayCursor ?? effectiveImportedCursor,
      timeframe: nextTimeframe,
      activePanelTab: stored?.activePanelTab ?? activePanelTab,
      drawings: stored?.drawings ?? drawingHistory.present,
    });
  }

  useEffect(() => {
    // Only the demo chart is edited through the parent state. Hydrating an
    // imported chart or receiving new quotes is not a user edit.
    if (
      !showDemo ||
      activeEpisodeId !== REVIEW_ID ||
      selectedImportedInstrument ||
      activeView !== "review" ||
      libraryDataScope.isScoped ||
      !hydrated ||
      restoring ||
      (quotedEntry && !selectedMarketHydrated) ||
      drawingEpisodeRef.current !== activeEpisodeId
    ) return;
    const state: EpisodeReviewState = {
      version: 2,
      episodeId: activeEpisodeId,
      replayCursor: activeCursor,
      timeframe,
      activePanelTab,
      drawings: drawingHistory.present,
    };
    void enqueueDrawingState(state);
  }, [
    activeView,
    quotedEntry,
    selectedMarketHydrated,
    activeCursor,
    activeEpisodeId,
    activePanelTab,
    drawingHistory.present,
    hydrated,
    restoring,
    storageClient,
    timeframe,
    showDemo,
    selectedImportedInstrument,
    libraryDataScope.isScoped,
  ]);

  useEffect(() => {
    if (activeView !== "review" || !activeEpisodeId) return;
    const draft = drawingDraftsRef.current[activeEpisodeId];
    if (!draft) return;
    setDrawingHistory((current) =>
      current.present === draft.drawings
        ? current
        : createDrawingHistory(draft.drawings),
    );
  }, [activeEpisodeId, activeView]);

  useEffect(() => {
    if (!playing) return;
    if (selectedImportedInstrument) {
      if (!importedCanGoForward) {
        const timeout = window.setTimeout(() => setPlaying(false), 0);
        return () => window.clearTimeout(timeout);
      }
      const timeout = window.setTimeout(() => {
        const next =
          importedTimelineCandles.find(
            (candle) => candleKnowledgeAt(candle) > activeCursor,
          )
            ? candleKnowledgeAt(
                importedTimelineCandles.find(
                  (candle) => candleKnowledgeAt(candle) > activeCursor,
                )!,
              )
            : activeCursor;
        setImportedCursor(next);
        if (
          !importedTimelineCandles.some(
            (candle) => candleKnowledgeAt(candle) > next,
          )
        ) {
          setPlaying(false);
        }
      }, speed);
      return () => window.clearTimeout(timeout);
    }
    if (!frame.canGoForward || stepping || restoring) return;
    const timeout = window.setTimeout(() => {
      const requestId = ++replayRequestSequence.current;
      setStepping(true);
      setReplayError(null);
      void fetchDemoFrame("next", frame.cursor)
        .then((nextFrame) => {
          if (requestId !== replayRequestSequence.current) return;
          setFrame(nextFrame);
          if (!nextFrame.canGoForward) setPlaying(false);
        })
        .catch(() => {
          if (requestId !== replayRequestSequence.current) return;
          setPlaying(false);
          setReplayError("回放数据暂时无法读取，请重试。");
        })
        .finally(() => {
          if (requestId === replayRequestSequence.current) {
            setStepping(false);
          }
        });
    }, speed);
    return () => window.clearTimeout(timeout);
  }, [
    frame.canGoForward,
    frame.cursor,
    importedCanGoForward,
    activeCursor,
    importedTimelineCandles,
    playing,
    restoring,
    selectedImportedInstrument,
    speed,
    stepping,
  ]);

  useEffect(
    () => () => {
      refreshCancellation.current.cancelAll();
      for (const controller of Object.values(
        marketDataAbortControllers.current,
      )) {
        controller.abort();
      }
    },
    [],
  );

  function refreshSavedGlobalMarketSummary() {
    const inventory: GlobalMarketRefreshInventoryItem[] =
      buildInstrumentTradeSummaries(currentExecutionSnapshot()).map(
        ({ instrument }) => ({
          instrumentId: instrument.id,
          symbol: instrument.symbol,
          market: instrument.market,
        }),
      );
    const summary = summarizePersistedMarketDataJobs(
      Object.values(marketDataJobsRef.current),
      inventory,
    );
    setFailedMarketDataIds((current) =>
      activeMarketRefreshRuns.current.has("all")
        ? current
        : summary.retryableInstrumentIds,
    );
    setMarketDataRefresh((current) => {
      // A single-stock completion may race an explicitly running global
      // batch. Its durable job is still useful for the next batch summary,
      // but it must never replace the batch progress in the header.
      if (
        current.running ||
        activeMarketRefreshRuns.current.has("all")
      ) {
        return current;
      }
      return {
        ...EMPTY_MARKET_DATA_REFRESH,
        total: summary.total,
        processed: summary.processed,
        completed: summary.completed,
        partial: summary.partial,
        failed: summary.failed,
        retryable: summary.retryable,
        failureDetails: summary.failureDetails,
        unfinishedInstrumentIds: summary.unfinishedInstrumentIds,
        unfinishedDetails: summary.unfinishedDetails,
        // The terminal counts are reconstructed from durable per-instrument
        // jobs. Keep the label explicit so it cannot be read as a new batch
        // total when this was a single-stock refresh or a retry subset.
        restored: true,
      };
    });
  }

  function cancelMarketDataUpdate() {
    const run = [...activeMarketRefreshRuns.current.values()].find(
      (candidate) => candidate.globalRefresh,
    );
    if (!run) return;
    refreshCancellation.current.cancel(run.key);
    for (const instrumentId of run.snapshotIds) {
      marketDataAbortControllers.current[instrumentId]?.abort();
    }
  }

  async function startMarketDataUpdate(
    instrumentIds?: readonly string[],
    options: MarketDataUpdateOptions = {},
  ): Promise<boolean> {
    let started = false;
    await withGlobalMarketRefreshLock(
      async () => {
        started = true;
        await runMarketDataUpdate(instrumentIds, options);
      },
      () => setNavigationNotice(
        activeMarketRefreshRuns.current.size > 0
          ? "当前页面正在更新行情，请等待完成。"
          : "其他页面正在更新行情，请稍后再试。",
      ),
    );
    return started;
  }

  async function runMarketDataUpdate(
    instrumentIds?: readonly string[],
    options: MarketDataUpdateOptions = {},
  ) {
    // Snapshot both the inventory and its derived summaries before any
    // provider work starts. Imports completed during this run are reported and
    // picked up by the next explicit batch instead of changing the work set
    // underneath the queue.
    const snapshotExecutions = options.executions ?? currentExecutionSnapshot();
    const snapshotSummaries = buildInstrumentTradeSummaries(snapshotExecutions);
    const uniqueInstrumentIds = [
      ...new Set(
        instrumentIds ?? snapshotSummaries.map((summary) => summary.instrument.id),
      ),
    ];
    if (uniqueInstrumentIds.length === 0) return;
    const includeIntraday = options.includeIntraday !== false;
    const mode = includeIntraday ? "full" : "daily";
    // The full inventory is the baseline for "new imports" even when this
    // run is a retry subset. A retry should not report every untouched stock
    // as newly imported merely because it was outside its target set.
    const inventorySnapshotIds = new Set(
      snapshotSummaries.map((summary) => summary.instrument.id),
    );
    // Single-stock imports share global progress and cancellation, but keep
    // the direct, cache-first download policy of a single instrument.
    const globalRefresh = Boolean(options.batch || options.automaticImport);
    const key = globalRefresh
      ? includeIntraday ? "all" : "all:daily"
      : `instrument:${mode}:${[...uniqueInstrumentIds].sort().join(",")}`;
    const globalRun = [...activeMarketRefreshRuns.current.values()].find(
      (run) => run.globalRefresh && run.includeIntraday === includeIntraday,
    );
    if (
      globalRun &&
      !globalRefresh &&
      uniqueInstrumentIds.some((id) => globalRun.snapshotIds.has(id))
    ) {
      return globalRun.promise;
    }
    const existingRun = activeMarketRefreshRuns.current.get(key);
    if (existingRun) return existingRun.promise;
    const cancellation = refreshCancellation.current.begin(key);
    if (cancellation.duplicate) {
      return activeMarketRefreshRuns.current.get(key)?.promise;
    }
    const snapshotIds = new Set(uniqueInstrumentIds);
    let resolveCompletion!: () => void;
    const completion = new Promise<void>((resolve) => {
      resolveCompletion = resolve;
    });
    activeMarketRefreshRuns.current.set(key, {
      key,
      controller: cancellation.controller,
      promise: completion,
      snapshotIds,
      globalRefresh,
      includeIntraday,
    });
    try {
    const executions = snapshotExecutions;
    const summariesById = new Map(
      buildInstrumentTradeSummaries(executions).map((item) => [
        item.instrument.id,
        item,
      ]),
    );
    const marketDataFetcher = options.batch
      ? createMarketDataFetcher((input, init) =>
          fetch(input, { ...init, cache: "no-store" }),
        )
      : fetch;
    const refreshSnapshots = new Map<string, MarketDataRefreshSnapshot>();
    const cancelledRestoreWrites: Promise<void>[] = [];
    const cancelledRestoreStorageFailures = new Set<string>();

    if (globalRefresh) {
      setFailedMarketDataIds([]);
      setMarketDataRefresh({
        ...EMPTY_MARKET_DATA_REFRESH,
        running: true,
        total: uniqueInstrumentIds.length,
      });
    }

    const restoreCancelledSnapshot = (instrumentId: string) => {
      const snapshot = refreshSnapshots.get(instrumentId);
      if (
        !snapshot ||
        marketDataRequestSequences.current[instrumentId] !== snapshot.sequence
      ) {
        return;
      }
      const restoreStatus = (
        status: MarketDataSyncStatus,
        hasData: boolean,
      ): MarketDataSyncStatus =>
        status === "syncing"
          ? hasData
            ? "stale"
            : "not-requested"
          : status;
      const restored = {
        ...snapshot.state,
        dailyStatus: restoreStatus(
          snapshot.state.dailyStatus,
          Boolean(
            snapshot.state.daily.length || snapshot.state.dailyCoverage.length,
          ),
        ),
        intradayStatus: restoreStatus(
          snapshot.state.intradayStatus,
          Boolean(
            snapshot.state.intraday.length ||
              snapshot.state.intradayCoverage.length,
          ),
        ),
        dailyMessage:
          snapshot.state.dailyMessage ?? "行情更新已取消，保留原有日线缓存。",
        intradayMessage:
          snapshot.state.intradayMessage ?? "行情更新已取消，保留原有小时线缓存。",
      };
      setMarketStates((current) =>
        marketDataRequestSequences.current[instrumentId] === snapshot.sequence
          ? { ...current, [instrumentId]: restored }
          : current,
      );
      const summary = summariesById.get(instrumentId);
      if (!summary) return;
      const cancelledMessage = "本次行情更新已取消，原有本地缓存已保留；可再次恢复。";
      const previousJob = snapshot.job;
      // A cancelled recovery must remain recoverable. Preserve a terminal
      // saved job exactly; for a missing or unfinished job, record the new
      // attempt as not-requested so it remains outside failed/retry counts.
      const job: MarketDataJob = previousJob &&
        !isUnfinishedMarketDataJob(previousJob)
        ? previousJob
        : {
            instrumentId,
            symbol: summary.instrument.symbol,
            market: summary.instrument.market,
            requestedAt: new Date().toISOString(),
            status: "not-requested",
            message: cancelledMessage,
            intervals: (previousJob?.intervals.length
              ? previousJob.intervals
              : [
                  { interval: "1D" as const, status: "not-requested" as const },
                  { interval: "1h" as const, status: "not-requested" as const },
                ]
            ).map((interval) =>
              interval.status === "syncing" || interval.status === "not-requested"
                ? {
                    ...interval,
                    status: "not-requested" as const,
                    message: cancelledMessage,
                    error: undefined,
                  }
                : interval,
            ),
          };
      if (marketDataRequestSequences.current[instrumentId] !== snapshot.sequence) {
        return;
      }
      marketDataJobsRef.current[instrumentId] = job;
      setMarketDataJobs((current) => ({ ...current, [instrumentId]: job }));
      const persistRestore = async () => {
        if (marketDataRequestSequences.current[instrumentId] !== snapshot.sequence) {
          return;
        }
        try {
          await storageClient.putMarketDataJob(job);
        } catch {
          if (marketDataRequestSequences.current[instrumentId] !== snapshot.sequence) {
            return;
          }
          const message = "行情缓存已保留，但取消后的同步状态未能保存；请重试该标的。";
          cancelledRestoreStorageFailures.add(instrumentId);
          const failedJob: MarketDataJob = {
            ...job,
            status: "storage-error",
            message,
            intervals: job.intervals.map((interval) => ({
              ...interval,
              status: "storage-error",
              message,
            })),
          };
          marketDataJobsRef.current[instrumentId] = failedJob;
          setMarketDataJobs((current) => ({
            ...current,
            [instrumentId]: failedJob,
          }));
          setMarketStates((current) => {
            const state = current[instrumentId];
            if (!state) return current;
            return {
              ...current,
              [instrumentId]: {
                ...state,
                dailyStatus: "storage-error",
                intradayStatus: "storage-error",
                dailyMessage: message,
                intradayMessage: message,
              },
            };
          });
          setImportError(message);
        }
      };
      cancelledRestoreWrites.push(persistRestore());
    };

    const results = await runRefreshQueue<string, MarketDataRefreshOutcome>(
      uniqueInstrumentIds,
      async (instrumentId) => {
        const summary = summariesById.get(instrumentId);
        if (!summary) {
          throw new Error(`找不到待更新的标的：${instrumentId}`);
        }
        if (globalRefresh) {
          setMarketDataRefresh((current) => ({
            ...current,
            current: summary.instrument.name,
          }));
        }
        const requestSequence =
          (marketDataRequestSequences.current[instrumentId] ?? 0) + 1;
        marketDataRequestSequences.current[instrumentId] = requestSequence;
        marketDataAbortControllers.current[instrumentId]?.abort();
        const abortController = new AbortController();
        marketDataAbortControllers.current[instrumentId] = abortController;
        if (globalRefresh) {
          refreshSnapshots.set(instrumentId, {
            state: marketStates[instrumentId] ?? emptyMarketState(),
            sequence: requestSequence,
            job: marketDataJobsRef.current[instrumentId],
          });
        }
        const requestSignal = composeAbortSignals(
          cancellation.signal,
          abortController.signal,
        );
        const repository = marketDataRepository;
        let cached = marketStates[instrumentId] ?? emptyMarketState();
        try {
          const includeIntraday = options.includeIntraday !== false;
          cached = await readInstrumentMarketState(summary, repository, {
            includeIntraday,
            signal: requestSignal,
            scheduler: marketReadScheduler,
            priority: options.priority,
          });
          if (!includeIntraday) {
            const retained = marketStates[instrumentId] ?? emptyMarketState();
            cached = {
              ...retained,
              daily: cached.daily,
              dailyStatus: cached.dailyStatus,
              dailyCoverage: cached.dailyCoverage,
              dailyReadIssue: cached.dailyReadIssue,
              dailyReadFailed: cached.dailyReadFailed,
              dailyMessage: cached.dailyMessage,
              dailyError: cached.dailyError,
            };
          }
        } catch (error) {
          if (
            cancellation.signal.aborted ||
            marketDataRequestSequences.current[instrumentId] !== requestSequence ||
            isAbortError(error)
          ) {
            throw error;
          }
          const retained = marketStates[instrumentId] ?? emptyMarketState();
          const failure = marketReadFailure(
            error,
            "storage-error",
            "无法读取本地行情缓存",
          );
          cached = {
            ...retained,
            dailyStatus: "storage-error",
            dailyMessage: retained.daily.length > 0
              ? `${failure.message}，已保留原有行情`
              : failure.message,
            dailyError: failure,
            ...(options.includeIntraday === false ? {} : {
              intradayStatus: "storage-error" as const,
              intradayMessage: retained.intraday.length > 0
                ? `${failure.message}，已保留原有行情`
                : failure.message,
              intradayError: failure,
            }),
          };
        }
        if (
          cancellation.signal.aborted ||
          marketDataRequestSequences.current[instrumentId] !==
          requestSequence
        ) {
          if (cancellation.signal.aborted) {
            throw cancellation.signal.reason ?? new DOMException("行情更新已取消", "AbortError");
          }
          throw new DOMException("行情更新已被较新的请求取代", "AbortError");
        }
        const includeIntraday = options.includeIntraday !== false;
        setMarketStates((current) => ({
          ...current,
          [instrumentId]: {
            ...cached,
            dailyStatus: "syncing",
            dailyMessage: undefined,
            dailyError: undefined,
            ...(includeIntraday ? {
              intradayStatus: "syncing" as const,
              intradayMessage: undefined,
              intradayError: undefined,
            } : {}),
          },
        }));

        const { instrument } = summary;
        const market = supportedMarket(instrument.market);
        const historicalIdentity = resolveHistoricalInstrumentIdentity({
          market: instrument.market,
          symbol: instrument.symbol,
          name: instrument.name,
          executedAt: summary.executions.map(
            (execution) => execution.executedAt,
          ),
        });
        const marketDataSymbol =
          historicalIdentity?.marketDataSymbol ?? instrument.symbol;
        const ranges = marketRanges(summary);
        const summaryEpisodes = sortedEpisodes(summary);
        const intradayRanges = market
          ? buildIntradaySyncRanges(summaryEpisodes, market)
          : [];
        const requestedAt = new Date().toISOString();
        try {
          await storageClient.putMarketDataJob({
            instrumentId,
            symbol: instrument.symbol,
            market: instrument.market,
            requestedAt,
            status: "syncing",
            intervals: [
              { interval: "1D", status: "syncing" },
              ...(includeIntraday
                ? [{ interval: "1h" as const, status: "syncing" as const }]
                : [{
                    interval: "1h" as const,
                    status: cached.intradayStatus,
                    ...(cached.intradayMessage ? { message: cached.intradayMessage } : {}),
                    ...(cached.intradayError ? { error: cached.intradayError } : {}),
                  }]),
            ],
          });
        } catch {
          cached = {
            ...cached,
            dailyStatus: "storage-error",
            dailyMessage: "无法记录本地行情更新状态",
          };
        }
        let metadataPersistenceFailed = false;
        const persistInstrumentName = async (name: string) => {
          if (
            marketDataRequestSequences.current[instrumentId] !==
            requestSequence
          ) {
            return;
          }
          try {
            await storageClient.mergeExecutions({
              instruments: [{
                id: instrumentId,
                market: instrument.market,
                symbol: instrument.symbol,
                name,
                currency: instrument.currency,
              }],
              executions: [],
            });
          } catch {
            metadataPersistenceFailed = true;
            setImportError(
              "已查询到证券新名称，但新名称未能保存；交易库仍保留原名称。",
            );
            return;
          }
          setStoredInstruments((current) => {
            const index = current.findIndex((item) => item.id === instrumentId);
            const base = index >= 0 ? current[index] : instrument;
            const next = { ...base, name };
            if (index < 0) return [...current, next];
            return current.map((item, itemIndex) => itemIndex === index ? next : item);
          });
        };
        const metadataRefresh = historicalIdentity
          ? persistInstrumentName(historicalIdentity.displayName)
            : options.refreshMetadata && market
            ? (() => {
                const existingRefresh = metadataRefreshes.current[instrumentId];
                const refresh = existingRefresh ?? refreshInstrumentMetadata(
                  {
                    market,
                    symbol: instrument.symbol,
                  },
                  {
                    repository: metadataRepository,
                    fetcher: fetch,
                    signal: requestSignal,
                  },
                ).catch(() => undefined);
                if (!existingRefresh) {
                  metadataRefreshes.current[instrumentId] = refresh;
                  void refresh.finally(() => {
                    if (metadataRefreshes.current[instrumentId] === refresh) {
                      delete metadataRefreshes.current[instrumentId];
                    }
                  });
                }
                return refresh.then((metadata) => {
                  if (!metadata) return undefined;
                  if (metadata.localizedName) {
                    setStoredInstruments((current) => {
                      const existing = current.findIndex((item) => item.id === instrumentId);
                      const base = existing >= 0 ? current[existing] : instrument;
                      const projected = localizedInstrumentOverlay(base, metadata);
                      if (existing < 0) return [...current, projected];
                      return current.map((item, index) => index === existing ? projected : item);
                    });
                    // A localized response is an additive display overlay;
                    // do not rewrite any execution's original name.
                    return undefined;
                  }
                  // Preserve the pre-existing canonical-name refresh behavior
                  // for providers that have not supplied a localized overlay.
                  return persistInstrumentName(metadata.name);
                });
              })()
            : Promise.resolve();
        let next = { ...cached };
        let dailyReturnedBeforeCoverageFailure = false;
        if (!market) {
          next = {
            ...next,
            dailyStatus: "source-unavailable",
            dailyMessage: `暂不支持 ${instrument.market} 市场日线行情`,
            dailyError: {
              code: "source-unavailable",
              message: `暂不支持 ${instrument.market} 市场日线行情`,
            },
            ...(includeIntraday ? {
              intradayStatus: "source-unavailable" as const,
              intradayMessage: `暂不支持 ${instrument.market} 市场 1 小时行情`,
              intradayError: {
                code: "source-unavailable",
                message: `暂不支持 ${instrument.market} 市场 1 小时行情`,
              },
            } : {}),
          };
        } else {
          const refreshed = await refreshMarketData({
            instrumentId,
            symbol: marketDataSymbol,
            market,
            currency: instrument.currency,
            dailyRange: ranges.daily,
            hourlyRanges: intradayRanges.length ? intradayRanges : [ranges.intraday],
            repository,
            fetcher: marketDataFetcher,
            signal: requestSignal,
            retryUnavailable: true,
            forceRefresh: Boolean(options.refreshMetadata || options.batch),
            includeIntraday,
            previous: {
              daily: next.daily,
              dailyCoverage: next.dailyCoverage,
              intraday: next.intraday,
              intradayCoverage: next.intradayCoverage,
              intradayInterval: next.intradayInterval,
            },
          });
          next.daily = refreshed.daily.candles;
          dailyReturnedBeforeCoverageFailure = refreshed.daily.refreshErrorSource === "coverage-read" &&
            refreshed.daily.retainedPrevious === false;
          next.dailyCoverage = refreshed.daily.coverage;
          next.dailyStatus = refreshed.daily.status;
          next.dailyError = refreshed.daily.refreshErrorSource === "coverage-read"
            ? refreshed.daily.refreshError ?? refreshed.daily.error
            : refreshed.daily.error ?? refreshed.daily.refreshError;
          next.dailyMessage = refreshed.daily.error
            ? refreshed.daily.refreshErrorSource === "coverage-read"
              ? `日线已获取但覆盖状态读取失败；${refreshed.daily.error.message}`
              : `日线：${refreshed.daily.error.message}`
            : refreshed.daily.refreshErrorSource === "coverage-read"
              ? "日线已获取但覆盖状态读取失败"
              : refreshed.daily.refreshError
                ? `日线：${refreshed.daily.refreshError.message}`
              : refreshed.daily.status === "latest-available"
                ? "尾部仍待补齐，已保留本地行情；可再次更新重试"
                : refreshed.daily.status === "partial"
                  ? "日线更新已完成，仍有缺口"
                  : refreshed.daily.source === "cache"
                    ? "日线已使用本地缓存"
                    : `日线已补齐 ${refreshed.daily.requestedRanges.length} 个缺口`;
          if (includeIntraday) {
            next.retainedIntradayAfterEmptyRead = false;
            next.intradayInterval = refreshed.hourly.interval;
            next.intraday = refreshed.hourly.candles;
            next.intradayCoverage = refreshed.hourly.coverage;
            next.intradayStatus = refreshed.hourly.status;
            next.intradayError = refreshed.hourly.error ?? refreshed.hourly.refreshError;
            next.intradayMessage = refreshed.hourly.error
              ? `1 小时：${refreshed.hourly.error.message}`
              : refreshed.hourly.refreshError
                ? `1 小时：${refreshed.hourly.refreshError.message}`
                : refreshed.hourly.source === "cache"
                ? "1 小时行情已使用本地缓存"
                : `1 小时行情已请求 ${refreshed.hourly.requestedRanges.length} 个区间`;
          }
        }
        // Metadata/job persistence errors must not hide an available daily result behind the initial quote.
        const hadDailyBeforeMetadata = next.dailyStatus !== "storage-error" && next.daily.length > 0;
        await metadataRefresh;
        if (cancellation.signal.aborted) {
          throw cancellation.signal.reason ?? new DOMException("行情更新已取消", "AbortError");
        }
        if (metadataPersistenceFailed) {
          next.dailyStatus = "storage-error";
          next.dailyMessage =
            "证券新名称未能保存，交易库仍保留原名称。";
        }
        if (
          marketDataRequestSequences.current[instrumentId] !==
          requestSequence
        ) {
          throw new DOMException("行情更新已被较新的请求取代", "AbortError");
        }
        let overallStatus = displayMarketDataStatus(
          next.dailyStatus,
          next.intradayStatus,
          {
            hasDailyData: Boolean(next.daily.length),
            hasIntradayData: Boolean(
              next.intraday.length,
            ),
          },
        );
        const completedJob: MarketDataJob = {
          instrumentId,
          symbol: instrument.symbol,
          market: instrument.market,
          requestedAt,
          status: overallStatus,
          ...(next.dailyError ?? next.intradayError
            ? { error: next.dailyError ?? next.intradayError }
            : {}),
          message: [next.dailyMessage, next.intradayMessage]
            .filter(Boolean)
            .join("；"),
          intervals: [
            {
              interval: "1D",
              status: next.dailyStatus,
              message: next.dailyMessage,
              coverageStart: ranges.daily.startDate,
              coverageEnd: ranges.daily.endDate,
              ...(next.dailyError ? { error: next.dailyError } : {}),
            },
            {
              interval: "1h",
              status: next.intradayStatus,
              message: next.intradayMessage,
              coverageStart:
                intradayRanges[0]?.startTime ?? ranges.intraday.startTime,
              coverageEnd:
                intradayRanges.at(-1)?.endTime ?? ranges.intraday.endTime,
              ...(next.intradayError ? { error: next.intradayError } : {}),
            },
          ],
        };
        let persistedTerminalJob = false;
        try {
          await storageClient.putMarketDataJob(completedJob);
          marketDataJobsRef.current[instrumentId] = completedJob;
          persistedTerminalJob = true;
          setMarketDataJobs((current) => ({
            ...current,
            [instrumentId]: completedJob,
          }));
        } catch {
          next.dailyStatus = "storage-error";
          overallStatus = displayMarketDataStatus(
            next.dailyStatus,
            next.intradayStatus,
            {
              hasDailyData: Boolean(next.daily.length),
              hasIntradayData: Boolean(
                next.intraday.length,
              ),
            },
          );
          next.dailyMessage = "行情缓存保留，但同步状态写入失败";
        }
        if (quotedEntry && evidencePublicationRef.current === quotedEntry &&
            (next.dailyStatus !== "storage-error" || hadDailyBeforeMetadata || dailyReturnedBeforeCoverageFailure)) {
          marketHydrationInFlight.current.delete(instrumentId);
          if (dailyReturnedBeforeCoverageFailure) {
            // The read finished, but its coverage still needs a retry.
            marketHydrationKeys.current.delete(instrumentId);
          } else {
            marketHydrationKeys.current.set(instrumentId,
              `${instrumentId}:${summary.tradeCount}:${summary.firstTradeAt}:${summary.lastTradeAt}`);
          }
          setHydratedMarketIds(current => new Set([...current, instrumentId]));
        }
        setMarketStates((current) => ({
          ...current,
          [instrumentId]: next,
        }));
        if (persistedTerminalJob && !globalRefresh) {
          refreshSavedGlobalMarketSummary();
        }
        if (
          marketDataAbortControllers.current[instrumentId] ===
          abortController
        ) {
          delete marketDataAbortControllers.current[instrumentId];
        }
        return {
          status: overallStatus,
          retryable:
            Boolean(next.dailyError || next.intradayError) ||
            isHardMarketDataFailure(overallStatus),
        } satisfies MarketDataRefreshOutcome;
      },
      {
        concurrency: Math.min(
          options.batch ? 3 : 2,
          uniqueInstrumentIds.length,
        ),
        onItemStarted: globalRefresh
          ? ({ item, active }) => {
              const summary = summariesById.get(item);
              setMarketDataRefresh((current) => ({
                ...current,
                active,
                current: summary?.instrument.name ?? item,
              }));
            }
          : undefined,
        onItemSettled: globalRefresh
          ? ({ completed, active, result }) => {
              const outcome =
                result.status === "fulfilled" ? result.value : undefined;
              const status = outcome?.status;
              const retryable = Boolean(
                outcome?.retryable ||
                (status && isHardMarketDataFailure(status)) ||
                result.status === "rejected",
              );
              const category = result.status === "fulfilled"
                ? classifyMarketDataRefreshStatus(status)
                : result.status === "rejected"
                  ? "failed" as const
                  : undefined;
              setMarketDataRefresh((current) => ({
                ...current,
                // `processed` is the queue's settled count. The result
                // counters below are mutually exclusive; retryable is an
                // independent action count and may overlap partial results.
                processed: completed,
                completed:
                  current.completed +
                  (category === "complete" ? 1 : 0),
                active,
                partial:
                  current.partial + (category === "partial" ? 1 : 0),
                failed:
                  current.failed +
                  (category === "failed" ? 1 : 0),
                retryable:
                  (current.retryable ?? current.failed) +
                  (retryable ? 1 : 0),
                cancelled:
                  (current.cancelled ?? 0) +
                  (result.status === "cancelled" ? 1 : 0),
              }));
              if (result.status === "cancelled") {
                restoreCancelledSnapshot(result.item);
              }
              refreshSnapshots.delete(result.item);
            }
          : undefined,
        signal: globalRefresh ? cancellation.signal : undefined,
      },
    );

    // A cancelled worker first restores the in-memory state and then queues a
    // terminal job write. Wait for every such write before exposing the batch
    // as idle, otherwise a subsequent refresh can be overwritten by the old
    // fire-and-forget cancellation write.
    if (cancelledRestoreWrites.length > 0) {
      await Promise.allSettled(cancelledRestoreWrites);
    }

    if (globalRefresh) {
      const failedIds = [
        ...new Set([
          ...failedRefreshItems(
            results,
            (outcome: MarketDataRefreshOutcome) =>
              outcome.retryable || isHardMarketDataFailure(outcome.status),
          ),
          ...cancelledRestoreStorageFailures,
        ]),
      ];
      const cancelled = results.filter((result) => result.status === "cancelled").length;
      const currentIds = new Set(
        buildInstrumentTradeSummaries(currentExecutionSnapshot()).map(
          (summary) => summary.instrument.id,
        ),
      );
      const newlyImported = [...currentIds].filter(
        (id) => !inventorySnapshotIds.has(id),
      ).length;
      const persistedRefreshSummary = summarizePersistedMarketDataJobs(
        uniqueInstrumentIds
          .map((id) => marketDataJobsRef.current[id])
          .filter((job): job is MarketDataJob => Boolean(job)),
        uniqueInstrumentIds,
      );
      const persistedFailureDetails = new Map(
        persistedRefreshSummary.failureDetails.map((detail) => [
          detail.instrumentId,
          detail,
        ]),
      );
      const failureDetails: GlobalMarketRefreshFailureDetail[] = [];
      for (const result of results) {
        if (result.status === "cancelled") {
          const detail = persistedFailureDetails.get(result.item);
          if (detail) failureDetails.push(detail);
          continue;
        }
        const outcome = result.status === "fulfilled" ? result.value : undefined;
        const isRetryable = Boolean(
          outcome?.retryable ||
          (outcome?.status && isHardMarketDataFailure(outcome.status)) ||
          result.status === "rejected",
        );
        if (!isRetryable && !cancelledRestoreStorageFailures.has(result.item)) {
          continue;
        }
        const persisted = persistedFailureDetails.get(result.item);
        if (persisted) {
          failureDetails.push(persisted);
          continue;
        }
        const summary = summariesById.get(result.item);
        if (!summary) continue;
        const reason = result.status === "rejected"
          ? result.reason instanceof Error
            ? result.reason.message
            : "行情更新失败"
          : outcome?.status
            ? `行情更新状态：${outcome.status}`
            : "该标的行情更新未完成";
        failureDetails.push(
          failureDetailForReason({
            instrumentId: result.item,
            symbol: summary.instrument.symbol,
            market: summary.instrument.market,
            reason,
            status: result.status === "fulfilled" ? outcome?.status : "error",
          }),
        );
      }
      const finalInventory: GlobalMarketRefreshInventoryItem[] =
        buildInstrumentTradeSummaries(currentExecutionSnapshot()).map(
          ({ instrument }) => ({
            instrumentId: instrument.id,
            symbol: instrument.symbol,
            market: instrument.market,
          }),
        );
      const finalSummary = summarizePersistedMarketDataJobs(
        Object.values(marketDataJobsRef.current),
        finalInventory,
      );
      const finalFailureDetails = new Map(
        finalSummary.failureDetails.map((detail) => [
          detail.instrumentId,
          detail,
        ]),
      );
      for (const detail of failureDetails) {
        if (!finalFailureDetails.has(detail.instrumentId)) {
          finalFailureDetails.set(detail.instrumentId, detail);
        }
      }
      const finalRetryableIds = [
        ...new Set([
          ...finalSummary.retryableInstrumentIds,
          ...failedIds,
        ]),
      ];
      setFailedMarketDataIds(finalRetryableIds);
      setMarketDataRefresh((current) => ({
        ...current,
        running: false,
        current: undefined,
        active: 0,
        cancelled,
        newlyImported,
        total: finalSummary.total || current.total,
        processed: finalSummary.total > 0 ? finalSummary.processed : current.processed,
        completed: finalSummary.total > 0 ? finalSummary.completed : current.completed,
        partial: finalSummary.total > 0 ? finalSummary.partial : current.partial,
        failed: finalSummary.total > 0
          ? finalSummary.failed
          : current.failed + cancelledRestoreStorageFailures.size,
        retryable: finalSummary.total > 0
          ? finalRetryableIds.length
          : (current.retryable ?? current.failed) + cancelledRestoreStorageFailures.size,
        unfinishedInstrumentIds: finalSummary.unfinishedInstrumentIds,
        unfinishedDetails: finalSummary.unfinishedDetails,
        failureDetails: [...finalFailureDetails.values()],
        // This is the saved per-instrument inventory after the queue settles;
        // it is not a claim that every row belonged to this run.
        restored: true,
      }));
    }
    } finally {
      refreshCancellation.current.finish(key, cancellation.controller);
      activeMarketRefreshRuns.current.delete(key);
      resolveCompletion();
    }
  }

  async function recoverUnfinishedMarketData() {
    if (activeMarketRefreshRuns.current.size > 0) {
      setNavigationNotice("当前页面正在更新行情，请等待完成。");
      return;
    }

    await withGlobalMarketRefreshLock(
      async () => {
        if (activeMarketRefreshRuns.current.size > 0) {
          setNavigationNotice("当前页面正在更新行情，请等待完成。");
          return;
        }
        let bootstrap;
        try {
          bootstrap = await storageClient.getBootstrap();
        } catch {
          setNavigationNotice("无法读取已保存的行情状态，请稍后再试。");
          return;
        }
        const inventory: GlobalMarketRefreshInventoryItem[] =
          buildInstrumentTradeSummaries(currentExecutionSnapshot()).map(
            ({ instrument }) => ({
              instrumentId: instrument.id,
              symbol: instrument.symbol,
              market: instrument.market,
            }),
          );
        const jobs = Object.fromEntries(
          bootstrap.marketDataJobs.map((job) => [job.instrumentId, job]),
        );
        const summary = summarizePersistedMarketDataJobs(
          bootstrap.marketDataJobs,
          inventory,
        );
        marketDataJobsRef.current = jobs;
        setMarketDataJobs(jobs);
        setFailedMarketDataIds(summary.retryableInstrumentIds);
        if (summary.unfinishedInstrumentIds.length === 0) {
          setMarketDataRefresh((current) =>
            current.running
              ? current
              : {
                  ...EMPTY_MARKET_DATA_REFRESH,
                  total: summary.total,
                  processed: summary.processed,
                  completed: summary.completed,
                  partial: summary.partial,
                  failed: summary.failed,
                  retryable: summary.retryable,
                  failureDetails: summary.failureDetails,
                  unfinishedInstrumentIds: summary.unfinishedInstrumentIds,
                  unfinishedDetails: summary.unfinishedDetails,
                  restored: true,
                },
          );
          setNavigationNotice("没有仍未完成的行情任务，已刷新已保存状态。");
          return;
        }
        setNavigationNotice(null);
        await runMarketDataUpdate(summary.unfinishedInstrumentIds, {
          refreshMetadata: true,
          batch: true,
        });
      },
      () => setNavigationNotice(
        activeMarketRefreshRuns.current.size > 0
          ? "当前页面正在更新行情，请等待完成。"
          : "其他页面正在更新行情，请稍后再试。",
      ),
    );
  }

  function previewForImport(
    fileName: string,
    enriched: EnrichedImportResult,
    screenshotMetadata?: {
      captureCount: number;
      duplicateTradeCount: number;
      conflictTradeCount: number;
    },
    options?: { allowIncompleteMonthlyReimport?: boolean },
  ) {
    const basePreview = createImportPreview(
      fileName,
      enriched,
      screenshotMetadata
        ? {
            sourceKind: "screenshot",
            captureCount: screenshotMetadata.captureCount,
            duplicateTradeCount: screenshotMetadata.duplicateTradeCount,
            conflictTradeCount: screenshotMetadata.conflictTradeCount,
          }
        : undefined,
    );
    if (screenshotMetadata) return basePreview;
    const incompleteReplacement = Boolean(
      enriched.monthly &&
        !options?.allowIncompleteMonthlyReimport &&
        (enriched.unresolved.length > 0 ||
          enriched.exclusions.some(
            (exclusion) => exclusion.category === "invalid-row",
          )) &&
        currentExecutionSnapshot().some((execution) =>
          belongsToMonthlyDocument(execution, enriched.monthly!),
        ),
    );
    const current = currentExecutionSnapshot().filter(
      (execution) =>
        !enriched.monthly ||
        !belongsToMonthlyDocument(execution, enriched.monthly),
    );
    const tradingViewMerge = enriched.broker === "tradingview"
      ? mergeTradingViewReimports(current, enriched.importable)
      : undefined;
    const merged = tradingViewMerge?.merged ?? (
      tradingViewMerge
        ? current
        : mergeExecutions(current, enriched.importable)
    );
    const retainedIncomingCount = Math.max(
      0,
      merged.length - current.length,
    );
    const libraryDuplicateCount = tradingViewMerge
      ? tradingViewMerge.reconciliation.duplicates.length
      : Math.max(
          0,
          enriched.importable.length - retainedIncomingCount,
        );
    const tradingViewConflicts = tradingViewMerge?.reconciliation.conflicts ?? [];
    return {
      ...basePreview,
      ...(incompleteReplacement ? { blocked: true, blockingReason: "同一月结单仍有证券分类未完成，暂不替换已存成交。请重试分类或取消；旧记录保持不变。" } : {}),
      ...(tradingViewConflicts.length > 0
        ? {
            blocked: true,
            blockingReason: "同一 TradingView 来源的已有成交与本次导入财务字段不一致，已阻止导入；请核对原文件。",
            conflictTradeCount: tradingViewConflicts.reduce(
              (total, conflict) => total + conflict.incoming.length,
              0,
            ),
          }
        : {}),
      duplicateTradeCount:
        basePreview.duplicateTradeCount + libraryDuplicateCount,
    };
  }

  function previewForScopedSupplement(
    preview: ImportPreview,
    before: TradeExecution[],
    scope: SupplementScope,
    parserDuplicateTradeCount: number,
  ): ImportPreview {
    const monthlyDocumentId = preview.monthly?.documentId;
    const monthlyHistory = monthlyDocumentId && preview.monthly
      ? selectMonthlyEvidenceHistory([
          ...importHistory.filter((entry) => entry.monthly?.documentId === monthlyDocumentId),
          { id: preview.id, importedAt: new Date().toISOString(), monthly: preview.monthly },
        ])
      : [];
    const mergedExecutions = mergeExecutions(before, preview.records);
    const after = applyScopedMonthlyEvidence(mergedExecutions, monthlyHistory, scope);
    const changeSummary = supplementChangeSummary(before, preview.records, after, scope);
    return {
      ...preview,
      duplicateTradeCount: parserDuplicateTradeCount + changeSummary.unchangedTradeCount,
      supplementChangeSummary: changeSummary,
    };
  }

  async function prepareScreenshotImport(
    prepared: PreparedScreenshotImport,
  ) {
    const requestId = ++importRequestSequence.current;
    const originalExecutions = currentExecutionSnapshot();
    if (supplementScopeRef.current) setSupplementExcluded(screenshotExcludedRef.current);
    const { incomingToMerge } =
      applyReconciliationDecisions(
        originalExecutions,
        prepared.reconciliation,
        prepared.decisions,
      );
    const incomingInstrumentIds = new Set(
      incomingToMerge.map(({ instrument }) => instrument.id),
    );
    const parsed: StatementParseResult = {
      ...prepared.parsed,
      records: incomingToMerge,
      candidates: prepared.parsed.candidates.filter((candidate) =>
        incomingInstrumentIds.has(
          canonicalInstrumentId(candidate.symbol, candidate.market),
        ),
      ),
    };
    const conflictTradeCount = prepared.reconciliation.conflicts.reduce(
      (total, conflict) => total + conflict.incoming.length,
      0,
    );
    setImporting(true);
    setImportPhase("classifying");
    setImportError(null);
    setPendingImport(null);
    setPendingParsedImport(parsed);
    setPendingEnrichedImport(null);
    setPendingImportOriginalExecutions(originalExecutions);
    setPendingImportMergeBase(null);
    setPendingScreenshotDecisions(prepared.decisions);
    try {
      await Promise.resolve();
      setImportPhase("resolving");
      const rawEnriched = await enrichStatementImport(parsed, {
        repository: metadataRepository,
      });
      if (requestId !== importRequestSequence.current) return;
      const survivorReconciliation = reconcileExecutions(
        originalExecutions,
        rawEnriched.importable,
      );
      const { currentAfterReplacements, incomingToMerge: survivors } =
        applyReconciliationDecisions(
          originalExecutions,
          survivorReconciliation,
          prepared.decisions,
        );
      const enriched = { ...rawEnriched, importable: survivors };
      const preview = previewForImport(prepared.fileName, enriched, {
        captureCount: prepared.captureCount,
        duplicateTradeCount: prepared.reconciliation.duplicates.length,
        conflictTradeCount,
      });
      setPendingEnrichedImport(enriched);
      setPendingImportMergeBase(currentAfterReplacements);
      setPendingImport(preview);
      setImportPhase("ready");
    } catch (error) {
      if (requestId !== importRequestSequence.current) return;
      setImportError(
        error instanceof Error
          ? error.message
          : "截图成交补全失败，请检查后重试。",
      );
      setImportPhase("idle");
      setPendingImportOriginalExecutions(null);
      setPendingImportMergeBase(null);
      setPendingScreenshotDecisions(null);
      throw error;
    } finally {
      if (requestId === importRequestSequence.current) {
        setImporting(false);
      }
    }
  }

  function openDataCheck(instrumentId: string, accountId: string, fullDataReady = false, captured?: { selection: typeof selectionIdentityRef.current; scope: number; episodeId: string; cursor: string }) {
    const review = captured ?? (activeView === "review" && selectedEpisode ? { selection: selectionIdentityRef.current, scope: sharedScopeChangeGeneration.current, episodeId: selectedEpisode.id, cursor: activeCursor } : undefined);
    const isCurrent = () => !review || (selectionIdentityRef.current === review.selection && sharedScopeChangeGeneration.current === review.scope && dataCheckAliveRef.current && currentDataCursorRef.current === review.cursor);
    if (!isCurrent()) return;
    if (libraryDataScope.isScoped && !fullDataReady) {
      void libraryDataScope.ensureFull().then(() => { if (isCurrent()) openDataCheck(instrumentId, accountId, true, review); }).catch(() => undefined);
      return;
    }
    const instrument = importedInstruments.find(item => item.instrument.id === instrumentId)?.instrument ?? storedInstruments.find(item=>item.id===instrumentId);
    if (!instrument) return;
    setPlaying(false); setDrawerOpen(false); setStockDrawerOpen(false);
    setDataTarget({ instrument, accountId, ...(review ? { cursor: review.cursor, reveal: () => isCurrent() && (fullDataRevealHandlerRef.current?.(review.episodeId) ?? false) } : {}) });
  }
  function openQualityDetails(model: TradingRoomQualityModel) {
    setQualityModel(model);
    setPlaying(false);
    setDataTab("quality");
    setActiveView("data");
  }
  async function retryDataQuality(
    dimension: TradingRoomQualityDimensionId,
    instrumentIds: readonly string[],
  ): Promise<void> {
    if (dimension === "fx") {
      await fxRates.refresh();
      return;
    }
    if (dimension !== "historical" && dimension !== "holdings") {
      throw new Error("该数据质量项没有可执行的重试动作");
    }
    if (instrumentIds.length === 0) {
      throw new Error("没有可重试的行情标的");
    }
    const ids = [...new Set(instrumentIds)].filter(id =>
      importedInstruments.some(item => item.instrument.id === id),
    );
    if (ids.length === 0) {
      throw new Error("可重试标的不在当前导入范围内");
    }
    await retryMarketData({
      dimension,
      instrumentIds: ids,
      start: () => startMarketDataUpdate(ids, {
        refreshMetadata: true,
        batch: false,
        includeIntraday: dimension !== "holdings",
        priority: "interactive",
      }),
      jobFor: id => marketDataJobsRef.current[id],
    });
  }
  function openQualityDataCheck(
    _dimension: TradingRoomQualityDimensionId,
    ids: readonly string[],
    episodeId?: string,
  ) {
    const instrumentId = ids.find(id =>
      importedInstruments.some(item => item.instrument.id === id) ||
      storedInstruments.some(item => item.id === id),
    );
    setDataTab("quality");
    setActiveView("data");
    if (instrumentId) {
      const episodeAccountId = episodeId
        ? tradeLibraryEntries
            .find(entry => entry.instrument.id === instrumentId && entry.episodes.some(item => item.episode.id === episodeId))
            ?.episodes.find(item => item.episode.id === episodeId)
            ?.episode.accountId
        : undefined;
      openDataCheck(
        instrumentId,
        accountIdForQualityCheck(instrumentId, importedExecutions, episodeAccountId),
      );
    }
  }

  // A full workspace survives tab switches. Check its input revision on
  // navigation only, never per render or per quote. A late check cannot
  // override a newer navigation, import, scope change or reload.
  function withCurrentTrades(open: (reloaded: boolean) => void, targetNature = sharedScope.nature) {
    const revision = liveRevision.current;
    if (!revision || targetNature !== "live" || libraryDataScope.isScoped) {
      open(false);
      return;
    }
    const attempt = ++navigationAttemptRef.current;
    const scope = sharedScopeChangeGeneration.current;
    const raw = rawGenerationRef.current;
    const generation = bootstrapGeneration.current;
    const current = () => reloadOwnerMounted.current && attempt === navigationAttemptRef.current
      && scope === sharedScopeChangeGeneration.current;
    void (async () => {
      try {
        const response = await fetch("/api/storage/live-index?revision=1", { cache: "no-store" });
        if (!response.ok) throw new Error("Revision unavailable");
        const result = await response.json();
        if (!current() || generation !== bootstrapGeneration.current || raw !== rawGenerationRef.current) return;
        if (!result || typeof result !== "object" || !("revision" in result) ||
            typeof result.revision !== "string" || !result.revision) throw new Error("Revision unavailable");
        if (revision === result.revision) {
          open(false);
          return;
        }
        const reload = reloadForNavigation.current;
        if (!reload || pendingMigrationReloads.current.length) return;
        const refreshed = await reload({
          current: () => current() && generation === bootstrapGeneration.current && raw === rawGenerationRef.current,
          canLeave: async () => {
            if (activeView !== "review" || !recallLeaveGuardRef.current) return true;
            try { return await recallLeaveGuardRef.current(); }
            catch {
              if (current()) setNavigationNotice("复盘尚未保存，请重试保存后再离开。");
              return false;
            }
          },
        });
        if (refreshed && current() && generation === bootstrapGeneration.current && raw + 1 === rawGenerationRef.current) open(true);
      } catch {
        if (current() && generation === bootstrapGeneration.current && raw === rawGenerationRef.current) setNavigationNotice("无法核对最新交易数据，请重试或刷新页面。");
      }
    })();
  }

  function changeLibraryScope(patch: Partial<SharedScope>) {
    if (directoryPage) {
      deferNavigation(api => api.changeLibraryScope(patch));
      return;
    }
    const next = patch.nature ? { nature: patch.nature } : patch;
    if (patch.nature !== "live" || sharedScope.nature === "live") {
      updateSharedScope(next);
      return;
    }
    const focus = focusInteractionGeneration.current;
    withCurrentTrades(() => updateSharedScope(next, false, false, focus), "live");
  }

  function openInsightEpisode(instrumentId: string, episodeId: string) {
    const position = captureMarketReturn(insightsPage.current, episodeId, insightScope);
    withCurrentTrades(refreshed => {
      if (refreshed) showSearchResult({ instrumentId, episodeId });
      else {
        marketReturn.current = position;
        openLibraryEpisode(instrumentId, episodeId, undefined, "insights");
      }
    });
  }

  async function requireCurrentStock(id: string) {
    try {
      await directory.requireStock(id);
    } catch (error) {
      if (!(error instanceof DirectoryExpired)) throw error;
      // A stale revision cannot be retried against the old directory.
      await requireAuthoritative();
    }
  }

  function openGlobalSearchResult(result: GlobalSearchResult) {
    if (!directoryPage) {
      withCurrentTrades(() => showSearchResult(result));
      return;
    }
    const attempt = ++navigationAttemptRef.current;
    const expected = directory.model?.ordered.find(row => row.instrument.id === result.instrumentId && row.episodeId === result.episodeId);
    const current = () => attempt === navigationAttemptRef.current && reloadOwnerMounted.current;
    setNavigationNotice(null);
    void (async () => {
      try {
        if (!directoryUpgrade.current) {
          try {
            await requireCurrentStock(result.instrumentId);
          } catch (error) {
            // A different stock may have finished upgrading this directory
            // and aborted the pending fetch. Only a committed full snapshot
            // can take its place. The attempt and target are checked below.
            if (!isAbortError(error) || !committed.current) throw error;
          }
        }
        if (!current()) return;
        if (directoryUpgrade.current) await directoryUpgrade.current.promise;
        if (!current()) return;
        // A full snapshot may have committed before the original read returned.
        // Re-identify a search target on that snapshot, never transfer a write.
        const api = committed.current;
        if (!api) {
          showSearchResult(result);
          return;
        }
        if (!expected || !api.entries.some(entry => entry.instrument.id === result.instrumentId &&
            entry.instrument.market === result.market && entry.episodes.some(({ episode }) =>
              episode.id === result.episodeId && episode.accountId === expected.accountId))) {
          setNavigationNotice("交易数据已变化，请重新选择。");
          return;
        }
        api.showSearchResult(result);
      } catch (error) {
        if (current() && !isAbortError(error)) setNavigationNotice("读取股票详情失败，请重试或刷新交易库。");
      }
    })();
  }

  function showSearchResult(result: Pick<GlobalSearchResult, "instrumentId" | "episodeId">) {
    setPlaying(false);
    setNavigationNotice(null);
    setLibrarySourceSnapshot(null);
    setDashboardRestoreContext(null);
    setLibraryTarget({
      requestId: ++libraryTargetSequence.current,
      instrumentId: result.instrumentId,
      episodeId: result.episodeId,
    });
    // Global search is an identity entry point. Clear local library filters so
    // an old query, year, or review queue cannot hide the selected instrument.
    setLibraryBrowseState(normalizeTradeLibraryBrowseState({
      ...(libraryBrowseByNature.current.get(sharedScope.nature) ?? libraryBrowseState),
      mode: "stocks",
      selectedInstrumentId: null,
      selectedEpisodeId: null,
      expandedStockIds: [],
      includeReviewedStockIds: [],
      query: "",
      market: "all",
      account: "all",
      accounts: [],
      brokers: [],
      year: "all",
      closeDateFrom: null,
      closeDateTo: null,
      roomFilters: null,
      tradeNature: sharedScope.nature === "simulation" ? "simulation" : "live",
      simulationRunId: sharedScope.nature === "simulation"
        ? sharedScope.simulationRunId ?? "all"
        : "all",
      reviewStatus: "all",
      sort: "newest",
      positionStatus: "all",
      dataStatus: "all",
      tag: "all",
      advancedExpanded: false,
      scrollTop: 0,
      stockPage: 1,
      roundPage: 1,
    }, "stocks"));
    setActiveView("library");
  }

  function openPendingLibrary(request: PendingLibraryNavigationRequest) {
    const source = request.sourceSnapshot;
    const nature = source?.sharedScope.nature === "simulation" ? "simulation" : "live";
    if (source) updateSharedScope(source.sharedScope, false, true);
    setPlaying(false);
    setNavigationNotice(null);
    setLibrarySourceSnapshot(source);
    setLibraryTarget(undefined);
    setLibraryBrowseState(normalizeTradeLibraryBrowseState({
      ...(libraryBrowseByNature.current.get(sharedScope.nature) ?? libraryBrowseState),
      mode: "queue",
      selectedInstrumentId: null,
      selectedEpisodeId: null,
      expandedStockIds: [],
      includeReviewedStockIds: [],
      query: "",
      market: "all",
      account: "all",
      accounts: source ? [...source.sharedScope.accountIds] : [],
      brokers: [],
      year: "all",
      closeDateFrom: request.closeDateFrom,
      closeDateTo: request.closeDateTo,
      roomFilters: roomFiltersFromScope(source?.roomScope),
      tradeNature: nature,
      simulationRunId: nature === "simulation" ? source?.sharedScope.simulationRunId ?? "all" : "all",
      reviewStatus: "pending",
      sort: "newest",
      positionStatus: "closed",
      dataStatus: "all",
      tag: "all",
      advancedExpanded: false,
      scrollTop: 0,
      stockPage: 1,
      // A fresh “view all” destination always starts at page one. The source
      // page is retained only in the snapshot used when returning home.
      roundPage: 1,
    }, "queue"));
    setActiveView("library");
  }

  function openHistoryLibrary(request: HistoryLibraryNavigationRequest) {
    const source = request.sourceSnapshot;
    const nature = source?.sharedScope.nature === "simulation" ? "simulation" : "live";
    if (source) updateSharedScope(source.sharedScope, false, true);
    setPlaying(false);
    setNavigationNotice(null);
    setLibrarySourceSnapshot(source);
    setLibraryTarget(undefined);
    setLibraryBrowseState(normalizeTradeLibraryBrowseState({
      ...(libraryBrowseByNature.current.get(sharedScope.nature) ?? libraryBrowseState),
      mode: "queue",
      selectedInstrumentId: null,
      selectedEpisodeId: null,
      expandedStockIds: [],
      includeReviewedStockIds: [],
      query: "",
      market: "all",
      account: "all",
      accounts: source ? [...source.sharedScope.accountIds] : [],
      brokers: [],
      year: "all",
      closeDateFrom: request.closeDateFrom,
      closeDateTo: request.closeDateTo,
      roomFilters: roomFiltersFromScope(source?.roomScope),
      tradeNature: nature,
      simulationRunId: nature === "simulation" ? source?.sharedScope.simulationRunId ?? "all" : "all",
      reviewStatus: "all",
      sort: "newest",
      positionStatus: "closed",
      dataStatus: "all",
      tag: "all",
      advancedExpanded: false,
      scrollTop: 0,
      stockPage: 1,
      roundPage: 1,
    }, "queue"));
    setActiveView("library");
  }

  function openGlobalNotification(item: GlobalNotification, returnView: ReviewReturnView = "dashboard") {
    if (directoryPage) {
      deferNavigation(api => {
        const current = api.latestNotification(item);
        if (current) api.openGlobalNotification(current, returnView);
        else setNavigationNotice("当前范围下的事项已变化，请重新打开待处理事项。");
      }, item.instrumentId, item.episodeId);
      return;
    }
    if (!item.instrumentId) {
      setNavigationNotice("该待处理事项缺少可定位的标的身份，请先在数据页核对导入记录。");
      return;
    }
    setNavigationNotice(null);
    if (item.action === "open-review" && item.episodeId) {
      const { instrumentId, episodeId } = item;
      withCurrentTrades(refreshed => {
        if (refreshed) showSearchResult({ instrumentId, episodeId });
        else openLibraryEpisode(instrumentId, episodeId, undefined, returnView, "notification");
      });
      return;
    }
    if (item.action === "open-market-data") {
      openQualityDataCheck("historical", [item.instrumentId]);
      return;
    }
    openQualityDataCheck("transaction", [item.instrumentId], item.episodeId);
  }

  function openAccountAndCurrency() {
    setPlaying(false);
    setDataTab("settings");
    setActiveView("data");
  }
  function applyCorrectedExecutions(executions: TradeExecution[]) {
    rawGenerationRef.current++; rawExecutionsRef.current = null;
    importedExecutionsRef.current = executions;
    setImportedExecutions(executions);
    if (selectedEpisodeId && !buildTradeEpisodes(executions).some(episode => episode.id === selectedEpisodeId)) {
      setNavigationNotice("成交已修订，原回合身份发生变化。请重新选择回合；原笔记和绘图已保留，可在数据检查中核对。");
    }
  }
  const identityVerifierRef = useRef<ReturnType<typeof createEpisodeIdentityVerifier> | null>(null);
  const selectionKey = JSON.stringify([selectedInstrumentId, selectedEpisodeId, activeView]);
  const selectionIdentityRef = useRef({ key: selectionKey, id: selectedEpisodeId, generation: 0 });
  if (selectionIdentityRef.current.key !== selectionKey) {
    selectionIdentityRef.current = { key: selectionKey, id: selectedEpisodeId, generation: selectionIdentityRef.current.generation + 1 };
  }
  const identityLifeRef = useRef(0);
  useEffect(() => {
    if (!dataTarget) return;
    const life = ++identityLifeRef.current;
    let verifier: ReturnType<typeof createEpisodeIdentityVerifier> | null = null;
    try {
      verifier = createEpisodeIdentityVerifier();
      identityVerifierRef.current = verifier;
      void verifier.prepare(currentExecutionSnapshot()).catch(() => {});
    } catch { identityVerifierRef.current = null; }
    return () => {
      if (identityLifeRef.current === life) identityLifeRef.current++;
      if (identityVerifierRef.current === verifier) identityVerifierRef.current = null;
      verifier?.dispose();
    };
  }, [dataTarget]);
  async function reviseCurrentTrades(input: TradeRevisionRequest) {
    const releaseBackground = marketReadScheduler.pauseBackground();
    try {
    const life = identityLifeRef.current;
    const selection = selectionIdentityRef.current;
    const instrumentId = selectedInstrumentId;
    const selectedAccountId = selectedEpisode?.accountId;
    const scopeGeneration = sharedScopeChangeGeneration.current;
    const scopeRequest = libraryDataScope.request;
    const prior = evidencePublicationRef.current;
    const display = prior?.effectiveExecutions === currentExecutionSnapshot() ? prior.displaySnapshot : undefined;
    invalidateBootstrapRef.current();
    if (display) instrumentSummaryCacheRef.current = preparedDisplaySummaryCache(display) ?? seedInstrumentSummaryCache(display.summaries);
    if (display) retainedDisplayRef.current = { display, executions: currentExecutionSnapshot(), scopeGeneration: sharedScopeChangeGeneration.current, rawGeneration: rawGenerationRef.current, reloadKey: libraryDataScope.reloadKey };
    const owner = retainedDisplayRef.current && currentBootstrapEffect.current ? { display: retainedDisplayRef.current, fromEffect: currentBootstrapEffect.current, claimed: false } : undefined;
    revisionDisplayOwner.current = owner;
    try {
      await tradeRepairClient.reviseChanges(input);
    } catch (error) {
      revisionDisplayOwner.current = undefined; retainedDisplayRef.current = undefined; renderDisplayClear(value => value + 1);
      try { await reloadAfterMigrationCommit(); } catch { /* Preserve the original write error. */ }
      throw error;
    }
    const live = () => identityLifeRef.current === life && selectionIdentityRef.current === selection && sharedScopeChangeGeneration.current === scopeGeneration;
    const warning = "修订已保存，但本地数据或回合核对未完成。请重新载入已保存数据后继续核对。";
    try {
      await startRevisionAwareReload(owner);
      if (!live()) return { kind: "verification-failed" as const };
      const publication = evidencePublicationRef.current;
      if (!showDemo && (!publication || publication.effectiveExecutions !== currentExecutionSnapshot())) throw new Error("权威数据不可用");
      if (selection.id) {
        if (!instrumentId) throw new Error("证券不可用");
        if (libraryDataScope.context.current && (!scopeRequest || scopeRequest.accountId !== selectedAccountId || scopeRequest.instrumentId !== instrumentId || libraryDataScope.context.current.scope.accountId !== selectedAccountId || libraryDataScope.context.current.scope.instrumentId !== instrumentId)) throw new Error("范围不覆盖原选择");
        const episodes = publication ? publication.episodesForInstrument(instrumentId) : sortedEpisodes(buildInstrumentTradeSummaries(currentExecutionSnapshot()).find(summary => summary.instrument.id === instrumentId));
        if (!episodes.some(episode => episode.id === selection.id)) setNavigationNotice("成交已修订，原回合身份发生变化。请重新选择回合；原笔记和绘图已保留，可在数据检查中核对。");
        else setNavigationNotice(previous => previous === warning ? null : previous);
      }
    } catch {
      if (live()) setNavigationNotice(warning);
      return { kind: "verification-failed" as const };
    }
    } finally { releaseBackground(); }
  }

  async function prepareStatementPreview(file: File, parsed: StatementParseResult, requestId: number) {
    setMonthlyConflictDecisions(new Map());
    setPendingParsedImport(parsed);
    setImportPhase("resolving");
    const rawEnriched = await enrichStatementImport(parsed, { repository: metadataRepository });
    if (requestId !== importRequestSequence.current) return;
    if (parsed.monthly) {
      const current = currentExecutionSnapshot();
      const reimport = assessMonthlyReimport(
        current,
        parsed.records,
        rawEnriched,
        parsed.monthly,
      );
      setPendingImportOriginalExecutions(current);
      setPendingImportMergeBase(
        reimport.idempotent
          ? current
          : current.filter((e) => !belongsToMonthlyDocument(e, parsed.monthly!)),
      );
      setPendingEnrichedImport(reimport.enriched);
      const preview = previewForImport(file.name, reimport.enriched, undefined, {
          allowIncompleteMonthlyReimport: reimport.idempotent,
      });
      const scope = supplementScopeRef.current;
      setPendingImport(scope
        ? previewForScopedSupplement(
            preview,
            current,
            scope,
            reimport.enriched.diagnostics.filter((diagnostic) => diagnostic.code.toLowerCase().includes("duplicate")).length,
          )
        : preview);
      setImportPhase("ready");
      return;
    }
    setPendingImportMergeBase(null);
    setPendingEnrichedImport(rawEnriched);
    const preview = previewForImport(file.name, rawEnriched);
    const scope = supplementScopeRef.current;
    setPendingImport(scope
      ? previewForScopedSupplement(
          preview,
          currentExecutionSnapshot(),
          scope,
          rawEnriched.diagnostics.filter((diagnostic) => diagnostic.code.toLowerCase().includes("duplicate")).length,
        )
      : preview);
    setImportPhase("ready");
  }

  async function continueMonthlyReview() {
    if (!monthlyReview || monthlyReview.parsed.blocked) return;
    const requestId = ++importRequestSequence.current;
    setImporting(true);
    try {
      await prepareStatementPreview(monthlyReview.file, monthlyReview.parsed, requestId);
      if (requestId === importRequestSequence.current) setMonthlyReview(null);
    } catch (error) {
      if (requestId === importRequestSequence.current) {
        setImportError(error instanceof Error ? error.message : "月结单分类失败，请重试");
        setImportPhase("idle");
      }
    } finally { if (requestId === importRequestSequence.current) setImporting(false); }
  }

  function startStatementBatch(files: File[]) {
    const [first, ...rest] = [...files].sort((a, b) => a.name.localeCompare(b.name));
    importFileQueue.current = rest;
    if (first) void parseImport(first);
  }

  async function parseImport(file: File, timeOptions: StatementTimeOptions = {}, tradingViewContext?: TradingViewSimulationContext) {
    setPendingTradingViewFile(null);
    screenshotImport.cancel();
    const requestId = ++importRequestSequence.current;
    setImporting(true);
    setImportPhase("detecting");
    setImportError(null);
    setPendingImport(null);
    setPendingParsedImport(null);
    setPendingEnrichedImport(null);
    setPendingImportOriginalExecutions(null);
    setPendingImportMergeBase(null);
    setPendingScreenshotDecisions(null);
    setMonthlyReview(null);
    let parserModuleLoaded = false;
    try {
      const { parseBrokerStatement } = await import("../lib/import/dispatcher");
      parserModuleLoaded = true;
      if (requestId !== importRequestSequence.current) return;
      setImportPhase("parsing");
      const parsedResult = tradingViewContext
        ? await parseBrokerStatement(file, { ...timeOptions, tradingViewContext })
        : Object.keys(timeOptions).length > 0
          ? await parseBrokerStatement(file, timeOptions)
          : await parseBrokerStatement(file);
      if (requestId !== importRequestSequence.current) return;
      const scope = supplementScopeRef.current;
      const parsed = scope && parsedResult.broker !== "unknown"
        ? scopeStatementParseResult(parsedResult, scope)
        : parsedResult;
      if (scope && parsed.broker !== "unknown") {
        setSupplementExcluded(parsedResult.records.length - parsed.records.length);
        setPendingImportOriginalExecutions(currentExecutionSnapshot());
        // A monthly statement can add evidence to an existing target fill even
        // when this parse contributes no new execution. Keep that path open;
        // only a file with neither target fills nor monthly evidence is empty.
        if (!parsed.records.length && !parsed.monthly) throw new Error("文件中没有当前股票和账户的成交，范围外记录已排除。");
        if (parsed.records.length && reconcileExecutions(currentExecutionSnapshot(), parsed.records).conflicts.length) throw new Error("当前账户存在冲突成交，请先在数据检查中核对修订，再补充导入。未覆盖原记录。");
      }
      if (requestId !== importRequestSequence.current) return;
      if (parsed.broker !== "unknown" && parsed.monthly) {
        setMonthlyReview({ file, parsed });
        setImportPhase("ready");
        return;
      }
      if (parsed.broker === "unknown" || parsed.blocked) {
        const missingTradingViewContext = parsed.diagnostics.some(
          (diagnostic) =>
            diagnostic.code === "tradingview-missing-instrument-context",
        );
        if (missingTradingViewContext && !tradingViewContext) {
          setPendingTradingViewFile(file);
          setImporting(false);
          setImportPhase("idle");
          return;
        }
        const message = parsed.diagnostics.find(
          (diagnostic) => diagnostic.severity === "error",
        )?.message;
        throw new Error(message ?? "暂时无法识别这个交易记录");
      }
      if (parsed.broker === "tradingview") {
        const incoming = parsed.records[0];
        const contextConflict = currentExecutionSnapshot().some(
          (existing) =>
            existing.source.platform === "tradingview" &&
            existing.source.fileFingerprint === incoming.source.fileFingerprint &&
            existing.instrument.id !== incoming.instrument.id,
        );
        if (contextConflict) {
          throw new Error("同一 CSV 已关联到另一证券，已停止导入。请核对原导入记录与本次证券代码。");
        }
      }
      setImportPhase("classifying");
      await Promise.resolve();
      await prepareStatementPreview(file, parsed, requestId);
    } catch (error) {
      if (requestId !== importRequestSequence.current) return;
      // A failed selection must not resume after an unrelated file is confirmed.
      importFileQueue.current = [];
      setImportError(
        !parserModuleLoaded
          ? "导入组件加载失败，请刷新页面后重试。"
          : error instanceof Error
            ? error.message
            : "暂时无法识别这个文件。请确认它来自富途、Tiger 或 A股招商证券格式。",
      );
      setImportPhase("idle");
    } finally {
      if (requestId === importRequestSequence.current) {
        setImporting(false);
      }
    }
  }

  async function retryUnresolved(instrumentIds: string[]) {
    if (
      instrumentIds.length === 0 ||
      !pendingParsedImport ||
      !pendingEnrichedImport ||
      !pendingImport
    ) {
      return;
    }
    const requestId = ++importRequestSequence.current;
    setRetryingUnresolved(true);
    setImportError(null);
    try {
      const rawEnriched = await enrichStatementImport(pendingParsedImport, {
        repository: metadataRepository,
        forceRefresh: true,
        onlyInstrumentIds: instrumentIds,
        previous: pendingEnrichedImport,
      });
      if (requestId !== importRequestSequence.current) return;
      let enriched = rawEnriched;
      const screenshotDuplicateTradeCount = pendingImport.duplicateTradeCount;
      let screenshotConflictTradeCount = pendingImport.conflictTradeCount ?? 0;
      if (
        pendingImport.sourceKind === "screenshot" &&
        pendingImportOriginalExecutions &&
        pendingScreenshotDecisions
      ) {
        const survivorReconciliation = reconcileExecutions(
          pendingImportOriginalExecutions,
          rawEnriched.importable,
        );
        const { currentAfterReplacements, incomingToMerge } =
          applyReconciliationDecisions(
            pendingImportOriginalExecutions,
            survivorReconciliation,
            pendingScreenshotDecisions,
          );
        enriched = { ...rawEnriched, importable: incomingToMerge };
        setPendingImportMergeBase(currentAfterReplacements);
        screenshotConflictTradeCount = survivorReconciliation.conflicts.reduce(
          (total, conflict) => total + conflict.incoming.length,
          0,
        );
      }
      const preview = previewForImport(
        pendingImport.fileName,
        enriched,
        pendingImport.sourceKind === "screenshot"
          ? {
              captureCount: pendingImport.captureCount ?? 0,
              duplicateTradeCount: screenshotDuplicateTradeCount,
              conflictTradeCount: screenshotConflictTradeCount,
            }
          : undefined,
      );
      const scope = supplementScopeRef.current;
      const scopedPreview = scope && pendingImportOriginalExecutions
        ? previewForScopedSupplement(
            preview,
            pendingImportOriginalExecutions,
            scope,
            pendingImport.sourceKind === "screenshot"
              ? screenshotDuplicateTradeCount
              : enriched.diagnostics.filter((diagnostic) => diagnostic.code.toLowerCase().includes("duplicate")).length,
          )
        : preview;
      setPendingEnrichedImport(enriched);
      setPendingImport(scopedPreview);
    } catch (error) {
      if (requestId !== importRequestSequence.current) return;
      setImportError(
        error instanceof Error
          ? error.message
          : "重新查询证券名称失败，请稍后再试。",
      );
    } finally {
      if (requestId === importRequestSequence.current) {
        setRetryingUnresolved(false);
      }
    }
  }

  async function confirmImport() {
    if (!pendingImport || pendingImport.blocked || retryingUnresolved || savingImport) {
      return;
    }
    if (supplementScopeRef.current) {
      if (supplementSaving.current) return;
      const scope = supplementScopeRef.current;
      supplementSaving.current = true; setSavingSupplement(true);
      try {
        const before = pendingImportOriginalExecutions ?? currentExecutionSnapshot();
        const mergedExecutions = mergeExecutions(before, pendingImport.records);
        const pendingMonthly = pendingImport.monthly;
        const monthlyDocumentId = pendingMonthly?.documentId;
        const monthlyHistory = monthlyDocumentId && pendingMonthly
          ? selectMonthlyEvidenceHistory([
              ...importHistory.filter((entry) => entry.monthly?.documentId === monthlyDocumentId),
              { id: pendingImport.id, importedAt: new Date().toISOString(), monthly: pendingMonthly },
            ])
          : [];
        const evidenceEnrichedExecutions = applyScopedMonthlyEvidence(
          mergedExecutions,
          monthlyHistory,
          scope,
        );
        const changes = supplementChanges(before, evidenceEnrichedExecutions, scope);
        const hasStoredMonthlyHistory = monthlyDocumentId
          ? importHistory.some((entry) => entry.monthly?.documentId === monthlyDocumentId)
          : false;
        if (changes.length === 0 && pendingImport.monthly && !hasStoredMonthlyHistory) {
          throw new Error("本次月结单没有产生可审计的目标证据变更，未标记为已保存。");
        }
        if (changes.length) {
          const batchId = `supplement:${crypto.randomUUID()}`;
          const request = supplementRequestRef.current ?? {
            id: batchId,
            instrumentId: scope.instrumentId,
            accountId: scope.accountId,
            reason: `补充导入：${pendingImport.fileName}`,
            changes: changes.map(change => ({
              ...change,
              after: change.after
                ? {
                    ...change.after,
                    source: {
                      ...change.after.source,
                      batchId: change.after.source.batchId ?? batchId,
                    },
                  }
                : null,
            })),
            importHistory: {
              ...(pendingImport.monthly ? { monthly: pendingImport.monthly } : {}),
              id: batchId,
              fileName: pendingImport.fileName,
              sourceLabel: pendingImport.sourceLabel,
              importedAt: new Date().toISOString(),
              tradeCount: changes.filter(change => change.before === null && change.after !== null).length,
              instrumentCount: 1,
              excludedInstrumentCount: pendingImport.excludedInstrumentCount,
              excludedRecordCount: supplementExcluded,
              duplicateTradeCount: pendingImport.duplicateTradeCount,
              unresolvedInstrumentCount: pendingImport.unresolvedInstrumentCount,
            },
            expectedScope: before.filter(e => e.instrument.id === scope.instrumentId && e.accountId === scope.accountId),
          };
          supplementRequestRef.current = request;
          const result = await tradeRepairClient.revise(request);
          applyCorrectedExecutions(result.executions);
          if (request.importHistory) setImportHistory(history => [request.importHistory!, ...history.filter(entry=>entry.id !== request.importHistory!.id)]);
        }
        setPendingImport(null); setPendingParsedImport(null); setPendingEnrichedImport(null); setPendingImportOriginalExecutions(null); setPendingImportMergeBase(null); setPendingScreenshotDecisions(null); setImportPhase("idle"); clearSupplement();
      } catch (error) { setImportError(error instanceof Error ? error.message : "补充导入未保存，请重试。"); } finally { supplementSaving.current = false; setSavingSupplement(false); }
      return;
    }
    importRequestSequence.current += 1;
    const currentExecutions =
      pendingImportOriginalExecutions ?? currentExecutionSnapshot();
    const mergeBase = pendingImport.monthly
      ? pendingImportMergeBase ??
        currentExecutionSnapshot().filter(
          (e) => !belongsToMonthlyDocument(e, pendingImport.monthly!),
        )
      : pendingImportMergeBase ?? currentExecutions;
    const importBatchId = pendingImport.id;
    const recordsForStorage = pendingImport.records.map((execution) => ({
      ...execution,
      source: {
        ...execution.source,
        batchId: importBatchId,
      },
    }));
    const previousSummaries = new Map(
      buildInstrumentTradeSummaries(currentExecutions).map((item) => [
        item.instrument.id,
        item,
      ]),
    );
    const reconciliation = pendingImport.monthly ? reconcileExecutions(mergeBase, recordsForStorage) : null;
    if (reconciliation?.conflicts.some(c => !monthlyConflictDecisions.has(c.id))) return;
    const resolvedMonthly = reconciliation ? applyReconciliationDecisions(mergeBase, reconciliation, monthlyConflictDecisions) : null;
    const tradingViewMerge = pendingImport.sourceKind === "tradingview"
      ? mergeTradingViewReimports(mergeBase, recordsForStorage)
      : undefined;
    if (tradingViewMerge?.reconciliation.conflicts.length) {
      setImportError("同一 TradingView 来源的已有成交与本次导入财务字段不一致，已阻止导入；请核对原文件。");
      return;
    }
    const tradingViewNoOp = Boolean(
      tradingViewMerge &&
      recordsForStorage.length > 0 &&
      tradingViewMerge.reconciliation.acceptedIncoming.length === 0 &&
      tradingViewMerge.reconciliation.automaticReplacementIds.length === 0 &&
      tradingViewMerge.reconciliation.duplicates.length >= recordsForStorage.length,
    );
    if (tradingViewNoOp) {
      setNavigationNotice("本次 TradingView 文件中的成交均已存在，未新增记录。");
      setPendingImport(null);
      setPendingParsedImport(null);
      setPendingEnrichedImport(null);
      setPendingImportOriginalExecutions(null);
      setPendingImportMergeBase(null);
      setPendingScreenshotDecisions(null);
      setImportPhase("idle");
      return;
    }
    const mergedBeforeEvidence = tradingViewMerge?.merged ?? mergeExecutions(
        resolvedMonthly?.currentAfterReplacements ?? mergeBase,
        resolvedMonthly?.incomingToMerge ?? recordsForStorage,
      );
    const evidenceUpdated = applyMonthlyHistoryEvidence(mergedBeforeEvidence, [
      ...selectMonthlyEvidenceHistory(importHistory.filter(
        entry => entry.monthly?.documentId !== pendingImport.monthly?.documentId,
      )),
      ...(pendingImport.monthly ? [pendingImport.monthly] : []),
    ]);
    // Compare both overlays on the same merged set: only the changed
    // statement may alter existing evidence, including account-wide evidence.
    const priorEvidenceUpdated = applyMonthlyHistoryEvidence(
      mergedBeforeEvidence,
      selectMonthlyEvidenceHistory(importHistory),
    );
    const mergedExecutions = evidenceUpdated.map((execution, index) =>
      pendingImport.monthly && !belongsToMonthlyDocument(execution, pendingImport.monthly) &&
      JSON.stringify(priorEvidenceUpdated[index]) === JSON.stringify(execution)
        ? mergedBeforeEvidence[index]
        : execution,
    );
    const mergedIds = new Set(mergedExecutions.map((execution) => execution.id));
    // Reinsert explicitly retained conflicting rows together, so storage cannot
    // reinterpret the user's keep-both decision as an unresolved conflict.
    const decidedExistingIds = new Set(reconciliation?.conflicts.flatMap(c => c.existing.map(e => e.id)) ?? []);
    const replaceExecutionIds = currentExecutions
      .filter((execution) => !mergedIds.has(execution.id) || decidedExistingIds.has(execution.id) || Boolean(pendingImport.monthly && belongsToMonthlyDocument(execution, pendingImport.monthly)))
      .map((execution) => execution.id);
    const summaries = buildInstrumentTradeSummaries(mergedExecutions);
    const importedAt = new Date().toISOString();
    const historyEntry: ImportHistoryEntry = {
      ...(pendingImport.monthly ? { monthly: pendingImport.monthly } : {}),
      id: pendingImport.id,
      fileName: pendingImport.fileName,
      sourceLabel: pendingImport.sourceLabel,
      importedAt,
      firstTradeAt: pendingImport.firstTradeAt,
      lastTradeAt: pendingImport.lastTradeAt,
      tradeCount: pendingImport.tradeCount,
      instrumentCount: pendingImport.instrumentCount,
      excludedInstrumentCount: pendingImport.excludedInstrumentCount,
      excludedRecordCount: pendingImport.exclusionGroups.reduce(
        (total, group) => total + group.count,
        0,
      ),
      duplicateTradeCount: pendingImport.duplicateTradeCount,
      ...(pendingImport.tradeNature
        ? { tradeNature: pendingImport.tradeNature }
        : {}),
      ...(pendingImport.simulationRunId
        ? { simulationRunId: pendingImport.simulationRunId }
        : {}),
      ...(pendingImport.sourceKind === "screenshot"
        ? {
            sourceKind: "screenshot" as const,
            captureCount: pendingImport.captureCount ?? 0,
            conflictTradeCount: pendingImport.conflictTradeCount ?? 0,
          }
        : pendingImport.sourceKind === "tradingview"
          ? { sourceKind: "tradingview" as const }
        : {}),
      unresolvedInstrumentCount:
        pendingImport.unresolvedInstrumentCount,
    };
    setSavingImport(true);
    setImportError(null);
    try {
      // Save the affected rows only. Revalidating and rewriting the entire
      // library makes an unrelated legacy row block a statement-only update.
      // Send explicitly retained rows too, so keep-both cannot become a deletion.
      const currentById = new Map(currentExecutions.map(execution => [execution.id, execution]));
      const replacementIds = new Set(replaceExecutionIds);
      const changedExecutions = mergedExecutions.filter(execution =>
        replacementIds.has(execution.id) ||
        JSON.stringify(currentById.get(execution.id)) !== JSON.stringify(execution),
      );
      // Existing evidence-only updates are duplicates to reconciliation unless
      // explicitly replaced. Keep this limited to the computed changed rows.
      for (const execution of changedExecutions) {
        if (currentById.has(execution.id) && !replacementIds.has(execution.id)) {
          replaceExecutionIds.push(execution.id);
          replacementIds.add(execution.id);
        }
      }
      const changedInstrumentIds = new Set(changedExecutions.map(execution => execution.instrument.id));
      await storageClient.mergeExecutions({
        executions: changedExecutions,
        instruments: summaries.filter(({ instrument }) => changedInstrumentIds.has(instrument.id)).map(({ instrument }) => instrument),
        importHistory: [historyEntry],
        ...(replaceExecutionIds.length > 0 ? {
          replaceExecutionIds,
          expectedReplacements: replaceExecutionIds.map(id => currentById.get(id)!),
        } : {}),
      });
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : undefined;
      if (code === "execution-identity-conflict") {
        setImportError("成交与已存记录不一致，本次未保存。请取消导入，刷新后核对账户、成交和原始文件。");
      } else if (code === "conflict") {
        setImportError("同一 CSV 已关联另一证券，请核对已有导入记录。当前预览尚未保存。");
      } else {
        setImportError("SQLite 未能保存这次导入，请检查服务状态后重试。");
      }
      return;
    } finally {
      setSavingImport(false);
    }
    rawGenerationRef.current++; rawExecutionsRef.current = null;
    importedExecutionsRef.current = mergedExecutions;
    setImportedExecutions(mergedExecutions);
    setImportHistory([
      historyEntry,
      ...importHistory.filter((entry) => entry.id !== historyEntry.id),
    ]);
    const importedIds = pendingImport.instruments.map(
      (item) => item.instrument.id,
    );
    for (const evidence of [...(pendingImport.monthly?.positions ?? []), ...(pendingImport.monthly?.events ?? [])]) {
      if (evidence.market && evidence.symbol) importedIds.push(canonicalInstrumentId(evidence.symbol, evidence.market));
    }
    const automaticSyncIds = summaries
      .filter((summary) => importedIds.includes(summary.instrument.id))
      .filter((summary) => {
        const previous = previousSummaries.get(summary.instrument.id);
        const range = marketRanges(summary).daily;
        const previousRange = previous
          ? marketRanges(previous).daily
          : undefined;
        const newestEpisode = sortedEpisodes(summary)[0];
        const previousNewestEpisode = sortedEpisodes(previous)[0];
        const episodeShape = (episode: TradeEpisode | undefined) =>
          episode
            ? `${episode.startedAt}|${episode.endedAt ?? ""}|${episode.status}`
            : "";
        return (
          requiredRangeExpanded(previousRange, range) ||
          episodeShape(newestEpisode) !== episodeShape(previousNewestEpisode)
        );
      })
      .map((summary) => summary.instrument.id);
    const firstImported = summaries.find((item) =>
      importedIds.includes(item.instrument.id),
    );
    if (firstImported && activeView === "review") {
      const importedEpisode = sortedEpisodes(buildInstrumentTradeSummaries(pendingImport.records).find(item=>item.instrument.id===firstImported.instrument.id))[0];
      selectImportedSummary(firstImported, importedEpisode?.id);
    }
    void startMarketDataUpdate(automaticSyncIds, {
      executions: mergedExecutions,
      automaticImport: true,
      batch: automaticSyncIds.length > 1,
    });
    setPendingImport(null);
    setPendingParsedImport(null);
    setPendingEnrichedImport(null);
    setPendingImportOriginalExecutions(null);
    setPendingImportMergeBase(null);
    setPendingScreenshotDecisions(null);
    setImportPhase("idle");
    const nextFile = importFileQueue.current.shift();
    if (nextFile) void parseImport(nextFile);
  }

  function openLibraryEpisode(
    instrumentId: string,
    episodeId: string,
    scopeKey?: string,
    returnView: ReviewReturnView = "library",
    source?: "notification",
  ) {
    setReviewReturnView(returnView);
    const summary = importedInstruments.find((item) => item.instrument.id === instrumentId);
    if (summary && selectImportedSummary(summary, episodeId)) {
      notificationOrigin.current = source === "notification" ? returnView : null;
      setHistoryMode("history");
      setReviewQueueIds(undefined);
      setActivePanelTab("notes");
      setLibraryTarget(undefined);
      setNavigationNotice(null);
      setActiveView("review");
      return;
    }
    setLibraryBrowseState(libraryBrowseByNature.current.get(sharedScope.nature) ?? libraryBrowseState);
    setLibraryTarget({
      requestId: ++libraryTargetSequence.current,
      instrumentId,
      episodeId,
      ...(scopeKey ? { scopeKey } : {}),
    });
    setActiveView("library");
  }

  function returnToLibrary() {
    withCurrentTrades(showLibraryList);
  }

  function showLibraryList() {
    if (activeView !== "library") setLibraryFocusReturnTrigger(document.activeElement);
    // A correction can change the episode ID. Restore its stock, never a different round.
    if (activeView === "review" && !selectedEpisode && selectedImportedInstrumentId &&
        libraryFocusByNature.current.get(sharedScope.nature) === `control:stock-round:${selectedEpisodeId}`) {
      libraryFocusByNature.current.set(sharedScope.nature, `control:stock:${selectedImportedInstrumentId}`);
    }
    setImportManagementOpen(false);
    setPlaying(false);
    setLibraryTarget(undefined);
    const latest = libraryBrowseByNature.current.get(sharedScope.nature) ?? libraryBrowseState;
    setLibraryBrowseState(latest ? { ...latest, selectedInstrumentId: null, selectedEpisodeId: null } : latest);
    setActiveView("library");
  }

  function clearHomeActivityRange() {
    setHomeActivityRange(null);
    // Reload must retain the explicit all-period choice instead of replaying
    // the homepage's original date query. Keep the other source context.
    const url = new URL(window.location.href);
    url.searchParams.set("rangeMode", "all");
    for (const key of ["from", "to", "tradeStart", "tradeEnd"]) url.searchParams.delete(key);
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }

  function returnToDashboardSource() {
    const source = librarySourceSnapshot;
    if (!source) {
      setActiveView("dashboard");
      return;
    }
    updateSharedScope(source.sharedScope, false, true);
    setDashboardRestoreContext(source);
    setLibrarySourceSnapshot(null);
    setLibraryTarget(undefined);
    setPlaying(false);
    setActiveView("dashboard");
  }

  function returnFromReview() {
    if (reviewReturnView === "dashboard") {
      setPlaying(false);
      setLibraryTarget(undefined);
      if (librarySourceSnapshot) returnToDashboardSource();
      else setActiveView("dashboard");
      return;
    }
    if (reviewReturnView === "insights") {
      setPlaying(false);
      setLibraryTarget(undefined);
      setActiveView("insights");
      return;
    }
    if (reviewReturnView === "data") {
      setPlaying(false);
      setLibraryTarget(undefined);
      setActiveView("data");
      return;
    }
    returnToLibrary();
  }

  function continueFromReview() {
    const candidates = buildReviewQueue(tradeLibraryEntries, {status:"pending", ...(reviewQueueIds ? {} : {account:selectedEpisode?.accountId, nature:selectedEpisode?.executions[0] ? displayTradeNature(selectedEpisode.executions[0]) : undefined, simulationRunId:selectedEpisode?.simulationRunId})});
    const next = reviewQueueIds
      ? candidates
        .filter(row => reviewQueueIds.indexOf(row.item.episode.id) > reviewQueueIds.indexOf(activeEpisodeId))
        .sort((left, right) => reviewQueueIds.indexOf(left.item.episode.id) - reviewQueueIds.indexOf(right.item.episode.id))[0]
      : candidates.find(row => row.item.episode.id !== activeEpisodeId);
    if (next) {
      const summary = importedInstruments.find(item => item.instrument.id === next.entry.instrument.id);
      if (summary && selectImportedSummary(summary, next.item.episode.id)) {
        setActivePanelTab("notes");
        setPlaying(false);
        return;
      }
    }
    setReviewQueueIds(undefined);
    setLibraryTarget(undefined);
    if (reviewReturnView === "library") {
      const latest = libraryBrowseByNature.current.get(sharedScope.nature) ?? libraryBrowseState;
      setLibraryBrowseState(latest ? {...latest,selectedInstrumentId:null,selectedEpisodeId:null} : undefined);
    }
    setNavigationNotice("本轮复盘已完成，可以到阶段总结整理下一步。");
    setActiveView(reviewReturnView);
  }

  async function acceptSuggestion(
    suggestion: TagSuggestionRecord,
    finalTagId: string,
    status: "confirmed" | "edited",
  ) {
    const decidedAt = new Date().toISOString();
    const decided: TagSuggestionRecord = {
      ...suggestion,
      status,
      finalTagId,
      decidedAt,
    };
    const current =
      episodeReviews[suggestion.episodeId] ??
      createEmptyEpisodeReviewRecord(
        suggestion.episodeId,
        suggestion.instrumentId,
        decidedAt,
      );
    const review: EpisodeReviewRecord = {
      ...current,
      tagDictionaryVersion: suggestion.tagDictionaryVersion,
      updatedAt: decidedAt,
      confirmedTagIds: [
        ...new Set([...current.confirmedTagIds, finalTagId]),
      ],
    };
    await storageClient.putSuggestionDecision({ suggestion: decided, review });
    setSuggestionDecisions((records) => [
      ...records.filter(({ id }) => id !== decided.id),
      decided,
    ]);
    setEpisodeReviews((records) => ({
      ...records,
      [review.episodeId]: review,
    }));
  }

  function confirmSuggestion(suggestion: TagSuggestionRecord) {
    return acceptSuggestion(suggestion, suggestion.tagId, "confirmed");
  }

  function editSuggestion(
    suggestion: TagSuggestionRecord,
    finalTagId: string,
  ) {
    return acceptSuggestion(suggestion, finalTagId, "edited");
  }

  async function rejectSuggestion(suggestion: TagSuggestionRecord) {
    const decided: TagSuggestionRecord = {
      ...suggestion,
      status: "rejected",
      finalTagId: null,
      decidedAt: new Date().toISOString(),
    };
    await suggestionRepository.put(decided);
    setSuggestionDecisions((records) => [
      ...records.filter(({ id }) => id !== decided.id),
      decided,
    ]);
  }

  async function revokeSuggestion(suggestion: TagSuggestionRecord) {
    const finalTagId = suggestion.finalTagId ?? suggestion.tagId;
    const current = episodeReviews[suggestion.episodeId];
    if (!current) throw new Error("该回合记录已变化，请刷新后重试。");
    const supportedElsewhere = suggestionDecisions.some(item => item.id !== suggestion.id &&
      item.episodeId === suggestion.episodeId && (item.status === "confirmed" || item.status === "edited") &&
      (item.finalTagId ?? item.tagId) === finalTagId);
    const decidedAt = new Date().toISOString();
    const decided: TagSuggestionRecord = { ...suggestion, status: "rejected", finalTagId: null, decidedAt };
    const review: EpisodeReviewRecord = {
      ...current,
      updatedAt: decidedAt,
      confirmedTagIds: supportedElsewhere ? current.confirmedTagIds : current.confirmedTagIds.filter(id => id !== finalTagId),
    };
    await storageClient.putSuggestionDecision({ suggestion: decided, review });
    setSuggestionDecisions(records => records.map(item => item.id === decided.id ? decided : item));
    setEpisodeReviews(records => ({ ...records, [review.episodeId]: review }));
  }

  function applyCommand(command: DrawingCommand) {
    setDrawingHistory((history) =>
      applyDrawingCommand(history, command, activeCursor),
    );
    if (command.type === "add") setActiveTool("cursor");
  }

  function setReviewTimeframe(next: Timeframe) {
    if (
      selectedImportedInstrument &&
      !importedAvailability[next].enabled
    ) {
      return;
    }
    invalidatePendingImportedReplayRestore();
    setTimeframe(next);
    setSelectedDrawingId(null);
  }

  function previousImported() {
    const exact = importedReplay.currentCursor === activeCursor;
    const previous = exact
      ? importedReplay.previous()
      : importedTimelineCandles.findLast(
          (candle) => candleKnowledgeAt(candle) < activeCursor,
        )
        ? candleKnowledgeAt(
            importedTimelineCandles.findLast(
              (candle) => candleKnowledgeAt(candle) < activeCursor,
            )!,
          )
        : undefined;
    if (previous) {
      invalidatePendingImportedReplayRestore();
      setImportedCursor(previous);
    }
  }

  function nextImported() {
    const exact = importedReplay.currentCursor === activeCursor;
    const next = exact
      ? importedReplay.next()
      : importedTimelineCandles.find(
          (candle) => candleKnowledgeAt(candle) > activeCursor,
        )
        ? candleKnowledgeAt(
            importedTimelineCandles.find(
              (candle) => candleKnowledgeAt(candle) > activeCursor,
            )!,
          )
        : undefined;
    if (next) {
      invalidatePendingImportedReplayRestore();
      setImportedCursor(next);
    }
  }

  function nextImportedExecution() {
    const fromReplay = importedReplay.nextExecution();
    const next =
      fromReplay > activeCursor
        ? fromReplay
        : selectedEpisode?.executions.find(
            (execution) => execution.executedAt > activeCursor,
          )?.executedAt;
    if (next) {
      invalidatePendingImportedReplayRestore();
      setImportedCursor(next);
    }
  }

  async function saveEpisodeReview(record: EpisodeReviewRecord) {
    const requiresDrawingFlush = Boolean(
      record.review.completed || record.review.deferredReason?.trim(),
    );
    if (requiresDrawingFlush && record.episodeId === activeEpisodeId) {
      if (drawingSaveErrorsRef.current[record.episodeId]) {
        throw new Error(
          "复盘状态尚未保存，请点击“重试保存复盘状态”后再完成本回合。",
        );
      }
      try {
        await flushLatestDrawingState({
          version: 2,
          episodeId: record.episodeId,
          replayCursor: selectedImportedInstrument
            ? effectiveImportedCursor
            : activeCursor,
          timeframe,
          activePanelTab,
          drawings: drawingHistory.present,
        });
      } catch {
        throw new Error(
          "复盘状态尚未保存，请点击“重试保存复盘状态”后再完成本回合。",
        );
      }
    }
    const persisted = await reviewRepository.put(record);
    if (!persisted) throw new Error("复盘记录已更新，本次保存未被接受，请重新载入后重试");
    setEpisodeReviews((current) => {
      const visible = current[record.episodeId];
      if (
        visible &&
        Date.parse(visible.updatedAt) > Date.parse(record.updatedAt)
      ) {
        return current;
      }
      return {
        ...current,
        [record.episodeId]: record,
      };
    });
  }

  function startScreenshotImport(files: File[]) {

                importRequestSequence.current += 1;
                setImportError(null);
                setPendingImport(null);
                setPendingParsedImport(null);
                setPendingEnrichedImport(null);
                setPendingImportOriginalExecutions(null);
                setPendingImportMergeBase(null);
                setPendingScreenshotDecisions(null);
                void screenshotImport.start(files).catch((error) => {
                  setImportError(
                    error instanceof Error ? error.message : "截图识别失败",
                  );
                });

  }

  const prepareImportPage = () => {
    if (!libraryDataScope.isScoped) return false;
    setDataTab("import");
    setActiveView("data");
    return true;
  };
  const importPanelVisible = dataOpened && activeView === "data" && dataTab === "import";
  const importStatus = importing && (
    <p role="status" className={importPanelVisible ? undefined : "global-import-status"}>正在处理导入记录…</p>
  );
  const importActions = {
    disabled: importing,
    onTradingView: () => { if (prepareImportPage()) return; clearSupplement(); tradingViewInputRef.current?.click(); },
    onFile: () => { if (prepareImportPage()) return; clearSupplement(); importFileRef.current?.click(); },
    onScreenshot: () => { if (prepareImportPage()) return; clearSupplement(); importScreenshotRef.current?.click(); },
  };

  // Global search and utility menus are mounted only by the active page. They
  // keep the workspace-owned callbacks and scope while allowing the shared
  // header to align search with the scope inputs and utilities with H01.
  const workspaceGlobalSearch = (
    <TradingRoomGlobalSearch
      facts={directory.model?.global}
      entries={tradeLibraryEntries}
      scope={sharedScope}
      status={libraryDataScope.isScoped ? (libraryDataScope.error ? "error" : "loading") : "ready"}
      onOpenSearchResult={openGlobalSearchResult}
      onRequireFullData={libraryDataScope.isScoped ? libraryDataScope.ensureFull : undefined}
    />
  );
  const workspaceGlobalUtilities = (returnView: ReviewReturnView) => (
    <TradingRoomGlobalUtilities
      facts={directory.model?.global}
      entries={tradeLibraryEntries}
      scope={sharedScope}
      marketDataStatuses={marketDataStatuses}
      marketDataLabels={marketDataLabels}
      status={libraryDataScope.isScoped ? "loading" : "ready"}
      onRequireFullData={libraryDataScope.isScoped ? libraryDataScope.ensureFull : undefined}
      onOpenNotification={item => openGlobalNotification(item, returnView)}
      onOpenAccountAndCurrency={openAccountAndCurrency}
    />
  );
  const workspaceScopeControls = (
    <LibraryScopeControls
      scope={sharedScope}
      accountOptions={sharedAccountOptions}
      simulationRunOptions={sharedSimulationRunOptions}
      onChange={patch => updateSharedScope(patch.nature ? { nature: patch.nature } : patch)}
    />
  );

  const episodeSidebar = (
    <EpisodeSidebar
      pendingReviewInstrumentIds={pendingReviewInstrumentIds}
      importedInstruments={importedInstruments}
      showDemo={showDemo}
      importing={importing}
      importPhase={importPhase}
      importError={importError}
      onImport={(file) => startStatementBatch([file])}
      onImportFiles={startStatementBatch}
      onTradingViewImport={(file) => {
        screenshotImport.cancel();
        importRequestSequence.current += 1;
        setPendingImport(null);
        setImportError(null);
        void parseImport(file);
      }}
      onScreenshotImport={startScreenshotImport}
      onOpenHistory={() => setShowImportHistory(true)}
      revealedDemoExecutions={demoSnapshot.executions}
      selectedInstrumentId={selectedInstrumentId}
      onSelectInstrument={(id) => {
        selectInstrument(id);
        setImportManagementOpen(false);
        setStockDrawerOpen(false);
      }}
      marketDataStatuses={marketDataStatuses}
      marketDataLabels={marketDataLabels}
      onUpdateMarketData={(instrumentId) =>
        void startMarketDataUpdate([instrumentId], {
          refreshMetadata: true,
          priority: "interactive",
        })
      }
      onUpdateAllMarketData={() =>
        void startMarketDataUpdate(
          importedInstruments.map((item) => item.instrument.id),
          { refreshMetadata: true, batch: true },
        )
      }
      onRetryFailedMarketData={() =>
        void startMarketDataUpdate(failedMarketDataIds, {
          refreshMetadata: true,
          batch: true,
        })
      }
      marketDataRefresh={marketDataRefresh}
    />
  );

  const marketStatusValues = Object.values(marketDataStatuses);
  const appMarketStatus = marketStatusValues.length === 0
    ? "not-requested" as const
    : marketStatusValues.every(status => status === "complete" || status === "ready")
      ? "complete" as const
      : marketStatusValues.some(status => status === "syncing")
        ? "syncing" as const
        : "partial" as const;
  const coveredMarkets = [...new Set(importedInstruments.map(({ instrument }) => instrument.market).filter(Boolean))].sort();
  const fxFooterStatus = !fxSnapshot
    ? "未接入"
    : fxSnapshot.status === "complete"
      ? `已更新 · ${fxSnapshot.asOf.slice(0, 10)}`
      : fxSnapshot.status === "partial" ? "部分可用" : "待补齐";
  const cashSlot = showDemo ? undefined : cashScopeReady && cashNature ? (
    <>
      <CashBaselinePanel
        embedded
        state={cashBaselineForScope}
        accounts={sharedAccountOptions}
        scopeAccountIds={sharedScope.accountIds}
        nature={cashNature}
        simulationRunId={cashSimulationRunId}
        loading={cashLoadingForScope}
        saving={cashSaving}
        error={cashErrorForScope}
        onSave={saveCashBaseline}
      />
      {cashSavedFactForScope && cashErrorForScope !== `${CASH_SUMMARY_REFRESH_NOTICE}；请重试读取` && (
        <p role="status">{CASH_SUMMARY_REFRESH_NOTICE}</p>
      )}
      {cashSavedFactForScope && cashSummaryRefreshErrorForScope && (
        <button
          type="button"
          onClick={() => { void refreshCashData(); }}
          disabled={cashLoadingForScope || cashSaving}
        >
          重试读取现金摘要
        </button>
      )}
    </>
  ) : (
    <p role="status">{cashNature === "simulation" && !cashSimulationRunId ? "请先选择模拟运行后编辑现金基准。" : "当前交易性质尚未核实，现金基准暂不可用。"}</p>
  );

  const fullHandlers = { changeLibraryScope, showSearchResult,
    latestNotification: (item: GlobalNotification) =>
      buildGlobalNotifications(tradeLibraryEntries, sharedScope, {marketDataStatuses, marketDataLabels}).items
        .find(candidate => candidate.id === item.id && candidate.action === item.action && candidate.instrumentId === item.instrumentId),
    openGlobalNotification, openDataCheck, openLibraryEpisode, startMarketDataUpdate,
    entries: scopedTradeLibraryEntries };
  const committed = useRef<typeof fullHandlers | undefined>(undefined);
  useLayoutEffect(() => {
    committed.current = !directoryPage && storageState === "ready" && evidencePublication &&
      evidencePublicationRef.current === evidencePublication && rawExecutionsRef.current !== null
      ? fullHandlers : undefined;
    const request = directoryUpgrade.current;
    if (request && !directoryPage && storageState === "ready") {
      directoryUpgrade.current = null;
      if (committed.current) request.resolve();
      else request.reject(Error("Incomplete trade snapshot"));
    }
  });
  function deferNavigation(action: (api: typeof fullHandlers) => void, id?: string, episodeId?: string, accountId?: string) {
    const attempt = ++navigationAttemptRef.current;
    const from = directoryPage;
    const expected = episodeId && directory.model?.ordered.find(row => row.instrument.id === id && row.episodeId === episodeId);
    void requireAuthoritative().then(() => {
      if (attempt !== navigationAttemptRef.current || !reloadOwnerMounted.current) return;
      const api = committed.current;
      if (!api || from?.liveIndexRevision !== liveRevision.current ||
          (id && !api.entries.some(entry => entry.instrument.id === id &&
            entry.instrument.market === from?.liveDirectory.instruments.find(x => x.instrument.id === id)?.instrument.market &&
            entry.episodes.some(({ episode }) => (!episodeId || (expected && episode.id === episodeId &&
              episode.accountId === expected.accountId)) && (!accountId || episode.accountId === accountId))))) {
        setNavigationNotice("交易数据已变化，请重新选择。");
        return;
      }
      action(api);
    }).catch(() => undefined);
  }
  function retryAccountRecovery() {
    setStorageState("account-retry");
    setAliasRecoveryAttempt(value => value + 1);
  }
  const focusRecoveredLibrary = useRef(false);
  useEffect(() => {
    if (!focusRecoveredLibrary.current || (!directoryPage && storageState !== "ready")) return;
    focusRecoveredLibrary.current = false;
    if (document.activeElement === document.body) {
      document.querySelector<HTMLElement>(".library-route-title h1")?.focus({ preventScroll: true });
    }
  }, [directoryPage, storageState]);

  if (storageState !== "ready" && !directoryPage) {
    const library = formalSimulationEntry && !showDemo && activeView === "library";
    const account = storageState === "account-error" || storageState === "account-retry";
    if (account || storageState === "error" || storageState === "read-retry") {
      return <WorkspaceRecovery
        kind={account ? "account" : "storage"}
        library={library}
        message={account ? aliasRecoveryError ?? "暂时无法读取账户映射。" : storageError ?? "暂时无法读取交易数据。"}
        retrying={storageState === "account-retry" || storageState === "read-retry"}
        onRetry={() => {
          focusRecoveredLibrary.current = library;
          if (account) {
            retryAccountRecovery();
          } else {
            setStorageState("read-retry");
            setBootstrapAttempt({});
          }
        }}
        onCancel={() => {
          bootstrapController.current?.abort();
          focusRecoveredLibrary.current = false;
          setStorageState(account ? "account-error" : "error");
        }}
        onReadFull={!account && libraryDataScope.isScoped
          ? () => { void libraryDataScope.ensureFull().catch(() => undefined); } : undefined}
      />;
    }
    if (storageState === "loading") return renderWorkspaceConnecting(library);
    return renderWorkspaceConnecting(library,
      <section className="review-workspace review-workspace-loading" aria-busy={true} aria-label="SQLite 存储状态">
        <strong>正在迁移浏览器交易数据</strong>
        <span>首次升级会将现有浏览器数据安全迁移到 SQLite。</span>
      </section>
    );
  }

  const navigationView = activeView === "review" && !showDemo && selectedImportedInstrument ? reviewReturnView : activeView;
  const roomRail = formalSimulationEntry && !showDemo && activeView !== "review";
  return (
    <main ref={workspaceRoot} className={`trade-review-app ${activeView === "review" ? "is-review" : ""} ${activeView === "library" ? "is-library" : ""}`}
    >
      <input hidden ref={importFileRef} aria-label="导入交易记录" type="file" accept=".xlsx,.xls,.pdf" multiple={!supplementScope} disabled={importing} onChange={(event) => {
        const files = Array.from(event.target.files ?? []);
        if (files.length) startStatementBatch(files);
        event.currentTarget.value = "";
      }} />
      <input hidden ref={tradingViewInputRef} aria-label="导入 TradingView 模拟交易" type="file" accept=".csv,text/csv" disabled={importing} onChange={event => {
        const file = event.target.files?.[0];
        if (file) { screenshotImport.cancel(); importRequestSequence.current += 1; setPendingImport(null); setImportError(null); void parseImport(file); }
        event.currentTarget.value = "";
      }} />
      <input hidden ref={importScreenshotRef} aria-label="从截图恢复交易" type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" multiple disabled={importing} onChange={(event) => {
        const files = Array.from(event.target.files ?? []);
        if (files.length) startScreenshotImport(files);
        event.currentTarget.value = "";
      }} />
      <aside className={`app-header app-sidebar ${roomRail ? "room-rail" : ""} ${mobileNavOpen ? "mobile-nav-open" : ""}`} inert={stockDrawerOpen || Boolean(dataTarget)} aria-label="主导航">
        <div className="brand">
          <div className="brand-mark">
            <BookOpenCheck size={19} />
          </div>
          <div>
            <strong>TradeReview</strong>
            <span>历史交易复盘</span>
          </div>
        </div>
        <button
          type="button"
          className="mobile-nav-trigger"
          aria-label="导航"
          aria-expanded={mobileNavOpen}
          aria-controls="primary-navigation"
          onClick={() => setMobileNavOpen((open) => !open)}
          onKeyDown={event => { if (event.key === "Escape") setMobileNavOpen(false); }}
        >
          <Menu size={18} />
          <span>导航</span>
        </button>
        <nav id="primary-navigation" className="app-nav" aria-label="主导航" onKeyDown={event => { if (event.key === "Escape") { setMobileNavOpen(false); document.querySelector<HTMLButtonElement>(".mobile-nav-trigger")?.focus(); } }}>
          <button
            type="button"
            className={navigationView === "dashboard" ? "active" : ""}
            aria-current={navigationView === "dashboard" ? "page" : undefined}
            aria-label={roomRail ? "首页" : "我的交易室"}
            title="我的交易室"
            onClick={() => {
              setPlaying(false);
              setMobileNavOpen(false);
              if (homeLibraryEntry?.returnTo) window.location.assign(homeLibraryEntry.returnTo);
              else if (librarySourceSnapshot) returnToDashboardSource();
              else window.location.assign("/home");
            }}
          >
            {roomRail ? <RoomNavIcon name="首页" /> : <LayoutDashboard size={16} aria-hidden="true" />}
            <span className="app-nav-label">{roomRail || activeView === "library" ? "首页" : "我的交易室"}</span>
          </button>
          <button
            type="button"
            className={navigationView === "library" ? "active" : ""}
            aria-current={navigationView === "library" ? "page" : undefined}
            aria-label="交易库"
            title="交易库"
            onClick={() => {
              if (activeView !== "review") setLibrarySourceSnapshot(null);
              returnToLibrary();
              setMobileNavOpen(false);
            }}
          >
            {roomRail ? <RoomNavIcon name="交易库" /> : <BookOpenCheck size={16} aria-hidden="true" />}
            <span className="app-nav-label">交易库</span>
          </button>
          <button
            type="button"
            className={navigationView === "insights" ? "active" : ""}
            aria-current={navigationView === "insights" ? "page" : undefined}
            aria-label="分析"
            title="分析"
            onClick={() => {
              setMobileNavOpen(false);
              setActiveView("insights");
            }}
          >
            {roomRail ? <RoomNavIcon name="分析" /> : <BarChart3 size={16} aria-hidden="true" />}
            <span className="app-nav-label">分析</span>
          </button>
          <button
            type="button"
            className={navigationView === "data" && dataTab !== "settings" ? "active" : ""}
            aria-current={navigationView === "data" && dataTab !== "settings" ? "page" : undefined}
            aria-label="数据"
            title="数据"
            onClick={() => {
              setPlaying(false);
              setMobileNavOpen(false);
              setActiveView("data", dataTab === "settings" ? "import" : undefined);
            }}
          >
            {roomRail ? <RoomNavIcon name="数据" /> : <Database size={16} aria-hidden="true" />}
            <span className="app-nav-label">数据</span>
          </button>
          <button type="button" className="app-nav-disabled" disabled aria-disabled="true" aria-label="策略，未开放" title="策略功能尚未开放">
            {roomRail ? <RoomNavIcon name="策略" /> : <Workflow size={16} aria-hidden="true" />}
            <span className="app-nav-label">策略</span>
            <small>未开放</small>
          </button>
        </nav>
        <div className="app-nav-secondary" aria-label="辅助导航">
          <button type="button" className={navigationView === "data" && dataTab === "settings" ? "active" : ""} aria-current={navigationView === "data" && dataTab === "settings" ? "page" : undefined} aria-label="设置" title="设置" onClick={() => {
            setPlaying(false);
            setMobileNavOpen(false);
            setActiveView("data", "settings");
          }}>
            {roomRail ? <RoomNavIcon name="设置" /> : <Settings2 size={16} aria-hidden="true" />}
            <span className="app-nav-label">设置</span>
          </button>
        </div>
      </aside>

      {mobileNavOpen && <button className="mobile-navigation-backdrop" aria-label="关闭导航" onClick={() => setMobileNavOpen(false)} />}
      <div className="app-content">
      {!directoryPage && aliasRecoveryState === "loading" && !showDemo && <p role="status" className="navigation-notice">正在恢复账户范围…</p>}
      {!directoryPage && aliasRecoveryState === "error" && !showDemo && aliasRecoveryError && <p role="alert" className="navigation-notice">账户范围恢复失败：{aliasRecoveryError}<button type="button" onClick={retryAccountRecovery}>重试账户范围恢复</button></p>}
      {activeView === "review" && showDemo && !selectedImportedInstrument && <header className="page-header review-page-header" aria-label="页面顶栏" inert={stockDrawerOpen || Boolean(dataTarget)}>
        <div className="header-actions">
          <span className="demo-chip">
            {showDemo && <Sparkles size={13} />}
            演示行情
          </span>
          {activeView === "review" && <button type="button" className="stock-list-trigger" aria-label="打开股票列表" aria-haspopup="dialog" aria-expanded={stockDrawerOpen} onClick={() => setStockDrawerOpen(true)}><Menu size={19} /><span>股票</span></button>}
          <div className="review-layout-controls" inert={stockDrawerOpen || Boolean(dataTarget)} aria-label="复盘布局">
            {showDemo && <>
              <button className="mobile-trades-toggle" aria-expanded={mobileTradesOpen} onClick={() => setMobileTradesOpen(value=>!value)}>{mobileTradesOpen ? "收起本股交易" : "本股交易"}</button>
              <button className="desktop-left-toggle" aria-expanded={layout.left} onClick={() => { setFocusedChart(false); setLayout((value) => ({ ...value, left: !value.left })); }}>{layout.left ? "收起交易导航" : "展开交易导航"}</button>
              <button className="desktop-right-toggle" aria-expanded={layout.right} onClick={() => { setFocusedChart(false); setLayout((value) => ({ ...value, right: !value.right })); }}>{layout.right ? "收起复盘面板" : "展开复盘面板"}</button>
            </>}
            <button aria-pressed={focusedChart} onClick={toggleFocus}>{focusedChart ? "标准布局" : "专注图表"}</button>
          </div>
          <div className="user-avatar">ZL</div>
        </div>
      </header>}
      {showDemo && activeView !== "review" && <header className="page-header" aria-label="页面顶栏" inert={stockDrawerOpen || Boolean(dataTarget)}>
        <div className="header-actions">
          <button type="button" className="secondary-action" onClick={() => setActiveView("review")}>返回演示复盘</button>
        </div>
      </header>}
      {mobileTradesOpen && <button className="stock-drawer-backdrop" aria-label="关闭本股交易遮罩" onClick={() => setMobileTradesOpen(false)} />}
      {importError && activeView !== "data" && <p role="alert" className="navigation-notice">{importError}</p>}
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
              : activeView === "data"
                ? "data-management-mode"
              : ""
        }`}
      >
        <div
          aria-hidden={activeView !== "dashboard"}
          style={{
            display: activeView === "dashboard" ? "block" : "none",
            gridColumn: "1 / -1",
            minWidth: 0,
            minHeight: 0,
            overflow: "auto",
          }}
        >
          {dashboardOpened && <ReviewDashboard
            visible={activeView === "dashboard"}
            sharedScope={sharedScope}
            onSharedScopeChange={updateSharedScope}
            sharedAccountOptions={sharedAccountOptions}
            entries={tradeLibraryEntries}
            colorScheme={settings.colorScheme}
            instrumentMetadata={instrumentMetadata}
            fxSnapshot={fxSnapshot}
            principalEnabled={!showDemo}
            holdingsQuotesByInstrument={holdingsQuotesByInstrument}
            holdingsCandlesByInstrument={marketDataCandles}
            holdingsAsOf={holdingsAsOf}
            holdingsStaleAfterDays={3}
            qualityInput={!showDemo ? qualityInput : undefined}
            onQualityModelChange={updateQualityModel}
            onOpenDataManagement={openQualityDetails}
            onOpenPrincipalSettings={() => {
              setPlaying(false);
              setDataTab("settings");
              setActiveView("data");
            }}
            onRetryDataQuality={retryDataQuality}
            onOpenDataCheck={openQualityDataCheck}
            onOpenSearchResult={openGlobalSearchResult}
            onOpenGlobalNotification={openGlobalNotification}
            onOpenAccountAndCurrency={openAccountAndCurrency}
            onViewAllPending={request => withCurrentTrades(() => openPendingLibrary(request))}
            onViewHistoryLibrary={request => withCurrentTrades(() => openHistoryLibrary(request))}
            restoreBrowseContext={dashboardRestoreContext}
            globalEntryStatus="ready"
            cashSummary={cashSummaryForScope}
            cashBaselineDetails={cashBaselineDetailsForScope}
            cashLoading={cashLoadingForScope}
            cashError={cashErrorForScope}
            onOpenInReview={(instrumentId, episodeId, queueIds) => {
              const summary = importedInstruments.find((item) => item.instrument.id === instrumentId);
              if (!summary || !selectImportedSummary(summary, episodeId)) {
                setNavigationNotice("该交易回合已变化，请返回我的交易室重新选择。");
                return;
              }
              setNavigationNotice(null);
              setReviewQueueIds(queueIds);
              setHistoryMode("history");
              setActivePanelTab("notes");
              setReviewReturnView("dashboard");
              setLibraryTarget(undefined);
              setActiveView("review");
            }}
          />}
        </div>
        <div
          aria-hidden={activeView !== "data"}
          className="data-management-page"
          style={{
            display: activeView === "data" ? "block" : "none",
            gridColumn: "1 / -1",
            minWidth: 0,
            minHeight: 0,
            overflow: "auto",
          }}
        >
          {dataOpened && <DataManagement
            liveIndex={!showDemo && ownsDecodedBootstrap ? {
              active: activeView === "data",
              executions: importedExecutions,
              history: importHistory,
            } : undefined}
            unifiedHeader
            scopeControls={activeView === "data" ? workspaceScopeControls : undefined}
            globalTools={activeView === "data" ? workspaceGlobalUtilities("data") : undefined}
            scopeTools={activeView === "data" ? workspaceGlobalSearch : undefined}
            activeTab={dataTab}
            onTabChange={setDataTab}
            importActions={importActions}
            importStatus={importPanelVisible ? importStatus : null}
            marketRefresh={{
              instrumentCount: importedInstruments.length,
              state: marketDataRefresh,
              onRefresh: () => void startMarketDataUpdate(undefined, {
                refreshMetadata: true,
                batch: true,
              }),
              onCancel: cancelMarketDataUpdate,
              onRetryFailed: () => void startMarketDataUpdate(failedMarketDataIds, {
                refreshMetadata: true,
                batch: true,
              }),
              onRecoverUnfinished: () => void recoverUnfinishedMarketData(),
            }}
            retainedInstruments={storedInstruments}
            activeInstrumentIds={importedInstruments.map((item) => item.instrument.id)}
            onOpenDataCheck={(instrumentId) => openDataCheck(instrumentId, "")}
            importHistoryCount={importHistory.length}
            onOpenImportHistory={() => setShowImportHistory(true)}
            importError={importError}
            navigationNotice={navigationNotice}
            onDismissNotice={() => {
              setImportError(null);
              setNavigationNotice(null);
            }}
            qualitySlot={homeLibraryEntry && !showDemo ? (activeView === "data" && dataTab === "quality" &&
              <ScopedQualityDetails
                accountLabelsByEpisode={qualityAccounts?.byEpisode}
                entries={tradeLibraryEntries}
                sharedScope={sharedScope}
                asOf={holdingsAsOf}
                instrumentMetadata={instrumentMetadata}
                quotes={holdingsQuotesByInstrument}
                input={qualityInput}
                hydratedIds={hydratedMarketIds}
                marketStates={marketStates}
                accountState={aliasRecoveryState}
                fxLoading={fxRates.loading}
                fxError={fxRates.error}
                onReadAgain={ids => {
                  const retry = new Set(ids);
                  for (const id of retry) marketHydrationKeys.current.delete(id);
                  setHydratedMarketIds(current => new Set([...current].filter(id => !retry.has(id))));
                  setMarketReadAttempt(attempt => attempt + 1);
                }}
                onOpenDataManagement={() => setDataTab("import")}
                onRetryDataQuality={retryDataQuality}
                onOpenDataCheck={openQualityDataCheck}
              />
            ) : qualityModel ? (
              <QualityDetails
                accountLabelsByEpisode={qualityAccounts?.byEpisode}
                model={qualityModel}
                onOpenDataManagement={openQualityDetails}
                onRetryDataQuality={retryDataQuality}
                onOpenDataCheck={openQualityDataCheck}
              />
            ) : undefined}
            principalSlot={!showDemo ? (sharedScope.nature === "unknown" ? <p role="status">交易性质尚未核实，参考分配资本不可用。请先核对账本性质。</p> : <TradingRoomPrincipalSlot
                entries={scopedTradeLibraryEntries}
                sharedScope={{ nature: sharedScope.nature, simulationRunId: sharedScope.simulationRunId, accountIds: sharedScope.accountIds, reportCurrency: sharedScope.reportCurrency }}
                instrumentMetadata={instrumentMetadata}
                fxSnapshot={fxSnapshot}
                enabled
              />
            ) : undefined}
            fxSlot={resolvedFxSlot}
            cashSlot={cashSlot}
            accountMigrationSlot={!showDemo ? <TradingViewAccountMigrationPanel onCommitted={reloadAfterMigrationCommit} /> : undefined}
          />}
        </div>
        {activeView === "library" ? (
          <div className="library-page-shell">

          {homeLibraryEntry?.notice&&<p role="status">{homeLibraryEntry.notice}</p>}
          {libraryDataScope.isScoped && (libraryDataScope.error || libraryDataScope.phase==='upgrading') && <p role="status" className="navigation-notice">{libraryDataScope.error ? <>完整交易库读取失败：{libraryDataScope.error} <button className="library-scope-retry" onClick={()=>void libraryDataScope.ensureFull().catch(()=>undefined)}>重试完整读取</button></> : libraryDataScope.phase==='upgrading' ? '正在读取完整交易库，当前证券和筛选保持不变…' : null}</p>}
          <TradeLibrary
            directory={directory.model}
            directoryRevision={directoryPage?.liveDirectoryRevision}
            liveFillList={formalSimulationEntry && !showDemo}
            homeActivity={homeActivityRange}
            hasImportedTrades={tradeLibraryEntries.length > 0}
            claimDirectoryMount={directoryPage ? claimDirectoryMount : undefined}
            onRequireStock={directoryPage ? requireCurrentStock : undefined}
            dailyReady={quotedEntry ? hydratedMarketIds : undefined}
            dailyReadStatuses={quotedEntry ? marketDataDailyStatuses : undefined}
            onRequireDaily={quotedEntry ? setDetailDailyId : undefined}
            onVisibleInstruments={localizeVisibleOnly && hydrated && !directoryPage && !libraryDataScope.isScoped
              && sharedScope.nature === "live" ? localizeLibraryPage : undefined}
            onOpenSimulation={formalSimulationEntry ? () => window.location.assign(libraryModeHref("simulation")) : undefined}
            sourceBar={(homeLibraryEntry?.returnTo || librarySourceSnapshot || (sharedScope.nature === "live" && homeActivityRange && (homeActivityRange.from || homeActivityRange.to))) && <div className="library-source-bar">
              {sharedScope.nature === "live" && homeActivityRange && (homeActivityRange.from || homeActivityRange.to) && <span role="status">首页成交期间：{homeActivityRange.from ?? '最早'} 至 {homeActivityRange.to ?? '最新'}</span>}
              {homeLibraryEntry?.returnTo && <a className="library-source-return" href={homeLibraryEntry.returnTo}>返回我的交易室</a>}{librarySourceSnapshot && <button type="button" className="library-source-return" onClick={returnToDashboardSource}>返回我的交易室</button>}
              {sharedScope.nature === "live" && homeActivityRange && (homeActivityRange.from || homeActivityRange.to) && <button type="button" className="library-source-return" onClick={clearHomeActivityRange}>清除成交期间</button>}
            </div>}
            onRequireFullData={directoryPage ? requireAuthoritative : libraryDataScope.isScoped ? libraryDataScope.ensureFull : undefined}
            sharedScope={sharedScope}
            onSharedScopeChange={changeLibraryScope}
            sharedAccountOptions={sharedAccountOptions}
            defaultMode="stocks"
            key={`${libraryTarget?.requestId ?? 0}:${sharedScope.nature}`}
            initialBrowseState={libraryBrowseState}
            initialFocusKey={libraryFocusRestoreOverride === undefined ? libraryFocusByNature.current.get(sharedScope.nature) : libraryFocusRestoreOverride ?? undefined}
            focusReturnTrigger={libraryFocusReturnTrigger}
            onFocusKeyChange={key => {
              if (sharedScope.nature === "live") liveList.captureFocus(key);
              if (key) libraryFocusByNature.current.set(sharedScope.nature, key);
              else libraryFocusByNature.current.delete(sharedScope.nature);
            }}
            onBrowseStateChange={state => {
              libraryBrowseByNature.current.set(sharedScope.nature, state);
              liveList.commit(state);
              setLibraryFocusRestoreOverride(undefined);
              setLibraryFocusReturnTrigger(null);
            }}
            entries={directoryPage ? directory.entries : scopedTradeLibraryEntries}
            scopeFilterEntries={homeLibraryEntry?filterEntriesBySharedScope(tradeLibraryEntries,sharedScope):undefined}
            sharedSimulationRunOptions={sharedSimulationRunOptions}
            instrumentMetadata={instrumentMetadata}
            roomFxSnapshot={liveLibrary ? libraryFxSnapshot : fxSnapshot}
            roomFxUpdating={libraryFxUpdating}
            roomFxUpdateFailed={liveLibrary && !libraryFxUpdating && Boolean(libraryFx?.failed || fxRates.error)}
            candlesByInstrument={marketDataCandles}
            marketDataStatuses={marketDataStatuses}
            marketDataLabels={marketDataLabels}
            localizedMetadataFailures={localizedMetadataFailures}
            timeframe={legacyTimeframe}
            onTimeframeChange={(next) => {
              if (next === "1D" || next === "1W") setLegacyTimeframe(next);
            }}
            onOpenInReview={(instrumentId, episodeId, queueIds) => directoryPage ? deferNavigation(api => {
              api.openLibraryEpisode(instrumentId, episodeId);
              setReviewQueueIds(queueIds);
            }, instrumentId, episodeId) : withCurrentTrades(refreshed => {
              if (refreshed) {
                showSearchResult({ instrumentId, episodeId });
                return;
              }
              const summary = importedInstruments.find((item) => item.instrument.id === instrumentId);
              if (!summary || !selectImportedSummary(summary, episodeId)) {
                setNavigationNotice("该交易回合已变化，请返回股票库重新选择。");
                return;
              }
              setNavigationNotice(null);
              setReviewQueueIds(queueIds);
              setHistoryMode("history");
              setActivePanelTab("notes");
              setReviewReturnView("library");
              setLibraryTarget(undefined);
              setActiveView("review");
            })}
            reviewsHydrated={reviewsHydrated}
            target={libraryTarget}
            onSaveReview={async record => {
              if (directoryPage) {
                await requireAuthoritative();
                throw Error("已读取完整记录，请核对后再次保存。");
              }
              await libraryDataScope.ensureFull(); await saveEpisodeReview(record); }}
            reviewExtras={reviewExtras}
            globalSearch={workspaceGlobalSearch}
            globalTools={workspaceGlobalUtilities("library")}
            onInspectData={directoryPage ? (id, account) => deferNavigation(api => api.openDataCheck(id, account), id, undefined, account) : openDataCheck}
            onRefreshMarketData={(instrumentId) => directoryPage
              ? deferNavigation(api => void api.startMarketDataUpdate([instrumentId], { refreshMetadata: true, priority: "interactive" }), instrumentId)
              : void libraryDataScope.ensureFull().then(()=>startMarketDataUpdate([instrumentId], { refreshMetadata: true, priority: "interactive" })).catch(()=>undefined)}
            onImport={() => {
              setDataTab("import");
              setActiveView("data");
            }}
          />
          </div>
        ) : activeView !== "dashboard" && activeView === "insights" ? (
          <div className="scoped-insights-page" ref={insightsPage}><ReviewSummary unifiedHeader scopeControls={workspaceScopeControls} globalTools={workspaceGlobalUtilities("insights")} scopeTools={workspaceGlobalSearch} activeTab={insightsTab} onTabChange={setInsightsTab} onImport={() => {
            setDataTab("import");
            setActiveView("data");
          }} filterStore={{filters:summaryFilters,setFilters:setSummaryFilters}} draftStore={{drafts:summaryDrafts,setDrafts:setSummaryDrafts}} entries={scopedTradeLibraryEntries} accountOptions={sharedAccountOptions} scopeId={summaryScope} onScopeChange={setRequestedSummaryScope} client={summaryClient} onOpenEpisode={openInsightEpisode}>
            {renderScopedInsights}
          </ReviewSummary></div>
        ) : activeView === "review" ? (
          <>
            {stockDrawerOpen && <button type="button" className="stock-drawer-backdrop" aria-label="关闭股票列表遮罩" tabIndex={-1} onClick={() => setStockDrawerOpen(false)} />}
            <aside ref={stockDrawerRef} className={`stock-sidebar-shell stock-picker-shell ${stockDrawerOpen ? "drawer-open" : ""}`} role={stockDrawerOpen ? "dialog" : undefined} aria-modal={stockDrawerOpen || undefined} aria-label={stockDrawerOpen ? "选择复盘股票" : undefined}>
            {stockDrawerOpen && <header className="stock-drawer-heading"><strong>选择复盘股票</strong><button type="button" aria-label="关闭股票列表" onClick={() => setStockDrawerOpen(false)}><X size={20} /></button></header>}
            <EpisodeSidebar
              hideImportActions
              visible={stockDrawerOpen}
              pendingReviewInstrumentIds={pendingReviewInstrumentIds}
              importedInstruments={importedInstruments}
              showDemo={showDemo}
              importing={importing}
              importPhase={importPhase}
              importError={null}
              onImport={(file) => startStatementBatch([file])}
              onImportFiles={startStatementBatch}
              onTradingViewImport={file=>{ screenshotImport.cancel(); importRequestSequence.current+=1; setPendingImport(null); setImportError(null); void parseImport(file); }}
              onScreenshotImport={(files) => {
                importRequestSequence.current += 1;
                setImportError(null);
                setPendingImport(null);
                setPendingParsedImport(null);
                setPendingEnrichedImport(null);
                setPendingImportOriginalExecutions(null);
                setPendingImportMergeBase(null);
                setPendingScreenshotDecisions(null);
                void screenshotImport.start(files).catch((error) => {
                  setImportError(
                    error instanceof Error ? error.message : "截图识别失败",
                  );
                });
              }}
              onOpenHistory={() => setShowImportHistory(true)}
              revealedDemoExecutions={demoSnapshot.executions}
              selectedInstrumentId={selectedInstrumentId}
              onSelectInstrument={(id) => { selectInstrument(id); setStockDrawerOpen(false); }}
              marketDataStatuses={marketDataStatuses}
              marketDataLabels={marketDataLabels}
              onUpdateMarketData={(instrumentId) =>
                void startMarketDataUpdate([instrumentId], {
                  refreshMetadata: true,
                  priority: "interactive",
                })
              }
              onUpdateAllMarketData={() =>
                void startMarketDataUpdate(
                  importedInstruments.map((item) => item.instrument.id),
                  { refreshMetadata: true, batch: true },
                )
              }
              onRetryFailedMarketData={() =>
                void startMarketDataUpdate(failedMarketDataIds, {
                  refreshMetadata: true,
                  batch: true,
                })
              }
              marketDataRefresh={marketDataRefresh}
            />
            </aside>
            <div className="review-content" inert={stockDrawerOpen || Boolean(dataTarget)}>
            {showDemo && <div className={`stock-context-shell ${mobileTradesOpen ? "mobile-trades-open" : ""}`}><StockEpisodeNavigation mobileOpen={mobileTradesOpen} onCloseMobile={() => setMobileTradesOpen(false)} instrument={selectedImportedInstrument?.instrument} episodes={episodes} selectedEpisodeId={selectedEpisode?.id} cursor={activeCursor} onSelectEpisode={id => { selectEpisode(id); setMobileTradesOpen(false); }} onLocate={(cursor) => { setPlaying(false); invalidatePendingImportedReplayRestore(); setImportedCursor(cursor); setMobileTradesOpen(false); }} onLocateRequest={requestExecutionLocation} onNext={nextImportedExecution} onSwitchStock={() => { setMobileTradesOpen(false); setStockDrawerOpen(true); }} onLibrary={() => { setMobileTradesOpen(false); returnFromReview(); }} returnLabel={reviewReturnView === "dashboard" ? "返回我的交易室" : reviewReturnView === "insights" ? "返回模式洞察" : undefined} /></div>}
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
              <div className="recall-review-host">
                <RecallWorkspace
                  evidencePublication={currentPublication}
                  evidenceClient={storageClient}
                  reloadEvidence={reloadAfterMigrationCommit}
                  onSaved={handleRecallSaved}
                  onLeaveGuardChange={registerRecallLeaveGuard}
                  reviewStateSave={{
                    pending: activeDrawingSavePending,
                    error: activeDrawingSaveError,
                    wait: awaitReviewState,
                    retry: () => void retryDrawingState(activeEpisodeId).catch(() => undefined),
                  }}
                  onFullDataRevealHandlerChange={registerFullDataRevealHandler}
                  focused={focusedChart}
                  onFocusedChange={setFocusedChart}
                  episode={selectedEpisode!}
                  episodes={episodes}
                  episodeNumbers={episodeNumbers}
                  instrument={selectedImportedInstrument.instrument}
                  instruments={searchableInstruments}
                  timeframeAvailability={importedAvailability}
                  importedTimelineCandles={importedTimelineCandles}
                  candlesByTimeframe={recallCandlesByTimeframe}
                  marketReadIssues={{ daily: selectedMarketState.dailyReadIssue, intraday: selectedMarketState.intradayReadIssue }}
                  onRetryMarketRead={retryMarketRead}
                  settings={settings}
                  initialDrawings={drawingHistory.present}
                  dataDetails={marketDataDetails(selectedMarketState, importedAvailability, marketDataJobs[selectedImportedInstrument.instrument.id])}
                  onEpisodeChange={selectEpisode}
                  onInstrumentChange={selectInstrument}
                  onTimeframeChange={(nextTimeframe) => {
                    invalidatePendingImportedReplayRestore();
                    setTimeframe(nextTimeframe);
                    enqueueImportedTimeframeState(nextTimeframe);
                  }}
                  onSettingsChange={(next) => {
                    setSettings(next);
                    void storageClient.putSettings(next).catch(() => {
                      setImportError("图表设置未能保存到 SQLite，请稍后重试。");
                    });
                  }}
                  onRefreshMarketData={() => {
                    void startMarketDataUpdate([
                      selectedImportedInstrument.instrument.id,
                    ], {
                      refreshMetadata: true,
                      priority: "interactive",
                    });
                  }}
                  headerActions={(
                    <div className="recall-header-actions">
                      <button
                        type="button"
                        className="recall-header-action"
                        aria-label="打开导入与数据管理"
                        aria-haspopup="dialog"
                        aria-controls="import-management-dialog"
                        onClick={() => setImportManagementOpen(true)}
                      >
                        <Database size={15} aria-hidden="true" />数据
                      </button>
                      <button
                        type="button"
                        className="recall-header-action"
                        aria-label="打开股票列表"
                        aria-haspopup="dialog"
                        aria-expanded={stockDrawerOpen}
                        onClick={() => setStockDrawerOpen(true)}
                      >
                        <Menu size={16} aria-hidden="true" />股票
                      </button>
                      <button type="button" className="recall-header-action" onClick={returnFromReview}>
                        返回{reviewReturnView === "dashboard" ? "我的交易室" : reviewReturnView === "insights" ? "分析" : reviewReturnView === "data" ? "数据" : "交易库"}
                      </button>
                      <button
                        type="button"
                        className="recall-header-action recall-header-action--repair"
                        aria-label="检查/修复数据"
                        onClick={() => openDataCheck(selectedImportedInstrument.instrument.id, selectedEpisode!.accountId)}
                      >
                        检查/修复数据
                      </button>
                      <button type="button" className="recall-header-action" aria-pressed={focusedChart} onClick={toggleFocus}>
                        {focusedChart ? "标准布局" : "专注图表"}
                      </button>
                    </div>
                  )}
                />
                {importManagementOpen && (
                  <ImportManagementDrawer
                    onClose={() => setImportManagementOpen(false)}
                  >
                    {episodeSidebar}
                  </ImportManagementDrawer>
                )}
              </div>
            ) : viewModel ? (
            <ReviewChartWorkspace
              model={viewModel}
              episodeOptions={
                selectedImportedInstrument
                  ? episodeOptions(episodes, episodeReviews)
                  : [
                      {
                        id: REVIEW_ID,
                        label: "演示交易",
                        startedAt:
                          initialFrame.candles15m[0]?.time ??
                          initialFrame.cursor,
                        status: "open",
                      },
                    ]
              }
              playing={playing}
              speed={speed}
              activeTool={activeTool}
              drawingHistory={drawingHistory}
              selectedDrawingId={selectedDrawingId}
              layersOpen={layersOpen}
              settings={settings}
              instruments={searchableInstruments}
              review={activeReview}
              visiblePlan={activePlan}
              activePanelTab={activePanelTab}
              drawerOpen={drawerOpen}
              onInspectData={legacySelectedImportedInstrument && selectedEpisode ? () => openDataCheck(legacySelectedImportedInstrument.instrument.id, selectedEpisode.accountId) : undefined}
              onEpisodeChange={selectEpisode}
              onTimeframeChange={setReviewTimeframe}
              onSelectInstrument={selectInstrument}
              onRefreshMarketData={() => {
                if (legacySelectedImportedInstrument) {
                  void startMarketDataUpdate([
                    legacySelectedImportedInstrument.instrument.id,
                  ], {
                    refreshMetadata: true,
                    priority: "interactive",
                  });
                } else {
                  void requestFrame("restore", frame.cursor);
                }
              }}
              onToggleLayers={() => setLayersOpen((open) => !open)}
              onSettingsChange={(next) => {
                setSettings(next);
                void storageClient.putSettings(next).catch(() => {
                  setImportError("图表设置未能保存到 SQLite，请稍后重试。");
                });
              }}
              onToolChange={setActiveTool}
              onDrawingCommand={applyCommand}
              onSelectDrawing={setSelectedDrawingId}
              onUndoDrawing={() =>
                setDrawingHistory((history) =>
                  undoDrawingAtCursor(
                    history,
                    activeCursor,
                    timeframe,
                  ),
                )
              }
              onRedoDrawing={() =>
                setDrawingHistory((history) =>
                  redoDrawingAtCursor(
                    history,
                    activeCursor,
                    timeframe,
                  ),
                )
              }
              onClearDrawings={() =>
                setDrawingHistory((history) =>
                  history.present
                    .filter(
                      (drawing) =>
                        drawing.createdAtCursor <= activeCursor &&
                        !drawing.locked,
                    )
                    .reduce(
                      (next, drawing) =>
                        applyDrawingCommand(next, {
                          type: "delete",
                          id: drawing.id,
                        }),
                      history,
                    ),
                )
              }
              onToggleAllDrawings={() =>
                setDrawingHistory((history) =>
                  setAllDrawingsLockedAtCursor(
                    history,
                    activeCursor,
                    timeframe,
                  ),
                )
              }
              onPrevious={() => {
                setPlaying(false);
                if (selectedImportedInstrument) previousImported();
                else void requestFrame("previous");
              }}
              onNext={() => {
                setPlaying(false);
                if (selectedImportedInstrument) nextImported();
                else void requestFrame("next");
              }}
              onNextExecution={() => {
                setPlaying(false);
                if (selectedImportedInstrument) nextImportedExecution();
                else void requestFrame("next-execution");
              }}
              onTogglePlay={() => setPlaying((value) => !value)}
              onHistoryModeChange={(mode) => {
                setPlaying(false);
                setHistoryMode(mode);
              }}
              onSpeedChange={setSpeed}
              onActivePanelTabChange={setActivePanelTab}
              onDrawerOpenChange={setDrawerOpen}
              locateRequest={locateRequest}
              onLocateResult={handleLocateResult}
              onLocateTimeframeChange={setReviewTimeframe}
              onSaveReview={async record => { await libraryDataScope.ensureFull(); await saveEpisodeReview(record); }}
              onCompleteReview={selectedImportedInstrument ? continueFromReview : undefined}
              reviewExtras={selectedEpisode ? reviewExtras(selectedEpisode) : undefined}
            />
            ) : null}
            </div>
          </>
        ) : null}
      </div>

      {activeView === "dashboard" && <footer className="app-status-bar" aria-label="行情与数据状态">
        <div className="app-status-group"><span className={`app-status-dot ${appMarketStatus === "complete" ? "is-ok" : appMarketStatus === "syncing" ? "is-loading" : "is-warning"}`} aria-hidden="true" /><span>行情数据：{marketDataStatusLabel(appMarketStatus)}</span><span>覆盖市场：{coveredMarkets.length > 0 ? coveredMarkets.join(" · ") : "暂无"}</span></div>
        <div className="app-status-group"><span>汇率：{fxFooterStatus}</span><span>数据仅供参考，不构成投资建议</span></div>
      </footer>}

      {dataTarget && <StockDataDialog accountLabels={qualityAccounts?.labels} onFullDataReveal={dataTarget.reveal} instrument={dataTarget.instrument} initialAccountId={dataTarget.accountId} cursor={dataTarget.cursor} executions={importedExecutions.filter(execution => execution.instrument.id === dataTarget.instrument.id)} marketSummary={marketDataStatusLabel(marketDataStatuses[dataTarget.instrument.id] ?? "not-requested")} marketDetails={quotedEntry && !hydratedMarketIds.has(dataTarget.instrument.id) ? ["正在读取本地行情…"] : [
        `当前行情状态：${marketDataLabels[dataTarget.instrument.id] ?? "行情源待连接"}`,
        marketStates[dataTarget.instrument.id]?.dailyMessage ?? "",
        marketStates[dataTarget.instrument.id]?.intradayMessage ?? "",
        `本地日线：${marketStates[dataTarget.instrument.id]?.daily.length ?? 0} 根；小时线：${marketStates[dataTarget.instrument.id]?.intraday.length ?? 0} 根`,
        ...(marketStates[dataTarget.instrument.id]?.dailyCoverage ?? []).map(segment => `日线覆盖：${segment.startDate} 至 ${segment.endDate}，${marketDataStatusLabel(segment.status)}`),
        ...(marketStates[dataTarget.instrument.id]?.intradayCoverage ?? []).map(segment => `小时线覆盖：${segment.actualStart ?? segment.requestedStart} 至 ${segment.actualEnd ?? segment.requestedEnd}，${marketDataStatusLabel(segment.status)}`),
      ]} refreshing={Boolean(quotedEntry && !hydratedMarketIds.has(dataTarget.instrument.id)) || marketDataStatuses[dataTarget.instrument.id] === "syncing"} onRefresh={() => void startMarketDataUpdate([dataTarget.instrument.id], { refreshMetadata: true, priority: "interactive" })} onClose={() => setDataTarget(undefined)} onRevise={reviseCurrentTrades} loadRawExecution={async (record, signal) => {
        if (!storageClient.getLibraryScope) throw new Error("原始成交读取不可用。");
        const scope = await storageClient.getLibraryScope({ instrumentId: record.instrument.id, accountId: record.accountId }, signal);
        const matches = scope.bootstrap.executions.filter(row => row.id === record.id && row.accountId === record.accountId && row.instrument.id === record.instrument.id && row.instrument.market === record.instrument.market);
        if (matches.length !== 1) throw new Error("无法确认原始成交，请重新载入后重试。");
        return matches[0];
      }} loadHistory={tradeRepairClient.history} onSupplement={(accountId, kind) => { const scope = { instrumentId: dataTarget.instrument.id, accountId, accountLabel: importedExecutions.find(e=>e.accountId===accountId)?.accountLabel ?? accountId, kind }; supplementScopeRef.current = scope; setSupplementScope(scope); setDataTarget(undefined); if (kind === "file") importFileRef.current?.click(); else importScreenshotRef.current?.click(); }} retainedReviews={[
        ...new Set([...Object.values(episodeReviews).filter(review => review.instrumentId === dataTarget.instrument.id).map(review => review.episodeId), ...Object.keys(reviewStates).filter(id => id.includes(encodeURIComponent(dataTarget.instrument.id)))])
      ].filter(id => !currentEpisodeIds.has(id)).map(episodeId => ({ episodeId, review: episodeReviews[episodeId], drawingCount: reviewStates[episodeId]?.drawings.length ?? 0, drawings: reviewStates[episodeId]?.drawings }))} />}

      {supplementScope && <div role="status" className="supplement-scope-notice">补充导入范围：{supplementScope.instrumentId} · {supplementScope.accountLabel}。截图成交将归入此账户；其他股票与文件中的其他账户已排除（{supplementExcluded} 笔）。{!pendingImport && !screenshotImport.open && !importing && <button onClick={clearSupplement}>取消补充导入</button>}</div>}
      {monthlyReview && (
        <MonthlyStatementReview
          fileName={monthlyReview.file.name}
          parsed={monthlyReview.parsed}
          busy={importing}
          onReparse={options => void parseImport(monthlyReview.file, options)}
          onContinue={() => void continueMonthlyReview()}
          onCancel={() => {
            importRequestSequence.current += 1;
            importFileQueue.current = [];
            setMonthlyReview(null);
            setImporting(false);
            setImportPhase("idle");
          }}
        />
      )}
      {pendingImport && (
        <ImportConfirmDialog
          preview={pendingImport}
          conflicts={pendingImport.monthly ? reconcileExecutions(importedExecutions.filter(e => !belongsToMonthlyDocument(e, pendingImport.monthly!)), pendingImport.records).conflicts : []}
          conflictDecisions={monthlyConflictDecisions}
          onConflictDecision={(id, decision) => setMonthlyConflictDecisions(current => new Map(current).set(id, decision))}
          scopeNotice={supplementScope ? `仅补充 ${supplementScope.instrumentId} / ${supplementScope.accountLabel}；范围外排除 ${supplementExcluded} 笔。截图成交归入此账户。` : undefined}
          saveError={importError}
          saving={savingImport || savingSupplement}
          onCancel={() => {
            if (savingImport || supplementSaving.current) return;
            clearSupplement();
            importRequestSequence.current += 1;
            importFileQueue.current = [];
            setRetryingUnresolved(false);
            setPendingImport(null);
            setPendingParsedImport(null);
            setPendingEnrichedImport(null);
            setPendingImportOriginalExecutions(null);
            setPendingImportMergeBase(null);
            setPendingScreenshotDecisions(null);
            setImportPhase("idle");
          }}
          onConfirm={confirmImport}
          onRetryUnresolved={(instrumentIds) =>
            void retryUnresolved(instrumentIds)
          }
          retryingUnresolved={retryingUnresolved}
        />
      )}
      {pendingTradingViewFile && (
        <TradingViewContextDialog
          fileName={pendingTradingViewFile.name}
          onCancel={() => setPendingTradingViewFile(null)}
          onConfirm={(context) => {
            const file = pendingTradingViewFile;
            setPendingTradingViewFile(null);
            void parseImport(file, {}, context);
          }}
        />
      )}
      {screenshotImport.open &&
        !screenshotImport.completing &&
        screenshotImport.state && (
        <ScreenshotReviewDialog
          scopeNotice={supplementScope ? `仅补充 ${supplementScope.instrumentId} / ${supplementScope.accountLabel}。本股截图成交将归入该账户，其他股票会在确认前排除。` : undefined}
          state={screenshotImport.state}
          images={screenshotImport.images}
          reconciliation={screenshotImport.reconciliation}
          decisions={screenshotImport.decisions}
          onAction={screenshotImport.dispatch}
          onDecision={screenshotImport.decide}
          onRetryImage={(imageId) => {
            void screenshotImport.retryImage(imageId);
          }}
          onRemoveImage={screenshotImport.removeImage}
          onCancel={() => {
            if (savingImport || supplementSaving.current) return;
            clearSupplement();
            importRequestSequence.current += 1;
            screenshotImport.cancel();
            setImporting(false);
            setImportPhase("idle");
            setPendingImportOriginalExecutions(null);
            setPendingImportMergeBase(null);
            setPendingScreenshotDecisions(null);
          }}
          onCompleteReview={() => {
            void screenshotImport.completeReview().catch((error) => {
              setImportError(
                error instanceof Error
                  ? error.message
                  : "截图导入准备失败",
              );
            });
          }}
        />
      )}
      {showImportHistory && (
        <ImportHistoryDialog
          entries={importHistory}
          onClose={() => setShowImportHistory(false)}
        />
      )}
      </div>
    </main>
  );
}
