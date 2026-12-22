import { useLayoutEffect, useRef } from "react";
import {
  CandlestickSeries, ColorType, createChart, createSeriesMarkers, LineSeries,
  type LogicalRange, type Time,
} from "lightweight-charts";
import type { StrategyRun } from "../../lib/contracts/strategy";

export function RunChart({ run, symbol, pause }: {
  run: StrategyRun; symbol: string; pause: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const key = `strategy:viewport:${run.id}:${symbol}`;
  const update = useRef<(data: StrategyRun) => void>(() => {});
  useLayoutEffect(() => {
    const root = host.current!;
    const style = getComputedStyle(root);
    const rise = style.getPropertyValue("--market-up").trim();
    const fall = style.getPropertyValue("--market-down").trim();
    const grid = { color: "#1e2c40" };
    const chart = createChart(root, {
      width: root.clientWidth, height: root.clientHeight,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#adbbcf" },
      grid: { vertLines: grid, horzLines: grid },
      timeScale: { borderVisible: false, barSpacing: 40, rightOffset: 1, shiftVisibleRangeOnNewBar: false, lockVisibleTimeRangeOnResize: true },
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
    const remember = () => {
      const range = scale.getVisibleLogicalRange();
      if (!range) return;
      try { sessionStorage.setItem(key, JSON.stringify({range, date})); } catch { /* private mode */ }
    };
    let prior: LogicalRange | null = null;
    let date = "";
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
      if (saved?.range && typeof saved.date === "string") {
        prior = saved.range;
        date = saved.date;
      }
    } catch { /* damaged cache */ }
    update.current = (data) => {
      const range = scale.getVisibleLogicalRange() ?? prior;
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
          text: orders.length > 1 ? "换仓" : buy ? "买" : "卖",
        }];
      }));
      if (range && Number.isFinite(range.from) && Number.isFinite(range.to) && range.to > range.from) {
        const last = (candle ? prices : data.checkpoints).length - 1;
        const shift = date !== data.viewDate
          ? last + .5 > range.to ? last + .5 - range.to : last - .5 < range.from ? last - .5 - range.from : 0
          : 0;
        scale.setVisibleLogicalRange({ from: range.from + shift, to: range.to + shift });
      }
      date = data.viewDate;
      remember();
    };
    scale.subscribeVisibleLogicalRangeChange(remember);
    const observer = new ResizeObserver(() => {
      if (root.clientWidth && root.clientHeight) chart.resize(root.clientWidth, root.clientHeight);
    });
    observer.observe(root);
    return () => {
      remember();
      observer.disconnect();
      scale.unsubscribeVisibleLogicalRangeChange(remember);
      chart.remove();
    };
  }, [key, symbol]);
  useLayoutEffect(() => update.current(run), [run, symbol]);
  return <div ref={host} className="st-plot" role="img"
    aria-label={`${symbol || "组合净值"} · 截至 ${run.viewDate}`}
    onPointerDown={pause} onWheel={pause} />;
}
