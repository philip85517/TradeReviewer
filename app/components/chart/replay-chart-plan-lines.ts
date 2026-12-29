import { useEffect, useLayoutEffect } from "react";
import type { ISeriesApi } from "lightweight-charts";
import type { Candle } from "../../lib/market/types";

type MutableRef<T> = { current: T };

export type PlanPriceLine = { id: string; price: number; title: string };

export function validPlanPriceLines(lines: readonly PlanPriceLine[] | undefined) {
  return (lines ?? []).filter(line => Number.isFinite(line.price) && line.price > 0);
}

export function planPriceLineOptions(lines: readonly PlanPriceLine[] | undefined) {
  return validPlanPriceLines(lines).map(line => ({
    price: line.price,
    title: line.title,
    color: "#f3ba2f",
    lineWidth: 1 as const,
    lineStyle: 2 as const,
    axisLabelVisible: true as const,
  }));
}

export function calculatePlanPriceRange(
  lines: readonly PlanPriceLine[] | undefined,
  candles: readonly Candle[],
  cursor: string,
) {
  const revealedPrices = candles
    .filter(candle => Date.parse(candle.time) <= Date.parse(cursor))
    .flatMap(candle => [candle.low, candle.high]);
  const prices = [...validPlanPriceLines(lines).map(line => line.price), ...revealedPrices];
  if (!prices.length) return null;
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const padding = Math.max((high - low) * 0.1, high * 0.01);
  return {
    from: Math.max(0.000001, low - padding),
    to: high + padding,
  };
}

export function useReplayChartPlanLineResources(options: {
  chartReady: boolean;
  planPriceLines: readonly PlanPriceLine[] | undefined;
  seriesRef: MutableRef<ISeriesApi<"Candlestick"> | null>;
}) {
  const { chartReady, planPriceLines, seriesRef } = options;

  useEffect(() => {
    const series = seriesRef.current;
    if (!chartReady || !series) return;
    const lines = planPriceLineOptions(planPriceLines).map(line => series.createPriceLine(line));
    return () => { for (const line of lines) series.removePriceLine(line); };
  }, [chartReady, planPriceLines, seriesRef]);
}

/**
 * Owns the DOM geometry lifecycle for the price-line hit targets. The chart
 * remains responsible for the chart instance; this boundary creates/removes
 * price lines and projects their HTML controls against the committed scale.
 */
export function useReplayChartPlanLineLayout(options: {
  chartReady: boolean;
  coordinateVersion: number;
  chartSizeRef: MutableRef<{ width: number; height: number }>;
  planPriceLines: readonly PlanPriceLine[] | undefined;
  controlsRef: MutableRef<Map<string, HTMLButtonElement>>;
  seriesRef: MutableRef<ISeriesApi<"Candlestick"> | null>;
}) {
  const { chartReady, coordinateVersion, chartSizeRef, planPriceLines, controlsRef, seriesRef } = options;

  useLayoutEffect(() => {
    const visible: { button: HTMLButtonElement; y: number }[] = [];
    const chartHeight = chartSizeRef.current.height;
    for (const line of planPriceLines ?? []) {
      const button = controlsRef.current.get(line.id);
      if (!button) continue;
      const y = seriesRef.current?.priceToCoordinate(line.price);
      if (y == null || !Number.isFinite(y) || y < 20 || y > chartHeight - 20) {
        button.style.display = "none";
        continue;
      }
      button.style.display = "";
      button.style.top = `${y - 18}px`;
      visible.push({ button, y });
    }

    // Keep each hit target centered on its price. Only overlapping rows need
    // horizontal space, so ordinary lines retain the original left offset.
    const placed: { y: number; left: number; button: HTMLButtonElement }[] = [];
    const stage = visible[0]?.button.closest<HTMLElement>(".chart-stage");
    const legend = stage?.querySelector<HTMLElement>(".chart-ma-legend");
    const stageRect = stage?.getBoundingClientRect();
    const legendRect = legend?.getBoundingClientRect();
    const legendBounds = stageRect && legendRect ? {
      left: legendRect.left - stageRect.left,
      right: legendRect.right - stageRect.left,
      top: legendRect.top - stageRect.top,
      bottom: legendRect.bottom - stageRect.top,
    } : null;
    for (const { button, y } of visible) {
      let left = 8;
      if (legendBounds && y + 18 > legendBounds.top && y - 18 < legendBounds.bottom && left < legendBounds.right) {
        left = Math.max(left, Math.ceil(legendBounds.right + 8));
      }
      for (const other of placed) {
        if (Math.abs(y - other.y) >= 36) continue;
        const width = Math.ceil(other.button.getBoundingClientRect().width || other.button.offsetWidth);
        left = Math.max(left, other.left + width + 4);
      }
      placed.push({ button, y, left });
    }
    for (const { button, left } of placed) button.style.left = `${left}px`;
  }, [chartReady, coordinateVersion, controlsRef, planPriceLines, seriesRef, chartSizeRef]);
}
