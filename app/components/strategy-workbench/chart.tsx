'use client';
import { useEffect, useRef, type ReactNode } from 'react';
import { weeklyBars, weekStart, mapDateRange } from '../../lib/strategy-workbench/chart-period';
import { createChart, LineSeries, CandlestickSeries, createSeriesMarkers, ColorType, type IChartApi, type ISeriesApi, type ISeriesMarkersPluginApi, type MouseEventParams, type Time } from 'lightweight-charts';
type Bar = {
  day: string;
  value: number | null;
  open?: number; high?: number; low?: number;
};
type Mode = 'value' | 'candle';

// At a peak or trough the default trade label can sit on the line itself.
// Use only the points already plotted, including at the current replay cutoff.
function tradeLabelPosition(points: Bar[], day: string, side: 'buy' | 'sell') {
  const index = points.findIndex(point => point.day === day);
  const value = points[index]?.value;
  if (value != null) {
    const adjacent = [points[index - 1]?.value, points[index + 1]?.value]
      .filter((v): v is number => v != null);
    if (adjacent.length && adjacent.every(v => v < value)) return 'aboveBar' as const;
    if (adjacent.length && adjacent.every(v => v > value)) return 'belowBar' as const;
  }
  return side === 'buy' ? 'belowBar' as const : 'aboveBar' as const;
}

export function Chart({ bars, assetBars, assetName, mode, initialRanges, onRange, accountCapital, fills = [], period = 'day', calendar = [], visibleThrough, onPeriodRange, onManualNavigation, hideAssetCaption = false, renderCaption }: {
  bars: Bar[];
  assetBars?: Bar[];
  assetName?: string;
  hideAssetCaption?: boolean;
  renderCaption?: (incomplete: string[]) => ReactNode;
  mode: Mode;
  initialRanges: Record<string, {
    from: number;
    to: number;
  }>;
  onRange: (mode: Mode, range: {
    from: number;
    to: number;
  }) => void;
  accountCapital?: number;
  period?: 'day' | 'week';
  calendar?: readonly string[];
  visibleThrough?: string;
  onPeriodRange?: (key: string, range: {from:number;to:number}) => void;
  onManualNavigation?: () => void;
  fills?: { day: string; side: 'buy' | 'sell'; quantity: number }[];
}) {
  const dragStart = useRef<{x:number; y:number} | null>(null);
  const shownAssetBars = assetBars?.filter(b => b.day <= (visibleThrough ?? bars.at(-1)?.day ?? '')) ?? [];
  const hasCandles = mode === 'candle' && shownAssetBars.some(b => b.value !== null) && shownAssetBars.filter(b => b.value !== null).every(b => b.open !== undefined && b.high !== undefined && b.low !== undefined);
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const hover = useRef<HTMLDivElement>(null);
  const clearHover = () => { if (hover.current) hover.current.hidden = true; };
  const series = useRef<ISeriesApi<'Line'> | ISeriesApi<'Candlestick'> | null>(null);
  const lastPrice = useRef<number | null>(null);
  const markers = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const ranges = useRef<Record<string, {
    from: number;
    to: number;
  } | null>>(initialRanges);
  const currentMode = useRef(mode);
  const currentKey = useRef(`${mode}:${period}`);
  const priorDates = useRef<string[]>([]);
  const updating = useRef(false);
  const periodCallback = useRef(onPeriodRange);
  const pendingFrame = useRef<number | null>(null);
  const updateGeneration = useRef(0);
  const callback = useRef(onRange);
  useEffect(() => { callback.current = onRange; periodCallback.current = onPeriodRange; }, [onRange, onPeriodRange]);
  useEffect(() => {
    if (!el.current)
      return;
    const c = createChart(el.current, { autoSize: true, crosshair: { vertLine: { labelVisible: false }, horzLine: { labelVisible: false } }, localization: { tickmarksPriceFormatter: (values: number[]) => { const current = lastPrice.current; const active = series.current; const y = current == null ? null : active?.priceToCoordinate(current); const digits = currentMode.current === 'value' ? 4 : 2; return values.map(value => { const tickY = active?.priceToCoordinate(value); return y != null && tickY != null && Math.abs(y - tickY) < 18 ? '' : value.toFixed(digits); }); } }, layout: { background: { type: ColorType.Solid, color: '#111a26' }, textColor: '#71829b' }, grid: { vertLines: { visible: false }, horzLines: { color: '#283448' } }, rightPriceScale: { borderVisible: false, entireTextOnly: true, scaleMargins: { top: 0.23, bottom: 0.13 } }, timeScale: { borderVisible: false, rightOffset: 3, lockVisibleTimeRangeOnResize: true, shiftVisibleRangeOnNewBar: false } });
    chart.current = c;
    const crosshairMoved = (param: MouseEventParams<Time>) => {
      const target = hover.current;
      const active = series.current;
      if (!target || !active || !param.time || !param.point || param.point.x < 0 || param.point.y < 0 || param.point.x >= el.current!.clientWidth || param.point.y >= el.current!.clientHeight) { clearHover(); return; }
      const data = param.seriesData.get(active);
      const value = data && ('value' in data ? data.value : 'close' in data ? data.close : undefined);
      if (typeof value !== 'number' || !Number.isFinite(value)) { clearHover(); return; }
      const time = param.time;
      const day = typeof time === 'string' ? time : typeof time === 'object' ? `${time.year}-${String(time.month).padStart(2, '0')}-${String(time.day).padStart(2, '0')}` : '';
      if (!day) { clearHover(); return; }
      target.textContent = data && 'open' in data && 'high' in data && 'low' in data && 'close' in data ? `${day} · 开 ${data.open.toFixed(2)} 高 ${data.high.toFixed(2)} 低 ${data.low.toFixed(2)} 收 ${data.close.toFixed(2)}` : `${day} · ${currentMode.current === 'value' ? '净值' : '收盘价'} ${value.toFixed(currentMode.current === 'value' ? 4 : 2)}`;
      target.hidden = false;
      // Position within the visible part of the chart, including scrollable
      // ancestors, without moving the canvas or covering pointer events.
      const rect = el.current!.getBoundingClientRect();
      if (rect.width && rect.height) {
        let left = Math.max(rect.left, 0), top = Math.max(rect.top, 0);
        let right = Math.min(rect.right, window.innerWidth), bottom = Math.min(rect.bottom, window.innerHeight);
        for (let parent = el.current!.parentElement; parent; parent = parent.parentElement) {
          const style = getComputedStyle(parent);
          const clipX = /^(auto|scroll|hidden|clip)$/.test(style.overflowX);
          const clipY = /^(auto|scroll|hidden|clip)$/.test(style.overflowY);
          if (!clipX && !clipY) continue;
          const box = parent.getBoundingClientRect();
          if (clipX) { left = Math.max(left, box.left + parent.clientLeft); right = Math.min(right, box.left + parent.clientLeft + parent.clientWidth); }
          if (clipY) { top = Math.max(top, box.top + parent.clientTop); bottom = Math.min(bottom, box.top + parent.clientTop + parent.clientHeight); }
        }
        const width = right - left - 16, height = bottom - top - 16;
        if (width <= 0 || height <= 0) { clearHover(); return; }
        target.style.left = `${left - rect.left + 8}px`;
        target.style.top = `${top - rect.top + 8}px`;
        target.style.maxWidth = `${width}px`;
        if (target.getBoundingClientRect().height > height) clearHover();
      }
    };
    const hideOnScroll = () => clearHover();
    document.addEventListener('scroll', hideOnScroll, true);
    window.addEventListener('resize', hideOnScroll);
    c.subscribeCrosshairMove(crosshairMoved);
    const changed = (range: {
      from: number;
      to: number;
    } | null) => {
      if (!range || updating.current) return;
      const key = currentKey.current;
      if (pendingFrame.current !== null) cancelAnimationFrame(pendingFrame.current);
      pendingFrame.current = requestAnimationFrame(() => {
        pendingFrame.current = null;
        if (key !== currentKey.current || updating.current) return;
        const actual = c.timeScale().getVisibleLogicalRange();
        if (!actual) return;
        ranges.current[key] = actual;
        if (periodCallback.current) periodCallback.current(key, actual);
        else callback.current(currentMode.current, actual);
      });
    };
    c.timeScale().subscribeVisibleLogicalRangeChange(changed);
    return () => { if (pendingFrame.current !== null) cancelAnimationFrame(pendingFrame.current); c.unsubscribeCrosshairMove(crosshairMoved); document.removeEventListener('scroll', hideOnScroll, true); window.removeEventListener('resize', hideOnScroll); series.current = null; markers.current = null; c.remove(); chart.current = null; };
  }, []);
  useEffect(() => {
    const c = chart.current;
    if (!c)
      return;
    clearHover();
    updating.current = true;
    // Reserve room for the short day labels when adjacent real candles are shown.
    // Restore the library default for close-only and net-value lines.
    c.timeScale().applyOptions({tickMarkMaxCharacterLength: hasCandles ? 4 : 8});
    if (series.current) {
      ranges.current[currentKey.current] = c.timeScale().getVisibleLogicalRange();
      c.removeSeries(series.current);
    }
    currentMode.current = mode;
    series.current = !hasCandles ? c.addSeries(LineSeries, { color: '#6ca8ff', lineWidth: 2, priceFormat: mode === 'value' ? { type: 'price', precision: 4, minMove: 0.0001 } : { type: 'price', precision: 2, minMove: 0.01 } }) : c.addSeries(CandlestickSeries, { upColor: '#53d7a0', downColor: '#ff8592', borderVisible: false, wickUpColor: '#53d7a0', wickDownColor: '#ff8592' });
    markers.current = hasCandles ? createSeriesMarkers(series.current as ISeriesApi<'Candlestick'>, []) : createSeriesMarkers(series.current as ISeriesApi<'Line'>, []);
  }, [mode, hasCandles]);
  useEffect(() => {
    const c = chart.current;
    const s = series.current;
    if (!c || !s)
      return;
    clearHover();
    const key = `${mode}:${period}`;
    const previousKey = currentKey.current;
    const previousRange = c.timeScale().getVisibleLogicalRange() ?? ranges.current[previousKey];
    if (previousRange && previousKey !== key) ranges.current[previousKey] = previousRange;
    const oldRange = ranges.current[key] ?? (period === 'day' ? ranges.current[mode] : null)
      ?? (previousKey === key && priorDates.current.length ? previousRange : null);
    updating.current = true;
    const generation = ++updateGeneration.current;
    const history = mode === 'candle' ? (assetBars ?? []) : bars;
    const cutoff = visibleThrough ?? bars.at(-1)?.day ?? '';
    const safeBars = bars.filter(b => b.day <= cutoff);
    const points = history.filter(b => b.day <= cutoff);
    const candles = points.flatMap(b => b.value !== null && b.open !== undefined && b.high !== undefined && b.low !== undefined ? [{day:b.day,open:b.open,high:b.high,low:b.low,close:b.value}] : []);
    const weekly = weeklyBars(candles, calendar, cutoff);
    const lineWeeks = weeklyBars(points.flatMap(b => b.value === null ? [] : [{day:b.day,open:b.value,high:b.value,low:b.value,close:b.value}]), calendar, cutoff);
    const displayed = period === 'week' ? weekly : candles;
    let linePoints: Bar[] = [];
    if (!hasCandles) {
      const values = mode === 'value' && accountCapital ? points.map(b => ({...b,value:b.value === null ? null : b.value / accountCapital})) : points;
      linePoints = period === 'week' ? values.filter((b,i) => i === values.length-1 || weekStart(b.day) !== weekStart(values[i+1].day)).map(b => ({...b,day:lineWeeks.find(w => weekStart(w.day) === weekStart(b.day))?.day ?? b.day})) : values;
      lastPrice.current = linePoints.filter(b => b.value !== null).at(-1)?.value ?? null;
      (s as ISeriesApi<'Line'>).setData(linePoints.map(b => b.value === null ? {time:b.day as Time} : {time:b.day as Time,value:b.value}));
    } else {
      const data = period === 'week' ? displayed.map(b => ({time:b.day as Time,open:b.open,high:b.high,low:b.low,close:b.close})) : points.map(b => b.value === null || b.open === undefined || b.high === undefined || b.low === undefined ? {time:b.day as Time} : {time:b.day as Time,open:b.open,high:b.high,low:b.low,close:b.value});
      lastPrice.current = [...data].reverse().find(b => 'close' in b)?.close ?? null;
      (s as ISeriesApi<'Candlestick'>).setData(data);
    }
    const fillMarkers = fills.filter(fill => fill.day <= cutoff && fill.quantity > 0 && (mode === 'candle' && assetBars ? assetBars : safeBars).some(bar => bar.day === fill.day && bar.value !== null)).flatMap(fill => {
      const day = period === 'week' ? (hasCandles ? displayed.find(bar => weekStart(bar.day) === weekStart(fill.day))?.day : linePoints.find(bar => weekStart(bar.day) === weekStart(fill.day))?.day) : fill.day;
      return day ? [{ time: day as Time, position: tradeLabelPosition(linePoints, day, fill.side), color: fill.side === 'buy' ? '#ff8592' : '#53d7a0', shape: fill.side === 'buy' ? 'arrowUp' as const : 'arrowDown' as const, text: fill.side === 'buy' ? '买入' : '卖出' }] : [];
    });
    const incompleteMarkers = period === 'week' ? (hasCandles ? weekly : lineWeeks).filter(bar => !bar.complete).map(bar => ({time:bar.day as Time, position:'aboveBar' as const, color:'#e4b871', shape:'circle' as const})) : [];
    markers.current?.setMarkers([...fillMarkers, ...incompleteMarkers].sort((a,b) => String(a.time).localeCompare(String(b.time))));
    const dates = !hasCandles ? linePoints.map(b => b.day) : period === 'week' ? displayed.map(b => b.day) : points.map(b => b.day);
    let target = oldRange;
    if (!target && mode !== 'candle' && previousKey !== key && previousRange && priorDates.current.length && dates.length) {
      target = mapDateRange(priorDates.current, dates, previousRange, period);
    }
    currentKey.current = key;
    // An empty load must not save a synthetic viewport as the user's preference.
    if (!dates.length && !target) {
      priorDates.current = dates;
      updating.current = false;
      return;
    }
    let requested: {from:number;to:number};
    if (target) {
      const end = dates.length - 1;
      const previousEnd = priorDates.current.at(-1);
      const nextEnd = dates.at(-1);
      const changedDate = previousKey === key && previousEnd && nextEnd && previousEnd !== nextEnd;
      let shift = changedDate ? (nextEnd > previousEnd ? Math.max(0, end - target.to) : Math.min(0, end - target.from)) : 0;
      // When following a new endpoint, keep the first visible tick at a bar
      // center rather than exactly on the canvas edge. Preserve zoom width.
      if (shift > 0) shift = Math.ceil(target.from + shift) - target.from;
      requested = { from: target.from + shift, to: target.to + shift };
    }
    else {
      const end = dates.length - 1;
      // Integer bounds place endpoint ticks half a bar inside the chart.
      if (hasCandles) {
        // Keep the initial candle spacing readable even when the
        // disclosed history contains only one or two bars. The extra logical
        // space is a viewport, not invented market data.
        const plotWidth = Math.max(1, (el.current?.clientWidth || 640) - (c.priceScale('right').width() || 76));
        const slots = Math.max(2, Math.floor(plotWidth / 44));
        const center = end / 2;
        requested = dates.length <= slots ? {from:center-slots/2,to:center+slots/2} : {from:end-slots+1,to:end};
      } else requested = dates.length === 1 ? {from: -1, to: 1} : dates.length <= 3 ? {from: 0, to: 3} : {from: Math.max(0, end - 59), to: end};
    }
    c.timeScale().setVisibleLogicalRange(requested);
    priorDates.current = dates;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (generation !== updateGeneration.current || chart.current !== c) return;
      if (requested) c.timeScale().setVisibleLogicalRange(requested);
      const finalRange = c.timeScale().getVisibleLogicalRange();
      if (finalRange) { ranges.current[key] = finalRange; if (periodCallback.current) periodCallback.current(key, finalRange); }
      updating.current = false;
    }));
  }, [bars, assetBars, mode, hasCandles, accountCapital, fills, period, calendar, visibleThrough]);
  const cutoff = visibleThrough ?? bars.at(-1)?.day ?? '';
  const history = mode === 'candle' ? (assetBars ?? []) : bars;
  const safe = history.filter(b => b.day <= cutoff && b.value !== null).map(b => ({day:b.day,open:b.open ?? b.value!,high:b.high ?? b.value!,low:b.low ?? b.value!,close:b.value!}));
  const incomplete = period === 'week' ? weeklyBars(safe, calendar, cutoff).filter(b => !b.complete).map(b => b.day) : [];
  return <><div className="sw-chart-wrap"><div className="sw-chart" ref={el} onMouseDown={e => { if (e.button === 0) dragStart.current = {x:e.clientX, y:e.clientY}; }} onMouseMove={e => { const start = dragStart.current; if (start && (Math.abs(e.clientX - start.x) + Math.abs(e.clientY - start.y) >= 3)) { dragStart.current = null; onManualNavigation?.(); } }} onMouseUp={() => { dragStart.current = null; }} onMouseLeave={() => { dragStart.current = null; clearHover(); }} onWheel={() => { clearHover(); onManualNavigation?.(); }} aria-label={mode === 'value' ? '组合净值图' : assetName ? `${assetName} ${hasCandles ? 'K 线图' : '收盘价图'}` : '标的 K 线图'} /><div className="sw-chart-hover" ref={hover} hidden /></div>{renderCaption ? renderCaption(incomplete) : <>{mode === 'candle' && assetBars && !hideAssetCaption && <p className="sw-chart-caption">{assetName} · {hasCandles ? '开高低收' : '仅有收盘价'}</p>}{incomplete.length > 0 && <p className="sw-chart-caption"><span style={{color: '#e4b871'}}>●</span> 未完成周：{incomplete.join('、')}</p>}</>}</>;
}
