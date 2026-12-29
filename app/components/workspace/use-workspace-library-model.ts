import { useEffect, useMemo, useRef, useState } from "react";

import type { DailyCandleRecord } from "../../lib/market/contracts";
import type { MarketDataSyncStatus } from "../../lib/market/sync-status";
import type { MarketProjection } from "../../lib/market/library-market-client";
import type { RecallReviewSummary } from "../../lib/recall/summary";
import type { EpisodeReviewRecord } from "../../lib/reviews/types";
import type { TradingRoomQuote } from "../../lib/reviews/trading-room-holdings";
import type { SharedScope } from "../../lib/reviews/shared-scope";
import { liveInstrumentRoundNumbers } from "../library/library-stock-rounds";
import type { TradeEpisode } from "../../lib/trades/types";
import type { InstrumentTradeSummary } from "../../lib/trades/instruments";
import type { RecallDisplaySnapshot } from "../../lib/recall/evidence-publication";
import type { WorkspaceView } from "./workspace-bootstrap";
import { roomTodayKey } from "../../lib/reviews/trading-room-scope";
import {
  buildCachedTradeLibraryEntries,
  type TradeLibraryEntryCache,
} from "../../lib/reviews/trade-library-entry-cache";
import {
  buildSharedSimulationRunState,
} from "../../lib/trades/library-simulation-scope";
import { formatSimulationRunLabel } from "../library/library-filter-options";
import {
  buildWorkspaceAccountOptions,
  buildWorkspaceEpisodeNumbers,
  buildWorkspaceScopedEntriesCached,
  type WorkspaceScopedEntriesCache,
} from "./review-selection-model";

type WorkspaceActivityRange = { from: string | null; to: string | null } | null;
type WorkspaceDirectoryAccount = { id: string; label: string };
type WorkspaceDirectoryEntry = {
  id: string;
  label: string;
  natures: readonly SharedScope["nature"][];
};
import type { WorkspaceDataTab } from "./use-workspace-rooms";

export type WorkspaceLibraryModelInput = {
  importedInstruments: readonly InstrumentTradeSummary[];
  marketDataCandles: Readonly<Record<string, readonly DailyCandleRecord[] | undefined>>;
  marketDataStatuses: Readonly<Record<string, MarketDataSyncStatus | undefined>>;
  episodeReviews: Record<string, EpisodeReviewRecord>;
  recallSummariesByEpisode: Record<string, RecallReviewSummary>;
  currentDisplay: Pick<RecallDisplaySnapshot, "summaries"> | undefined;
  listQuotes: ReadonlyMap<string, MarketProjection> | undefined;
  homeActivityRange: WorkspaceActivityRange;
  sharedScope: SharedScope;
  activeView: WorkspaceView;
  dataTab: WorkspaceDataTab;
  selectedImportedInstrumentId: string | undefined;
  episodes: readonly TradeEpisode[];
  directoryAccounts: readonly WorkspaceDirectoryAccount[] | undefined;
  directory: readonly WorkspaceDirectoryEntry[];
};

export function useWorkspaceLibraryModel({
  importedInstruments,
  marketDataCandles,
  marketDataStatuses,
  episodeReviews,
  recallSummariesByEpisode,
  currentDisplay,
  listQuotes,
  homeActivityRange,
  sharedScope,
  activeView,
  dataTab,
  selectedImportedInstrumentId,
  episodes,
  directoryAccounts,
  directory,
}: WorkspaceLibraryModelInput) {
  const tradeLibraryEntryCacheRef = useRef<TradeLibraryEntryCache | undefined>(undefined);
  const workspaceScopedEntriesCacheRef = useRef<WorkspaceScopedEntriesCache>({
    byEntry: new Map(),
  });
  // The cache is intentionally caller-owned across renders; the memo is the
  // same render-time boundary used by the legacy host derivation.
  const tradeLibraryEntriesResult = useMemo(() => buildCachedTradeLibraryEntries(
    // eslint-disable-next-line react-hooks/refs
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
  const scopedTradeLibraryEntriesResult = useMemo(
    () => buildWorkspaceScopedEntriesCached(
      tradeLibraryEntries,
      homeActivityRange,
      sharedScope,
      // Like the library cache above, this only reads a committed snapshot.
      // A miss uses the same pure projection, and publication happens in the effect.
      // eslint-disable-next-line react-hooks/refs
      workspaceScopedEntriesCacheRef.current,
    ),
    [tradeLibraryEntries, sharedScope, homeActivityRange],
  );
  useEffect(() => {
    workspaceScopedEntriesCacheRef.current = scopedTradeLibraryEntriesResult.cache;
  }, [scopedTradeLibraryEntriesResult.cache]);
  const scopedTradeLibraryEntries = scopedTradeLibraryEntriesResult.entries;
  const reviewEntries = useMemo(
    () => activeView === "review" && sharedScope.nature === "live" && selectedImportedInstrumentId
      ? tradeLibraryEntriesResult.cache.byInstrument.get(selectedImportedInstrumentId)?.entries
      : undefined,
    [activeView, selectedImportedInstrumentId, sharedScope.nature, tradeLibraryEntriesResult.cache],
  );
  const episodeNumbers = useMemo(() => buildWorkspaceEpisodeNumbers({
    reviewEntries,
    homeActivityRange,
    sharedScope,
    episodes,
    liveInstrumentRoundNumbers,
  }), [reviewEntries, homeActivityRange, sharedScope, episodes]);
  const sharedAccountOptions = useMemo(() => buildWorkspaceAccountOptions({
    directoryAccounts,
    directory,
    tradeLibraryEntries,
    nature: sharedScope.nature,
  }), [directoryAccounts, tradeLibraryEntries, sharedScope.nature, directory]);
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
  const { options: sharedSimulationRunOptions, hasMissingRun: sharedSimulationHasMissingRun } = useMemo(
    () => buildSharedSimulationRunState(tradeLibraryEntries, sharedScope, formatSimulationRunLabel),
    [tradeLibraryEntries, sharedScope],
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

  return {
    tradeLibraryEntries,
    scopedTradeLibraryEntries,
    episodeNumbers,
    sharedAccountOptions,
    qualityAccounts,
    sharedSimulationRunOptions,
    sharedSimulationHasMissingRun,
    holdingsQuotesByInstrument,
    holdingsAsOf,
    currentEpisodeIds,
  };
}
