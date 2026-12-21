'use client';

import { useEffect, useEffectEvent, useState } from 'react';
import type { FullResultV1 } from '../../lib/home/full-contracts';
import type { CalendarLevel, FullCalendar } from '../../lib/home/full-calendar-contract';
import type { Period } from './display-contract';
import { fullRead } from './full-client';
import { FULL_CONTEXT_KEY } from './full-library';

function initialCalendar() {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  if (params.has('state') || params.has('calendar')) return params.get('calendar') === '1';
  try {
    return JSON.parse(sessionStorage.getItem(FULL_CONTEXT_KEY) ?? 'null')?.calendar === true;
  } catch {
    return false;
  }
}

// The applied period is also the browsing cursor. A failed drill or cancelled
// page change therefore cannot leave the title ahead of the metrics.
function calendarLevel(period: Period): CalendarLevel {
  if (period.preset === 'all') return 'year';
  if (period.preset === 'ytd' || period.from.slice(0, 7) !== period.to.slice(0, 7)) return 'month';
  return 'day';
}

type Read = { key: string; data: FullCalendar | null; error: string | null };

export function useFullCalendar(result: FullResultV1 | null) {
  const [active, onActive] = useState(initialCalendar);
  const [read, setRead] = useState<Read | null>(null);
  const [attempt, retry] = useState(0);
  const version = result?.releaseId;
  const level = result ? calendarLevel(result.request.currentPeriod) : 'day';
  // Sorting/searching holdings and browsing history don't affect this selection.
  const key = active && result ? JSON.stringify([
    version, result.request.selection, result.request.currentPeriod, attempt,
  ]) : null;
  const currentRequest = useEffectEvent(() => result?.request);

  useEffect(() => {
    if (!version) return;
    const url = new URL(window.location.href);
    if (active) url.searchParams.set('calendar', '1');
    else url.searchParams.delete('calendar');
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
  }, [active, version]);

  useEffect(() => {
    if (!key || !version) return;
    const control = new AbortController();
    const timer = setTimeout(() => control.abort('timeout'), 15000);
    fullRead<FullCalendar>('calendar', { request: currentRequest(), version, level }, control.signal)
      .then(data => {
        if (control.signal.aborted) return;
        if (data.releaseId !== version || data.level !== level) throw new Error('日历与首页版本不一致');
        setRead({ key, data, error: null });
      })
      .catch(error => {
        if (!control.signal.aborted || control.signal.reason === 'timeout') {
          setRead({ key, data: null, error: control.signal.aborted ? '日历读取超时' :
            error instanceof Error ? error.message : '日历读取失败' });
        }
      })
      .finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); control.abort(); };
  }, [key, level, version]);

  const current = read?.key === key ? read : null;
  return {
    active, onActive, level, data: current?.data ?? null,
    error: current?.error ?? null, pending: !!key && !current,
    onRetry: () => retry(n => n + 1),
  };
}
