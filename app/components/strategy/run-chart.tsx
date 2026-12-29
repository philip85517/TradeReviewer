import { useLayoutEffect, useRef } from "react";
import {
  CandlestickSeries, ColorType, createChart, createSeriesMarkers, LineSeries,
  type LogicalRange, type Time,
} from "lightweight-charts";
import type { StrategyRun } from "../../lib/contracts/strategy";
import { centerRunRange, revealRunIndex, type RunLogicalRange } from "./run-chart-viewport";

// The demo spans one month. Keep every trading day legible on a narrow axis.
function dateAxis(compact: boolean) {
  return {
    tickMarkMaxCharacterLength: compact ? 2 : 5,
    tickMarkFormatter(time: Time) {
      const monthDay = typeof time === "string" ? time.slice(5, 10)
        : typeof time === "number" ? new Date(time * 1000).toISOString().slice(5, 10)
        : String(time.month).padStart(2, "0") + "-" + String(time.day).padStart(2, "0");
      return compact ? monthDay.slice(-2) : monthDay;
    },
  };
}

export function RunChart({ run, symbol, pause, locationRequest }: {
  run: StrategyRun; symbol: string; pause: () => void; locationRequest: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const key = `strategy:viewport:${run.id}:${symbol}`;
  const lastLocation = useRef(locationRequest);
  const update = useRef<(data: StrategyRun, locate: boolean) => void>(() => {});
  useLayoutEffect(() => {
    const root = host.current!;
    const style = getComputedStyle(root);
    const rise = style.getPropertyValue("--market-up").trim() || "#53d7a0";
    const fall = style.getPropertyValue("--market-down").trim() || "#ff8592";
    const grid = { color: "#1e2c40" };
    let compact = root.clientWidth < 480;
    const chart = createChart(root, {
      width: root.clientWidth, height: root.clientHeight,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#adbbcf" },
      grid: { vertLines: grid, horzLines: grid },
      timeScale: {
        borderVisible: false,
        barSpacing: 56,
        minBarSpacing: 24,
        rightOffset: 0,
        shiftVisibleRangeOnNewBar: false,
        lockVisibleTimeRangeOnResize: true,
        ...dateAxis(compact),
      },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: .14, bottom: .16 } },
      localization: { locale: "zh-CN", dateFormat: "yyyy-MM-dd" },
    });
    const candle = symbol ? chart.addSeries(CandlestickSeries, {
      upColor: rise, downColor: fall, wickUpColor: rise, wickDownColor: fall, borderVisible: false,
    }) : null;
    const line = candle ? null : chart.addSeries(LineSeries, {
      color: "#69aaff", lineWidth: 2, pointMarkersVisible: true, pointMarkersRadius: 4,
      priceFormat: { type: "price", precision: 5, minMove: .00001 },
    });
    const markers = createSeriesMarkers<Time>(candle ?? line!, []);
    const scale = chart.timeScale();
    let currentDate = "";
    let remembered: RunLogicalRange | null = null;
    const remember = () => {
      const range = scale.getVisibleLogicalRange();
      if (!range) return;
      remembered = range;
      try { sessionStorage.setItem(key, JSON.stringify({ range, date: currentDate })); } catch { /* private mode */ }
    };
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
      const savedRange = saved?.range;
      if (savedRange && Number.isFinite(savedRange.from) && Number.isFinite(savedRange.to)
        && savedRange.to > savedRange.from && typeof saved.date === "string") {
        remembered = savedRange;
        currentDate = saved.date;
      }
    } catch { /* damaged cache */ }
    update.current = (data, locate) => {
      // setData can make lightweight-charts publish its own temporary range.
      // Capture the last user/program range before that callback fires.
      const previousRange = remembered;
      const dateChanged = currentDate !== data.viewDate;
      const prices = data.bars.filter(b => b.instrumentId === symbol);
      candle?.setData(prices.map(b => ({
        time: b.date, open: +b.open, high: +b.high, low: +b.low, close: +b.close,
      })));
      line?.setData(data.checkpoints.map(p => ({
        time: p.date, value: +p.netAsset / +data.execution.initialCapital,
      })));
      markers.setMarkers(data.decisions.flatMap(d => {
        const orders = d.orders.filter(o => !symbol || o.instrumentId === symbol);
        if (!orders.length) return [];
        const buy = orders.some(o => o.side === "buy");
        return [{
          time: d.date, position: buy ? "belowBar" as const : "aboveBar" as const,
          color: buy ? rise : fall, shape: buy ? "arrowUp" as const : "arrowDown" as const,
          text: orders.length > 1 ? "换仓" : buy ? "买入" : "卖出",
        }];
      }));
      const count = candle ? prices.length : data.checkpoints.length;
      const next = !previousRange ? centerRunRange(count)
        : dateChanged || locate ? revealRunIndex(previousRange, count - 1) : previousRange;
      currentDate = data.viewDate;
      remembered = next;
      scale.setVisibleLogicalRange(next as LogicalRange);
      remember();
    };
    scale.subscribeVisibleLogicalRangeChange(remember);
    const observer = new ResizeObserver(() => {
      if (!root.clientWidth || !root.clientHeight) return;
      chart.resize(root.clientWidth, root.clientHeight);
      if (compact !== (root.clientWidth < 480)) {
        compact = !compact;
        scale.applyOptions(dateAxis(compact));
      }
    });
    observer.observe(root);
    return () => {
      remember();
      observer.disconnect();
      scale.unsubscribeVisibleLogicalRangeChange(remember);
      chart.remove();
    };
  }, [key, symbol]);
  useLayoutEffect(() => {
    // A deliberate event jump can target the same day after the user pans away.
    update.current(run, locationRequest !== lastLocation.current);
    lastLocation.current = locationRequest;
  }, [run, symbol, locationRequest]);
  return <div ref={host} className="st-plot" role="img"
    aria-label={`${symbol || "组合净值"} · 截至 ${run.viewDate}`}
    onPointerDown={pause} onWheel={pause} />;
}
