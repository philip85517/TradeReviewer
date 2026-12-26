"use client";

import { flushSync } from "react-dom";
import {
  CANONICAL_CAPTURE_FRAME,
  copyChartOptions,
  renderCanonicalChartCapture,
  type CanonicalCaptureScene,
} from "./canonical-chart-capture";
import {
  executionDisplayTime,
  type ChartTimelineData,
  type ReplayChartMarker,
} from "./replay-execution-markers";
import { chartTime, isTimeAnchoredExecution } from "./replay-chart-time";
import {
  createExecutionMarkerPrimitive,
  type ReplayExecutionMarkerPrimitive,
} from "./replay-marker-primitive";
export { executionDisplayTime, createExecutionMarkerPrimitive };
export type { ChartTimelineData, ReplayChartMarker, ReplayExecutionMarkerPrimitive };
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { IChartApi, IPriceLine, ISeriesApi, Time, TickMarkType } from "lightweight-charts";

import type {
  DrawingTool,
  NormalizedDrawing,
} from "../../lib/chart/drawings";
import type { DrawingCommand } from "../../lib/chart/drawing-commands";
import type { StatementEvent } from "../../lib/import/monthly-statement";
import type { Candle, Timeframe } from "../../lib/market/types";
import type { ChartSettings } from "../../lib/storage/chart-settings";
import { formatPrice } from "../../lib/market/format-price";
import type { TradeExecution } from "../../lib/trades/types";
import type {
  ReviewChartLocateRequest,
  ReviewChartLocateResult,
} from "../../lib/replay/chart-location";
import { resolveExecutionChartLocation } from "../../lib/replay/chart-location";
import { episodeViewport, type EpisodeViewport } from "../../lib/reviews/episode-viewport";
import {
  DrawingCanvas,
  type ChartCoordinateAdapter,
  type ChartPlotBounds,
  type DrawingCanvasHandle,
} from "./drawing-canvas";
import {
  fitChartToCandles,
  mountReplayChartLifecycle,
  type ReplayChartClickParam,
  type ReplayChartCrosshairHandler,
} from "./replay-chart-lifecycle";
import {
  calculatePlanPriceRange,
  planPriceLineOptions,
  validPlanPriceLines,
  useReplayChartPlanLineLayout,
  useReplayChartPlanLineResources,
  type PlanPriceLine,
} from "./replay-chart-plan-lines";
import {
  calculateReplayRevealPlan,
  priceRangeIncludingValues,
} from "./replay-chart-reveal";
import {
  buildPreparedReplayChartMarkers,
  chartCandleData,
  replayChartColors,
  replayVolumeData,
  useChartGeneration,
  useValueSnapshot,
  validCandles,
} from "./replay-chart-observation";
import { CrosshairHud, type CrosshairHudHandle } from "./replay-chart-crosshair";
import {
  chartTickLabel,
  chartTimeLabel,
  correctedWorkingViewport,
  logicalRangeForUpdatedCandles,
  logicalRangeForVisibleTimes,
  timeframeFromViewportKey,
  viewportIdentity,
  type LogicalRange,
  type VisibleTimeRange,
} from "./replay-chart-viewport";
import {
  useReplayChartCoordinateAdapter,
  useReplayChartCoordinateProbe,
} from "./replay-chart-coordinate";

export { buildReplayChartMarkers, createChartObservationSlot } from "./replay-chart-observation";
export { chartTickLabel } from "./replay-chart-viewport";

export type ChartViewport = {
  version: 1;
  logicalRange: { from: number; to: number } | null;
  barSpacing: number;
  rightOffset: number;
  width: number;
  height: number;
  priceRange?: { from: number; to: number };
  priceScaleOptions?: { mode: number; invertScale: boolean; autoScale: boolean; scaleMargins: { top: number; bottom: number } };
  imageFrame?: typeof CANONICAL_CAPTURE_FRAME;
};

export type ChartCapture = {
  imageDataUrl: string;
  viewport: ChartViewport;
  /** Present when visible text/drawings touch the capture boundary. */
  warnings?: string[];
};

export type ChartHandle = {
  capture: () => Promise<ChartCapture>;
  /** Resolve after pending chart invalidations have been drawn synchronously. */
  flush: () => Promise<void>;
  getViewport: () => ChartViewport;
  restoreViewport: (viewport: ChartViewport) => void;
  /** Keep a previously visible right edge in view after older candles are backfilled. */
  restoreWorkingViewport?: (viewport: ChartViewport) => void;
  fitAll: () => void;
  fitPlanPrices?: () => void;
};

type Props = {
  candles: Candle[];
  executions: TradeExecution[];
  positionEvents?: StatementEvent[];
  cursor: string;
  averageCost: number;
  planLinesEditable?: boolean;
  onPlanPriceChange?: (id: string, price: string) => void;
  onPlanInteractionStart?: () => void;
  onPlanPriceSelect?: (id: string) => void;
  planPriceLines?: PlanPriceLine[];
  hidePlanPriceAction?: boolean;
  drawings: NormalizedDrawing[];
  activeTool: DrawingTool;
  settings: ChartSettings;
  episodeId: string;
  timeframe?: Timeframe;
  viewportKey?: string;
  phaseKey?: string;
  focusRange?: EpisodeViewport;
  revealRequest?: ReplayChartRevealRequest;
  avoidMarkerCandleOverlap?: boolean;
  locateRequest?: ReviewChartLocateRequest;
  onLocateResult?: (result: ReviewChartLocateResult) => void;
  onLocateTimeframeChange?: (timeframe: Timeframe) => void;
  onExecutionSelect?: (executionId: string) => void;
  onReady?: (handle: ChartHandle | null) => void;
  selectedDrawingId: string | null;
  plannedRiskAmount: string | undefined;
  currency: string;
  onSelectDrawing: (id: string | null) => void;
  onCommand: (command: DrawingCommand) => void;
};

const EMPTY_POSITION_EVENTS: StatementEvent[] = [];

export type ReplayChartRevealRequest = {
  id: number;
  time: string;
  /** Omit for a replay step. A new period starts at null or restores its own view. */
  timeframeViewport?: ChartViewport | null;
};

export function ReplayChart({
  candles,
  executions,
  positionEvents = EMPTY_POSITION_EVENTS,
  cursor,
  averageCost,
  planPriceLines,
  hidePlanPriceAction = false,
  planLinesEditable = false,
  onPlanPriceChange,
  onPlanInteractionStart,
  onPlanPriceSelect,
  drawings,
  activeTool,
  settings,
  episodeId,
  timeframe = "1D",
  viewportKey = episodeId,
  phaseKey,
  focusRange,
  revealRequest,
  avoidMarkerCandleOverlap = false,
  locateRequest,
  onLocateResult,
  onLocateTimeframeChange,
  onExecutionSelect,
  onReady,
  selectedDrawingId,
  plannedRiskAmount,
  currency,
  onSelectDrawing,
  onCommand,
}: Props) {
  const planHitControls = useRef(new Map<string, HTMLButtonElement>());
  const planDrag = useRef<{id:string;original:string;pointerId:number} | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const executionMarkerPrimitiveRef = useRef<ReplayExecutionMarkerPrimitive | null>(null);
  const costLineRef = useRef<IPriceLine | null>(null);
  const drawingCanvasRef = useRef<DrawingCanvasHandle | null>(null);
  const crosshairHudRef = useRef<CrosshairHudHandle | null>(null);
  const chartHandleRef = useRef<ChartHandle | null>(null);
  const candlesRef = useRef(candles);
  const drawingsRef = useRef(drawings);
  const onExecutionSelectRef = useRef(onExecutionSelect);
  const visibleExecutionIdsRef = useRef<Set<string>>(new Set());
  const chartClickHandlerRef = useRef<((param: ReplayChartClickParam) => void) | null>(null);
  const crosshairHandlerRef = useRef<ReplayChartCrosshairHandler | null>(null);
  const visibleLogicalRangeHandlerRef = useRef<(() => void) | null>(null);
  const viewportKeyRef = useRef(viewportKey);
  const viewportScopeRef = useRef(viewportIdentity(viewportKey));
  const focusRangeRef = useRef(focusRange);
  const appliedValidCandlesRef = useRef<Candle[]>([]);
  const coordinateAdapterRef = useRef<ChartCoordinateAdapter | null>(null);
  const chartSizeRef = useRef({ width: 0, height: 0 });
  const initialFitDoneRef = useRef(false);
  const waitingForUsableSizeRef = useRef(false);
  const captureRef = useRef<ChartHandle["capture"]>(async () => {
    throw new Error("图表尚未就绪");
  });
  const flushRef = useRef<ChartHandle["flush"]>(async () => undefined);
  const getViewportRef = useRef<ChartHandle["getViewport"]>(() => {
    throw new Error("图表尚未就绪");
  });
  const restoreViewportRef = useRef<ChartHandle["restoreViewport"]>(() => undefined);
  const fitAllRef = useRef<ChartHandle["fitAll"]>(() => undefined);
  const fitPlanPricesRef = useRef<() => void>(() => undefined);
  const fittedRef = useRef<string | null>(null);
  const locatedRequestRef = useRef<string | null>(null);
  const revealedRequestRef = useRef<number | null>(null);
  const unresolvedLocationAttemptRef = useRef<string | null>(null);
  const appliedCandleDataRef = useRef<ChartTimelineData[]>([]);
  const lastViewSnapshotRef = useRef<{
    data: ChartTimelineData[];
    logicalRange?: { from: number; to: number } | null;
    timeRange?: VisibleTimeRange | null;
  } | null>(null);
  const pendingLogicalRangeRef = useRef<LogicalRange | null>(null);
  const pendingRestoreRef = useRef(false);
  const pendingLogicalRangeVersionRef = useRef(0);
  const [chartReady, setChartReady] = useState(false);
  const [executionCandidates, setExecutionCandidates] = useState<string[]>([]);
  const [candidateScope, setCandidateScope] = useState({ episodeId, viewportKey, phaseKey, cursor });
  if (candidateScope.episodeId !== episodeId || candidateScope.viewportKey !== viewportKey ||
      candidateScope.phaseKey !== phaseKey || candidateScope.cursor !== cursor) {
    setCandidateScope({ episodeId, viewportKey, phaseKey, cursor });
    if (executionCandidates.length) setExecutionCandidates([]);
  }
  const [hoveredExecutionId, setHoveredExecutionId] = useState<string | null>(null);
  const [coordinateVersion, setCoordinateVersion] = useState(0);
  const scheduleCoordinateProbe = useReplayChartCoordinateProbe(
    { chart: chartRef, series: seriesRef, appliedValidCandles: appliedValidCandlesRef, chartSize: chartSizeRef },
    planPriceLines,
    chartReady,
    coordinateVersion,
    setCoordinateVersion,
  );

  const requestLogicalRange = useCallback((
    scale: ReturnType<IChartApi["timeScale"]>,
    range: LogicalRange,
    isRestore = false,
  ) => {
    const next = { from: range.from, to: range.to };
    pendingLogicalRangeRef.current = next;
    pendingRestoreRef.current = isRestore;
    pendingLogicalRangeVersionRef.current += 1;
    scale.setVisibleLogicalRange(next);
  }, []);

  const coordinateAdapter = useReplayChartCoordinateAdapter(chartRef, seriesRef, candles);

  const [plotBounds, setPlotBounds] = useState<ChartPlotBounds | undefined>();

  useLayoutEffect(() => {
    if (!chartReady) return;
    const chart = chartRef.current;
    const fullWidth = chartSizeRef.current.width;
    const fullHeight = chartSizeRef.current.height;
    if (!chart || fullWidth <= 0 || fullHeight <= 0) return;
    const measuredWidth = chart.timeScale().width?.();
    const measuredHeight = chart.panes?.()[0]?.getHeight?.();
    const nextBounds = {
      width: Number.isFinite(measuredWidth) && (measuredWidth as number) > 0
        ? Math.max(1, Math.min(fullWidth, measuredWidth as number))
        : fullWidth,
      height: Number.isFinite(measuredHeight) && (measuredHeight as number) > 0
        ? Math.max(1, Math.min(fullHeight, measuredHeight as number))
        : fullHeight,
    };
    setPlotBounds((current) => current?.width === nextBounds.width && current.height === nextBounds.height ? current : nextBounds);
  }, [chartReady, coordinateVersion]);

  useLayoutEffect(() => {
    candlesRef.current = candles;
    drawingsRef.current = drawings;
    const nextScope = viewportIdentity(viewportKey);
    if (viewportScopeRef.current !== nextScope) {
      viewportScopeRef.current = nextScope;
      pendingLogicalRangeRef.current = null;
      pendingRestoreRef.current = false;
      pendingLogicalRangeVersionRef.current += 1;
      lastViewSnapshotRef.current = null;
      fittedRef.current = null;
      initialFitDoneRef.current = false;
      waitingForUsableSizeRef.current = chartSizeRef.current.width < 400 || chartSizeRef.current.height < 180;
    }
    viewportKeyRef.current = viewportKey;
    focusRangeRef.current = focusRange;
    coordinateAdapterRef.current = coordinateAdapter;
    onExecutionSelectRef.current = onExecutionSelect;
  }, [candles, coordinateAdapter, drawings, focusRange, onExecutionSelect, viewportKey]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    return mountReplayChartLifecycle({
      container,
      refs: {
        chart: chartRef,
        series: seriesRef,
        volumeSeries: volumeSeriesRef,
        executionMarkerPrimitive: executionMarkerPrimitiveRef,
        costLine: costLineRef,
        chartClickHandler: chartClickHandlerRef,
        crosshairHandler: crosshairHandlerRef,
        visibleLogicalRangeHandler: visibleLogicalRangeHandlerRef,
        chartSize: chartSizeRef,
        initialFitDone: initialFitDoneRef,
        waitingForUsableSize: waitingForUsableSizeRef,
        fitted: fittedRef,
        viewportKey: viewportKeyRef,
        focusRange: focusRangeRef,
        pendingLogicalRange: pendingLogicalRangeRef,
        pendingRestore: pendingRestoreRef,
        pendingLogicalRangeVersion: pendingLogicalRangeVersionRef,
        appliedCandleData: appliedCandleDataRef,
        appliedValidCandles: appliedValidCandlesRef,
        visibleExecutionIds: visibleExecutionIdsRef,
        onExecutionSelect: onExecutionSelectRef,
      },
      requestLogicalRange,
      scheduleCoordinateProbe,
      viewportIdentity,
      timeframeFromViewportKey,
      chartTickLabel,
      priceFormatter: formatPrice,
      timeFormatter: chartTimeLabel,
      createExecutionMarkerPrimitive,
      onCrosshairCandle: value => crosshairHudRef.current?.setCrosshair(value),
      onHoveredExecutionId: next => setHoveredExecutionId(previous => previous === next ? previous : next),
      onExecutionCandidates: setExecutionCandidates,
      onCoordinateVersion: () => setCoordinateVersion(version => version + 1),
      onChartReady: () => setChartReady(true),
    });
  }, [requestLogicalRange, scheduleCoordinateProbe]);

  useEffect(() => {
    chartRef.current?.applyOptions({
      handleScroll: activeTool === "cursor",
      handleScale: activeTool === "cursor",
    });
  }, [activeTool, chartReady]);

  const prepared = useChartGeneration(episodeId, timeframe, candles, settings.showExecutions ? executions : []);
  const positionToken = useValueSnapshot(
    positionEvents.flatMap(event => [event.id, event.kind, event.date, event.quantity, event.displayTimePolicy]),
    () => positionEvents.map(event => ({ ...event })),
  );
  const { observation, candleSignature, mappingSignature } = prepared;
  const validChartCandles = observation.valid();
  const validCandleData = observation.data();
  const timelineData = prepared.timeline;
  // Location can still be requested while execution markers are hidden.
  // Observe the selected row separately from the visible-marker generation.
  const locateExecution = locateRequest ? executions.find(item => item.id === locateRequest.executionId) : undefined;
  const locateValues = locateExecution ? [locateExecution, locateExecution.id, locateExecution.executedAt,
    locateExecution.instrument.id, locateExecution.instrument.market, locateExecution.source.tradingSession,
    locateExecution.source.timePrecision, locateExecution.source.sourceTimeKind,
    locateExecution.source.marketCalendarDate, locateExecution.source.tradingDate, locateExecution.source.sourceTimestampText] : [];
  const locateToken = useValueSnapshot(locateValues, () => locateExecution);
  const highlightedExecutionId = locateRequest?.episodeId === episodeId &&
    executions.some((execution) =>
      execution.id === locateRequest.executionId &&
      execution.instrument.id === locateRequest.instrumentId,
    )
    ? locateRequest.executionId
    : undefined;
  const markerData = useMemo(
    () => settings.showExecutions
      ? buildPreparedReplayChartMarkers(
          executions,
          positionToken.data,
          highlightedExecutionId,
          observation,
        )
      : [],
    [observation, executions, highlightedExecutionId, positionToken, settings.showExecutions],
  );
  const focusRangeSignature = focusRange
    ? `${focusRange.start}\u0001${focusRange.end}`
    : "";

  const fitAll = useCallback(() => {
    if (!chartRef.current || appliedCandleDataRef.current.length === 0) return;
    fitChartToCandles(
      chartRef.current,
      appliedCandleDataRef.current.length,
      (range) => requestLogicalRange(chartRef.current!.timeScale(), range),
    );
    fittedRef.current = viewportIdentity(viewportKeyRef.current);
    const usable = chartSizeRef.current.width >= 400 && chartSizeRef.current.height >= 180;
    initialFitDoneRef.current = usable;
    waitingForUsableSizeRef.current = !usable;
    crosshairHudRef.current?.setCrosshair(null);
    setCoordinateVersion((version) => version + 1);
  }, [requestLogicalRange]);

  useLayoutEffect(() => {
    const candleSeries = seriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!chartReady || !candleSeries || !volumeSeries) return;

    const scale = chartRef.current?.timeScale();
    if (!scale) return;
    // Capture the user's logical range before setData. lightweight-charts may
    // otherwise reset it while replacing a series, especially when a refresh
    // temporarily returns an empty array.
    const preserveViewport = fittedRef.current === viewportIdentity(viewportKey);
    if (!preserveViewport) lastViewSnapshotRef.current = null;
    const pendingBeforeData = preserveViewport && pendingRestoreRef.current ? pendingLogicalRangeRef.current : null;
    const previousRange = preserveViewport
      ? scale?.getVisibleLogicalRange?.()
      : null;
    const previousTimeRange = preserveViewport
      ? scale?.getVisibleRange?.() as VisibleTimeRange | null | undefined
      : null;
    if (previousRange || previousTimeRange) {
      lastViewSnapshotRef.current = {
        data: appliedCandleDataRef.current,
        logicalRange: previousRange,
        timeRange: previousTimeRange,
      };
    }
    executionMarkerPrimitiveRef.current?.setMarkers([]);
    visibleExecutionIdsRef.current.clear();
    candleSeries.setData(
      timelineData.map((point) => point.open === undefined
        ? { time: point.time }
        : {
            time: point.time,
            open: point.open,
            high: point.high!,
            low: point.low!,
            close: point.close!,
          }),
    );
    volumeSeries.setData(replayVolumeData(validCandleData, replayChartColors(settings.colorScheme)));
    const snapshot = lastViewSnapshotRef.current;
    const restoredLogicalRange = snapshot?.logicalRange &&
      snapshot.data.length > 0 &&
      logicalRangeForUpdatedCandles(snapshot.data, timelineData, snapshot.logicalRange);
    const restoredTimeRange = snapshot?.timeRange &&
      snapshot.data.length > 0 &&
      logicalRangeForVisibleTimes(timelineData, snapshot.timeRange);
    if (timelineData.length > 0 && pendingBeforeData) {
      requestLogicalRange(scale, pendingBeforeData, true);
    } else if (timelineData.length > 0 && restoredLogicalRange) {
      requestLogicalRange(scale!, restoredLogicalRange);
    } else if (timelineData.length > 0 && restoredTimeRange) {
      requestLogicalRange(scale!, restoredTimeRange);
    } else if (timelineData.length > 0 && snapshot?.logicalRange) {
      requestLogicalRange(scale!, snapshot.logicalRange);
    }
    appliedValidCandlesRef.current = validChartCandles;
    appliedCandleDataRef.current = timelineData;
    setCoordinateVersion((version) => version + 1);
  // Value token dependencies intentionally ignore refreshed array identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartReady, requestLogicalRange, prepared.valueToken, settings.showExecutions, viewportKey]);

  useLayoutEffect(() => {
    const scale = chartRef.current?.timeScale();
    if (!chartReady || !scale || !revealRequest || validCandleData.length === 0) return;
    if (revealedRequestRef.current === revealRequest.id) return;
    // setData can synchronously shift LWC's getter while the preceding data
    // effect has already queued a preservation range for the next paint. The
    // queued range is authoritative for this reveal transaction; reading the
    // transient getter can make the target look visible and skip navigation.
    // On a period switch the scale can still expose the previous period's
    // logical indices. Only a preference for the target period can seed it.
    const { timeframeViewport } = revealRequest;
    const current = timeframeViewport === undefined
      ? pendingLogicalRangeRef.current ?? scale.getVisibleLogicalRange?.()
      : timeframeViewport?.logicalRange;
    const revealPlan = calculateReplayRevealPlan({
      request: revealRequest,
      validCandleData,
      timelineData,
      markerData,
      currentLogicalRange: current,
      focusRange,
      validChartCandles,
    });
    if (!revealPlan) return;
    const priceScale = seriesRef.current?.priceScale();
    // Returning to the same observation is not a replay step. A user may
    // have deliberately panned or scaled the newest bar out of the view.
    if (revealPlan.restoreViewport && timeframeViewport?.logicalRange) {
      restoreViewportRef.current(timeframeViewport);
    } else {
      if (revealPlan.nextLogicalRange !== revealPlan.currentLogicalRange && revealPlan.nextLogicalRange) {
        requestLogicalRange(scale, revealPlan.nextLogicalRange, timeframeViewport === null);
      }
      if (revealPlan.restoreAutoScale) priceScale?.setAutoScale(true);
    }
    const priceScaleOptions = (priceScale as unknown as { options?: () => { autoScale?: boolean } } | undefined)?.options?.();
    if (!revealPlan.restoreViewport && revealPlan.targetPriceValues.length > 0 && priceScaleOptions?.autoScale === false) {
      const currentPriceRange = priceScale?.getVisibleRange?.();
      const nextPriceRange = priceRangeIncludingValues(currentPriceRange, revealPlan.targetPriceValues);
      if (nextPriceRange && nextPriceRange !== currentPriceRange) priceScale?.setVisibleRange(nextPriceRange);
    }
    revealedRequestRef.current = revealRequest.id;
    fittedRef.current = viewportIdentity(viewportKeyRef.current);
    // Let the layout transaction finish before clearing React state, avoiding
    // a synchronous cascading render while still clearing before next paint.
    queueMicrotask(() => {
      crosshairHudRef.current?.setCrosshair(null);
      setCoordinateVersion((version) => version + 1);
    });
  }, [
    chartReady,
    candleSignature,
    revealRequest?.id,
    revealRequest?.time,
    focusRangeSignature,
    focusRange,
    revealRequest,
    validCandleData,
    validCandleData.length,
    timelineData,
    validChartCandles,
    markerData,
    requestLogicalRange,
  ]);

  useEffect(() => {
    const markerPrimitive = executionMarkerPrimitiveRef.current;
    if (!chartReady || !markerPrimitive) return;
    // Data and marker mutations happen in separate effects. Installing after
    // the data mutation avoids a transient marker hit-test against old bars.
    visibleExecutionIdsRef.current = new Set(
      markerData.flatMap((marker) => marker.executionIds ?? []),
    );
    markerPrimitive.setOwnedMarkers(markerData, avoidMarkerCandleOverlap);
    setExecutionCandidates([]);
  // Keep every data-effect dependency so markers are reinstalled after setData.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartReady, requestLogicalRange, prepared.valueToken, positionToken, settings.showExecutions, highlightedExecutionId, viewportKey, avoidMarkerCandleOverlap]);

  useEffect(() => {
    const scale = chartRef.current?.timeScale();
    if (!chartReady || !scale || timelineData.length === 0 || validCandleData.length === 0) return;
    if (fittedRef.current === viewportIdentity(viewportKey)) return;
    scale.fitContent();
    const padding = Math.max(3, Math.ceil(timelineData.length * 0.04));
    requestLogicalRange(scale,
      focusRange
        ? episodeViewport(validChartCandles, focusRange)
        : {
            from: -padding,
            to: timelineData.length - 1 + padding,
          },
    );
    fittedRef.current = viewportIdentity(viewportKey);
    const usableSize = chartSizeRef.current.width >= 400 && chartSizeRef.current.height >= 180;
    initialFitDoneRef.current = usableSize;
    waitingForUsableSizeRef.current = !usableSize;
    crosshairHudRef.current?.setCrosshair(null);
    setCoordinateVersion((version) => version + 1);
  }, [
    chartReady,
    candleSignature,
    focusRange,
    focusRangeSignature,
    timelineData.length,
    validCandleData.length,
    validChartCandles,
    requestLogicalRange,
    viewportKey,
  ]);

  useEffect(() => {
    if (!chartReady || !locateRequest || locateRequest.episodeId !== episodeId) return;
    const location = resolveExecutionChartLocation(candles, executions, locateRequest);
    if (!location) return;
    // A successful request is one-shot: later metadata updates must not move
    // a view the user has already adjusted. Unresolved attempts include the
    // candle signature so a newly fetched target day can be retried.
    if (locatedRequestRef.current === locateRequest.requestId) return;
    const resultBase = {
      ...locateRequest,
      timeframe,
    } satisfies Omit<ReviewChartLocateResult, "status">;
    // A precise, already visible fill can precede its first known candle.
    // Locate the existing whitespace point without synthesizing market data.
    const markerTime = locateRequest.allowTimeAnchor && settings.showExecutions &&
      isTimeAnchoredExecution(location.execution) ? chartTime(location.execution.executedAt) : null;
    if (!location.candleTime && markerTime === null) {
      const status = timeframe === "1D"
        ? "missing"
        : "needs-daily";
      const attemptKey = `${locateRequest.requestId}:${timeframe}:${mappingSignature}`;
      if (unresolvedLocationAttemptRef.current === attemptKey) return;
      unresolvedLocationAttemptRef.current = attemptKey;
      const result: ReviewChartLocateResult = {
        ...resultBase,
        status,
        reason: status === "needs-daily"
          ? "当前周期没有目标交易日的可靠映射，日线可能包含该交易日"
          : "目标交易日没有对应日线行情，未跳转到邻近日",
      };
      onLocateResult?.(result);
      if (status === "needs-daily") onLocateTimeframeChange?.("1D");
      return;
    }
    const targetTime = location.candleTime ? chartTime(location.candleTime) : markerTime;
    const targetIndex = timelineData.findIndex(point => point.time === targetTime);
    if (targetIndex < 0) return;
    const scale = chartRef.current?.timeScale();
    if (!scale) return;
    const currentRange = scale.getVisibleLogicalRange?.();
    const span = currentRange
      ? Math.max(8, currentRange.to - currentRange.from)
      : Math.max(16, Math.min(60, validCandleData.length * 0.24));
    const half = span / 2;
    requestLogicalRange(scale, {
      from: targetIndex - half,
      to: targetIndex + half,
    });
    locatedRequestRef.current = locateRequest.requestId;
    unresolvedLocationAttemptRef.current = null;
    onLocateResult?.({
      ...resultBase,
      status: "located",
      candleTime: location.candleTime,
    });
    setCoordinateVersion((version) => version + 1);
  }, [
    candles,
    chartReady,
    executions,
    episodeId,
    locateRequest,
    onLocateResult,
    onLocateTimeframeChange,
    timeframe,
    requestLogicalRange,
    candleSignature,
    mappingSignature,
    validCandleData,
    timelineData,
    settings.showExecutions,
    locateToken,
  ]);

  useReplayChartPlanLineResources({ chartReady, planPriceLines, seriesRef });

  useEffect(() => {
    if (!chartReady) return;
    const showCost = settings.showAverageCost && averageCost > 0;
    costLineRef.current?.applyOptions({
      price: averageCost > 0 ? averageCost : validCandleData.at(-1)?.close ?? 0,
      lineVisible: showCost,
    });
  }, [averageCost, chartReady, candleSignature, settings.showAverageCost, validCandleData]);

  useEffect(() => {
    if (!chartReady) return;
    const colors = replayChartColors(settings.colorScheme);
    chartRef.current?.applyOptions({
      grid: {
        vertLines: {
          color: "#1c2634",
          visible: settings.showGrid,
        },
        horzLines: {
          color: "#1c2634",
          visible: settings.showGrid,
        },
      },
    });
    seriesRef.current?.applyOptions({
      upColor: colors.up,
      downColor: colors.down,
      wickUpColor: colors.up,
      wickDownColor: colors.down,
    });
    volumeSeriesRef.current?.applyOptions({
      visible: settings.showVolume,
    });
  }, [
    chartReady,
    settings.colorScheme,
    settings.showGrid,
    settings.showVolume,
  ]);

  useEffect(() => {
    if (!chartReady) return;
    // Histogram bars carry their own colors. Refresh only this series when a
    // persisted theme arrives after chart creation; replacing candle data
    // here would unnecessarily disturb the user's viewport.
    volumeSeriesRef.current?.setData(
      replayVolumeData(
        chartCandleData(appliedValidCandlesRef.current),
        replayChartColors(settings.colorScheme),
      ),
    );
  }, [chartReady, settings.colorScheme]);

  const getViewport = useCallback((): ChartViewport => {
    const chart = chartRef.current;
    const stage = containerRef.current?.parentElement;
    if (!chart || !stage) throw new Error("图表尚未就绪");
    const scale = chart.timeScale();
    const options = scale.options();
    const logicalRange = pendingLogicalRangeRef.current ?? scale.getVisibleLogicalRange();
    const rect = stage.getBoundingClientRect();
    return {
      version: 1,
      logicalRange: logicalRange ? { ...logicalRange } : null,
      barSpacing: Number(options.barSpacing),
      rightOffset: Number(scale.scrollPosition?.() ?? options.rightOffset),
      width: Math.round(rect.width || stage.clientWidth),
      height: Math.round(rect.height || stage.clientHeight),
      ...(seriesRef.current?.priceScale().getVisibleRange?.() ? { priceRange: {...seriesRef.current.priceScale().getVisibleRange()!} } : {}),
      ...(seriesRef.current?.priceScale().options?.() ? { priceScaleOptions: {
        mode: seriesRef.current.priceScale().options().mode,
        invertScale: seriesRef.current.priceScale().options().invertScale,
        autoScale: seriesRef.current.priceScale().options().autoScale,
        scaleMargins: { ...seriesRef.current.priceScale().options().scaleMargins },
      }} : {}),
    };
  }, []);

  const flush = useCallback(async () => {
    const chart = chartRef.current;
    if (!chart) throw new Error("图表尚未就绪");
    // Lightweight Charts consumes its pending invalidation mask synchronously
    // inside takeScreenshot(), so capture does not depend on a browser paint
    // frame that may never run while the chart is hidden.
    chart.takeScreenshot(false, false);
  }, []);

  const restoreViewport = useCallback((viewport: ChartViewport) => {
    const chart = chartRef.current;
    if (!chart || viewport.version !== 1) return;
    const scale = chart.timeScale();
    if (Number.isFinite(viewport.barSpacing) || Number.isFinite(viewport.rightOffset)) {
      scale.applyOptions({
        ...(Number.isFinite(viewport.barSpacing) ? { barSpacing: viewport.barSpacing } : {}),
        ...(Number.isFinite(viewport.rightOffset) ? { rightOffset: viewport.rightOffset } : {}),
      });
    }
    if (viewport.logicalRange) {
      requestLogicalRange(scale, { ...viewport.logicalRange }, true);
      fittedRef.current = viewportIdentity(viewportKeyRef.current);
    }
    if (viewport.priceScaleOptions) seriesRef.current?.priceScale().applyOptions(viewport.priceScaleOptions);
    if (viewport.priceRange) seriesRef.current?.priceScale().setVisibleRange(viewport.priceRange);
    // LWC's explicit-range setter disables auto scaling. Restore the saved
    // mode last so revisiting an automatic viewport keeps following new bars.
    if (viewport.priceScaleOptions) seriesRef.current?.priceScale().setAutoScale(viewport.priceScaleOptions.autoScale);
    setCoordinateVersion((version) => version + 1);
  }, [requestLogicalRange]);

  const captureInputRef = useRef({ candles, markerData, planPriceLines, currency, plannedRiskAmount, timeframe });
  useLayoutEffect(() => { captureInputRef.current = { candles, markerData, planPriceLines, currency, plannedRiskAmount, timeframe }; });
  const capturePendingRef = useRef(false);
  const capture = useCallback(async (): Promise<ChartCapture> => {
    if (capturePendingRef.current) throw new Error("图表截图正在进行");
    const chart = chartRef.current;
    const series = seriesRef.current;
    const volume = volumeSeriesRef.current;
    if (!chart || !series || !volume) throw new Error("图表截图不可用");
    capturePendingRef.current = true;
    try {
      // Commands and React layout refs must commit before the immutable scene
      // is frozen. No asynchronous boundary precedes this revision barrier.
      flushSync(() => drawingCanvasRef.current?.commitText());
      chart.takeScreenshot(false, false);
      const viewport = getViewport();
      if (!viewport.logicalRange || !viewport.priceRange) throw new Error("图表可见范围尚未就绪，无法截图");
      if (viewport.width <= 0 || viewport.height <= 0) throw new Error("图表尺寸无效，无法截图");
      const current = captureInputRef.current;
      const chartOptions = { ...copyChartOptions(chart.options()), timeScale: {
        ...copyChartOptions(chart.options().timeScale),
        tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) => chartTickLabel(time, tickMarkType, current.timeframe ?? "1D"),
      }};
      const scene: CanonicalCaptureScene = {
        chartOptions, candleOptions: copyChartOptions(series.options()),
        volumeOptions: copyChartOptions(volume.options()),
        volumeScaleOptions: copyChartOptions(volume.priceScale().options()),
        candles: structuredClone(validCandles(current.candles)),
        markers: structuredClone(current.markerData),
        priceLines: [copyChartOptions(costLineRef.current!.options()), ...planPriceLineOptions(current.planPriceLines)],
        drawings: structuredClone(drawingsRef.current),
        logicalRange: { ...viewport.logicalRange }, priceRange: { ...viewport.priceRange },
        currency: current.currency, plannedRiskAmount: current.plannedRiskAmount,
        expandedTextIds: drawingCanvasRef.current?.getExpandedTextIds?.(),
      };
      if (!scene.candles.length) throw new Error("图表行情尚未就绪，无法截图");
      const fonts = document.fonts?.ready;
      if (fonts) await fonts;
      const rendered = await renderCanonicalChartCapture(scene);
      return { imageDataUrl: rendered.imageDataUrl, viewport: { ...viewport, imageFrame: { ...CANONICAL_CAPTURE_FRAME } }, ...(rendered.warnings.length ? { warnings: rendered.warnings } : {}) };
    } finally { capturePendingRef.current = false; }
  }, [getViewport]);

  useEffect(() => {
    captureRef.current = capture;
    flushRef.current = flush;
    getViewportRef.current = getViewport;
    restoreViewportRef.current = restoreViewport;
    fitAllRef.current = fitAll;
  }, [capture, fitAll, flush, getViewport, restoreViewport]);

  useEffect(() => {
    if (!chartReady) {
      onReady?.(null);
      return;
    }
    if (!chartHandleRef.current) {
      chartHandleRef.current = {
        capture: () => captureRef.current(),
        flush: () => flushRef.current(),
        getViewport: () => getViewportRef.current(),
        restoreViewport: (viewport) => restoreViewportRef.current(viewport),
        restoreWorkingViewport: (viewport) => restoreViewportRef.current(
          correctedWorkingViewport(viewport, appliedCandleDataRef.current),
        ),
        fitAll: () => fitAllRef.current(),
        fitPlanPrices: () => fitPlanPricesRef.current(),
      };
    }
    onReady?.(chartHandleRef.current);
    return () => onReady?.(null);
  }, [chartReady, onReady]);

  const safePlanLines = validPlanPriceLines(planPriceLines);
  // Position the HTML controls against the chart's committed external scale.
  useReplayChartPlanLineLayout({
    chartReady,
    coordinateVersion,
    chartSizeRef,
    planPriceLines,
    controlsRef: planHitControls,
    seriesRef,
  });
  const fitPlanPrices = () => {
    const range = calculatePlanPriceRange(planPriceLines, validChartCandles, cursor);
    if (!range) return;
    seriesRef.current?.priceScale().setVisibleRange(range);
    setCoordinateVersion(version => version + 1);
  };
  useLayoutEffect(() => { fitPlanPricesRef.current = fitPlanPrices; });
  const candidateRows = executionCandidates
    .filter(id => markerData.some(marker => marker.executionIds?.includes(id)))
    .map(id => executions.find(execution => execution.id === id))
    .filter((execution): execution is TradeExecution => execution !== undefined);
  const hoveredIds = hoveredExecutionId && markerData.find(marker => marker.executionIds?.includes(hoveredExecutionId))?.executionIds;
  return (
    <div
      className="chart-stage"
      data-show-grid={settings.showGrid}
      data-show-volume={settings.showVolume}
      data-show-executions={settings.showExecutions}
      data-show-average-cost={settings.showAverageCost}
      data-color-scheme={settings.colorScheme}
      onPointerMove={scheduleCoordinateProbe}
      onWheel={scheduleCoordinateProbe}
    >
      <CrosshairHud ref={crosshairHudRef} currentCandle={candles.at(-1)} />
      <div ref={containerRef} className="lightweight-chart" />
      {candidateRows.length > 1 && (
        <div role="dialog" aria-label="选择成交" onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setExecutionCandidates([]); } }} style={{ position: "absolute", left: 56, top: 40, zIndex: 12, padding: 12, background: "#162233", border: "1px solid #40566D", borderRadius: 6, maxWidth: "calc(100% - 120px)", maxHeight: "65%", overflowY: "auto" }}>
          <button type="button" autoFocus onClick={() => setExecutionCandidates([])}>关闭成交候选</button>
          {candidateRows.map(execution => (
            <button type="button" key={execution.id} style={{ display: "block", marginTop: 8, minHeight: 44 }} onClick={() => { setExecutionCandidates([]); onExecutionSelectRef.current?.(execution.id); }}>
              {executionDisplayTime(execution)} · {execution.side === "buy" ? "买入" : "卖出"} · {execution.quantity} · {execution.price} {execution.instrument.currency}
            </button>
          ))}
        </div>
      )}
      {hoveredIds && (
        <div role="tooltip" style={{ position: "absolute", left: 56, top: 40, zIndex: 9, padding: "8px 12px", background: "#162233", border: "1px solid #40566D", borderRadius: 6, pointerEvents: "none", maxWidth: "calc(100% - 120px)" }}>
          {executions.filter(execution => hoveredIds.includes(execution.id)).map(execution => (
            <div key={execution.id}>{executionDisplayTime(execution)} · {execution.side === "buy" ? "买入" : "卖出"} · {execution.quantity} @ {execution.price}</div>
          ))}
        </div>
      )}
      {!hidePlanPriceAction && safePlanLines.length > 0 && (
        <button type="button" className="recall-plan-price-action" onClick={fitPlanPrices}
          style={{ position: "absolute", left: 76, bottom: 48, zIndex: 8 }}>
          显示计划价格
        </button>
      )}
      {chartReady && safePlanLines.map(line => {
        return (
          <button key={line.id} type="button" className="recall-plan-price-label"
            ref={element => {
              if (element) planHitControls.current.set(line.id, element);
              else planHitControls.current.delete(line.id);
            }}
            aria-label={`${line.title} ${line.price}，精确编辑`}
            title={planLinesEditable ? "拖动调整；点击精确输入；Escape 取消拖动" : "查看计划"}
            style={{
              position: "absolute", left: 8, zIndex: 8,
              minHeight: 36, touchAction: "none", whiteSpace: "nowrap",
              cursor: planLinesEditable ? "ns-resize" : "pointer",
            }}
            onClick={() => onPlanPriceSelect?.(line.id)}
            onPointerDown={event => {
              event.stopPropagation();
              if (!planLinesEditable || !onPlanPriceChange) return;
              onPlanInteractionStart?.();
              planDrag.current = { id: line.id, original: String(line.price), pointerId: event.pointerId };
              event.currentTarget.setPointerCapture?.(event.pointerId);
            }}
            onPointerMove={event => {
              if (planDrag.current?.id !== line.id) return;
              event.stopPropagation();
              const rect = containerRef.current?.getBoundingClientRect();
              if (!rect) return;
              const price = seriesRef.current?.coordinateToPrice(event.clientY - rect.top);
              if (price != null && Number.isFinite(price) && price > 0) {
                onPlanPriceChange?.(line.id, price.toFixed(4).replace(/\.?0+$/, ""));
              }
            }}
            onPointerUp={event => {
              event.stopPropagation();
              planDrag.current = null;
              if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
              }
            }}
            onPointerCancel={event => {
              event.stopPropagation();
              const drag = planDrag.current;
              planDrag.current = null;
              if (drag) onPlanPriceChange?.(drag.id, drag.original);
            }}
            onKeyDown={event => {
              if (event.key === "Escape" && planDrag.current) {
                event.stopPropagation();
                onPlanPriceChange?.(planDrag.current.id, planDrag.current.original);
                planDrag.current = null;
              }
            }}>
            <span>{line.title} {line.price}</span>
          </button>
        );
      })}

      <DrawingCanvas
        ref={drawingCanvasRef}
        episodeId={episodeId}
        allowFutureAnchors
        multilineText
        candles={candles}
        cursor={cursor}
        drawings={drawings}
        activeTool={activeTool}
        selectedDrawingId={selectedDrawingId}
        plannedRiskAmount={plannedRiskAmount}
        currency={currency}
        onSelectDrawing={onSelectDrawing}
        onCommand={onCommand}
        coordinateAdapter={coordinateAdapter}
        coordinateVersion={coordinateVersion}
        plotBounds={plotBounds}
      />
    </div>
  );
}
