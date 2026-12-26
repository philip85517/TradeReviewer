import Decimal from "decimal.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, BarChart3, BookOpenCheck, Clock3, Database, RefreshCw } from "lucide-react";

import { aggregateCandles } from "../../lib/market/aggregate";
import type { DailyCandleRecord } from "../../lib/market/contracts";
import { marketDataStatusLabel, type MarketDataSyncStatus } from "../../lib/market/sync-status";
import { formatMarketTradingDate, marketTradingDate } from "../../lib/market/trading-date";
import { dailyRecordToChartCandle, type Timeframe } from "../../lib/market/types";
import { formatBeijingDateTime } from "../../lib/replay/format-time";
import type { EpisodeReviewRecord } from "../../lib/reviews/types";
import { pendingFinalCloseDate } from "../../lib/reviews/trading-room-pending";
import { fxConversion, type LibraryFxSnapshot } from "../../lib/reviews/library-performance";
import type { EpisodeNotesProps } from "../review/episode-notes-panel";
import { EpisodeReviewEditor } from "../review/episode-review-editor";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import type { TradeEpisode } from "../../lib/trades/types";
import { executionFeeCurrency } from "../../lib/trades/types";
import { LibraryInlineChart } from "./library-inline-chart";
import { episodePositionLabel } from "./episode-position";
import { formatLibraryMoney as money, libraryMoneyClass } from "./library-money";

function sourceTradingDate(execution: TradeEpisode["executions"][number]): string | null {
  const date = execution.source.tradingDate?.trim() ?? execution.source.marketCalendarDate?.trim() ?? "";
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

function episodeOpeningDate(episode: TradeEpisode): string {
  const first = [...episode.executions].sort((left, right) => left.executedAt.localeCompare(right.executedAt))[0];
  return (
    sourceTradingDate(first) ?? marketTradingDate(first?.executedAt ?? episode.startedAt, episode.instrument.market)
  );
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
  if (execution.source.timePrecision === "date-only") {
    return `${formatMarketTradingDate(sourceDate, execution.instrument.market)} · 未提供成交时刻`;
  }
  const time = formatBeijingDateTime(execution.executedAt).match(/\d{2}:\d{2}:\d{2}$/)?.[0];
  return `${formatMarketTradingDate(sourceDate, execution.instrument.market)}${time ? ` ${time}` : " · 来源交易日"}`;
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

function episodeLabel(item: TradeLibraryEntry["episodes"][number], chronologicalNumber: number) {
  const { episode, metrics } = item;
  return `第 ${chronologicalNumber} 次交易 · ${
    episode.directionKnown === false || episode.accuracy?.reasons.includes("ambiguous-opening")
      ? "方向待核对"
      : episode.direction === "long"
        ? "多头"
        : "空头"
  } · ${metrics.buyCount} 买 / ${metrics.sellCount} 卖`;
}

function natureLabel(nature: TradeLibraryEntry["tradeNature"]) {
  return nature === "simulation" ? "模拟盘" : nature === "live" ? "实盘" : "来源未知";
}

/** Delays the detail editor until its visible section is reached. */
function ReviewReadBoundary({ read }: { read: () => Promise<void> }) {
  const section = useRef<HTMLElement>(null);
  const loader = useRef(read);
  useLayoutEffect(() => {
    loader.current = read;
  });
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
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        load();
      }
    });
    observer.observe(section.current);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      className="episode-review-editor"
      aria-label="正在读取当前回合复盘"
      ref={section}
      tabIndex={0}
      onFocus={() => {
        if (!failed) load();
      }}
      aria-live="polite"
    >
      {failed ? (
        <button type="button" onClick={load}>
          读取复盘记录失败，重试
        </button>
      ) : typeof IntersectionObserver === "undefined" ? (
        <button type="button" onClick={load}>
          读取本机复盘记录
        </button>
      ) : (
        "正在读取本机复盘记录…"
      )}
    </section>
  );
}

export type LibraryEpisodeDetailProps = {
  selectedEntry: TradeLibraryEntry;
  selectedEpisode: TradeLibraryEntry["episodes"][number];
  selectedNumber: number;
  detailEpisodeIds: ReadonlySet<string>;
  candles: DailyCandleRecord[];
  dailyReadStatuses?: Record<string, MarketDataSyncStatus>;
  pendingDaily: boolean;
  timeframe: Timeframe;
  onTimeframeChange: (timeframe: Timeframe) => void;
  marketDataStatuses: Record<string, MarketDataSyncStatus>;
  onInspectData?: (instrumentId: string, accountId: string) => void;
  onRefreshMarketData?: (instrumentId: string) => void;
  openReview: (instrumentId: string, episodeId: string, queueIds: string[]) => void;
  queueIds: readonly string[];
  onSelectEpisode: (episodeId: string) => void;
  roomFxUpdating?: boolean;
  requestedCurrency: string;
  performanceTargetCurrency: "CNY" | "HKD";
  effectiveFxSnapshot: LibraryFxSnapshot | null;
  directory?: object;
  onRequireFullData?: () => Promise<void>;
  reviewsHydrated: boolean;
  onSaveReview: (record: EpisodeReviewRecord) => void | Promise<void>;
  reviewExtras?: (episode: TradeEpisode) => Pick<EpisodeNotesProps, "ruleContent" | "suggestions">;
  onComplete: () => void;
  markPending: (episodeId: string) => void;
  onBack: () => void;
};

export function LibraryEpisodeDetail({
  selectedEntry,
  selectedEpisode,
  selectedNumber,
  detailEpisodeIds,
  candles,
  dailyReadStatuses,
  pendingDaily,
  timeframe,
  onTimeframeChange,
  marketDataStatuses,
  onInspectData,
  onRefreshMarketData,
  openReview,
  queueIds,
  onSelectEpisode,
  roomFxUpdating,
  requestedCurrency,
  performanceTargetCurrency,
  effectiveFxSnapshot,
  directory,
  onRequireFullData,
  reviewsHydrated,
  onSaveReview,
  reviewExtras,
  onComplete,
  markPending,
  onBack,
}: LibraryEpisodeDetailProps) {
  const { episode, metrics } = selectedEpisode;
  const chartCandles = aggregateCandles(candles.map(dailyRecordToChartCandle), timeframe === "1W" ? "1W" : "1D");
  const cursor = chartCandles.at(-1)?.time ?? episode.endedAt ?? episode.startedAt;
  const waitingForDetailFx =
    roomFxUpdating &&
    requestedCurrency !== "original" &&
    selectedEntry.instrument.currency !== performanceTargetCurrency;
  const detailOriginal = requestedCurrency === "original" || waitingForDetailFx;
  const detailPnlCurrency = detailOriginal ? selectedEntry.instrument.currency : performanceTargetCurrency;
  const detailRate = detailOriginal
    ? new Decimal(1)
    : fxConversion(selectedEntry.instrument.currency, performanceTargetCurrency, effectiveFxSnapshot ?? undefined)
        .rate;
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
        <button className="library-back" aria-label="返回股票库" onClick={onBack}>
          <ArrowLeft size={15} />
          返回股票库
        </button>
        <div>
          <span className="eyebrow">股票交易库 · {natureLabel(selectedEntry.tradeNature)}</span>
          <h1>
            {selectedEntry.instrument.name}（{selectedEntry.instrument.symbol}）
          </h1>
          <p>
            {selectedEntry.tradingLabel} · {episode.accountLabel} · 当前回合 {episode.executions.length} 笔成交
          </p>
        </div>
        {onInspectData && (
          <button
            className="stock-data-entry"
            onClick={() => onInspectData(selectedEntry.instrument.id, selectedEpisode.episode.accountId)}
          >
            检查/修复数据
          </button>
        )}
        {onRefreshMarketData && (
          <div className="library-market-actions">
            <button
              type="button"
              className="secondary-action"
              aria-label="更新当前股票行情"
              disabled={pendingDaily || marketDataStatuses[selectedEntry.instrument.id] === "syncing"}
              onClick={() => onRefreshMarketData(selectedEntry.instrument.id)}
            >
              <RefreshCw size={16} />
              {marketDataStatuses[selectedEntry.instrument.id] === "syncing" ? "正在更新…" : "更新行情"}
            </button>
            <span role="status">
              {marketDataStatusLabel(marketDataStatuses[selectedEntry.instrument.id] ?? "not-requested")}
            </span>
          </div>
        )}
        <button
          className="library-open-review"
          onClick={() => openReview(selectedEntry.instrument.id, episode.id, [...queueIds])}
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
          {selectedEntry.episodes
            .filter((item) => detailEpisodeIds.has(item.episode.id))
            .map((item) => {
              const chronologicalNumber = selectedEntry.episodeCount - selectedEntry.episodes.indexOf(item);
              const active = item.episode.id === episode.id;
              return (
                <button
                  key={item.episode.id}
                  className={`library-episode-card ${active ? "active" : ""}`}
                  aria-label={episodeLabel(item, chronologicalNumber)}
                  onClick={() => onSelectEpisode(item.episode.id)}
                >
                  <div>
                    <strong>第 {chronologicalNumber} 次交易</strong>
                    <span className={`library-position-chip ${item.episode.status}`}>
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
                    {item.reviewStatus === "completed" ? "已复盘" : "待复盘"}
                  </span>
                  <div>
                    <span>
                      {item.episode.directionKnown === false ||
                      item.episode.accuracy?.reasons.includes("ambiguous-opening")
                        ? "方向待核对"
                        : item.episode.direction === "long"
                          ? "多头"
                          : "空头"}{" "}
                      · {item.metrics.buyCount} 买 / {item.metrics.sellCount} 卖
                    </span>
                    <b className={libraryMoneyClass(item.metrics.netPnl)}>
                      {money(item.metrics.netPnl, selectedEntry.instrument.currency)}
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
                {episode.directionKnown === false || episode.accuracy?.reasons.includes("ambiguous-opening")
                  ? "方向待核对"
                  : episode.direction === "long"
                    ? "多头"
                    : "空头"}{" "}
                · {episodePositionLabel(episode)}
              </p>
            </div>
            <div className="library-timeframes" aria-label="交易库K线周期">
              <button className={timeframe === "1D" ? "active" : ""} onClick={() => onTimeframeChange("1D")}>
                1D
              </button>
              <button className={timeframe === "1W" ? "active" : ""} onClick={() => onTimeframeChange("1W")}>
                1W
              </button>
            </div>
          </div>

          <div className="library-metric-grid">
            <div>
              <span>净盈亏</span>
              <strong className={libraryMoneyClass(detailPnl)}>{money(detailPnl, detailPnlCurrency)}</strong>
              {waitingForDetailFx && detailPnl !== null && <small>正在更新共享汇率</small>}
              {!detailOriginal && <small>原币 {money(metrics.netPnl, selectedEntry.instrument.currency)}</small>}
            </div>
            <div>
              <span>收益率</span>
              <strong>
                {metrics.returnPercent === null ? "数据待补齐" : `${Number(metrics.returnPercent).toFixed(2)}%`}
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
              <strong>
                {episode.executions.some((e) => e.source.feeStatus === "unknown")
                  ? "待核对"
                  : feeCurrency(episode.executions)
                    ? `${metrics.fees} ${feeCurrency(episode.executions)}`
                    : "币种待核对"}
              </strong>
            </div>
            <div>
              <span>R 倍数</span>
              <strong>{selectedEpisode.rMultiple === null ? "—" : `${selectedEpisode.rMultiple}R`}</strong>
            </div>
          </div>

          {pendingDaily ? (
            <div className="library-chart-empty" role="status">
              正在读取本地行情…
            </div>
          ) : chartCandles.length > 0 ? (
            <div className="library-chart">
              <div className="library-chart-meta">
                <BarChart3 size={14} />
                <span>{timeframe === "1W" ? "周线" : "日线"} · 本地缓存 · 买卖点</span>
              </div>
              <LibraryInlineChart
                episodeId={episode.id}
                viewportKey={`${episode.id}:${timeframe}:${chartCandles[0]?.time ?? ""}:${chartCandles.at(-1)?.time ?? ""}`}
                focusRange={{ start: episode.startedAt, end: episode.endedAt }}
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
              <strong>
                {dailyReadStatuses?.[selectedEntry.instrument.id] === "storage-error"
                  ? "日线读取失败"
                  : "本地尚无行情"}
              </strong>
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
              onSave={async (record) => {
                await onSaveReview(record);
                if (!record.review.completed && !record.review.deferredReason) markPending(record.episodeId);
              }}
              onComplete={onComplete}
              {...reviewExtras?.(episode)}
            />
          ) : (
            <section className="episode-review-editor" aria-label="正在读取当前回合复盘" aria-live="polite">
              正在读取本机复盘记录…
            </section>
          )}

          {episode.executions.some((execution) => execution.source.sourceReport) && (
            <section className="simulation-source-report" aria-label="模拟交易源报告">
              <h3>TradingView 源报告</h3>
              <p>报告字段仅作来源对照，不并入本地成交账本的计算。</p>
              {episode.executions
                .filter((execution) => execution.source.sourceReport)
                .map((execution) => (
                  <details key={execution.id}>
                    <summary>
                      交易 {execution.source.sourceTradeId} · 报告净盈亏{" "}
                      {money(execution.source.sourceReport!.netPnl, selectedEntry.instrument.currency)}
                    </summary>
                    <dl>
                      <div>
                        <dt>报告收益率</dt>
                        <dd>{execution.source.sourceReport!.returnPercent}%</dd>
                      </div>
                      <div>
                        <dt>持仓 K 线</dt>
                        <dd>{execution.source.sourceReport!.durationBars}</dd>
                      </div>
                    </dl>
                  </details>
                ))}
            </section>
          )}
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
                <div className="library-execution-row" data-testid="library-execution-row" key={execution.id}>
                  <span>
                    <Clock3 size={12} />
                    {formatEpisodeExecutionDate(execution)}
                    {execution.source.sourceTimestampText && (
                      <small title={`原始时间（${execution.source.sourceTimezone ?? "来源时区"}）`}>
                        {execution.source.sourceTimestampText}
                      </small>
                    )}
                  </span>
                  <b className={execution.side === "buy" ? "positive" : "negative"}>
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
