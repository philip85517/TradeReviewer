'use client';
import { useEffect, useRef, type ReactNode } from 'react';
import { StrategyNavigation, type StrategySection } from './strategy-navigation';
import './workbench.css';
type Props = { experimentId?: string; restoring?: boolean; breadcrumb: string; children: ReactNode; onNavigateRequest?: (href: string) => boolean; strategySection?: StrategySection; onStrategySectionChange?: (section: StrategySection) => boolean | void };
export function StrategyShell({ experimentId, restoring, breadcrumb, children, onNavigateRequest, strategySection, onStrategySectionChange }: Props) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const saveGeometry = () => {
      try {
        const host = root.current;
        const id = localStorage.getItem('tradereview.strategy-workbench.v12.current');
        const stage = localStorage.getItem(`tradereview.strategy-workbench.v12.stage.${id}`) === 'result' ? 'result' : 'observe';
        const ready = host?.querySelector(stage === 'result' ? '.sw-content > .sw-results:not(.sw-run-loading)' : '.sw-content > .sw-observe-heading');
        const heading = stage === 'result' ? ready?.querySelector('.sw-result-identity') : ready;
        const identity = stage === 'result' ? ready?.querySelector('.sw-experiment-identity') : ready?.parentElement?.querySelector('.sw-combos');
        if (!experimentId || id !== experimentId || !heading || !identity || localStorage.getItem('tradereview.strategy-workbench.v12.screen') === 'catalog') return;
        sessionStorage.setItem('strategy-run-geometry', JSON.stringify({ id, stage, width: innerWidth, nav: host?.querySelector('.sw-nav')?.classList.contains('expanded') ?? false, heading: heading.getBoundingClientRect().height, identity: identity.getBoundingClientRect().height }));
      } catch { /* Storage is optional. */ }
    };
    window.addEventListener('pagehide', saveGeometry);
    return () => window.removeEventListener('pagehide', saveGeometry);
  }, [experimentId]);
  return <div ref={root} className="sw-root" suppressHydrationWarning><script dangerouslySetInnerHTML={{ __html: `try{const root=document.currentScript.parentElement;if(sessionStorage.getItem('strategy-business-section')==='library')root.dataset.initialLibrary='';const id=localStorage.getItem('tradereview.strategy-workbench.v12.current');if(id&&localStorage.getItem('tradereview.strategy-workbench.v12.screen')!=='catalog'){root.dataset.initialRun='';if(localStorage.getItem('tradereview.strategy-workbench.v12.stage.'+id)==='result')root.dataset.initialResult=''}if(matchMedia('(min-width: 1024px)').matches&&localStorage.getItem('tradereview.strategy-workbench.v12.demo.nav')==='expanded')root.dataset.navInitial='expanded';const raw=sessionStorage.getItem('strategy-run-geometry');sessionStorage.removeItem('strategy-run-geometry');const g=JSON.parse(raw||'null');const stage=root.hasAttribute('data-initial-result')?'result':'observe';if(root.hasAttribute('data-initial-run')&&g&&g.id===id&&g.stage===stage&&g.width===innerWidth&&g.nav===root.hasAttribute('data-nav-initial')&&Number.isFinite(g.heading)&&Number.isFinite(g.identity)&&g.heading>=32&&g.heading<=1000&&g.identity>=38&&g.identity<=1000){root.style.setProperty('--sw-restored-heading',g.heading+'px');root.style.setProperty('--sw-restored-identity',g.identity+'px')}}catch{}` }}/><StrategyNavigation restoring={restoring} onNavigateRequest={onNavigateRequest} strategySection={strategySection} onStrategySectionChange={onStrategySectionChange}/><main className="sw-shell" data-strategy-scroll><header className="sw-top"><span className="sw-breadcrumb" title={breadcrumb} tabIndex={0}>{restoring ? <><span className="catalog-initial-crumb-experiments">策略台 / 我的实验</span><span className="catalog-initial-crumb-library">策略台 / 策略库</span><span className="catalog-initial-crumb-run">策略台</span></> : breadcrumb}</span></header>{children}</main></div>;
}
