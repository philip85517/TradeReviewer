'use client';
import Decimal from 'decimal.js';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './capital-amount.css';

export function formatCapitalAmount(value: string): string {
  try {
    const amount = new Decimal(value);
    if (!amount.isFinite()) return value;
    const absolute = amount.abs();
    const divisor = absolute.gte('100000000') ? '100000000' : absolute.gte('10000') ? '10000' : null;
    if (divisor) return `${amount.div(divisor).toFixed(2, Decimal.ROUND_HALF_UP)}${divisor === '100000000' ? '亿' : '万'}`;
    if (amount.gt(0) && amount.lt('0.01')) return '<0.01';
    return amount.toFixed(2, Decimal.ROUND_HALF_UP);
  } catch { return value; }
}
// Wizard fee/slippage summaries use percentage-point precision.
const RATE_DECIMAL_PLACES = 2;
export function formatWizardRate(value?: string): { text: string; abbreviated: boolean } {
  if (!value) return { text: '未提供', abbreviated: false };
  try {
    const rate = new Decimal(value);
    if (!rate.isFinite()) return { text: `${value}%`, abbreviated: false };
    const threshold = new Decimal(10).pow(-RATE_DECIMAL_PLACES);
    if (rate.gt(0) && rate.lt(threshold)) return { text: `<${threshold.toFixed(RATE_DECIMAL_PLACES)}%`, abbreviated: true };
    const rounded = rate.toDecimalPlaces(RATE_DECIMAL_PLACES, Decimal.ROUND_HALF_UP);
    return { text: `${rounded.toFixed(RATE_DECIMAL_PLACES).replace(/\.?0+$/, '')}%`, abbreviated: !rate.eq(rounded) };
  } catch { return { text: `${value}%`, abbreviated: false }; }
}
export function WizardRate({ value, label }: { value?: string; label: string }) {
  const summary = formatWizardRate(value);
  if (!summary.abbreviated) return <>{summary.text}</>;
  return <ValueDetail value={value} unit="%" label={label} summary={summary.text} compact />;
}
export function CapitalAmount({ value, currency }: { value?: string; currency?: string }) {
  return <ValueDetail value={value} unit={currency} label="本金" summary={`${formatCapitalAmount(value || '未提供')} ${currency || ''}`} />;
}
function ValueDetail({ value, unit, label, summary, compact = false }: { value?: string; unit?: string; label: string; summary: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [hint, setHint] = useState(false);
  const [message, setMessage] = useState('');
  const [position, setPosition] = useState({ left: 24, top: 24 });
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const restoringFocus = useRef(false);
  const id = useId();
  const full = value || '未提供';
  const close = (restore = false) => {
    setOpen(false); setHint(false); setMessage('');
    if (restore) { restoringFocus.current = true; trigger.current?.focus(); restoringFocus.current = false; }
  };
  const showHint = () => {
    if (open || restoringFocus.current) return;
    const event = new CustomEvent('wizard-capital-open', { detail: { id, hint: true }, cancelable: true });
    if (document.dispatchEvent(event)) setHint(true);
  };
  useLayoutEffect(() => {
    if (!open && !hint) return;
    const place = () => {
      const anchor = trigger.current?.getBoundingClientRect();
      const box = panel.current?.getBoundingClientRect();
      if (!anchor || !box) return;
      const width = document.documentElement.clientWidth || window.innerWidth;
      const height = document.documentElement.clientHeight || window.innerHeight;
      setPosition({ left: Math.max(8, Math.min(anchor.left, width - box.width - 8)), top: anchor.bottom + 8 + box.height <= height - 8 ? anchor.bottom + 8 : Math.max(8, anchor.top - box.height - 8) });
    };
    place();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    if (panel.current) observer?.observe(panel.current);
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
    return () => { observer?.disconnect(); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open, hint, full]);
  useEffect(() => {
    if (!open && !hint) return;
    if (open) panel.current?.focus();
    const outside = (event: PointerEvent) => { if (!trigger.current?.contains(event.target as Node) && !panel.current?.contains(event.target as Node)) close(); };
    const keyboard = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(open); } };
    const other = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; hint: boolean }>).detail;
      if (detail.id === id) return;
      if (detail.hint && open) event.preventDefault();
      else close();
    };
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', keyboard); document.addEventListener('wizard-capital-open', other);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', keyboard); document.removeEventListener('wizard-capital-open', other); };
  }, [open, hint, id]);
  return <span className="wizard-capital">
    <button ref={trigger} type="button" className={`wizard-capital-trigger${compact ? ' wizard-rate-trigger' : ''}`} aria-label={`${label} ${full}${compact ? '' : ' '}${unit || ''}，查看完整值`} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} onMouseEnter={showHint} onMouseLeave={() => setHint(false)} onFocus={showHint} onBlur={() => setHint(false)} onClick={() => { if (open) close(); else { document.dispatchEvent(new CustomEvent('wizard-capital-open', { detail: { id, hint: false } })); setHint(false); setOpen(true); } }}>{summary}</button>
    {(open || hint) && createPortal(<div ref={panel} id={open ? id : undefined} className="wizard-capital-detail" style={position} role={open ? 'dialog' : 'tooltip'} aria-label={open ? `${label}完整值` : undefined} tabIndex={open ? -1 : undefined} onKeyDown={event => {
      if (!open || event.key !== 'Tab') return;
      event.stopPropagation();
      const buttons = panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
      if (!buttons?.length) return;
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (document.activeElement === panel.current || (event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }}>
      {open && <button type="button" className="wizard-capital-close" aria-label={`关闭${label}详情`} onClick={() => close(true)}>×</button>}
      <span>完整值：<span className="wizard-capital-full">{full}{compact ? '' : ' '}{unit}</span></span>
      {open && <><button type="button" className="wizard-capital-copy" onClick={async () => { try { await navigator.clipboard.writeText(full); setMessage('已复制'); } catch { setMessage('复制失败，请手动选择完整值'); } }}>复制</button><span role="status">{message}</span></>}
    </div>, document.body)}
  </span>;
}
