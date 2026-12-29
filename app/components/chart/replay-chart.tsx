"use client";

import { ChevronsUpDown } from "lucide-react";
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
import { marketTimeLabel } from "../../lib/market/format-market-time";
import { marketTradingDate } from "../../lib/market/trading-date";
import { chartTime, isTimeAnchoredExecution } from "./replay-chart-time";
import {
  createExecutionMarkerPrimitive,
  type ExecutionBadgeBounds,
  type ReplayExecutionMarkerPrimitive,
} from "./replay-marker-primitive";
export { executionDisplayTime, createExecutionMarkerPrimitive };
export type { ChartTimelineData, ReplayChartMarker, ReplayExecutionMarkerPrimitive };
export type { ExecutionBadgeBounds } from "./replay-marker-primitive";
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
import {
  anchoredWindow, priceWindow, replayChartGeometry,
  replayDensitySpacing,
  type ReplayChartDensity,
  type ReplayChartGeometry,
} from "./replay-chart-geometry";
import {
  REPLAY_MOVING_AVERAGES,
  replayMovingAverageData,
} from "./replay-chart-indicators";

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
  drawingsHidden?: boolean;
  drawingsReadOnly?: boolean;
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
  quoteMarket?: string;
  /** Optional replay density. Omitted means the existing chart geometry. */
  density?: ReplayChartDensity;
  fullHistory?: boolean;
  /** Increment to reapply the selected density after a reselect/recenter. */
  densityRequest?: number;
  onInspectExecution?: () => void;
  showMA?: boolean;
  onGeometryChange?: (geometry: ReplayChartGeometry) => void;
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
  drawingsHidden,
  drawingsReadOnly = false,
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
  quoteMarket,
  density,
  fullHistory,
  densityRequest,
  onInspectExecution,
  showMA = false,
  onGeometryChange,
}: Props) {
  const planHitControls = useRef(new Map<string, HTMLButtonElement>());
  const planDrag = useRef<{ id: string; pointerId: number; price?: string } | null>(null);
  const suppressPlanClick = useRef(false);
  const [planPreview, setPlanPreview] = useState<{ id: string; price: number } | null>(null);
  // Drag previews are visual only. The draft and snapshots must never receive
  // a transient price, even when the pointer rests longer than autosave.
  const plottedPlanLines = useMemo(() => planPreview
    ? planPriceLines?.map(line => line.id === planPreview.id ? { ...line, price: planPreview.price } : line)
    : planPriceLines, [planPreview, planPriceLines]);
  const cancelPlanDrag = useCallback((suppressClick = false) => {
    if (suppressClick) suppressPlanClick.current = true;
    const drag = planDrag.current;
    if (drag) {
      const control = planHitControls.current.get(drag.id);
      if (control?.hasPointerCapture?.(drag.pointerId)) control.releasePointerCapture(drag.pointerId);
    }
    planDrag.current = null;
    setPlanPreview(null);
  }, []);
  const dragScope = JSON.stringify([episodeId, phaseKey, timeframe, planLinesEditable, cursor]);
  const [lastDragScope, setLastDragScope] = useState(dragScope);
  if (lastDragScope !== dragScope) {
    setLastDragScope(dragScope);
    setPlanPreview(null);
  }
  useLayoutEffect(() => { planDrag.current = null; }, [dragScope]);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const movingAverageSeriesRef = useRef<ISeriesApi<"Line">[]>([]);
  const executionMarkerPrimitiveRef = useRef<ReplayExecutionMarkerPrimitive | null>(null);
  const costLineRef = useRef<IPriceLine | null>(null);
  const drawingCanvasRef = useRef<DrawingCanvasHandle | null>(null);
  const crosshairHudRef = useRef<CrosshairHudHandle | null>(null);
  const chartHandleRef = useRef<ChartHandle | null>(null);
  const candlesRef = useRef(candles);
  const drawingsRef = useRef(drawings);
  const onExecutionSelectRef = useRef(onExecutionSelect);
  const onGeometryChangeRef = useRef(onGeometryChange);
  const inspectExecutionRef = useRef(onInspectExecution);
  // Lifecycle construction needs an initial spacing only. Subsequent density
  // changes update the existing chart and preserve its drawing adapters.
  const initialDensity = useRef(density);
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
  const restoredDuringReveal = useRef(false);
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
  // The chart paints fills outside React. Subscribe only the drawing layer
  // so a pan cannot paint a new fill over the previous frame's leader.
  const badgeStore = useMemo(() => {
    if (!chartReady) return;
    let snapshot: readonly ExecutionBadgeBounds[] = [];
    return {
      getSnapshot: () => snapshot,
      subscribe(notify: () => void) {
        const primitive = executionMarkerPrimitiveRef.current;
        primitive?.setExecutionBadgeBoundsListener(bounds => {
          snapshot = bounds;
          notify();
        });
        return () => primitive?.setExecutionBadgeBoundsListener(null);
      },
    };
  }, [chartReady]);
  const [coordinateVersion, setCoordinateVersion] = useState(0);
  const [geometry, setGeometry] = useState<ReplayChartGeometry | undefined>();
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
    onExecutionSelectRef.current = fullHistory ? undefined : onExecutionSelect;
    onGeometryChangeRef.current = onGeometryChange;
    inspectExecutionRef.current = onInspectExecution;
  }, [candles, coordinateAdapter, drawings, focusRange, fullHistory, onExecutionSelect, onGeometryChange, onInspectExecution, viewportKey]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // A new SDK instance has no data until its own onChartReady, even if a
    // previous instance was already ready when the effect was reconnected.
    setChartReady(false);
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
        movingAverageSeries: movingAverageSeriesRef,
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
      onInspectExecution: () => inspectExecutionRef.current?.(),
      onCoordinateVersion: () => setCoordinateVersion(version => version + 1),
      onChartReady: () => setChartReady(true),
      density: initialDensity.current,
      onGeometryChange: nextGeometry => {
        setGeometry(previous => previous && previous.count === nextGeometry.count && previous.clipped === nextGeometry.clipped &&
          previous.spacing === nextGeometry.spacing && previous.ratio === nextGeometry.ratio
          ? previous
          : nextGeometry);
        onGeometryChangeRef.current?.(nextGeometry);
      },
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
    positionEvents.map(event => JSON.stringify(event)),
    () => positionEvents.map(event => ({ ...event })),
  );
  const { observation, candleSignature, mappingSignature } = prepared;
  const validChartCandles = observation.valid();
  const validCandleData = observation.data();
  const movingAverageData = useMemo(() => showMA
    ? REPLAY_MOVING_AVERAGES.map(period => replayMovingAverageData(validChartCandles, period))
    : [], [candleSignature, showMA, validChartCandles]);
  // Replay advances in completed candles only. A fill in an unfinished or
  // missing session belongs in the facts strip, never in an invented time slot.
  const replayRoom = density !== undefined;
  const timelineData = replayRoom ? validCandleData : prepared.timeline;

  useEffect(() => {
    if (!chartReady || !movingAverageSeriesRef.current.length) return;
    const periods = REPLAY_MOVING_AVERAGES;
    for (let index = 0; index < periods.length; index += 1) {
      movingAverageSeriesRef.current[index]?.setData(
        showMA ? movingAverageData[index] : [],
      );
    }
    setCoordinateVersion(version => version + 1);
  }, [chartReady, candleSignature, movingAverageData, showMA]);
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
  const markerData = useMemo(() => {
    if (!settings.showExecutions) return [];
    const markers = buildPreparedReplayChartMarkers(executions, positionToken.data, highlightedExecutionId, observation);
    if (!replayRoom) return markers;
    const mapped = new Set(observation.mapped().map(row => row.executionId));
    return markers.filter(marker => !marker.executionIds || marker.executionIds.every(id => mapped.has(id)));
  }, [observation, executions, highlightedExecutionId, positionToken, settings.showExecutions, replayRoom]);
  const hasVisiblePlanPriceLines = validPlanPriceLines(plottedPlanLines).length > 0;
  const focusRangeSignature = focusRange
    ? `${focusRange.start}\u0001${focusRange.end}`
    : "";

  const fitAll = useCallback(() => {
    if (!chartRef.current || appliedCandleDataRef.current.length === 0) return;
    if (density !== undefined) seriesRef.current?.priceScale().setAutoScale(true);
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
  }, [density, requestLogicalRange]);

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
      restoredDuringReveal.current = true;
    } else {
      const spacing = scale.options?.().barSpacing;
      if (density !== undefined && spacing && scale.width?.() && timeframeViewport === undefined) {
        // Advancing is an explicit request to follow the observation, even if
        // setData leaves the new bar just inside the old right-hand margin.
        requestLogicalRange(scale, anchoredWindow(timelineData.length - 1 + 4, scale.width(), spacing));
      } else if (revealPlan.nextLogicalRange !== revealPlan.currentLogicalRange && revealPlan.nextLogicalRange) {
        requestLogicalRange(scale, revealPlan.nextLogicalRange, timeframeViewport === null);
      }
      if (density === undefined && revealPlan.restoreAutoScale) priceScale?.setAutoScale(true);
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
    density,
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
    // A simple round can label both fills. Dense runs keep compact pins
    // and a single callout. Trades sharing a bar keep their picker.
    const candidates = replayRoom && !fullHistory ? executions.slice(executions.length === 2 ? -2 : -1) : [];
    const labels = candidates.flatMap(fill => {
      const marker = markerData.find(item => item.executionIds?.includes(fill.id));
      return marker ? [{ marker, executionId: fill.id, label: `${marker.actionLabel} ${fill.quantity} · ${fill.price}` }] : [];
    });
    if (labels.length === 2 && labels[0].marker.time === labels[1].marker.time) labels.shift();
    const display = replayRoom ? markerData.map(marker =>
      (fullHistory && marker.executionIds) || labels.some(item => item.marker === marker) ? { ...marker, text: "" } : marker
    ) : markerData;
    markerPrimitive.setOwnedMarkers(display, avoidMarkerCandleOverlap, labels, hasVisiblePlanPriceLines);
    setExecutionCandidates([]);
  // Keep every data-effect dependency so markers are reinstalled after setData.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartReady, requestLogicalRange, prepared.valueToken, positionToken, settings.showExecutions, highlightedExecutionId, viewportKey, avoidMarkerCandleOverlap, fullHistory, replayRoom, hasVisiblePlanPriceLines]);

  useEffect(() => {
    const scale = chartRef.current?.timeScale();
    if (!chartReady || !scale || timelineData.length === 0 || validCandleData.length === 0) return;
    if (density !== undefined || fittedRef.current === viewportIdentity(viewportKey)) return;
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
    density,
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
    // In replay, opening notes should not pan a visible trade away from its
    // neighbours or leave half the chart empty after the last known bar.
    if (!replayRoom || !currentRange || targetIndex < currentRange.from + 2 || targetIndex > currentRange.to - 2) {
      const from = targetIndex - span * (replayRoom ? 0.85 : 0.5);
      requestLogicalRange(scale, { from, to: from + span });
    }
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
    replayRoom,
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

  useReplayChartPlanLineResources({ chartReady, planPriceLines: plottedPlanLines, seriesRef });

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
    const last = appliedValidCandlesRef.current.at(-1);
    seriesRef.current?.applyOptions({
      ...(last && String(seriesRef.current.seriesType?.()) === "Custom"
        ? { color: last.close >= last.open ? colors.up : colors.down } : {}),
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
    candleSignature,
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
    // An automatic working view follows the active density. Preserve explicit
    // user pans and frozen snapshots through the normal restore path.
    if (density !== undefined && viewport.priceScaleOptions?.autoScale && viewport.logicalRange &&
      viewport.logicalRange.to >= appliedCandleDataRef.current.length - 1) return;
    const scale = chart.timeScale();
    if (Number.isFinite(viewport.barSpacing) || Number.isFinite(viewport.rightOffset)) {
      scale.applyOptions({
        ...(Number.isFinite(viewport.barSpacing) ? { barSpacing: viewport.barSpacing } : {}),
        ...(Number.isFinite(viewport.rightOffset) ? { rightOffset: viewport.rightOffset } : {}),
      });
    }
    if (viewport.logicalRange) {
      // A draft can have been saved with the record dock open. Restore
      // the right edge and pixel spacing, not the narrower number of slots.
      const width = scale.width?.();
      const range = density && width && viewport.barSpacing > 0 && Number.isFinite(viewport.barSpacing)
        ? anchoredWindow(viewport.logicalRange.to, width, viewport.barSpacing)
        : { ...viewport.logicalRange };
      requestLogicalRange(scale, range, true);
      fittedRef.current = viewportIdentity(viewportKeyRef.current);
    }
    if (viewport.priceScaleOptions) seriesRef.current?.priceScale().applyOptions(viewport.priceScaleOptions);
    if (viewport.priceRange) {
      const { from, to } = viewport.priceRange;
      const height = chart.panes?.()[0]?.getHeight?.();
      const extra = density && height && viewport.height > 28
        ? (to - from) * (height / (viewport.height - 28) - 1) / 2 : 0;
      seriesRef.current?.priceScale().setVisibleRange({ from: from - extra, to: to + extra });
    }
    // LWC's explicit-range setter disables auto scaling. Restore the saved
    // mode last so revisiting an automatic viewport keeps following new bars.
    if (viewport.priceScaleOptions) seriesRef.current?.priceScale().setAutoScale(viewport.priceScaleOptions.autoScale);
    setCoordinateVersion((version) => version + 1);
  }, [density, requestLogicalRange]);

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
        spacedCandles: String(series.seriesType?.()) === "Custom",
        showMA: movingAverageSeriesRef.current.some(line => line.data().length > 0),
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
    if (!chartReady || !chartRef.current) {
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

  const safePlanLines = validPlanPriceLines(plottedPlanLines);
  // Position the HTML controls against the chart's committed external scale.
  useReplayChartPlanLineLayout({
    chartReady,
    coordinateVersion,
    chartSizeRef,
    planPriceLines: plottedPlanLines,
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
  const presetScope = viewportIdentity(viewportKey);
  const hasPrices = validChartCandles.length > 0;
  useEffect(() => {
    if (!chartReady || !hasPrices || density === undefined) return;
    function applyPreset() {
      const chart = chartRef.current;
      const series = seriesRef.current;
      if (!chart || !series) return;
      const scale = chart.timeScale();
      const container = containerRef.current;
      const axisWidth = chart.priceScale("right").width();
      const width = container ? container.clientWidth - axisWidth : scale.width?.();
      if (!width || width <= 0) return;
      const room = containerRef.current?.closest(".recall-chart-and-plan");
      const fullWidth = room ? Math.max(1, room.clientWidth - 44 - chart.priceScale("right").width()) : width;
      const spacing = replayDensitySpacing(density, fullWidth)!;
      const target = appliedCandleDataRef.current.length - 1 + 4;
      requestLogicalRange(scale, anchoredWindow(target, width, spacing));
      const paneHeight = container ? container.clientHeight - 28 : chart.panes()[0].getHeight();
      const baseHeight = room ? Math.max(paneHeight, room.clientHeight - 28) : paneHeight;
      const rows = appliedValidCandlesRef.current;
      const range = priceWindow(rows, baseHeight,
        spacing, replayDensitySpacing(200, fullWidth)!, settings.showVolume);
      if (range && paneHeight < baseHeight && rows.length) {
        const span = (range.to - range.from) * paneHeight / baseHeight;
        const last = rows[rows.length - 1];
        const center = Math.max(last.high - span * 0.40, Math.min(last.low + span * 0.40, (range.from + range.to) / 2));
        series.priceScale().setVisibleRange({ from: center - span / 2, to: center + span / 2 });
      } else if (range) series.priceScale().setVisibleRange(range);
      fittedRef.current = presetScope;
      scheduleCoordinateProbe();
    }
    // A period change may already have restored a user pan in the layout effect.
    if (!restoredDuringReveal.current) applyPreset();
    // A browser resize changes the usable full-screen budget. Docking a
    // sidebar only triggers the chart's own ResizeObserver and keeps p and q.
    let timer = 0;
    const resize = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(applyPreset, 120);
    };
    window.addEventListener("resize", resize);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", resize);
    };
  }, [chartReady, hasPrices, density, densityRequest, presetScope, requestLogicalRange, scheduleCoordinateProbe, settings.showVolume]);
  useEffect(() => { restoredDuringReveal.current = false; });
  useEffect(() => {
    if (fullHistory && chartReady && hasPrices) fitAll();
  }, [fullHistory, chartReady, hasPrices, timeframe, fitAll]);


  // setData can notify before the new candle count has been committed. Read
  // the final projection once after paint, including on a stationary axis.
  useEffect(() => {
    if (!chartReady || density === undefined) return;
    const frame = requestAnimationFrame(() => {
      const chart = chartRef.current;
      if (!chart) return;
      const next = replayChartGeometry(chart, seriesRef.current, hasPrices ? appliedValidCandlesRef.current.length : 0,
        chart.panes()[0].getHeight(), appliedCandleDataRef.current);
      setGeometry(previous => previous?.count === next.count && previous.clipped === next.clipped && previous.spacing === next.spacing &&
        previous.ratio === next.ratio ? previous : next);
      onGeometryChangeRef.current?.(next);
    });
    return () => cancelAnimationFrame(frame);
  }, [chartReady, density, hasPrices, candleSignature, coordinateVersion]);

  const candidateRows = executionCandidates
    .filter(id => markerData.some(marker => marker.executionIds?.includes(id)))
    .map(id => executions.find(execution => execution.id === id))
    .filter((execution): execution is TradeExecution => execution !== undefined);
  const closeDetails = () => {
    setExecutionCandidates([]);
    containerRef.current?.closest<HTMLElement>("#recall-room")?.focus({ preventScroll: true });
  };
  const executionDetail = (execution: TradeExecution) => {
    const buySell = execution.side === "buy" ? "买入" : "卖出";
    const time = executionDisplayTime(execution);
    if (!replayRoom) return `${time} · ${buySell}`;
    const marker = markerData.find(row => row.executionIds?.includes(execution.id));
    const candle = validChartCandles.find(row => chartTime(row.time) === marker?.time);
    const dates = candle?.tradingDates;
    const day = dates?.length ? dates[0] + (dates.length > 1 ? ` 至 ${dates.at(-1)}` : "")
      : candle ? marketTradingDate(candle.time, execution.instrument.market) : "";
    const when = isTimeAnchoredExecution(execution) ? marketTimeLabel(execution.executedAt, execution.instrument.market) : time;
    return `${day ? "K 线交易日 " + day + " · " : ""}成交时间 ${when} · ${marker?.actionLabel ?? buySell}`;
  };
  const hoveredIds = hoveredExecutionId && markerData.find(marker => marker.executionIds?.includes(hoveredExecutionId))?.executionIds;
  return (
    <div
      className="chart-stage"
      data-show-grid={settings.showGrid}
      data-show-volume={settings.showVolume}
      data-show-executions={settings.showExecutions}
      data-show-average-cost={settings.showAverageCost}
      data-color-scheme={settings.colorScheme}
      data-density={density ?? "legacy"}
      data-geometry-count={geometry?.count ?? undefined}
      data-geometry-spacing={geometry?.spacing ?? undefined}
      data-geometry-ratio={geometry?.ratio ?? undefined}
      onPointerMove={scheduleCoordinateProbe}
      onWheel={scheduleCoordinateProbe}
    >
      {density && geometry?.clipped && (
        <button className="recall-clipped" type="button" onClick={fitAll}
          aria-label="部分价格超出视野 · 适应全部" title="部分价格超出视野 · 适应全部">
          <ChevronsUpDown size={14} aria-hidden="true" />适应全部
        </button>
      )}
      <CrosshairHud ref={crosshairHudRef} currentCandle={validChartCandles.at(-1)}
        market={quoteMarket} series={validChartCandles} timeframe={timeframe}
        colors={quoteMarket ? replayChartColors(settings.colorScheme) : undefined} showMA={showMA}
        movingAverageData={movingAverageData} />
      <div ref={containerRef} className="lightweight-chart" />
      {candidateRows.length > 0 && (
        <div role="dialog" aria-label={candidateRows.length === 1 ? "成交明细" : "选择成交"} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); closeDetails(); } }} style={{ position: "absolute", left: 56, top: 40, zIndex: 12, padding: 12, background: "#162233", border: "1px solid #40566D", borderRadius: 6, maxWidth: "calc(100% - 120px)", maxHeight: "65%", overflowY: "auto" }}>
          <button type="button" autoFocus onClick={closeDetails}>{candidateRows.length === 1 ? "关闭成交明细" : "关闭成交候选"}</button>
          {candidateRows.map(execution => {
            const summary = `${executionDetail(execution)} · ${execution.quantity} · ${execution.price} ${execution.instrument.currency}`;
            if (fullHistory) return <p key={execution.id}>{summary}</p>;
            return (
              <button type="button" key={execution.id} style={{ display: "block", marginTop: 8, minHeight: 44 }} onClick={() => { closeDetails(); onExecutionSelectRef.current?.(execution.id); }}>
                {replayRoom && "定位成交 · "}{summary}
              </button>
            );
          })}
        </div>
      )}
      {hoveredIds && !candidateRows.length && (
        <div role="tooltip" style={{ position: "absolute", left: 56, top: 40, zIndex: 9, padding: "8px 12px", background: "#162233", border: "1px solid #40566D", borderRadius: 6, pointerEvents: "none", maxWidth: "calc(100% - 120px)" }}>
          {executions.filter(execution => hoveredIds.includes(execution.id)).map(execution => (
            <div key={execution.id}>{executionDetail(execution)} · {execution.quantity} @ {execution.price}</div>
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
            aria-label={`${line.title} ${line.price}，${planLinesEditable ? "精确编辑" : "查看计划"}`}
            title={planLinesEditable ? "拖动调整；点击精确输入；Escape 取消拖动" : "查看计划"}
            style={{
              position: "absolute", left: 8, zIndex: 8,
              minHeight: 36, touchAction: "none", whiteSpace: "nowrap",
              cursor: planLinesEditable ? "ns-resize" : "pointer",
            }}
            onClick={event => {
              // Escape cancels the drag, but the browser may still dispatch a
              // click for the pointer release. Consume only that pending click;
              // a later mouse/keyboard activation remains a normal edit.
              if (suppressPlanClick.current) {
                suppressPlanClick.current = false;
                if (event.detail === 0) {
                  onPlanPriceSelect?.(line.id);
                  return;
                }
                event.preventDefault();
                event.stopPropagation();
                return;
              }
              onPlanPriceSelect?.(line.id);
            }}
            onPointerDown={event => {
              event.stopPropagation();
              suppressPlanClick.current = false;
              if (!planLinesEditable || !onPlanPriceChange) return;
              onPlanInteractionStart?.();
              planDrag.current = { id: line.id, pointerId: event.pointerId };
              event.currentTarget.setPointerCapture?.(event.pointerId);
            }}
            onPointerMove={event => {
              if (planDrag.current?.id !== line.id || planDrag.current.pointerId !== event.pointerId) return;
              event.stopPropagation();
              const rect = containerRef.current?.getBoundingClientRect();
              if (!rect) return;
              const price = seriesRef.current?.coordinateToPrice(event.clientY - rect.top);
              if (price != null && Number.isFinite(price) && price > 0) {
                const rounded = Number(price.toFixed(4));
                planDrag.current.price = String(rounded);
                setPlanPreview({ id: line.id, price: rounded });
              }
            }}
            onPointerUp={event => {
              event.stopPropagation();
              const drag = planDrag.current;
              if (!drag || drag.pointerId !== event.pointerId) return;
              cancelPlanDrag();
              if (drag.price && planLinesEditable) onPlanPriceChange?.(drag.id, drag.price);
              if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
              }
            }}
            onPointerCancel={event => {
              event.stopPropagation();
              cancelPlanDrag();
            }}
            onLostPointerCapture={() => cancelPlanDrag()}
            onKeyDown={event => {
              if (event.key === "Escape" && planDrag.current) {
                event.preventDefault();
                event.stopPropagation();
                cancelPlanDrag(true);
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
        recallEditor={density !== undefined}
        candles={candles}
        cursor={cursor}
        drawings={drawingsHidden ? [] : drawings}
        drawingsReadOnly={drawingsReadOnly}
        badgeStore={badgeStore}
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
