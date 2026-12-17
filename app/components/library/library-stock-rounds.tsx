"use client";

import { ChevronRight } from "lucide-react";
import { Fragment, type ReactNode, createContext, memo, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LiveDirectoryModel } from "../../lib/trades/live-directory-client";

import { tradingViewEpisodeBusinessScope, TRADINGVIEW_CANONICAL_ACCOUNT_LABEL } from "../../lib/trades/tradingview-account-identity";
import { holdingValuation, useCompletedClosingDates } from "./holding-valuation";
import { providerLabel } from "../../lib/market/provider-label";
import { formatMarketTradingDate } from "../../lib/market/trading-date";
import type { MarketDataSyncStatus } from "../../lib/market/sync-status";
import { instrumentPresentation } from "../../lib/instruments/instrument-presentation";
import { canonicalInstrumentId, canonicalInstrumentSymbol } from "../../lib/instruments/display-name";
import {
  reviewQueueBrokerTags,
  reviewState,
  type ReviewQueueItem,
  type ReviewQueueSort,
} from "../../lib/reviews/review-queue";
import {
  tradeEntryClosingTradingDate,
  tradeEntryOpeningTradingDate,
  tradeEpisodeClosingTradingDate,
  tradeEpisodeOpeningTradingDate,
  type TradeLibraryEntry,
} from "../../lib/trades/library";
import {
  summarizeLibraryPerformance,
  type LibraryFxSnapshot,
  type LibraryPerformanceSummary,
} from "../../lib/reviews/library-performance";
import { buildPendingClosingFacts } from "../../lib/reviews/trading-room-pending";
import type { RoomTargetCurrency } from "../../lib/reviews/trading-room-scope";
import { tradeNatureForReviewRow } from "./library-browse-state";
import { formatSimulationRunLabel } from "./library-filter-options";
import { libraryMoneyClass } from "./library-money";
import { episodePositionLabel } from "./episode-position";
import { StockExecutionLedger } from "./stock-execution-ledger";
import styles from "./library-stock-rounds.module.css";

export type TradeLibraryStockGroup = {
  entry: TradeLibraryEntry;
  rows: ReviewQueueItem[];
  allRows: ReviewQueueItem[];
};

export type LibraryStockRoundsProps = {
  groups: TradeLibraryStockGroup[];
  roundsOnly?: boolean;
  liveRoundNumbers?: ReadonlyMap<string, number>;
  directoryStocks?: LiveDirectoryModel["stocks"];
  onRequireStock?: (instrumentId: string) => Promise<void>;
  expandedStockIds: readonly string[];
  includeReviewedStockIds: readonly string[];
  reviewStatus: "pending" | "completed" | "all";
  marketDataLabels?: Record<string, string>;
  localizedMetadataFailures?: ReadonlySet<string>;
  marketDataStatuses: Record<string, MarketDataSyncStatus>;
  performanceByInstrument?: ReadonlyMap<string, LibraryPerformanceSummary>;
  performanceByEpisode?: ReadonlyMap<string, LibraryPerformanceSummary>;
  fxSnapshot?: LibraryFxSnapshot | null;
  sort?: ReviewQueueSort;
  onSort?: (sort: ReviewQueueSort) => void;
  performanceSortAvailability?: { allowed: boolean; reason: string | null };
  page?: number;
  onPageChange?: (page: number) => void;
  onToggleExpanded: (instrumentId: string) => void;
  onToggleIncludeReviewed: (instrumentId: string) => void;
  onOpenRound: (row: ReviewQueueItem, queueIds: string[]) => void;
  money: (value: string | null, currency: string) => string;
  natureLabel: (nature: TradeLibraryEntry["tradeNature"]) => string;
  marketDataStatusLabel: (status: MarketDataSyncStatus) => string;
  reviewTagLabel: (tagId: string) => string;
  reportCurrency?: "original" | RoomTargetCurrency;
};

type StockMarket = Pick<LibraryStockRoundsProps, "marketDataLabels" | "marketDataStatuses">;
export const StockMarketContext = createContext<StockMarket | null>(null);

function StockMarketLabel({ instrumentId, label, status, format }: {
  instrumentId: string;
  label?: string;
  status?: MarketDataSyncStatus;
  format: LibraryStockRoundsProps["marketDataStatusLabel"];
}) {
  const market = useContext(StockMarketContext);
  if (market) {
    label = market.marketDataLabels?.[instrumentId];
    status = market.marketDataStatuses[instrumentId];
  }
  return <small>{label ?? format(status ?? "not-requested")}</small>;
}

function runIdForRow(row: ReviewQueueItem) {
  return row.item.episode.simulationRunId ?? row.entry.simulationRunId ?? null;
}

function runLabel(rows: ReviewQueueItem[], runId: string | null) {
  if (rows.length > 0 && rows.every(row => tradingViewEpisodeBusinessScope(row.item.episode))) {
    return TRADINGVIEW_CANONICAL_ACCOUNT_LABEL;
  }
  if (!runId) return "实盘回合";
  const first = rows.find((row) => runIdForRow(row) === runId);
  const presentation = first ? instrumentPresentation(first.entry.instrument) : null;
  return `模拟运行 · ${formatSimulationRunLabel(runId, presentation ? {
    instrumentName: presentation.primaryName,
    symbol: first?.entry.instrument.symbol,
  } : undefined)}`;
}

const STOCK_MARKET_LABELS: Record<string, string> = {
  "CN-SH": "沪市",
  "CN-SZ": "深市",
  HK: "港股",
  US: "美股",
};

function stockMarketLabel(market: string) {
  return STOCK_MARKET_LABELS[market] ?? market;
}

function reviewLabel(row: ReviewQueueItem) {
  const state = reviewState(row.item);
  return state === "completed" ? "已复盘" : state === "deferred" ? "暂不复盘" : "待复盘";
}

function rowKey(row: ReviewQueueItem) {
  return `${row.entry.instrument.id}:${row.item.episode.id}`;
}

// Sources for one live instrument, before local filters. Legacy inferred-live
// and explicit live entries can coexist. Merge only a display copy in that case.
export function liveInstrumentRoundNumbers(sources: TradeLibraryEntry["episodes"][]) {
  const rows = sources.flat();
  if (sources.length > 1) {
    rows.sort(({ episode: a }, { episode: b }) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id));
  }
  return new Map(rows.map(({ episode }, index) => [episode.id, rows.length - index]));
}

// Use the immutable source order even when child rows are filtered or sorted.
function chronologicalEpisodeNumber(entry: TradeLibraryEntry, episodeId: string) {
  const index = entry.episodes.findIndex(item => item.episode.id === episodeId);
  return index >= 0 ? entry.episodes.length - index : 1;
}

function groupRoundRows(rows: ReviewQueueItem[]) {
  const grouped = new Map<string, ReviewQueueItem[]>();
  for (const row of rows) {
    const nature = tradeNatureForReviewRow(row);
    const key = nature === "simulation"
      ? `simulation:${runIdForRow(row) ?? "unknown"}`
      : nature === "unknown" ? "unknown" : "live";
    const existing = grouped.get(key);
    if (existing) existing.push(row);
    else grouped.set(key, [row]);
  }
  return [...grouped.entries()];
}

function displayPerformance(
  summary: LibraryPerformanceSummary | null | undefined,
  money: (value: string | null, currency: string) => string,
  reportCurrency: "original" | RoomTargetCurrency = "CNY",
) {
  const target = reportCurrency === "HKD" ? summary?.target : summary?.cny;
  const raw = summary?.rawCurrencyGroups.length === 1
    ? summary.rawCurrencyGroups[0]
    : null;
  const trustedRaw = raw && raw.netPnl !== null && raw.netPnlSampleCount > 0 ? raw : null;
  const rawCurrencies = summary ? [...new Set(summary.rawCurrencyGroups.map(group => group.currency))] : [];
  const currency = target?.currency ?? raw?.currency ?? (rawCurrencies.length === 1 ? rawCurrencies[0] : rawCurrencies.length > 1 ? "多币种" : reportCurrency === "HKD" ? "HKD" : "CNY");
  const rawPnlDetails = target?.reason === "multiple-scopes"
    ? []
    : (summary?.rawCurrencyGroups ?? [])
      .filter(group => group.netPnl !== null && group.netPnlSampleCount > 0 && (!target?.available || group.currency !== target.currency))
      .map(group => ({ currency: group.currency, value: money(group.netPnl, group.currency) }));
  const sampleByGroup = target?.reason === "multiple-scopes";
  if (reportCurrency !== "original" && target?.available && target.netPnl !== null) {
    return {
      pnl: money(target.netPnl, target.currency),
      pnlValue: target.netPnl,
      currency: target.currency,
      returnValue: target.weightedReturn,
      pnlSampleCount: target.netPnlSampleCount,
      returnSampleCount: target.returnSampleCount,
      cnyUnavailable: false,
      unavailableReason: null,
      rawPnlDetails,
      sampleByGroup: false,
      summaryPresent: true,
      reportCurrency,
    };
  }
  if (reportCurrency === "original" && trustedRaw) {
    return {
      pnl: money(trustedRaw.netPnl, trustedRaw.currency),
      pnlValue: trustedRaw.netPnl,
      currency: trustedRaw.currency,
      returnValue: trustedRaw.weightedReturn,
      pnlSampleCount: trustedRaw.netPnlSampleCount,
      returnSampleCount: trustedRaw.returnSampleCount,
      cnyUnavailable: false,
      unavailableReason: null,
      rawPnlDetails,
      sampleByGroup: false,
      summaryPresent: Boolean(summary),
      reportCurrency,
    };
  }
  if (trustedRaw && reportCurrency !== "original") {
    return {
      pnl: money(trustedRaw.netPnl, trustedRaw.currency),
      pnlValue: trustedRaw.netPnl,
      currency: trustedRaw.currency,
      returnValue: trustedRaw.weightedReturn,
      pnlSampleCount: trustedRaw.netPnlSampleCount,
      returnSampleCount: trustedRaw.returnSampleCount,
      cnyUnavailable: true,
      unavailableReason: target?.reason ?? null,
      rawPnlDetails,
      sampleByGroup: false,
      summaryPresent: Boolean(summary),
      reportCurrency,
    };
  }
  return {
    pnl: null,
    pnlValue: null,
    currency,
    returnValue: null,
    pnlSampleCount: target?.netPnlSampleCount ?? 0,
    returnSampleCount: target?.returnSampleCount ?? 0,
    cnyUnavailable: Boolean(summary && !target?.available),
    unavailableReason: target?.reason ?? null,
    rawPnlDetails,
    sampleByGroup: Boolean(sampleByGroup),
    summaryPresent: Boolean(summary),
    reportCurrency,
  };
}

function formatReturn(value: string | null, currency: string, cnyUnavailable: boolean, reportCurrency: "original" | RoomTargetCurrency) {
  if (value === null || !Number.isFinite(Number(value))) return "收益率暂不可用";
  return `${Number(value).toFixed(2)}%${cnyUnavailable ? ` · ${currency}原币` : ` · ${reportCurrency === "original" ? currency : reportCurrency}`}`;
}

function weightedReturnLabel(
  value: string | null,
  currency: string,
  cnyUnavailable: boolean,
  reportCurrency: "original" | RoomTargetCurrency,
) {
  const formatted = formatReturn(value, currency, cnyUnavailable, reportCurrency);
  return formatted === "收益率暂不可用"
    ? "加权收益率（按开仓金额）暂不可用"
    : `加权收益率（按开仓金额）：${formatted}`;
}

function Amount({ children }: { children: ReactNode }) {
  return <span className={styles.amountNoWrap}>{children}</span>;
}

function performanceStatusLabel(metrics: ReturnType<typeof displayPerformance>) {
  if (!metrics.summaryPresent) return "统计数据暂不可用";
  if (metrics.reportCurrency === "original" && !metrics.cnyUnavailable) return `${metrics.currency}原币已平仓净盈亏`;
  const targetLabel = metrics.reportCurrency === "CNY" ? "人民币" : metrics.reportCurrency;
  if (!metrics.cnyUnavailable) return `${targetLabel}已平仓净盈亏`;
  if (metrics.unavailableReason === "multiple-scopes") return "绩效按性质/模拟运行分组显示";
  if (metrics.unavailableReason === "missing-fx") {
    return `原币 ${metrics.currency} · ${targetLabel}暂无法折算`;
  }
  if (metrics.unavailableReason === "no-trusted-closed") return "暂无可信已平仓样本";
  if (metrics.unavailableReason === "empty") return "暂无可用已平仓样本";
  return `${targetLabel}暂无法折算`;
}

function sampleCoverageLabel(metrics: ReturnType<typeof displayPerformance>) {
  const prefix = metrics.sampleByGroup ? "各组" : "";
  return `${prefix}净盈亏样本 ${metrics.pnlSampleCount} · ${prefix}收益率样本 ${metrics.returnSampleCount}`;
}

function rawPnlDetailsLabel(metrics: ReturnType<typeof displayPerformance>): ReactNode | null {
  if ((metrics.cnyUnavailable && metrics.pnlValue !== null) || metrics.rawPnlDetails.length === 0) return null;
  return <>
    原币金额：
    {metrics.rawPnlDetails.map(({ currency, value }, index) => (
      <Fragment key={currency}>
        {index > 0 && " · "}
        <Amount>{currency} {value}</Amount>
      </Fragment>
    ))}
  </>;
}

function openValuesLabel(
  summary: LibraryPerformanceSummary | null | undefined,
  money: (value: string | null, currency: string) => string,
): ReactNode | null {
  const open = summary?.open;
  if (!open || open.count === 0) return null;
  if (open.groups.length === 0) return "浮盈亏不可用";
  return <>{open.groups.map((group, index) => {
    const value = group.unrealizedPnl === null ? "不可用" : money(group.unrealizedPnl, group.currency);
    return <Fragment key={group.currency}>
      {index > 0 && " · "}
      {group.currency}浮盈亏 <Amount>{value}</Amount>
      {group.unavailable > 0 ? `（${group.unavailable} 个不可用）` : ""}
    </Fragment>;
  })}</>;
}

function openSummaryLabel(
  summary: LibraryPerformanceSummary | null | undefined,
  money: (value: string | null, currency: string) => string,
  holdingPending = false,
): ReactNode | null {
  const open = summary?.open;
  if (!open || open.count === 0) return null;
  const values = openValuesLabel(summary, money);
  return <>{holdingPending ? `未平仓 ${open.count} 个回合 · 持仓待核对` : `持仓中 ${open.count} 个回合`}{values && <> · {values}</>}</>;
}

function sortButtonLabel(
  label: string,
  sort: ReviewQueueSort,
  high: ReviewQueueSort,
  low: ReviewQueueSort,
) {
  if (sort === high) return `${label}，当前降序，点击切换升序`;
  if (sort === low) return `${label}，当前升序，点击切换降序`;
  return `${label}，点击按降序排序`;
}

export function buildTradeLibraryStockGroups(
  rows: ReviewQueueItem[],
  allRows: ReviewQueueItem[],
  stocks: TradeLibraryEntry[],
): TradeLibraryStockGroup[] {
  const rowsByInstrument = new Map<string, ReviewQueueItem[]>();
  const allRowsByInstrument = new Map<string, ReviewQueueItem[]>();
  for (const row of rows) {
    const existing = rowsByInstrument.get(row.entry.instrument.id);
    if (existing) existing.push(row);
    else rowsByInstrument.set(row.entry.instrument.id, [row]);
  }
  for (const row of allRows) {
    const existing = allRowsByInstrument.get(row.entry.instrument.id);
    if (existing) existing.push(row);
    else allRowsByInstrument.set(row.entry.instrument.id, [row]);
  }
  return stocks.map((entry) => ({
    entry,
    rows: rowsByInstrument.get(entry.instrument.id) ?? [],
    allRows: allRowsByInstrument.get(entry.instrument.id) ?? [],
  }));
}

// Only an expanded, visible stock asks for its source-backed rounds. A response
// can resolve before React has committed them, so the rows own readiness.
function ExpandedStock({ instrumentId, indexed, ready, load, children }: {
  indexed: boolean;
  ready: boolean;
  children: ReactNode;
  instrumentId: string;
  load: LibraryStockRoundsProps["onRequireStock"];
}) {
  const latest = useRef(load);
  useLayoutEffect(() => { latest.current = load; }, [load]);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    if (!indexed) return;
    let active = true;
    const request = async () => {
      try {
        if (!latest.current) throw Error("缺少回合读取入口");
        await latest.current(instrumentId);
        if (active) setConfirmed(true);
      } catch {
        if (active) setFailed(true);
      }
    };
    void request();
    return () => { active = false; };
  }, [instrumentId, indexed, attempt]);
  if (!indexed || (ready && confirmed)) return children;
  return failed
    ? <div role="alert">交易回合读取失败。<button type="button" onClick={() => {
        setFailed(false);
        setAttempt(value => value + 1);
      }}>重试</button></div>
    : <div role="status">正在读取交易回合…</div>;
}

function shortColumns(entry: LiveDirectoryModel["stocks"][number], name: string) {
  return entry.tradeNature === "live"
    && /^(?:CN-SH|CN-SZ|US|HK)$/.test(entry.instrument.market)
    && /^[\p{Unified_Ideograph}A-Za-z0-9]{1,8}$/u.test(name)
    && /^[A-Za-z0-9]{1,6}$/.test(entry.instrument.symbol)
    && !entry.confirmedTagIds.length && entry.cumulativeR === null
    && entry.accountCount < 100 && entry.tradeCount < 10000 && entry.episodeCount < 1000;
}

type StockRowProps = Pick<LibraryStockRoundsProps,
  "onToggleExpanded" | "money" | "natureLabel" | "marketDataStatusLabel" | "reviewTagLabel"
> & {
  entry: TradeLibraryEntry | LiveDirectoryModel["stocks"][number];
  allRows: ReviewQueueItem[];
  expanded: boolean;
  roundsId: string;
  position: number;
  reviewedCount: number;
  metadataFailed: boolean;
  stockPerformance?: LibraryPerformanceSummary;
  reportCurrency: NonNullable<LibraryStockRoundsProps["reportCurrency"]>;
  closingDates: ReturnType<typeof useCompletedClosingDates>;
  marketLabel?: string;
  marketStatus?: MarketDataSyncStatus;
};

function shallowEqual<T extends object>(a: T, b: T) {
  if (a === b) return true;
  const keys = Object.keys(a) as (keyof T)[];
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && Object.is(a[key], b[key]));
}

// Only reuse the summary. Expanded rounds always read the current queue and callbacks.
const StockRow = memo(function StockRow({
  entry, allRows, expanded, roundsId, position, reviewedCount, metadataFailed,
  stockPerformance, reportCurrency, closingDates, marketLabel, marketStatus,
  onToggleExpanded, money, natureLabel, marketDataStatusLabel, reviewTagLabel,
}: StockRowProps) {
  const instrumentId = entry.instrument.id;
  const presentation = instrumentPresentation(entry.instrument);
  const showNameFailure = metadataFailed && !presentation.hasChineseName;
  const isCodeFallback = canonicalInstrumentSymbol(entry.instrument.name, entry.instrument.market)
    === canonicalInstrumentSymbol(entry.instrument.symbol, entry.instrument.market);
  const nameNoticeId = showNameFailure
    ? `metadata-name-notice-${canonicalInstrumentId(entry.instrument.symbol, entry.instrument.market).replace(/[^a-zA-Z0-9_-]/g, "-")}`
    : undefined;
  const stockMetrics = displayPerformance(stockPerformance, money, reportCurrency);
  const indexed = "firstDay" in entry;
  const holdingPending = indexed
    ? entry.holdingPending
    : entry.episodes.some(({ episode }) => episode.status === "open" && episode.directionKnown === false);
  const stockOpenLabel = openSummaryLabel(stockPerformance, money, holdingPending);
  const valuation = stockPerformance?.open.count ? holdingValuation(stockPerformance.open.groups, closingDates) : null;
  const stockRawPnlDetails = rawPnlDetailsLabel(stockMetrics);
  const hasMultipleNatures = !indexed && new Set(allRows.map(tradeNatureForReviewRow)).size > 1;
  const simulationRunCount = indexed ? 0 : new Set(allRows
    .filter(row => tradeNatureForReviewRow(row) === "simulation")
    .map(runIdForRow)
    .filter((runId): runId is string => Boolean(runId))).size;
  const firstDay = indexed ? entry.firstDay : tradeEntryOpeningTradingDate(entry);
  const lastDay = indexed ? entry.lastDay : tradeEntryClosingTradingDate(entry);
  const notes = indexed ? entry.notes : [...new Set(entry.episodes.flatMap(item => item.valuationNote ? [item.valuationNote] : []))];
  const short = indexed && !expanded && position >= 2 && shortColumns(entry, presentation.primaryName);
  const prefix = (
    <>
      <span className="library-stock-identity">
        <b>{entry.instrument.market}</b>
        <span>
          <strong>{presentation.primaryName}</strong>
          <small>{entry.instrument.symbol}</small>
        </span>
        <em className={`trade-nature-badge ${hasMultipleNatures ? "unknown" : entry.tradeNature ?? "unknown"}`}>
          {hasMultipleNatures ? "多种性质" : natureLabel(entry.tradeNature)}
        </em>
      </span>
      <span className="library-stock-meta">
        <span>{entry.accountCount} 个账户 · {entry.tradeCount} 笔成交 · {entry.episodeCount} 个回合</span>
        <small>
          {entry.cumulativeR === null ? "累计 R —" : `累计 ${entry.cumulativeR}R`} · {entry.confirmedTagIds.length === 0 ? "标签待确认" : entry.confirmedTagIds.map(reviewTagLabel).join("、")}
        </small>
        <small>复盘进度 {reviewedCount}/{indexed ? entry.episodeCount : allRows.length || entry.episodeCount}</small>
        {simulationRunCount > 1 && <small>{simulationRunCount} 个模拟运行 · 展开查看</small>}
        <small>{sampleCoverageLabel(stockMetrics)}</small>
        {notes.map(note => <small key={note}>{note}</small>)}
      </span>
      <span>{formatMarketTradingDate(firstDay, entry.instrument.market)}—{formatMarketTradingDate(lastDay, entry.instrument.market)}</span>
    </>
  );
  return (
    <div className={styles.stockRowShell}>
      <button
        className="library-stock-row"
        data-library-focus={`stock:${instrumentId}`}
        aria-controls={roundsId}
        aria-describedby={[showNameFailure && nameNoticeId, valuation?.warning && `${roundsId}-warning`, valuation && `${roundsId}-valuation`].filter(Boolean).join(" ") || undefined}
        aria-expanded={expanded}
        aria-label={`${expanded ? "收起" : "展开"}${presentation.primaryName}交易回合（${stockMarketLabel(entry.instrument.market)}，${entry.instrument.symbol}）`}
        onClick={() => onToggleExpanded(instrumentId)}
        type="button"
      >
        {short ? <span className="readingPrefix">{prefix}</span> : prefix}
        <span className="library-stock-status">
          <b className={entry.status}>{episodePositionLabel({ status: entry.status, directionKnown: holdingPending ? false : undefined })}</b>
          {valuation?.warning && <small id={`${roundsId}-warning`} className={styles.quoteWarning}>{valuation.warning}</small>}
          <StockMarketLabel instrumentId={instrumentId} label={marketLabel} status={marketStatus} format={marketDataStatusLabel} />
        </span>
        <span className="library-stock-pnl" data-valued={valuation ? true : undefined} id={valuation ? `${roundsId}-valuation` : undefined}>
          <strong className={libraryMoneyClass(stockMetrics.pnlValue)}>
            <Amount>{stockMetrics.pnl ?? "已平仓净盈亏暂不可用"}</Amount>
          </strong>
          <small>{performanceStatusLabel(stockMetrics)}</small>
          <small>{weightedReturnLabel(stockMetrics.returnValue, stockMetrics.currency, stockMetrics.cnyUnavailable, reportCurrency)}</small>
          {stockRawPnlDetails && <small>{stockRawPnlDetails}</small>}
          {valuation && <small className={valuation.warning ? styles.quoteWarning : undefined}>{valuation.label}</small>}
          {stockOpenLabel && <small>{stockOpenLabel}</small>}
        </span>
        <ChevronRight size={16} />
      </button>
      {showNameFailure && <p id={nameNoticeId} className={styles.metadataNameNotice}
        data-short-code={isCodeFallback && presentation.primaryName.length <= 8 || undefined}
        role="status" aria-atomic="true">
        {isCodeFallback ? "证券名称暂未解析，当前显示代码。" : "中文名称暂未解析，当前显示原始名称。"}
      </p>}
    </div>
  );
}, ({ entry, allRows, ...props }, { entry: nextEntry, allRows: nextRows, ...nextProps }) =>
  shallowEqual(props, nextProps) && shallowEqual(entry, nextEntry) &&
  (allRows === nextRows || (allRows.length === nextRows.length && allRows.every((row, i) => row === nextRows[i]))));

export function LibraryStockRounds({
  groups,
  liveRoundNumbers,
  directoryStocks,
  roundsOnly,
  onRequireStock,
  expandedStockIds,
  includeReviewedStockIds,
  reviewStatus,
  localizedMetadataFailures,
  performanceByInstrument,
  performanceByEpisode,
  fxSnapshot,
  reportCurrency = "CNY",
  sort = "newest",
  onSort,
  performanceSortAvailability = { allowed: true, reason: null },
  page = 1,
  onPageChange,
  onToggleExpanded,
  onToggleIncludeReviewed,
  onOpenRound,
  money,
  natureLabel,
  marketDataStatusLabel,
  reviewTagLabel,
  ...market
}: LibraryStockRoundsProps) {
  const closingDates = useCompletedClosingDates();
  const toggleSort = (high: ReviewQueueSort, low: ReviewQueueSort) => {
    onSort?.(sort === high ? low : high);
  };
  const performanceSortDisabled = !performanceSortAvailability.allowed;
  const pageSize = 100;
  const totalGroups = directoryStocks?.length ?? groups.length;
  const requestedPage = Number.isInteger(page) && page > 0 ? page : 1;
  const totalPages = Math.max(1, Math.ceil(totalGroups / pageSize));
  const currentPage = Math.min(requestedPage, totalPages);
  const start = (currentPage - 1) * pageSize;
  const details = directoryStocks && groups.length
    ? new Map(groups.map(group => [group.entry.instrument.id, group]))
    : undefined;
  const visibleGroups = directoryStocks
    ? directoryStocks.slice(start, start + pageSize).map(entry => {
        const group = details?.get(entry.instrument.id);
        return { entry, rows: group?.rows ?? [], allRows: group?.allRows ?? [] };
      })
    : groups.slice(start, start + pageSize);
  const visibleStart = totalGroups === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const visibleEnd = Math.min(currentPage * pageSize, totalGroups);

  useEffect(() => {
    if (onPageChange && requestedPage !== currentPage) onPageChange(currentPage);
  }, [currentPage, onPageChange, requestedPage]);

  return (
    <div className={roundsOnly ? undefined : "library-stock-list"}>
      {!roundsOnly && <>
      <div className={`${styles.stockHeader} library-stock-head`} role="group" aria-label="股票列表排序">
        <span>股票</span>
        <span>账户 / 成交 / 回合</span>
        <span className={styles.sortHeaderCell}>
          <button
            type="button"
            aria-label={sortButtonLabel("最近成交", sort, "newest", "oldest")}
            aria-pressed={sort === "newest" || sort === "oldest"}
            onClick={() => toggleSort("newest", "oldest")}
          >
            最近成交{sort === "newest" ? " ↓" : sort === "oldest" ? " ↑" : ""}
          </button>
        </span>
        <span>状态</span>
        <span className={`${styles.sortHeaderCell} ${styles.amountSort}`}>
          <button
            type="button"
            aria-label={sortButtonLabel("收益率", sort, "return-high", "return-low")}
            aria-pressed={sort === "return-high" || sort === "return-low"}
            disabled={performanceSortDisabled}
            title={performanceSortDisabled ? performanceSortAvailability.reason ?? "绩效排序不可用" : undefined}
            onClick={() => toggleSort("return-high", "return-low")}
          >
            {sort === "return-high" ? "↓ " : sort === "return-low" ? "↑ " : ""}收益率
          </button>
          <button
            type="button"
            aria-label={sortButtonLabel("净盈亏", sort, "net-profit", "net-loss")}
            aria-pressed={sort === "net-profit" || sort === "net-loss"}
            disabled={performanceSortDisabled}
            title={performanceSortDisabled ? performanceSortAvailability.reason ?? "绩效排序不可用" : undefined}
            onClick={() => toggleSort("net-profit", "net-loss")}
          >
            {sort === "net-profit" ? "↓ " : sort === "net-loss" ? "↑ " : ""}净盈亏
          </button>
        </span>
        <span />
      </div>
      {performanceSortDisabled && <p className={styles.sortNotice} role="status">绩效排序不可用：{performanceSortAvailability.reason ?? "请缩小范围"}。</p>}
      {totalGroups > 0 && <nav className={styles.pagination} aria-label="股票列表分页">
        <span>显示 {visibleStart}-{visibleEnd}/{totalGroups}</span>
        <button type="button" disabled={currentPage <= 1} onClick={() => onPageChange?.(currentPage - 1)}>上一页</button>
        <span aria-label={`第${currentPage}页，共${totalPages}页`}>{currentPage}/{totalPages}</span>
        <button type="button" disabled={currentPage >= totalPages} onClick={() => onPageChange?.(currentPage + 1)}>下一页</button>
      </nav>}
      </>}
      {visibleGroups.map(({ entry, rows, allRows }, position) => {
        const instrumentId = entry.instrument.id;
        const expanded = expandedStockIds.includes(instrumentId);
        const expandedName = expanded ? instrumentPresentation(entry.instrument).primaryName : undefined;
        const includeReviewed = includeReviewedStockIds.includes(instrumentId);
        const displayedRows = includeReviewed && reviewStatus !== "all" ? allRows : rows;
        const indexed = "firstDay" in entry;
        const pendingCount = expanded ? allRows.filter((row) => reviewState(row.item) === "pending").length : 0;
        const reviewedCount = indexed ? entry.reviewedCount : allRows.filter((row) => reviewState(row.item) === "completed").length;
        const roundsId = `stock-rounds-${instrumentId.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
        return (
          <div className={styles.stockGroup} key={instrumentId}>
            {!roundsOnly && <StockRow
              entry={entry} allRows={allRows} expanded={expanded} roundsId={roundsId}
              position={position} reviewedCount={reviewedCount}
              metadataFailed={localizedMetadataFailures?.has(canonicalInstrumentId(entry.instrument.symbol, entry.instrument.market)) ?? false}
              stockPerformance={performanceByInstrument?.get(instrumentId)}
              reportCurrency={reportCurrency} closingDates={closingDates}
              marketLabel={market.marketDataLabels?.[instrumentId]} marketStatus={market.marketDataStatuses[instrumentId]}
              onToggleExpanded={onToggleExpanded} money={money} natureLabel={natureLabel}
              marketDataStatusLabel={marketDataStatusLabel} reviewTagLabel={reviewTagLabel}
            />}
            {expanded && <section id={roundsId} className={styles.roundPanel} aria-label={`${expandedName}交易回合`}>
              <ExpandedStock instrumentId={instrumentId} load={onRequireStock} indexed={indexed} ready={rows.length === entry.episodeCount}>
              <header className={styles.roundHeader}>
                <div>
                  <strong>{expandedName} · 交易回合</strong>
                  <span>{pendingCount} 待复盘 · {reviewedCount} 已复盘 · {allRows.length} 个匹配回合</span>
                </div>
                {reviewStatus !== "all" && allRows.length > rows.length && <button type="button" data-library-focus={`stock-include-reviewed:${instrumentId}`} onClick={() => onToggleIncludeReviewed(instrumentId)}>
                  {includeReviewed ? "收起已复盘回合" : "包含已复盘回合"}
                </button>}
                {includeReviewed && <small className={styles.localScopeNotice}>仅此标的范围；全局统计与开始复盘不变。</small>}
              </header>
              {!roundsOnly && entry.tradeNature === "live" && <StockExecutionLedger rows={displayedRows} />}
              {groupRoundRows(displayedRows).map(([runGroupId, runRows]) => {
                const runSummary = summarizeLibraryPerformance(runRows, fxSnapshot ?? undefined, reportCurrency === "HKD" ? "HKD" : "CNY");
                const runMetrics = displayPerformance(runSummary, money, reportCurrency);
                const runRawPnlDetails = rawPnlDetailsLabel(runMetrics);
                const runLabelText = runGroupId === "live"
                  ? "实盘回合"
                  : runGroupId === "unknown"
                    ? "来源未知回合"
                    : runLabel(runRows, runGroupId.slice("simulation:".length));
                return (
                <div className={styles.runGroup} key={runGroupId}>
                  <div className={styles.runGroupHeader}>
                    <h3>{runLabelText}</h3>
                    <div className={styles.runGroupMetrics}>
                      <strong className={libraryMoneyClass(runMetrics.pnlValue)}><Amount>{runMetrics.pnl ?? "已平仓净盈亏暂不可用"}</Amount></strong>
                      <small>{performanceStatusLabel(runMetrics)}</small>
                      <small>{sampleCoverageLabel(runMetrics)} · {weightedReturnLabel(runMetrics.returnValue, runMetrics.currency, runMetrics.cnyUnavailable, reportCurrency)}</small>
                      {runRawPnlDetails && <small>{runRawPnlDetails}</small>}
                    </div>
                  </div>
                  {runRows.map((row) => {
                    const episode = row.item.episode;
                    const childPresentation = instrumentPresentation(row.entry.instrument);
                    const brokerLabels = reviewQueueBrokerTags(row).map((tag) => tag.label).join("、");
                    const roundPerformance = performanceByEpisode?.get(episode.id);
                    const roundMetrics = displayPerformance(roundPerformance, money, reportCurrency);
                    const positionLabel = episodePositionLabel(episode);
                    const roundOpenLabel = openValuesLabel(roundPerformance, money);
                    const mark = roundPerformance?.open.count ? holdingValuation(roundPerformance.open.groups, closingDates) : null;
                    const closingFacts = buildPendingClosingFacts(episode);
                    const quantityLabel = closingFacts.quantity ? `平仓数量 ${closingFacts.quantity}`
                      : episode.status === "open" && closingFacts.reason === "closing-fill-unavailable" ? "尚无平仓成交"
                      : "配对数量待核对";
                    const locallyIncludedExtra = includeReviewed && reviewStatus !== "all" &&
                      !rows.some(candidate => candidate.item.episode.id === episode.id);
                    // The filtered outer aggregate must not renumber a child.
                    const ordinal = liveRoundNumbers?.get(episode.id) ?? chronologicalEpisodeNumber(row.entry, episode.id);
                    const valuationId = mark ? `${roundsId}-valuation-${ordinal}` : undefined;
                    return (
                      <div className={styles.roundRowShell} key={rowKey(row)}>
                        <button
                          type="button"
                          className={styles.roundRow}
                          aria-describedby={valuationId}
                          data-library-focus={`stock-round:${episode.id}`}
                          aria-label={`打开${childPresentation.primaryName}第${ordinal}次交易 ${episode.accountLabel}`}
                          onClick={() => onOpenRound(row, displayedRows.map((candidate) => candidate.item.episode.id))}
                        >
                          <span><strong>第 {ordinal} 次交易</strong><small>{episode.accountLabel}</small></span>
                          <span><strong>{formatMarketTradingDate(tradeEpisodeOpeningTradingDate(episode), episode.instrument.market)}—{episode.endedAt ? formatMarketTradingDate(tradeEpisodeClosingTradingDate(episode), episode.instrument.market) : positionLabel}</strong><small>{quantityLabel}{roundsOnly && episode.status === "open" && episode.directionKnown !== false && ` · 剩余 ${episode.remainingQuantity}`} · {episode.executions.length} 笔成交{brokerLabels ? ` · ${brokerLabels}` : ""}</small></span>
                          <span><b className={episode.status}>{positionLabel}</b><small>{reviewLabel(row)}</small></span>
                          <span id={valuationId}>
                            <strong className={episode.status === "open" ? undefined : libraryMoneyClass(roundMetrics.pnlValue)}>{episode.status === "open" ? positionLabel : <Amount>{roundMetrics.pnl ?? "已平仓净盈亏暂不可用"}</Amount>}</strong>
                            {mark?.warning && <small className={styles.quoteWarning}>{mark.warning}</small>}
                            {mark && <small className={mark.warning ? styles.quoteWarning : undefined}>{mark.label}</small>}
                            {mark?.quote && <small>{providerLabel(mark.quote.provider) ?? mark.quote.provider} · {mark.quote.close} {episode.instrument.currency}</small>}
                            <small>{episode.status === "open" ? (roundOpenLabel ?? "浮盈亏暂不可用") : weightedReturnLabel(roundMetrics.returnValue, roundMetrics.currency, roundMetrics.cnyUnavailable, reportCurrency)}</small>
                          </span>
                          <span className={styles.roundAction} aria-hidden="true">进入复盘 →</span>
                        </button>
                        {row.item.valuationNote && <small>{row.item.valuationNote}</small>}
                        {locallyIncludedExtra && <small className={styles.localExtraBadge}>局部额外显示 · 不计入当前统计</small>}
                        <details className={styles.fullName}>
                          <summary data-library-focus={`stock-round-name:${episode.id}`}>查看完整原名</summary>
                          <p>原名：{childPresentation.originalName}</p>
                          <small>账户：{episode.accountLabel}</small>
                        </details>
                      </div>
                    );
                  })}
                </div>
                );
              })}
              </ExpandedStock>
            </section>}
          </div>
        );
      })}
    </div>
  );
}
