"use client";

import { verifiedSessionExclusion } from "../../lib/market/verified-nontrading";
import { useLayoutEffect, useRef, useState, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from "react";
import type { LiveDirectoryBootstrap } from "../../lib/storage/sqlite-contracts";
import type { RecallEvidencePublication } from "../../lib/recall/evidence-publication";
import type { HomeMarketReadPriority } from "../../lib/market/home-market-read-scheduler";
import type { ResolvedInstrument } from "../../lib/instruments/metadata-contracts";
import type { TradeExecution } from "../../lib/trades/types";
import type { StoredInstrument } from "../../lib/storage/sqlite-contracts";
import type { MarketDataJob } from "../../lib/storage/market-data-jobs";
import type { SqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import type { GlobalMarketRefreshState } from "../global-market-refresh";
import type { InstrumentMarketState } from "./market-read";
import { EMPTY_GLOBAL_MARKET_REFRESH } from "../global-market-refresh";
import type { ApiInstrumentMetadataRepository, ApiMarketDataRepository } from "../../lib/storage/sqlite-repositories";
import { createMarketDataFetcher } from "../../lib/market/market-data-fetch";
import { failedRefreshItems, runRefreshQueue } from "../../lib/market/refresh-queue";
import { classifyMarketDataRefreshStatus, failureDetailForReason, summarizePersistedMarketDataJobs, type GlobalMarketRefreshFailureDetail, type GlobalMarketRefreshInventoryItem } from "../../lib/market/refresh-summary";
import { refreshMarketData } from "../../lib/market/market-data-service";
import { RefreshCancellationService } from "../../lib/market/refresh-cancellation";
import { withGlobalMarketRefreshLock } from "../../lib/market/refresh-lock";
import { composeAbortSignals } from "../../lib/instruments/abort-signal";
import { refreshInstrumentMetadata } from "../../lib/instruments/resolve-service";
import { localizedInstrumentOverlay } from "../../lib/reviews/instrument-display-overlay";
import { buildIntradaySyncRanges } from "../../lib/market/intraday-sync-ranges";
import { displayMarketDataStatus, type MarketDataSyncStatus } from "../../lib/market/sync-status";
import { isArchivedGap, type ArchivedGap } from "../../lib/market/archived-gap";
import { buildInstrumentTradeSummaries } from "../../lib/trades/instruments";
import { resolveHistoricalInstrumentIdentity } from "../../lib/instruments/historical-instrument-identity";
import { type HomeMarketReadScheduler } from "../../lib/market/home-market-read-scheduler";
import { marketRanges, sortedEpisodes, readInstrumentMarketState, emptyMarketState, marketReadFailure, supportedMarket, isHardMarketDataFailure, isAbortError } from "./market-read";
import { createCancelledSnapshotRestorer } from "./market-refresh-cancellation";
import {
  duplicateRefreshNotice,
  marketRecoveryJobIdentity,
  readUnfinishedMarketData,
  recoverySnapshotMatches,
  type MarketRecoveryActions,
  type MarketRecoveryPhase,
  type MarketRecoverySnapshot,
} from "./market-refresh-recovery";

const EMPTY_MARKET_DATA_REFRESH: GlobalMarketRefreshState = EMPTY_GLOBAL_MARKET_REFRESH;

/**
 * Turn the reviewed partial coverage records into the durable interval hint.
 * Archive metadata is intentionally merged only when all records agree on
 * category/reason/review time; a conflicting review must not silently make a
 * different gap look permanently resolved.
 */
function archivedGapFromCoverage<T extends { status: string; archive?: ArchivedGap }>(
  coverage: ReadonlyArray<T>,
  isRelevant: (segment: T) => boolean = () => true,
  isRelevantKey: (key: string) => boolean = () => true,
): ArchivedGap | undefined {
  const archives = coverage
    .filter((segment) => isRelevant(segment) && segment.status === "partial" && isArchivedGap(segment.archive))
    .map((segment) => {
      const archive = segment.archive!;
      return { ...archive, keys: archive.keys.filter(isRelevantKey) };
    })
    .filter((archive) => archive.keys.length > 0);
  if (archives.length === 0) return undefined;
  const first = archives[0]!;
  if (archives.some((archive) =>
    archive.category !== first.category ||
    archive.reason !== first.reason ||
    archive.reviewedAt !== first.reviewedAt
  )) return undefined;
  return {
    ...first,
    keys: [...new Set(archives.flatMap((archive) => archive.keys))].sort(),
  };
}

export type ActiveMarketRefreshRun = {
  key: string;
  controller: AbortController;
  promise: Promise<void>;
  snapshotIds: ReadonlySet<string>;
  globalRefresh: boolean;
  includeIntraday: boolean;
};

export type MarketDataUpdateOptions = {
  executions?: TradeExecution[];
  refreshMetadata?: boolean;
  batch?: boolean;
  fromDataPage?: boolean;
  automaticImport?: boolean;
  /** Homepage quote retry only refreshes the current holding's daily data. */
  includeIntraday?: boolean;
  priority?: HomeMarketReadPriority;
};

type MarketDataRefreshOutcome = {
  status: MarketDataSyncStatus;
  /** At least one interval failed and can be retried for this instrument. */
  retryable: boolean;
};

export type MarketDataRefreshSnapshot = {
  state: InstrumentMarketState;
  sequence: number;
  job?: MarketDataJob;
};

export type MarketHydrationInFlight = {
  key: string;
  runId: number;
};

type UseMarketRefreshControllerArgs = {
  storageClient: SqliteHttpClient;
  marketDataRepository: ApiMarketDataRepository;
  metadataRepository: ApiInstrumentMetadataRepository;
  marketReadScheduler: HomeMarketReadScheduler;
  currentExecutionSnapshot: () => TradeExecution[];
  marketStates: Record<string, InstrumentMarketState>;
  setMarketStates: Dispatch<SetStateAction<Record<string, InstrumentMarketState>>>;
  setMarketDataJobs: Dispatch<SetStateAction<Record<string, MarketDataJob>>>;
  setMarketDataRefresh: Dispatch<SetStateAction<GlobalMarketRefreshState>>;
  setFailedMarketDataIds: Dispatch<SetStateAction<string[]>>;
  setHydratedMarketIds: Dispatch<SetStateAction<Set<string>>>;
  setImportError: Dispatch<SetStateAction<string | null>>;
  setStoredInstruments: Dispatch<SetStateAction<StoredInstrument[]>>;
  notify: (message: string) => void;
  quotedEntry?: RecallEvidencePublication | LiveDirectoryBootstrap;
  evidencePublicationRef: RefObject<RecallEvidencePublication | undefined>;
  marketDataRequestSequences: MutableRefObject<Record<string, number>>;
  marketDataJobsRef: MutableRefObject<Record<string, MarketDataJob>>;
  marketDataAbortControllers: MutableRefObject<Record<string, AbortController>>;
  refreshCancellation: MutableRefObject<RefreshCancellationService>;
  marketHydrationKeys: MutableRefObject<Map<string, string>>;
  marketHydrationInFlight: MutableRefObject<Map<string, MarketHydrationInFlight>>;
  /** Stable account/data-source identity used to invalidate a stale recovery. */
  resumeScopeKey?: string;
};

export function useMarketRefreshController({
  storageClient,
  marketDataRepository,
  metadataRepository,
  marketReadScheduler,
  currentExecutionSnapshot,
  marketStates,
  setMarketStates,
  setMarketDataJobs,
  setMarketDataRefresh,
  setFailedMarketDataIds,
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
  resumeScopeKey = "",
}: UseMarketRefreshControllerArgs) {
  // These registries belong to this queue. The cancellation service and
  // per-instrument request identities are shared with hydration and unmount.
  const metadataRefreshes = useRef<Record<string, Promise<ResolvedInstrument | undefined>>>({});
  const activeMarketRefreshRuns = useRef(new Map<string, ActiveMarketRefreshRun>());
  // Mark the user's local intent before waiting for Web Locks. Without this
  // early marker a fast second click can be reported as a different page's
  // lock contention before the first run has registered itself below.
  const pendingRefreshRequest = useRef(false);
  const recoverySnapshotRef = useRef<MarketRecoverySnapshot | undefined>(undefined);
  const recoveryConfirmingRef = useRef(false);
  const recoveryOutcomeRef = useRef<"cancelled" | "completed" | undefined>(undefined);
  const lastCancellationIdsRef = useRef<readonly string[]>([]);
  const lastCancellationScopeRef = useRef<string>(resumeScopeKey);
  const [recoveryView, setRecoveryView] = useState<{
    phase: MarketRecoveryPhase;
    snapshot?: MarketRecoverySnapshot;
    error?: string;
  }>({ phase: "idle" });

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
        partialInstrumentIds: summary.partialInstrumentIds,
        partialDetails: summary.partialDetails,
        retryableInstrumentIds: summary.retryableInstrumentIds,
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
    setRecoveryView({ phase: "cancelling" });
    refreshCancellation.current.cancel(run.key);
    for (const instrumentId of run.snapshotIds) {
      marketDataAbortControllers.current[instrumentId]?.abort();
    }
  }

  async function startMarketDataUpdate(
    instrumentIds?: readonly string[],
    options: MarketDataUpdateOptions = {},
  ): Promise<boolean> {
    if (
      pendingRefreshRequest.current ||
      activeMarketRefreshRuns.current.size > 0
    ) {
      if (options.fromDataPage) {
        setMarketDataRefresh(view => ({ ...view, duplicate: true }));
      } else {
        notify(duplicateRefreshNotice);
      }
      return false;
    }
    pendingRefreshRequest.current = true;
    let started = false;
    try {
      await withGlobalMarketRefreshLock(
        async () => {
          exitRecovery();
          lastCancellationIdsRef.current = [];
          started = true;
          await runMarketDataUpdate(instrumentIds, options);
        },
        () => notify(
          activeMarketRefreshRuns.current.size > 0
            ? duplicateRefreshNotice
            : "其他页面正在更新行情，请稍后再试。",
        ),
      );
      return started;
    } finally {
      pendingRefreshRequest.current = false;
      setRecoveryView(view => view.phase === "cancelling" ? { phase: "idle" } : view);
    }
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
    if (recoveryConfirmingRef.current && globalRefresh) {
      recoveryOutcomeRef.current = undefined;
    }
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
      // A receipt belongs to this specific in-memory failure, never a stored job
      // or a later refresh of the same symbol.
      const dailySavedJobs = new Set<MarketDataJob>();
      if (globalRefresh) {
        setFailedMarketDataIds([]);
        setMarketDataRefresh({
          ...EMPTY_MARKET_DATA_REFRESH,
          running: true,
          recovering: recoveryConfirmingRef.current,
          total: uniqueInstrumentIds.length,
        });
      }

      const { restoreCancelledSnapshot, cancelledRestoreWrites } = createCancelledSnapshotRestorer({
        refreshSnapshots,
        marketDataRequestSequences,
        summariesById,
        storageClient,
        marketDataJobsRef,
        setMarketStates,
        setMarketDataJobs,
        setImportError: globalRefresh ? undefined : setImportError,
      });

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
          let ranges: ReturnType<typeof marketRanges> | undefined;
          let summaryEpisodes: ReturnType<typeof sortedEpisodes> = [];
          let intradayRanges: ReturnType<typeof buildIntradaySyncRanges> = [];
          let preparationFailure: ReturnType<typeof marketReadFailure> | undefined;
          try {
            // Range planning and its dependent episode/session preparation are
            // synchronous. Preserve explicit cancellation and record only
            // genuine preparation failures below.
            if (cancellation.signal.aborted) {
              throw cancellation.signal.reason ?? new DOMException("行情更新已取消", "AbortError");
            }
            ranges = marketRanges(summary);
            summaryEpisodes = sortedEpisodes(summary);
            intradayRanges = market
              ? buildIntradaySyncRanges(summaryEpisodes, market)
              : [];
          } catch (error) {
            if (cancellation.signal.aborted || isAbortError(error)) throw error;
            preparationFailure = marketReadFailure(
              error,
              "range-preparation-error",
              "无法计算行情更新范围",
            );
          }
          let metadataPersistenceFailed = false;
          let noEligibleHourly = false;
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
          const metadataRefresh = preparationFailure || !ranges
            ? Promise.resolve()
            : historicalIdentity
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
          let dailySaved = false;
          let dailyReturnedBeforeCoverageFailure = false;
          if (preparationFailure || !ranges) {
            const failure = preparationFailure ?? {
              code: "range-preparation-error",
              message: "无法计算行情更新范围",
            };
            const preparationMessage = `行情更新准备失败：${failure.message}；可重试`;
            next = {
              ...next,
              dailyStatus: "error",
              dailyMessage: preparationMessage,
              dailyError: failure,
              ...(includeIntraday ? {
                intradayStatus: "error" as const,
                intradayMessage: preparationMessage,
                intradayError: failure,
              } : {}),
            };
          } else if (!market) {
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
              excludeSession: verifiedSessionExclusion(instrument, ranges.daily),
              // An empty set is meaningful: every episode may be wholly before
              // a verified regular listing. Never turn that into a full-date
              // request; the synchronizer records a deliberate no-eligible
              // result and the UI explains it below.
              hourlyRanges: intradayRanges,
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
            noEligibleHourly = summaryEpisodes.length > 0 && refreshed.hourly.reason === "no-eligible-hours";
            dailySaved = refreshed.daily.dailySaved === true;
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
                  : refreshed.hourly.reason === "no-eligible-hours"
                  ? "1 小时行情无可核实的正盘时段（未请求）"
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
          let overallStatus: MarketDataSyncStatus = preparationFailure || !ranges
            ? "error"
            : displayMarketDataStatus(
                next.dailyStatus,
                next.intradayStatus,
                {
                  hasDailyData: Boolean(next.daily.length),
                  hasIntradayData: Boolean(
                    next.intraday.length,
                  ),
                  // A deliberate no-eligible-hours result is complete at the
                  // instrument aggregate level when daily data is complete;
                  // the interval itself remains not-requested with its reason.
                  intradayJobStatus: noEligibleHourly
                    ? "complete"
                    : undefined,
                },
              );
          const dailyRange = ranges?.daily;
          const dailyArchive = dailyRange
            ? archivedGapFromCoverage<typeof next.dailyCoverage[number]>(next.dailyCoverage, (segment) =>
                segment.endDate >= dailyRange.startDate &&
                segment.startDate <= dailyRange.endDate,
              (key) => key >= dailyRange.startDate && key <= dailyRange.endDate)
            : undefined;
          const hourlyArchive = intradayRanges.length > 0
            ? archivedGapFromCoverage<typeof next.intradayCoverage[number]>(next.intradayCoverage, (segment) =>
                intradayRanges.some((range) =>
                  segment.requestedEnd >= range.startTime &&
                  segment.requestedStart <= range.endTime),
                (key) => intradayRanges.some((range) =>
                  key >= range.startTime && key <= range.endTime))
            : undefined;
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
                ...(dailyArchive ? { archive: dailyArchive } : {}),
                ...(ranges ? {
                  coverageStart: ranges.daily.startDate,
                  coverageEnd: ranges.daily.endDate,
                } : {}),
                ...(next.dailyError ? { error: next.dailyError } : {}),
              },
              {
                interval: "1h",
                status: next.intradayStatus,
                message: next.intradayMessage,
                ...(hourlyArchive ? { archive: hourlyArchive } : {}),
                ...(noEligibleHourly ? { reason: "no-eligible-hours" as const } : {}),
                ...(intradayRanges[0]
                  ? {
                      coverageStart: intradayRanges[0].startTime,
                      coverageEnd: intradayRanges.at(-1)!.endTime,
                    }
                  : {}),
                ...(next.intradayError ? { error: next.intradayError } : {}),
              },
            ],
          };
          let persistedTerminalJob = false;
          let terminalSavePending = false;
          try {
            await storageClient.putMarketDataJob(completedJob);
            marketDataJobsRef.current[instrumentId] = completedJob;
            persistedTerminalJob = true;
            setMarketDataJobs((current) => ({
              ...current,
              [instrumentId]: completedJob,
            }));
          } catch {
            terminalSavePending = true;
            // The provider work was attempted, but its terminal result could
            // not be written. Keep it in the original unfinished/recovery
            // queue with an explicit message. This avoids claiming a durable
            // result (or moving it into the ordinary provider-failure retry
            // queue) while also avoiding the misleading "not attempted"
            // wording. A later recovery may replace this marker.
            const terminalPersistenceMessage = dailySaved
              ? "未收到更新状态的保存确认。恢复时可能重新请求行情。"
              : "已尝试，更新结果未保存，可恢复重试";
            const terminalPersistenceError = {
              code: "storage-error",
              message: terminalPersistenceMessage,
            };
            next.dailyStatus = "storage-error";
            next.dailyError = terminalPersistenceError;
            overallStatus = displayMarketDataStatus(
              next.dailyStatus,
              next.intradayStatus,
              {
                hasDailyData: Boolean(next.daily.length),
                hasIntradayData: Boolean(
                  next.intraday.length,
                ),
                intradayJobStatus: noEligibleHourly
                  ? "complete"
                  : undefined,
              },
            );
            next.dailyMessage = terminalPersistenceMessage;
            const failedTerminalJob: MarketDataJob = {
              ...completedJob,
              status: "syncing",
              error: terminalPersistenceError,
              message: undefined,
              intervals: completedJob.intervals.map((interval) => ({
                ...interval,
                ...(interval.interval === "1D"
                  ? {
                      status: "syncing" as const,
                      message: terminalPersistenceMessage,
                      error: undefined,
                    }
                  : {}),
              })),
            };
            if (dailySaved) dailySavedJobs.add(failedTerminalJob);
            marketDataJobsRef.current[instrumentId] = failedTerminalJob;
            setMarketDataJobs((current) => ({
              ...current,
              [instrumentId]: failedTerminalJob,
            }));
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
            status: terminalSavePending ? "syncing" : overallStatus,
            retryable:
              !terminalSavePending && (
                Boolean(next.dailyError || next.intradayError) ||
                isHardMarketDataFailure(overallStatus)
              ),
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
          ]),
        ];
        const cancelled = results.filter((result) => result.status === "cancelled").length;
        if (recoveryConfirmingRef.current) {
          recoveryOutcomeRef.current = cancelled > 0 ? "cancelled" : "completed";
        }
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
          if (!isRetryable) {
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
        if (cancelled > 0) {
          // Preserve the complete set that remained unfinished after the
          // cancellation writes settled (for example, the temporary 8), not
          // the original 119-item batch. Bootstrap remains authoritative for
          // what may execute after a later read.
          lastCancellationIdsRef.current = finalSummary.unfinishedInstrumentIds;
          lastCancellationScopeRef.current = resumeScopeKey;
        }
        const unfinishedDetails = finalSummary.unfinishedDetails.map((detail) =>
          dailySavedJobs.has(marketDataJobsRef.current[detail.instrumentId])
            ? { ...detail, dailySaved: true }
            : detail,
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
            : current.failed,
          retryable: finalSummary.total > 0
            ? finalRetryableIds.length
            : (current.retryable ?? current.failed),
          partialInstrumentIds: finalSummary.total > 0
            ? finalSummary.partialInstrumentIds
            : undefined,
          partialDetails: finalSummary.total > 0
            ? finalSummary.partialDetails
            : undefined,
          // Use the final queue result plus rejected workers. Do not carry a
          // previous snapshot's identities into the settled state.
          retryableInstrumentIds: finalSummary.total > 0
            ? finalRetryableIds
            : undefined,
          unfinishedInstrumentIds: finalSummary.unfinishedInstrumentIds,
          unfinishedDetails,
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

  const [lastScope, setLastScope] = useState(resumeScopeKey);
  if (lastScope !== resumeScopeKey) {
    setLastScope(resumeScopeKey);
    setRecoveryView({ phase: "idle" });
  }
  const scopeGeneration = useRef(0);
  useLayoutEffect(() => {
    scopeGeneration.current++;
    recoverySnapshotRef.current = undefined;
    lastCancellationIdsRef.current = [];
  }, [resumeScopeKey]);

  function readQueue() {
    return readUnfinishedMarketData({
      storageClient, currentExecutionSnapshot, resumeScopeKey,
      temporaryIds: lastCancellationScopeRef.current === resumeScopeKey ? lastCancellationIdsRef.current : [],
    });
  }

  function projectQueue({ jobs }: Awaited<ReturnType<typeof readQueue>>) {
    marketDataJobsRef.current = jobs;
    setMarketDataJobs(jobs);
    refreshSavedGlobalMarketSummary();
  }

  const lockBusy = "其他页面正在更新行情，请稍后再试。";
  const unreadable = "上次已知名单仍可查阅，当前范围尚未核实。请重新读取。";

  async function startRecovery() {
    if (activeMarketRefreshRuns.current.size || pendingRefreshRequest.current) return;
    pendingRefreshRequest.current = true;
    recoverySnapshotRef.current = undefined;
    const generation = scopeGeneration.current;
    setRecoveryView({ phase: "reading" });
    try {
      const result = await withGlobalMarketRefreshLock(readQueue);
      if (scopeGeneration.current !== generation) return;
      if (!result) {
        setRecoveryView({ phase: "read-failed", error: lockBusy });
        return;
      }
      const { snapshot } = result;
      if (snapshot.unfinishedIds.length) {
        recoverySnapshotRef.current = snapshot;
        setRecoveryView({ phase: "verified", snapshot });
      } else {
        projectQueue(result);
        setRecoveryView({ phase: "completed", snapshot });
      }
      return snapshot;
    } catch {
      if (scopeGeneration.current === generation) setRecoveryView({ phase: "read-failed", error: unreadable });
    } finally {
      pendingRefreshRequest.current = false;
    }
  }

  async function confirmRecovery() {
    const snapshot = recoverySnapshotRef.current;
    if (!snapshot || activeMarketRefreshRuns.current.size || pendingRefreshRequest.current) return false;
    const generation = scopeGeneration.current;
    recoverySnapshotRef.current = undefined;
    recoveryConfirmingRef.current = true;
    recoveryOutcomeRef.current = undefined;
    pendingRefreshRequest.current = true;
    setRecoveryView({ phase: "confirming", snapshot });
    let executing = false;
    try {
      const started = await withGlobalMarketRefreshLock(async () => {
        const fresh = await readQueue();
        if (scopeGeneration.current !== generation) return false;
        if (!recoverySnapshotMatches(snapshot, fresh.snapshot)) {
          setRecoveryView({ phase: "stale", error: "已保存的任务或当前账本已变化，请重新读取名单后再恢复。" });
          return false;
        }
        projectQueue(fresh);
        executing = true;
        setRecoveryView({ phase: "running", snapshot });
        await runMarketDataUpdate(snapshot.unfinishedIds, { refreshMetadata: true, batch: true });
        if (scopeGeneration.current !== generation) return true;
        if (recoveryOutcomeRef.current === "cancelled") {
          setRecoveryView({ phase: "cancelled" });
          return true;
        }
        const targets = snapshot.unfinishedIds;
        const expected = targets.map(id => marketDataJobsRef.current[id]);
        if (expected.some(job => !job || job.status === "syncing")) {
          setRecoveryView({ phase: "unconfirmed", error: "部分更新结果未保存，请重新读取名单。" });
          return true;
        }
        setRecoveryView({ phase: "checking-result", snapshot });
        const result = await readQueue();
        if (scopeGeneration.current !== generation) return true;
        const verified = expected.every(job => {
          const stored = result.jobs[job.instrumentId];
          return stored && JSON.stringify(marketRecoveryJobIdentity(stored)) === JSON.stringify(marketRecoveryJobIdentity(job));
        });
        if (!verified || result.snapshot.unfinishedIds.some(id => targets.includes(id))) {
          setRecoveryView({ phase: "unconfirmed", error: "本批结果与回读记录不一致，请重新读取名单。" });
        } else {
          projectQueue(result);
          setRecoveryView({ phase: "completed", snapshot });
        }
        return true;
      });
      if (started === undefined && scopeGeneration.current === generation) {
        setRecoveryView({ phase: "read-failed", error: lockBusy });
      }
      return started === true;
    } catch {
      if (scopeGeneration.current === generation) setRecoveryView(executing
        ? { phase: "unconfirmed", error: "本次执行结果未能回读确认，请重新读取名单。" }
        : { phase: "read-failed", error: unreadable });
      return false;
    } finally {
      recoveryConfirmingRef.current = false;
      pendingRefreshRequest.current = false;
    }
  }

  function exitRecovery() {
    recoverySnapshotRef.current = undefined;
    setRecoveryView({ phase: "idle" });
  }

  const recovery: MarketRecoveryActions = {
    ...recoveryView, scopeKey: resumeScopeKey, start: startRecovery,
    confirm: confirmRecovery, cancel: cancelMarketDataUpdate, exit: exitRecovery,
  };

  return { startMarketDataUpdate, cancelMarketDataUpdate, recovery };
}
