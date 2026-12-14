'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

type Props = { value: string; onChange: (date: string) => void; days: readonly string[]; describedBy: string; invalid: boolean };
const monthOf = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.slice(0, 7) : '';
const shiftMonth = (month: string, amount: number) => {
  const [year, number] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, number - 1 + amount, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
};

export function StartCalendar({ value, onChange, days, describedBy, invalid }: Props) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState('');
  const [focusDate, setFocusDate] = useState('');
  const allowed = new Set(days);
  const sortedDays = [...days].sort();
  const firstMonth = monthOf(sortedDays[0] || '');
  const lastMonth = monthOf(sortedDays.at(-1) || '');
  const show = () => {
    const candidate = monthOf(value);
    const initialMonth = candidate && (!firstMonth || candidate >= firstMonth) && (!lastMonth || candidate <= lastMonth) ? candidate : candidate && lastMonth && candidate > lastMonth ? lastMonth : firstMonth;
    setMonth(initialMonth || new Date().toISOString().slice(0, 7)); setFocusDate(''); setOpen(true);
  };
  const close = (restore = false) => { setOpen(false); if (restore) input.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  useLayoutEffect(() => {
    if (!open || !root.current) return;
    let placement: 'below' | 'above' | 'right' | 'left' | undefined;
    const place = () => {
      const anchor = root.current?.querySelector('.start-calendar-field')?.getBoundingClientRect();
      if (!anchor) return;
      const label = root.current?.querySelector('label')?.getBoundingClientRect();
      if (!placement) {
        const rightFits = anchor.right + 310 <= window.innerWidth - 8;
        const leftFits = anchor.left - 310 >= 8;
        const scrollContainer = root.current?.closest<HTMLElement>('[data-strategy-scroll]');
        const initialBottom = anchor.bottom + (scrollContainer?.scrollTop ?? window.scrollY);
        // At scrollTop zero the anchor is at its lowest. If the panel fits
        // there, downward placement remains viable throughout the scroll.
        if (window.innerHeight - initialBottom >= 334) placement = 'below';
        else if (rightFits || leftFits) placement = rightFits ? 'right' : 'left';
        else if ((label?.top ?? anchor.top) - 8 >= 334) placement = 'above';
        else placement = 'below';
      }
      const alignedLeft = Math.max(8 - anchor.left, Math.min(0, window.innerWidth - 308 - anchor.left));
      const left = placement === 'right' ? anchor.width + 10 : placement === 'left' ? -310 : alignedLeft;
      const top = placement === 'right' || placement === 'left'
        ? Math.max(8, Math.min(anchor.top, window.innerHeight - 332)) - anchor.top
        : placement === 'above' ? (label?.top ?? anchor.top) - anchor.top - 334 : anchor.height + 10;
      if (popup.current) {
        popup.current.style.left = `${left}px`;
        popup.current.style.top = `${top}px`;
      }
    };
    const resize = () => { placement = undefined; place(); };
    place(); window.addEventListener('resize', resize); window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', resize); window.removeEventListener('scroll', place, true); };
  }, [open]);
  useLayoutEffect(() => {
    if (open && focusDate) root.current?.querySelector<HTMLButtonElement>(`[data-date="${focusDate}"]`)?.focus();
  }, [focusDate, month, open]);
  const [year, monthNumber] = month.split('-').map(Number);
  const firstWeekday = month ? (new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay() + 6) % 7 : 0;
  const count = month ? new Date(Date.UTC(year, monthNumber, 0)).getUTCDate() : 0;
  const tabDate = focusDate || (allowed.has(value) && monthOf(value) === month ? value : sortedDays.find(day => monthOf(day) === month)) || '';
  const move = (date: string, delta: number) => {
    const current = new Date(`${date}T00:00:00Z`); current.setUTCDate(current.getUTCDate() + delta);
    const target = current.toISOString().slice(0, 10);
    const sorted = [...days].sort();
    const next = delta > 0 ? sorted.find(day => day >= target) : sorted.reverse().find(day => day <= target);
    if (next) { setMonth(next.slice(0, 7)); setFocusDate(next); }
  };
  return <div className="start-calendar" ref={root} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
  }} onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.preventDefault(); close(true); }
  }}>
    <label htmlFor={id}>起始日期</label>
    <div className={`start-calendar-field${open ? ' is-open' : ''}`}>
      <input id={id} ref={input} type="date" value={value} aria-describedby={describedBy} aria-invalid={invalid} onChange={event => onChange(event.target.value)} onClick={() => { if (!open) show(); }} onKeyDown={event => {
        if ((event.altKey && event.key === 'ArrowDown') || event.key === ' ') { event.preventDefault(); show(); }
      }} />
      <button type="button" className="start-calendar-toggle" aria-label="打开日历" aria-expanded={open} aria-haspopup="dialog" onClick={() => open ? close(true) : show()}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 4h14v16H5zM8 2v4M16 2v4M5 9h14" /></svg>
      </button>
      {open && <div role="dialog" aria-label="选择起始日期" className="start-calendar-popup" ref={popup} onPointerDownCapture={event => {
        const button = (event.target as HTMLElement).closest('button');
        if (!button || button.disabled) event.preventDefault();
      }}>
        <div className="start-calendar-heading"><strong aria-live="polite">{year} 年 {monthNumber} 月</strong><div>
          <button type="button" aria-label="上个月" aria-disabled={!!firstMonth && month <= firstMonth} onClick={() => { if (!firstMonth || month > firstMonth) { setMonth(shiftMonth(month, -1)); setFocusDate(''); } }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></button>
          <button type="button" aria-label="下个月" aria-disabled={!!lastMonth && month >= lastMonth} onClick={() => { if (!lastMonth || month < lastMonth) { setMonth(shiftMonth(month, 1)); setFocusDate(''); } }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg></button>
        </div></div>
        <div className="start-calendar-grid" aria-label={`${year} 年 ${monthNumber} 月`}>
          {['一', '二', '三', '四', '五', '六', '日'].map(day => <span key={day} className="start-calendar-weekday">{day}</span>)}
          {Array.from({length: firstWeekday}, (_, i) => <span key={`empty-${i}`} />)}
          {Array.from({length: count}, (_, i) => {
            const date = `${month}-${String(i + 1).padStart(2, '0')}`;
            return <button key={date} type="button" data-date={date} aria-label={date} aria-pressed={date === value} tabIndex={date === tabDate ? 0 : -1} disabled={!allowed.has(date)} className={date === value ? 'is-selected' : undefined} onClick={() => { onChange(date); close(true); }} onKeyDown={event => {
              const delta: Record<string, number> = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7};
              if (delta[event.key]) { event.preventDefault(); move(date, delta[event.key]); }
            }}>{i + 1}</button>;
          })}
        </div>
      </div>}
    </div>
  </div>;
}
