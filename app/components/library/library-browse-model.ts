import type { MarketDataSyncStatus } from "../../lib/market/sync-status";
import {
  canSortLibraryPerformance,
  summarizeLibraryPerformance,
  type LibraryFxSnapshot,
  type LibraryPerformanceSummary,
} from "../../lib/reviews/library-performance";
import {
  reviewState,
  type ReviewQueueItem,
  type ReviewQueueSort,
} from "../../lib/reviews/review-queue";
import { sortLibraryItems } from "../../lib/reviews/library-sorting";
import type { TradingRoomMetadataInput } from "../../lib/reviews/trading-room-scope";
import type { TradeLibraryEntry, TradeLibraryEpisode } from "../../lib/trades/library";
import type { LiveDirectoryModel } from "../../lib/trades/live-directory-client";
import {
  aggregateTradeLibraryStockDisplayEntries,
  buildTradeLibraryBrowseRows,
  createTradeLibraryBrowseCache,
  tradeLibraryBrowseRangeKey,
  type TradeLibraryBrowseState,
} from "./library-browse-state";
import { buildTradeLibraryStockGroups, type TradeLibraryStockGroup } from "./library-stock-rounds";

export function isLibraryPerformanceSort(sort: ReviewQueueSort): boolean {
  return sort === "net-profit" || sort === "net-loss" || sort === "return-high" || sort === "return-low";
}

function sameOrderedItems<T>(
  left: readonly T[],
  right: readonly T[],
  same: (a: T, b: T) => boolean = Object.is,
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (!same(left[i]!, right[i]!)) return false;
  }
  return true;
}

// Scope filtering can rebuild arrays and wrappers. Every other field, including
// the episode, metrics and review objects, must still match by identity.
function sameBrowseFields<T extends object>(
  left: T,
  right: T,
  arrays: readonly (keyof T)[],
  omitted?: keyof T,
): boolean {
  for (const key in left) {
    if (!Object.hasOwn(right, key) || (!arrays.includes(key) && !Object.is(left[key], right[key]))) return false;
  }
  for (const key in right) {
    if (key !== omitted && !Object.hasOwn(left, key)) return false;
  }
  return true;
}

function sameBrowseEpisode(left: TradeLibraryEpisode, right: TradeLibraryEpisode): boolean {
  return left === right || (
    sameBrowseFields(left, right, ["confirmedTagIds"]) &&
    sameOrderedItems(left.confirmedTagIds, right.confirmedTagIds)
  );
}

function sameBrowseEntry(left: TradeLibraryEntry, right: TradeLibraryEntry): boolean {
  return left === right || (
    sameBrowseFields(left, right, ["executions", "episodes", "confirmedTagIds"], "latestQuote") &&
    sameOrderedItems(left.executions, right.executions) &&
    sameOrderedItems(left.episodes, right.episodes, sameBrowseEpisode) &&
    sameOrderedItems(left.confirmedTagIds, right.confirmedTagIds)
  );
}

export type BrowseProjection = {
  select: (entries: TradeLibraryEntry[]) => TradeLibraryEntry[];
  commit: (entries: TradeLibraryEntry[] | undefined) => void;
};

export function createBrowseProjection(): BrowseProjection {
  let committed: TradeLibraryEntry[] | undefined;
  return {
    select(entries) {
      if (committed && sameOrderedItems(committed, entries, sameBrowseEntry)) return committed;
      return entries.map(entry => {
        if (!("latestQuote" in entry)) return entry;
        const row = { ...entry };
        delete row.latestQuote;
        return row;
      });
    },
    commit(entries) {
      committed = entries;
    },
  };
}

export type TradeLibraryBrowseDerivedModel = {
  browseRows: ReviewQueueItem[];
  allStatusBrowseRows: ReviewQueueItem[];
  filteredEntries: TradeLibraryEntry[];
  rawStockGroups: TradeLibraryStockGroup[];
  performanceSummary: LibraryPerformanceSummary;
  performanceSortAvailability: ReturnType<typeof canSortLibraryPerformance>;
  reviewedCount: number;
};

type BrowseModelCache = ReturnType<typeof createTradeLibraryBrowseCache<TradeLibraryBrowseDerivedModel>>;

export type BuildTradeLibraryBrowseModelInput = {
  directory?: LiveDirectoryModel;
  modelEntries: TradeLibraryEntry[];
  browseFilterState: TradeLibraryBrowseState;
  allStatusFilterState: TradeLibraryBrowseState;
  browseModelCache: BrowseModelCache;
  effectiveFxSnapshot: LibraryFxSnapshot | null;
  modelStatuses: Record<string, MarketDataSyncStatus>;
  instrumentMetadata?: TradingRoomMetadataInput;
  reviewStatus: TradeLibraryBrowseState["reviewStatus"];
  effectiveSimulationRunId: string | null;
  performanceTargetCurrency: "CNY" | "HKD";
};

/** Build the directory-backed or compatible legacy browse projection. */
export function buildTradeLibraryBrowseModel({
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
}: BuildTradeLibraryBrowseModelInput): TradeLibraryBrowseDerivedModel {
  if (directory) {
    // Only source-backed detail rows enter the legacy episode controls.
    // The complete directory owns counts, order, valuation and pagination.
    const rows: ReviewQueueItem[] = [];
    const groups = new Map<string, TradeLibraryStockGroup>();
    if (modelEntries.length) {
      const loaded = new Map(modelEntries.flatMap(entry =>
        entry.episodes.map(item => [item.episode.id, { entry, item }] as const)));
      for (const indexed of directory.ordered) {
        const row = loaded.get(indexed.episodeId);
        if (!row || row.entry.instrument.id !== indexed.instrument.id ||
            row.item.episode.accountId !== indexed.accountId) continue;
        rows.push(row);
        const id = row.entry.instrument.id;
        const group = groups.get(id);
        if (group) group.rows.push(row);
        else {
          const members = [row];
          groups.set(id, { entry: row.entry, rows: members, allRows: members });
        }
      }
    }
    return {
      browseRows: rows, allStatusBrowseRows: rows, filteredEntries: modelEntries,
      rawStockGroups: [...groups.values()], performanceSummary: directory.summary,
      performanceSortAvailability: directory.sort, reviewedCount: directory.reviewedCount,
    };
  }

  const key = tradeLibraryBrowseRangeKey(browseFilterState, performanceTargetCurrency);
  const cached = browseModelCache.get(key);
  if (cached) return cached;

  const buildSortedRows = (state: TradeLibraryBrowseState): ReviewQueueItem[] => {
    // The browse-state helper retains the legacy run gate. Build the
    // filtered slice in neutral order, then apply the caller's strict
    // account-aware performance gate and sort here.
    const filteredRows = buildTradeLibraryBrowseRows(
      modelEntries,
      { ...state, sort: "newest" },
      modelStatuses,
      effectiveFxSnapshot,
      performanceTargetCurrency,
      instrumentMetadata,
    );
    const availability = canSortLibraryPerformance(filteredRows, state.simulationRunId);
    const sort = isLibraryPerformanceSort(state.sort) && !availability.allowed ? "newest" : state.sort;
    return sortLibraryItems(
      filteredRows.map(row => ({ id: row.item.episode.id, rows: [row], value: row })),
      sort,
      effectiveFxSnapshot ?? undefined,
      performanceTargetCurrency,
    ).map(({ value }) => value);
  };

  const browseRows = buildSortedRows(browseFilterState);
  const allStatusBrowseRows = reviewStatus === "all"
    ? browseRows
    : buildSortedRows(allStatusFilterState);
  const filteredEntries = aggregateTradeLibraryStockDisplayEntries(browseRows);
  const model: TradeLibraryBrowseDerivedModel = {
    browseRows,
    allStatusBrowseRows,
    filteredEntries,
    rawStockGroups: buildTradeLibraryStockGroups(
      browseRows,
      allStatusBrowseRows,
      filteredEntries,
    ),
    performanceSummary: summarizeLibraryPerformance(
      browseRows,
      effectiveFxSnapshot ?? undefined,
      performanceTargetCurrency,
    ),
    performanceSortAvailability: canSortLibraryPerformance(
      browseRows,
      effectiveSimulationRunId,
    ),
    reviewedCount: allStatusBrowseRows.filter(
      row => reviewState(row.item) === "completed",
    ).length,
  };
  browseModelCache.set(key, model);
  return model;
}
