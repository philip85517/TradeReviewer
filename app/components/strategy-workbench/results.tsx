'use client';
import { CapitalAmount } from './capital-amount';
import { SelectPopover } from './select-popover';
import { sampleLabel, displayEvent, tradeDisplayFields } from '../../lib/strategy-workbench/presentation';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ExperimentSnapshot, ResultProjection } from '../../lib/strategy-workbench/domain';
import { commonResultDates, comparableReturn, downloadResultCsv, resultCsv } from '../../lib/strategy-workbench/result-export';
import './results.css';
import { readScroll, restoreScroll } from './strategy-scroll';
import { MetricCard, compactMetricAmount } from './metric-card';
import { detailAmount, detailPercent } from './metric-format';
import Decimal from 'decimal.js';
export type ResultsUiState = {
  mode: 'result' | 'compare';
  combinationId: string;
  highlighted: string[];
  selectedIds?: string[];
  chartMode?: '净值' | '回撤' | '仓位';
  tableScrollLeft?: number;
  filter: string;
  scrollY: number;
  focusId?: string;
  rangeStart?: string;
  rangeEnd?: string;
};
export type ResultsViewProps = {
  coverageNotice?: React.ReactNode;
  experiment: ExperimentSnapshot;
  projection: ResultProjection;
  runStatus?: '未开始' | '运行已暂停' | '已完成';
  initialUiState?: ResultsUiState;
  observation?: { day: string; combinationId: string };
  restorePosition?: boolean;
  onUiStateChange: (state: ResultsUiState) => void;
  onSelectResultDate: (day: string) => Promise<void>;
  onReturnObserve: (context: {
    day: string;
    combinationId: string;
    eventId?: string;
    returnContext: ResultsUiState;
  }) => void;
  onDeriveDraft: (combinationIds: string[]) => Promise<void>;
};
const format = (v: number | null | undefined, suffix = '') => v == null ? '—' : `${v.toLocaleString('zh-CN', {
  maximumFractionDigits: 2
})}${suffix}`;
const money = detailAmount;
const tone = (value: number | null | undefined) => value == null || !Number.isFinite(value) || value === 0 ? undefined : value > 0 ? 'sw-positive' : 'sw-negative';
const percentPoints = (value: number) => `${detailPercent(value).replace(/%$/, '')} 百分点`;
const configPercent = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—' : detailPercent(value);
const approximate = (value: number) => Number(value.toPrecision(12)).toString();
// Enough precision to sum finite JavaScript inputs across their full exponent range
// before division, including cancellation between very large and very small amounts.
const ContributionDecimal = Decimal.clone({ precision: 700 });
const contributionNumber = (value: Decimal) => {
  if (value.isZero()) return '0.00';
  const sign = value.isNegative() ? '-' : '+';
  const magnitude = value.abs();
  if (magnitude.lt('0.01')) return `${sign}<0.01`;
  return `${sign}${magnitude.gte('1e9') ? magnitude.toExponential(2) : magnitude.toFixed(2)}`;
};
export function ContributionChart({ contributions, capital, currency }: { contributions: { id: string; name: string; value: number | null; reason?: string }[]; capital?: number | null; currency?: string }) {
  const validCapital = capital != null && Number.isFinite(capital) && capital > 0;
  const divisor = validCapital ? new ContributionDecimal(capital) : null;
  const values = contributions.map(c => c.value != null && Number.isFinite(c.value) && divisor ? new ContributionDecimal(c.value).div(divisor).mul(100) : null);
  const maximum = values.reduce<Decimal>((max, value) => value && value.abs().gt(max) ? value.abs() : max, new ContributionDecimal(0));
  const total = divisor && contributions.every(c => c.value != null && Number.isFinite(c.value))
    ? contributions.reduce<Decimal>((sum, c) => sum.plus(c.value!), new ContributionDecimal(0)).div(divisor).mul(100)
    : null;
  return <div className="sw-contribution-chart" aria-label="累计收益归因">
    <span className="sw-contribution-zero">0</span>
    <div className="sw-contribution-scroll"><div className="sw-contribution-columns">{contributions.map((c, index) => {
      const value = values[index];
      const height = value && !maximum.isZero() ? value.abs().div(maximum).mul(45).toNumber() : 0;
      const positive = value == null || !value.isNegative();
      const sign = value == null ? 'unknown' : value.isZero() ? 'zero' : positive ? 'positive' : 'negative';
      const reason = c.value == null || !Number.isFinite(c.value) ? c.reason || '估值未知' : '本金不可用';
      return <div className="sw-contribution-column" key={c.id}>
        <div className="sw-contribution-plot">
          {value != null && !value.isZero() && <div className="sw-contribution-bar" data-sign={sign} style={{height: `${height}%`, ...(positive ? {bottom: '50%'} : {top: '50%'})}} />}
          <span className={`sw-contribution-value ${sign === 'positive' ? 'sw-positive' : sign === 'negative' ? 'sw-negative' : ''}`} data-sign={sign} title={value == null ? reason : `金额约 ${approximate(c.value!)} ${currency || '币种未知'}；原始金额见 CSV`} style={positive ? {bottom: `${50 + height}%`} : {top: `${50 + height}%`}}>{value == null ? `— ${reason}` : contributionNumber(value)}</span>
        </div>
        <span className="sw-contribution-label">{c.name}</span>
      </div>;
    })}</div></div>
    <div className="sw-contribution-total" title={total == null ? (!validCapital ? '本金不可用' : '部分贡献估值未知') : '按贡献金额合计与组合本金计算'}>合计 {total == null ? '—' : contributionNumber(total)} 百分点{total == null ? `（${!validCapital ? '本金不可用' : '部分贡献估值未知'}）` : ''}</div>
  </div>;
}
const colors = ['#6CA8FF', '#B79AFF', '#55D6D0', '#FFC66D'];
const lineDash = (index: number) => index ? `${index * 3} 4` : undefined;
type Point = {
  day: string;
  value: number | null;
};
function Chart({
  series, onSelect, selectedId, unit = 'net', emptyMessage = '此区间没有可用数据'
}: {
  series: {
    id: string;
    name: string;
    colorIndex: number;
    points: Point[];
  }[];
  onSelect?: (id: string) => void;
  selectedId?: string;
  unit?: 'net' | 'percent';
  emptyMessage?: string;
}) {
  const chartRef = useRef<SVGSVGElement>(null);
  const [pointDetail, setPointDetail] = useState<{ text: string; y: number }>();
  const [size, setSize] = useState({ width: 800, height: 360 });
  const hasValues = series.some(s => s.points.some(p => p.value != null));
  // Changing the metric remounts the plot. Fit its axes before the first paint.
  useLayoutEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const measure = (width: number, height: number) => {
      if (width > 0 && height > 0) setSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
    };
    const rect = chart.getBoundingClientRect();
    measure(rect.width, rect.height);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => {
      const rect = entries[0]?.contentRect;
      if (rect) measure(rect.width, rect.height);
    });
    observer.observe(chart);
    return () => observer.disconnect();
  }, [hasValues]);
  const dates = [...new Set(series.flatMap(s => s.points.map(p => p.day)))].sort();
  const values = series.flatMap(s => s.points.flatMap(p => p.value == null ? [] : [p.value]));
  if (!values.length) return <div className="sw-chart-empty">{emptyMessage}</div>;
  const min = Math.min(...values), max = Math.max(...values);
  const padding = min === max ? Math.max(Math.abs(min) * 0.01, 0.01) : 0;
  const low = min - padding, high = max + padding, spread = high - low;
  const decimals = Math.min(8, Math.max(unit === 'net' ? 4 : 2, Math.ceil(-Math.log10(spread / 4))));
  const left = 90, right = Math.max(left + 1, size.width - 20), top = 20, bottom = size.height - 40;
  // Paint dashed lines over solid ones, even when the selected series is solid.
  // Points stay in their own layer so the selected point still gets the hit.
  const pointOrder = [...series].sort((a, b) => Number(a.id === selectedId) - Number(b.id === selectedId));
  const lineOrder = [...pointOrder].sort((a, b) => Number(!!lineDash(a.colorIndex)) - Number(!!lineDash(b.colorIndex)));
  return <div className="sw-result-plot"><svg ref={chartRef} className="sw-result-chart" viewBox={`0 0 ${size.width} ${size.height}`} role="group" aria-label={series.map(s => s.name).join('、') + '历史曲线'}>
    {[0, 1, 2, 3, 4].map(i => <g key={i}>
        <line x1={left} x2={right} y1={top + i * (bottom - top) / 4} y2={top + i * (bottom - top) / 4} stroke="#283448" />
        <text x="4" y={top + 4 + i * (bottom - top) / 4} fill="#71829b" fontSize="12">{(high - spread * i / 4).toFixed(decimals)}{unit === 'percent' ? '%' : ''}
        </text>
        </g>)}
    {lineOrder.map(s => {
      let path = '';
      let started = false;
      for (const p of s.points) {
        if (p.value == null) {
          started = false;
          continue;
        }
        const x = dates.length > 1 ? left + dates.indexOf(p.day) * (right - left) / (dates.length - 1) : (left + right) / 2;
        const y = bottom - (p.value - low) / spread * (bottom - top);
        path += `${started ? 'L' : 'M'}${x},${y} `;
        started = true;
      }
      const select = () => onSelect?.(s.id);
      return <path key={s.id} d={path} fill="none" stroke={colors[s.colorIndex % 4]} strokeWidth={s.id === selectedId ? 3 : 2} strokeDasharray={lineDash(s.colorIndex)} role={onSelect ? "button" : undefined} tabIndex={onSelect ? 0 : undefined} aria-label={onSelect ? `选择 ${s.name}` : undefined} aria-pressed={onSelect ? s.id === selectedId : undefined} onClick={select} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(); } }} />;
    })}
    {pointOrder.map(s => {
      const select = () => onSelect?.(s.id);
      return <g key={s.id} data-selected={s.id === selectedId ? "true" : undefined}>
        {s.points.map(p => {
          if (p.value == null) return null;
          const x = dates.length > 1 ? left + dates.indexOf(p.day) * (right - left) / (dates.length - 1) : (left + right) / 2;
          const y = bottom - (p.value - low) / spread * (bottom - top);
          const detail = `${s.name} · ${p.day} · ${unit === 'net' ? p.value.toFixed(4) : detailPercent(p.value)}`;
          const showDetail = () => setPointDetail({ text: detail, y });
          return <circle key={p.day} cx={x} cy={y} r={4} fill={colors[s.colorIndex % 4]} stroke="transparent" strokeWidth="14" role={onSelect ? 'button' : 'img'} tabIndex={0} aria-label={detail} onMouseEnter={showDetail} onMouseLeave={() => setPointDetail(undefined)} onFocus={showDetail} onBlur={() => setPointDetail(undefined)} onClick={onSelect ? select : undefined} onKeyDown={onSelect ? e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(); } } : undefined}><title>{detail}</title></circle>;
        })}
      </g>;
    })}
    <text x={dates.length === 1 ? (left + right) / 2 : left} textAnchor={dates.length === 1 ? "middle" : undefined} y={size.height - 10} fill="#71829b" fontSize="12">{dates[0]}
        </text>
        {dates.length > 1 && <text x={right} y={size.height - 10} textAnchor="end" fill="#71829b" fontSize="12">{dates.at(-1)}
        </text>}
  </svg>
    {pointDetail && <p className="sw-result-point-detail" role="status"
      style={pointDetail.y < (top + bottom) / 2
        ? { top: pointDetail.y + 16 }
        : { bottom: size.height - pointDetail.y + 16 }}>
      {pointDetail.text}
    </p>}
  </div>;
}
function EventDateFilter({ side, value, defaultValue, min, max, onChange }: { side: '起始' | '结束'; value: string; defaultValue: string; min: string; max: string; onChange: (value?: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<{ min: string; max: string } | null>(null);
  const showNotice = notice?.min === min && notice.max === max;
  useEffect(() => {
    if (input.current && input.current.value !== value) input.current.value = value;
  }, [value, min, max]);
  useEffect(() => {
    // Discard a notice for an earlier range even if the bounds later return to it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNotice(null);
  }, [min, max]);
  const finish = () => {
    const field = input.current;
    if (!field) return;
    if (!field.value && !field.validity.badInput) {
      onChange(undefined);
      field.value = defaultValue;
      setNotice(null);
    } else if (!field.validity.valid || !field.value) {
      field.value = value;
      setNotice({ min, max });
    }
  };
  return <>
    <label>事件{side} <input ref={input} type="date" defaultValue={value} min={min} max={max} aria-invalid={showNotice ? true : undefined} aria-describedby={showNotice ? `event-${side}-notice` : undefined}
      onChange={e => { if (e.currentTarget.value && e.currentTarget.validity.valid) { setNotice(null); onChange(e.currentTarget.value); } }}
      onBlur={finish} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); finish(); } }} /></label>
    {showNotice && <p id={`event-${side}-notice`} className="sw-result-event-notice" role="status">{side}日应在 {min} 至 {max}，请输入完整日期。</p>}
  </>;
}

export function ResultsView({
  experiment,
  projection,
  coverageNotice,
  runStatus,
  initialUiState,
  observation,
  restorePosition = true,
  onUiStateChange,
  onSelectResultDate,
  onReturnObserve,
  onDeriveDraft
}: ResultsViewProps) {
  const [ui, setUi] = useState<ResultsUiState>(() => initialUiState ?? {
    mode: 'result',
    combinationId: observation?.combinationId ?? projection.combinations[0]?.id ?? '',
    highlighted: projection.combinations.filter(x => x.valid).slice(0, 4).map(x => x.id),
    filter: '',
    scrollY: 0
  });
  const chartMode = ui.chartMode ?? '净值';
  const tableRef = useRef<HTMLDivElement>(null);
  const tableScroll = useRef(restorePosition ? initialUiState?.tableScrollLeft ?? 0 : 0);
  const [busy, setBusy] = useState(false);
  const [dateDraft, setDateDraft] = useState(projection.resultThrough);
  const effectiveDate = useRef(projection.resultThrough);
  effectiveDate.current = projection.resultThrough;
  const [dateNotice, setDateNotice] = useState('');
  const dateEditing = useRef(false);
  const dateDirty = useRef(false);
  const datePending = useRef<Promise<void>>(Promise.resolve());
  const dateSession = useRef(0);
  useEffect(() => { dateSession.current++; return () => { dateSession.current++; }; }, []);
  const lastSubmittedDate = useRef('');
  const dateIntent = useRef(0);
  useEffect(() => {
    // Sync an externally selected result date only when the user has no pending edit.
    if ((!dateEditing.current || dateNotice) && !dateDirty.current) setDateDraft(projection.resultThrough);
  }, [projection.resultThrough, dateNotice]);
  const submitDate = (day: string) => {
    if (!day) { dateIntent.current++; setError('请输入完整日期'); return; }
    if (day === lastSubmittedDate.current || (!dateDirty.current && day === projection.resultThrough)) return;
    setDateDraft(day);
    dateDirty.current = true;
    lastSubmittedDate.current = day;
    const intent = ++dateIntent.current;
    setDateNotice('');
    setError('');
    const session = dateSession.current;
    datePending.current = datePending.current.then(async () => {
      if (session !== dateSession.current) return;
      try {
        await onSelectResultDate(day);
        if (session === dateSession.current && intent === dateIntent.current && lastSubmittedDate.current === day) dateDirty.current = false;
      } catch (e) {
        if (session !== dateSession.current || intent !== dateIntent.current) return;
        if (lastSubmittedDate.current === day) lastSubmittedDate.current = '';
        if (e instanceof Error && e.message === '结果日期超出共同截止') {
          dateDirty.current = false;
          setDateDraft(effectiveDate.current);
          setDateNotice(day);
          return;
        }
        setError(e instanceof Error ? e.message : '操作失败，请重试');
      }
    });
  };
  const [error, setError] = useState('');
  const [rangeNotice, setRangeNotice] = useState('');
  useLayoutEffect(() => {
    if (restorePosition && initialUiState) {
      restoreScroll(initialUiState.scrollY);
      if (tableRef.current) tableRef.current.scrollLeft = initialUiState.tableScrollLeft ?? 0;
      if (initialUiState.focusId) document.getElementById(initialUiState.focusId)?.focus({ preventScroll: true });
    }
    // Restore the initial return context once, not on subsequent parent renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (ui.mode === "compare" && tableRef.current) tableRef.current.scrollLeft = tableScroll.current; }, [ui.mode]);
  const update = (patch: Partial<ResultsUiState>) => {
    if ('rangeStart' in patch || 'rangeEnd' in patch || 'mode' in patch) setRangeNotice('');
    const next = {
      ...ui,
      ...patch
    };
    setUi(next);
    onUiStateChange(next);
  };
  const selected = projection.combinations.find(x => x.id === ui.combinationId),
    config = experiment.combinations.find(x => x.id === ui.combinationId);
  const name = (id: string) => experiment.combinations.find(x => x.id === id)?.strategy.name ?? id;
  const returnTo = (day: string, combinationId: string, eventId?: string, focusId = "result-observe") => onReturnObserve({
    day,
    combinationId,
    eventId,
    returnContext: {
      ...ui,
      scrollY: readScroll(),
      focusId: eventId ? `result-event-${eventId}` : focusId,
      tableScrollLeft: tableRef.current?.scrollLeft ?? tableScroll.current
    }
  });
  const action = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请重试');
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    const invalidRange = Boolean((ui.rangeStart && ui.rangeStart > projection.resultThrough) || (ui.rangeEnd && ui.rangeEnd > projection.resultThrough));
    const invalidFilter = Boolean(ui.filter && !selected?.events.some(e => e.type === ui.filter && e.day <= projection.resultThrough));
    // The notice belongs only to the cutoff that caused the reset.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRangeNotice(invalidRange && ui.mode === 'result' ? projection.resultThrough : '');
    if (invalidRange || invalidFilter) {
      const next = {
        ...ui,
        ...(invalidRange ? { rangeStart: undefined, rangeEnd: undefined } : {}),
        ...(invalidFilter ? { filter: '' } : {})
      };
      // Persist both repairs together so they cannot overwrite one another.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setUi(next);
      onUiStateChange(next);
    }
    // The selected combination and R are the invalidation triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ui.combinationId, projection.resultThrough]);
  const resultEvents = selected?.events.filter(e => e.day >= (ui.rangeStart || experiment.t0) && e.day <= (ui.rangeEnd || projection.resultThrough) && e.day <= projection.resultThrough && (!ui.filter || e.type === ui.filter)) ?? [];
  const selectedIds = ui.selectedIds ?? projection.combinations.filter(x => x.valid).map(x => x.id);
  // Keep the controls under the pointer as the selection changes.
  const showDifferenceColumn = projection.combinations.filter(x => x.valid).length >= 2;
  const differenceLabel = selectedIds.length === 2
    ? `差值（${name(selectedIds[0])} − ${name(selectedIds[1])}）`
    : '差值（需选择两个组合）';
  const commonDates = commonResultDates(projection, selectedIds);
  const chartDates = [...new Set(projection.combinations.filter(x => selectedIds.includes(x.id)).flatMap(x => x.bars.map(b => b.day)))].filter(day => commonDates.length > 0 && day >= commonDates[0] && day <= commonDates[commonDates.length - 1]).sort();
  const selectedNormalized = projection.combinations.filter(x => x.valid && selectedIds.includes(x.id)).map(x => {
    const baseline = x.bars.find(b => b.day === commonDates[0])?.value;
    return {
      id: x.id, name: name(x.id), colorIndex: experiment.combinations.findIndex(c => c.id === x.id),
      points: baseline ? chartDates.map(day => { const value = x.bars.find(b => b.day === day)?.value; return { day, value: commonDates.includes(day) && value != null ? value / baseline : null }; }) : []
    };
  });
  const normalized = selectedNormalized.filter(x => ui.highlighted.includes(x.id));
  const noHighlightsWithData = normalized.length === 0 && selectedNormalized.some(x => x.points.some(p => p.value != null));
  const metric = (v: number | null | undefined, suffix = '', monetary = false, signed = false) => <span className={signed ? tone(v) : undefined} title={v == null ? sampleLabel(selected?.metrics.unknownReason || '') || '该指标未提供' : signed ? `约 ${approximate(v)}${suffix}` : undefined}>
        {monetary ? money(v, config?.currency) : suffix === '%' ? detailPercent(v) : format(v, suffix)}{v == null &&
        <small> {sampleLabel(selected?.metrics.unknownReason || '') || '未提供'}
        </small>}
        </span>;
  const rawPoints: Point[] = selected ? chartMode === '净值' ? selected.bars.map(b => ({
    day: b.day,
    value: config?.capital && b.value != null ? b.value / config.capital : null
  })) : chartMode === '回撤' ? selected.drawdownHistory : selected.exposureHistory : [];
  const points = rawPoints.filter(p => p.day <= projection.resultThrough);
  const cardDefinitions: Record<string, string> = { 净资产: '现金与持仓市值之和', 累计收益: '以初始本金为分母计算的累计收益率', 最大回撤: '截至结果日的历史峰值回撤', 仓位: '持仓市值占净资产的比例' };
  const accountingHelp = selected && <details><summary>资金与收益口径说明</summary>
          <p>本金：该组合独立投入的初始资金 {money(config?.capital, config?.currency)}。</p>
          <p>净资产：现金与持仓市值之和；累计收益率以本金为分母。</p>
          <p>现金：截至结果日账户未投入持仓的资金。{selected.metrics.cash == null ? `未知：${sampleLabel(selected.metrics.unknownReason || '') || '该指标未提供'}` : ''}</p>
          <p>市值：截至结果日持仓估值之和。{selected.metrics.holdingsValue == null ? `未知：${sampleLabel(selected.metrics.unknownReason || '') || '该指标未提供'}` : ''}</p>
          <p>已实现：已平仓交易的盈亏。{selected.metrics.realized == null ? `未知：${sampleLabel(selected.metrics.unknownReason || '') || '该指标未提供'}` : ''}</p>
          <p>未实现：尚未平仓持仓的浮动盈亏。{selected.metrics.unrealized == null ? `未知：${sampleLabel(selected.metrics.unknownReason || '') || '该指标未提供'}` : ''}</p>
          <p>费用：截至结果日累计交易费用；配置费率 {configPercent(config?.feePercent)}、滑点 {configPercent(config?.slippagePercent)}。{selected.metrics.fee == null ? `未知：${sampleLabel(selected.metrics.unknownReason || '') || '该指标未提供'}` : ''}</p>
          <p className="sw-config-full">完整配置：{(ui.mode === 'compare' ? experiment.combinations : experiment.combinations.filter(c => c.id === ui.combinationId)).map(c => <span key={c.id}>{name(c.id)}：费用 {c.feePercent}%、滑点 {c.slippagePercent}%　</span>)}</p>
          {ui.mode === 'compare' && <p>费用差值按原始金额相减后再四舍五入，可能与表中显示的金额直接相减相差一分。</p>}
        </details>;
  const resultStatus = rangeNotice === projection.resultThrough ? '结果已生成 · 事件区间已重置' : '结果已生成';
  const statusTitle = (mode: 'result' | 'compare') => dateNotice
    ? `${dateNotice} 不可用，结果截止仍为 ${projection.resultThrough}`
    : mode === 'result' ? resultStatus : '所选组合共同有效区间（锁定）';
  const statusRole = (mode: 'result' | 'compare') => {
    if (ui.mode !== mode) return undefined;
    if (dateNotice) return 'alert';
    return mode === 'result' && rangeNotice === projection.resultThrough ? 'status' : undefined;
  };
  return <section className="sw-results" aria-label="阶段结果">
    <header className="sw-result-identity">
        <div>
        <h1>{ui.mode === 'result' ? '阶段结果' : '组合对比'}
        </h1>
        <div className="sw-result-mode-reserve">
          {(['result', 'compare'] as const).map(mode => <p key={mode} aria-hidden={ui.mode !== mode} className={ui.mode !== mode ? 'sw-result-reserved' : undefined}>{experiment.name} · {config && `${config.strategy.name} v${config.strategy.version}`} · 摘要截至 {projection.resultThrough}{mode === 'compare' ? '（非共同区间收益）' : ''} · 示例数据{experiment.dataVersion === 'mock-1' ? '' : ` · 数据版本 ${experiment.dataVersion}`}</p>)}
        </div>
        </div>
        <label>结果截止 <input type="date" value={dateDraft} min={experiment.t0} max={experiment.actualEnd} onFocus={() => { dateEditing.current = true; }} onChange={e => { dateIntent.current++; dateDirty.current = true; setDateNotice(''); if (e.target.value !== lastSubmittedDate.current) lastSubmittedDate.current = ''; setDateDraft(e.target.value); }} onBlur={e => { dateEditing.current = false; submitDate(e.target.value); }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submitDate(e.currentTarget.value); } }} />
        </label>
        </header>
    {coverageNotice}
    {selected && <div className="sw-experiment-identity">
      <span className="sw-experiment-status">{runStatus ?? '运行状态未知'}</span>
      <div><strong>{config && `${config.strategy.name} v${config.strategy.version}`}</strong><p>{experiment.name} · 独立本金 <CapitalAmount value={config?.capital == null ? undefined : String(config.capital)} currency={config?.currency} /> · {experiment.t0} {experiment.time} {experiment.timezone}</p></div>
      <time dateTime={projection.resultThrough}>{projection.resultThrough}</time>
    </div>}
    {selected &&
        <div className="sw-result-cards" aria-label={`指标归属 ${name(ui.combinationId)}，截至 ${projection.resultThrough}${ui.mode === 'compare' ? '，非共同区间收益' : ''}`} >{([['净资产', money(selected.metrics.netAsset, config?.currency)], ['累计收益', detailPercent(selected.metrics.returnPercent)], ['最大回撤', detailPercent(selected.metrics.drawdownPercent)], ['仓位', detailPercent(selected.metrics.exposurePercent)]] as const).map(([label, value]) => <MetricCard key={label} identity={`${ui.mode}-${ui.combinationId}-${projection.resultThrough}`} label={label} value={value} compactValue={label === '净资产' && selected.metrics.netAsset != null ? compactMetricAmount(selected.metrics.netAsset) : label === '累计收益' ? detailPercent(selected.metrics.returnPercent) : label === '最大回撤' ? detailPercent(selected.metrics.drawdownPercent) : label === '仓位' ? detailPercent(selected.metrics.exposurePercent) : value} context={`${name(ui.combinationId)}${label === '净资产' ? ` · ${config?.currency ?? '币种未知'}` : ''} · 截至 ${projection.resultThrough}${ui.mode === 'compare' ? '；非共同区间收益' : ''}`} explanation={`${cardDefinitions[label]}。${value === '—' ? sampleLabel(selected.metrics.unknownReason || '') || '该指标未提供' : ''}`} tone={label === '累计收益' || label === '最大回撤' ? ((label === '累计收益' ? selected.metrics.returnPercent : selected.metrics.drawdownPercent) ?? 0) > 0 ? 'sw-positive' : ((label === '累计收益' ? selected.metrics.returnPercent : selected.metrics.drawdownPercent) ?? 0) < 0 ? 'sw-negative' : undefined : undefined} />)}
        </div>}
    <div className={`sw-result-status${ui.mode === 'compare' ? ' sw-compare-status' : ''}`}>
        <div className="sw-result-status-copy">
          <div className="sw-result-mode-reserve">
            {(['result', 'compare'] as const).map(mode => <div key={mode} aria-hidden={ui.mode !== mode} className={ui.mode !== mode ? 'sw-result-reserved' : undefined}>
              <strong role={statusRole(mode)}>{statusTitle(mode)}</strong>
              <p>{mode === 'result' ? `统计截止 ${projection.resultThrough} · 实际估值至 ${selected?.valuationThrough ?? '未知'}` : commonDates.length ? `${commonDates[0]} — ${commonDates.at(-1)} · 独立本金，共同起点 = 1` : '未选择组合或没有共同有效估值日期，无法比较'}</p>
            </div>)}
          </div>
          {experiment.partial && <p>部分覆盖：名义区间 {experiment.t0} — {experiment.nominalEnd}；实际覆盖 {experiment.t0} — {experiment.actualEnd}。{experiment.coverage?.limitation ? sampleLabel(experiment.coverage.limitation) : ''}</p>}
        </div>
        <div>
        <button onClick={() => downloadResultCsv(resultCsv(experiment, projection, ui.mode === 'result' ? [ui.combinationId] : selectedIds, ui.filter, ui.rangeStart || experiment.t0, ui.rangeEnd || projection.resultThrough, ui.mode), `${experiment.name}-结果.csv`)}>导出 CSV</button> <button className={ui.mode === 'compare' ? 'sw-primary' : undefined} disabled={busy || (ui.mode === 'compare' ? !selectedIds.length : !ui.combinationId)} onClick={() => void action(() => onDeriveDraft(ui.mode === 'result' ? [ui.combinationId] : selectedIds))}>基于此配置新建实验</button>
        </div>
        </div>
    {error &&
        <p role="alert">{error}
        </p>}
    <div className="sw-result-columns">
        <div className="sw-result-panel sw-main-chart">
        <div className="sw-chart-heading">
        <div>
        <h3>阶段结果 · {ui.mode === 'compare' ? '共同区间净值' : chartMode}
        </h3>
        <p>{ui.mode === 'compare' ? '共同起点 = 1' : `统计截止 ${projection.resultThrough}`}
        </p>
        </div>
        </div>
        <nav className="sw-stage-nav" aria-label="阶段切换">
        <button id="result-observe" onClick={() => returnTo(observation?.day ?? projection.resultThrough, observation?.combinationId ?? ui.combinationId)}>回放观察</button>
        <button aria-pressed={ui.mode === 'result'} onClick={() => update({
              mode: 'result'
            })}>阶段结果</button>
        <button aria-pressed={ui.mode === 'compare'} onClick={() => update({
              mode: 'compare'
            })}>组合对比</button>
        </nav>
      <div className="sw-result-mode-reserve sw-result-tools">
        <div className={ui.mode !== 'result' ? 'sw-result-reserved' : undefined} aria-hidden={ui.mode !== 'result'} inert={ui.mode !== 'result'}>
        <div className="sw-chart-heading">
        <label htmlFor="result-combination">组合
        <SelectPopover id="result-combination" label="组合" value={ui.combinationId}
          options={projection.combinations.map(x => ({ value: x.id, label: name(x.id) }))}
          onChange={combinationId => update({ combinationId, filter: '' })}
          menuClassName="sw-result-combination-menu" showSelectionMark />
        </label>
        <div aria-label="图表指标">{(['净值', '回撤', '仓位'] as const).map(m => <button key={m} aria-pressed={chartMode === m} onClick={() => update({ chartMode: m })}>
        {m}
        </button>)}
        </div>
        </div>
        </div>
        <div className={ui.mode !== 'compare' ? 'sw-result-reserved' : undefined} aria-hidden={ui.mode !== 'compare'} inert={ui.mode !== 'compare'}>
        <div className="sw-chart-legend">{normalized.map(s => <button key={s.id} type="button" style={{ color: colors[s.colorIndex % 4] }} aria-pressed={ui.combinationId === s.id} onClick={() => update({ combinationId: s.id, filter: '' })}><svg aria-hidden="true" width="24" height="12" viewBox="0 0 24 12"><line x1="0" y1="6" x2="24" y2="6" stroke={colors[s.colorIndex % 4]} strokeWidth="2" strokeDasharray={lineDash(s.colorIndex)} /></svg> {s.name}</button>)}</div>
        </div>
      </div>
      {ui.mode === 'result' ? <>
        <Chart key={chartMode} series={[{
            id: chartMode, name: chartMode, colorIndex: 0,
            points
          }]} unit={chartMode === '净值' ? 'net' : 'percent'} />
      </> : <>
        <Chart series={normalized} selectedId={ui.combinationId} emptyMessage={noHighlightsWithData ? '选择高亮组合以显示曲线' : undefined} onSelect={id => update({ combinationId: id, filter: '' })} />
      </>}
    </div>
        <aside className="sw-result-panel">
        <h3>{ui.mode === 'result' ? '阶段指标' : '比较摘要'}
        </h3>
        <p>统计截止 {projection.resultThrough}
        </p>{ui.mode === 'result' && selected ? <dl className="sw-result-metrics">
        <div>
        <dt>收益率</dt>
        <dd>{metric(selected.metrics.returnPercent, '%', false, true)}
        </dd>
        </div>
        <div>
        <dt>最大回撤</dt>
        <dd>{metric(selected.metrics.drawdownPercent, '%', false, true)}
        </dd>
        </div>
        <div>
        <dt>费用</dt>
        <dd>{metric(selected.metrics.fee, '', true)}
        </dd>
        </div>
        <div>
        <dt>平仓笔数</dt>
        <dd>{metric(selected.metrics.closedTrades)}
        </dd>
        </div>
        </dl> : <div className="sw-compare-summary-list">{projection.combinations.map(x => {
          const value = x.valid && selectedIds.includes(x.id) ? comparableReturn(x, commonDates) : null;
          const strategy = experiment.combinations.find(c => c.id === x.id)?.strategy;
          const reason = !x.valid ? x.invalidReason || '数据不可用' : !selectedIds.includes(x.id) ? '未选择比较' : '共同区间估值不足';
          return <div key={x.id} className="sw-compare-summary-row"><div className="sw-compare-summary-head"><strong>{name(x.id)}{strategy ? ` v${strategy.version}` : ''}</strong><strong className="sw-compare-summary-value" style={value == null ? undefined : {color:colors[experiment.combinations.findIndex(c=>c.id===x.id) % 4]}}>{value == null ? '—' : (1 + value / 100).toFixed(4)}</strong></div><div className={`sw-compare-summary-detail ${tone(value) ?? ''}`} title={value == null ? undefined : `约 ${approximate(value)}%`}>{value == null ? reason : detailPercent(value)}</div></div>;
        })}</div>}
        </aside>
        </div>
    <div className="sw-replay-slot">
        <strong>回放</strong>
        <span>当前 {projection.resultThrough}
        </span>
        <button disabled>播放</button>
        <button disabled>下一交易日</button>
        <button disabled>速度 1×</button>
        <span>结果与比较为只读阶段，返回观察后推进。</span>
        </div>
    {selected && ui.mode === 'result' ? <>
        <div className="sw-result-columns">
        <div className="sw-result-panel">
        <h3>贡献明细</h3>
        <p>累计收益归因（百分点）</p>{selected.contributions.length ? <ContributionChart contributions={selected.contributions} capital={config?.capital} currency={config?.currency} /> :
        <p>贡献数据未提供</p>}
        </div>
        <aside className="sw-result-panel">
        <h3>事件摘要</h3>
        <div className="sw-result-event-filters">
        <label>事件类型 <select value={ui.filter} onChange={e => update({
              filter: e.target.value
            })}>
        <option value="">全部</option>{[...new Set(selected.events.filter(e => e.day <= projection.resultThrough).map(e => e.type))].map(t => <option key={t}>
        {t}
        </option>)}
        </select>
        </label>
        <EventDateFilter side="起始" value={ui.rangeStart || experiment.t0} defaultValue={experiment.t0} min={experiment.t0} max={ui.rangeEnd || projection.resultThrough} onChange={rangeStart => update({ rangeStart })} />
        <EventDateFilter side="结束" value={ui.rangeEnd || projection.resultThrough} defaultValue={projection.resultThrough} min={ui.rangeStart || experiment.t0} max={projection.resultThrough} onChange={rangeEnd => update({ rangeEnd })} />
        </div>{resultEvents.length ? resultEvents.map((e, index) => {
        const trade = tradeDisplayFields(e, config?.currency);
        return <div className="sw-result-event" key={e.id}>
        <div className="sw-result-event-content">
        <div className="sw-result-event-heading"><span className="sw-result-event-date">{e.day}</span>
        <span>{trade ? `${trade.side} ${trade.assetName}` : e.type}</span></div>
        {trade ? <div className="sw-result-event-detail">
        <span>{trade.quantity}</span><span>{trade.price}</span><span>{trade.fee}</span>
        </div> : <div className="sw-result-event-detail">{displayEvent(e, config?.currency)}</div>}
        </div>
        <button id={`result-event-${e.id}`} aria-label={`查看第 ${index + 1} 条事件，${e.day} ${displayEvent(e, config?.currency)}`} onClick={() => returnTo(e.day, e.combinationId, e.id)}>查看</button>
        </div>}) :
        <p>当前筛选条件下没有事件</p>}
        </aside>
        </div>
      <div className="sw-result-panel">
        <h3>资金与收益口径</h3>
        <p>本金 <CapitalAmount value={config?.capital == null ? undefined : String(config.capital)} currency={config?.currency} /> · 收益率以本金为分母 · 费用 {configPercent(config?.feePercent)} · 滑点 {configPercent(config?.slippagePercent)}</p>
        <p>现金 {metric(selected.metrics.cash, '', true)}　市值 {metric(selected.metrics.holdingsValue, '', true)}　已实现 {metric(selected.metrics.realized, '', true)}　未实现 {metric(selected.metrics.unrealized, '', true)}　费用 {metric(selected.metrics.fee, '', true)}
        </p>
        {accountingHelp}
        <p>平仓 {metric(selected.metrics.closedTrades)} · {selected.metrics.closedTrades === 0 ? '胜率不可计算' : '胜率未提供'} · 基准 {metric(selected.metrics.benchmark)} · 质量 {selected.metrics.quality ? sampleLabel(selected.metrics.quality) : '未知'}
        </p>
        </div>
        <div className="sw-result-columns">
        <div className="sw-result-panel">
        <h3>执行计划</h3>{selected.plans.length ? selected.plans.filter(p => p.day <= projection.resultThrough).map(p => <p key={p.id}>
        {p.day} · {p.status} · {sampleLabel(p.description)} {p.reason && `· ${p.reason}`}
        </p>) :
        <p>无计划记录</p>}
        </div>
        <div className="sw-result-panel">
        <h3>持仓</h3>{selected.holdings.length ? selected.holdings.map(h => <p key={sampleLabel(h.name)}>
        {sampleLabel(h.name)}　{money(h.value, config?.currency)}
        </p>) :
        <p>无持仓数据</p>}
        </div>
        </div>
        </> : <div className="sw-result-panel">
        <h3>比较明细</h3>
        <p>收益按共同区间基线计算；回撤与费用截至所选结果日。无效组保留原因，不参与排名。</p>
        {accountingHelp}
        <div className="sw-result-table" ref={tableRef} onScroll={e => { tableScroll.current = e.currentTarget.scrollLeft; }}>
        <table className="sw-compare-matrix" style={{ minWidth: 224 + projection.combinations.length * 202 + (showDifferenceColumn ? 256 : 0) }}>
        <colgroup>
          <col className="sw-compare-metric" />
          {projection.combinations.map(x => <col key={x.id} />)}
          {showDifferenceColumn && <col className="sw-compare-difference" />}
        </colgroup>
        <thead><tr><th scope="col">指标</th>{projection.combinations.map(x => { const c = experiment.combinations.find(c => c.id === x.id); return <th scope="col" key={x.id} aria-current={ui.combinationId === x.id ? "true" : undefined} data-selected={ui.combinationId === x.id ? "true" : undefined}>{name(x.id)}{c && ` v${c.strategy.version}`}</th>; })}{showDifferenceColumn && <th scope="col">{differenceLabel}</th>}</tr></thead>
        <tbody>
        {([
          ['累计收益', (x: typeof projection.combinations[number]) => selectedIds.includes(x.id) ? comparableReturn(x, commonDates) : null, '%'],
          [`最大回撤（截至 ${projection.resultThrough}）`, (x: typeof projection.combinations[number]) => x.metrics.drawdownPercent, '%'],
          [`费用（截至 ${projection.resultThrough}）`, (x: typeof projection.combinations[number]) => x.metrics.fee, ''],
        ] as const).map(([label, getValue], rowIndex) => {
          const pair = selectedIds.map(id => projection.combinations.find(x => x.id === id));
          const values = pair.map(x => x && x.valid ? getValue(x) : null);
          const currencies = pair.map(x => experiment.combinations.find(c => c.id === x?.id)?.currency);
          const comparable = values.length === 2 && values.every(v => v != null) && (rowIndex !== 2 || !!currencies[0] && currencies[0] === currencies[1]);
          return <tr key={label} className="sw-compare-numeric"><th scope="row">{label}</th>{projection.combinations.map(x => <td key={x.id} data-selected={ui.combinationId === x.id ? "true" : undefined}><span className={rowIndex < 2 ? tone(getValue(x)) : undefined} title={rowIndex < 2 && getValue(x) != null ? `约 ${approximate(getValue(x)!)}%` : undefined}>{rowIndex === 2 ? money(getValue(x), experiment.combinations.find(c => c.id === x.id)?.currency) : detailPercent(getValue(x))}</span></td>)}{showDifferenceColumn && <td>{comparable ? rowIndex === 2 ? money(values[0]! - values[1]!, currencies[0]) : <span className={tone(values[0]! - values[1]!)} title={`约 ${approximate(values[0]! - values[1]!)} 百分点`}>{percentPoints(values[0]! - values[1]!)}</span> : '—'}</td>}</tr>;
        })}
        <tr className="sw-compare-numeric"><th scope="row">本金</th>{projection.combinations.map(x => {const c = experiment.combinations.find(c => c.id === x.id); return <td key={x.id} data-selected={ui.combinationId === x.id ? "true" : undefined}><CapitalAmount value={c?.capital == null ? undefined : String(c.capital)} currency={c?.currency} /></td>;})}{showDifferenceColumn && <td>—</td>}</tr>
        <tr className="sw-compare-numeric"><th scope="row">费用 / 滑点配置</th>{projection.combinations.map(x => {const c = experiment.combinations.find(c => c.id === x.id); return <td key={x.id} data-selected={ui.combinationId === x.id ? "true" : undefined}>{configPercent(c?.feePercent)} / {configPercent(c?.slippagePercent)}</td>;})}{showDifferenceColumn && <td>—</td>}</tr>
        <tr><th scope="row">有效范围 / 状态</th>{projection.combinations.map(x => <td key={x.id} data-selected={ui.combinationId === x.id ? "true" : undefined}><span className="sw-compare-range">执行截至 <span>{x.executionThrough}</span></span><span className="sw-compare-range">估值截至 <span>{x.valuationThrough}</span></span><span className="sw-compare-range">{x.valid ? '有效' : `不参与排名：${x.invalidReason ?? '数据不可用'}`}</span></td>)}{showDifferenceColumn && <td>—</td>}</tr>
        <tr><th scope="row">选择比较</th>{projection.combinations.map(x => <td key={x.id} data-selected={ui.combinationId === x.id ? "true" : undefined}><label className="sw-compare-check"><input aria-label={`选择比较 ${name(x.id)}`} type="checkbox" checked={selectedIds.includes(x.id)} disabled={!x.valid} onChange={e => update({ selectedIds: e.target.checked ? [...selectedIds, x.id] : selectedIds.filter(id => id !== x.id), highlighted: e.target.checked ? ui.highlighted : ui.highlighted.filter(id => id !== x.id) })} /></label></td>)}{showDifferenceColumn && <td />}</tr>
        <tr><th scope="row">高亮</th>{projection.combinations.map(x => <td key={x.id} data-selected={ui.combinationId === x.id ? "true" : undefined}><label className="sw-compare-check"><input aria-label={`高亮 ${name(x.id)}`} type="checkbox" checked={ui.highlighted.includes(x.id)} disabled={!x.valid || !selectedIds.includes(x.id) || !ui.highlighted.includes(x.id) && ui.highlighted.length >= 4} onChange={e => update({highlighted: e.target.checked ? [...ui.highlighted, x.id] : ui.highlighted.filter(id => id !== x.id)})} /></label></td>)}{showDifferenceColumn && <td />}</tr>
        <tr><th scope="row">操作</th>{projection.combinations.map(x => <td key={x.id} data-selected={ui.combinationId === x.id ? "true" : undefined}><div className="sw-compare-actions"><button type="button" aria-pressed={ui.combinationId === x.id} onClick={() => update({combinationId:x.id,filter:''})}>选择组合</button> <button id={`result-row-${x.id}`} onClick={() => returnTo(projection.resultThrough,x.id,undefined,`result-row-${x.id}`)}>查看观察</button></div></td>)}{showDifferenceColumn && <td />}</tr>
        </tbody></table>
        </div>
        <p>最多高亮四组；未高亮及无效组合仍保留在表中。</p>
        </div>}
    <p>新草稿保留来源与已看记录，原实验不变。</p>
  </section>;
}
