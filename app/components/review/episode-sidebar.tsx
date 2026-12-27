"use client";

import {
  Check,
  Clock3,
  Database,
  FileSpreadsheet,
  History,
  ImageUp,
  RefreshCw,
  Upload,
} from "lucide-react";

import { useEffect, useMemo, useRef, useState } from "react";

import type { MarketDataSyncStatus } from "../../lib/market/sync-status";
import { formatBeijingDate } from "../../lib/replay/format-time";
import { marketDataStatusLabel } from "../../lib/market/sync-status";
import type { InstrumentTradeSummary } from "../../lib/trades/instruments";
import type { TradeExecution } from "../../lib/trades/types";

export type MarketDataRefreshState = {
  running: boolean;
  total: number;
  completed: number;
  partial: number;
  failed: number;
  /** Number of instruments whose refresh has finished, including partial/failed results. */
  processed?: number;
  /** Number of instruments that can be sent through the retry flow. */
  retryable?: number;
  current?: string;
};

export type ImportPhase =
  | "idle"
  | "detecting"
  | "parsing"
  | "classifying"
  | "resolving"
  | "ready";

type Props = {
  hideImportActions?: boolean;
  hideTradeSummary?: boolean;
  visible?: boolean;
  pendingReviewInstrumentIds?: string[];
  importedInstruments: InstrumentTradeSummary[];
  showDemo?: boolean;
  importing: boolean;
  importPhase?: ImportPhase;
  importError: string | null;
  onImport: (file: File) => void;
  onImportFiles?: (files: File[]) => void;
  onTradingViewImport?: (file: File) => void;
  onScreenshotImport: (files: File[]) => void;
  onOpenHistory: () => void;
  revealedDemoExecutions: TradeExecution[];
  selectedInstrumentId: string;
  onSelectInstrument: (instrumentId: string) => void;
  marketDataStatuses: Record<string, MarketDataSyncStatus>;
  marketDataLabels?: Record<string, string>;
  onUpdateMarketData: (instrumentId: string) => void;
  onUpdateAllMarketData?: () => void;
  onRetryFailedMarketData?: () => void;
  marketDataRefresh?: MarketDataRefreshState;
};

function shortDate(value: string) {
  return formatBeijingDate(value);
}

const MAX_VISIBLE_STOCK_CARDS = 80;

type BoundedEpisodeListProps = {
  hideTradeSummary: boolean;
  importedInstruments: InstrumentTradeSummary[];
  demoVisible: boolean;
  selectedInstrumentId: string;
  initialPage: number;
  pageSize: number;
  revealedDemoExecutions: TradeExecution[];
  onSelectInstrument: (instrumentId: string) => void;
  marketDataStatuses: Record<string, MarketDataSyncStatus>;
  marketDataLabels?: Record<string, string>;
  onUpdateMarketData: (instrumentId: string) => void;
};

function BoundedEpisodeList({
  hideTradeSummary,
  importedInstruments,
  demoVisible,
  selectedInstrumentId,
  initialPage,
  pageSize,
  revealedDemoExecutions,
  onSelectInstrument,
  marketDataStatuses,
  marketDataLabels,
  onUpdateMarketData,
}: BoundedEpisodeListProps) {
  const [stockPage, setStockPage] = useState(initialPage);
  const selectedCardRef = useRef<HTMLButtonElement>(null);
  const pagerRef = useRef<HTMLElement>(null);
  const previousPage = useRef(initialPage);
  const pageCount = Math.max(1, Math.ceil(importedInstruments.length / pageSize));
  const currentPage = Math.min(stockPage, pageCount);
  const visibleInstruments = importedInstruments.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );
  const selectableIds = [
    ...(demoVisible ? ["demo"] : []),
    ...importedInstruments.map((item) => item.instrument.id),
  ];
  const moveSelection = (instrumentId: string, offset: number) => {
    const index = selectableIds.findIndex((id) => id === instrumentId);
    const nextIndex = Math.max(0, Math.min(selectableIds.length - 1, (index < 0 ? 0 : index) + offset));
    const nextId = selectableIds[nextIndex];
    if (nextId) onSelectInstrument(nextId);
  };
  useEffect(() => {
    if (previousPage.current !== currentPage) {
      previousPage.current = currentPage;
      const list = pagerRef.current?.closest(".episode-list");
      const first = list?.querySelector<HTMLButtonElement>(".stock-card-select, button.stock-card");
      first?.focus({ preventScroll: true });
      // Desktop drawers scroll the list itself. Scrolling its ancestors leaves
      // the new first card focused below the previous page's scroll offset.
      if (list && list.scrollHeight > list.clientHeight) list.scrollTop = 0;
      else list?.scrollIntoView?.({ block: "start" });
      return;
    }
    const selectedCard = selectedCardRef.current;
    // A filter can remount the list. Keep the search field in view while typing.
    if (!selectedCard || document.activeElement instanceof HTMLInputElement) return;
    selectedCard.closest(".stock-card")?.scrollIntoView?.({ block: "nearest" });
    if (document.activeElement === document.body) selectedCard.focus({ preventScroll: true });
  }, [selectedInstrumentId, currentPage]);
  const revealedBuys = revealedDemoExecutions.filter((execution) => execution.side === "buy").length;
  const revealedSells = revealedDemoExecutions.filter((execution) => execution.side === "sell").length;
  return (
    <>
      {demoVisible && (
        <button
          className={`stock-card ${selectedInstrumentId === "demo" ? "active" : ""}`}
          aria-pressed={selectedInstrumentId === "demo"}
          ref={selectedInstrumentId === "demo" ? selectedCardRef : undefined}
          onClick={() => onSelectInstrument("demo")}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            event.preventDefault();
            moveSelection("demo", event.key === "ArrowDown" ? 1 : -1);
          }}
        >
          <div className="stock-card-title">
            <span className="market-chip">US</span>
            <div>
              <strong>小鹏汽车</strong>
              <span>XPEV</span>
            </div>
            <span className="episode-status">
              <Clock3 size={12} />
              回放中
            </span>
          </div>
          <div className="stock-card-meta">
            <span>演示交易</span>
            <b>
              {revealedBuys + revealedSells === 0
                ? "尚未成交"
                : `${revealedBuys} 买 / ${revealedSells} 卖`}
            </b>
          </div>
        </button>
      )}
      {visibleInstruments.map((item) => {
        const status = marketDataStatuses[item.instrument.id] ?? "needs-provider";
        return (
          <div className={`stock-card imported ${selectedInstrumentId === item.instrument.id ? "active" : ""}`} key={item.instrument.id}>
            <button
              className="stock-card-select"
              ref={selectedInstrumentId === item.instrument.id ? selectedCardRef : undefined}
              aria-pressed={selectedInstrumentId === item.instrument.id}
              onClick={() => onSelectInstrument(item.instrument.id)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                event.preventDefault();
                moveSelection(item.instrument.id, event.key === "ArrowDown" ? 1 : -1);
              }}
            >
              <div className="stock-card-title">
                <span className="market-chip">{item.instrument.market}</span>
                <div>
                  <strong title={item.instrument.name}>{item.instrument.name}</strong>
                  <span>{item.instrument.symbol}</span>
                </div>
              </div>
              {!hideTradeSummary && <div className="stock-card-meta">
                <span>最近 {shortDate(item.lastTradeAt)}</span>
                <b>{item.tradeCount} 笔成交</b>
              </div>}
              <div className={`market-data-state ${status}`}>
                <Database size={11} />
                {marketDataLabels?.[item.instrument.id] ?? marketDataStatusLabel(status)}
              </div>
            </button>
            <button
              className="stock-refresh"
              aria-label={`更新${item.instrument.name}行情`}
              disabled={status === "syncing"}
              onClick={() => onUpdateMarketData(item.instrument.id)}
            >
              <RefreshCw size={13} className={status === "syncing" ? "spinning" : ""} />
            </button>
          </div>
        );
      })}
      {pageCount > 1 && (
        <nav ref={pagerRef} className="stock-filter-empty stock-list-pager" aria-label="复盘股票列表分页">
          <button type="button" disabled={currentPage <= 1} onClick={() => setStockPage((page) => Math.max(1, page - 1))}>上一页</button>
          <span>第 {currentPage} / {pageCount} 页</span>
          <button type="button" disabled={currentPage >= pageCount} onClick={() => setStockPage((page) => Math.min(pageCount, page + 1))}>下一页</button>
        </nav>
      )}
    </>
  );
}

export function EpisodeSidebar({
  hideImportActions = false,
  hideTradeSummary = false,
  visible = true,
  pendingReviewInstrumentIds,
  importedInstruments,
  showDemo = true,
  importing,
  importPhase = importing ? "parsing" : "idle",
  importError,
  onImport,
  onImportFiles,
  onTradingViewImport,
  onScreenshotImport,
  onOpenHistory,
  revealedDemoExecutions,
  selectedInstrumentId,
  onSelectInstrument,
  marketDataStatuses,
  marketDataLabels,
  onUpdateMarketData,
  onUpdateAllMarketData,
  onRetryFailedMarketData,
  marketDataRefresh = {
    running: false,
    total: 0,
    completed: 0,
    partial: 0,
    failed: 0,
  },
}: Props) {
  const [query, setQuery] = useState("");
  const [pendingOnly, setPendingOnly] = useState(false);
  const pendingIds = useMemo(() => new Set(visible ? (pendingReviewInstrumentIds ?? importedInstruments.map((item) => item.instrument.id)) : []), [pendingReviewInstrumentIds, importedInstruments, visible]);
  const filteredInstruments = useMemo(() => {
    if (!visible) return [];
    const needle = query.trim().toLocaleLowerCase();
    return importedInstruments.filter((item) =>
      (!pendingOnly || pendingIds.has(item.instrument.id)) &&
      (!needle || `${item.instrument.name} ${item.instrument.symbol}`.toLocaleLowerCase().includes(needle))
    ).sort((a, b) => b.lastTradeAt.localeCompare(a.lastTradeAt) || a.instrument.id.localeCompare(b.instrument.id));
  }, [importedInstruments, pendingIds, pendingOnly, query, visible]);
  const demoVisible = showDemo && !pendingOnly &&
    (!query || "小鹏汽车 XPEV".toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const pageSize = MAX_VISIBLE_STOCK_CARDS - (demoVisible ? 1 : 0);
  const selectedIndex = filteredInstruments.findIndex((item) => item.instrument.id === selectedInstrumentId);
  const selectedPage = selectedIndex < 0 ? 1 : Math.floor(selectedIndex / pageSize) + 1;
  if (!visible) return null;
  const clearFilters = () => { setQuery(""); setPendingOnly(false); };
  const importSteps: Array<{
    phase: Exclude<ImportPhase, "idle">;
    label: string;
  }> = [
    { phase: "detecting", label: "识别格式" },
    { phase: "parsing", label: "解析成交" },
    { phase: "classifying", label: "识别股票" },
    { phase: "resolving", label: "补全名称" },
    { phase: "ready", label: "准备行情" },
  ];
  const activeStep = importSteps.findIndex(
    (step) => step.phase === importPhase,
  );
  const activeStepLabel =
    importSteps[activeStep]?.label ?? "准备导入";
  const processedMarketData = marketDataRefresh.processed ??
    marketDataRefresh.completed + marketDataRefresh.partial + marketDataRefresh.failed;
  const marketDataTotal = Math.max(marketDataRefresh.total, processedMarketData);
  const retryableMarketData = marketDataRefresh.retryable ?? marketDataRefresh.failed;
  const marketDataResultLabels = [
    `完整可用 ${marketDataRefresh.completed}`,
    `部分可用 ${marketDataRefresh.partial}`,
    `失败 ${marketDataRefresh.failed}`,
  ];
  const hasMarketDataResult = marketDataRefresh.running ||
    processedMarketData > 0 ||
    marketDataRefresh.completed > 0 ||
    marketDataRefresh.partial > 0 ||
    marketDataRefresh.failed > 0 ||
    retryableMarketData > 0;
  const marketDataStatusText = marketDataRefresh.running
    ? marketDataRefresh.current
      ? `正在处理：${marketDataRefresh.current}`
      : "正在更新行情…"
    : `已处理 ${processedMarketData}/${marketDataTotal}${marketDataResultLabels.length > 0 ? `，${marketDataResultLabels.join("，")}` : ""}`;

  return (
    <aside className="episode-sidebar">
      <div className="sidebar-heading">
        <div>
          <span className="eyebrow">股票复盘</span>
          <h2>我的交易</h2>
        </div>
        <span className="episode-count">
          {importedInstruments.length + (showDemo ? 1 : 0)} 只股票
        </span>
      </div>

      {!hideImportActions && <div className="import-actions">
        <label
          className="import-button"
          role="button"
          tabIndex={importing ? -1 : 0}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            event.currentTarget.querySelector("input")?.click();
          }}
        >
          <Upload size={16} />
          {importing ? "正在解析…" : "导入交易记录"}
          <input
            aria-label="导入交易记录"
            type="file"
            accept=".xlsx,.xls,.pdf"
            multiple={Boolean(onImportFiles)}
            disabled={importing}
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              if (onImportFiles) onImportFiles(files);
              else if (files[0]) onImport(files[0]);
              event.currentTarget.value = "";
            }}
          />
        </label>
        {onTradingViewImport && (
          <label
            className="import-button tradingview-import-button"
            role="button"
            tabIndex={importing ? -1 : 0}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              event.currentTarget.querySelector("input")?.click();
            }}
          >
            <FileSpreadsheet size={16} />
            导入 TradingView 模拟 CSV
            <input
              aria-label="导入 TradingView 模拟 CSV"
              type="file"
              accept=".csv,text/csv"
              disabled={importing}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) onTradingViewImport(file);
                event.currentTarget.value = "";
              }}
            />
          </label>
        )}
        <label
          className="import-button"
          role="button"
          tabIndex={importing ? -1 : 0}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            event.currentTarget.querySelector("input")?.click();
          }}
        >
          <ImageUp size={16} />
          从截图恢复交易
          <input
            aria-label="从截图恢复交易"
            type="file"
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            multiple
            disabled={importing}
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              if (files.length > 0) onScreenshotImport(files);
              event.currentTarget.value = "";
            }}
          />
        </label>
      </div>
      }
      {importing && (
        <ol
          className="import-progress"
          role="status"
          aria-live="polite"
          aria-label={`导入进度：${activeStepLabel}（进行中）`}
        >
          {importSteps.map((step, index) => {
            const state =
              index < activeStep
                ? "complete"
                : index === activeStep
                  ? "active"
                  : "pending";
            return (
              <li
                className={state}
                key={step.phase}
                aria-current={state === "active" ? "step" : undefined}
                aria-label={`${step.label}，${
                  state === "complete"
                    ? "已完成"
                    : state === "active"
                      ? "进行中"
                      : "待处理"
                }`}
              >
                <span className="import-progress-marker" aria-hidden="true">
                  {state === "complete" ? (
                    <Check size={9} />
                  ) : (
                    index + 1
                  )}
                </span>
                <span className="import-progress-label">{step.label}</span>
                <span className="import-progress-state">
                  {state === "complete"
                    ? "已完成"
                    : state === "active"
                      ? "进行中"
                      : "待处理"}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {!hideImportActions && <p className="privacy-note">自动识别已适配格式，确认前不会写入交易库。</p>}
      {importError && (
        <p className="sidebar-import-error" role="alert">
          {importError}
        </p>
      )}

      <div className="stock-list-filters">
        <label><span className="sr-only">查找复盘股票</span><input type="search" aria-label="查找复盘股票" placeholder="搜索名称或代码" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <label className="pending-review-filter"><input type="checkbox" checked={pendingOnly} onChange={(event) => setPendingOnly(event.target.checked)} />仅看待复盘</label>
        <span className="stock-sort-hint">最近交易优先</span>
      </div>
      {importedInstruments.length > 0 && onUpdateAllMarketData && (
        <details className="bulk-market-refresh"><summary>行情维护</summary>
          <button
            type="button"
            className="bulk-market-refresh-button"
            disabled={marketDataRefresh.running}
            onClick={onUpdateAllMarketData}
          >
            <RefreshCw
              size={14}
              className={marketDataRefresh.running ? "spinning" : ""}
            />
            {marketDataRefresh.running ? "正在更新行情…" : "一键更新全部行情"}
          </button>
          {hasMarketDataResult && (
            <p className="bulk-market-refresh-status" role="status" aria-live="polite">
              {marketDataStatusText}
            </p>
          )}
          {!marketDataRefresh.running &&
            retryableMarketData > 0 &&
            onRetryFailedMarketData && (
              <button
                type="button"
                className="bulk-market-retry-button"
                onClick={onRetryFailedMarketData}
              >
                重试未更新成功的行情（{retryableMarketData}）
              </button>
            )}
        </details>
      )}
      <div className="episode-list">
        {!showDemo && importedInstruments.length === 0 && (
          <p className="episode-list-empty">
            暂无导入股票，请先导入交易记录。
          </p>
        )}

        {filteredInstruments.length === 0 && importedInstruments.length > 0 && <div className="stock-filter-empty"><p>没有符合条件的股票</p><button type="button" onClick={clearFilters}>清除筛选</button></div>}
        <BoundedEpisodeList
          hideTradeSummary={hideTradeSummary}
          key={`${selectedInstrumentId}|${query}|${pendingOnly}|${demoVisible}|${selectedPage}`}
          importedInstruments={filteredInstruments}
          demoVisible={demoVisible}
          selectedInstrumentId={selectedInstrumentId}
          initialPage={selectedPage}
          pageSize={pageSize}
          revealedDemoExecutions={revealedDemoExecutions}
          onSelectInstrument={onSelectInstrument}
          marketDataStatuses={marketDataStatuses}
          marketDataLabels={marketDataLabels}
          onUpdateMarketData={onUpdateMarketData}
        />
      </div>

      <button className="import-history-link" onClick={onOpenHistory}>
        <History size={13} />
        查看导入记录
      </button>
    </aside>
  );
}
