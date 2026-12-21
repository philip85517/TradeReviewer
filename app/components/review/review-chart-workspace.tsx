"use client";

import { formatLibraryMoney, formatUnsignedLibraryMoney } from "../library/library-money";
import { CalendarDays, CircleDollarSign } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { EpisodeNotesProps } from "./episode-notes-panel";

import type {
  DrawingCommand,
  DrawingHistory,
} from "../../lib/chart/drawing-commands";
import {
  canRedoDrawingAtCursor,
  canUndoDrawingAtCursor,
} from "../../lib/chart/drawing-commands";
import {
  visibleDrawingsAtCursor,
  type DrawingTool,
} from "../../lib/chart/drawings";
import type { TimeframeAvailability } from "../../lib/market/availability";
import { candleKnowledgeAt, type Candle, type Timeframe } from "../../lib/market/types";
import type { PositionLedgerSnapshot } from "../../lib/replay/position-ledger";
import type { PositionPathMetrics } from "../../lib/replay/position-path-metrics";
import {
  formatBeijingDateTime,
  formatReplayCursor,
} from "../../lib/replay/format-time";
import type {
  EpisodePlan,
  EpisodeReviewRecord,
} from "../../lib/reviews/types";
import type { ChartSettings } from "../../lib/storage/chart-settings";
import {
  executionFeeCurrency,
  type Instrument,
  type TradeExecution,
} from "../../lib/trades/types";
import type { StatementEvent } from "../../lib/import/monthly-statement";
import { ChartToolbar } from "../chart/chart-toolbar";
import { DrawingLayersPanel } from "../chart/drawing-layers-panel";
import { DrawingToolbar } from "../chart/drawing-toolbar";
import type { SearchableInstrument } from "../chart/instrument-search-popover";
import type { MarketDataDetails } from "../chart/market-data-popover";
import { ReplayChart, type ReplayChartRevealRequest } from "../chart/replay-chart";
import {
  groupExecutionsByCandle,
  mapExecutionsToCandles,
} from "../../lib/replay/execution-markers";
import type {
  ReviewChartLocateRequest,
  ReviewChartLocateResult,
} from "../../lib/replay/chart-location";
import { useFullscreen } from "../chart/use-fullscreen";
import { ReplayControls } from "../replay/replay-controls";
import { ReviewSidePanel } from "./review-side-panel";

export type ReviewChartViewModel = {
  source: "demo" | "imported";
  tradeNature?: "live" | "simulation" | "unknown";
  simulationRunId?: string;
  historyMode?: "history" | "replay";
  episodeId: string;
  instrument: Instrument;
  timeframe: Timeframe;
  timeframeAvailability: TimeframeAvailability;
  cursor: string;
  candles: Candle[];
  executions: TradeExecution[];
  focusedExecutions?: TradeExecution[];
  positionEvents?: StatementEvent[];
  position: PositionLedgerSnapshot;
  pathMetrics: PositionPathMetrics;
  canGoBack: boolean;
  canGoForward: boolean;
  canGoToNextExecution: boolean;
  replayError: string | null;
  replayNotice?: string | null;
  dataDetails: MarketDataDetails[];
  refreshDisabledReason: string | undefined;
};

export type { ReviewChartLocateRequest, ReviewChartLocateResult } from "../../lib/replay/chart-location";

export type EpisodeOption = {
  id: string;
  label: string;
  startedAt: string;
  endedAt?: string;
  status: "open" | "closed";
  contextLabel?: string;
};

type Props = {
  onCompleteReview?: () => void;
  reviewExtras?: Pick<EpisodeNotesProps, "ruleContent" | "suggestions">;
  model: ReviewChartViewModel;
  episodeOptions: EpisodeOption[];
  playing: boolean;
  speed: number;
  activeTool: DrawingTool;
  drawingHistory: DrawingHistory;
  selectedDrawingId: string | null;
  layersOpen: boolean;
  settings: ChartSettings;
  instruments: SearchableInstrument[];
  review?: EpisodeReviewRecord;
  visiblePlan?: EpisodePlan;
  activePanelTab: "stats" | "notes";
  drawerOpen: boolean;
  onInspectData?: () => void;
  onEpisodeChange: (episodeId: string) => void;
  onTimeframeChange: (timeframe: Timeframe) => void;
  onSelectInstrument: (instrumentId: string) => void;
  onRefreshMarketData: () => void;
  onToggleLayers: () => void;
  onSettingsChange: (settings: ChartSettings) => void;
  onToolChange: (tool: DrawingTool) => void;
  onDrawingCommand: (command: DrawingCommand) => void;
  onSelectDrawing: (id: string | null) => void;
  onUndoDrawing: () => void;
  onRedoDrawing: () => void;
  onClearDrawings: () => void;
  onToggleAllDrawings: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onNextExecution: () => void;
  onTogglePlay: () => void;
  onHistoryModeChange?: (mode: "history" | "replay") => void;
  onSpeedChange: (speed: number) => void;
  onActivePanelTabChange: (tab: "stats" | "notes") => void;
  onDrawerOpenChange: (open: boolean) => void;
  onSaveReview: (record: EpisodeReviewRecord) => Promise<void>;
  revealRequest?: ReplayChartRevealRequest;
  /** Optional direct location request from the stock rail. */
  locateRequest?: ReviewChartLocateRequest;
  onLocateResult?: (result: ReviewChartLocateResult) => void;
  onLocateTimeframeChange?: (timeframe: Timeframe) => void;
};

function money(value: string, currency: string) {
  return formatLibraryMoney(value, currency, "always");
}

function dateTime(value: string) {
  return formatBeijingDateTime(value);
}

export function executionTimestampLabel(execution: TradeExecution) {
  if (execution.source.timePrecision === "date-only") {
    return `${execution.source.sourceTimestampText ?? "日期未知"} · 仅日期，日线定位`;
  }
  if (execution.source.sourceTimeKind === "order") {
    return `${execution.source.sourceTimestampText ?? execution.executedAt} · 原件为下单时间，不能定位成交分钟`;
  }
  return dateTime(execution.executedAt);
}

function fee(value: string, currency: string) {
  return formatUnsignedLibraryMoney(value, currency);
}

/** A demo fill after the latest known close is waiting for its first bar. */
function isDemoFillAwaitingFirstClose(
  execution: TradeExecution,
  latestCandle: Candle | undefined,
  cursor: string,
) {
  const executionTime = Date.parse(execution.executedAt);
  const latestCandleTime = latestCandle ? Date.parse(candleKnowledgeAt(latestCandle)) : NaN;
  const cursorTime = Date.parse(cursor);
  // A fill at the close belongs to the next interval, which is still hidden.
  return execution.source.tradingSession !== "grey-market" &&
    execution.source.timePrecision !== "date-only" &&
    execution.source.sourceTimeKind !== "date" &&
    execution.source.sourceTimeKind !== "order" &&
    Number.isFinite(executionTime) &&
    Number.isFinite(latestCandleTime) &&
    Number.isFinite(cursorTime) &&
    executionTime >= latestCandleTime && executionTime <= cursorTime;
}

function executionSource(execution: TradeExecution) {
  const source = execution.source;
  return [
    source.platform,
    source.sheet,
    `第 ${source.row} 行`,
  ].filter(Boolean).join(" · ");
}

export function ReviewChartWorkspace({
  model,
  episodeOptions,
  playing,
  speed,
  activeTool,
  drawingHistory,
  selectedDrawingId,
  layersOpen,
  settings,
  instruments,
  review,
  visiblePlan,
  activePanelTab,
  drawerOpen,
  onInspectData,
  onEpisodeChange,
  onTimeframeChange,
  onSelectInstrument,
  onRefreshMarketData,
  onToggleLayers,
  onSettingsChange,
  onToolChange,
  onDrawingCommand,
  onSelectDrawing,
  onUndoDrawing,
  onRedoDrawing,
  onClearDrawings,
  onToggleAllDrawings,
  onPrevious,
  onNext,
  onNextExecution,
  onTogglePlay,
  onHistoryModeChange,
  onSpeedChange,
  onActivePanelTabChange,
  onDrawerOpenChange,
  onSaveReview,
  onCompleteReview,
  reviewExtras,
  revealRequest,
  locateRequest,
  onLocateResult,
  onLocateTimeframeChange,
}: Props) {
  const [overview, setOverview] = useState<{episodeId: string; showAll: boolean}>({episodeId:"",showAll:false});
  const showAll = overview.episodeId === model.episodeId && overview.showAll;
  const focusedEpisode = episodeOptions.find(episode => episode.id === model.episodeId);
  const focusRangeStart = !showAll ? focusedEpisode?.startedAt : undefined;
  const focusRangeEnd = !showAll ? focusedEpisode?.endedAt : undefined;
  const focusRange = useMemo(
    () => focusRangeStart
      ? { start: focusRangeStart, end: focusRangeEnd }
      : undefined,
    [focusRangeEnd, focusRangeStart],
  );
  const workspaceRef = useRef<HTMLElement>(null);
  const fullscreen = useFullscreen(workspaceRef);
  const knowledgeVisibleDrawings = useMemo(
    () =>
      drawingHistory.present.filter((drawing) => {
        const visibleOnTimeframe =
          drawing.visibleOn === "all" ||
          drawing.visibleOn.includes(model.timeframe);
        return (
          drawing.createdAtCursor <= model.cursor &&
          visibleOnTimeframe
        );
      }),
    [drawingHistory.present, model.cursor, model.timeframe],
  );
  const chartDrawings = useMemo(
    () =>
      visibleDrawingsAtCursor(
        drawingHistory.present,
        model.cursor,
        model.timeframe,
      ),
    [drawingHistory.present, model.cursor, model.timeframe],
  );
  const allDrawingsLocked =
    knowledgeVisibleDrawings.length > 0 &&
    knowledgeVisibleDrawings.every((drawing) => drawing.locked);
  const canUndo = canUndoDrawingAtCursor(
    drawingHistory,
    model.cursor,
    model.timeframe,
  );
  const canRedo = canRedoDrawingAtCursor(
    drawingHistory,
    model.cursor,
    model.timeframe,
  );
  const latestCandle = model.candles.at(-1);
  const mappedExecutionIds = new Set(mapExecutionsToCandles(model.candles, model.executions).map(marker => marker.executionId));
  const executionGroups = useMemo(
    () => groupExecutionsByCandle(model.candles, model.executions),
    [model.candles, model.executions],
  );
  const unmatchedExecutions = model.executions.filter(execution => !mappedExecutionIds.has(execution.id));
  const greyMarketExecutions = unmatchedExecutions.filter(execution => execution.source.tradingSession === "grey-market");
  const timestampedExecutions = model.source === "demo"
    ? unmatchedExecutions.filter(execution => isDemoFillAwaitingFirstClose(execution, latestCandle, model.cursor))
    : [];
  const missingMarketExecutions = unmatchedExecutions.filter(execution =>
    execution.source.tradingSession !== "grey-market" && !timestampedExecutions.includes(execution),
  );
  const pnlPositive = Number(model.position.netPnl) >= 0;
  const pnlAvailable = !model.position.accuracy;
  const quantityAvailable = model.position.quantityKnown !== false && !model.position.accuracy?.reasons.some(reason => ["ambiguous-opening", "ambiguous-event-order", "history-incomplete"].includes(reason));
  const feeCurrencies = new Set(model.executions.map(executionFeeCurrency));
  const feeCurrency = feeCurrencies.size === 1
    ? [...feeCurrencies][0]
    : model.executions.length === 0
      ? model.instrument.currency
      : undefined;
  const settlementCurrencyMismatch = model.position.accuracy?.reasons.includes("settlement-currency-mismatch");
  const instrumentLabel = `${model.instrument.name}（${model.instrument.symbol}）`;
  const visibleSourceReport = [...model.executions]
    .reverse()
    .find((execution) => execution.source.sourceReport)?.source.sourceReport;
  const episodeStartedAt =
    episodeOptions.find((episode) => episode.id === model.episodeId)
      ?.startedAt ?? model.cursor;
  const [locateResult, setLocateResult] = useState<ReviewChartLocateResult | null>(null);
  const activeLocateResult = locateResult?.requestId === locateRequest?.requestId
    ? locateResult
    : null;
  const handleLocateResult = (result: ReviewChartLocateResult) => {
    setLocateResult(result);
    onLocateResult?.(result);
  };

  return (
    <>
      <section
        ref={workspaceRef}
        className="review-workspace"
        aria-label="交易复盘图表工作区"
      >
        <header className="review-chart-heading">
          <div>
            <span className="eyebrow">
              {model.source === "demo"
                ? "演示回放"
                : model.tradeNature === "simulation"
                  ? "TradingView · 模拟盘"
                  : "本地导入"}
            </span>
            <h1>{instrumentLabel}</h1>
          </div>
          <label className="episode-selector">
            <span>交易回合</span>
            <select
              aria-label="交易回合"
              value={model.episodeId}
              onChange={(event) => onEpisodeChange(event.target.value)}
            >
              {episodeOptions.map((episode) => (
                <option key={episode.id} value={episode.id}>
                  {episode.label} · {episode.contextLabel ?? (episode.status === "closed" ? "已平仓" : "持仓中")}
                </option>
              ))}
            </select>
          </label>
          {onInspectData && <button className="stock-data-entry" onClick={onInspectData}>检查/修复数据</button>}
        </header>

        {model.tradeNature === "simulation" && (
          <div className="tradingview-replay-notice" data-testid="tradingview-replay-notice">
            <strong>模拟盘回放</strong>
            <span>
              成交日期按 TradingView 导出记录保留；游标回放只显示当前时点已知的行情与成交。
            </span>
            {model.simulationRunId && <small>运行 {model.simulationRunId}</small>}
          </div>
        )}

        {visibleSourceReport && model.tradeNature === "simulation" && (
          <div className="tradingview-source-report" data-testid="tradingview-source-report">
            <div>
              <span>TradingView 报告净盈亏</span>
              <strong className={Number(visibleSourceReport.netPnl) >= 0 ? "positive" : "negative"}>
                {money(visibleSourceReport.netPnl, model.instrument.currency)}
              </strong>
            </div>
            <div>
              <span>报告收益率</span>
              <strong>{visibleSourceReport.returnPercent}%</strong>
            </div>
            <div>
              <span>持仓 K 线</span>
              <strong>{visibleSourceReport.durationBars}</strong>
            </div>
            <small>报告字段仅作来源对照，不并入本地成交账本的计算。</small>
          </div>
        )}

        <ChartToolbar
          timeframe={model.timeframe}
          timeframeAvailability={model.timeframeAvailability}
          onTimeframeChange={onTimeframeChange}
          instruments={instruments}
          onSelectInstrument={onSelectInstrument}
          dataDetails={model.dataDetails}
          onRefreshMarketData={onRefreshMarketData}
          refreshDisabledReason={model.refreshDisabledReason}
          layersOpen={layersOpen}
          layersDisabledReason={
            knowledgeVisibleDrawings.length === 0
              ? "当前游标和周期暂无绘图"
              : undefined
          }
          onToggleLayers={onToggleLayers}
          fullscreen={fullscreen}
          settings={settings}
          onSettingsChange={onSettingsChange}
          symbol={model.instrument.symbol}
          instrumentName={model.instrument.name}
          market={model.instrument.market}
        />

        <div className="chart-layout">
          <DrawingToolbar
            activeTool={activeTool}
            canUndo={canUndo}
            canRedo={canRedo}
            allLocked={allDrawingsLocked}
            onToolChange={onToolChange}
            onUndo={onUndoDrawing}
            onRedo={onRedoDrawing}
            onToggleLock={onToggleAllDrawings}
            onClear={onClearDrawings}
          />
          <div className="chart-column">
            {model.historyMode && (
              <div className="history-mode-bar" aria-label="行情查看模式">
                <button type="button" aria-pressed={model.historyMode === "history"} onClick={() => onHistoryModeChange?.("history")}>完整历史</button>
                <button type="button" aria-pressed={model.historyMode === "replay"} onClick={() => onHistoryModeChange?.("replay")}>逐根回放</button>
                <span>已展示 {model.candles.length} 根 K 线{model.candles.length ? ` · ${model.candles[0].time.slice(0, 10)} 至 ${latestCandle!.time.slice(0, 10)}` : ""}</span>
                <button type="button" aria-pressed={!showAll} onClick={() => setOverview({episodeId:model.episodeId,showAll:!showAll})}>{showAll ? "聚焦本回合" : "展开全部行情"}</button>
                <span>{model.historyMode === "history" ? "快速回顾 · 当前回合；需要重新判断时可进入逐根回放" : "决策训练 · 游标之后的数据已隐藏"}</span>
              </div>
            )}
            {missingMarketExecutions.length > 0 && (
              <p className="unmatched-execution-notice" role="status">{missingMarketExecutions.length} 笔成交无对应 K 线：成交所在区间缺少行情，成交明细仍保留。</p>
            )}
            {timestampedExecutions.length > 0 && (
              <p className="unmatched-execution-notice" role="status">
                {timestampedExecutions.length} 笔成交尚无对应收盘柱{settings.showExecutions ? "，已按时间标记" : "，成交标记已关闭"}。
              </p>
            )}
            {greyMarketExecutions.length > 0 && (
              <p className="unmatched-execution-notice" role="status">{greyMarketExecutions.length} 笔暗盘成交：暂无对应暗盘行情，不绘制到普通 K 线上；成交明细仍保留。</p>
            )}
            {model.replayNotice && <div className="replay-context-notice" role="alert">{model.replayNotice}{onInspectData && <button type="button" onClick={onInspectData}>检查历史行情</button>}</div>}
            <div className="position-strip">
              <div className="position-primary">
                <span className={`live-dot ${playing ? "playing" : ""}`} />
                <span
                  data-testid="replay-cursor"
                  data-cursor={model.cursor}
                >
                  {formatReplayCursor(model.cursor)}
                </span>
                <strong>{latestCandle?.close.toFixed(2) ?? "—"}</strong>
                <span className="currency-label">
                  {model.instrument.currency}
                </span>
              </div>
              <div className="position-stats">
                <span>持仓 <b>{quantityAvailable ? model.position.quantity : "待核对"}</b></span>
                <span>均价 <b>{pnlAvailable ? Number(model.position.averageCost).toFixed(2) : settlementCurrencyMismatch ? "币种待换算" : "待补齐成本"}</b></span>
                <span>净盈亏 <b data-testid="net-pnl" className={pnlPositive ? "positive" : "negative"}>{pnlAvailable ? money(model.position.netPnl, model.instrument.currency) : settlementCurrencyMismatch ? "币种待换算" : "历史不完整"}</b></span>
                <details className="secondary-position-stats"><summary>更多指标</summary><div>
                  <span>浮动盈亏 <b>{pnlAvailable ? money(model.position.unrealizedPnl, model.instrument.currency) : "—"}</b></span>
                  <span>已实现 <b>{pnlAvailable ? money(model.position.realizedPnl, model.instrument.currency) : "—"}</b></span>
                  <span>收益率 <b>{pnlAvailable ? `${Number(model.position.returnPercent).toFixed(2)}%` : "—"}</b></span>
                </div></details>
              </div>
            </div>

            {!pnlAvailable && <p role="status">持仓历史、成本或费用尚未补齐，盈亏及成本线暂不展示。{settlementCurrencyMismatch ? "报价币种与结算币种不同，未换算汇率，盈亏不可用。" : model.position.accuracy?.reasons.includes("ambiguous-opening") ? "首笔卖出缺少期初持仓或明确卖空依据，持仓方向待核对。" : ""}</p>}
            <ReplayChart
              episodeId={model.episodeId}
              focusRange={focusRange}
              timeframe={model.timeframe}
              viewportKey={JSON.stringify([model.instrument.id, model.episodeId, model.timeframe, model.historyMode, showAll])}
              candles={model.candles}
              executions={model.historyMode === "history" && !showAll ? model.focusedExecutions ?? model.executions : model.executions}
              positionEvents={model.positionEvents}
              cursor={model.cursor}
              averageCost={Number(model.position.averageCost)}
              drawings={chartDrawings}
              activeTool={activeTool}
              settings={pnlAvailable ? settings : { ...settings, showAverageCost: false }}
              selectedDrawingId={selectedDrawingId}
              plannedRiskAmount={visiblePlan?.plannedRiskAmount}
              currency={model.instrument.currency}
              revealRequest={model.source === "demo" ? revealRequest : undefined}
              locateRequest={locateRequest}
              onLocateResult={handleLocateResult}
              onLocateTimeframeChange={onLocateTimeframeChange}
              onSelectDrawing={onSelectDrawing}
              onCommand={onDrawingCommand}
            />
            {activeLocateResult && (
              <p
                className="chart-location-status"
                data-testid="chart-location-status"
                role="status"
              >
                {activeLocateResult.status === "located"
                  ? model.source === "demo"
                    ? "已定位到这笔成交。"
                    : `已定位到 ${activeLocateResult.timeframe === "1D" ? "目标交易日" : "目标成交 K 线"}，已高亮成交。`
                  : activeLocateResult.status === "needs-daily"
                    ? "当前周期无法可靠定位成交，正在请求目标交易日的日线。"
                    : activeLocateResult.status === "missing"
                      ? <>
                          <span>目标交易日缺少日线行情，未跳转到邻近日。</span>
                          <button type="button" className="secondary-action" onClick={onRefreshMarketData}>更新此股数据</button>
                        </>
                      : "该成交当前不可见，未改变回放可见边界。"}
              </p>
            )}

            {layersOpen && (
              <DrawingLayersPanel
                drawings={knowledgeVisibleDrawings}
                onCommand={onDrawingCommand}
                onSelectDrawing={onSelectDrawing}
                selectedDrawingId={selectedDrawingId}
              />
            )}

            <div className="chart-footer">
              {model.historyMode !== "history" && <ReplayControls
                playing={playing}
                speed={speed}
                canGoBack={model.canGoBack}
                canGoForward={model.canGoForward}
                canGoToNextExecution={model.canGoToNextExecution}
                onPrevious={onPrevious}
                onNext={onNext}
                onNextExecution={onNextExecution}
                onTogglePlay={onTogglePlay}
                onSpeedChange={onSpeedChange}
              />}
              <div className="replay-status">
                {model.replayError && (
                  <span className="replay-error" role="alert">
                    {model.replayError}
                  </span>
                )}
                <CalendarDays size={14} />
                <span>{model.historyMode === "history" ? "完整历史：已展示本地已下载行情，不代表缺口已补齐" : "逐根回放：游标之后的数据已隐藏"}</span>
                <span className="status-separator">·</span>
                <CircleDollarSign size={14} />
                <span>
                  费用 {model.executions.some(e => e.source.feeStatus === "unknown") ? "待核对" : feeCurrency ? money(model.position.fees, feeCurrency) : "币种待核对"}
                </span>
              </div>
            </div>

            {executionGroups.length > 0 && (
              <details className="execution-marker-groups">
                <summary>图表标记（{executionGroups.length} 组，按 K 线与方向）</summary>
                <ol>
                  {executionGroups.map((group) => (
                    <li
                      key={`${group.candleTime}:${group.side}:${group.accountId}:${group.scopeKey}`}
                      data-candle-time={group.candleTime}
                    >
                      <details>
                        <summary>
                          <b>{group.side === "buy" ? "B" : "S"}{group.fillCount > 1 ? ` ×${group.fillCount}` : ""}</b>
                          <span> · {group.candleTime.slice(0, 10)} · {group.fillCount} 笔成交</span>
                        </summary>
                        <ol>
                          {group.executions.map((execution) => (
                            <li key={execution.id} data-execution-id={execution.id}>
                              <b>{execution.side === "buy" ? "买入" : "卖出"}</b>
                              <span>{execution.quantity} × {execution.price}</span>
                              <small>原件 {executionSource(execution)}</small>
                            </li>
                          ))}
                        </ol>
                      </details>
                    </li>
                  ))}
                </ol>
              </details>
            )}

            <details className="execution-details" open={unmatchedExecutions.length > 0 ? true : undefined}>
              <summary>当前游标成交明细（{model.executions.length}）</summary>
              {model.executions.length === 0 ? (
                <p>游标之前尚无成交。</p>
              ) : (
                <ol>
                  {model.executions.map((execution) => {
                    const dateOnly =
                      execution.source.timePrecision === "date-only";
                    const sourceTimestamp =
                      execution.source.sourceTimestampText;
                    return (
                      <li
                        key={execution.id}
                        data-execution-id={execution.id}
                        data-locate-highlighted={locateRequest?.executionId === execution.id ? "true" : undefined}
                        aria-current={locateRequest?.executionId === execution.id ? "location" : undefined}
                      >
                        <time
                          dateTime={dateOnly ? undefined : execution.executedAt}
                        >
                          {executionTimestampLabel(execution)}
                        </time>
                        <b>{execution.side === "buy" ? "买入" : "卖出"}</b>
                        {!mappedExecutionIds.has(execution.id) && <strong>
                          {execution.source.tradingSession === "grey-market"
                            ? "暗盘成交，暂无对应暗盘行情"
                            : timestampedExecutions.includes(execution)
                              ? `尚无对应收盘柱${settings.showExecutions ? "，已按时间标记" : "，成交标记已关闭"}`
                              : "未匹配行情，成交明细仍保留"}
                        </strong>}
                        <span>
                          {execution.quantity} × {execution.price}
                        </span>
                        <span>
                          费用 {execution.source.feeStatus === "unknown" ? "待核对" : fee(execution.fee, executionFeeCurrency(execution))}
                        </span>
                        <small>来源 {executionSource(execution)}</small>
                        <small>
                          时区 {execution.source.sourceTimezone ?? "未记录"}
                        </small>
                        {!dateOnly && sourceTimestamp && (
                          <small
                            title={`原始时间（${execution.source.sourceTimezone ?? "来源时区"}）`}
                          >
                            {sourceTimestamp}
                          </small>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </details>
          </div>
        </div>
      </section>

      <ReviewSidePanel
        instrumentLabel={instrumentLabel}
        currency={model.instrument.currency}
        metrics={model.pathMetrics}
        review={review}
        visiblePlan={visiblePlan}
        episodeId={model.episodeId}
        instrumentId={model.instrument.id}
        knowledgeCursor={model.cursor}
        episodeStartedAt={episodeStartedAt}
        replayComplete={episodeOptions.find((episode) => episode.id === model.episodeId)?.status === "closed" && model.candles.length > 0 && !model.canGoForward && !model.canGoToNextExecution}
        activeTab={activePanelTab}
        onActiveTabChange={onActivePanelTabChange}
        onSaveReview={onSaveReview}
        onComplete={onCompleteReview}
        reviewExtras={reviewExtras}
        drawerOpen={drawerOpen}
        onDrawerOpenChange={onDrawerOpenChange}
      />
    </>
  );
}
