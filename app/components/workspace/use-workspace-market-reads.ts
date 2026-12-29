import { createDailyInventoryReader } from "./daily-inventory-reader";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { LiveDirectoryBootstrap } from "../../lib/storage/sqlite-contracts";
import type { HomeMarketReadScheduler } from "../../lib/market/home-market-read-scheduler";
import type { Instrument, TradeEpisode } from "../../lib/trades/types";
import type { InstrumentTradeSummary } from "../../lib/trades/instruments";
import type { MarketDataJob } from "../../lib/storage/market-data-jobs";
import type { EpisodeReviewState } from "../../lib/storage/review-storage";
import type { RecallDisplaySnapshot, RecallEvidencePublication } from "../../lib/recall/evidence-publication";
import type { InstrumentHoldingCache } from "../../lib/reviews/instrument-derived-cache";
import type { ApiMarketDataRepository } from "../../lib/storage/sqlite-repositories";
import type { QuoteBatch, WorkspaceView } from "./workspace-bootstrap";
import type { InstrumentMarketState, MarketHistorySource } from "./market-read";
import {
  applyPersistedMarketDataJob,
  emptyMarketState,
  failedMarketRead,
  isAbortError,
  marketRanges,
  readInstrumentMarketState,
  supportedMarket,
} from "./market-read";
import {
  isIntradayTimeframe,
  resolveEpisodeTimeframeAvailability,
  replayCursorForEpisode,
  replayHistoryStartsAfter,
  sourceCandlesForTimeframe,
} from "./episode-timeline";
import { readMarketBatch, type MarketProjection } from "../../lib/market/library-market-client";
import { requiredMarketDataRange } from "../../lib/market/sync-range";
import type { Timeframe } from "../../lib/market/types";
import { roomTodayKey } from "../../lib/reviews/trading-room-scope";
import type { MarketHydrationInFlight } from "./use-market-refresh-controller";

export type PendingImportedReplayRestore = {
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

type WorkspaceHoldingResult = {
  ids: ReadonlySet<string>;
  cache: InstrumentHoldingCache;
};

type UseWorkspaceMarketReadsOptions = {
  holdingResult: WorkspaceHoldingResult;
  currentDisplay?: RecallDisplaySnapshot;
  selectedImportedInstrument?: InstrumentTradeSummary;
  selectedEpisode?: TradeEpisode;
  selectedRawImportedInstrument?: InstrumentTradeSummary;
  hydratedMarketIds: ReadonlySet<string>;
  setHydratedMarketIds: Dispatch<SetStateAction<Set<string>>>;
  reviewStates: Record<string, EpisodeReviewState>;
  pendingImportedReplayRestore: RefObject<PendingImportedReplayRestore | undefined>;
  importedReplaySelectionGeneration: RefObject<number>;
  importedReplayInteractionGeneration: RefObject<number>;
  setTimeframe: Dispatch<SetStateAction<Timeframe>>;
  timeframe: Timeframe;
  setImportedCursor: Dispatch<SetStateAction<string>>;
  importedCursor: string;
  marketStates: Record<string, InstrumentMarketState>;
  setMarketStates: Dispatch<SetStateAction<Record<string, InstrumentMarketState>>>;
  hydrated: boolean;
  directoryPage?: LiveDirectoryBootstrap;
  rawImportedInstruments: InstrumentTradeSummary[];
  marketReadScheduler: HomeMarketReadScheduler;
  setQuoteBatch: Dispatch<SetStateAction<QuoteBatch | undefined>>;
  quotedEntry?: RecallEvidencePublication | LiveDirectoryBootstrap;
  listBatch?: QuoteBatch;
  acceptedInitial: RefObject<QuoteBatch | undefined>;
  dataTarget?: { instrument: Instrument };
  activeView: WorkspaceView;
  analysisHistoryKey?: string;
  detailDailyId?: string;
  marketHydrationInFlight: RefObject<Map<string, MarketHydrationInFlight>>;
  marketHydrationKeys: RefObject<Map<string, string>>;
  marketIntradayKeys: RefObject<Map<string, string>>;
  marketDataRepository: ApiMarketDataRepository;
  marketDataJobsRef: RefObject<Record<string, MarketDataJob>>;
  setMarketIntradayReadyKeys: Dispatch<SetStateAction<Record<string, string>>>;
  rawImportedInstrumentHydrationKey: string;
  marketReadAttempt: number;
  selectedMarketHydrationKey?: string;
  selectedReplayIdentity: string;
  marketDataAbortControllers: RefObject<Record<string, AbortController>>;
  marketDataRequestSequences: RefObject<Record<string, number>>;
};

export function useWorkspaceMarketReads({
  holdingResult,
  currentDisplay,
  selectedImportedInstrument,
  selectedEpisode,
  selectedRawImportedInstrument,
  hydratedMarketIds,
  setHydratedMarketIds,
  reviewStates,
  pendingImportedReplayRestore,
  importedReplaySelectionGeneration,
  importedReplayInteractionGeneration,
  setTimeframe,
  timeframe,
  setImportedCursor,
  importedCursor,
  marketStates,
  setMarketStates,
  hydrated,
  directoryPage,
  rawImportedInstruments,
  marketReadScheduler,
  setQuoteBatch,
  quotedEntry,
  listBatch,
  acceptedInitial,
  dataTarget,
  activeView,
  analysisHistoryKey,
  detailDailyId,
  marketHydrationInFlight,
  marketHydrationKeys,
  marketIntradayKeys,
  marketDataRepository,
  marketDataJobsRef,
  setMarketIntradayReadyKeys,
  rawImportedInstrumentHydrationKey,
  marketReadAttempt,
  selectedMarketHydrationKey,
  selectedReplayIdentity,
  marketDataAbortControllers,
  marketDataRequestSequences,
}: UseWorkspaceMarketReadsOptions) {
  const marketHydrationRunSequence = useRef(0);
  const marketIntradayInFlight = useRef(new Map<string, MarketHydrationInFlight>());
  const marketIntradayRunSequence = useRef(0);

  const currentHoldingInstrumentIds = holdingResult.ids;
  function currentMarketEpisodes(summary: InstrumentTradeSummary) {
    const item = holdingResult.cache.get(summary.instrument.id);
    return currentDisplay && item?.summary === summary
      ? { rawEpisodes: item.episodes, openHint: item.open }
      : {};
  }
  const trustedMarketEpisodes = useEffectEvent(currentMarketEpisodes);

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
  }, [hydrated, directoryPage, quotedEntry, currentHoldingInstrumentIds, rawImportedInstruments, marketReadScheduler, setQuoteBatch]);

  const dialogDailyId = dataTarget?.instrument.id;
  const replayDailyId = activeView === "review" ? selectedRawImportedInstrument?.instrument.id : undefined;
  // Settings needs quotes for pending items. Only fetch full histories for
  // explicit consumers and batch failures, just like the library.
  const limitDaily = Boolean(quotedEntry && (activeView === "library" || activeView === "review" || activeView === "settings"));
  // In full-inventory mode the separate interactive subscriber promotes the
  // selected read. A focus change must not cancel the other stocks in flight.
  const historyPriorityId = limitDaily ? dialogDailyId ?? replayDailyId ?? detailDailyId : undefined;
  const retryKey = JSON.stringify(listBatch?.retryIds ?? []);
  const requestedHistory = useMemo(() => {
    if (activeView === "insights" && analysisHistoryKey !== undefined) {
      const ids = new Set<string>(JSON.parse(analysisHistoryKey));
      if (dialogDailyId) ids.add(dialogDailyId);
      if (detailDailyId) ids.add(detailDailyId);
      return ids;
    }
    if (!limitDaily) return undefined;
    const ids = new Set<string>(JSON.parse(retryKey));
    if (detailDailyId) ids.add(detailDailyId);
    if (dialogDailyId) ids.add(dialogDailyId);
    if (replayDailyId) ids.add(replayDailyId);
    return ids;
  }, [activeView, analysisHistoryKey, limitDaily, detailDailyId, dialogDailyId, replayDailyId, retryKey]);

  const latestRawImportedInstruments = useEffectEvent(() => rawImportedInstruments);

  useEffect(() => {
    const hydrationInFlight = marketHydrationInFlight.current;
    if (!hydrated && !directoryPage) return;
    const historyInstruments: MarketHistorySource[] = directoryPage
      ? directoryPage.liveDirectory.instruments
      : latestRawImportedInstruments();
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
        hydrationInFlight.get(id)?.key !== key
      );
    });
    if (summariesToHydrate.length === 0) return;
    const runId = ++marketHydrationRunSequence.current;
    const completedReads: Array<{ instrumentId: string; state: InstrumentMarketState; key: string }> = [];
    let publishedReads = 0;
    // Preserve the first progress update, then coalesce inventory updates so
    // derived workspace views need fewer renders. Always flush the final tail.
    const batchInventory = (activeView === "data" || activeView === "insights") && !historyPriorityId;
    const publishCompletedReads = (force = false) => {
      if (!active) return;
      const publishThreshold = batchInventory ? (publishedReads === 0 ? 32 : 64) : 1;
      if (!force && completedReads.length - publishedReads < publishThreshold) return;
      const pending = completedReads.slice(publishedReads);
      if (pending.length === 0) return;
      publishedReads = completedReads.length;
      for (const { instrumentId, state, key } of pending) {
        if (!quotedEntry || state.dailyStatus !== "storage-error") marketHydrationKeys.current.set(instrumentId, key);
        const current = hydrationInFlight.get(instrumentId);
        if (current?.runId === runId && current.key === key) hydrationInFlight.delete(instrumentId);
      }
      setMarketStates(current => {
        const next = { ...current };
        for (const { instrumentId, state } of pending) next[instrumentId] = state;
        return next;
      });
      restoreHydratedEpisode(pending);
      setHydratedMarketIds(current => {
        const next = new Set(current);
        for (const { instrumentId } of pending) next.add(instrumentId);
        return next;
      });
    };
    const ownedKeys = new Map(
      summariesToHydrate.map((summary) => {
        const id = summary.instrument.id;
        const key = currentHydrationKeys.get(id)!;
        hydrationInFlight.set(id, { key, runId });
        return [id, key] as const;
      }),
    );
    const priorityInstrumentId = historyPriorityId ?? selectedHydrationInstrument();
    const selectedSummary = summariesToHydrate.find(summary => summary.instrument.id === priorityInstrumentId);
    const inventoryRead = (activeView === "insights" || (activeView === "data" && !requestedHistory)) && summariesToHydrate.length >= 8 &&
      repository.supportsDailyMarketBatch
      ? createDailyInventoryReader(repository, marketReadScheduler, controller.signal)
      : undefined;
    const hydrateMarketState = async (summary: MarketHistorySource) => {
      const id = summary.instrument.id;
      const key = ownedKeys.get(id);
      let state: InstrumentMarketState;
      try {
        state = applyPersistedMarketDataJob(
          await readInstrumentMarketState(summary, repository, {
            inventoryRead,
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
        hydrationInFlight.get(id)?.runId !== runId
      ) {
        return;
      }
      // The read is not committed until its state is published. Cleanup can
      // therefore safely retry a completed-but-unpublished result.
      completedReads.push({ instrumentId: id, state, key });
      publishCompletedReads();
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
    void Promise.all(orderedSummaries.map(hydrateMarketState)).then(() => {
      if (!active || completedReads.length === 0) return;
      // Publish the final inventory snapshot after the complete read wave.
      // Intermediate batches keep progress truthful without one render per
      // instrument, while the final batch preserves every result.
      publishCompletedReads(true);
    });
    return () => {
      active = false;
      controller.abort();
      for (const [id, key] of ownedKeys) {
        const current = hydrationInFlight.get(id);
        if (current?.runId === runId && current.key === key) {
          hydrationInFlight.delete(id);
        }
      }
    };
  }, [
    hydrated, directoryPage,
    currentHoldingInstrumentIds,
    activeView,
    rawImportedInstrumentHydrationKey,
    requestedHistory,
    quotedEntry, historyPriorityId,
    marketDataRepository,
    marketReadScheduler,
    marketReadAttempt,
    marketDataJobsRef, marketHydrationInFlight, marketHydrationKeys, marketIntradayKeys,
    setHydratedMarketIds, setMarketStates,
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
  }, [hydrated, activeView, selectedMarketHydrated, selectedMarketHydrationKey, marketDataRepository, marketReadScheduler, marketHydrationKeys]);

  // Intraday data belongs to the replay consumer. The dashboard and library
  // can render from daily candles alone; opening an imported replay starts one
  // bounded, deduplicated intraday read for the selected instrument.
  useEffect(() => {
    const intradayInFlight = marketIntradayInFlight.current;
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
      intradayInFlight.get(instrumentId)?.key === key
    ) {
      return;
    }
    const runId = ++marketIntradayRunSequence.current;
    const controller = new AbortController();
    intradayInFlight.set(instrumentId, { key, runId });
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
          intradayInFlight.get(instrumentId)?.runId !== runId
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
          intradayInFlight.get(instrumentId)?.runId !== runId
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
        if (intradayInFlight.get(instrumentId)?.runId === runId) {
          intradayInFlight.delete(instrumentId);
        }
      });
    return () => {
      active = false;
      controller.abort();
      const current = intradayInFlight.get(instrumentId);
      if (current?.runId === runId && current.key === key) {
        intradayInFlight.delete(instrumentId);
      }
    };
  }, [
    activeView,
    hydrated,
    selectedMarketHydrated,
    marketDataRepository,
    marketReadScheduler,
    selectedRawImportedInstrument,
    marketIntradayKeys, setMarketIntradayReadyKeys, setMarketStates,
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

  return { selectedMarketHydrated, retryMarketRead };
}
