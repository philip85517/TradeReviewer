import type { ReviewQueueItem } from "../../lib/reviews/review-queue";
import {
  summarizeLibraryPerformance,
  type LibraryFxSnapshot,
  type LibraryPerformanceSummary,
} from "../../lib/reviews/library-performance";
import type { TradeLibraryBrowseState } from "./library-browse-state";
import type { TradeLibraryStockGroup } from "./library-stock-rounds";

const LIBRARY_DISPLAY_PAGE_SIZE = 100;

export function pageSlice<T>(items: readonly T[], page: number): T[] {
  const currentPage = Number.isInteger(page) && page > 0 ? page : 1;
  const start = (currentPage - 1) * LIBRARY_DISPLAY_PAGE_SIZE;
  return items.slice(start, start + LIBRARY_DISPLAY_PAGE_SIZE);
}

export type LibraryDisplayMetricSelection = {
  mode: "queue" | "stocks";
  queueRows: ReviewQueueItem[];
  roundPage: number;
  stockGroups: TradeLibraryStockGroup[];
  stockPage: number;
  expandedStockIds: readonly string[];
  includeReviewedStockIds: readonly string[];
  reviewStatus: TradeLibraryBrowseState["reviewStatus"];
};

/**
 * Select rows whose financial values are visible in the current list state.
 * Full rows remain available to summaries, sorting and review traversal; this
 * bounded set prevents hidden pages from doing display-only metric work.
 */
export function selectLibraryDisplayMetricRows({
  mode,
  queueRows,
  roundPage,
  stockGroups,
  stockPage,
  expandedStockIds,
  includeReviewedStockIds,
  reviewStatus,
}: LibraryDisplayMetricSelection): ReviewQueueItem[] {
  if (mode === "queue") return pageSlice(queueRows, roundPage);

  const expanded = new Set(expandedStockIds);
  const rows: ReviewQueueItem[] = [];
  for (const group of pageSlice(stockGroups, stockPage)) {
    const instrumentId = group.entry.instrument.id;
    if (!expanded.has(instrumentId)) continue;
    const locallyIncluded = reviewStatus !== "all" && includeReviewedStockIds.includes(instrumentId);
    rows.push(...(locallyIncluded ? group.allRows : group.rows));
  }
  return rows;
}

export function displayEpisodePerformance(
  rows: readonly ReviewQueueItem[],
  fxSnapshot: LibraryFxSnapshot | null,
  targetCurrency: "CNY" | "HKD" = "CNY",
): Map<string, LibraryPerformanceSummary> {
  const performance = new Map<string, LibraryPerformanceSummary>();
  for (const row of rows) {
    performance.set(
      row.item.episode.id,
      summarizeLibraryPerformance([row], fxSnapshot ?? undefined, targetCurrency),
    );
  }
  return performance;
}

export function displayInstrumentPerformance(
  groups: readonly TradeLibraryStockGroup[],
  fxSnapshot: LibraryFxSnapshot | null,
  targetCurrency: "CNY" | "HKD" = "CNY",
): Map<string, LibraryPerformanceSummary> {
  const performance = new Map<string, LibraryPerformanceSummary>();
  for (const group of groups) {
    performance.set(
      group.entry.instrument.id,
      summarizeLibraryPerformance(group.rows, fxSnapshot ?? undefined, targetCurrency),
    );
  }
  return performance;
}
