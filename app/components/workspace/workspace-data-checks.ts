import type { RefObject } from "react";

import { accountIdForQualityCheck } from "./account-quality";
import type { WorkspaceView } from "./workspace-bootstrap";
import { retryMarketData } from "../../lib/market/retry-market-data";
import type { MarketDataUpdateOptions } from "./use-market-refresh-controller";
import type { MarketDataJob } from "../../lib/storage/market-data-jobs";
import type { StoredInstrument } from "../../lib/storage/sqlite-contracts";
import type { Instrument, TradeExecution } from "../../lib/trades/types";
import type { TradingRoomQualityDimensionId } from "../../lib/reviews/trading-room-quality";

export type DataCheckTarget = {
  instrument: Instrument;
  accountId: string;
  cursor?: string;
  origin?: "notification";
  revealedExecutionIds?: ReadonlySet<string>;
  reveal?: () => boolean;
};

type ImportedInstrument = { instrument: Instrument };

type QualityEpisode = {
  episode: { id: string; accountId: string };
};

type QualityEntry = {
  instrument: { id: string };
  episodes: readonly QualityEpisode[];
};

type ScopeReader = {
  isScoped: boolean;
  ensureFull: () => Promise<unknown>;
};

export type WorkspaceDataChecksInput = {
  activeView: WorkspaceView;
  selectedEpisode?: { id: string };
  activeCursor: string;
  importedInstruments: readonly ImportedInstrument[];
  storedInstruments: readonly StoredInstrument[];
  importedExecutions: readonly TradeExecution[];
  tradeLibraryEntries: readonly QualityEntry[];
  libraryDataScope: ScopeReader;
  selectionIdentityRef: RefObject<object>;
  sharedScopeChangeGeneration: RefObject<number>;
  dataCheckAliveRef: RefObject<boolean>;
  currentDataCursorRef: RefObject<string>;
  fullDataRevealHandlerRef: RefObject<((episodeId: string) => boolean) | null>;
  marketDataJobsRef: RefObject<Record<string, MarketDataJob>>;
  setPlaying: (playing: boolean) => void;
  setDrawerOpen: (open: boolean) => void;
  setStockDrawerOpen: (open: boolean) => void;
  setDataTarget: (target: DataCheckTarget | undefined) => void;
  setActiveView: (view: WorkspaceView, dataTab?: "import" | "quality") => void;
  fxRefresh: () => void | Promise<unknown>;
  startMarketDataUpdate: (
    instrumentIds?: readonly string[],
    options?: MarketDataUpdateOptions,
  ) => Promise<boolean>;
};

export function createWorkspaceDataChecks(input: WorkspaceDataChecksInput) {
  const {
    activeView, selectedEpisode, activeCursor, importedInstruments, storedInstruments, importedExecutions,
    tradeLibraryEntries, libraryDataScope, selectionIdentityRef, sharedScopeChangeGeneration,
    dataCheckAliveRef, currentDataCursorRef, fullDataRevealHandlerRef, marketDataJobsRef,
    setPlaying, setDrawerOpen, setStockDrawerOpen, setDataTarget, setActiveView, fxRefresh, startMarketDataUpdate,
  } = input;

  function openDataCheck(
    instrumentId: string,
    accountId: string,
    revealedExecutionIds?: ReadonlySet<string>,
    origin?: DataCheckTarget["origin"],
  ): void {
    const review = (
      activeView === "review" && selectedEpisode
        ? {
            selection: selectionIdentityRef.current,
            scope: sharedScopeChangeGeneration.current,
            episodeId: selectedEpisode.id,
            cursor: activeCursor,
          }
        : undefined
    );
    const isCurrent = () => !review || (
      selectionIdentityRef.current === review.selection &&
      sharedScopeChangeGeneration.current === review.scope &&
      dataCheckAliveRef.current &&
      currentDataCursorRef.current === review.cursor
    );
    if (!isCurrent()) return;

    function showCheck() {
      if (!isCurrent()) return;
      const instrument = importedInstruments.find(
        item => item.instrument.id === instrumentId,
      )?.instrument ?? storedInstruments.find(item => item.id === instrumentId);
      if (!instrument) return;

      setPlaying(false);
      setDrawerOpen(false);
      setStockDrawerOpen(false);
      setDataTarget({
        ...(origin && { origin }),
        instrument,
        accountId,
        ...(review
          ? {
              cursor: review.cursor,
              revealedExecutionIds,
              reveal: () => isCurrent() && (
                fullDataRevealHandlerRef.current?.(review.episodeId) ?? false
              ),
            }
          : {}),
      });
    }

    if (libraryDataScope.isScoped) {
      void libraryDataScope.ensureFull().then(showCheck).catch(() => undefined);
    } else {
      showCheck();
    }
  }

  async function retryDataQuality(
    dimension: TradingRoomQualityDimensionId,
    instrumentIds: readonly string[],
  ): Promise<void> {
    if (dimension === "fx") {
      await fxRefresh();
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
    origin?: DataCheckTarget["origin"],
  ): void {
    const instrumentId = ids.find(id =>
      importedInstruments.some(item => item.instrument.id === id) ||
      storedInstruments.some(item => item.id === id),
    );
    setActiveView("data", "quality");
    if (!instrumentId) return;

    const episodeAccountId = episodeId
      ? tradeLibraryEntries
          .find(entry =>
            entry.instrument.id === instrumentId &&
            entry.episodes.some(item => item.episode.id === episodeId),
          )
          ?.episodes.find(item => item.episode.id === episodeId)
          ?.episode.accountId
      : undefined;
    openDataCheck(
      instrumentId,
      accountIdForQualityCheck(
        instrumentId,
        importedExecutions,
        episodeAccountId,
      ),
      undefined,
      origin,
    );
  }

  return { openDataCheck, retryDataQuality, openQualityDataCheck };
}
