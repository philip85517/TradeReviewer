import { fullLibraryBrowse } from "./full-library";
import { aggregateTradeLibraryStockDisplayEntries, buildTradeLibraryBrowseRows } from "./library-browse-state";
import { statementReplayBounds } from "../market/statement-range";
import { dashboardMarketFilterOptions } from "../reviews/dashboard";
import { prepareLibraryAssessment } from "../reviews/library-performance";
import { canSortLibraryPerformance, sortLibraryItems } from "../reviews/library-sorting";
import { stableAccountDisplayLabels, type ReviewQueueItem } from "../reviews/review-queue";
import { DEFAULT_SHARED_SCOPE, filterEntriesBySharedScope } from "../reviews/shared-scope";
import { globalDataIssue } from "../reviews/trading-room-global-entries";
import { pendingFinalCloseDate } from "../reviews/trading-room-pending";
import { compareTradeLibraryEntries, prepareIndexedHolding, tradeEntryClosingTradingDate, tradeEntryOpeningTradingDate } from "./library";
import { packEffective } from "./live-effective";
import { buildLiveFills, liveFillPage } from "./live-fills";
import type { LivePreparedGroup } from "./live-pair-index";

// The directory deliberately has no execution array or write token. A row number
// below is a reference into this exact publication, not a durable episode ID.
export function buildLiveDirectory(prepared: LivePreparedGroup[]) {
  return buildLiveDirectoryPublication(prepared).directory;
}

export function buildLiveDirectoryPublication(prepared: LivePreparedGroup[]) {
  const instruments = prepared.map(({ summary, pairs }) => ({
    instrument: summary.instrument, tradeCount: summary.tradeCount,
    firstTradeAt: summary.firstTradeAt, lastTradeAt: summary.lastTradeAt,
    ...statementReplayBounds(summary, pairs.some(episode => episode.status === "open")),
  }));
  const entries = prepared.flatMap(item => item.entries).sort(compareTradeLibraryEntries);
  const scoped = filterEntriesBySharedScope(entries, DEFAULT_SHARED_SCOPE);
  const offsets = new Map(instruments.map(({ instrument }, i) => [instrument.id, i]));
  const indexes = new Map<ReviewQueueItem["item"], number>();
  const accounts = new Map<string, string>();
  const rows = scoped.flatMap(entry => entry.episodes.map(item => {
    const { episode } = item;
    indexes.set(item, indexes.size);
    accounts.set(episode.accountId, episode.accountLabel || "未命名账户");
    return {
      instrument: offsets.get(entry.instrument.id)!,
      episodeId: episode.id, accountId: episode.accountId,
      startedAt: episode.startedAt, endedAt: episode.endedAt,
      // Keep authoritative episode facts in the compact directory publication;
      // statistics must not reconstruct them from a UTC timestamp later.
      closeDate: pendingFinalCloseDate(episode),
      status: episode.status, dataIssue: globalDataIssue(item),
      assessment: prepareLibraryAssessment({ entry, item }), netPnl: item.metrics.netPnl,
      metrics: item.metrics,
      ...(episode.status === "open" ? { holding: prepareIndexedHolding(episode) } : {}),
    };
  }));
  const labels = stableAccountDisplayLabels([...accounts].map(([id, label]) => ({ id, label })));
  const state = fullLibraryBrowse({ accounts: [], market: "all" });
  const browse = buildTradeLibraryBrowseRows(scoped, state, {}, undefined, "CNY");
  const buckets = new Map<string, ReviewQueueItem[]>();
  for (const row of browse) {
    const id = row.entry.instrument.id;
    const bucket = buckets.get(id) ?? [];
    bucket.push(row);
    buckets.set(id, bucket);
  }
  const ordered = sortLibraryItems(aggregateTradeLibraryStockDisplayEntries(browse).map(entry => ({
    id: entry.instrument.id, rows: buckets.get(entry.instrument.id)!, value: entry,
  })), "newest", undefined, "CNY");
  const stocks = ordered.map(({ rows: members, value: entry }) => ({
    instrument: offsets.get(entry.instrument.id)!,
    accountCount: entry.accountCount, tradeCount: entry.tradeCount, episodeCount: entry.episodeCount,
    status: entry.status, tradeNature: entry.tradeNature,
    ...(members.some(({ item }) => item.episode.status === "open" && item.episode.directionKnown === false)
      ? { holdingPending: true as const } : {}),
    firstDay: tradeEntryOpeningTradingDate(entry), lastDay: tradeEntryClosingTradingDate(entry),
    rows: members.map(({ item }) => indexes.get(item)!),
  }));
  if (indexes.size !== rows.length || browse.some(({ item }) => !indexes.has(item))) {
    throw Error("Ambiguous live directory references");
  }
  const fills = buildLiveFills(browse);
  const directory = {
    fillPage: liveFillPage(fills, 1),
    instruments, rows, stocks, order: browse.map(({ item }) => indexes.get(item)!),
    markets: dashboardMarketFilterOptions(scoped),
    accounts: [...labels].map(([id, label]) => ({ id, label })),
    sort: canSortLibraryPerformance(browse, state.simulationRunId),
  };
  return { directory, fills };
}
export type LiveDirectory = ReturnType<typeof buildLiveDirectory>;

export function buildLiveDetailWithArchive<T>({ summary, group }: LivePreparedGroup, effective: T) {
  const { executions, ...header } = summary;
  void executions; // The archive already represents these rows.
  return { header, group, effective };
}

export function buildLiveDetail(item: LivePreparedGroup) {
  return buildLiveDetailWithArchive(item, packEffective(item.summary.executions));
}
export type LiveDetail = ReturnType<typeof buildLiveDetail>;
