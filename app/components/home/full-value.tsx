'use client';
import Decimal from 'decimal.js';
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';

type NumericReadout = { display: string; exact?: string };
type Readout = NumericReadout & { source: string; anchor: HTMLElement; context: unknown; expanded: boolean };

/** Only the numeric field is formatted. Never parse labels, account names or valuation notes. */
export function numericReadout(value: string, kind: 'price' | 'quantity' | 'amount', prefix = '', suffix = ''): NumericReadout {
  const places = kind === 'price' ? 4 : kind === 'quantity' ? 6 : 2;
  const amount = new Decimal(value);
  const rounded = amount.toDecimalPlaces(places);
  const exact = amount.eq(rounded) ? undefined : prefix + value + suffix;
  if (!amount.isZero() && rounded.isZero()) {
    const limit = new Decimal(1).div(10 ** places).toFixed(places);
    return { display: prefix + (amount.isNegative() ? '>−' : '<') + limit + suffix, exact };
  }
  const [integer, fraction] = (kind === 'amount' ? rounded.toFixed(2) : rounded.toFixed()).split('.');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return { display: prefix + grouped + (fraction ? '.' + fraction : '') + suffix, exact };
}

export function useFullValueReadout(context: unknown) {
  const [readout, setReadout] = useState<Readout | null>(null);
  const [position, setPosition] = useState({ left: 12, top: 12 });
  const panel = useRef<HTMLDivElement>(null), id = useId();
  const focused = useRef<Readout | null>(null), hovered = useRef<Readout | null>(null);
  const current = readout?.context === context ? readout : null;
  if (readout && !current) setReadout(null);

  useLayoutEffect(() => {
    if (!current) return;
    function place() {
      if (!current!.anchor.isConnected || !panel.current) { setReadout(null); return; }
      // Measure without the width constraint used at the top of the holdings table.
      panel.current.style.removeProperty('max-width');
      const width = window.innerWidth, height = window.innerHeight;
      const anchor = current!.anchor.getBoundingClientRect(), bounds = panel.current.getBoundingClientRect();
      if (anchor.bottom < 0 || anchor.top > height || anchor.right < 0 || anchor.left > width) { setReadout(null); return; }
      let leftEdge = 0, rightEdge = width, topEdge = 0, bottomEdge = height;
      for (let parent = current!.anchor.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent), clip = parent.getBoundingClientRect();
        if (/auto|scroll|hidden|clip/.test(style.overflowX)) { leftEdge = Math.max(leftEdge, clip.left); rightEdge = Math.min(rightEdge, clip.right); }
        if (/auto|scroll|hidden|clip/.test(style.overflowY)) { topEdge = Math.max(topEdge, clip.top); bottomEdge = Math.min(bottomEdge, clip.bottom); }
      }
      if (anchor.right < leftEdge || anchor.left > rightEdge || anchor.bottom < topEdge || anchor.top > bottomEdge) { setReadout(null); return; }
      const below = anchor.bottom + 6;
      // Keep short summary readouts in the free space before search, clear of the table headings.
      const summary = width >= 1040 ? current!.anchor.closest('.hp-holdings-title p') : null;
      const end = summary?.lastElementChild?.getBoundingClientRect().right;
      const search = summary?.parentElement?.querySelector('.hp-search')?.getBoundingClientRect().left;
      const beside = end !== undefined && search !== undefined && end + bounds.width + 16 <= Math.min(search, width - 4);
      const above = anchor.top - bounds.height - 6;
      let preferredTop = below + bounds.height <= height - 12 ? below : above;
      let preferredLeft = anchor.left;
      if (beside) {
        preferredLeft = end + 8;
        preferredTop = anchor.top + (anchor.height - bounds.height) / 2;
      } else if (summary) {
        // A long valuation note should clear both the search field and the column labels.
        const heading = summary.closest('.hp-holdings')?.querySelector('thead');
        preferredTop = above;
        const title = summary.parentElement?.querySelector('h2');
        if (title && search !== undefined) {
          // The heading stretches across its grid track at compact desktop widths.
          const text = document.createRange();
          text.selectNodeContents(title);
          preferredLeft = Math.min(Math.max(anchor.left, text.getBoundingClientRect().right + 8), search - bounds.width - 8);
        }
        if (above < 12 && heading) {
          // Below the header, keep the quantity, prices, totals and actions visible.
          const row = heading.getBoundingClientRect();
          const quantity = heading.rows[0]?.cells[2]?.getBoundingClientRect();
          preferredTop = row.bottom + 6;
          preferredLeft = row.left;
          if (quantity) panel.current.style.maxWidth = `${quantity.left - row.left - 4}px`;
        }
      }
      const top = Math.max(12, Math.min(preferredTop, height - bounds.height - 12));
      const left = Math.max(12, Math.min(preferredLeft, width - bounds.width - 12));
      setPosition(previous => previous.left === left && previous.top === top ? previous : { left, top });
    }
    place();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    if (panel.current) observer?.observe(panel.current);
    observer?.observe(current.anchor);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      observer?.disconnect(); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true);
    };
  }, [current]);

  const bind = (value: string | NumericReadout, sourceKey?: string) => {
    const content = typeof value === 'string' ? { display: value } : value;
    const source = `${id}-${sourceKey ?? content.display}`;
    const show = (event: SyntheticEvent<HTMLElement>, target: typeof focused, expanded = false) => {
      const next = { ...content, source, anchor: event.currentTarget, context, expanded };
      target.current = next;
      if (document.activeElement === next.anchor) focused.current = next;
      if (hovered.current?.anchor === next.anchor) hovered.current = next;
      setReadout(next);
    };
    const restore = (source: Readout | null) => setReadout(source && source.context === context && source.anchor.isConnected ? source : null);
    const toggle = (event: SyntheticEvent<HTMLElement>) => {
      if (content.exact) show(event, focused, current?.source !== source || !current.expanded);
    };
    return { tabIndex: 0, 'aria-describedby': current?.source === source ? id : undefined,
      onFocus: (event: SyntheticEvent<HTMLElement>) => show(event, focused), onMouseEnter: (event: SyntheticEvent<HTMLElement>) => show(event, hovered),
      onBlur: () => { focused.current = null; restore(hovered.current); },
      onMouseLeave: () => { hovered.current = null; restore(focused.current); },
      onClick: content.exact ? toggle : undefined,
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        if (event.key === 'Enter' && content.exact) { event.preventDefault(); toggle(event); }
        if (event.key === 'Escape' && current) { event.stopPropagation(); focused.current = null; hovered.current = null; setReadout(null); }
      } };
  };
  // A portal keeps viewport coordinates independent of modal transforms and table clipping.
  // The one exception is an explicitly opened value in a narrow holding
  // detail: keeping that readout in its card lets normal flow push the next
  // valuation card down instead of covering it with a viewport overlay.
  const inlineTarget = current?.expanded && typeof window !== 'undefined' && window.innerWidth <= 900
    ? current.anchor.closest<HTMLElement>('.hp-detail-cards article') : null;
  return { bind, tooltip: current && createPortal(<div ref={panel} id={id} role="tooltip"
    className={`hp-full-readout${inlineTarget ? ' hp-full-readout--inline' : ''}`} style={position}>
    {current.expanded ? current.exact : current.display}
    {current.exact && !current.expanded && <small> · 点击或按 Enter 查看原值</small>}
  </div>, inlineTarget ?? document.body) };
}
