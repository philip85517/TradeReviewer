import type {
  IChartApi,
  IPriceLine,
  ISeriesApi,
  ISeriesPrimitive,
  Time,
  TickMarkType,
} from "lightweight-charts";

import { watchReplayPalette } from "./replay-palette";
import type { Candle } from "../../lib/market/types";
import { episodeViewport, type EpisodeViewport } from "../../lib/reviews/episode-viewport";
import {
  createReplayPlot,
  COST_LINE_ID,
} from "./canonical-chart-capture";
import type { ChartTimelineData, ReplayExecutionMarkerPrimitive } from "./replay-chart";
import {
  replayChartGeometry,
  replayDensitySpacing,
  type ReplayChartDensity,
  type ReplayChartGeometry,
} from "./replay-chart-geometry";

type MutableRef<T> = { current: T };
export type LogicalRange = { from: number; to: number };
export type ReplayChartClickParam = {
  point?: { x: number; y: number };
  hoveredInfo?: { objectId?: unknown };
  hoveredObjectId?: unknown;
};
export type ReplayChartCrosshairHandler = Parameters<IChartApi["subscribeCrosshairMove"]>[0];

type ChartLifecycleRefs = {
  chart: MutableRef<IChartApi | null>;
  series: MutableRef<ISeriesApi<"Candlestick"> | null>;
  volumeSeries: MutableRef<ISeriesApi<"Histogram"> | null>;
  executionMarkerPrimitive: MutableRef<ReplayExecutionMarkerPrimitive | null>;
  costLine: MutableRef<IPriceLine | null>;
  chartClickHandler: MutableRef<((param: ReplayChartClickParam) => void) | null>;
  crosshairHandler: MutableRef<ReplayChartCrosshairHandler | null>;
  visibleLogicalRangeHandler: MutableRef<(() => void) | null>;
  chartSize: MutableRef<{ width: number; height: number }>;
  initialFitDone: MutableRef<boolean>;
  waitingForUsableSize: MutableRef<boolean>;
  fitted: MutableRef<string | null>;
  viewportKey: MutableRef<string>;
  focusRange: MutableRef<EpisodeViewport | undefined>;
  pendingLogicalRange: MutableRef<LogicalRange | null>;
  pendingRestore: MutableRef<boolean>;
  pendingLogicalRangeVersion: MutableRef<number>;
  appliedCandleData: MutableRef<ChartTimelineData[]>;
  appliedValidCandles: MutableRef<Candle[]>;
  visibleExecutionIds: MutableRef<Set<string>>;
  onExecutionSelect: MutableRef<((executionId: string) => void) | undefined>;
  movingAverageSeries: MutableRef<ISeriesApi<"Line">[]>;
};

export type ReplayChartLifecycleOptions = {
  container: HTMLDivElement;
  refs: ChartLifecycleRefs;
  requestLogicalRange: (
    scale: ReturnType<IChartApi["timeScale"]>,
    range: LogicalRange,
    isRestore?: boolean,
  ) => void;
  scheduleCoordinateProbe: () => void;
  viewportIdentity: (key: string) => string;
  timeframeFromViewportKey: (key: string) => string | undefined;
  chartTickLabel: (time: Time, tickMarkType: TickMarkType, timeframe?: string) => string;
  priceFormatter: (value: number) => string;
  timeFormatter: (time: Time) => string;
  createExecutionMarkerPrimitive: (
    getCandleData: () => readonly ChartTimelineData[],
    separateAxis?: boolean,
  ) => ReplayExecutionMarkerPrimitive;
  onCrosshairCandle: (value: Pick<Candle, "time" | "open" | "high" | "low" | "close"> | null) => void;
  onHoveredExecutionId: (id: string | null) => void;
  onExecutionCandidates: (ids: string[]) => void;
  onInspectExecution?: () => void;
  onCoordinateVersion: () => void;
  onChartReady: () => void;
  density?: ReplayChartDensity;
  onGeometryChange?: (geometry: ReplayChartGeometry) => void;
};

export const VOLUME_TOP = 0.82;

export function logicalRangesEqual(
  left: LogicalRange | null | undefined,
  right: LogicalRange | null | undefined,
) {
  return left !== null && left !== undefined && right !== null && right !== undefined &&
    Math.abs(left.from - right.from) < 0.0001 && Math.abs(left.to - right.to) < 0.0001;
}

export function fitChartToCandles(
  chart: IChartApi,
  candleCount: number,
  setRange: (range: LogicalRange) => void,
) {
  if (candleCount <= 0) return;
  chart.timeScale().fitContent();
  const padding = Math.max(3, Math.ceil(candleCount * 0.04));
  setRange({ from: -padding, to: candleCount - 1 + padding });
}

/**
 * Own the asynchronous Lightweight Charts mount and all SDK subscriptions.
 * The caller owns React/data effects; this boundary owns the SDK resource
 * graph and guarantees a late import cannot mount after its cleanup.
 */
export function mountReplayChartLifecycle(options: ReplayChartLifecycleOptions): (() => void) | undefined {
  const {
    container,
    refs,
    requestLogicalRange,
    scheduleCoordinateProbe,
    viewportIdentity,
    timeframeFromViewportKey,
    chartTickLabel,
    priceFormatter,
    timeFormatter,
    createExecutionMarkerPrimitive,
    onCrosshairCandle,
    onHoveredExecutionId,
    onExecutionCandidates,
    onInspectExecution,
    onCoordinateVersion,
    onChartReady,
    density,
    onGeometryChange,
  } = options;

  if (typeof ResizeObserver === "undefined") return undefined;

  let disposed = false;
  let stopPalette: (() => void) | undefined;
  let observer: ResizeObserver | null = null;
  let lastGeometry: ReplayChartGeometry | null = null;

  const emitGeometry = (chart: IChartApi) => {
    if (!onGeometryChange || density === undefined) return;
    const geometry = replayChartGeometry(
      chart,
      refs.series.current,
      refs.appliedValidCandles.current.length,
      chart.panes?.()[0]?.getHeight?.(), refs.appliedCandleData.current,
    );
    if (lastGeometry && lastGeometry.count === geometry.count && lastGeometry.clipped === geometry.clipped &&
      lastGeometry.spacing === geometry.spacing && lastGeometry.ratio === geometry.ratio) return;
    lastGeometry = geometry;
    onGeometryChange(geometry);
  };

  void import("lightweight-charts").then((library) => {
    if (disposed) return;
    const { ColorType, CrosshairMode, HistogramSeries, LineStyle } = library;
    // Older chart test doubles (and a few embedded hosts) intentionally expose
    // only the candlestick/histogram surface. Avoid reading a missing named
    // export from Vitest's strict module proxy.
    const lineSeriesDefinition = Object.prototype.hasOwnProperty.call(library, "LineSeries")
      ? (library as typeof library & { LineSeries?: unknown }).LineSeries
      : undefined;
    const { chart, series: candleSeries, moveCursor: chartMoveCursor } = createReplayPlot(library, container, {
      // The chart is sized by the observer below. Mixing autoSize with
      // explicit width/height updates leaves a zero-height price scale
      // during an update, which makes marker hit-testing throw when the
      // series is refreshed.
      autoSize: false,
      width: Math.max(1, container.clientWidth),
      height: Math.max(1, container.clientHeight),
      layout: {
        background: { type: ColorType.Solid, color: density === undefined ? "#101722" : "#0c1421" },
        textColor: "#8392a7",
        attributionLogo: true,
      },
      grid: {
        vertLines: { color: "#1c2634" },
        horzLines: { color: "#1c2634" },
      },
      crosshair: {
        mode: CrosshairMode.MagnetOHLC,
        vertLine: {
          color: "#52657e",
          labelBackgroundColor: "#2f80ed",
        },
        horzLine: {
          labelVisible: false,
          color: "#52657e",
          labelBackgroundColor: "#2f80ed",
        },
      },
      rightPriceScale: {
        borderColor: "#273345",
        entireTextOnly: true,
        minimumWidth: 84,
        scaleMargins: { top: 0.08, bottom: density === undefined ? 0.2 : 0.06 },
      },
      localization: {
        locale: "zh-CN",
        priceFormatter,
        timeFormatter,
      },
      timeScale: {
        borderColor: "#273345",
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 4,
        ...(density === undefined ? {} : {
          barSpacing: replayDensitySpacing(density, Math.max(1, container.clientWidth - 84)),
        }),
        tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) =>
          chartTickLabel(
            time,
            tickMarkType,
            timeframeFromViewportKey(refs.viewportKey.current),
          ),
      },
    }, {
      upColor: "#26a69a",
      downColor: "#ef5350",
      borderVisible: false,
      wickUpColor: "#26a69a",
      wickDownColor: "#ef5350",
      priceLineVisible: true,
      lastValueVisible: true,
    }, density !== undefined);
    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "",
      lastValueVisible: false,
      priceLineVisible: false,
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: VOLUME_TOP, bottom: 0 },
    });
    const executionMarkerPrimitive = createExecutionMarkerPrimitive(
      () => refs.appliedCandleData.current,
      density !== undefined,
    );
    (candleSeries as ISeriesApi<"Candlestick"> & { attachPrimitive?: (primitive: ISeriesPrimitive<Time>) => void }).attachPrimitive?.(executionMarkerPrimitive);
    const costLine = candleSeries.createPriceLine({
      id: COST_LINE_ID,
      price: 0,
      color: "#f3ba2f",
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: false,
      lineVisible: false,
      title: "成本",
    });
    const movingAverageSeries: ISeriesApi<"Line">[] = [];
    if (density !== undefined && lineSeriesDefinition) {
      for (const color of ["#e4ac55", "#5899ef", "#a47bd5"]) {
        movingAverageSeries.push(chart.addSeries(lineSeriesDefinition as never, {
          color,
          lineWidth: 1,
          lineVisible: true,
          crosshairMarkerVisible: false,
          lastValueVisible: false,
          priceLineVisible: false,
          title: "",
        }));
      }
    }

    const handleCrosshairMove: ReplayChartCrosshairHandler = (param) => {
      if (disposed) return;
      chartMoveCursor(param, movingAverageSeries);
      const hoveredId = param.hoveredObjectId;
      const nextHoveredId = typeof hoveredId === "string" && refs.visibleExecutionIds.current.has(hoveredId)
        ? hoveredId
        : null;
      onHoveredExecutionId(nextHoveredId);
      if (!param.time) {
        onCrosshairCandle(null);
        return;
      }
      const value = param.seriesData.get(candleSeries);
      if (value && "close" in value) {
        onCrosshairCandle({
          time: new Date(Number(param.time) * 1000).toISOString(),
          open: value.open,
          high: value.high,
          low: value.low,
          close: value.close,
        });
      }
    };
    refs.crosshairHandler.current = handleCrosshairMove;
    chart.subscribeCrosshairMove(handleCrosshairMove);
    const handleChartClick = (param: ReplayChartClickParam) => {
      const objectId = param.hoveredInfo?.objectId ?? param.hoveredObjectId;
      const candidateIds = (param.point
        ? executionMarkerPrimitive.executionIdsAt(param.point.x, param.point.y)
        : typeof objectId === "string" ? [objectId] : []).filter(id => refs.visibleExecutionIds.current.has(id));
      if (candidateIds.length > 1 || (candidateIds.length && density !== undefined && !refs.onExecutionSelect.current)) {
        onExecutionCandidates(candidateIds);
        onInspectExecution?.();
      }
      else {
        onExecutionCandidates([]);
        if (candidateIds[0]) refs.onExecutionSelect.current?.(candidateIds[0]);
      }
    };
    const clickCapableChart = chart as IChartApi & {
      subscribeClick?: (handler: (param: ReplayChartClickParam) => void) => void;
      unsubscribeClick?: (handler: (param: ReplayChartClickParam) => void) => void;
    };
    refs.chartClickHandler.current = handleChartClick;
    clickCapableChart.subscribeClick?.(handleChartClick);
    const handleVisibleLogicalRangeChange = () => {
      if (disposed) return;
      const pending = refs.pendingLogicalRange.current;
      const current = chart.timeScale().getVisibleLogicalRange?.();
      if (pending) {
        const version = refs.pendingLogicalRangeVersion.current;
        if (logicalRangesEqual(pending, current)) {
          refs.pendingLogicalRange.current = null;
          refs.pendingRestore.current = false;
        } else {
          // A range-change notification can be delivered before the
          // browser's paint that applies the target. Defer mismatch
          // handling so a same-frame resize can reassert the target first.
          queueMicrotask(() => {
            if (disposed || refs.pendingLogicalRangeVersion.current !== version) return;
            const latest = chart.timeScale().getVisibleLogicalRange?.();
            if (!logicalRangesEqual(refs.pendingLogicalRange.current, latest)) {
              refs.pendingLogicalRange.current = null;
              refs.pendingRestore.current = false;
            }
          });
        }
      }
      scheduleCoordinateProbe();
      emitGeometry(chart);
    };
    refs.visibleLogicalRangeHandler.current = handleVisibleLogicalRangeChange;
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleVisibleLogicalRangeChange);

    stopPalette = watchReplayPalette(chart, ColorType.Solid, density === undefined ? "#101722" : "#0c1421");
    refs.chart.current = chart;
    refs.series.current = candleSeries;
    refs.volumeSeries.current = volumeSeries;
    refs.executionMarkerPrimitive.current = executionMarkerPrimitive;
    refs.costLine.current = costLine;
    refs.movingAverageSeries.current = movingAverageSeries;
    onChartReady();
    emitGeometry(chart);

    let dockAnchor: { original: number; shifted: number; span: number } | undefined;
    observer = new ResizeObserver(() => {
      if (disposed) return;
      const width = Math.max(1, container.clientWidth);
      const height = Math.max(1, container.clientHeight);
      const previousWidth = refs.chartSize.current.width;
      const previousHeight = refs.chartSize.current.height;
      const widthChanged = previousWidth > 0 && width !== previousWidth;
      const heightChanged = previousHeight > 0 && height !== previousHeight;
      const rangeBeforeResize = refs.pendingLogicalRange.current ??
        (refs.fitted.current === viewportIdentity(refs.viewportKey.current)
          ? chart.timeScale().getVisibleLogicalRange?.()
          : null);
      const priorPrice = density !== undefined && heightChanged
        ? candleSeries.priceScale().getVisibleRange() : null;
      // Commit both the canvas and its time axis in this frame, including reduced motion.
      if (density !== undefined && chart.resize) chart.resize(width, height, true);
      else chart.applyOptions({ width, height });
      if (density !== undefined) {
        // LWC natively holds right offset and bar spacing across width changes.
        // Reapplying the old logical window here would squash every candle.
        if (priorPrice && previousHeight > 28 && height > 28) {
          const span = (priorPrice.to - priorPrice.from) * (height - 28) / (previousHeight - 28);
          const center = (priorPrice.from + priorPrice.to) / 2;
          const close = refs.appliedValidCandles.current.at(-1)?.close ?? center;
          // Restore the pre-dock price center only if the user has not moved
          // the price scale or replayed out of the original window meanwhile.
          const unchanged = dockAnchor && Math.abs(center - dockAnchor.shifted) < 1e-6 &&
            Math.abs(priorPrice.to - priorPrice.from - dockAnchor.span) < 1e-6;
          const anchor = height > previousHeight && unchanged && dockAnchor
            ? dockAnchor.original
            : Math.max(close - span * .4, Math.min(close + span * .4, center));
          dockAnchor = height < previousHeight ? { original: center, shifted: anchor, span } : undefined;
          candleSeries.priceScale().setVisibleRange({ from: anchor - span / 2, to: anchor + span / 2 });
        }
        refs.chartSize.current = { width, height };
        onCoordinateVersion();
        scheduleCoordinateProbe();
        emitGeometry(chart);
        return;
      }
      // Height changes do not alter the time scale. On a width change,
      // preserve the chart-owned pending target when LWC's getter still
      // exposes the pre-paint range; otherwise preserve the stable range.
      if (widthChanged && width > 0 && rangeBeforeResize) {
        requestLogicalRange(chart.timeScale(), rangeBeforeResize, refs.pendingRestore.current);
      }
      refs.chartSize.current = { width, height };
      const usable = width >= 400 && height >= 180;
      if (!usable) {
        refs.waitingForUsableSize.current = true;
      } else if (
        refs.appliedCandleData.current.length > 0 &&
        (refs.appliedValidCandles.current.length > 0 || refs.pendingLogicalRange.current) &&
        (refs.waitingForUsableSize.current ||
          (!refs.initialFitDone.current && previousWidth === 0))
      ) {
        const timelineCount = refs.appliedCandleData.current.length;
        if (refs.pendingLogicalRange.current) {
          requestLogicalRange(chart.timeScale(), refs.pendingLogicalRange.current, refs.pendingRestore.current);
        } else if (!widthChanged && refs.fitted.current === viewportIdentity(refs.viewportKey.current) && rangeBeforeResize) {
          // A completed initial request or user pan already owns this view.
        } else if (refs.focusRange.current && refs.appliedValidCandles.current.length > 0) {
          chart.timeScale().fitContent();
          requestLogicalRange(chart.timeScale(), episodeViewport(refs.appliedValidCandles.current, refs.focusRange.current));
        } else {
          fitChartToCandles(chart, timelineCount, (range) => requestLogicalRange(chart.timeScale(), range));
        }
        if (refs.appliedValidCandles.current.length > 0) {
          refs.initialFitDone.current = true;
          refs.waitingForUsableSize.current = false;
          refs.fitted.current = viewportIdentity(refs.viewportKey.current);
        }
      }
      onCoordinateVersion();
      emitGeometry(chart);
      // The price scale can still reflect the previous pane height until the
      // chart paints. Recheck every coordinate consumer (including drawing
      // anchors) without requiring a pointer move.
      if (widthChanged || heightChanged) scheduleCoordinateProbe();
    });
    observer.observe(container);
  });

  return () => {
    disposed = true;
    stopPalette?.();
    observer?.disconnect();
    const clickCapableChart = refs.chart.current as (IChartApi & {
      unsubscribeClick?: (handler: (param: ReplayChartClickParam) => void) => void;
    }) | null;
    const chartClickHandler = refs.chartClickHandler.current;
    if (clickCapableChart && chartClickHandler) clickCapableChart.unsubscribeClick?.(chartClickHandler);
    refs.chartClickHandler.current = null;
    const crosshairCapableChart = refs.chart.current as (IChartApi & {
      unsubscribeCrosshairMove?: (handler: ReplayChartCrosshairHandler) => void;
    }) | null;
    const crosshairHandler = refs.crosshairHandler.current;
    if (crosshairCapableChart && crosshairHandler) crosshairCapableChart.unsubscribeCrosshairMove?.(crosshairHandler);
    refs.crosshairHandler.current = null;
    const activeChart = refs.chart.current;
    const visibleLogicalRangeHandler = refs.visibleLogicalRangeHandler.current;
    if (activeChart && visibleLogicalRangeHandler) {
      activeChart.timeScale().unsubscribeVisibleLogicalRangeChange?.(visibleLogicalRangeHandler);
    }
    refs.visibleLogicalRangeHandler.current = null;
    refs.pendingLogicalRange.current = null;
    refs.pendingRestore.current = false;
    refs.pendingLogicalRangeVersion.current += 1;
    if (refs.series.current && refs.executionMarkerPrimitive.current) {
      (refs.series.current as ISeriesApi<"Candlestick"> & { detachPrimitive?: (primitive: ISeriesPrimitive<Time>) => void }).detachPrimitive?.(refs.executionMarkerPrimitive.current);
    }
    refs.chart.current?.remove();
    refs.chart.current = null;
    refs.appliedCandleData.current = [];
    refs.appliedValidCandles.current = [];
    refs.series.current = null;
    refs.volumeSeries.current = null;
    refs.executionMarkerPrimitive.current = null;
    refs.costLine.current = null;
    refs.movingAverageSeries.current = [];
  };
}
