import { projectLogicalX } from "./replay-chart-time";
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
import { narrowLegend, type ScreenBox as ExecutionBadgeBounds } from "./price-boxes";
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

export type { ExecutionBadgeBounds };
type FillBadge = { executionId: string; label: string };

type BadgeBounds = ExecutionBadgeBounds & { ids: string[] };

export type ReplayExecutionMarkerPrimitive = ISeriesPrimitive<Time> & {
  setMarkers: (markers: readonly ReplayChartMarker[]) => void;
  setOwnedMarkers: (
    markers: readonly ReplayChartMarker[],
    avoidCandles?: boolean,
    badges?: readonly FillBadge[],
    avoidRightAxisLabels?: boolean,
  ) => void;
  setExecutionBadgeBoundsListener: (listener: ((bounds: readonly ExecutionBadgeBounds[]) => void) | null) => void;
  executionIdsAt: (x: number, y: number) => string[];
};

/**
 * The only module that owns the Lightweight Charts primitive. It is type-only
 * coupled to the SDK and receives data through a callback, so replay facts and
 * React state can be evaluated without importing or touching the chart SDK.
 */
export function createExecutionMarkerPrimitive(
  getCandleData: () => readonly ChartTimelineData[],
  separateAxis = false,
): ReplayExecutionMarkerPrimitive {
  let chart: IChartApi | null = null;
  let series: ISeriesApi<"Candlestick"> | null = null;
  let requestUpdate: (() => void) | null = null;
  let markers: readonly ReplayChartMarker[] = [];
  let fillLabels: readonly FillBadge[] = [];
  let avoidRightAxisLabels = false;
  const badgeBounds: BadgeBounds[] = [];
  let publishedBadgeBounds: readonly ExecutionBadgeBounds[] = [];
  let executionBadgeBoundsListener: ((bounds: readonly ExecutionBadgeBounds[]) => void) | null = null;
  const publishBadgeBounds = (next: readonly ExecutionBadgeBounds[]) => {
    if (publishedBadgeBounds.length === next.length && publishedBadgeBounds.every((previous, index) => {
      const current = next[index];
      return current && previous.x === current.x && previous.y === current.y &&
        previous.w === current.w && previous.h === current.h;
    })) return;
    publishedBadgeBounds = next;
    executionBadgeBoundsListener?.(next);
  };
  const badgeAt = (x: number, y: number) => badgeBounds.find(bounds =>
    x >= bounds.x && x <= bounds.x + bounds.w && y >= bounds.y && y <= bounds.y + bounds.h)?.ids;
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
        : projectLogicalX(chart.timeScale(), logical);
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
        maxX, rightLabelBoundaryX: separateAxis ? maxX : markerRightLabelBoundary(maxX ?? NaN, series.priceScale?.().width?.()),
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
          rightLabelBoundaryX: separateAxis ? plotWidth : Number.isFinite(plotWidth) && (plotWidth as number) > 0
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
        badgeBounds.length = 0;
        if (separateAxis) {
          projection.onLabel = (marker, box) => {
            badgeBounds.push({ ...box, ids: marker.executionIds ?? [] });
          };
        }
        if (ownedScene) markerPainter.drawOwned(context, ownedScene, projection);
        else markerPainter.draw(context, markers, projection);
        if (!separateAxis) {
          publishBadgeBounds([]);
          return;
        }
        // Share the exact painted diamonds with drawing layout and hit
        // testing, including compact fills without a full callout.
        painted?.forEach(({ x, y }, marker) => {
          if (x < 0 || x > mediaSize.width || y < 0 || y > mediaSize.height) return;
          badgeBounds.push({ x: x - 6, y: y - 6, w: 12, h: 12, ids: marker.executionIds ?? [] });
        });
        const legendBottom = narrowLegend(mediaSize)[0]?.h ?? 0;
        // Replay badges are painted in the plot pane, but plan price-line
        // labels are painted from the right axis back into that pane. Reserve
        // the measured axis width only for rounds that actually have a plan;
        // ordinary/no-plan marker geometry remains unchanged.
        const badgeRightBoundary = avoidRightAxisLabels
          ? markerRightLabelBoundary(plotWidth ?? mediaSize.width, priceScaleWidth) ?? mediaSize.width
          : mediaSize.width;
        // Prioritize the latest label. Keep marker coordinates and exact
        // same-bar candidates for clicks on each label.
        for (let i = fillLabels.length - 1; i >= 0; i--) {
          const badge = fillLabels[i];
          const id = badge.executionId;
          const marker = markers.find(row => row.executionIds?.includes(id));
          if (!marker) continue;
          const x = resolveTime(marker.time);
          if (x == null || x < 0 || x > mediaSize.width) continue;
          const y = liveSeries.priceToCoordinate(marker.price);
          if (y == null || y < 0 || y > mediaSize.height) continue;
          const sameBar = markers.filter(row => row.time === marker.time);
          const ids = sameBar.flatMap(row => row.executionIds ?? []);
          const sell = marker.side === "sell";
          const label = badge.label;
          context.save();
          context.font = '500 13px system-ui, sans-serif';
          const width = Math.ceil(context.measureText(label).width) + 16;
          const left = Math.max(4, Math.min(x - width / 2, badgeRightBoundary - width - 6));
          let below = sell ? y + 118 : y + 62;
          let above = sell ? y - 108 : y - 138;
          // The painter separates same-candle fills vertically. Clear the
          // whole stack, including diamonds displaced from the quoted price.
          if (sameBar.length > 1) {
            for (const row of sameBar) {
              const center = painted?.get(row)?.y ?? projection.priceToY(row.price) ?? y;
              below = Math.max(below, center + 36);
              above = Math.min(above, center - 60);
            }
          }
          const fits = (top: number) => top >= 4 && top + 24 < mediaSize.height - 4 &&
            !badgeBounds.some(box => box.y < top + 30 && box.y + box.h + 6 > top &&
              left < box.x + box.w + 6 && left + width + 6 > box.x);
          const sides = sell ? [below, above] : [above, below];
          // Leave one 22px price row beneath the narrow quote overlay.
          const floor = legendBottom ? legendBottom + 6 + 22 + 6 : 6;
          const top = sides.find(y => y >= floor && fits(y))
            ?? (legendBottom && fits(floor) ? floor : sides.find(fits));
          if (width < mediaSize.width - 8 && top !== undefined) {
            const color = sell ? "#ff8888" : "#49d0ba";
            context.strokeStyle = color;
            context.beginPath();
            context.setLineDash([3, 3]);
            const anchor = sameBar.length > 1 ? painted?.get(marker) : undefined;
            context.moveTo(anchor?.x ?? x, anchor?.y ?? y);
            context.lineTo(Math.min(left + width - 6, Math.max(x, left + 6)), top < y ? top + 24 : top);
            context.stroke();
            context.setLineDash([]);
            context.fillStyle = sell ? "#411e29" : "#0c3535";
            context.beginPath();
            context.roundRect(left, top, width, 24, 4);
            context.fill();
            context.stroke();
            context.fillStyle = color;
            context.textBaseline = "middle";
            context.fillText(label, left + 8, top + 12);
            badgeBounds.push({ x: left, y: top, w: width, h: 24, ids });
          }
          context.restore();
        }
        publishBadgeBounds(badgeBounds.map(({ x, y, w, h }) => ({ x, y, w, h })));
      });
    },
  };
  const view: IPrimitivePaneView = {
    zOrder: () => "top",
    renderer: () => renderer,
  };
  return {
    setMarkers(nextMarkers: readonly ReplayChartMarker[]) {
      fillLabels = [];
      avoidRightAxisLabels = false;
      badgeBounds.length = 0;
      publishBadgeBounds([]);
      painted = undefined;
      ownedScene = undefined;
      markerPainter.releaseOwnedScene();
      markers = nextMarkers;
      if (!markers.length) markerPainter.clear();
      requestUpdate?.();
    },
    setOwnedMarkers(
      nextMarkers: readonly ReplayChartMarker[],
      avoidCandles = false,
      badges?: readonly FillBadge[],
      nextAvoidRightAxisLabels = false,
    ) {
      fillLabels = badges ?? [];
      avoidRightAxisLabels = nextAvoidRightAxisLabels;
      badgeBounds.length = 0;
      if (!nextMarkers.length) publishBadgeBounds([]);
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
    setExecutionBadgeBoundsListener(listener: ((bounds: readonly ExecutionBadgeBounds[]) => void) | null) {
      executionBadgeBoundsListener = listener;
      if (listener) listener(publishedBadgeBounds);
    },
    detached() {
      painted?.clear();
      ownedScene = undefined;
      badgeBounds.length = 0;
      publishBadgeBounds([]);
      markerPainter.clear();
      chart = null;
      series = null;
      requestUpdate = null;
    },
    updateAllViews() {},
    executionIdsAt(x: number, y: number) {
      if (!chart || !series) return [];
      const badge = badgeAt(x, y);
      if (badge?.length) {
        const owner = markers.find(marker => marker.executionIds?.includes(badge[0]));
        return owner ? markers.filter(row => row.time === owner.time).flatMap(row => row.executionIds ?? []) : badge;
      }
      const ids: string[] = [];
      const geometryFor = createHitGeometry();
      for (const marker of markers) {
        const geometry = geometryFor(marker);
        if (!geometry) continue;
        if (Math.hypot(x - geometry.x, y - geometry.y) > 14) continue;
        if (separateAxis && marker.executionIds?.length) {
          for (const row of markers) {
            if (row.time === marker.time) ids.push(...(row.executionIds ?? []));
          }
        } else ids.push(...(marker.executionIds ?? []));
      }
      return [...new Set(ids)];
    },
    hitTest(x: number, y: number) {
      if (!chart || !series) return null;
      const geometryFor = createHitGeometry();
      const labelId = badgeAt(x, y)?.[0];
      if (labelId) return { externalId: labelId, distance: 0, hitTestPriority: 2, cursorStyle: "pointer", zOrder: "top", itemType: "marker" };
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
