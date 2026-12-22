import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  Logical,
  Time,
} from "lightweight-charts";
import type { CanvasRenderingTarget2D } from "fancy-canvas";

import {
  createExecutionMarkerPainter,
  type CanonicalChartMarker,
  type MarkerProjection,
} from "./canonical-chart-capture";
import type { ChartTimelineData, ReplayChartMarker } from "./replay-execution-markers";
import { VOLUME_TOP } from "./replay-chart-lifecycle";
import { markerDisplayGeometry, markerLogicalPosition, markerRightLabelBoundary } from "../../lib/chart/marker-geometry";

function numericChartTime(time: Time) {
  if (typeof time === "number") return time;
  if (typeof time === "string") {
    const parsed = Date.parse(time);
    return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
  }
  return Date.UTC(time.year, time.month - 1, time.day) / 1000;
}

export type ReplayExecutionMarkerPrimitive = ISeriesPrimitive<Time> & {
  setMarkers: (markers: readonly ReplayChartMarker[]) => void;
  setOwnedMarkers: (markers: readonly ReplayChartMarker[], avoidCandles?: boolean) => void;
  executionIdsAt: (x: number, y: number) => string[];
};

/**
 * The only module that owns the Lightweight Charts primitive. It is type-only
 * coupled to the SDK and receives data through a callback, so replay facts and
 * React state can be evaluated without importing or touching the chart SDK.
 */
export function createExecutionMarkerPrimitive(
  getCandleData: () => readonly ChartTimelineData[],
): ReplayExecutionMarkerPrimitive {
  let chart: IChartApi | null = null;
  let series: ISeriesApi<"Candlestick"> | null = null;
  let requestUpdate: (() => void) | null = null;
  let markers: readonly ReplayChartMarker[] = [];
  const markerPainter = createExecutionMarkerPainter();
  let ownedScene: ReturnType<typeof markerPainter.createOwnedScene>;
  // Only the pair renderer needs measured text to position diamonds. Hit-test
  // exactly the painted frame and discard it when the revealed markers change.
  let painted: Map<CanonicalChartMarker, { x: number; y: number }> | undefined;
  const prepareResolver = () => {
    const times = getCandleData().map((candle) => Number(candle.time)).filter(Number.isFinite);
    const sorted = times.every((time, index) => index === 0 || times[index - 1] <= time);
    return (target: number): number | null => {
      if (!Number.isFinite(target) || times.length === 0) return null;
      if (!sorted) return markerLogicalPosition(times, target);
      let lo = 0;
      let hi = times.length;
      while (lo < hi) {
        const mid = lo + Math.floor((hi - lo) / 2);
        if (times[mid] < target) lo = mid + 1;
        else hi = mid;
      }
      if (lo === times.length) return null;
      if (target === times[lo]) return lo;
      if (lo === 0) return null;
      const previous = times[lo - 1];
      const span = times[lo] - previous;
      if (!(span > 0)) return null;
      return lo - 1 + (target - previous) / span;
    };
  };
  const createTimeToX = () => {
    let resolve: ReturnType<typeof prepareResolver> | undefined;
    return (time: Time) => {
      resolve ??= prepareResolver();
      const seconds = numericChartTime(time);
      if (seconds === null || !chart) return null;
      const logical = resolve(seconds);
      if (logical === null) return null;
      const exactCandleTime = Number.isInteger(logical);
      return exactCandleTime
        ? chart.timeScale().timeToCoordinate(time) ?? chart.timeScale().logicalToCoordinate(logical as Logical) ?? null
        : chart.timeScale().logicalToCoordinate(logical as Logical) ?? null;
    };
  };
  const createHitGeometry = () => {
    const timeToX = createTimeToX();
    return (marker: ReplayChartMarker) => {
      if (painted) return painted.get(marker);
      if (!chart || !series) return;
      const anchorX = timeToX(marker.time);
      const anchorY = series.priceToCoordinate(marker.price);
      if (anchorX === null || anchorY === null) return;
      const maxX = chart.timeScale().width?.();
      return markerDisplayGeometry({
        anchorX, anchorY, position: marker.position, offsetX: marker.offsetX, offsetY: marker.offsetY,
        maxX, rightLabelBoundaryX: markerRightLabelBoundary(maxX ?? NaN, series.priceScale?.().width?.()),
      });
    };
  };
  const renderer: IPrimitivePaneRenderer = {
    draw(target: CanvasRenderingTarget2D) {
      if (!chart || !series) return;
      const liveChart = chart;
      const liveSeries = series;
      target.useMediaCoordinateSpace(({ context, mediaSize }) => {
        const resolveTime = createTimeToX();
        const times = new Map<Time, number | null>();
        const prices = new Map<number, number | null>();
        const plotWidth = liveChart.timeScale().width?.();
        const priceScaleWidth = liveSeries.priceScale().width?.();
        const projection: MarkerProjection = {
          timeToX: (time: Time) => {
            if (!times.has(time)) times.set(time, resolveTime(time));
            return times.get(time)!;
          },
          priceToY: (price: number) => {
            if (!prices.has(price)) prices.set(price, liveSeries.priceToCoordinate(price) ?? null);
            return prices.get(price)!;
          },
          maxY: mediaSize.height,
          maxX: Number.isFinite(plotWidth) && (plotWidth as number) > 0 ? plotWidth : mediaSize.width,
          rightLabelBoundaryX: Number.isFinite(plotWidth) && (plotWidth as number) > 0
            ? markerRightLabelBoundary(plotWidth as number, priceScaleWidth)
            : mediaSize.width,
        };
        painted?.clear();
        if (painted && markers.length) {
          const scale = liveChart.timeScale();
          projection.candlePane = {
            painted,
            candles: getCandleData(),
            indexAt: x => scale.coordinateToLogical(x),
            xAt: i => scale.logicalToCoordinate(i as Logical),
            barSpacing: scale.options().barSpacing,
            bottom: mediaSize.height * VOLUME_TOP,
          };
        }
        if (ownedScene) markerPainter.drawOwned(context, ownedScene, projection);
        else markerPainter.draw(context, markers, projection);
      });
    },
  };
  const view: IPrimitivePaneView = {
    zOrder: () => "top",
    renderer: () => renderer,
  };
  return {
    setMarkers(nextMarkers: readonly ReplayChartMarker[]) {
      painted = undefined;
      ownedScene = undefined;
      markerPainter.releaseOwnedScene();
      markers = nextMarkers;
      if (!markers.length) markerPainter.clear();
      requestUpdate?.();
    },
    setOwnedMarkers(nextMarkers: readonly ReplayChartMarker[], avoidCandles = false) {
      painted = avoidCandles ? new Map() : undefined;
      markerPainter.releaseOwnedScene();
      ownedScene = markerPainter.createOwnedScene(nextMarkers);
      markers = ownedScene ? ownedScene.markers as readonly ReplayChartMarker[] : nextMarkers;
      if (!markers.length) markerPainter.clear();
      requestUpdate?.();
    },
    attached(parameters: { chart: IChartApi; series: ISeriesApi<"Candlestick">; requestUpdate: () => void }) {
      chart = parameters.chart;
      series = parameters.series;
      requestUpdate = parameters.requestUpdate;
    },
    detached() {
      painted?.clear();
      ownedScene = undefined;
      markerPainter.clear();
      chart = null;
      series = null;
      requestUpdate = null;
    },
    updateAllViews() {},
    executionIdsAt(x: number, y: number) {
      if (!chart || !series) return [];
      const ids: string[] = [];
      const geometryFor = createHitGeometry();
      for (const marker of markers) {
        const geometry = geometryFor(marker);
        if (!geometry) continue;
        if (Math.hypot(x - geometry.x, y - geometry.y) <= 14) ids.push(...(marker.executionIds ?? []));
      }
      return [...new Set(ids)];
    },
    hitTest(x: number, y: number) {
      if (!chart || !series) return null;
      const geometryFor = createHitGeometry();
      let nearest: { marker: ReplayChartMarker; distance: number } | null = null;
      for (const marker of markers) {
        const geometry = geometryFor(marker);
        if (!geometry) continue;
        const distance = Math.hypot(x - geometry.x, y - geometry.y);
        if (distance <= 14 && (!nearest || distance < nearest.distance)) nearest = { marker, distance };
      }
      const hit = nearest;
      const executionId = hit?.marker.executionIds?.[0];
      if (!hit || !executionId) return null;
      return { externalId: executionId, distance: hit.distance, hitTestPriority: 2, cursorStyle: "pointer", zOrder: "top", itemType: "marker" };
    },
    autoscaleInfo(startTimePoint: Logical, endTimePoint: Logical) {
      const resolve = prepareResolver();
      const prices = markers.flatMap((marker) => {
        if (!Number.isFinite(marker.price)) return [];
        const seconds = numericChartTime(marker.time);
        const logical = seconds === null ? null : resolve(seconds);
        return logical !== null && logical >= Number(startTimePoint) && logical <= Number(endTimePoint)
          ? [marker.price]
          : [];
      });
      if (prices.length === 0) return null;
      const min = Math.min(...prices);
      const max = Math.max(...prices);
      const padding = Math.max((max - min) * 0.08, Math.abs(max) * 0.01, 0.000001);
      return { priceRange: { minValue: min - padding, maxValue: max + padding } };
    },
    paneViews: () => [view],
  } as unknown as ReplayExecutionMarkerPrimitive;
}
