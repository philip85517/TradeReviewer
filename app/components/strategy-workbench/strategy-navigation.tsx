'use client';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { NavigationIcon } from '../navigation-icon';
import './strategy-navigation.css';

const key = 'tradereview.strategy-workbench.v12.demo.nav';
let fallbackExpanded = false;
let useFallback = false;
const readNav = () => {
  if (useFallback) return fallbackExpanded;
  try { return localStorage.getItem(key) === 'expanded'; } catch { return fallbackExpanded; }
};
const writeNav = (expanded: boolean) => {
  fallbackExpanded = expanded;
  try { localStorage.setItem(key, expanded ? 'expanded' : 'collapsed'); useFallback = false; } catch { useFallback = true; }
  window.dispatchEvent(new Event('strategy-nav-change'));
};
const subscribeNav = (notify: () => void) => { window.addEventListener('storage', notify); window.addEventListener('strategy-nav-change', notify); return () => { window.removeEventListener('storage', notify); window.removeEventListener('strategy-nav-change', notify); }; };
const items = [
  ['首页', '/home', 'home'],
  ['交易库', '/?workspace=library', 'library'],
  ['分析', '/?workspace=insights', 'analysis'],
  ['数据', '/?workspace=data', 'data'],
  ['策略台', '/strategy', 'strategy'],
] as const;
const isNarrow = () => window.matchMedia?.('(max-width: 1023px)').matches ?? false;
const subscribeWidth = (notify: () => void) => { const media = window.matchMedia?.('(max-width: 1023px)'); if (!media) return () => {}; media.addEventListener('change', notify); return () => media.removeEventListener('change', notify); };
export type StrategySection = 'library' | 'experiments';
export function StrategyNavigation({ restoring, onNavigateRequest, strategySection, onStrategySectionChange }: { restoring?: boolean; onNavigateRequest?: (href: string) => boolean; strategySection?: StrategySection; onStrategySectionChange?: (section: StrategySection) => boolean | void }) {
  const preference = useSyncExternalStore(subscribeNav, readNav, () => false);
  const narrow = useSyncExternalStore(subscribeWidth, isNarrow, () => false);
  const hydrating = useSyncExternalStore(subscribeNav, () => false, () => true);
  const [drawer, setDrawer] = useState(false);
  const expanded = narrow ? drawer : preference;
  const changeExpanded = (open: boolean) => {
    if (narrow) setDrawer(open);
    // The drawer is temporary. Closing it must preserve the desktop rail.
    if (!narrow) writeNav(open);
  };
  useEffect(() => { if (!narrow) setDrawer(false); }, [narrow]);
  const toggle = useRef<HTMLButtonElement>(null);
  const rail = useRef<HTMLElement>(null);
  useEffect(() => { const root = toggle.current?.closest<HTMLElement>('.sw-root'); if (root && !hydrating) delete root.dataset.navInitial; }, [hydrating]);
  const close = () => { changeExpanded(false); toggle.current?.focus(); };
  useEffect(() => {
    if (!narrow || !expanded) return;
    const onKey = (event: KeyboardEvent) => {
      // A separate dialog owns its keyboard interaction while it is open.
      if ((event.target as Element | null)?.closest?.('[role="dialog"], dialog') || document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) return;
      if (event.key === 'Escape') { event.stopPropagation(); close(); return; }
      if (event.key !== 'Tab' || !rail.current) return;
      const controls = Array.from(rail.current.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)')).filter(element => !element.closest('[inert], [hidden], [aria-hidden="true"]'));
      if (!controls.length) return;
      const index = controls.indexOf(document.activeElement as HTMLElement);
      const next = event.shiftKey ? (index <= 0 ? controls.length - 1 : index - 1) : (index < 0 || index === controls.length - 1 ? 0 : index + 1);
      event.preventDefault();
      controls[next].focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [narrow, expanded]);
  useEffect(() => { if (!narrow || !expanded) return; const complete = () => close(); window.addEventListener('strategy-navigation-complete', complete); return () => window.removeEventListener('strategy-navigation-complete', complete); }, [narrow, expanded]);
  return <>{narrow && expanded && <button className="sw-nav-scrim" aria-label="关闭导航菜单" onClick={close}/>}<aside ref={rail} className={`sw-nav ${expanded ? 'expanded' : ''}`} aria-label="主导航">
    <div className="sw-nav-brand"><b>TR</b>{(expanded || hydrating) && <strong>策略台</strong>}</div>
    <nav>{items.map(([label, href, icon]) => <a key={label} href={href} aria-label={label} title={label} aria-current={label === '策略台' ? 'page' : undefined} onClick={event => { if (label === '策略台' && onStrategySectionChange) { event.preventDefault(); if (!expanded) { changeExpanded(true); } return; } if (onNavigateRequest && !onNavigateRequest(href)) event.preventDefault(); }}><NavigationIcon name={icon}/><span>{label}</span></a>)}</nav>{((expanded || hydrating) && (onStrategySectionChange || restoring)) && <nav className="sw-nav-sections" aria-busy={restoring} aria-label="策略台目录">{([['library', '策略库'], ['experiments', '我的实验']] as const).map(([section, label]) => <button key={section} disabled={restoring} type="button" aria-current={strategySection === section ? 'page' : undefined} onClick={() => { if (onStrategySectionChange?.(section) !== false && narrow) close(); }}>{label}</button>)}</nav>}
    <div className="sw-nav-bottom"><button ref={toggle} inert={hydrating} className="sw-nav-toggle" aria-label={expanded ? '收起导航' : '展开导航'} aria-expanded={expanded} onClick={() => { changeExpanded(!expanded); }}><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={expanded ? 'M10 3.3333 5.3333 8 10 12.6667' : 'M6 3.3333 10.6667 8 6 12.6667'}/></svg> {hydrating ? <><span className="nav-open-label">展开</span><span className="nav-close-label">收起</span></> : <span>{expanded ? '收起' : '展开'}</span>}</button><button disabled aria-label="设置，尚未开放" title="设置，尚未开放"><NavigationIcon name="settings"/><span>设置</span></button></div>
  </aside></>;
}
