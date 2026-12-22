"use client";
import { useEffect } from "react";

import Decimal from "decimal.js";
import { defaultStatistics } from "../../lib/navigation/statistics-selection";
import { liveStatisticsInput } from "../../lib/reviews/live-statistics";
import { buildStatistics } from "../../lib/library-statistics";
import { LiveFillList } from "./live-fill-list";
import { fullLibraryActivityEntries } from "../home/full-library";
import { StatisticsPanel } from "./statistics-panel";
import { episodePositionLabel } from "./episode-position";
import { formatLibraryMoney as money, libraryMoneyClass } from "./library-money";

import {
  ArrowLeft,
  BarChart3,
  BookOpenCheck,
  Clock3,
  Database,
  RefreshCw,
  X,
} from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { aggregateCandles } from "../../lib/market/aggregate";
import type { DailyCandleRecord } from "../../lib/market/contracts";
import type { FxSnapshot } from "../../lib/fx/contracts";
import {
  marketDataStatusLabel,
  type MarketDataSyncStatus,
} from "../../lib/market/sync-status";
import {
  formatMarketTradingDate,
  marketTradingDate,
} from "../../lib/market/trading-date";
import { formatBeijingDateTime } from "../../lib/replay/format-time";
import type { EpisodeReviewRecord } from "../../lib/reviews/types";
import { filterEntriesBySharedScope } from "../../lib/reviews/shared-scope";
import { reviewTagLabel } from "../../lib/reviews/review-tags";
import {
  dailyRecordToChartCandle,
  type Timeframe,
} from "../../lib/market/types";
import {
  type TradeLibraryEntry,
  type TradeLibraryEpisode,
} from "../../lib/trades/library";
import { LibraryInlineChart } from "./library-inline-chart";
import { loadRecallWorkspace } from "../workspace/workspace-recall-loader";
import { EpisodeReviewEditor } from "../review/episode-review-editor";
import type { EpisodeNotesProps } from "../review/episode-notes-panel";
import type { TradeEpisode } from "../../lib/trades/types";
import type { LiveDirectoryModel } from "../../lib/trades/live-directory-client";
import { executionFeeCurrency } from "../../lib/trades/types";
import {
  buildSharedSimulationRunState,
  resolveSharedSimulationRun,
} from "../../lib/trades/library-simulation-scope";
import {
  REVIEW_QUEUE_SORT_OPTIONS,
  reviewState,
  type ReviewQueueItem,
  type ReviewQueueSort,
} from "../../lib/reviews/review-queue";
import { sortLibraryItems } from "../../lib/reviews/library-sorting";
import {
  canSortLibraryPerformance,
  fxConversion,
  summarizeLibraryPerformance,
  type LibraryFxSnapshot,
  type LibraryPerformanceSummary,
} from "../../lib/reviews/library-performance";
import {
  dashboardMarketFilterOptions,
} from "../../lib/reviews/dashboard";
import { ReviewQueue } from "./review-queue";
import { LibraryFilterDrawer } from "./library-filter-drawer";
import {
  buildLibraryFilterOptions,
  formatBrokerLabel,
  formatSimulationRunLabel,
} from "./library-filter-options";
import {
  buildTradeLibraryStockGroups,
  LibraryStockRounds,
  liveInstrumentRoundNumbers,
  StockMarketContext,
  type TradeLibraryStockGroup,
} from "./library-stock-rounds";
import {
  aggregateTradeLibraryStockDisplayEntries,
  buildTradeLibraryBrowseRows,
  createTradeLibraryBrowseCache,
  normalizeTradeLibraryBrowseState,
  resetTradeLibraryBrowseState,
  tradeLibraryBrowseRangeKey,
  type TradeLibraryBrowseState,
} from "./library-browse-state";
import { FxRatesControl } from "./fx-rates-control";
import { LibraryPerformanceSummaryView } from "./library-performance-summary";
import type { SharedScope } from "../../lib/reviews/shared-scope";
import { pendingFinalCloseDate } from "../../lib/reviews/trading-room-pending";
import type { RoomFxSnapshot, TradingRoomMetadataInput } from "../../lib/reviews/trading-room-scope";
import { LibraryScopeControls } from "./library-scope-controls";
import { prepareLibraryLayout } from "./prepare-library-layout";
import "./trade-library.css";

const EMPTY_SIMULATION_RUN_OPTIONS: readonly { id: string; label: string }[] = [];

let reviewWorkspacePreload: Promise<void> | null = null;

/** Start the already-approved review host chunks on an explicit open click.
 * This is a best-effort warm-up only; the real host keeps its own Suspense
 * imports and error path when the user reaches the review route. */
function preloadReviewWorkspace() {
  if (reviewWorkspacePreload) return;
  reviewWorkspacePreload = Promise.all([
    loadRecallWorkspace(),
    import("lightweight-charts"),
  ]).then(() => undefined, () => {
    reviewWorkspacePreload = null;
  });
}

export type { TradeLibraryBrowseState } from "./library-browse-state";

type Props = {
  /** Default live scope only. entries contains just the detail groups loaded so far. */
  directory?: LiveDirectoryModel;
  directoryRevision?: string;
  liveFillList?: boolean;
  homeActivity?: { from: string | null; to: string | null } | null;
  /** Whether another scope has imported trades when no directory index is mounted. */
  hasImportedTrades?: boolean;
  claimDirectoryMount?: () => boolean;
  onRequireStock?: (instrumentId: string) => Promise<void>;
  /** Upgrade a homepage-scoped read before controls can broaden its data universe. */
  onRequireFullData?: () => Promise<void>;
  defaultMode?: "queue" | "stocks";
  reviewExtras?: (episode: TradeEpisode) => Pick<EpisodeNotesProps, "ruleContent" | "suggestions">;
  initialBrowseState?: TradeLibraryBrowseState;
  onBrowseStateChange?: (state: TradeLibraryBrowseState) => void;
  initialFocusKey?: string;
  focusReturnTrigger?: Element | null;
  onFocusKeyChange?: (key: string | null) => void;
  entries: TradeLibraryEntry[];
  /** Homepage activity scope keeps filter options based on the complete shared account scope. */
  scopeFilterEntries?:TradeLibraryEntry[];
  candlesByInstrument: Record<string, DailyCandleRecord[]>;
  dailyReady?: ReadonlySet<string>;
  onRequireDaily?: (id?: string) => void;
  onVisibleInstruments?: (ids: ReadonlySet<string>) => void;
  dailyReadStatuses?: Record<string, MarketDataSyncStatus>;
  marketDataStatuses: Record<string, MarketDataSyncStatus>;
  marketDataLabels?: Record<string, string>;
  localizedMetadataFailures?: ReadonlySet<string>;
  timeframe: Timeframe;
  onTimeframeChange: (timeframe: Timeframe) => void;
  onOpenInReview: (instrumentId: string, episodeId: string, queueIds: string[], candidateIds: string[]) => void;
  onImport?: () => void;
  onInspectData?: (instrumentId: string, accountId: string) => void;
  onRefreshMarketData?: (instrumentId: string) => void;
  onSaveReview: (record: EpisodeReviewRecord) => void | Promise<void>;
  reviewsHydrated: boolean;
  target?: TradeLibraryTarget;
  sharedScope?: SharedScope;
  onSharedScopeChange?: (patch: Partial<SharedScope>) => void;
  onOpenSimulation?: () => void;
  sharedAccountOptions?: readonly { id: string; label: string }[];
  /** Workspace-wide simulation runs for the current nature/account scope. */
  sharedSimulationRunOptions?: readonly { id: string; label: string }[];
  /** Unfiltered workspace entries used only to validate a shared simulation run after account changes. */
  sharedSimulationRunEntries?: readonly TradeLibraryEntry[];
  /** The current shared simulation scope contains executions without a run ID. */
  sharedSimulationHasMissingRun?: boolean;
  /** Existing workspace-owned search/notification/user tools. */
  sourceBar?: ReactNode;
  globalTools?: ReactNode;
  /** Search-only global slot aligned with the shared scope inputs. */
  globalSearch?: ReactNode;
  /** Asset metadata required when inherited room filters select stock/ETF type. */
  instrumentMetadata?: TradingRoomMetadataInput;
  /** Shared room snapshot. `undefined` keeps the legacy library ECB control; null disables fallback. */
  roomFxSnapshot?: RoomFxSnapshot | null;
  roomFxUpdating?: boolean;
  roomFxUpdateFailed?: boolean;
};

function entryKey(entry: TradeLibraryEntry) {
  return `${entry.instrument.id}|${entry.scopeKey ?? "legacy"}`;
}

function natureLabel(nature: TradeLibraryEntry["tradeNature"]) {
  return nature === "simulation" ? "模拟盘" : nature === "live" ? "实盘" : "来源未知";
}

export type TradeLibraryTarget = {
  requestId: number;
  instrumentId: string;
  episodeId: string;
  scopeKey?: string;
};

type AdvancedFilterKind = "broker" | "account" | "year" | "positionStatus" | "dataStatus" | "tag" | "closeDateRange" | "roomScope";
type AppliedFilterChip = {
  key: string;
  label: string;
  kind: AdvancedFilterKind;
  value?: string;
};

const PAGINATION_RESET_KEYS: ReadonlySet<keyof TradeLibraryBrowseState> = new Set([
  "query",
  "market",
  "account",
  "accounts",
  "brokers",
  "year",
  "closeDateFrom",
  "closeDateTo",
  "fillRange",
  "fillDescending",
  "roomFilters",
  "tradeNature",
  "reviewStatus",
  "sort",
  "positionStatus",
  "dataStatus",
  "tag",
]);

function AppliedFilterChips({
  chips,
  onRemove,
}: {
  chips: AppliedFilterChip[];
  onRemove: (kind: AdvancedFilterKind, value?: string) => void;
}) {
  if (chips.length === 0) return null;
  return <div className="library-active-filter-chips" aria-label="已应用筛选">
    {chips.map(({ key, label, kind, value }) => <span className="library-filter-chip" key={key}>
      {label}
      <button type="button" aria-label={`移除${label}`} onClick={() => onRemove(kind, value)}>×</button>
    </span>)}
  </div>;
}

function inheritedRoomFilterLabel(filters: NonNullable<TradeLibraryBrowseState["roomFilters"]>) {
  const parts: string[] = [];
  if (filters.assetCategory !== "all") {
    parts.push({
      "a-share-stock": "A股",
      "us-stock": "美股",
      "hk-stock": "港股",
      etf: "ETF",
      unknown: "未知资产",
    }[filters.assetCategory] ?? filters.assetCategory);
  }
  if (filters.assetType !== "all") parts.push(filters.assetType === "stock" ? "股票" : "ETF");
  if (filters.query) parts.push(`搜索 ${filters.query}`);
  if (filters.instrumentIds.length > 0) parts.push(`${filters.instrumentIds.length} 个标的`);
  if (filters.markets.length > 0) parts.push(`${filters.markets.join("、")} 市场`);
  if (filters.currencies.length > 0) parts.push(`${filters.currencies.join("、")} 币种`);
  if (filters.reviewStatuses.length > 0) {
    const labels = filters.reviewStatuses.map(status => ({ pending: "待复盘", completed: "已复盘", deferred: "暂不复盘" }[status]));
    parts.push(`复盘 ${labels.join("、")}`);
  }
  return `首页范围：${parts.join(" · ") || "交易室附加筛选"}`;
}

function feeCurrency(executions: TradeEpisode["executions"]): string | undefined {
  const currencies = new Set(executions.map(executionFeeCurrency));
  return currencies.size === 1 ? [...currencies][0] : undefined;
}

function feeLabel(execution: TradeEpisode["executions"][number]) {
  return execution.source.feeStatus === "unknown"
    ? "待核对"
    : `${execution.fee} ${executionFeeCurrency(execution)}`;
}

function sourceTradingDate(execution: TradeEpisode["executions"][number]): string | null {
  const date = execution.source.tradingDate?.trim() ?? execution.source.marketCalendarDate?.trim() ?? "";
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

function episodeOpeningDate(episode: TradeEpisode): string {
  const first = [...episode.executions].sort((left, right) => left.executedAt.localeCompare(right.executedAt))[0];
  return sourceTradingDate(first) ?? marketTradingDate(first?.executedAt ?? episode.startedAt, episode.instrument.market);
}

function episodeClosingDate(episode: TradeEpisode): string {
  return episode.status === "closed"
    ? pendingFinalCloseDate(episode)
    : marketTradingDate(episode.endedAt ?? episode.startedAt, episode.instrument.market);
}

function formatEpisodeExecutionDate(execution: TradeEpisode["executions"][number]): string {
  const sourceDate = sourceTradingDate(execution);
  if (!sourceDate) {
    return execution.source.timePrecision === "date-only"
      ? `${formatMarketTradingDate(execution.executedAt, execution.instrument.market)} · 未提供成交时刻`
      : formatBeijingDateTime(execution.executedAt);
  }
  if (execution.source.timePrecision === "date-only") return `${formatMarketTradingDate(sourceDate, execution.instrument.market)} · 未提供成交时刻`;
  const time = formatBeijingDateTime(execution.executedAt).match(/\d{2}:\d{2}:\d{2}$/)?.[0];
  return `${formatMarketTradingDate(sourceDate, execution.instrument.market)}${time ? ` ${time}` : " · 来源交易日"}`;
}

function isPerformanceSort(sort: ReviewQueueSort) {
  return sort === "net-profit" || sort === "net-loss" || sort === "return-high" || sort === "return-low";
}

function episodeLabel(
  item: TradeLibraryEpisode,
  chronologicalNumber: number,
) {
  const { episode, metrics } = item;
  return `第 ${chronologicalNumber} 次交易 · ${
    episode.directionKnown === false || episode.accuracy?.reasons.includes("ambiguous-opening") ? "方向待核对" : episode.direction === "long" ? "多头" : "空头"
  } · ${metrics.buyCount} 买 / ${metrics.sellCount} 卖`;
}

const LIBRARY_DISPLAY_PAGE_SIZE = 100;

type ExpandedFillScope = {
  id: string;
  instrumentId: string;
  accountId?: string;
  episodeIds?: readonly string[];
};

function pageSlice<T>(items: readonly T[], page: number) {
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

function displayEpisodePerformance(
  rows: readonly ReviewQueueItem[],
  fxSnapshot: LibraryFxSnapshot | null,
  targetCurrency: "CNY" | "HKD" = "CNY",
) {
  const performance = new Map<string, LibraryPerformanceSummary>();
  for (const row of rows) {
    performance.set(
      row.item.episode.id,
      summarizeLibraryPerformance([row], fxSnapshot ?? undefined, targetCurrency),
    );
  }
  return performance;
}

function displayInstrumentPerformance(
  groups: readonly TradeLibraryStockGroup[],
  fxSnapshot: LibraryFxSnapshot | null,
  targetCurrency: "CNY" | "HKD" = "CNY",
) {
  const performance = new Map<string, LibraryPerformanceSummary>();
  for (const group of groups) {
    performance.set(
      group.entry.instrument.id,
      summarizeLibraryPerformance(group.rows, fxSnapshot ?? undefined, targetCurrency),
    );
  }
  return performance;
}

const EMPTY_BROWSE_STATUSES: Record<string, MarketDataSyncStatus> = Object.freeze({});

function sameOrderedItems<T>(left: T[], right: T[], same: (a: T, b: T) => boolean = Object.is) {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (!same(left[i], right[i])) return false;
  }
  return true;
}

// Scope filtering can rebuild arrays and wrappers. Every other field, including
// the episode, metrics and review objects, must still match by identity.
function sameBrowseFields<T extends object>(left: T, right: T, arrays: (keyof T)[], omitted?: keyof T) {
  for (const key in left) {
    if (!Object.hasOwn(right, key) || (!arrays.includes(key) && !Object.is(left[key], right[key]))) return false;
  }
  for (const key in right) {
    if (key !== omitted && !Object.hasOwn(left, key)) return false;
  }
  return true;
}

function sameBrowseEpisode(left: TradeLibraryEpisode, right: TradeLibraryEpisode) {
  return left === right || (
    sameBrowseFields(left, right, ["confirmedTagIds"]) &&
    sameOrderedItems(left.confirmedTagIds, right.confirmedTagIds)
  );
}

function sameBrowseEntry(left: TradeLibraryEntry, right: TradeLibraryEntry) {
  return left === right || (
    sameBrowseFields(left, right, ["executions", "episodes", "confirmedTagIds"], "latestQuote") &&
    sameOrderedItems(left.executions, right.executions) &&
    sameOrderedItems(left.episodes, right.episodes, sameBrowseEpisode) &&
    sameOrderedItems(left.confirmedTagIds, right.confirmedTagIds)
  );
}

function createBrowseProjection() {
  let committed: TradeLibraryEntry[] | undefined;
  return {
    select(entries: TradeLibraryEntry[]) {
      if (committed && sameOrderedItems(committed, entries, sameBrowseEntry)) return committed;
      return entries.map(entry => {
        if (!("latestQuote" in entry)) return entry;
        const row = { ...entry };
        delete row.latestQuote;
        return row;
      });
    },
    commit(entries: TradeLibraryEntry[] | undefined) {
      committed = entries;
    },
  };
}

type TradeLibraryBrowseDerivedModel = {
  browseRows: ReviewQueueItem[];
  allStatusBrowseRows: ReviewQueueItem[];
  filteredEntries: TradeLibraryEntry[];
  rawStockGroups: TradeLibraryStockGroup[];
  performanceSummary: LibraryPerformanceSummary;
  performanceSortAvailability: ReturnType<typeof canSortLibraryPerformance>;
  reviewedCount: number;
};

// Focus identities describe controls, not changing labels or DOM positions.
export function libraryFocusKey(element: Element): string | null {
  const explicit = element.getAttribute("data-library-focus");
  if (explicit) return `control:${explicit}`;
  const tab = element.getAttribute("data-mode");
  if (tab) return `tab:${tab}`;
  const label = element.getAttribute("aria-label") ?? "";
  if (element.matches(".review-queue-row") || element.closest(".review-queue-row-shell") || label.startsWith("打开") && label.includes("次交易")) return null;
  if (element.closest('[aria-label="股票列表排序"]')) {
    const column = label.split("，")[0];
    return ["最近成交", "净盈亏", "收益率"].includes(column) ? `stock-sort:${column}` : null;
  }
  if (element.closest('[aria-label="回合列表排序"]')) {
    const column = label.startsWith("按成交时间排序") ? "date" : label.startsWith("按加权收益率排序") ? "return" : /^按 .+ 净盈亏排序/.test(label) ? "pnl" : null;
    return column ? `round-sort:${column}` : null;
  }
  const pagination = element.closest('nav[aria-label="股票列表分页"], nav[aria-label="回合列表分页"]');
  if (pagination && element.matches("button")) {
    const direction = label || element.textContent?.trim();
    return direction === "上一页" || direction === "下一页" ? `page:${pagination.getAttribute("aria-label")}:${direction}` : null;
  }
  if (element.matches("summary")) {
    const text = element.textContent?.trim() ?? "";
    const name = ["绩效摘要", "原币绩效汇总", "统计详情", "原币金额", "折算用途与快照", "列设置"].find(value => text.startsWith(value));
    return name ? `summary:${name}` : null;
  }
  return label ? `label:${label}` : null;
}

function isFocusTargetVisible(element: HTMLElement): boolean {
  if (element.matches(":disabled")) return false;
  let child: HTMLElement | null = null;
  for (let current: HTMLElement | null = element; current; current = current.parentElement) {
    if (current.hidden || current.hasAttribute("inert")) return false;
    if (current.tagName === "DETAILS" && !current.hasAttribute("open") && child?.tagName !== "SUMMARY") return false;
    const style = window.getComputedStyle(current);
    if (style.display === "none" || style.visibility === "hidden") return false;
    child = current;
  }
  return true;
}

/** Never mount a draft against a directory snapshot. The chart and executions
 * stay per-stock. Only scrolling or tabbing to the editor needs write authority. */
function ReviewReadBoundary({ read }: { read: () => Promise<void> }) {
  const section = useRef<HTMLElement>(null);
  const loader = useRef(read);
  useLayoutEffect(() => { loader.current = read; });
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  function load() {
    if (pending.current) return;
    pending.current = true;
    setFailed(false);
    void loader.current().catch(() => {
      pending.current = false;
      setFailed(true);
    });
  }
  useEffect(() => {
    if (!section.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        load();
      }
    });
    observer.observe(section.current);
    return () => observer.disconnect();
  }, []);
  return <section className="episode-review-editor" aria-label="正在读取当前回合复盘"
    ref={section} tabIndex={0} onFocus={() => { if (!failed) load(); }} aria-live="polite">
    {failed ? <button type="button" onClick={load}>读取复盘记录失败，重试</button>
      : typeof IntersectionObserver === "undefined" ? <button type="button" onClick={load}>读取本机复盘记录</button>
      : "正在读取本机复盘记录…"}
  </section>;
}

export function TradeLibrary({
  dailyReady,
  onRequireDaily,
  onVisibleInstruments,
  dailyReadStatuses,
  onRequireFullData,
  directory,
  directoryRevision,
  liveFillList,
  homeActivity,
  hasImportedTrades,
  claimDirectoryMount,
  onRequireStock,
  entries,
  scopeFilterEntries,
  candlesByInstrument,
  marketDataStatuses,
  marketDataLabels,
  localizedMetadataFailures,
  timeframe,
  onTimeframeChange,
  onOpenInReview,
  onImport,
  onSaveReview,
  onInspectData,
  onRefreshMarketData,
  reviewsHydrated,
  target,
  initialBrowseState,
  initialFocusKey,
  focusReturnTrigger,
  onFocusKeyChange,
  onBrowseStateChange,
  defaultMode = "stocks",
  reviewExtras,
  sharedScope,
  onSharedScopeChange,
  onOpenSimulation,
  sharedAccountOptions,
  sharedSimulationRunOptions,
  sharedSimulationRunEntries,
  sharedSimulationHasMissingRun,
  sourceBar,
  globalTools,
  globalSearch,
  instrumentMetadata,
  roomFxSnapshot,
  roomFxUpdating,
  roomFxUpdateFailed,
}: Props) {
  const hasImportedEntries = (directory?.stocks ?? scopeFilterEntries ?? entries).length > 0;
  const hasScopedEmptyState = !hasImportedEntries && sharedScope?.nature === "live" &&
    (directory ? directory.instruments.some(({ tradeCount }) => tradeCount > 0) : hasImportedTrades);
  const [browseState, setBrowseState] = useState<TradeLibraryBrowseState>(() => {
    const normalized = normalizeTradeLibraryBrowseState(initialBrowseState, defaultMode);
    return target
      ? {
          ...normalized,
          selectedInstrumentId: target.instrumentId,
          selectedEpisodeId: target.episodeId,
        }
      : normalized;
  });
  const [filteredFillEpisodeIds, setFilteredFillEpisodeIds] = useState<string[] | undefined>();
  const onFilteredFillEpisodeIds = useCallback((episodeIds: string[] | undefined) => {
    setFilteredFillEpisodeIds(current => {
      if (current?.length === episodeIds?.length && current?.every((id, index) => id === episodeIds?.[index])) {
        return current;
      }
      return episodeIds;
    });
  }, []);
  // Keep the standalone component usable when an external scope prop changes.
  // The workspace owns its own longer-lived snapshots and remounts per nature.
  const activeNature = sharedScope?.nature ?? "unscoped";
  const [natureHistory, setNatureHistory] = useState(() => ({
    current: activeNature,
    snapshots: new Map<string, TradeLibraryBrowseState>(),
  }));
  const browseGeneration = useRef(0);
  const [draftQuery, setDraftQuery] = useState<string | null>(null);
  if (natureHistory.current !== activeNature) {
    const snapshots = new Map(natureHistory.snapshots);
    snapshots.set(natureHistory.current, browseState);
    setNatureHistory({ current: activeNature, snapshots });
    setDraftQuery(null);
    setBrowseState(snapshots.get(activeNature) ?? {
      ...normalizeTradeLibraryBrowseState(undefined, defaultMode),
      tradeNature: activeNature === "unscoped" ? "live" : activeNature,
    });
  }
  useLayoutEffect(() => {
    browseGeneration.current += 1;
    return () => { browseGeneration.current += 1; };
  }, [activeNature]);
  const {
    mode,
    selectedInstrumentId,
    selectedEpisodeId,
    expandedStockIds: groupedExpansion,
    includeReviewedStockIds,
    query,
    market,
    account,
    accounts,
    brokers,
    year,
    closeDateFrom,
    closeDateTo,
    roomFilters,
    tradeNature,
    simulationRunId,
    reviewStatus,
    sort,
    positionStatus,
    dataStatus,
    tag,
    scrollTop,
    stockPage,
    roundPage,
  } = browseState;
  const hasFillTab = liveFillList && sharedScope?.nature === "live";
  const showingFills = !!hasFillTab && mode === "stocks" && browseState.showFills !== false && !browseState.statistics;
  const expandedFill = browseState.expandedFill as ExpandedFillScope | undefined;
  const fillInstrument = showingFills ? expandedFill?.instrumentId : undefined;
  const fillEpisodeIds = showingFills ? expandedFill?.episodeIds : undefined;
  const fillAccountId = showingFills ? expandedFill?.accountId : undefined;
  const expandedStockIds = useMemo(() => !showingFills ? groupedExpansion
    : fillInstrument ? [fillInstrument] : [], [showingFills, groupedExpansion, fillInstrument]);
  // A read-only detail does not confer write authority. The workspace resolves
  // the upgrade after the complete data and its handlers have been committed.
  const currentData = { directory, entries, onSaveReview, onSharedScopeChange, onOpenInReview };
  const committed = useRef(currentData);
  useLayoutEffect(() => { committed.current = currentData; });
  const requireComplete = async () => {
    const generation = browseGeneration.current;
    if (!onRequireFullData) throw Error("完整交易读取不可用");
    await onRequireFullData();
    if (generation !== browseGeneration.current || committed.current.directory) throw Error("交易范围已变化");
    return committed.current;
  };
  const runAfterDirectory = (action: () => void, draftValue?: string) => {
    if (!directory) return action();
    const generation = browseGeneration.current;
    void requireComplete().then(() => {
      if (generation === browseGeneration.current) {
        setQueueNotice("");
        action();
      }
    }).catch(() => {
      if (generation !== browseGeneration.current) return;
      if (draftValue !== undefined) setDraftQuery(current => current === draftValue ? null : current);
      setQueueNotice("读取完整交易失败，请重试。");
    });
  };
  const searchInput = useRef<HTMLInputElement>(null);
  const updateBrowseState = (patch: Partial<TradeLibraryBrowseState>, fullDataReady = false) => {
    // The lightweight live directory owns fill sorting, date filtering and
    // page slicing. Keep those controls in the directory path so changing a
    // fill view never upgrades the whole workspace to executions bootstrap.
    const directoryFillPatch = directory && showingFills && Object.keys(patch).every(key =>
      ["fillRange", "fillDescending", "fillPage", "expandedFill"].includes(key));
    if (!fullDataReady && directory && !directoryFillPatch && (patch.mode === "queue" ||
      Object.keys(patch).some(key => PAGINATION_RESET_KEYS.has(key as keyof TradeLibraryBrowseState)))) {
      runAfterDirectory(() => {
        if (patch.query !== undefined) setDraftQuery(current => current === patch.query ? null : current);
        updateBrowseState(patch, true);
      }, patch.query);
      return;
    }
    if (!fullDataReady && onRequireFullData && !directoryFillPatch &&
        Object.keys(patch).some(key=>PAGINATION_RESET_KEYS.has(key as keyof TradeLibraryBrowseState))) {
      const generation = browseGeneration.current;
      void onRequireFullData().then(()=> {
        if (generation !== browseGeneration.current) return;
        updateBrowseState(patch, true);
        if (patch.query !== undefined) setDraftQuery(current => current === patch.query ? null : current);
      }).catch(()=> {
        if (generation !== browseGeneration.current ||
            patch.query === undefined) return;
        setDraftQuery(current => current === patch.query ? null : current);
      });
      return;
    }
    setBrowseState(current => {
      const next = { ...current, ...patch };
      const filterChanged = Object.keys(patch).some(key => PAGINATION_RESET_KEYS.has(key as keyof TradeLibraryBrowseState));
      if (filterChanged) {
        if (next.statistics) next.statistics = { ...next.statistics, bucket: null, page: 1 };
        next.fillPage = 1;
        next.expandedFill = undefined;
        next.stockPage = 1;
        next.roundPage = 1;
      }
      return next;
    });
  };
  const [queueNotice, setQueueNotice] = useState("");
  // Null until first use or after an explicit reset. A closed panel keeps its draft.
  const [filterDrawerOpen, setFilterDrawerOpen] = useState<boolean | null>(null);
  const advancedFilterTriggerRef = useRef<HTMLButtonElement>(null);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [fxSnapshot, setFxSnapshot] = useState<FxSnapshot | null>(null);
  const processedIds = useRef(new Set<string>());
  const reopenedIds = useRef(new Set<string>());
  const sectionRef = useRef<HTMLElement>(null);
  type BrowseTab = TradeLibraryBrowseState["mode"] | "statistics" | "fills";
  const statistics = sharedScope?.nature === "live" ? browseState.statistics : undefined;
  const activeTab: BrowseTab = statistics ? "statistics" : showingFills ? "fills" : mode;
  const browseTabFocusMode = useRef<BrowseTab | null>(null);
  const wasMountedForFocus = useRef(false);
  const captureFocus = (event: React.FocusEvent<HTMLElement>) => {
    if (selectedInstrumentId || selectedEpisodeId) return;
    const key = libraryFocusKey(event.target);
    onFocusKeyChange?.(key);
  };
  const wasInDetail = useRef(Boolean(selectedInstrumentId || selectedEpisodeId));
  useLayoutEffect(() => {
    const inDetail = Boolean(selectedInstrumentId || selectedEpisodeId);
    const returningToList = wasInDetail.current && !inDetail;
    wasInDetail.current = inDetail;
    if (!returningToList && wasMountedForFocus.current) return;
    wasMountedForFocus.current = true;
    if (inDetail || !initialFocusKey || !sectionRef.current) return;
    // A still-connected focused control represents a user's later choice.
    // Do not override it when a delayed transition or return finishes.
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement && active !== focusReturnTrigger) return;
    const target = Array.from(sectionRef.current.querySelectorAll<HTMLElement>("[aria-label], [data-mode], [data-library-focus], button, summary, [role=button]"))
      .find(element => libraryFocusKey(element) === initialFocusKey && isFocusTargetVisible(element));
    target?.focus({ preventScroll: true });
    // Only mount or returning from detail restores focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedInstrumentId, selectedEpisodeId]);

  useLayoutEffect(() => {
    onBrowseStateChange?.(browseState);
  }, [browseState, onBrowseStateChange]);
  useLayoutEffect(() => {
    if (!browseTabFocusMode.current) return;
    sectionRef.current
      ?.querySelector<HTMLButtonElement>(`[data-mode="${browseTabFocusMode.current}"]`)
      ?.focus();
    browseTabFocusMode.current = null;
  }, [activeTab]);
  // The workspace owns scrolling when embedded; standalone libraries scroll their section.
  const scrollOwner = () => sectionRef.current?.closest<HTMLElement>(".workspace.library-mode") ?? sectionRef.current;
  const preparing = useRef<ReturnType<typeof prepareLibraryLayout>>(undefined);
  const initialDirectory = Boolean(directory && !statistics && !initialFocusKey && !target && !selectedInstrumentId &&
    !selectedEpisodeId && !scrollTop && !expandedStockIds.length && !includeReviewedStockIds.length &&
    mode === "stocks" && stockPage === 1 && sort === "newest" && !query && !accounts.length &&
    !brokers.length && market === "all" && year === "all" && !closeDateFrom && !closeDateTo &&
    !roomFilters && reviewStatus === "all" && positionStatus === "all" && dataStatus === "all" &&
    tag === "all" && sharedScope?.nature === "live" && !sharedScope.accountIds.length &&
    sharedScope.reportCurrency === "CNY");
  useLayoutEffect(() => {
    // Only the very first mount can take the loading state. Position restoration
    // below still runs synchronously for both the default and returning paths.
    if (!claimDirectoryMount?.() || !initialDirectory || window.innerWidth < 1280) return;
    const section = sectionRef.current;
    const owner = scrollOwner();
    if (!section || !owner || owner === section) return;
    const request = prepareLibraryLayout(section, owner);
    preparing.current = request;
    return () => {
      request?.cancel();
      preparing.current = undefined;
    };
  }, [claimDirectoryMount, initialDirectory]);
  useLayoutEffect(() => { preparing.current?.check(); });
  useLayoutEffect(() => {
    const owner = scrollOwner();
    if (!owner || selectedInstrumentId || selectedEpisodeId) return;
    const captureScroll = () => {
      if (!preparing.current?.pending) updateBrowseState({ scrollTop: owner.scrollTop });
    };
    owner.addEventListener("scroll", captureScroll);
    return () => owner.removeEventListener("scroll", captureScroll);
  });
  useLayoutEffect(() => {
    const owner = scrollOwner();
    if (!selectedInstrumentId && !selectedEpisodeId && owner) owner.scrollTop = scrollTop;
    // Restore only when returning to the list; scrolling itself must not reposition it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedInstrumentId, selectedEpisodeId]);

  const selectedEntry = entries.find(
    (entry) => entryKey(entry) === selectedInstrumentId
      || (entry.instrument.id === selectedInstrumentId && (!selectedEpisodeId || entry.episodes.some(item=>item.episode.id===selectedEpisodeId))),
  );
  const selectedEpisode = selectedEpisodeId
    ? selectedEntry?.episodes.find(({ episode }) => episode.id === selectedEpisodeId)
    : selectedEntry?.episodes[0];
  const detailId = selectedEpisode && selectedEntry?.instrument.id;
  const pendingDaily = Boolean(detailId && dailyReady && !dailyReady.has(detailId));
  useEffect(() => {
    if (!detailId) return;
    onRequireDaily?.(detailId);
    return () => onRequireDaily?.(undefined);
  }, [detailId, onRequireDaily]);
  const selectionMissing = Boolean(selectedInstrumentId && (!selectedEntry || !selectedEpisode));

  const filterOptions = useMemo(
    () => ({
      marketOptions: directory?.markets ?? dashboardMarketFilterOptions(scopeFilterEntries ?? entries),
    }),
    [directory, entries, scopeFilterEntries],
  );
  const advancedOptions = useMemo(
    () => {
      const options = buildLibraryFilterOptions(entries);
      return sharedAccountOptions?.length ? { ...options, accounts: [...sharedAccountOptions] } : options;
    },
    [entries, sharedAccountOptions],
  );
  // Simulation run choices belong to the shared simulation scope. The live
  // library no longer derives legacy run options from its entry rows.
  const simulationRunOptions = sharedSimulationRunOptions ?? EMPTY_SIMULATION_RUN_OPTIONS;

  const runsForAccounts = useMemo(() => {
    if (sharedScope?.nature !== "simulation" || !sharedSimulationRunEntries) return undefined;
    const current = sharedScope.accountIds;
    return (accountIds: readonly string[]) => {
      if (sharedSimulationRunOptions && current.length === accountIds.length &&
        current.every(id => accountIds.includes(id))) return sharedSimulationRunOptions;
      return buildSharedSimulationRunState(
        sharedSimulationRunEntries, { nature: "simulation", accountIds }, formatSimulationRunLabel,
      ).options;
    };
  }, [sharedScope?.nature, sharedScope?.accountIds, sharedSimulationRunEntries, sharedSimulationRunOptions]);

  const withValidRun = (patch: Partial<SharedScope>): Partial<SharedScope> => {
    const run = sharedScope?.simulationRunId;
    if (!run || !runsForAccounts || !patch.accountIds || patch.simulationRunId !== undefined) return patch;
    return runsForAccounts(patch.accountIds).some(option => option.id === run)
      ? patch
      : { ...patch, simulationRunId: null };
  };

  // The workspace owns nature/account/run. Derive the browse state from that
  // scope so the stock rows and queue cannot keep stale page-local values.
  const effectiveTradeNature = (sharedScope?.nature ?? tradeNature) as TradeLibraryBrowseState["tradeNature"];
  const sharedAccountIds = sharedScope?.accountIds;
  const effectiveAccounts = useMemo(
    () => sharedAccountIds ? [...sharedAccountIds] : accounts,
    [accounts, sharedAccountIds],
  );
  const effectiveAccount = sharedScope
    ? (sharedScope.accountIds.length === 1 ? sharedScope.accountIds[0]! : "all")
    : account;
  const {
    hasCanonicalSimulationScope,
    simulationScopeNeedsRun,
    effectiveSimulationRunId,
  } = resolveSharedSimulationRun(entries, sharedScope, simulationRunId);
  const fillRange = showingFills ? browseState.fillRange : undefined;
  const directoryFillCandidateIds = useMemo(() => {
    if (!directory || !showingFills || !fillRange) return directory
      ? new Set(directory.ordered.map(row => row.episodeId))
      : undefined;
    return filteredFillEpisodeIds ? new Set(filteredFillEpisodeIds) : new Set<string>();
  }, [directory, showingFills, fillRange, filteredFillEpisodeIds]);
  const browseEntries = useMemo(
    () => fillRange ? fullLibraryActivityEntries(entries, fillRange) : hasCanonicalSimulationScope && sharedScope
      ? filterEntriesBySharedScope(entries, sharedScope)
      : entries,
    [entries, fillRange, hasCanonicalSimulationScope, sharedScope],
  );
  const requestedCurrency = sharedScope?.reportCurrency ?? "CNY";
  const performanceTargetCurrency = requestedCurrency === "HKD" ? "HKD" : "CNY";
  const effectiveFxSnapshot: LibraryFxSnapshot | null = roomFxSnapshot === undefined
    ? fxSnapshot
    : roomFxSnapshot;

  // Keep expansion, selection and scroll state out of the filter derivation.
  // Those interactions should not rebuild the 5,000-row browse model.
  const browseFilterState = useMemo<TradeLibraryBrowseState>(
    () => ({
      mode: "stocks",
      selectedInstrumentId: null,
      selectedEpisodeId: null,
      expandedStockIds: [],
      includeReviewedStockIds: [],
      query,
      market,
      account: effectiveAccount,
      accounts: [...effectiveAccounts],
      brokers: [...brokers],
      year,
      closeDateFrom,
      closeDateTo,
      roomFilters: roomFilters
        ? {
            ...roomFilters,
            instrumentIds: [...roomFilters.instrumentIds],
            markets: [...roomFilters.markets],
            currencies: [...roomFilters.currencies],
            reviewStatuses: [...roomFilters.reviewStatuses],
          }
        : null,
      tradeNature: effectiveTradeNature,
      simulationRunId: effectiveSimulationRunId,
      reviewStatus,
      sort,
      positionStatus,
      dataStatus,
      tag,
      advancedExpanded: false,
      scrollTop: 0,
      stockPage: 1,
      roundPage: 1,
    }),
    [
      brokers,
      dataStatus,
      market,
      positionStatus,
      query,
      reviewStatus,
      sort,
      tag,
      closeDateFrom,
      closeDateTo,
      roomFilters,
      year,
      effectiveAccount,
      effectiveAccounts,
      effectiveSimulationRunId,
      effectiveTradeNature,
    ],
  );
  const allStatusFilterState = useMemo<TradeLibraryBrowseState>(
    () => ({ ...browseFilterState, reviewStatus: "all" }),
    [browseFilterState],
  );

  // Status affects filtering only for a specific data filter. Keep quotes for
  // the original entries and reuse only the equivalent live stock-list facts.
  const separateMarket = effectiveTradeNature === "live" && mode === "stocks" &&
    dataStatus === "all" && expandedStockIds.length === 0 && !selectedInstrumentId && !selectedEpisodeId;
  const projection = useMemo(() => createBrowseProjection(), []);
  const modelEntries = useMemo(
    () => separateMarket ? projection.select(browseEntries) : browseEntries,
    [browseEntries, projection, separateMarket],
  );
  useLayoutEffect(() => {
    projection.commit(separateMarket ? modelEntries : undefined);
  }, [modelEntries, projection, separateMarket]);
  const modelStatuses = separateMarket ? EMPTY_BROWSE_STATUSES : marketDataStatuses;
  const browseModelSource = useMemo(
    () => ({ entries: modelEntries, fxSnapshot: effectiveFxSnapshot, marketDataStatuses: modelStatuses, reviewsHydrated, performanceTargetCurrency, instrumentMetadata }),
    [modelEntries, effectiveFxSnapshot, instrumentMetadata, modelStatuses, performanceTargetCurrency, reviewsHydrated],
  );
  // Recreate the bounded cache whenever source identities change; this is the
  // invalidation boundary for reviews, market status and FX values.
  const browseModelCache = useMemo(
    () => createTradeLibraryBrowseCache<TradeLibraryBrowseDerivedModel>(8),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [browseModelSource],
  );
  const browseModel = useMemo(() => {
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

    const buildSortedRows = (state: TradeLibraryBrowseState) => {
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
      const sort = isPerformanceSort(state.sort) && !availability.allowed ? "newest" : state.sort;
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
  }, [
    allStatusFilterState,
    directory,
    modelEntries,
    browseFilterState,
    browseModelCache,
    effectiveFxSnapshot,
    modelStatuses,
    instrumentMetadata,
    reviewStatus,
    effectiveSimulationRunId,
    performanceTargetCurrency,
  ]);
  const {
    browseRows,
    allStatusBrowseRows,
    filteredEntries,
    rawStockGroups,
    performanceSummary,
    performanceSortAvailability,
    reviewedCount,
  } = browseModel;
  const missingConversion = roomFxSnapshot === null && requestedCurrency !== "original" &&
    performanceSummary.rawCurrencyGroups.some(group => group.currency !== performanceTargetCurrency);
  // Missing rates must not turn known fees into "missing fee details". Use
  // original currencies for the whole report so totals never mix units.
  const statisticsNeedOriginal = statistics && requestedCurrency !== "original" &&
    performanceSummary.rawCurrencyGroups.some(group =>
      !fxConversion(group.currency, performanceTargetCurrency, effectiveFxSnapshot ?? undefined).rate);
  const reportCurrency = (roomFxUpdating && missingConversion) || statisticsNeedOriginal
    ? "original" : requestedCurrency;
  // Keep the first list paint free of statistics work. The lightweight directory
  // already covers all rounds, even when just one stock page is hydrated.
  const showStatistics = !!statistics && !(roomFxUpdating && missingConversion);
  const statisticsInput = useMemo(() => showStatistics ? liveStatisticsInput({
    directory, rows: browseRows, fx: effectiveFxSnapshot ?? undefined, currency: reportCurrency,
  }) : null, [showStatistics, directory, browseRows, effectiveFxSnapshot, reportCurrency]);
  const statisticsReport = useMemo(() => statisticsInput && statistics
    ? buildStatistics(statisticsInput.samples, "live", statistics,
      { from: closeDateFrom ?? "", to: closeDateTo ?? "" }, statisticsInput.open)
    : null, [statisticsInput, statistics, closeDateFrom, closeDateTo]);
  const pendingBrowseRows = useMemo(
    () => browseRows.filter(row => reviewState(row.item) === "pending"),
    [browseRows],
  );
  const filteredPending = directory?.pending.filter(row => !fillRange
    ? true
    : filteredFillEpisodeIds?.includes(row.episodeId) ?? false);
  const pendingCount = directory
    ? (showingFills && fillRange ? filteredPending?.length ?? 0 : directory.pending.length)
    : pendingBrowseRows.length;
  const stockCount = directory?.stocks.length ?? filteredEntries.length;
  const roundCount = directory?.ordered.length ?? browseRows.length;
  const effectiveSort = isPerformanceSort(sort) && !performanceSortAvailability.allowed
    ? "newest"
    : sort;
  const stockGroups = useMemo(
    () => directory ? rawStockGroups : sortLibraryItems(
      rawStockGroups.map(group => ({
        id: group.entry.instrument.id,
        rows: group.rows,
        value: group,
      })),
      effectiveSort,
      effectiveFxSnapshot ?? undefined,
      performanceTargetCurrency,
    ).map(({ value }) => value),
    [directory, effectiveFxSnapshot, effectiveSort, performanceTargetCurrency, rawStockGroups],
  );
  const visibleStockGroups = useMemo(
    () => {
      if (!showingFills) return pageSlice(stockGroups, stockPage);
      const matching = stockGroups.filter(group => group.entry.instrument.id === fillInstrument);
      if (!fillEpisodeIds) return matching;
      const episodeIds = new Set(fillEpisodeIds);
      return matching.map(group => ({
        ...group,
        rows: group.rows.filter(row => episodeIds.has(row.item.episode.id) &&
          (!fillAccountId || row.item.episode.accountId === fillAccountId)),
        allRows: group.allRows.filter(row => episodeIds.has(row.item.episode.id) &&
          (!fillAccountId || row.item.episode.accountId === fillAccountId)),
      }));
    },
    [showingFills, stockGroups, stockPage, fillInstrument, fillEpisodeIds, fillAccountId],
  );
  const directoryPage = useMemo(
    () => showingFills ? directory?.stocks.filter(stock => stock.instrument.id === fillInstrument)
      : directory ? pageSlice(directory.stocks, stockPage) : undefined,
    [showingFills, directory, stockPage, fillInstrument],
  );
  const liveRoundNumbers = useMemo(() => {
    if (mode !== "stocks" || effectiveTradeNature !== "live" || !expandedStockIds.length) return;
    const visible = directoryPage ?? visibleStockGroups.map(group => group.entry);
    const expanded = new Set(expandedStockIds);
    const sources = new Map<string, TradeLibraryEntry["episodes"][]>();
    for (const { instrument } of visible) {
      if (expanded.has(instrument.id)) sources.set(instrument.id, []);
    }
    if (!sources.size) return;
    // modelEntries precedes status, search and other page-local filters.
    for (const entry of modelEntries) {
      if (entry.tradeNature === "live") sources.get(entry.instrument.id)?.push(entry.episodes);
    }
    const numbers = new Map<string, number>();
    for (const entries of sources.values()) {
      if (entries.length > 1) liveInstrumentRoundNumbers(entries).forEach((n, id) => numbers.set(id, n));
    }
    return numbers;
  }, [mode, effectiveTradeNature, expandedStockIds, directoryPage, visibleStockGroups, modelEntries]);
  const displayMetricRows = useMemo(
    () => showingFills
      ? visibleStockGroups.flatMap(group => reviewStatus !== "all" && includeReviewedStockIds.includes(group.entry.instrument.id) ? group.allRows : group.rows)
      : directoryPage
      ? stockGroups.flatMap(group => expandedStockIds.includes(group.entry.instrument.id) &&
          directoryPage.some(stock => stock.instrument.id === group.entry.instrument.id) ? group.rows : [])
      : selectLibraryDisplayMetricRows({
      mode,
      queueRows: browseRows,
      roundPage,
      stockGroups,
      stockPage,
      expandedStockIds,
      includeReviewedStockIds,
      reviewStatus,
    }),
    [showingFills, visibleStockGroups, browseRows, directoryPage, expandedStockIds, includeReviewedStockIds, mode, reviewStatus, roundPage, stockGroups, stockPage],
  );
  const viewingStatistics = Boolean(statistics && !selectedEntry);
  useEffect(() => {
    if (!onVisibleInstruments || viewingStatistics) return;
    // A directory upgrade may commit a full snapshot just before applying
    // the deferred navigation. Don't submit the outgoing page on that commit.
    const frame = requestAnimationFrame(() => {
      const page = mode === "queue" && !selectionMissing ? displayMetricRows : visibleStockGroups;
      const ids = new Set(detailId ? [detailId] : page.map(row => row.entry.instrument.id));
      if (ids.size) onVisibleInstruments(ids);
    });
    return () => cancelAnimationFrame(frame);
  }, [detailId, displayMetricRows, mode, onVisibleInstruments, selectionMissing, viewingStatistics, visibleStockGroups]);
  const performanceByInstrument = useMemo(
    () => directory && directoryPage
      ? new Map(directoryPage.map(stock => [stock.instrument.id, directory.performance(stock.rows)]))
      : mode === "stocks"
      ? displayInstrumentPerformance(visibleStockGroups, effectiveFxSnapshot, performanceTargetCurrency)
      : new Map<string, LibraryPerformanceSummary>(),
    [directory, directoryPage, effectiveFxSnapshot, mode, performanceTargetCurrency, visibleStockGroups],
  );
  const performanceByEpisode = useMemo(
    () => displayEpisodePerformance(displayMetricRows, effectiveFxSnapshot, performanceTargetCurrency),
    [displayMetricRows, effectiveFxSnapshot, performanceTargetCurrency],
  );
  const performanceGroupLabels = useMemo(
    () => Object.fromEntries(
      simulationRunOptions.map(option => [
        `simulation|${encodeURIComponent(option.id)}`,
        option.label,
      ]),
    ),
    [simulationRunOptions],
  );
  const detailRows = mode === "stocks" && selectedEntry
    ? browseRows.filter(row => entryKey(row.entry) === entryKey(selectedEntry))
    : browseRows;
  const queueRows = detailRows;
  const detailIds = new Set(queueRows.map(row => row.item.episode.id));
  // Snapshot the complete filtered result on entry. A selected batch, fill
  // or statistics member has its own queue, independent of pagination.
  const openFilteredReview = (instrumentId: string, episodeId: string, queueIds: string[]) => {
    const open = directory ? committed.current.onOpenInReview : onOpenInReview;
    const candidates = new Set(directory
      ? directoryFillCandidateIds ?? []
      : browseRows.map(row => row.item.episode.id));
    // In the stocks tab an explicit expansion can also show reviewed rows.
    if (!showingFills && mode === "stocks" && reviewStatus !== "all" && includeReviewedStockIds.length) {
      const included = new Set(includeReviewedStockIds);
      for (const group of rawStockGroups) {
        if (included.has(group.entry.instrument.id)) {
          for (const row of group.allRows) candidates.add(row.item.episode.id);
        }
      }
    }
    if (open) {
      open(instrumentId, episodeId, queueIds, [...candidates]);
      preloadReviewWorkspace();
    }
  };
  const openQueued = (
    { entry, item }: ReviewQueueItem,
    requestedQueueIds?: string[],
    batchReturn?: "row" | "columns",
  ) => {
    if (batchReturn) {
      onFocusKeyChange?.(batchReturn === "row" ? `control:queue-round:${item.episode.id}` : "summary:列设置");
    }
    if (processedIds.current.has(item.episode.id)) reopenedIds.current.add(item.episode.id);
    processedIds.current.delete(item.episode.id);
    updateBrowseState({
      selectedInstrumentId: entryKey(entry),
      selectedEpisodeId: item.episode.id,
    });
    setQueueNotice("");
    openFilteredReview(
      entry.instrument.id,
      item.episode.id,
      requestedQueueIds ?? queueRows.map(row => row.item.episode.id),
    );
  };
  const continueReview = () => {
    if (selectedEpisodeId) processedIds.current.add(selectedEpisodeId);
    const currentIndex = queueRows.findIndex(row => row.item.episode.id === selectedEpisode?.episode.id);
    const next = queueRows.slice(Math.max(currentIndex + 1, 0)).find(row => reviewState(row.item) === "pending" && !processedIds.current.has(row.item.episode.id))
      ?? queueRows.slice(0, Math.max(currentIndex, 0)).find(row => reopenedIds.current.has(row.item.episode.id) && reviewState(row.item) === "pending");
    if (next) openQueued(next);
    else {
      updateBrowseState({
        selectedInstrumentId: null,
        selectedEpisodeId: null,
        mode: "queue",
      });
      setQueueNotice("本轮复盘已完成。可以回看结论，或到阶段总结整理下一步。");
    }
  };

  const updateSort = (next: ReviewQueueSort) => {
    if (isPerformanceSort(next)) {
      const availability = performanceSortAvailability;
      if (!availability.allowed) {
        updateBrowseState({ sort: "newest" });
        setQueueNotice(`当前范围无法按绩效排序：${availability.reason ?? "请缩小统计范围"}。`);
        return;
      }
    }
    updateBrowseState({ sort: next });
    setQueueNotice("");
  };

  const resetBrowseFilters = () => {
    setFilterDrawerOpen(null);
    updateBrowseState(resetTradeLibraryBrowseState(browseState));
    setQueueNotice("");
    processedIds.current.clear();
    reopenedIds.current.clear();
  };

  const applyAdvancedFilters = (patch: Partial<TradeLibraryBrowseState>) => {
    const accounts = patch.accounts ?? effectiveAccounts;
    updateBrowseState({
      ...patch,
      accounts,
      account: patch.account ?? (accounts.length === 1 ? accounts[0] : "all"),
      sort: patch.sort ?? sort,
    });
    if (sharedScope && onSharedScopeChange && patch.accounts) {
      const scopePatch: Partial<SharedScope> = { accountIds: [...accounts] };
      onSharedScopeChange(withValidRun(scopePatch));
    }
    processedIds.current.clear();
    reopenedIds.current.clear();
    setQueueNotice("");
    setFilterDrawerOpen(false);
  };

  // A homepage URL can explicitly enumerate every account in the selected
  // nature. Preserve that scope for filtering, but do not present it as seven
  // separate local restrictions when the full account directory is selected.
  const allSharedAccountsSelected = Boolean(sharedScope && sharedAccountOptions?.length &&
    effectiveAccounts.length === sharedAccountOptions.length &&
    sharedAccountOptions.every(option => effectiveAccounts.includes(option.id)));
  const displayedAccounts = allSharedAccountsSelected ? [] : effectiveAccounts;
  const advancedFilterCount = [
    ...browseState.brokers,
    ...displayedAccounts,
    browseState.year !== "all" ? browseState.year : "",
    browseState.positionStatus !== "all" ? browseState.positionStatus : "",
    browseState.dataStatus !== "all" ? browseState.dataStatus : "",
    browseState.tag !== "all" ? browseState.tag : "",
    browseState.closeDateFrom || browseState.closeDateTo || "",
    browseState.roomFilters ? "roomFilters" : "",
  ].filter(Boolean).length;

  const startReview = () => {
    if (directory) {
      const pending = showingFills && fillRange
        ? directory.pending.filter(row => filteredFillEpisodeIds?.includes(row.episodeId) ?? false)
        : directory.pending;
      const first = pending[0];
      if (!first) return;
      runAfterDirectory(() => {
        const entry = committed.current.entries.find(candidate => candidate.instrument.id === first.instrument.id &&
          candidate.episodes.some(item => item.episode.id === first.episodeId && item.episode.accountId === first.accountId));
        const item = entry?.episodes.find(item => item.episode.id === first.episodeId);
        if (!entry || !item || reviewState(item) !== "pending") {
          setQueueNotice("待复盘回合已变化，请重新开始。");
          return;
        }
        const candidates = [...(directoryFillCandidateIds ?? [])];
        openQueued({ entry, item }, candidates);
      });
      return;
    }
    const firstPending = pendingBrowseRows[0];
    if (!firstPending) return;
    openQueued(firstPending, browseRows.map(row => row.item.episode.id));
  };

  const removeAdvancedFilter = (
    kind: AdvancedFilterKind,
    value?: string,
  ) => {
    const patch: Partial<TradeLibraryBrowseState> = {};
    if (kind === "broker" && value) patch.brokers = browseState.brokers.filter(id => id !== value);
    if (kind === "account" && value) {
      const accounts = effectiveAccounts.filter(id => id !== value);
      patch.accounts = accounts;
      patch.account = accounts.length === 1 ? accounts[0] : "all";
      if (sharedScope && onSharedScopeChange) onSharedScopeChange(withValidRun({ accountIds: accounts }));
    }
    if (kind === "year") patch.year = "all";
    if (kind === "positionStatus") patch.positionStatus = "all";
    if (kind === "dataStatus") patch.dataStatus = "all";
    if (kind === "tag") patch.tag = "all";
    if (kind === "closeDateRange") {
      patch.closeDateFrom = null;
      patch.closeDateTo = null;
    }
    if (kind === "roomScope") patch.roomFilters = null;
    updateBrowseState(patch);
    setQueueNotice("");
    processedIds.current.clear();
    reopenedIds.current.clear();
  };

  const accountLabels = new Map([
    ...advancedOptions.accounts.map(option => [option.id, option.label] as const),
    ...(sharedAccountOptions ?? []).map(option => [option.id, option.label] as const),
  ]);
  const appliedFilterChips = [
    ...browseState.brokers.map(id => ({
      key: `broker:${id}`,
      label: `来源平台：${advancedOptions.brokers.find(option => option.id === id)?.label ?? formatBrokerLabel(id)}`,
      kind: "broker" as const,
      value: id,
    })),
    ...displayedAccounts.map(id => ({
      key: `account:${id}`,
      label: `账户：${accountLabels.get(id) ?? id}`,
      kind: "account" as const,
      value: id,
    })),
    ...(browseState.year !== "all" ? [{
      key: "year",
      label: `年份：${browseState.year}`,
      kind: "year" as const,
    }] : []),
    ...(browseState.positionStatus !== "all" ? [{
      key: "positionStatus",
      label: `持仓状态：${browseState.positionStatus === "open" ? "持仓中" : "已平仓"}`,
      kind: "positionStatus" as const,
    }] : []),
    ...(browseState.dataStatus !== "all" ? [{
      key: "dataStatus",
      label: `行情：${browseState.dataStatus === "complete" ? "完整" : "待补齐"}`,
      kind: "dataStatus" as const,
    }] : []),
    ...(browseState.tag !== "all" ? [{
      key: "tag",
      label: `标签：${reviewTagLabel(browseState.tag)}`,
      kind: "tag" as const,
      value: browseState.tag,
    }] : []),
    ...((browseState.closeDateFrom || browseState.closeDateTo) ? [{
      key: "closeDateRange",
      label: `平仓日期：${browseState.closeDateFrom ?? "不限"} 至 ${browseState.closeDateTo ?? "不限"}`,
      kind: "closeDateRange" as const,
    }] : []),
    ...(browseState.roomFilters ? [{
      key: "roomScope",
      label: inheritedRoomFilterLabel(browseState.roomFilters),
      kind: "roomScope" as const,
    }] : []),
  ] satisfies AppliedFilterChip[];

  const toggleExpandedStock = (instrumentId: string) => {
    const expanded = expandedStockIds.includes(instrumentId)
      ? expandedStockIds.filter(id => id !== instrumentId)
      : [...expandedStockIds, instrumentId];
    updateBrowseState({ expandedStockIds: expanded });
  };

  const toggleIncludeReviewedStock = (instrumentId: string) => {
    const included = includeReviewedStockIds.includes(instrumentId)
      ? includeReviewedStockIds.filter(id => id !== instrumentId)
      : [...includeReviewedStockIds, instrumentId];
    updateBrowseState({ includeReviewedStockIds: included });
  };

  // The list may outlive a parent render. Events always use the last committed
  // handlers, including the latest full-data guard and review destination.
  const actions = { updateSort, updateBrowseState, toggleExpandedStock, toggleIncludeReviewedStock, openFilteredReview, onRequireStock, continueReview };
  const stockActions = useRef(actions);
  useLayoutEffect(() => { stockActions.current = actions; });
  const stockMarket = useMemo(
    () => separateMarket ? { marketDataLabels, marketDataStatuses } : null,
    [marketDataLabels, marketDataStatuses, separateMarket],
  );
  const bodyLabels = separateMarket ? undefined : marketDataLabels;
  const stockList = useMemo(() => (
    <LibraryStockRounds
      groups={showingFills ? visibleStockGroups : stockGroups}
      roundsOnly={showingFills}
      liveRoundNumbers={liveRoundNumbers}
      directoryStocks={directoryPage ?? directory?.stocks}
      onRequireStock={directory ? id => stockActions.current.onRequireStock?.(id) ?? Promise.reject(Error("回合读取不可用")) : undefined}
      expandedStockIds={expandedStockIds}
      includeReviewedStockIds={includeReviewedStockIds}
      reviewStatus={reviewStatus}
      performanceByInstrument={performanceByInstrument}
      performanceByEpisode={performanceByEpisode}
      fxSnapshot={effectiveFxSnapshot}
      sort={effectiveSort}
      onSort={next => stockActions.current.updateSort(next)}
      performanceSortAvailability={performanceSortAvailability}
      page={showingFills ? 1 : stockPage}
      onPageChange={page => stockActions.current.updateBrowseState({ stockPage: page })}
      marketDataLabels={bodyLabels}
      localizedMetadataFailures={localizedMetadataFailures}
      marketDataStatuses={modelStatuses}
      onToggleExpanded={id => stockActions.current.toggleExpandedStock(id)}
      onToggleIncludeReviewed={id => stockActions.current.toggleIncludeReviewedStock(id)}
      onOpenRound={(row, queueIds) => stockActions.current.openFilteredReview(row.entry.instrument.id, row.item.episode.id, queueIds)}
      money={money}
      natureLabel={natureLabel}
      marketDataStatusLabel={marketDataStatusLabel}
      reviewTagLabel={reviewTagLabel}
      reportCurrency={reportCurrency}
    />
  ), [
    directory, directoryPage, showingFills, visibleStockGroups, stockGroups, liveRoundNumbers, expandedStockIds, includeReviewedStockIds, reviewStatus,
    performanceByInstrument, performanceByEpisode, effectiveFxSnapshot, effectiveSort,
    performanceSortAvailability, stockPage, bodyLabels, localizedMetadataFailures, modelStatuses, reportCurrency,
  ]);

  const updateBrowseMode = (nextMode: BrowseTab) => {
    if (nextMode === activeTab) return;
    updateBrowseState(nextMode === "statistics"
      ? { statistics: defaultStatistics }
      : { mode: nextMode === "fills" ? "stocks" : nextMode, statistics: undefined,
        ...(hasFillTab && nextMode !== "queue" ? {showFills: nextMode === "fills"} : {}) });
  };

  const handleBrowseTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const currentIndex = tabs.indexOf(event.target as HTMLButtonElement);
    if (currentIndex < 0) return;
    const nextIndex = event.key === "Home"
      ? 0
      : event.key === "End"
        ? tabs.length - 1
        : (currentIndex + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    const nextTab = tabs[nextIndex];
    const nextMode = nextTab?.dataset.mode as BrowseTab | undefined;
    if (!nextTab || !nextMode) return;
    event.preventDefault();
    browseTabFocusMode.current = nextMode;
    updateBrowseMode(nextMode);
  };

  const mobileFilterSummary = [
    market !== "all" ? (filterOptions.marketOptions.find(option => option.value === market)?.label ?? market) : "",
    query.trim() ? `搜索：${query.trim()}` : "",
    reviewStatus !== "all" ? (reviewStatus === "pending" ? "待复盘" : "已复盘") : "",
  ].filter(Boolean);
  const mobileFilterCount = advancedFilterCount + mobileFilterSummary.length;
  const filterDrawer = filterDrawerOpen !== null && (
    <LibraryFilterDrawer
      value={{
        ...browseState,
        account: effectiveAccount,
        accounts: [...effectiveAccounts],
        tradeNature: effectiveTradeNature,
      }}
      entries={entries}
      options={advancedOptions}
      open={filterDrawerOpen}
      triggerRef={advancedFilterTriggerRef}
      onApply={applyAdvancedFilters}
      onClose={() => setFilterDrawerOpen(false)}
    />
  );
  const advancedLabel = advancedFilterCount > 0 ? `高级筛选（${advancedFilterCount}）` : "高级筛选";
  const updateSearch = (value: string) => {
    const keepsDraftDuringUpgrade = Boolean(directory || onRequireFullData);
    setDraftQuery(keepsDraftDuringUpgrade ? value : null);
    updateBrowseState({ query: value });
  };
  const sharedBrowseControls = (
    <>
      <div className={`library-shared-browse-controls${mobileFiltersOpen ? " mobile-filters-open" : ""}`} aria-label="交易库常用筛选">
      <button type="button" data-library-focus="mobile-filter" className="library-mobile-filter-toggle" aria-expanded={mobileFiltersOpen} onClick={() => setMobileFiltersOpen(open => !open)}>筛选{mobileFilterCount > 0 ? `（${mobileFilterCount}）` : ""}</button>
      {mobileFilterSummary.length > 0 && <span className="library-mobile-filter-summary">{mobileFilterSummary.join(" · ")}</span>}
      <label>
        <span>市场</span>
        <select
          aria-label="按市场筛选"
          value={market}
          onChange={(event) => updateBrowseState({ market: event.target.value })}
        >
          {filterOptions.marketOptions.map(({ value, label }) => (
            <option value={value} key={value}>{label}</option>
          ))}
        </select>
      </label>
      <div className="library-shared-search">
        <label>
          <span>搜索</span>
          <input
            ref={searchInput}
            type="search"
            aria-label={mode === "stocks" ? "搜索股票" : "搜索复盘回合"}
            placeholder="名称或代码"
            value={draftQuery ?? query}
            onChange={event => updateSearch(event.target.value)}
          />
        </label>
        {(draftQuery ?? query) && (
          <button
            type="button"
            aria-label="清除交易库搜索"
            onClick={() => {
              updateSearch("");
              searchInput.current?.focus();
            }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      <label>
        <span>复盘状态</span>
        <select
          aria-label="按复盘状态筛选"
          value={reviewStatus}
          onChange={(event) => updateBrowseState({ reviewStatus: event.target.value as TradeLibraryBrowseState["reviewStatus"] })}
        >
          <option value="all">全部回合</option>
          <option value="pending">待复盘</option>
          <option value="completed">已复盘</option>
        </select>
      </label>
      {!showingFills && <label className="library-sort-control">
        <span>排序</span>
        <select
          aria-label="交易库排序"
          value={effectiveSort}
          onChange={(event) => updateSort(event.target.value as ReviewQueueSort)}
        >
          {REVIEW_QUEUE_SORT_OPTIONS.map(option => (
            <option value={option.value} key={option.value}>
              {option.value === "newest" ? "最近成交在前" : option.value === "oldest" ? "最早成交在前" : option.label}
            </option>
          ))}
        </select>
      </label>}
      <button type="button" ref={advancedFilterTriggerRef} data-library-focus="advanced" className="secondary-action" aria-haspopup="dialog" aria-label={advancedLabel} aria-describedby={sharedScope?.nature === "live" ? "library-close-range" : undefined} aria-expanded={!!filterDrawerOpen} onClick={() => {
        if (filterDrawerOpen) {
          setFilterDrawerOpen(false);
          return;
        }
        advancedFilterTriggerRef.current?.focus({ preventScroll: true });
        const show = () => {
          if (document.activeElement === advancedFilterTriggerRef.current) setFilterDrawerOpen(true);
        };
        if (directory) runAfterDirectory(show);
        else if (onRequireFullData) void onRequireFullData().then(show).catch(() => setQueueNotice("读取完整交易失败，请重试。"));
        else setFilterDrawerOpen(true);
      }}>
        {advancedLabel}
        {sharedScope?.nature === "live" && (
          <span id="library-close-range" className="library-close-range">
            {closeDateFrom || closeDateTo ? "平仓日期已筛选" : "平仓日期不限"}
          </span>
        )}
      </button>
      <button type="button" data-library-focus="reset" className="secondary-action" onClick={resetBrowseFilters}>
        重置筛选
      </button>
      {!statistics && <button type="button" data-library-focus="start-review" className="primary-action" onClick={startReview} disabled={!pendingCount}>
        开始复盘{pendingCount > 0 ? `（${pendingCount}）` : ""}
      </button>}
      </div>
      {filterDrawer}
      {allSharedAccountsSelected && <p className="library-all-accounts-summary">全部{sharedScope?.nature === "live" ? "实盘" : sharedScope?.nature === "simulation" ? "模拟盘" : ""}账户</p>}
      <AppliedFilterChips chips={appliedFilterChips} onRemove={removeAdvancedFilter} />
      {isPerformanceSort(sort) && !performanceSortAvailability.allowed && <p role="status" className="review-queue-notice">绩效排序不可用：{performanceSortAvailability.reason ?? "请缩小范围"}。</p>}
      {queueNotice && <p role="status" className="review-queue-notice">{queueNotice}</p>}
    </>
  );
  const fxSnapshotLabel = roomFxSnapshot === undefined
    ? fxSnapshot
      ? `ECB 快照 · ${fxSnapshot.rateDate}${fxSnapshot.cacheStatus === "cached" ? " · 缓存" : ""}`
      : "独立 ECB 快照不可用；原币金额仍可查看"
    : roomFxSnapshot
      ? `共享 ${roomFxSnapshot.source} 快照 · ${roomFxSnapshot.asOf}${roomFxSnapshot.status === "complete" ? "" : " · 不完整"}`
      : "共享汇率快照不可用；原币金额仍可查看";
  const fxSnapshotDescription = roomFxSnapshot === undefined
    ? "此处使用 ECB 参考汇率统一展示，不代表各成交日的历史绩效汇率。数据页的中行汇率用于当前估值参考，两者独立更新。"
    : "此处沿用交易室共享汇率快照统一展示；来源与时间来自中行数据页，不代表各成交日的历史绩效汇率。";
  const fxRatesStrip = (
    <div className="library-fx-strip" aria-label={`交易库${reportCurrency === "original" ? "原币金额" : `${reportCurrency}折算`}`}>
      <div>
        <strong>{reportCurrency === "original" ? "原币金额" : `统计参考折算 · ${reportCurrency}`}</strong>
        <span>{roomFxUpdating ? "正在更新共享汇率" : reportCurrency === "original"
          ? `当前范围按原币显示，不合并不同币种${roomFxSnapshot === undefined ? "" : ` · ${fxSnapshotLabel}`}`
          : fxSnapshotLabel}</span>
        {roomFxUpdateFailed && <span>更新失败{roomFxSnapshot ? "，沿用上次有效汇率" : ""}</span>}
        {missingConversion && !roomFxUpdating && <span>汇率未齐，暂按原币分组显示</span>}
      </div>
      <details>
        <summary>折算用途与快照</summary>
        <p>{fxSnapshotDescription}</p>
        {roomFxSnapshot === undefined && <FxRatesControl onSnapshotChange={setFxSnapshot} />}
      </details>
    </div>
  );
  const performanceSummaryView = (
    <LibraryPerformanceSummaryView
      summary={performanceSummary}
      stockCount={stockCount}
      roundCount={roundCount}
      reviewedCount={reviewedCount}
      progressTotal={directory?.ordered.length ?? allStatusBrowseRows.length}
      groupLabels={performanceGroupLabels}
      reportCurrency={missingConversion && !roomFxUpdating ? "original" : requestedCurrency}
      pendingConversion={roomFxUpdating && missingConversion}
    />
  );
  const sharedScopeControl = sharedScope && onSharedScopeChange
    ? <LibraryScopeControls scope={sharedScope} accountOptions={directory?.accounts ?? sharedAccountOptions} simulationRunOptions={simulationRunOptions} onChange={patch => runAfterDirectory(() => {
        if (patch.nature === 'simulation' && onOpenSimulation) { onOpenSimulation(); return; }
        if (patch.nature && patch.nature !== sharedScope.nature) browseGeneration.current += 1;
        const nextPatch = withValidRun(patch);
        if (directory) committed.current.onSharedScopeChange?.(nextPatch);
        else onSharedScopeChange(nextPatch);
      })} />
    : null;
  const libraryViewTabs = (
    <div className="module-tabs" role="tablist" aria-label="交易库浏览视图" onKeyDown={handleBrowseTabKeyDown}>
      {hasFillTab && <button type="button" role="tab" data-mode="fills" aria-selected={activeTab === "fills"} onClick={() => updateBrowseMode("fills")}>列表</button>}
      <button type="button" role="tab" data-mode="stocks" aria-selected={activeTab === "stocks"} onClick={() => updateBrowseMode("stocks")}>按标的浏览</button>
      <button type="button" role="tab" data-mode="queue" aria-selected={activeTab === "queue"} onClick={() => updateBrowseMode("queue")}>按回合浏览</button>
      {sharedScope?.nature === "live" && <button type="button" role="tab" data-mode="statistics" aria-selected={activeTab === "statistics"} onClick={() => updateBrowseMode("statistics")}>统计</button>}
    </div>
  );
  const liveToolbar = sharedScope?.nature === "live" && !!sharedScopeControl;
  const scopeFields = <div role="group" aria-label="共享范围">{sharedScopeControl}</div>;
  const libraryHeader = (
    // The optional notice before the header differs between views. Keep the focused tab mounted.
    <div key="library-header" className="library-route-header" data-live-toolbar={liveToolbar || undefined}>
      <header role="banner" aria-label="交易库页面头部" className="library-route-title"><h1 tabIndex={-1}>交易库</h1></header>
      <div className={liveToolbar ? "library-route-tabs room-control-bar" : "library-route-tabs"} data-content-rail>
        {liveToolbar && scopeFields}
        {libraryViewTabs}
        {liveToolbar && globalSearch && <div className="room-search">{globalSearch}</div>}
        {liveToolbar && globalTools}
      </div>
      <div className="library-route-tools">
        {liveToolbar ? sourceBar : (
          <div className="library-route-context">
            {sourceBar}
            <div className="library-route-status">
              <span>浏览已导入交易并开始复盘</span>
              <strong>{stockCount} 个标的 · {roundCount} 个回合</strong>
              {globalTools}
            </div>
          </div>
        )}
        {!liveToolbar && <div className="library-route-scope">{scopeFields}{globalSearch}</div>}
        {hasImportedEntries && sharedBrowseControls}
      </div>
    </div>
  );
  const simulationScopeNotice = simulationScopeNeedsRun
    ? <p className="library-simulation-scope-notice" role="status">请选择模拟运行后查看交易库；不会合并多个模拟运行。</p>
    : null;
  const simulationMissingRunNotice = simulationScopeNeedsRun && simulationRunOptions.length === 0 && sharedSimulationHasMissingRun
    ? <p className="library-simulation-scope-notice" role="status">当前范围的模拟成交缺少可用的运行标识，无法按运行查看。请核对导入记录。</p>
    : null;
  const emptyBrowseAction = !hasImportedEntries
    ? onImport && <button type="button" data-library-focus="empty-import" className="primary-action" onClick={onImport}>去导入</button>
    : <button type="button" data-library-focus="empty-reset" className="secondary-action" onClick={resetBrowseFilters}>清除筛选</button>;
  const emptyLibraryState = (
    <div className="library-empty">
      <strong>{hasScopedEmptyState ? "当前范围没有可确认的实盘成交" : "还没有导入交易"}</strong>
      {hasScopedEmptyState && <span>可切换交易性质查看其他成交。</span>}
      {emptyBrowseAction}
    </div>
  );

  if (viewingStatistics) {
    return (
      <section ref={sectionRef} className="trade-library" aria-label="交易库" onFocusCapture={captureFocus}>
        {libraryHeader}
        {fxRatesStrip}
        <div className="library-statistics-view">
          {statisticsReport ? <StatisticsPanel report={statisticsReport} searching={!!query.trim()}
            onSelect={selection => updateBrowseState({ statistics: selection })}
            onOpen={(member, button) => {
              if (!member.instrumentId) return;
              button.focus();
              openFilteredReview(member.instrumentId, member.id, [member.id]);
            }} /> : <p role="status">正在读取统计参考汇率…</p>}
        </div>
      </section>
    );
  }

  if (!hasImportedEntries) {
    const emptyScopeNotice = sharedScopeControl && simulationScopeNeedsRun
      ? (simulationRunOptions.length > 0 ? simulationScopeNotice : simulationMissingRunNotice)
      : null;
    return (
      <section ref={sectionRef} className="trade-library" aria-label="交易库" onFocusCapture={captureFocus}>
        {libraryHeader}
        {emptyScopeNotice ?? emptyLibraryState}
      </section>
    );
  }

  if (selectedEntry && selectedEpisode) {
    const { episode, metrics } = selectedEpisode;
    const candles = candlesByInstrument[selectedEntry.instrument.id] ?? [];
    const chartCandles = aggregateCandles(
      candles.map(dailyRecordToChartCandle),
      timeframe === "1W" ? "1W" : "1D",
    );
    const cursor =
      chartCandles.at(-1)?.time ??
      episode.endedAt ??
      episode.startedAt;
    const selectedIndex = selectedEntry.episodes.findIndex(
      (item) => item.episode.id === episode.id,
    );
    const selectedNumber = selectedEntry.episodeCount - selectedIndex;
    const waitingForDetailFx = roomFxUpdating && requestedCurrency !== "original" &&
      selectedEntry.instrument.currency !== performanceTargetCurrency;
    const detailOriginal = requestedCurrency === "original" || waitingForDetailFx;
    const detailPnlCurrency = detailOriginal
      ? selectedEntry.instrument.currency
      : performanceTargetCurrency;
    const detailRate = detailOriginal
      ? new Decimal(1)
      : fxConversion(selectedEntry.instrument.currency, performanceTargetCurrency, effectiveFxSnapshot ?? undefined).rate;
    let detailPnl: string | null = null;
    if (metrics.pnlAvailable !== false && metrics.netPnl !== null && detailRate) {
      try {
        const value = new Decimal(metrics.netPnl);
        if (value.isFinite()) detailPnl = value.times(detailRate).toString();
      } catch {
        // Invalid amounts are unavailable, never treated as zero.
      }
    }

    return (
      <section className="trade-library trade-library-detail" aria-label="交易库">
        <header className="library-detail-header">
          <button
            className="library-back"
            aria-label="返回股票库"
            onClick={() => {
              updateBrowseState({
                selectedInstrumentId: null,
                selectedEpisodeId: null,
              });
            }}
          >
            <ArrowLeft size={15} />
            返回股票库
          </button>
          <div>
            <span className="eyebrow">
              股票交易库 · {natureLabel(selectedEntry.tradeNature)}
            </span>
            <h1>
              {selectedEntry.instrument.name}（
              {selectedEntry.instrument.symbol}）
            </h1>
            <p>
              {selectedEntry.tradingLabel} · {episode.accountLabel} · 当前回合 {episode.executions.length} 笔成交
            </p>
          </div>
          {onInspectData && <button className="stock-data-entry" onClick={() => onInspectData(selectedEntry.instrument.id, selectedEpisode.episode.accountId)}>检查/修复数据</button>}
          {onRefreshMarketData && <div className="library-market-actions">
            <button type="button" className="secondary-action" aria-label="更新当前股票行情" disabled={pendingDaily || marketDataStatuses[selectedEntry.instrument.id] === "syncing"} onClick={() => onRefreshMarketData(selectedEntry.instrument.id)}><RefreshCw size={16} />{marketDataStatuses[selectedEntry.instrument.id] === "syncing" ? "正在更新…" : "更新行情"}</button>
            <span role="status">{marketDataStatusLabel(marketDataStatuses[selectedEntry.instrument.id] ?? "not-requested")}</span>
          </div>}
          <button
            className="library-open-review"
            onClick={() =>
              openFilteredReview(selectedEntry.instrument.id, episode.id, queueRows.map(row => row.item.episode.id))
            }
          >
            <BookOpenCheck size={15} />
            打开统一工作台
          </button>
        </header>

        <div className="library-detail-layout">
          <aside className="library-episode-rail" aria-label="交易回合列表">
            <div className="library-episode-heading">
              <span>交易回合</span>
              <b>最近优先</b>
            </div>
            {selectedEntry.episodes.filter(item => detailIds.has(item.episode.id)).map((item) => {
              const chronologicalNumber =
                selectedEntry.episodeCount - selectedEntry.episodes.indexOf(item);
              const active = item.episode.id === episode.id;
              return (
                <button
                  key={item.episode.id}
                  className={`library-episode-card ${active ? "active" : ""}`}
                  aria-label={episodeLabel(item, chronologicalNumber)}
                  onClick={() =>
                    updateBrowseState({ selectedEpisodeId: item.episode.id })
                  }
                >
                  <div>
                    <strong>第 {chronologicalNumber} 次交易</strong>
                    <span
                      className={`library-position-chip ${item.episode.status}`}
                    >
                      {episodePositionLabel(item.episode)}
                    </span>
                  </div>
                  <p>
                    {formatMarketTradingDate(episodeOpeningDate(item.episode), item.episode.instrument.market)}—
                    {item.episode.status === "closed"
                      ? formatMarketTradingDate(episodeClosingDate(item.episode), item.episode.instrument.market)
                      : "至今"}
                  </p>
                  <span className="library-review-status">
                    {item.reviewStatus === "completed"
                      ? "已复盘"
                      : "待复盘"}
                  </span>
                  <div>
                    <span>
                      {item.episode.directionKnown === false || item.episode.accuracy?.reasons.includes("ambiguous-opening") ? "方向待核对" : item.episode.direction === "long" ? "多头" : "空头"} ·{" "}
                      {item.metrics.buyCount} 买 / {item.metrics.sellCount} 卖
                    </span>
                    <b className={libraryMoneyClass(item.metrics.netPnl)}>
                      {money(
                        item.metrics.netPnl,
                        selectedEntry.instrument.currency,
                      )}
                    </b>
                  </div>
                </button>
              );
            })}
          </aside>

          <div className="library-episode-content">
            <div className="library-episode-summary">
              <div>
                <span className="eyebrow">当前回合</span>
                <h2>第 {selectedNumber} 次交易</h2>
                <p>
                  {episode.accountLabel} ·{" "}
                  {episode.directionKnown === false || episode.accuracy?.reasons.includes("ambiguous-opening") ? "方向待核对" : episode.direction === "long" ? "多头" : "空头"} ·{" "}
                  {episodePositionLabel(episode)}
                </p>
              </div>
              <div className="library-timeframes" aria-label="交易库K线周期">
                <button
                  className={timeframe === "1D" ? "active" : ""}
                  onClick={() => onTimeframeChange("1D")}
                >
                  1D
                </button>
                <button
                  className={timeframe === "1W" ? "active" : ""}
                  onClick={() => onTimeframeChange("1W")}
                >
                  1W
                </button>
              </div>
            </div>

            <div className="library-metric-grid">
              <div>
                <span>净盈亏</span>
                <strong className={libraryMoneyClass(detailPnl)}>
                  {money(detailPnl, detailPnlCurrency)}
                </strong>
                {waitingForDetailFx && detailPnl !== null && <small>正在更新共享汇率</small>}
                {!detailOriginal && <small>原币 {money(metrics.netPnl, selectedEntry.instrument.currency)}</small>}
              </div>
              <div>
                <span>收益率</span>
                <strong>
                  {metrics.returnPercent === null
                    ? "数据待补齐"
                    : `${Number(metrics.returnPercent).toFixed(2)}%`}
                </strong>
              </div>
              <div>
                <span>成交</span>
                <strong>
                  {metrics.buyCount} 买 / {metrics.sellCount} 卖
                </strong>
              </div>
              <div>
                <span>费用</span>
                <strong>{episode.executions.some(e => e.source.feeStatus === "unknown") ? "待核对" : feeCurrency(episode.executions) ? `${metrics.fees} ${feeCurrency(episode.executions)}` : "币种待核对"}</strong>
              </div>
              <div>
                <span>R 倍数</span>
                <strong>
                  {selectedEpisode.rMultiple === null
                    ? "—"
                    : `${selectedEpisode.rMultiple}R`}
                </strong>
              </div>
            </div>

            {pendingDaily ? (
              <div className="library-chart-empty" role="status">正在读取本地行情…</div>
            ) : chartCandles.length > 0 ? (
              <div className="library-chart">
                <div className="library-chart-meta">
                  <BarChart3 size={14} />
                  <span>
                    {timeframe === "1W" ? "周线" : "日线"} · 本地缓存 · 买卖点
                  </span>
                </div>
                <LibraryInlineChart
                  episodeId={episode.id}
                  viewportKey={`${episode.id}:${timeframe}:${chartCandles[0]?.time ?? ""}:${chartCandles.at(-1)?.time ?? ""}`}
                  focusRange={{start:episode.startedAt,end:episode.endedAt}}
                  candles={chartCandles}
                  executions={episode.executions}
                  cursor={cursor}
                  currency={selectedEntry.instrument.currency}
                  averageCost={0}
                  drawings={[]}
                  activeTool="cursor"
                  selectedDrawingId={null}
                  plannedRiskAmount={undefined}
                  settings={{
                    version: 1,
                    showGrid: true,
                    showVolume: true,
                    showExecutions: true,
                    showAverageCost: true,
                    colorScheme: "teal-red",
                  }}
                  onSelectDrawing={() => undefined}
                  onCommand={() => undefined}
                />
              </div>
            ) : (
              <div className="library-chart-empty">
                <Database size={20} />
                <strong>{dailyReadStatuses?.[selectedEntry.instrument.id] === "storage-error" ? "日线读取失败" : "本地尚无行情"}</strong>
                <span>使用上方“更新行情”补齐这只股票的数据。</span>
              </div>
            )}


            {directory && !pendingDaily && onRequireFullData ? (
              <ReviewReadBoundary key={episode.id} read={onRequireFullData} />
            ) : reviewsHydrated && !pendingDaily ? (
              <EpisodeReviewEditor
                key={episode.id}
                episodeId={episode.id}
                instrumentId={selectedEntry.instrument.id}
                netPnl={metrics.netPnl}
                record={selectedEpisode.review}
                onSave={async record => {
                  await onSaveReview(record);
                  if (!record.review.completed && !record.review.deferredReason) processedIds.current.delete(record.episodeId);
                }}
                onComplete={directory ? () => stockActions.current.continueReview() : continueReview}
                {...reviewExtras?.(episode)}
              />
            ) : (
              <section
                className="episode-review-editor"
                aria-label="正在读取当前回合复盘"
                aria-live="polite"
              >
                正在读取本机复盘记录…
              </section>
            )}

            {episode.executions.some(execution => execution.source.sourceReport) && <section className="simulation-source-report" aria-label="模拟交易源报告">
              <h3>TradingView 源报告</h3>
              <p>报告字段仅作来源对照，不并入本地成交账本的计算。</p>
              {episode.executions.filter(execution => execution.source.sourceReport).map(execution => <details key={execution.id}>
                <summary>交易 {execution.source.sourceTradeId} · 报告净盈亏 {money(execution.source.sourceReport!.netPnl, selectedEntry.instrument.currency)}</summary>
                <dl><div><dt>报告收益率</dt><dd>{execution.source.sourceReport!.returnPercent}%</dd></div><div><dt>持仓 K 线</dt><dd>{execution.source.sourceReport!.durationBars}</dd></div></dl>
              </details>)}
            </section>}
            <details className="library-execution-details">
              <summary>成交明细 · 当前回合 {episode.executions.length} 笔</summary>
            <div className="library-execution-table">
              <div className="library-execution-head">
                <span>时间</span>
                <span>方向</span>
                <span>数量</span>
                <span>价格</span>
                <span>费用</span>
              </div>
              {episode.executions.map((execution) => (
                <div
                  className="library-execution-row"
                  data-testid="library-execution-row"
                  key={execution.id}
                >
                  <span>
                    <Clock3 size={12} />
                    {formatEpisodeExecutionDate(execution)}
                    {execution.source.sourceTimestampText && (
                      <small
                        title={`原始时间（${execution.source.sourceTimezone ?? "来源时区"}）`}
                      >
                        {execution.source.sourceTimestampText}
                      </small>
                    )}
                  </span>
                  <b
                    className={
                      execution.side === "buy" ? "positive" : "negative"
                    }
                  >
                    {execution.side === "buy" ? "买入" : "卖出"}
                  </b>
                  <span>{execution.quantity}</span>
                  <span>{execution.price}</span>
                  <span>{feeLabel(execution)}</span>
                </div>
              ))}
            </div>
            </details>


          </div>
        </div>
      </section>
    );
  }

  if (mode === "queue" && !selectionMissing) return (
    <section ref={sectionRef} className="trade-library" aria-label="交易库" onFocusCapture={captureFocus}>
      {libraryHeader}{simulationScopeNotice}{fxRatesStrip}{performanceSummaryView}
      <ReviewQueue
        entries={entries}
        rows={browseRows}
        sort={effectiveSort}
        onSort={updateSort}
        performanceSortAvailability={performanceSortAvailability}
        onOpen={openQueued}
        performanceByEpisode={performanceByEpisode}
        page={roundPage}
        onPageChange={page => updateBrowseState({ roundPage: page })}
        reportCurrency={reportCurrency}
      />
      {browseRows.length === 0 && emptyBrowseAction && <div className="library-empty-actions">{emptyBrowseAction}</div>}
    </section>
  );

  return (
    <section ref={sectionRef} className="trade-library" aria-label="交易库" onFocusCapture={captureFocus}>
      {selectionMissing && <p role="alert" className="navigation-notice">原股票或交易回合已变化，请重新选择。<button type="button" onClick={() => updateBrowseState({ selectedInstrumentId: null, selectedEpisodeId: null })}>重新选择</button></p>}
      {libraryHeader}
      {simulationScopeNotice}
      {!showingFills && fxRatesStrip}
      {!showingFills && performanceSummaryView}

      {showingFills && hasImportedEntries ? (
        <LiveFillList browse={browseState} update={updateBrowseState} activity={homeActivity}
          directory={directory} revision={directoryRevision} rows={browseRows}
          onFilteredEpisodeIds={onFilteredFillEpisodeIds}>
          <StockMarketContext.Provider value={stockMarket}>{stockList}</StockMarketContext.Provider>
        </LiveFillList>
      ) : stockCount === 0 ? (
        <div className="library-empty">
          <Database size={28} />
          <strong>
            {!hasImportedEntries ? "还没有导入交易" : "没有符合条件的股票"}
          </strong>
          <span>
            {!hasImportedEntries
              ? "使用下方“去导入”添加券商成交记录。"
              : "调整搜索词或筛选条件后再试。"}
          </span>
          {emptyBrowseAction}
        </div>
      ) : (
        <StockMarketContext.Provider value={stockMarket}>
          {stockList}
        </StockMarketContext.Provider>
      )}
    </section>
  );
}
