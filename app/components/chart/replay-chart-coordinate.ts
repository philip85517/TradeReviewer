import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { IChartApi, ISeriesApi, Logical } from "lightweight-charts";
import type { Candle } from "../../lib/market/types";
import { chartTime } from "./replay-chart-time";
import type { PlanPriceLine } from "./replay-chart-plan-lines";
import type { ChartCoordinateAdapter } from "./drawing-canvas";

type MutableRef<T> = { current: T };

export type ReplayChartCoordinateRefs = {
  chart: MutableRef<IChartApi | null>;
  series: MutableRef<ISeriesApi<"Candlestick"> | null>;
  appliedValidCandles: MutableRef<Candle[]>;
  chartSize: MutableRef<{ width: number; height: number }>;
};

type ReplayChartCoordinateAccessors = {
  chart: () => IChartApi | null;
  series: () => ISeriesApi<"Candlestick"> | null;
};

export function createReplayChartCoordinateAdapter(
  refs: ReplayChartCoordinateAccessors,
  candles: readonly Candle[],
): ChartCoordinateAdapter {
  return {
    timeToX: (time) => {
      const timestamp = chartTime(time);
      const timeScale = refs.chart()?.timeScale();
      if (timestamp === null) return null;
      const projected = timeScale?.timeToCoordinate(timestamp);
      if (projected !== null && projected !== undefined) return projected;
      if (candles.length < 2) return null;
      const first = Date.parse(candles[0].time);
      const delta = Date.parse(candles[1].time) - first;
      const target = Date.parse(time);
      if (!Number.isFinite(first) || !Number.isFinite(delta) || delta <= 0 || !Number.isFinite(target)) return null;
      return timeScale?.logicalToCoordinate(((target - first) / delta) as Logical) ?? null;
    },
    priceToY: (price) => refs.series()?.priceToCoordinate(price) ?? null,
    xToTime: (x) => {
      const timeScale = refs.chart()?.timeScale();
      const time = timeScale?.coordinateToTime(x);
      if (typeof time === "number") return new Date(time * 1000).toISOString();
      const logical = timeScale?.coordinateToLogical(x);
      if (logical === null || logical === undefined || candles.length < 2) return null;
      const first = Date.parse(candles[0].time);
      const delta = Date.parse(candles[1].time) - first;
      if (!Number.isFinite(first) || !Number.isFinite(delta) || delta <= 0) return null;
      return new Date(first + Number(logical) * delta).toISOString();
    },
    yToPrice: (y) => refs.series()?.coordinateToPrice(y) ?? null,
  };
}

export function useReplayChartCoordinateAdapter(
  chart: ReplayChartCoordinateRefs["chart"],
  series: ReplayChartCoordinateRefs["series"],
  candles: readonly Candle[],
): ChartCoordinateAdapter {
  return useMemo(
    () => createReplayChartCoordinateAdapter({ chart: () => chart.current, series: () => series.current }, candles),
    [candles, chart, series],
  );
}

export function useReplayChartCoordinateProbe(
  {
    chart: chartRef,
    series: seriesRef,
    appliedValidCandles: appliedValidCandlesRef,
    chartSize: chartSizeRef,
  }: ReplayChartCoordinateRefs,
  planPriceLines: readonly PlanPriceLine[] | undefined,
  chartReady: boolean,
  coordinateVersion: number,
  onCoordinateVersion: (update: (version: number) => number) => void,
) {
  const coordinateProbeRef = useRef<string | null>(null);
  const coordinateProbeFrameRef = useRef<number | null>(null);
  const coordinateProbeFrameKindRef = useRef<"raf" | "timeout" | null>(null);
  const coordinateProbePricesRef = useRef<number[]>([]);
  const coordinateProbeSignature = useCallback(
    (chart: IChartApi, series: ISeriesApi<"Candlestick">, sample: Candle) => {
      const scale = chart.timeScale();
      const range = scale.getVisibleLogicalRange?.();
      const sampleTime = chartTime(sample.time);
      const x =
        sampleTime !== null && typeof scale.timeToCoordinate === "function"
          ? scale.timeToCoordinate(sampleTime)
          : null;
      const prices = [
        sample.open,
        sample.high,
        sample.low,
        sample.close,
        ...appliedValidCandlesRef.current.slice(-2, -1).map((candle) => candle.close),
        ...coordinateProbePricesRef.current,
      ];
      const y = [...new Set(prices.filter(Number.isFinite))]
        .map((price) => series.priceToCoordinate(price))
        .join(",");
      return [chartSizeRef.current.width, chartSizeRef.current.height, range?.from, range?.to, x, y].join("|");
    },
    [appliedValidCandlesRef, chartSizeRef],
  );

  const scheduleCoordinateProbe = useCallback(() => {
    if (coordinateProbeFrameRef.current !== null || typeof window === "undefined") return;
    const run = () => {
      coordinateProbeFrameRef.current = null;
      coordinateProbeFrameKindRef.current = null;
      const chart = chartRef.current;
      const series = seriesRef.current;
      const sample = appliedValidCandlesRef.current.at(-1);
      if (!chart || !series || !sample) return;
      const signature = coordinateProbeSignature(chart, series, sample);
      if (coordinateProbeRef.current === null) coordinateProbeRef.current = signature;
      else if (coordinateProbeRef.current !== signature) {
        coordinateProbeRef.current = signature;
        onCoordinateVersion((version) => version + 1);
      }
    };
    if (typeof window.requestAnimationFrame === "function") {
      coordinateProbeFrameKindRef.current = "raf";
      coordinateProbeFrameRef.current = window.requestAnimationFrame(run);
    } else {
      coordinateProbeFrameKindRef.current = "timeout";
      coordinateProbeFrameRef.current = window.setTimeout(run, 16);
    }
  }, [coordinateProbeSignature, onCoordinateVersion, appliedValidCandlesRef, chartRef, seriesRef]);

  useLayoutEffect(() => {
    coordinateProbePricesRef.current = (planPriceLines ?? []).map((line) => line.price).filter(Number.isFinite);
  }, [planPriceLines]);

  useLayoutEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    const sample = appliedValidCandlesRef.current.at(-1);
    if (!chart || !series || !sample) return;
    coordinateProbeRef.current = coordinateProbeSignature(chart, series, sample);
  }, [chartReady, coordinateProbeSignature, coordinateVersion, appliedValidCandlesRef, chartRef, seriesRef]);

  useEffect(
    () => () => {
      if (coordinateProbeFrameRef.current !== null && typeof window !== "undefined") {
        if (coordinateProbeFrameKindRef.current === "raf")
          window.cancelAnimationFrame(coordinateProbeFrameRef.current);
        else window.clearTimeout(coordinateProbeFrameRef.current);
        coordinateProbeFrameRef.current = null;
        coordinateProbeFrameKindRef.current = null;
      }
    },
    [],
  );

  return scheduleCoordinateProbe;
}
