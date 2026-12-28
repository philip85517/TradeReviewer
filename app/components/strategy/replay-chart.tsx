import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  LineSeries,
  type Time,
} from "lightweight-charts";
import type { Replay } from "../../lib/contracts/strategy-replay";
import { projectReplay, rangeForReplay, type ReplayMarker, type ReplayView } from "./replay-chart-data";

type Props = {
  data: Replay;
  symbol: string;
  weekly: boolean;
  identity: string;
  locationRequest?: number;
  onSelect: (revision: number, event?: number) => void;
  onInteract: () => void;
};

function restore(key: string): ReplayView | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    const range = saved?.range;
    if (
      typeof saved?.date === "string" &&
      Number.isFinite(range?.from) &&
      Number.isFinite(range?.to) &&
      range.from < range.to
    )
      return saved;
  } catch {
    /* Storage may be disabled or corrupted. */
  }
}

function dayLabel(time: Time) {
  if (typeof time === "string") return time;
  if (typeof time === "number") return new Date(time * 1000).toISOString().slice(0, 10);
  return time.year + "-" + String(time.month).padStart(2, "0") + "-" + String(time.day).padStart(2, "0");
}

function axis(compact: boolean) {
  return {
    tickMarkMaxCharacterLength: compact ? 2 : 5,
    tickMarkFormatter: (time: Time) => dayLabel(time).slice(compact ? -2 : 5),
  };
}

export function ReplayChart({
  data,
  symbol,
  weekly,
  identity,
  locationRequest,
  onSelect,
  onInteract,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const key = "strategy:replay:" + JSON.stringify([identity, symbol, weekly]);
  const model = useMemo(() => projectReplay(data, symbol, weekly), [data, symbol, weekly]);
  const [choice, setChoice] = useState<ReplayMarker>();
  const select = useRef(onSelect);
  const lastLocation = useRef(locationRequest === undefined ? undefined : 0);
  const render = useRef<(next: typeof model, locate: boolean) => void>(() => {});
  useLayoutEffect(() => {
    select.current = onSelect;
  }, [onSelect]);

  useLayoutEffect(() => {
    const root = host.current!;
    const style = getComputedStyle(root);
    let rise = style.getPropertyValue("--market-up").trim();
    let fall = style.getPropertyValue("--market-down").trim();
    let compact = root.clientWidth < 680;
    const grid = { color: style.getPropertyValue("--line").trim() };
    const chart = createChart(root, {
      width: root.clientWidth,
      height: root.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: style.getPropertyValue("--muted").trim(),
      },
      grid: { vertLines: grid, horzLines: grid },
      timeScale: {
        borderVisible: false,
        minBarSpacing: 6,
        shiftVisibleRangeOnNewBar: false,
        lockVisibleTimeRangeOnResize: true,
        ...axis(compact),
      },
      rightPriceScale: {
        borderVisible: false,
        entireTextOnly: true,
        scaleMargins: { top: 0.15, bottom: 0.16 },
      },
      localization: { locale: "zh-CN", dateFormat: "yyyy-MM-dd" },
    });
    const candle = symbol
      ? chart.addSeries(CandlestickSeries, {
          upColor: rise,
          downColor: fall,
          wickUpColor: rise,
          wickDownColor: fall,
          borderVisible: false,
        })
      : null;
    const line = candle
      ? null
      : chart.addSeries(LineSeries, {
          color: "#69aaff",
          lineWidth: 2,
          pointMarkersVisible: true,
          pointMarkersRadius: 4,
          priceFormat: { type: "price", precision: 5, minMove: 0.00001 },
        });
    const series = candle ?? line!;
    const markers = createSeriesMarkers<Time>(series, []);
    const scale = chart.timeScale();
    let current: typeof model;
    let view = restore(key);
    let automatic = view?.automatic ?? !view;
    function manual() {
      automatic = false;
    }
    root.addEventListener("wheel", manual);
    root.addEventListener("pointerdown", manual);
    let frame = 0;
    let timer = 0;
    function save() {
      if (!view) return;
      try {
        sessionStorage.setItem(key, JSON.stringify(view));
      } catch {
        /* Keep in-memory view. */
      }
    }
    function measure() {
      const point = current.points.at(-1);
      const range = scale.getVisibleLogicalRange();
      if (!point || !range) return;
      view = { date: current.cutoff, range, automatic };
      root.dataset.from = String(range.from);
      root.dataset.to = String(range.to);
      root.dataset.plotWidth = String(scale.width());
      root.dataset.lastX = String(scale.timeToCoordinate(point.time));
      root.dataset.lastY = String(series.priceToCoordinate("close" in point ? point.close : point.value));
      window.clearTimeout(timer);
      timer = window.setTimeout(save, 300);
    }
    function changed() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    }
    scale.subscribeVisibleLogicalRangeChange(changed);
    scale.subscribeSizeChange(changed);
    chart.subscribeClick(({ time, hoveredInfo }) => {
      if (time === undefined) return;
      const trade = current.trades.find((t) => t.time + t.side === hoveredInfo?.objectId);
      if (trade) {
        if (trade.fills.length > 1) return setChoice(trade);
        const { revision, event } = trade.fills[0];
        return select.current(revision, event);
      }
      const revision = current.revisions.get(dayLabel(time));
      if (revision !== undefined) select.current(revision);
    });
    function updateMarkers() {
      markers.setMarkers(
        current.trades.map(({ time, side, fills }) => ({
          id: time + side,
          time,
          position: side === "buy" ? "belowBar" : "aboveBar",
          color: side === "buy" ? rise : fall,
          shape: side === "buy" ? "arrowUp" : "arrowDown",
          text: (side === "buy" ? "买入" : "卖出") + (fills.length > 1 ? "×" + fills.length : ""),
        })),
      );
    }
    render.current = (next, locate) => {
      current = next;
      candle?.setData(next.candles);
      line?.setData(next.line);
      updateMarkers();
      const count = next.points.length;
      if (!count) {
        for (const name of ["from", "to", "plotWidth", "lastX", "lastY"]) delete root.dataset[name];
        return;
      }
      const range = rangeForReplay(view, count, next.cutoff, locate);
      view = { date: next.cutoff, range, automatic };
      scale.setVisibleLogicalRange(range);
      changed();
    };
    const observer = new ResizeObserver(() => {
      if (!root.clientWidth || !root.clientHeight) return;
      chart.resize(root.clientWidth, root.clientHeight);
      if (compact !== root.clientWidth < 680) {
        compact = !compact;
        scale.applyOptions(axis(compact));
      }
    });
    observer.observe(root);
    const theme = new MutationObserver(() => {
      rise = style.getPropertyValue("--market-up").trim();
      fall = style.getPropertyValue("--market-down").trim();
      candle?.applyOptions({ upColor: rise, downColor: fall, wickUpColor: rise, wickDownColor: fall });
      updateMarkers();
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-color-scheme"] });
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("pagehide", save);
      root.removeEventListener("wheel", manual);
      root.removeEventListener("pointerdown", manual);
      theme.disconnect();
      observer.disconnect();
      scale.unsubscribeVisibleLogicalRangeChange(changed);
      scale.unsubscribeSizeChange(changed);
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      save();
      chart.remove();
    };
  }, [key, symbol]);

  useLayoutEffect(() => {
    render.current(model, lastLocation.current !== locationRequest);
    lastLocation.current = locationRequest;
  }, [key, model, locationRequest]);

  return (
    <>
      <div
        ref={host}
        className="rp-canvas"
        role="img"
        data-last-date={model.points.at(-1)?.time}
        aria-label={`${symbol || "组合净值"} · ${weekly ? "周线" : "日线"} · 截至 ${model.cutoff || "—"}`}
        onPointerDown={onInteract}
        onWheel={onInteract}
      >
        {!model.points.length && <span style={{ position: "absolute" }}>暂无可见数据</span>}
      </div>
      {choice && model.trades.includes(choice) && (
        <TradeChoice marker={choice} data={data} onSelect={onSelect} dismiss={() => setChoice(undefined)} />
      )}
    </>
  );
}

function TradeChoice({
  data,
  marker,
  onSelect,
  dismiss,
}: Pick<Props, "data" | "onSelect"> & {
  marker: ReplayMarker;
  dismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    dialog.current!.showModal();
  }, []);
  const action = marker.side === "buy" ? "买入" : "卖出";
  return (
    <dialog ref={dialog} className="st-editor" aria-label="选择成交" onClose={dismiss}>
      <header className="rp-row">
        <h2>选择成交 · {action}</h2>
        <button onClick={() => dialog.current?.close()}>关闭</button>
      </header>
      <div style={{ display: "grid", gap: 8 }}>
        {marker.fills.map(({ revision, event }) => {
          const day = data.days[revision];
          const fill = day.book.fills[event];
          return (
            <button
              key={revision + ":" + event}
              style={{ minHeight: 44, height: "auto", overflowWrap: "anywhere" }}
              onClick={() => {
                dialog.current?.close();
                onSelect(revision, event);
              }}
            >
              {day.date} · 第 {event + 1} 笔 · {fill.instrumentId} · {fill.quantity} 股 × {fill.price}
            </button>
          );
        })}
      </div>
    </dialog>
  );
}
