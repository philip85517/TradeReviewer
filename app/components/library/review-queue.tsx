"use client";

import { usePagerFocus } from "./use-pager-focus";

import { Fragment, useEffect, useRef, useState } from "react";
import { episodePositionLabel } from "./episode-position";
import { formatLibraryMoney, libraryMoneyClass } from "./library-money";

import { formatMarketTradingDate } from "../../lib/market/trading-date";
import { instrumentPresentation } from "../../lib/instruments/instrument-presentation";
import {
  hasTrustedClosedMetrics,
  reviewQueueBrokerTags,
  reviewQueueEpisodeIds,
  reviewQueueMarketLabel,
  reviewState,
  stableAccountDisplayLabels,
  type ReviewQueueItem,
  type ReviewQueueSort,
} from "../../lib/reviews/review-queue";
import type { LibraryPerformanceSummary } from "../../lib/reviews/library-performance";
import type { RoomTargetCurrency } from "../../lib/reviews/trading-room-scope";
import { dashboardRowMarketSourceLabel } from "../../lib/reviews/dashboard";
import {
  tradeEpisodeClosingTradingDate,
  tradeEpisodeOpeningTradingDate,
  type TradeLibraryEntry,
} from "../../lib/trades/library";

type Props = {
  entries: TradeLibraryEntry[];
  rows: ReviewQueueItem[];
  sort: ReviewQueueSort;
  onSort: (sort: ReviewQueueSort) => void;
  onOpen: (row: ReviewQueueItem, queueIds: string[], batchReturn?: "row" | "columns") => void;
  performanceByEpisode?: ReadonlyMap<string, LibraryPerformanceSummary>;
  performanceSortAvailability?: { allowed: boolean; reason: string | null };
  page?: number;
  onPageChange?: (page: number) => void;
  reportCurrency?: "original" | RoomTargetCurrency;
  selectedIds?: ReadonlySet<string>;
  onSelectionChange?: (ids: ReadonlySet<string>) => void;
};

const REVIEW_QUEUE_PAGE_SIZE = 100;
const REVIEW_QUEUE_COLUMNS_KEY = "tradereview:review-queue-columns:v1";
type OptionalColumn = "fees" | "return" | "source" | "account";
const OPTIONAL_COLUMNS: ReadonlyArray<{ id: OptionalColumn; label: string }> = [
  { id: "fees", label: "费用" },
  { id: "return", label: "收益率" },
  { id: "source", label: "来源" },
  { id: "account", label: "账户" },
];
const DEFAULT_COLUMNS: Record<OptionalColumn, boolean> = { fees: false, return: true, source: true, account: true };

function money(value: string | null, currency: string) {
  return value === null ? "待核对" : formatLibraryMoney(value, currency);
}

function percent(value: string | null) {
  return value === null ? "待核对" : `${Number(value).toFixed(2)}%`;
}

function performanceUnavailableText(reason: string | null, currency: RoomTargetCurrency = "CNY"): string {
  if (reason === "missing-fx" || reason === "invalid-fx") return `${currency}暂无法折算`;
  if (reason === "multiple-scopes") return "绩效不可比较";
  if (reason === "no-trusted-closed") return "没有可信已平仓盈亏";
  return "绩效暂不可用";
}

function rawPerformanceAmounts(performance: LibraryPerformanceSummary) {
  if (performance.rawCurrencyGroups.length === 0) return "暂无可信原币样本";
  return performance.rawCurrencyGroups.map((group, index) => (
    <Fragment key={group.key}>
      {index > 0 && "；"}
      <span className="review-queue-amount">{group.currency} {group.netPnl === null ? "不可用" : money(group.netPnl, group.currency)}</span>
    </Fragment>
  ));
}

function holding(value: number | null) {
  if (value === null || !Number.isFinite(value)) return "时长待核对";
  const minutes = Math.round(value / 60_000);
  if (minutes < 60) return `持仓 ${minutes} 分钟`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `持仓 ${hours} 小时`;
  return `持仓 ${Math.round(hours / 24)} 天`;
}

function coverageWarningDetails(warnings: ReviewQueueItem["item"]["episode"]["warnings"]) {
  if (!warnings?.length) return null;
  const ranges = [...new Set(warnings.map(({ from, to }) => `${from} 至 ${to}`))].join("、");
  return {
    title: `账单缺月：${ranges}`,
    ariaLabel: `账单缺月，持仓边界一致；缺失区间：${ranges}`,
  };
}

function reviewLabel(item: ReviewQueueItem["item"]) {
  const state = reviewState(item);
  return state === "completed" ? "已复盘" : state === "deferred" ? "暂不复盘" : "待复盘";
}

function currencyGroupsRequired(rows: ReviewQueueItem[], sort: ReviewQueueSort) {
  return (sort === "net-profit" || sort === "net-loss") &&
    new Set(rows.map(row => row.entry.instrument.currency)).size > 1;
}

function isPerformanceSort(sort: ReviewQueueSort) {
  return sort === "net-profit" || sort === "net-loss" || sort === "return-high" || sort === "return-low";
}

export function ReviewQueue({ entries, rows, sort: activeSort, onSort, onOpen, performanceByEpisode, performanceSortAvailability, page = 1, onPageChange, reportCurrency = "CNY", selectedIds: controlledSelectedIds, onSelectionChange }: Props) {
  const [localPage, setLocalPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [visibleColumns, setVisibleColumns] = useState<Record<OptionalColumn, boolean>>(() => {
    if (typeof window === "undefined") return DEFAULT_COLUMNS;
    try {
      const stored = JSON.parse(window.localStorage.getItem(REVIEW_QUEUE_COLUMNS_KEY) ?? "null") as Partial<Record<OptionalColumn, boolean>> | null;
      return stored ? { ...DEFAULT_COLUMNS, ...Object.fromEntries(OPTIONAL_COLUMNS.map(({ id }) => [id, stored[id] === true])) } : DEFAULT_COLUMNS;
    } catch { return DEFAULT_COLUMNS; }
  });
  const [columnsOpen, setColumnsOpen] = useState(false);
  useEffect(() => {
    try { window.localStorage.setItem(REVIEW_QUEUE_COLUMNS_KEY, JSON.stringify(visibleColumns)); } catch { /* optional storage */ }
  }, [visibleColumns]);
  const pageCount = Math.max(1, Math.ceil(rows.length / REVIEW_QUEUE_PAGE_SIZE));
  const requestedPage = onPageChange ? page : localPage;
  const currentPage = Math.min(Math.max(requestedPage, 1), pageCount);
  const capturePagerFocus = usePagerFocus(currentPage);
  useEffect(() => {
    if (onPageChange && requestedPage !== currentPage) onPageChange(currentPage);
  }, [currentPage, onPageChange, requestedPage]);
  const pageStart = (currentPage - 1) * REVIEW_QUEUE_PAGE_SIZE;
  const visibleRows = rows.slice(pageStart, pageStart + REVIEW_QUEUE_PAGE_SIZE);
  const activeSelectedIds = controlledSelectedIds ?? selectedIds;
  const changePage = (nextPage: number) => {
    if (onPageChange) onPageChange(nextPage);
    else setLocalPage(nextPage);
  };
  const accounts = [...new Map(entries.flatMap(entry => entry.executions).map(fill => [fill.accountId, fill.accountLabel])).entries()];
  const accountDisplayLabels = stableAccountDisplayLabels(accounts.map(([id, label]) => ({ id, label })));
  const showCurrencyGroups = currencyGroupsRequired(visibleRows, activeSort);
  const queueIds = reviewQueueEpisodeIds(rows);
  const sortDirection = (column: "date" | "pnl" | "return") => {
    if (column === "date") {
      if (activeSort === "newest") return "降序";
      if (activeSort === "oldest") return "升序";
    }
    if (column === "pnl") {
      if (activeSort === "net-profit") return "降序";
      if (activeSort === "net-loss") return "升序";
    }
    if (column === "return") {
      if (activeSort === "return-high") return "降序";
      if (activeSort === "return-low") return "升序";
    }
    return "未排序";
  };
  const changeSort = (sort: ReviewQueueSort) => {
    if (isPerformanceSort(sort) && performanceSortAvailability && !performanceSortAvailability.allowed) {
      onSort("newest");
      return;
    }
    onSort(sort);
  };
  const toggleSort = (column: "date" | "pnl" | "return") => {
    if (column === "date") return changeSort(activeSort === "newest" ? "oldest" : "newest");
    if (column === "pnl") return changeSort(activeSort === "net-profit" ? "net-loss" : "net-profit");
    return changeSort(activeSort === "return-high" ? "return-low" : "return-high");
  };
  const performanceSortDisabled = Boolean(performanceSortAvailability && !performanceSortAvailability.allowed);
  const returnSort = (
    <button type="button" data-library-focus={visibleColumns.return ? undefined : "queue-sort-hidden-return"} aria-label={`按加权收益率排序（${sortDirection("return")}）`} disabled={performanceSortDisabled} title={performanceSortDisabled ? performanceSortAvailability?.reason ?? undefined : undefined} onClick={() => toggleSort("return")}>
      <span>{visibleColumns.return ? "加权收益率" : "加权收益率排序（列已隐藏）"}</span>
      <small aria-hidden="true">{sortDirection("return") === "降序" ? "↓" : sortDirection("return") === "升序" ? "↑" : "↕"}</small>
    </button>
  );
  const selectedRows = rows.filter(row => activeSelectedIds.has(row.item.episode.id));
  const firstSelectedRow = useRef<HTMLDivElement>(null);
  const updateSelection = (next: Set<string>) => {
    if (controlledSelectedIds === undefined) setSelectedIds(next);
    onSelectionChange?.(next);
  };
  const toggleSelected = (id: string) => {
    const next = new Set(activeSelectedIds);
    if (next.has(id)) next.delete(id); else next.add(id);
    updateSelection(next);
  };
  const openSelected = () => {
    if (!selectedRows[0]) return;
    // The batch button is disabled when the selection resets on return.
    // Preserve the list scroll position even if the first selection is off screen.
    const bounds = firstSelectedRow.current?.getBoundingClientRect();
    const inView = bounds && bounds.top >= 0 && bounds.bottom <= window.innerHeight;
    onOpen(selectedRows[0], selectedRows.map(row => row.item.episode.id),
      inView ? "row" : "columns");
  };

  return (
    <section className="review-queue" aria-label="回合复盘队列">
      <div className="review-queue-batch-toolbar" aria-label="批量复盘操作">
        <span>已选 {selectedRows.length} 个回合</span>
        <button type="button" data-library-focus="queue-clear-selection" onClick={() => updateSelection(new Set())} disabled={activeSelectedIds.size === 0}>取消选择</button>
        <button type="button" data-library-focus="queue-open-selected" className="primary-action" onClick={openSelected} disabled={selectedRows.length === 0}>加入本次复盘队列</button>
        <span className="review-queue-scope">
          {rows.length ? "“开始复盘”从当前筛选的待复盘回合开始，不受勾选影响。" : "当前筛选无回合，请调整条件后再开始。"}
        </span>
        {!visibleColumns.return && returnSort}
        <details open={columnsOpen} onToggle={event => setColumnsOpen(event.currentTarget.open)}>
          <summary>列设置</summary>
          <div role="group" aria-label="复盘队列列设置">
            {OPTIONAL_COLUMNS.map(({ id, label }) => <label key={id}><input type="checkbox" data-library-focus={`queue-column:${id}`} checked={visibleColumns[id]} onChange={event => setVisibleColumns(current => ({ ...current, [id]: event.target.checked }))} />{label}</label>)}
          </div>
        </details>
      </div>
      <div className="review-queue-head" role="row" aria-label="回合列表排序">
        <div className="review-queue-head-columns">
          <span role="columnheader">标的 / 账户</span>
          <span role="columnheader"><button type="button" aria-label={`按成交时间排序（${sortDirection("date")}）`} onClick={() => toggleSort("date")}>
            最近成交 <small aria-hidden="true">{sortDirection("date") === "降序" ? "↓" : sortDirection("date") === "升序" ? "↑" : "↕"}</small>
          </button></span>
          <span role="columnheader" className="review-queue-head-result">
            <button type="button" aria-label={`按 ${reportCurrency === "original" ? "原币" : reportCurrency} 净盈亏排序（${sortDirection("pnl")}）`} disabled={performanceSortDisabled} title={performanceSortDisabled ? performanceSortAvailability?.reason ?? undefined : undefined} onClick={() => toggleSort("pnl")}>
              <span>{reportCurrency === "original" ? "原币" : reportCurrency} 净盈亏</span>
              <small aria-hidden="true">{sortDirection("pnl") === "降序" ? "↓" : sortDirection("pnl") === "升序" ? "↑" : "↕"}</small>
            </button>
            {visibleColumns.return && returnSort}
          </span>
          <span role="columnheader">复盘状态</span>
        </div>
        <span aria-hidden="true" className="review-queue-head-spacer" />
      </div>
      <div className="review-queue-list">
        {visibleRows.map((row, index) => {
          const { entry, item } = row;
          const presentation = instrumentPresentation(entry.instrument);
          const accountDisplayLabel = accountDisplayLabels.get(item.episode.accountId) ?? item.episode.accountLabel;
          const brokerTags = reviewQueueBrokerTags(row);
          const state = reviewState(item);
          const trusted = hasTrustedClosedMetrics(item);
          const performance = performanceByEpisode?.get(item.episode.id);
          const target = reportCurrency === "HKD" ? performance?.target : performance?.cny;
          const converted = target?.available && target.netPnl !== null ? target : null;
          const rawGroup = performance?.rawCurrencyGroups.find(group => group.currency === entry.instrument.currency);
          const originalPnl = rawGroup?.netPnl;
          const originalReturn = rawGroup?.weightedReturn;
          const useOriginal = reportCurrency === "original" && originalPnl != null;
          const displayedPnl = useOriginal ? originalPnl : converted ? converted.netPnl :
            !performance && trusted ? item.metrics.netPnl : null;
          const displayedCurrency = !useOriginal && converted ? converted.currency : entry.instrument.currency;
          const open = item.episode.status === "open";
          const positionLabel = episodePositionLabel(item.episode);
          const pnl = open
            ? `${positionLabel} · 最终盈亏未定`
            : displayedPnl !== null ? money(displayedPnl, displayedCurrency) : performance
              ? performanceUnavailableText(target?.reason ?? performance.cny.reason, reportCurrency === "HKD" ? "HKD" : "CNY")
              : "盈亏待核对";
          const trustedReturn = trusted ? item.metrics.returnPercent : null;
          const returnLabel = open ? "未定"
            : reportCurrency === "original" ? percent(originalReturn ?? trustedReturn)
            : performance && !converted ? "不可用"
            : percent(converted ? converted.weightedReturn : trustedReturn);
          const resultClass = trusted ? libraryMoneyClass(displayedPnl) ?? "neutral" : "neutral";
          const coverageWarning = coverageWarningDetails(item.episode.warnings);
          const sourceLabel = dashboardRowMarketSourceLabel({ entry, item });
          const openingDate = tradeEpisodeOpeningTradingDate(item.episode);
          const closingDate = item.episode.endedAt ? tradeEpisodeClosingTradingDate(item.episode) : null;
          const formattedOpeningDate = formatMarketTradingDate(openingDate, entry.instrument.market);
          const formattedClosingDate = closingDate ? formatMarketTradingDate(closingDate, entry.instrument.market) : null;
          const accessibleName = `复盘${presentation.primaryName} ${formattedOpeningDate} ${accountDisplayLabel}（${reviewQueueMarketLabel(entry.instrument.market)}${sourceLabel ? `，${sourceLabel}` : ""}，原名：${presentation.originalName}，${presentation.secondaryName}）`;
          const previousCurrency = visibleRows[index - 1]?.entry.instrument.currency;
          return <Fragment key={item.episode.id}>
            {showCurrencyGroups && previousCurrency !== entry.instrument.currency && <h3 className="review-queue-currency-heading">{entry.instrument.currency} · 金额排序分组</h3>}
            <div className="review-queue-row-shell">
            <div
              ref={item.episode.id === selectedRows[0]?.item.episode.id ? firstSelectedRow : null}
              role="button" tabIndex={0} className="review-queue-row" data-library-focus={`queue-round:${item.episode.id}`}
              onClick={() => onOpen(row, queueIds)}
              onKeyDown={event => {
                if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                  event.preventDefault();
                  onOpen(row, queueIds);
                }
              }}
              aria-label={accessibleName}
            >
              <input type="checkbox" data-library-focus={`queue-select:${item.episode.id}`} aria-label={`选择复盘回合 ${presentation.primaryName} ${formattedOpeningDate}`} checked={activeSelectedIds.has(item.episode.id)} onClick={event => event.stopPropagation()} onChange={() => toggleSelected(item.episode.id)} />
              <span className="review-queue-identity"><strong title={presentation.originalName}>{presentation.primaryName}</strong><small>{presentation.secondaryName}{presentation.hasChineseName ? "" : " · 中文名未补全"}</small>{visibleColumns.account && <small data-column="account">账户 · {accountDisplayLabel}</small>}</span>
              <span className="review-queue-window"><strong>{formattedOpeningDate}—{formattedClosingDate ?? positionLabel}</strong><small>{reviewQueueMarketLabel(entry.instrument.market)}{visibleColumns.source && sourceLabel && <> · {sourceLabel}</>} · {item.metrics.buyCount + item.metrics.sellCount} 笔成交{visibleColumns.source && brokerTags.length > 0 && <span className="review-queue-broker-tags" aria-label="来源券商">{brokerTags.map(tag => <span key={tag.id}>{tag.label}</span>)}</span>}</small></span>
              <span className={`review-queue-result ${resultClass}`}>
                <strong>{pnl}</strong>
                {visibleColumns.return && <small data-column="return" className={returnLabel.length > 14 ? "review-queue-long-return" : undefined}>{returnLabel}</small>}
                <small className="review-queue-result-context">
                  {displayedCurrency} · {open ? positionLabel : holding(item.metrics.holdingMilliseconds)}
                  {coverageWarning && <> · <span title={coverageWarning.title} aria-label={coverageWarning.ariaLabel}>账单缺月，持仓边界一致</span></>}
                </small>
              </span>
              <span className="review-queue-status"><strong>{reviewLabel(item)}</strong><small>{state === "completed" ? "结论已保存" : state === "deferred" ? item.review?.review.deferredReason : "可开始复盘"}</small></span>
            </div>
            <details className="review-queue-full-name">
              <summary data-library-focus={`queue-round-name:${item.episode.id}`}>查看完整原名</summary>
              <div className="review-queue-details">
                <p>原名：{presentation.originalName}</p>
                <small>账户：{accountDisplayLabel}</small>
                {visibleColumns.fees && <small>已知费用：<span className="review-queue-amount">{item.metrics.fees ?? "不可用"}</span></small>}
                {performance && <>
                  <small>原币净盈亏：{rawPerformanceAmounts(performance)}</small>
                  <small>{reportCurrency === "HKD" ? "HKD" : "CNY"}折算：{converted
                    ? <span className="review-queue-amount">{money(converted.netPnl, converted.currency)}</span>
                    : performanceUnavailableText(target?.reason ?? performance.cny.reason, reportCurrency === "HKD" ? "HKD" : "CNY")}</small>
                </>}
              </div>
            </details>
            </div>
          </Fragment>;
        })}
      </div>
      {pageCount > 1 && <nav className="review-queue-pagination" aria-label="回合列表分页" onClickCapture={capturePagerFocus}>
        <button type="button" aria-label="上一页" disabled={currentPage <= 1} onClick={() => changePage(currentPage - 1)}>上一页</button>
        <span>显示第 {pageStart + 1}–{Math.min(pageStart + REVIEW_QUEUE_PAGE_SIZE, rows.length)} 个，共 {rows.length} 个回合</span>
        <button type="button" aria-label="下一页" disabled={currentPage >= pageCount} onClick={() => changePage(currentPage + 1)}>下一页</button>
      </nav>}
      {rows.length === 0 && <div className="library-empty"><strong>{entries.length ? "当前范围没有待处理的回合" : "导入账单，开始第一次复盘"}</strong><span>{entries.length ? "可调整筛选，或查看已复盘与全部回合。" : "支持股票和 ETF，历史计划可以留空。"}</span></div>}
    </section>
  );
}
