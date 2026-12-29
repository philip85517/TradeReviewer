'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Period } from './display-contract';
import type { CalendarBucket, CalendarLevel, FullCalendar } from '../../lib/home/full-calendar-contract';
import { missingReasonText } from './missing-reasons';
import './full-calendar.css';

export type FullCalendarPanelProps = {
  children: ReactNode;
  active: boolean;
  onActive: (active: boolean) => void;
  period: Period;
  today: string;
  allRange: { from: string; to: string } | null;
  level: CalendarLevel;
  data: FullCalendar | null;
  pending: boolean;
  error: string | null;
  onRetry: () => void;
  onPeriod: (period: Period) => void;
};

const LEVELS: { value: CalendarLevel; label: string }[] = [
  { value: 'day', label: '月' },
  { value: 'month', label: '年' },
  { value: 'year', label: '全部年份' },
];

function dateAt(value: string): Date {
  return new Date(value + 'T00:00:00Z');
}

function dateKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function addDays(value: string, amount: number): string {
  const date = dateAt(value);
  date.setUTCDate(date.getUTCDate() + amount);
  return dateKey(date);
}

function monthEnd(value: string): string {
  const date = dateAt(`${value.slice(0, 7)}-01`);
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return dateKey(date);
}

function monthWeeks(period: Period): number {
  const first = period.from.slice(0, 7) + '-01';
  const offset = (dateAt(first).getUTCDay() + 6) % 7;
  return Math.ceil((offset + Number(monthEnd(first).slice(8))) / 7);
}

function yearEnd(value: string): string {
  return `${value.slice(0, 4)}-12-31`;
}

function periodKey(period: Period): string {
  return `${period.preset}:${period.from}:${period.to}`;
}

function periodForKey(key: string, level: CalendarLevel, today: string, allRange: { from: string; to: string } | null): Period {
  if (level === 'year') {
    return { preset: 'all', from: allRange?.from ?? `${key}-01-01`, to: allRange?.to ?? today };
  }
  const from = level === 'month' ? `${key}-01-01` : `${key}-01`;
  const naturalTo = level === 'month' ? yearEnd(key) : monthEnd(key);
  const to = naturalTo > today ? today : naturalTo;
  const isCurrent = from <= today && today <= naturalTo;
  const preset: Period['preset'] = isCurrent && level === 'month' ? 'ytd'
    : isCurrent && level === 'day' ? 'month' : 'custom';
  return { preset, from, to };
}

function money(value: string | null, currency: string): string {
  if (value === null) return '—';
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '—';
  try {
    return new Intl.NumberFormat('zh-CN', {
      style: 'currency', currency: currency || 'CNY', maximumFractionDigits: 2,
      signDisplay: amount === 0 ? 'never' : 'always',
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

function bucketTone(bucket: CalendarBucket): 'positive' | 'negative' | 'neutral' {
  if (bucket.net.value === null) return 'neutral';
  const amount = Number(bucket.net.value);
  return amount > 0 ? 'positive' : amount < 0 ? 'negative' : 'neutral';
}

function bucketStateLabel(bucket: CalendarBucket): string {
  if (bucket.state === 'future') return '尚未发生';
  if (bucket.state === 'unknown') return '金额未知';
  if (bucket.state === 'empty') return '无样本';
  return bucket.net.value === null ? '金额未知' : money(bucket.net.value, bucket.net.currency);
}

function shortKey(key: string, level: CalendarLevel): string {
  if (level === 'day') return String(Number(key.slice(8)));
  if (level === 'month') return `${Number(key.slice(5, 7))}月`;
  return `${key}年`;
}


function calendarReasonText(reasons: readonly string[]) {
  return [...new Set(reasons.map(reason => {
    if (reason === 'source-negative-inventory') return '来源库存不足';
    if (/fee|费用/.test(reason)) return '费用缺失，净额无法确认';
    if (/fx|汇率/.test(reason)) return '汇率缺失，无法折算';
    if (reason === 'close-business-day-unknown') return '平仓交易日不明';
    if (reason === 'selection-membership-unknown') return '筛选范围不完整';
    if (/cost|opening/.test(reason)) return '期初或成本依据不足';
    return missingReasonText([reason]) + '不完整';
  }))].join('、');
}

function CalendarGrid({data, today, period, pending, onPeriod, allRange}: Pick<FullCalendarPanelProps,
  'today'|'period'|'pending'|'onPeriod'|'allRange'> & {data: FullCalendar}) {
  const {level, buckets} = data;
  const [selected, select] = useState<CalendarBucket | null>(null);
  const detail = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (selected) detail.current?.scrollIntoView({block:'nearest'});
  }, [selected]);

  const first = period.from.slice(0, 7) + '-01';
  const last = monthEnd(first);
  const byDay = new Map(buckets.map(bucket => [bucket.key, bucket]));
  const days = [];
  if (level === 'day') {
    const offset = (dateAt(first).getUTCDay() + 6) % 7;
    for (let i = 0; i < offset; i++) days.push(<span key={i} aria-hidden="true" />);
    for (let day = first; day <= last; day = addDays(day, 1)) {
      const bucket = byDay.get(day);
      const future = day > today;
      const label = future ? '尚未发生' : !bucket ? '期间外' : bucketStateLabel(bucket);
      const active = selected?.key === day;
      days.push(<button key={day} type="button" ref={active ? trigger : null}
        className={'hp-full-calendar__cell hp-full-calendar__cell--' + (future ? 'future' : bucket?.state === 'unknown' ? 'unknown' : bucket ? bucketTone(bucket) : 'outside-period')}
        aria-label={[day, label, bucket?.count ? bucket.count + ' 回合' : ''].filter(Boolean).join('，')}
        aria-pressed={active} disabled={!bucket || future || pending}
        onClick={() => select(active ? null : bucket ?? null)}>
        <strong>{Number(day.slice(8))}</strong><span>{label}</span>
        {!!bucket?.count && <small>{bucket.count} 回合</small>}
      </button>);
    }
  }
  const close = () => { trigger.current?.focus(); select(null); };
  return <>
    {level === 'day' ? <>
      <div className="hp-full-calendar__weekdays" aria-hidden="true">{[...'一二三四五六日'].map(day => <span key={day}>周{day}</span>)}</div>
      <div className="hp-full-calendar__grid hp-full-calendar__grid--days">{days}</div>
    </> : <div className={'hp-full-calendar__grid hp-full-calendar__grid--' + level}>
      {buckets.map(bucket => {
        const {key, from, to, state, count} = bucket;
        const clipped = level === 'month' && (from !== key + '-01' || to !== monthEnd(key));
        const range = clipped ? from.slice(5) + ' 至 ' + to.slice(5) : '';
        const label = level === 'month' && period.from.slice(0,4) !== period.to.slice(0,4) ? key : shortKey(key, level);
        return <button key={key} type="button"
          className={'hp-full-calendar__cell hp-full-calendar__cell--' + (state === 'value' ? bucketTone(bucket) : state)}
          aria-label={[key, bucketStateLabel(bucket), range, count ? count + ' 回合' : ''].filter(Boolean).join('，')}
          disabled={state === 'future'} aria-disabled={pending || undefined} tabIndex={pending ? -1 : undefined}
          onKeyDown={preventRepeat}
          onClick={() => { if (!pending) onPeriod(periodForKey(key, level === 'year' ? 'month' : 'day', today, allRange)); }}>
          <strong>{label}</strong><span>{bucketStateLabel(bucket)}</span>
          {(range || !!count) && <small>{[range, count ? count + ' 回合' : ''].filter(Boolean).join(' · ')}</small>}
        </button>;
      })}
    </div>}
      {selected && <section ref={detail} className="hp-full-calendar__detail" aria-label={`${selected.key} 日期详情`}>
        <header><div><strong>{selected.key}</strong><span>{selected.count} 个回合</span></div><button type="button" onClick={close} aria-label="关闭日期详情">×</button></header>
        <div className="hp-full-calendar__detail-summary"><span>当日净盈亏</span><strong className={`hp-full-calendar__amount--${bucketTone(selected)}`}>{money(selected.net.value, selected.net.currency)}</strong></div>
        {selected.rounds?.length ? <ul>{selected.rounds.map(round => <li key={round.id}><div><strong>{round.name} <small>{round.code}</small></strong><span>{round.accountId}</span></div><div><b className={`hp-full-calendar__amount--${!Number(round.net.value) ? 'neutral' : Number(round.net.value) >= 0 ? 'positive' : 'negative'}`}>{money(round.net.value, round.net.currency)}</b>{round.net.reasons.length > 0 && <small>{calendarReasonText(round.net.reasons)}</small>}</div></li>)}</ul> : <p>{selected.state === 'unknown' ? calendarReasonText(selected.net.reasons) : '该日期没有已平仓回合。'}</p>}
        {selected.state === 'unknown' && !selected.rounds?.length && selected.net.reasons.length > 0 && <footer>{calendarReasonText(selected.net.reasons)}</footer>}
      </section>}
  </>;
}

// Holding Enter must not activate the opposite arrow when focus changes at an endpoint.
function preventRepeat(event: React.KeyboardEvent<HTMLButtonElement>) {
  if (event.key === 'Enter' && event.repeat) event.preventDefault();
}

export function FullCalendarPanel(props: FullCalendarPanelProps) {
  const {children, active, onActive, period, today, allRange, level, data, pending, error, onRetry, onPeriod} = props;
  const [restore, setRestore] = useState<{original: Period; target: Period} | null>(null);
  const periodKeyValue = periodKey(period);
  const previousRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const navigationTitleRef = useRef<HTMLElement>(null);
  const periodTriggerRef = useRef<HTMLElement | null>(null);
  const anchor = period.to.slice(0, level === 'day' ? 7 : 4);
  const canPrevious = allRange && anchor > allRange.from.slice(0, anchor.length);
  const canNext = allRange && anchor < allRange.to.slice(0, anchor.length);
  const fullYear = period.preset === 'ytd' || (period.from === anchor + '-01-01' && period.to === yearEnd(anchor));
  const fullMonth = period.from === anchor + '-01' && (period.to === today || period.to === monthEnd(anchor));
  const natural = level === 'year' || (level === 'day' ? fullMonth : fullYear);
  const title = !natural ? period.from + ' 至 ' + period.to : level === 'year' ? '全部年份' :
    level === 'month' ? anchor + ' 年' : anchor.slice(0,4) + ' 年 ' + Number(anchor.slice(5)) + ' 月';
  const yearKey = period.to.slice(0, 4);
  const yearTarget = periodForKey(yearKey, 'month', today, allRange);
  const yearWillChange = !(level === 'month' && natural) && periodKey(yearTarget) !== periodKeyValue;
  // Discard undo on a failed year change or when a different period is applied.
  if (restore && !pending && periodKeyValue !== periodKey(restore.target)) setRestore(null);
  const requestPeriod = (next: Period) => {
    const focused = document.activeElement;
    periodTriggerRef.current = focused instanceof HTMLElement && focused !== document.body ? focused : null;
    onPeriod(next);
  };
  const move = (delta: number) => {
    if (pending || !(delta < 0 ? canPrevious : canNext)) return;
    const date = dateAt(anchor + (level === 'day' ? '-01' : '-01-01'));
    if (level === 'day') date.setUTCMonth(date.getUTCMonth() + delta);
    else date.setUTCFullYear(date.getUTCFullYear() + delta);
    requestPeriod(periodForKey(dateKey(date).slice(0, anchor.length), level, today, allRange));
  };
  // Keep focus through loading and down-drill. Only restore a removed trigger when
  // the user did not move focus themselves while the request was pending.
  useLayoutEffect(() => {
    const trigger = periodTriggerRef.current;
    if (trigger && (!pending || !trigger.isConnected)) {
      if (document.activeElement === document.body && !trigger.isConnected) {
        navigationTitleRef.current?.focus({preventScroll: true});
      }
      periodTriggerRef.current = null;
    }
    if (pending) return;
    const focused = document.activeElement;
    if (previousRef.current && focused === previousRef.current && !canPrevious) {
      (canNext ? nextRef.current : navigationTitleRef.current)?.focus({preventScroll: true});
    } else if (nextRef.current && focused === nextRef.current && !canNext) {
      (canPrevious ? previousRef.current : navigationTitleRef.current)?.focus({preventScroll: true});
    }
  }, [canPrevious, canNext, pending, level, period, data, error]);

  return <section className="hp-full-calendar" aria-label="业绩趋势与盈亏日历">
    <div className="hp-full-calendar__switch" role="group" aria-label="表现视图">
      <button type="button" aria-pressed={!active} onClick={() => onActive(false)}>趋势</button>
      <button type="button" aria-pressed={active} disabled={!active && pending} onClick={() => onActive(true)}>日历</button>
    </div>
    {!active ? children : <div className="hp-full-calendar__body" aria-busy={pending}
      style={level === 'day' ? {'--calendar-weeks': monthWeeks(period)} as CSSProperties : undefined}>
      <header className="hp-full-calendar__header">
        <div><h3>盈亏日历</h3><span>已平仓净盈亏（CNY）{data?.reasons.length ? ' · 已知小计' : ''}</span></div>
        <div className="hp-full-calendar__levels" role="group" aria-label="日历层级">
          {LEVELS.map(({value, label}) => {
            const pressed = level === value && natural;
            const key = period.to.slice(0, value === 'day' ? 7 : 4);
            const next = periodForKey(key, value, today, allRange);
            return <button key={value} type="button" aria-pressed={pressed}
              aria-describedby={value === 'month' && yearWillChange ? 'hp-full-calendar-scope-hint' : undefined}
              aria-disabled={pending || undefined} disabled={value === 'year' && !allRange}
              onClick={() => {
                if (pending || pressed) return;
                if (value === 'month' && yearWillChange) setRestore({original: period, target: next});
                requestPeriod(next);
              }}>{label}</button>;
          })}
        </div>
      </header>
      {yearWillChange && <p id="hp-full-calendar-scope-hint" className="hp-full-calendar__scope-hint">
        选择“年”会将首页期间切换至 {yearKey} 年。
      </p>}
      {restore && <div className="hp-full-calendar__restore" role="status" aria-live="polite">
        <span>{pending
          ? '正在更新首页期间…'
          : `日历已切换至 ${restore.target.from.slice(0, 4)} 年，首页期间已更新。`}</span>
        <button type="button" disabled={pending} onClick={() => {
          navigationTitleRef.current?.focus({preventScroll: true});
          requestPeriod(restore.original);
        }}>恢复原期间</button>
      </div>}
      <div className="hp-full-calendar__navigation">
        {level !== 'year' && natural && <button ref={previousRef} type="button" aria-label={level === 'day' ? '上一个月' : '上一年'}
          disabled={!allRange} aria-disabled={!canPrevious || pending || undefined} tabIndex={canPrevious ? undefined : -1}
          onKeyDown={preventRepeat} onClick={() => move(-1)}><ChevronLeft size={17} aria-hidden="true" /></button>}
        <strong ref={navigationTitleRef} tabIndex={-1}>{title}</strong>
        {level !== 'year' && natural && <button ref={nextRef} type="button" aria-label={level === 'day' ? '下一个月' : '下一年'}
          disabled={!allRange} aria-disabled={!canNext || pending || undefined} tabIndex={canNext ? undefined : -1}
          onKeyDown={preventRepeat} onClick={() => move(1)}><ChevronRight size={17} aria-hidden="true" /></button>}
      </div>
      {error ? <div className="hp-full-calendar__status hp-full-calendar__status--error" role="alert"><span>{error}</span><button type="button" onClick={event => {
        if (document.activeElement === event.currentTarget) navigationTitleRef.current?.focus({preventScroll: true});
        onRetry();
      }}>重试</button></div>
        : !data ? <p className="hp-full-calendar__status" role="status">日历加载中…</p>
        : <CalendarGrid {...props} data={data} onPeriod={requestPeriod} />}
      {data?.reasons.length ? <p className="hp-full-calendar__note">{calendarReasonText(data.reasons)}，仅列出已确认的回合。</p> : null}
    </div>}
  </section>;
}
