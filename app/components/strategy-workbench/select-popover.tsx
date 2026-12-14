'use client';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import './select-popover.css';

type Option = { value: string; label: string; disabled?: boolean };
export function SelectPopover({ id, label, value, options, onChange, onFocus, disabled = false, placeholder = '选择组合', menuClassName, showSelectionMark = false }: { id: string; label: string; value: string; options: Option[]; onChange: (value: string) => void; onFocus?: () => void; disabled?: boolean; placeholder?: string; menuClassName?: string; showSelectionMark?: boolean }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number; width: number; maxHeight: number }>();
  const enabled = options.map((o, i) => !o.disabled ? i : -1).filter(i => i >= 0);
  const show = () => {
    if (disabled || !enabled.length) return;
    const rect = trigger.current!.getBoundingClientRect();
    const width = Math.min(Math.max(rect.width, 240), window.innerWidth - 16);
    const below = window.innerHeight - rect.bottom - 8;
    const above = rect.top - 8;
    const useBelow = below >= 160 || below >= above;
    setPosition({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      // Anchor the near edge even when the options use less than maxHeight.
      ...(useBelow ? { top: rect.bottom + 4 } : { bottom: window.innerHeight - rect.top + 4 }),
      width,
      maxHeight: Math.max(0, Math.min(320, (useBelow ? below : above) - 4)),
    });
    const selected = options.findIndex(o => o.value === value && !o.disabled);
    setActive(selected >= 0 ? selected : enabled[0]);
    setOpen(true);
  };
  useEffect(() => { if (!open) return; const outside = (e: PointerEvent) => { if (!trigger.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node)) setOpen(false); }; const close = (e: Event) => { if (!(e.target instanceof Node) || !menu.current?.contains(e.target)) setOpen(false); }; document.addEventListener('pointerdown', outside); window.addEventListener('resize', close); window.addEventListener('scroll', close, true); return () => { document.removeEventListener('pointerdown', outside); window.removeEventListener('resize', close); window.removeEventListener('scroll', close, true); }; }, [open]);
  useEffect(() => { if (open) menu.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView?.({ block: 'nearest' }); }, [open, active]);
  const choose = (index: number) => { const option = options[index]; if (!option || option.disabled) return; onChange(option.value); setOpen(false); trigger.current?.focus(); };
  const key = (e: KeyboardEvent<HTMLButtonElement>) => { if (e.nativeEvent.isComposing || disabled) return; if (e.key === 'Tab') { setOpen(false); return; } if (e.key === 'Escape' && open) { e.preventDefault(); setOpen(false); return; } if (['Enter', ' ', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) { e.preventDefault(); if (!open) { show(); return; } if (e.key === 'Enter' || e.key === ' ') { choose(active); return; } const at = enabled.indexOf(active); setActive(e.key === 'Home' ? enabled[0] : e.key === 'End' ? enabled[enabled.length - 1] : enabled[Math.max(0, Math.min(enabled.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))]); } };
  return <><button ref={trigger} id={id} type="button" className="sw-select-trigger" role="combobox" aria-label={label} aria-expanded={open} aria-controls={open ? listId : undefined} aria-activedescendant={open ? `${listId}-${active}` : undefined} disabled={disabled} onFocus={onFocus} onClick={() => open ? setOpen(false) : show()} onKeyDown={key}><span>{options.find(o => o.value === value)?.label ?? placeholder}</span><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5"/></svg></button>{open && createPortal(<div ref={menu} id={listId} className={`sw-select-menu${menuClassName ? ` ${menuClassName}` : ''}`} role="listbox" aria-label={label} style={{ position: 'fixed', ...position, zIndex: 10000 }}>{options.map((option, i) => <div id={`${listId}-${i}`} data-index={i} role="option" aria-selected={option.value === value} aria-disabled={option.disabled || undefined} className={i === active ? 'active' : ''} key={option.value} onMouseMove={() => !option.disabled && setActive(i)} onClick={() => choose(i)}><span>{option.label}</span>{showSelectionMark && <svg className="sw-select-check" aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" style={{ visibility: option.value === value ? 'visible' : 'hidden' }}><path d="m3.5 8 3 3 6-6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>}</div>)}</div>, document.body)}</>;
}
