'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createCatalog } from '../../lib/strategy-workbench/catalog';
import { createHttpCatalog } from '../../lib/strategy-workbench/http-catalog';
import { createHttpLedgerSource } from '../../lib/strategy-workbench/http-ledger';
import { readRemoteRunStatuses } from '../../lib/strategy-workbench/http-run-statuses';
import type { ExperimentSnapshot } from '../../lib/strategy-workbench/domain';
import { CatalogUI } from './catalog-ui';
import { RunWorkbench } from './run-workbench';
import { StrategyShell } from './strategy-shell';
import { CatalogLoading } from './catalog-loading';
import { restoreScroll } from './strategy-scroll';

const currentKey = 'tradereview.strategy-workbench.v12.current';
const screenKey = 'tradereview.strategy-workbench.v12.screen';
const stageKey = (id: string) => `tradereview.strategy-workbench.v12.stage.${id}`;
const savedStage = (id: string): 'observe' | 'result' => localStorage.getItem(stageKey(id)) === 'result' ? 'result' : 'observe';
export function StrategyApp({ catalogUrl }: { catalogUrl?: string } = {}) {
  return <SourceApp key={catalogUrl === undefined ? 'local' : `endpoint:${catalogUrl}`} catalogUrl={catalogUrl} />;
}
function SourceApp({ catalogUrl }: { catalogUrl?: string }) {
  const source = useRef<{ catalog: ReturnType<typeof createCatalog>; ledger?: ReturnType<typeof createHttpLedgerSource> } | null>(null);
  const alive = useRef(true);
  const intent = useRef(0);
  const [recovery, setRecovery] = useState<'loading' | 'error' | 'missing' | 'ready'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [, refreshCallbacks] = useState(0);
  const [screen, setScreen] = useState<'catalog' | 'run'>('catalog');
  const [section, setSection] = useState<'library' | 'experiments'>('experiments');
  const [initialStage, setInitialStage] = useState<'observe' | 'result'>('observe');
  const [experiment, setExperiment] = useState<ExperimentSnapshot | null>(null);
  const [hasSavedExperiment, setHasSavedExperiment] = useState(false);
  useLayoutEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    const version = ++intent.current;
    const valid = () => alive.current && intent.current === version;
    async function restore() {
      try {
        const id = localStorage.getItem(currentKey);
        const savedSection = sessionStorage.getItem('strategy-business-section') === 'library' ? 'library' : 'experiments';
        if (!source.current) {
          const catalog = catalogUrl === undefined ? createCatalog(localStorage) : createHttpCatalog(catalogUrl);
          const ledger = catalogUrl === undefined ? undefined : createHttpLedgerSource(catalogUrl);
          source.current = { catalog, ledger };
        }
        if (valid()) setHasSavedExperiment(!!id);
        // A saved catalog screen does not depend on resolving the previous run.
        // Resolve it only if the user chooses to return to the experiment.
        if (!id || localStorage.getItem(screenKey) === 'catalog') { if (valid()) { setSection(savedSection); setRecovery('ready'); } return; }
        const db = await source.current.catalog.read();
        const saved = db.experiments.find(item => item.id === id);
        if (!saved) {
          if (valid()) {
            setSection(savedSection);
            setRecovery(localStorage.getItem(screenKey) === 'catalog' ? 'ready' : 'missing');
          }
          return;
        }
        if (valid()) { setSection(savedSection); setExperiment(saved); setInitialStage(savedStage(saved.id)); setScreen(localStorage.getItem(screenKey) === 'catalog' ? 'catalog' : 'run'); setRecovery('ready'); }
      } catch { if (valid()) setRecovery('error'); }
    }
    void restore();
    return () => { if (intent.current === version) ++intent.current; };
  }, [attempt, catalogUrl]);
  const readRunStatuses = useCallback((signal: AbortSignal) => readRemoteRunStatuses(catalogUrl!, signal), [catalogUrl]);
  const version = intent.current;
  const valid = () => alive.current && intent.current === version;
  const open = (value: ExperimentSnapshot, stage?: 'observe' | 'result') => {
    if (!valid()) return;
    ++intent.current;
    const nextStage = stage ?? savedStage(value.id);
    setInitialStage(nextStage); localStorage.setItem(stageKey(value.id), nextStage); localStorage.setItem(currentKey, value.id); localStorage.setItem(screenKey, 'run'); setExperiment(value); setHasSavedExperiment(true); setScreen('run');
    if (stage) requestAnimationFrame(() => restoreScroll(0));
  };
  const catalog = (target: 'library' | 'experiments' = 'experiments') => {
    if (!valid()) return;
    ++intent.current; refreshCallbacks(value => value + 1); setSection(target); sessionStorage.setItem('strategy-business-section', target); localStorage.setItem(screenKey, 'catalog'); setScreen('catalog');
  };
  const back = async () => {
    if (!valid()) return;
    if (experiment) { open(experiment); return; }
    const id = localStorage.getItem(currentKey);
    if (!id) return;
    try { const saved = (await source.current!.catalog.read()).experiments.find(item => item.id === id); if (valid()) { if (saved) open(saved); else { ++intent.current; setRecovery('missing'); } } }
    catch { if (valid()) { ++intent.current; setRecovery('error'); } }
  };
  if (recovery === 'error' || recovery === 'missing') {
    const missing = recovery === 'missing';
    return <StrategyShell breadcrumb="策略台" strategySection="experiments">
      <div className="sw-content">
        <h1>策略台</h1>
        <div role="alert" className="catalog-error catalog-recovery">
          <p>{missing ? '当前列表里没有上次打开的实验。可以重试，或返回实验列表。' : '无法读取上次的实验，请重试。已有内容仍会保留。'}</p>
          <button type="button" onClick={() => { setRecovery('loading'); setAttempt(value => value + 1); }}>重试</button>
          {missing && <button type="button" onClick={() => { catalog(); setRecovery('ready'); }}>返回实验列表</button>}
        </div>
      </div>
    </StrategyShell>;
  }
  if (recovery === 'loading') return <StrategyShell restoring breadcrumb="策略台"><CatalogLoading initial /></StrategyShell>;
  if (screen === 'run' && experiment) return <RunWorkbench key={experiment.id} catalog={source.current!.catalog} ledgerSource={source.current!.ledger} experiment={experiment} onCatalog={() => catalog()} onSectionChange={catalog} initialStage={initialStage} onStageChange={stage => { if (valid()) localStorage.setItem(stageKey(experiment.id), stage); }} />;
  return <CatalogUI key={section} catalog={source.current!.catalog} externalRunStatus={catalogUrl === undefined ? undefined : true} readRunStatuses={catalogUrl === undefined ? undefined : readRunStatuses} onOpenExperiment={open} onBack={() => void back()} hasCurrentExperiment={!!experiment || hasSavedExperiment} initialSection={section} />;
}
