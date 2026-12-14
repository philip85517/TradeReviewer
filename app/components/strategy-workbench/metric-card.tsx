'use client';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info, X } from 'lucide-react';
import './metric-card.css';

export const compactMetricAmount = (value: number) => {
  const divisor = Math.abs(value) >= 100000000 ? 100000000 : Math.abs(value) >= 10000 ? 10000 : 1;
  return `${(value / divisor).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${divisor === 100000000 ? '亿' : divisor === 10000 ? '万' : ''}`;
};

/** Shared presentation only; the caller supplies strategy-specific facts. */
export function MetricCard({ label, value, compactValue, explanation, context, identity, tone, onOpen }: { label: string; value: string; compactValue?: string; explanation: string; context?: string; identity?: string; tone?: string; onOpen?: (signal: AbortSignal) => void | Promise<boolean> }) {
  const [waiting, setWaiting] = useState(false);
  const openToken = useRef(0);
  const openController = useRef<AbortController | null>(null);
  const identityRef = useRef('');
  const [selection, setSelection] = useState<string | null>(null);
  const currentIdentity = JSON.stringify([identity, context]);
  identityRef.current = currentIdentity;
  const open = selection === currentIdentity;
  if (selection !== null && !open) setSelection(null);
  const [position, setPosition] = useState({ left: 24, top: 24 });
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const restoreFocus = useRef(false);
  const id = useId();
  useLayoutEffect(() => {
    if (open) dialog.current?.focus();
    else if (wasOpen.current && restoreFocus.current) trigger.current?.focus();
    if (!open) restoreFocus.current = false;
    wasOpen.current = open;
  }, [open]);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const anchor = trigger.current?.getBoundingClientRect();
      const panel = dialog.current?.getBoundingClientRect();
      if (!anchor || !panel) return;
      const width = document.documentElement.clientWidth || window.innerWidth;
      const height = document.documentElement.clientHeight || window.innerHeight;
      const top = anchor.bottom + 8 + panel.height <= height - 24 ? anchor.bottom + 8 : Math.max(24, anchor.top - panel.height - 8);
      setPosition({ left: Math.max(24, Math.min(anchor.left, width - panel.width - 24)), top });
    };
    place();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    if (dialog.current) observer?.observe(dialog.current);
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
    return () => { observer?.disconnect(); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open, value, explanation, context]);
  useEffect(() => () => { openToken.current++; openController.current?.abort(); }, []);
  useEffect(() => {
    if (!waiting) return;
    const cancel = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); openToken.current++; openController.current?.abort(); setWaiting(false); } };
    document.addEventListener('keydown', cancel); return () => document.removeEventListener('keydown', cancel);
  }, [waiting]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { const target = event.target as Node; if (!trigger.current?.contains(target) && !dialog.current?.contains(target)) setSelection(null); };
    const keyboard = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); restoreFocus.current = true; setSelection(null); } };
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', keyboard);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', keyboard); };
  }, [open]);
  return <div className="sw-metric-card">
    <button ref={trigger} type="button" className="sw-metric-trigger" aria-label={`${label}：${value}，口径详情`} aria-haspopup="dialog" aria-expanded={open} aria-busy={waiting} aria-controls={open ? id : undefined} onClick={() => {
      if (waiting) { openToken.current++; openController.current?.abort(); setWaiting(false); return; }
      if (open) { setSelection(null); return; }
      const token = ++openToken.current;
      const controller = new AbortController(); openController.current = controller;
      const result = onOpen?.(controller.signal);
      if (result instanceof Promise) { setWaiting(true); void result.then(ok => { if (token === openToken.current) { setWaiting(false); if (ok && !controller.signal.aborted && identityRef.current === currentIdentity) setSelection(currentIdentity); } }, () => { if (token === openToken.current) setWaiting(false); }); }
      else setSelection(currentIdentity);
    }}>
      <span className="sw-metric-label" aria-hidden="true">{label}<Info size={16} strokeWidth={1.8} /></span><strong className={tone} title={value} aria-hidden="true">{compactValue ?? value}</strong><span className="sw-metric-affordance" role={waiting ? "status" : undefined} aria-hidden={waiting ? undefined : true}>{waiting ? "正在读取口径" : "口径详情"}</span>
    </button>
    {open && createPortal(<div id={id} ref={dialog} className="sw-metric-detail" style={position} role="dialog" aria-label={`${label} · 口径详情`} tabIndex={-1}><button type="button" className="sw-metric-close" aria-label="关闭口径详情" onClick={() => { restoreFocus.current = true; setSelection(null); }}><X size={16} aria-hidden="true" /></button><h4>{label} · 口径详情</h4><p>{explanation}</p><dl><dt>完整值</dt><dd>{value}</dd>{context && <><dt>归属</dt><dd>{context}</dd></>}</dl></div>, document.body)}
  </div>;
}
export const metricExplanations: Record<string, string> = {
  '净资产': '当前查看日的现金与持仓市值之和。', '净资产(CNY)': '当前查看日的现金与持仓市值之和。', '收益率': '当前净资产相对独立本金的累计收益率。', '累计收益': '当前净资产相对独立本金的累计收益率。', '最大回撤': '从起点至当前查看日，净资产相对此前峰值的最大跌幅。', '仓位': '当前持仓市值占净资产的比例。',
};
