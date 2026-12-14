'use client';
import { SelectPopover } from './select-popover';
import Decimal from 'decimal.js';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ExperimentSnapshot, NoCommonRange, ResultProjection } from '../../lib/strategy-workbench/domain';
import { createRunRepository, type Run } from '../../lib/strategy-workbench/run-repository';
import { createOperationGuard } from '../../lib/strategy-workbench/operation-guard';
import { isRunComplete, packageKey } from '../../lib/strategy-workbench/observe-display';
import { CapitalAmount, formatCapitalAmount } from './capital-amount';
import { commonResultDates, noCommonCsv, downloadResultCsv } from '../../lib/strategy-workbench/result-export';
import type { ProgressiveLedgerSource } from '../../lib/strategy-workbench/revealed-ledger';
import { frozenRuleEvidence } from '../../lib/strategy-workbench/observe-evidence';
import { comparisonSource } from '../../lib/strategy-workbench/provenance';
import { tradingDays } from '../../lib/strategy-workbench/repository';
import { expectedTradingDates } from '../../lib/market/calendar';
import { weeklyBars } from '../../lib/strategy-workbench/chart-period';
import { createCatalog, strategyKey, endFor, coverage, type Draft } from '../../lib/strategy-workbench/catalog';
import { packageLabel, biasLabels, sampleLabel, planSummary, displayEvent, interfaceLabel } from '../../lib/strategy-workbench/presentation';
import { Chart } from './chart';
import { userErrorMessage } from './user-error';
import { freezeSeenSources, seenSourceLabel } from '../../lib/strategy-workbench/seen-source-display';
import { ResultsView, type ResultsUiState } from './results';
import { restoreScroll } from './strategy-scroll';
import './workbench.css';
import { StrategyShell } from './strategy-shell';
import { MetricCard, metricExplanations, compactMetricAmount } from './metric-card';
import { detailAmount, detailPercent } from './metric-format';
const holdingAmount = (value: number | null, currency: string) => value !== null && value !== 0 && Math.abs(value) < 0.01 ? `${value < 0 ? '-' : ''}<0.01 ${currency || '币种未知'}` : detailAmount(value, currency);
const holdingWeight = (value: number | null, netAsset: number | null) => detailPercent(value !== null && netAsset !== null && netAsset !== 0 ? value / netAsset * 100 : null);
function trapFocus(event: KeyboardEvent, dialog: HTMLElement | null) {
  const items = Array.from(dialog?.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), input:not(:disabled), a[href], [tabindex="0"]') ?? []);
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1];
  if (event.shiftKey && (document.activeElement === first || !dialog?.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && (document.activeElement === last || !dialog?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
}
function latestAvailableDay(run: Run | null, combinationId: string): string | null {
  const status = run?.combinations.find(c => c.id === combinationId);
  return run && status ? [run.market, status.executionThrough, status.valuationThrough].sort()[0] : null;
}
function makeNoCommonRange(run:Run, projection:ResultProjection, ids:string[]):NoCommonRange {
  return {kind:'no-common',inspectionThrough:run.market,commonResult:null,selectedIds:ids,ranges:projection.combinations.map(c=>({id:c.id,days:c.bars.filter(b=>b.value!==null && b.day<=c.executionThrough && b.day<=c.valuationThrough && !run.combinations.find(x=>x.id===c.id)?.missingDays?.includes(b.day)).map(b=>b.day)}))};
}
type Props = {
  catalog?: ReturnType<typeof createCatalog>;
  experiment: ExperimentSnapshot;
  ledgerSource?: ProgressiveLedgerSource;
  onCatalog: () => void;
  onSectionChange?: (section: 'library' | 'experiments') => void;
  initialStage?: 'observe' | 'result';
  onStageChange?: (stage: 'observe' | 'result') => void;
};

function RunLoading({ experiment, result, onCatalog }: { experiment: ExperimentSnapshot; result: boolean; onCatalog: () => void }) {
  const bars = <div className="sw-loading-bars"><i /><i /><i /></div>;
  const cards = <div className={result ? 'sw-result-cards' : 'sw-cards'}>{Array.from({length: 4}, (_, i) => <div className="sw-loading-card" key={i}>{bars}</div>)}</div>;
  return <div className={`sw-run-loading${result ? ' sw-results' : ''}`} aria-busy="true">
    {result ? <>
      <header className="sw-result-identity"><div><h1>阶段结果</h1><div className="sw-result-mode-reserve"><p>{experiment.name}</p>{experiment.combinations.map(c => <p key={c.id} className="sw-result-reserved" aria-hidden="true">{experiment.name} · {c.strategy.name} v{c.strategy.version} · 摘要截至 0000-00-00（非共同区间收益） · 示例数据{experiment.dataVersion === 'mock-1' ? '' : ` · 数据版本 ${experiment.dataVersion}`}</p>)}</div></div><div className="sw-loading-result-date" aria-hidden="true">{bars}</div></header>
      <div className="sw-loading-identity-reserve" aria-hidden="true"><div className="sw-experiment-identity sw-loading-identity">{bars}</div><div className="sw-observe-identity-measure">{experiment.combinations.map(c => <div className="sw-experiment-identity" key={c.id}><span className="sw-experiment-status">运行已暂停</span><div><strong>{c.strategy.name} v{c.strategy.version}</strong><p>{experiment.name} · 独立本金 <CapitalAmount value={String(c.capital)} currency={c.currency} /> · {experiment.t0} {experiment.time} {experiment.timezone}</p></div><time>0000-00-00</time></div>)}</div></div>
      <div aria-hidden="true">{cards}</div>
      <div className="sw-result-status sw-loading-status" role="status"><span>正在读取实验…</span><div aria-hidden="true">{bars}</div></div>
      <div className="sw-result-columns" aria-hidden="true"><div className="sw-result-panel sw-loading-main">{bars}<div className="sw-loading-plot" /></div><aside className="sw-result-panel sw-loading-aside">{bars}</aside></div>
    </> : <>
      <div className="sw-heading sw-observe-heading"><div><h1>回测工作台</h1><p>{experiment.name} · 示例数据，不代表真实行情</p></div><div className="sw-actions"><button type="button" onClick={onCatalog}>实验列表</button></div><div className="sw-observe-heading-measure" aria-hidden="true"><h1>阶段结果</h1><div className="sw-result-mode-reserve">{experiment.combinations.map(c => <p key={c.id}>{experiment.name} · {c.strategy.name} v{c.strategy.version} · 摘要截至 0000-00-00（非共同区间收益） · 示例数据{experiment.dataVersion === 'mock-1' ? '' : ` · 数据版本 ${experiment.dataVersion}`}</p>)}</div></div></div>
      <div className="sw-combos sw-loading-combos" aria-hidden="true"><div className="sw-combo-controls">{experiment.combinations.slice(0, 2).map(c => <div className="sw-loading-combo" key={c.id}>{bars}</div>)}<div className="sw-loading-combo sw-loading-combo-small">{bars}</div></div><div className="sw-observe-identity-measure">{experiment.combinations.map(c => <div className="sw-experiment-identity" key={c.id}><span className="sw-experiment-status">运行已暂停</span><div><strong>{c.strategy.name} v{c.strategy.version}</strong><p>{experiment.name} · 独立本金 <CapitalAmount value={String(c.capital)} currency={c.currency} /> · {experiment.t0} {experiment.time} {experiment.timezone}</p></div><time>0000-00-00</time></div>)}</div></div>
      <div aria-hidden="true">{cards}</div>
      <div className="sw-status sw-loading-status sw-loading-observe-status" role="status">
        <span className="sw-loading-status-copy">正在读取实验…</span>
        <div aria-hidden="true" className="sw-loading-status-measure"><strong>运行已暂停</strong><label>正在查看<select disabled defaultValue="0000-00-00"><option>0000-00-00</option></select></label><span>行情已展开至 0000-00-00 · 组合执行至 0000-00-00</span></div>
        <button aria-hidden="true" tabIndex={-1} disabled className="sw-loading-status-measure">返回最新日期</button>
      </div>
      <div className="sw-stage" aria-hidden="true"><section className="sw-panel sw-main sw-loading-main">{bars}<div className="sw-loading-plot" /></section><aside className="sw-panel sw-inspect sw-loading-aside">{bars}</aside></div>
    </>}
  </div>;
}
export function RunWorkbench(props: Props) {
  const identity = useRef({ experiment: props.experiment, source: props.ledgerSource, catalog: props.catalog, key: 0 });
  if (identity.current.experiment !== props.experiment || identity.current.source !== props.ledgerSource || identity.current.catalog !== props.catalog) {
    identity.current = { experiment: props.experiment, source: props.ledgerSource, catalog: props.catalog, key: identity.current.key + 1 };
  }
  return <RunWorkbenchContext key={identity.current.key} {...props} />;
}
function RunWorkbenchContext({ catalog, experiment, ledgerSource, onCatalog, onSectionChange, initialStage = 'observe', onStageChange }: Props) {
  const catalogRepo = useMemo(() => catalog ?? createCatalog(window.localStorage), [catalog]);
  const calendar = useMemo(() => {
    const start = new Date(`${tradingDays[0]}T00:00:00Z`); start.setUTCDate(start.getUTCDate() - 7);
    const end = new Date(`${tradingDays[tradingDays.length - 1]}T00:00:00Z`); end.setUTCDate(end.getUTCDate() + 7);
    return expectedTradingDates('CN-SH', start.toISOString().slice(0, 10), end.toISOString().slice(0, 10));
  }, []);
  const repo = useMemo(() => createRunRepository(window.localStorage, experiment, undefined, { ledgerSource }), [experiment, ledgerSource]);
  const current = useRef<Run | null>(null);
  const operation = useMemo(() => createOperationGuard(), []);
  const revealToken = useRef(0);
  const lifecycle = useRef(0);
  const replayIntent = useRef(0);
  const pendingAdvance = useRef<Promise<{ error: unknown } | null> | null>(null);
  const metricIntent = useRef<AbortController | null>(null);
  const activeCombination = useRef('');
  const viewIntent = useRef(0);
  const viewQueue = useRef<Promise<void>>(Promise.resolve());
  const pendingReread = useRef<Promise<Run | null> | null>(null);
  const pendingResult = useRef<Promise<Run | null> | null>(null);
  const ranges = useRef<Record<string, Record<string, {from:number;to:number}>>>({});
  const rangeTimer = useRef<number | null>(null);
  const pendingRanges = useRef<typeof ranges.current>({});
  const rangeSession = useRef(0);
  const initialRangeActive = useRef(initialStage !== 'result');
  const rangeActive = useRef(initialRangeActive.current);
  const endRangeSession = useCallback(() => {
    rangeActive.current = false;
    rangeSession.current++;
    pendingRanges.current = {};
    if (rangeTimer.current !== null) window.clearTimeout(rangeTimer.current);
    rangeTimer.current = null;
  }, []);
  const startRangeSession = useCallback(() => { rangeSession.current++; rangeActive.current = true; }, []);
  const [initialRanges, setInitialRanges] = useState<Record<string, {from:number;to:number}>>({});
  const [ready, setReady] = useState(false);
  const [packageId, setPackageId] = useState<string | null>(null);
  const overlayTrigger = useRef<HTMLButtonElement | null>(null);
  const overlayBack = useRef<HTMLButtonElement | null>(null);
  const overlayDialog = useRef<HTMLDivElement | null>(null);
  const confirmDialog = useRef<HTMLDivElement | null>(null);
  const runError = useRef<HTMLParagraphElement | null>(null);
  const confirmTrigger = useRef<HTMLButtonElement | null>(null);
  const packageTriggers = useRef<Record<string, HTMLButtonElement | null>>({});
  const lastPackageId = useRef<string | null>(null);
  const wasPackage = useRef(false);
  const overlayBody = useRef<HTMLDivElement | null>(null);
  const lockedScroll = useRef(0);
  const [run, setRun] = useState<Run | null>(null);
  const [sourceExperiments, setSourceExperiments] = useState<ExperimentSnapshot[]>([]);
  const [combinationId, setCombinationId] = useState(experiment.combinations[0].id);
  activeCombination.current = combinationId;
  const [playing, setPlaying] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rereading, setRereading] = useState(false);
  const [viewPending, setViewPending] = useState(false);
  const viewPendingRef = useRef(false);
  const viewSequence = useRef(0);
  const [speed, setSpeed] = useState(1);
  const [assetId, setAssetId] = useState<string>('');
  const [mode, setMode] = useState<'value' | 'candle'>('value');
  const [period, setPeriod] = useState<'day' | 'week'>('day');
  const [tab, setTab] = useState('概览');
  const [results, setResults] = useState(false);
  const resetObserveScroll = useRef(false);
  useLayoutEffect(() => {
    if (!results && resetObserveScroll.current) {
      resetObserveScroll.current = false;
      restoreScroll(0);
    }
  }, [results]);
  const [restoreResultPosition, setRestoreResultPosition] = useState(false);
  const [noCommon, setNoCommon] = useState(false);
  const [resultUi, setResultUi] = useState<ResultsUiState>();
  const compareSource = useRef('');
  const compareRequest = useRef(0);
  const selectionIntent = useRef(0);
  const selectionQueue = useRef<Promise<void>>(Promise.resolve());
  const pendingRangeUpdates = useRef(0);
  const dateQueue = useRef<Promise<void>>(Promise.resolve());
  const pendingComparisons = useRef(new Set<Promise<Run | null>>());
  const [overlay, setOverlay] = useState(false);
  const [more, setMore] = useState(false);
  const moreRegion = useRef<HTMLDivElement | null>(null);
  const moreTrigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!more) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !moreRegion.current?.contains(event.target)) {
        if (event.target instanceof Element && !event.target.closest('button, a, input, select, textarea, [tabindex], [contenteditable="true"]')) event.preventDefault();
        setMore(false);
        moreTrigger.current?.focus({ preventScroll: true });
      }
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMore(false);
        moreTrigger.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', key); };
  }, [more]);
  const [target, setTarget] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [rangeError, setRangeError] = useState(false);
  const [error, setErrorState] = useState('');
  const errorRevision = useRef(0);
  const errorPublication = useRef(0);
  const setError = useCallback((message: string) => { errorRevision.current++; if (message) errorPublication.current++; setErrorState(message); }, []);
  useEffect(() => { if (error && !results) runError.current?.scrollIntoView?.({ block: 'nearest' }); }, [error, results]);
  const resultErrorFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => { if (error && results && !noCommon) resultErrorFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }, [error, results, noCommon]);
  const [notice, setNotice] = useState('');
  const [selectedEventId, setSelectedEventId] = useState<string | undefined>();
  const loadToken = useRef(0);
  useLayoutEffect(() => {
    rangeActive.current = initialRangeActive.current;
    return () => { metricIntent.current?.abort(); loadToken.current++; lifecycle.current++; replayIntent.current++; viewIntent.current++; revealToken.current++; operation.cancel(); endRangeSession(); };
  }, [operation, endRangeSession]);
  const apply = useCallback((value: Run) => { if (current.current && value.revision < current.current.revision) return; current.current = value; setRun(value); }, []);
  const pause = useCallback(() => { replayIntent.current++; revealToken.current++; operation.cancel(); setPlaying(false); setRevealing(false); }, [operation]);
  const pausePlayback = () => {
    if (!ledgerSource || !pendingAdvance.current) return pause();
    // The current day may already have committed. Stop scheduling days but keep
    // its response, so the paused view and the next read use the same cutoff.
    revealToken.current++;
    setPlaying(false);
    setRevealing(false);
  };
  const leave = useCallback(() => { metricIntent.current?.abort(); lifecycle.current++; viewIntent.current++; loadToken.current++; endRangeSession(); pause(); }, [pause, endRangeSession]);
  const loadRun = useCallback(() => {
    const token = ++loadToken.current;
    setReady(false);
    setError('');
    repo.get().then(async value => {
    if (token !== loadToken.current) return;
    const catalog = await catalogRepo.read();
    if (token !== loadToken.current) return;
    setSourceExperiments(catalog.experiments);
    let savedResultUi: ResultsUiState | undefined;
    const raw = localStorage.getItem(`tradereview.strategy-workbench.v12.view.${experiment.id}`);
    if (raw) { try { const saved = JSON.parse(raw); if (experiment.combinations.some(c => c.id === saved.combinationId)) setCombinationId(saved.combinationId); if (typeof saved.assetId === 'string') setAssetId(saved.assetId); if (saved.mode === 'value' || saved.mode === 'candle') setMode(saved.mode); if (saved.period === 'day' || saved.period === 'week') setPeriod(saved.period); if (saved.tab) setTab(saved.tab); ranges.current = saved.ranges ?? {}; setInitialRanges(ranges.current[saved.combinationId] ?? {}); if (saved.resultUi) { savedResultUi = saved.resultUi; setResultUi(saved.resultUi); } } catch { /* Ignore corrupt UI preferences. */ } }
      // The directory opens a failed run to explain the failure. A previously
      // viewed, healthy combination would hide both the cause and the retry.
      const failed = value.combinations.find(c => !c.valid);
      if (failed && initialStage === 'observe') {
        setCombinationId(failed.id);
        setInitialRanges(ranges.current[failed.id] ?? {});
      }
      if (initialStage === 'result') {
        const projected = repo.project(value, value.market);
        const ids = savedResultUi?.mode === 'compare' ? savedResultUi.selectedIds ?? projected.combinations.filter(c => c.valid).map(c => c.id) : projected.combinations.filter(c => c.valid).map(c => c.id);
        const end = commonResultDates(projected, ids).at(-1);
        if (!end) { if (ids.length) { value=await repo.markNoCommon(makeNoCommonRange(value,projected,ids)); if (token !== loadToken.current) return; } setNoCommon(true); setResults(true); }
        else { if (!value.result || !commonResultDates(projected, ids).includes(value.result)) { value = await repo.selectResult(end, value.revision, ids); if (token !== loadToken.current) return; } setResults(true); }
      }
      if (token === loadToken.current) apply(value);
    }).catch(() => { if (token === loadToken.current) setError('实验读取失败，请重新读取或返回实验列表。'); }).finally(() => { if (token === loadToken.current) setReady(true); });
  }, [repo, apply, experiment, initialStage, catalogRepo]);
  useEffect(() => { let active = true; void Promise.resolve().then(() => { if (active) loadRun(); }); return () => { active = false; loadToken.current++; }; }, [loadRun]);
  useEffect(() => { if (!ready || !run) return; localStorage.setItem(`tradereview.strategy-workbench.v12.view.${experiment.id}`, JSON.stringify({combinationId,assetId,mode,period,tab,ranges:ranges.current,resultUi})); }, [ready,run,experiment.id,combinationId,assetId,mode,period,tab,resultUi]);
  useLayoutEffect(() => {
    if (!overlay) { wasPackage.current = false; return; }
    if (packageId) { if (overlayBody.current) overlayBody.current.scrollTop = 0; overlayBack.current?.focus({ preventScroll: true }); }
    else if (wasPackage.current && lastPackageId.current) {
      if (overlayBody.current) overlayBody.current.scrollTop = lockedScroll.current;
      packageTriggers.current[lastPackageId.current]?.focus({ preventScroll: true });
    } else overlayBack.current?.focus({ preventScroll: true });
    wasPackage.current = !!packageId;
    const key = (e: KeyboardEvent) => {
      const trigger = overlayDialog.current?.querySelector<HTMLElement>('[aria-haspopup="dialog"][aria-expanded="true"][aria-controls]');
      const popup = trigger ? document.getElementById(trigger.getAttribute('aria-controls')!) : null;
      if (popup) {
        if (e.key === 'Tab' && document.activeElement === popup) {
          const buttons = popup.querySelectorAll<HTMLElement>('button:not(:disabled)');
          const target = e.shiftKey ? buttons[buttons.length - 1] : buttons[0];
          if (target) { e.preventDefault(); target.focus(); }
        } else if (e.key === 'Tab') trapFocus(e, popup);
        return;
      }
      if (e.key === 'Tab') trapFocus(e, overlayDialog.current);
      if (e.key === 'Escape') { if (packageId) setPackageId(null); else { setOverlay(false); overlayTrigger.current?.focus(); } }
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [overlay, packageId]);
  useLayoutEffect(() => {
    if (results || tab !== '调仓记录' || !selectedEventId) return;
    const target = document.getElementById(`observe-event-${selectedEventId}`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'end' });
  }, [results, tab, selectedEventId]);
  useEffect(() => {
    if (!confirm) return;
    confirmDialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const key = (event: KeyboardEvent) => { if (event.key === 'Tab') trapFocus(event, confirmDialog.current); if (event.key === 'Escape') { setConfirm(false); confirmTrigger.current?.focus(); } };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [confirm]);
  useEffect(() => () => { revealToken.current++; operation.cancel(); if (rangeTimer.current !== null) window.clearTimeout(rangeTimer.current); }, [operation]);
  const reread = useCallback(async () => {
    const signal = operation.start();
    if (!signal) return;
    const life = lifecycle.current, intent = viewIntent.current, errorOwner = errorRevision.current;
    let finishRead!: (value: Run | null) => void;
    const read = new Promise<Run | null>(resolve => { finishRead = resolve; });
    pendingReread.current = read;
    let readResult: Run | null = null;
    setBusy(true); setRereading(true);
    try {
      const value = await repo.get();
      readResult = value;
      if (life === lifecycle.current) {
        apply(value);
        if (errorOwner === errorRevision.current) setError('');
      }
    } catch (e) {
      if (life === lifecycle.current && intent === viewIntent.current) setError(userErrorMessage(e, '读取失败，请重试。'));
    } finally {
      finishRead(readResult);
      if (pendingReread.current === read) pendingReread.current = null;
      operation.finish(signal);
      setBusy(false); setRereading(false);
    }
  }, [repo, apply, operation]);
  useEffect(() => {
    const focus = (event: Event) => {
      if ((event.target as HTMLElement)?.matches('input,select,textarea,[contenteditable=true]'))
        pause();
    };
    window.addEventListener('blur', pause);
    document.addEventListener('focusin', focus);
    document.addEventListener('compositionstart', focus);
    return () => { window.removeEventListener('blur', pause); document.removeEventListener('focusin', focus); document.removeEventListener('compositionstart', focus); };
  }, [pause]);
  const advance = useCallback(async (action: 'advance' | 'reveal' = 'advance') => {
    const snapshot = current.current;
    const cutoff = latestAvailableDay(snapshot, activeCombination.current);
    if (!snapshot || cutoff === null || viewPendingRef.current || snapshot.view !== cutoff) return false;
    const signal = operation.start();
    if (!signal) return false;
    const life = lifecycle.current, intent = replayIntent.current;
    let settle!: (result: { error: unknown } | null) => void;
    let failure: { error: unknown } | null = null;
    const pending = new Promise<{ error: unknown } | null>(resolve => { settle = resolve; });
    pendingAdvance.current = pending;
    setBusy(true);
    try {
      const value = await repo.advance(snapshot.revision, action, signal);
      if (life !== lifecycle.current) return false;
      apply(value);
      if (intent !== replayIntent.current) return false;
      setError('');
      return true;
    }
    catch (e) {
      if (!(e instanceof Error && e.message === '已暂停') && !(typeof e === 'object' && e !== null && 'name' in e && e.name === 'AbortError')) failure = { error: e };
      if (life === lifecycle.current && intent === replayIntent.current) {
        pause();
        if (!(e instanceof Error && e.message === '已暂停'))
          setError(userErrorMessage(e, '推进失败，请重试。'));
      }
      return false;
    }
    finally {
      operation.finish(signal);
      if (life === lifecycle.current) setBusy(false);
      if (pendingAdvance.current === pending) pendingAdvance.current = null;
      settle(failure);
    }
  }, [repo, apply, pause, operation]);
  useEffect(() => {
    if (!playing || busy || !run)
      return;
    const life = lifecycle.current, intent = replayIntent.current;
    const timer = window.setTimeout(() => { if (life !== lifecycle.current || intent !== replayIntent.current) return; if (run.market >= experiment.actualEnd) pause(); else void advance(); }, run.market >= experiment.actualEnd ? 0 : 1000 / speed);
    return () => window.clearTimeout(timer);
  }, [playing, busy, run, speed, advance, pause, experiment.actualEnd]);
  const view = (day: string, id = combinationId): Promise<boolean> => {
    metricIntent.current?.abort();
    pause();
    const sequence = ++viewSequence.current;
    viewPendingRef.current = true; setViewPending(true);
    const life = lifecycle.current, intent = ++viewIntent.current, overlappingRead = pendingReread.current, overlappingResult = pendingResult.current, overlappingComparisons = [...pendingComparisons.current], comparisonGeneration = compareRequest.current, errorOwner = errorPublication.current;
    const result = viewQueue.current.then(async () => {
      await selectionQueue.current;
      if (life !== lifecycle.current || intent !== viewIntent.current || !current.current) return false;
      try {
        const revision = current.current.revision;
        let value: Run;
        try {
          value = await repo.lookback(day, revision, id);
        } catch (e) {
          if (!(e instanceof Error && e.message === '版本冲突，请重新读取')) throw e;
          if (overlappingRead || overlappingResult) {
            const recovered = await (overlappingRead ?? overlappingResult)!;
            if (life !== lifecycle.current || intent !== viewIntent.current) return false;
            if (!recovered || recovered.revision <= revision || current.current?.revision !== recovered.revision || (!overlappingRead && recovered.revision !== revision + 1)) throw e;
            value = await repo.lookback(day, recovered.revision, id);
          } else {
            if (!overlappingComparisons.length) throw e;
            const committed = await Promise.all(overlappingComparisons);
            if (life !== lifecycle.current || intent !== viewIntent.current) return false;
            if (compareRequest.current !== comparisonGeneration || committed.some(item => !item)) throw e;
            const revisions = committed.map(item => item!.revision).filter(number => number > revision).sort((a,b) => a-b);
            if (!revisions.length || revisions.some((number,index) => number !== revision + index + 1) || current.current?.revision !== revisions[revisions.length - 1]) throw e;
            value = await repo.lookback(day, revisions[revisions.length - 1], id);
          }
        }
        if (life !== lifecycle.current) return false;
        if (intent !== viewIntent.current) {
          if (!current.current || value.revision >= current.current.revision) current.current = value;
          return false;
        }
        apply(value);
        if (errorOwner === errorPublication.current) setError('');
        return true;
      } catch (e) {
        if (life === lifecycle.current && intent === viewIntent.current && errorOwner === errorPublication.current)
          setError(userErrorMessage(e, '回看失败，请重试。'));
        return false;
      }
    });
    const settled = result.finally(() => {
      if (sequence === viewSequence.current) { viewPendingRef.current = false; if (life === lifecycle.current) setViewPending(false); }
    });
    viewQueue.current = settled.then(() => undefined);
    return settled;
  };
  const openMetric = async (signal: AbortSignal) => {
    metricIntent.current?.abort();
    const controller = new AbortController(); metricIntent.current = controller;
    const combined = AbortSignal.any([signal, controller.signal]);
    const captured = current.current, id = combinationId, life = lifecycle.current, intent = viewIntent.current;
    const pending = pendingAdvance.current;
    pause();
    if (!captured) return false;
    if (pending) {
      try {
        const value = await repo.lookback(captured.view, captured.revision, id, combined);
        if (life !== lifecycle.current || intent !== viewIntent.current || activeCombination.current !== id || combined.aborted) return false;
        apply(value);
      } catch (e) {
        if (!combined.aborted && life === lifecycle.current && intent === viewIntent.current) setError(userErrorMessage(e, '回看失败，请重试。'));
        return false;
      }
      const failure = await pending;
      if (failure) {
        if (!combined.aborted && life === lifecycle.current && intent === viewIntent.current && activeCombination.current === id)
          setError(userErrorMessage(failure.error, '推进失败，请重试。'));
        return false;
      }
    }
    return !combined.aborted && life === lifecycle.current && intent === viewIntent.current && activeCombination.current === id && current.current?.view === captured.view;
  };
  const reveal = async () => {
    const cutoff = latestAvailableDay(current.current, activeCombination.current);
    if (viewPendingRef.current || cutoff === null || current.current?.view !== cutoff) { setConfirm(false); return; }
    setConfirm(false);
    confirmTrigger.current?.focus();
    const token = ++revealToken.current;
    setRevealing(true);
    while (current.current && current.current.market < target && token === revealToken.current) {
      if (!await advance('reveal'))
        break;
      await new Promise(resolve => window.setTimeout(resolve, 150));
    }
    if (token === revealToken.current) setRevealing(false);
  };
  const openResults = async (restore = false) => {
    const life = lifecycle.current, intent = ++viewIntent.current, errorOwner = errorRevision.current;
    pause();
    if (!current.current) return;
    let finishResult!: (value: Run | null) => void;
    const pending = new Promise<Run | null>(resolve => { finishResult = resolve; });
    pendingResult.current = pending;
    let committed: Run | null = null;
    try {
      const projected = repo.project(current.current, current.current.market);
      const ids = restore && resultUi?.mode === 'compare' ? resultUi.selectedIds ?? projected.combinations.filter(c => c.valid).map(c => c.id) : projected.combinations.filter(c => c.valid).map(c => c.id);
      const end = commonResultDates(projected, ids).at(-1);
      if (!end) {
        if (ids.length) committed = await repo.markNoCommon(makeNoCommonRange(current.current, projected, ids));
      } else if (!restore || !current.current.result || !commonResultDates(projected, ids).includes(current.current.result)) {
        committed = await repo.selectResult(end, current.current.revision, ids);
      }
      if (life !== lifecycle.current) return;
      if (committed) {
        if (intent === viewIntent.current) apply(committed);
        else if (!current.current || committed.revision >= current.current.revision) current.current = committed;
      }
      if (intent !== viewIntent.current) return;
      endRangeSession();
      setRestoreResultPosition(restore);
      if (!restore) restoreScroll(0);
      setNoCommon(!end);
      setResults(true);
      onStageChange?.('result');
    } catch (e) {
      if (life === lifecycle.current && intent === viewIntent.current && errorOwner === errorRevision.current)
        setError(userErrorMessage(e, '结果读取失败，请重试。'));
    } finally {
      finishResult(life === lifecycle.current ? committed : null);
      if (pendingResult.current === pending) pendingResult.current = null;
    }
  };
  const derive = async (ids: string[]) => {
    viewIntent.current++;
    pause();
    if (!current.current)
      return;
    const life = lifecycle.current;
    try {
      const db = await catalogRepo.read();
      if (life !== lifecycle.current) return;
      const chosen = experiment.combinations.filter(c => ids.includes(c.id));
      const duration = experiment.duration ?? ['1周','1个月','3个月','半年','1年'].find(value => endFor(experiment.t0,value) === experiment.nominalEnd);
      if (!duration) throw new Error('原实验期限无法确定，无法安全派生');
      if (noCommon) {
        const value = await repo.markNoCommon(noCommonRange(ids));
        if (life !== lifecycle.current) return;
        apply(value);
      } else if (results && resultUi?.mode === 'compare') {
        const source = comparisonSource(current.current.result ?? current.current.view, resultUi.selectedIds, current.current.combinations.filter(c => c.valid).map(c => c.id));
        const value = await repo.markSeen('compare', source, current.current.result ?? current.current.view, current.current.revision);
        if (life !== lifecycle.current) return;
        apply(value);
      }
      const draft: Draft = { id: crypto.randomUUID(), submissionKey: crypto.randomUUID(), name: `${experiment.name} · 派生`, sourceExperimentId: experiment.id, sourceCombinationIds: chosen.map(c => c.id), step: 1, date: experiment.t0, time: experiment.time, timezone: experiment.timezone, market: experiment.market, universe: experiment.universe, duration, selected: chosen.map(c => strategyKey(c.strategy)), funds: Object.fromEntries(chosen.map(c => [strategyKey(c.strategy), { capital: String(c.capital), currency: c.currency, feePercent: String(c.feePercent), slippagePercent: String(c.slippagePercent), shareRule: c.shareRule }])), partial: experiment.partial ?? coverage(experiment.t0, duration).incomplete, acceptedCoverage: Object.fromEntries(chosen.filter(c => c.coverageBias).map(c => [strategyKey(c.strategy), c.coverageBias!.remaining])), sourceCoverageBias: [...(experiment.sourceCoverageBias ?? []), ...chosen.flatMap(c => c.coverageBias ? [c.coverageBias] : [])], seenSources: freezeSeenSources(current.current.seenSources, [experiment, ...db.experiments]) };
      await catalogRepo.saveDraft(draft, db.revision);
      if (life !== lifecycle.current) return;
      onCatalog();
    } catch (e) {
      if (life === lifecycle.current) throw e;
    }
  };
  if (!run || !ready)
    return <StrategyShell experimentId={experiment.id} strategySection="experiments" onStrategySectionChange={section => { leave(); onSectionChange?.(section); }} breadcrumb={`策略台 / 我的实验 / ${experiment.name}${initialStage === 'result' ? ' / 结果' : ''}`}><div className="sw-content">
      {!ready ? <RunLoading experiment={experiment} result={initialStage === 'result'} onCatalog={() => { leave(); onCatalog(); }} /> : <><h1>{initialStage === 'result' ? '阶段结果' : '回测工作台'}</h1><p>{experiment.name}</p><p role="alert">{error}</p><button onClick={loadRun}>重新读取</button> <button onClick={() => { leave(); onCatalog(); }}>实验列表</button></>}
    </div></StrategyShell>;
  const runProgress = isRunComplete(run.market, experiment.actualEnd, run.combinations) ? '已完成' : run.market === experiment.t0 ? '未开始' : '运行已暂停';
  const chartSession = rangeSession.current;
  const configuration = experiment.combinations.find(c => c.id === combinationId) ?? experiment.combinations[0];
  const status = run.combinations.find(c => c.id === configuration.id)!;
  const cutoff = latestAvailableDay(run, combinationId);
  const limit = cutoff ?? run.market;
  const historyBlocked = viewPending || cutoff === null || run.view !== cutoff;
  const canReturnLatest = !viewPending && cutoff !== null && run.view !== cutoff;
  const projection = repo.project(run, results ? noCommon ? run.market : run.result ?? limit : run.view);
  const item = projection.combinations.find(c => c.id === configuration.id)!;
  const selectedAsset = item.assetSeries?.find(a => a.id === assetId) ?? item.assetSeries?.[0];
  const seen = run.seenSources.filter(s => s.through > run.view);
  const bias = <>{[...(experiment.sourceCoverageBias ?? []), ...experiment.combinations.flatMap(c => c.coverageBias ? [c.coverageBias] : [])].map((raw, i) => { const b = biasLabels(raw); return <p key={i} className="sw-warning">覆盖偏差（示例数据）：剩余 {b.remaining.join('、')}；缺失 {b.missing.join('、')}；{b.packageName} / {b.capability} / {b.start} 至 {b.end}。历史可知：{b.historical}；证券池：{b.universe}；交易模型：{b.trading}。</p>; })}</>;
  const noCommonRange = (ids:string[]) => makeNoCommonRange(run,projection,ids);
  const changeSelection = (state: ResultsUiState) => {
    setResultUi(state);
    compareRequest.current++;
    compareSource.current = '';
    const ids = state.selectedIds ?? repo.project(current.current!, current.current!.market).combinations.filter(c => c.valid).map(c => c.id);
    const request = ++selectionIntent.current, life = lifecycle.current;
    const projected = repo.project(current.current!, current.current!.market);
    const end = commonResultDates(projected, ids).at(-1);
    if (!end) setNoCommon(true);
    const pendingDate = dateQueue.current;
    pendingRangeUpdates.current++;
    selectionQueue.current = selectionQueue.current.then(async () => {
      await pendingDate;
      if (life !== lifecycle.current || request !== selectionIntent.current || !current.current) return;
      try {
        const latest = repo.project(current.current, current.current.market);
        const dates = commonResultDates(latest, ids);
        const latestEnd = current.current.result && dates.includes(current.current.result) ? current.current.result : dates.at(-1);
        let value = latestEnd && current.current.result !== latestEnd
          ? await repo.selectResult(latestEnd, current.current.revision, ids)
          : !latestEnd && ids.length ? await repo.markNoCommon(makeNoCommonRange(current.current, latest, ids)) : null;
        if (value && life === lifecycle.current && (!current.current || value.revision >= current.current.revision)) current.current = value;
        if (latestEnd && life === lifecycle.current && request === selectionIntent.current) {
          const base = value ?? current.current;
          const source = comparisonSource(latestEnd, ids, latest.combinations.filter(c => c.valid).map(c => c.id));
          if (source) {
            value = await repo.markSeen('compare', source, latestEnd, base.revision);
            if (life === lifecycle.current && request === selectionIntent.current) compareSource.current = source;
          }
        }
        if (life !== lifecycle.current) return;
        if (value && (!current.current || value.revision >= current.current.revision)) current.current = value;
        if (request !== selectionIntent.current) return;
        if (value) apply(value);
        setNoCommon(!latestEnd);
      } catch (e) {
        if (life === lifecycle.current && request === selectionIntent.current) setError(userErrorMessage(e, '比较范围保存失败，请重试。'));
      }
    }).finally(() => { pendingRangeUpdates.current--; });
  };
  if (results && noCommon) {
    const selected = resultUi?.selectedIds ?? projection.combinations.filter(c=>c.valid).map(c=>c.id);
    const record = (ids:string[]) => changeSelection({mode:'compare',combinationId:ids[0] ?? '',highlighted:ids,selectedIds:ids,filter:'',scrollY:window.scrollY});
    const range = noCommonRange(selected);
    return <StrategyShell experimentId={experiment.id} strategySection="experiments" onStrategySectionChange={section => { leave(); onSectionChange?.(section); }} breadcrumb={`策略台 / 我的实验 / ${experiment.name} / 比较`}><div className="sw-content"><section className="sw-results" aria-label="组合比较">
      <header className="sw-result-identity"><div><h1>组合对比</h1><p>{experiment.name} · 检查至 {run.market} · 示例数据</p></div><button onClick={()=>{selectionIntent.current++;startRangeSession();setResults(false);setNoCommon(false);onStageChange?.('observe');}}>返回观察</button></header>
      {error && <p role="alert">{error}</p>}
      <div className="sw-result-status sw-compare-status"><div><strong>无共同有效区间</strong><p>没有共同有效估值日期，无法计算共同收益、排名或归一曲线。检查上限 {run.market}。</p></div><div><button onClick={()=>downloadResultCsv(noCommonCsv(experiment,range),`${experiment.name}-比较.csv`)}>导出 CSV</button> <button disabled={!selected.length} onClick={()=>void derive(selected).catch(()=>setError('派生草稿保存失败，请重试。'))}>基于此配置新建实验</button></div></div>
      <div className="sw-result-columns"><div className="sw-result-panel sw-main-chart"><div className="sw-chart-heading"><div><h3>共同区间净值</h3><p>共同区间：无</p></div></div><div className="sw-chart-empty">没有共同有效估值日期，无法绘制比较曲线</div></div></div>
      <div className="sw-result-panel sw-result-table"><h3>比较明细</h3><p>各组合保留自己的可用日期；无共同区间，不参与排名。</p><table><thead><tr><th>组合</th><th>本金</th><th>费用 / 滑点</th><th>共同收益</th><th>可用日期 / 状态</th><th>选择比较</th></tr></thead><tbody>
      {projection.combinations.map(c=>{const config=experiment.combinations.find(x=>x.id===c.id)!;const dates=range.ranges.find(x=>x.id===c.id)?.days ?? [];const missing=[...new Set([...(run.combinations.find(x=>x.id===c.id)?.missingDays ?? []), ...c.bars.filter(b=>b.value===null && b.day<=projection.resultThrough && b.day<=c.executionThrough && b.day<=c.valuationThrough).map(b=>b.day)])].sort();return <tr key={c.id}><td>{config.strategy.name} · {config.strategy.version}</td><td style={{textAlign:'right'}}><CapitalAmount value={String(config.capital)} currency={config.currency} /></td><td>{config.feePercent}% / {config.slippagePercent}%</td><td>—</td><td><span className="sw-compare-range">可用：{dates.length ? dates.map((day, i)=><span key={day}>{i > 0 ? '、' : ''}{day}</span>) : '无'}</span><span className="sw-compare-range">缺失：{missing.length ? missing.map((day, i)=><span key={day}>{i > 0 ? '、' : ''}{day}</span>) : '无'}</span><span className="sw-compare-range"><span>执行至 {c.executionThrough}</span>；<span>估值至 {c.valuationThrough}</span>{c.invalidReason ? `；${c.invalidReason}` : ''}</span></td><td><label className="sw-compare-check"><input aria-label={`选择比较 ${config.strategy.name}`} type="checkbox" checked={selected.includes(c.id)} disabled={!c.valid} onChange={e=>record(e.target.checked ? [...selected,c.id] : selected.filter(id=>id!==c.id))}/></label></td></tr>;})}
      </tbody></table></div><p>新草稿保留来源与已看记录，原实验不变。</p></section></div></StrategyShell>;
  }
  if (results)
    return <StrategyShell experimentId={experiment.id} strategySection="experiments" onStrategySectionChange={section => { leave(); onSectionChange?.(section); }} breadcrumb={`策略台 / 我的实验 / ${experiment.name} / 结果`}><div className="sw-content">{error && <div role="alert" className="sw-result-error"><span>{error}</span><button type="button" aria-label="关闭错误提示" onClick={() => { const target = resultErrorFocus.current; setError(''); if (target?.isConnected && target !== document.body) target.focus({ preventScroll: true }); else document.getElementById('result-observe')?.focus({ preventScroll: true }); }}>关闭</button></div>}<ResultsView observation={{day: run.view, combinationId}} coverageNotice={bias} runStatus={runProgress} experiment={experiment} projection={projection} initialUiState={resultUi} restorePosition={restoreResultPosition} onUiStateChange={state => {
      const validIds = projection.combinations.filter(c => c.valid).map(c => c.id);
      const ids = state.selectedIds ?? validIds;
      if (state.mode === 'compare' && JSON.stringify(ids) !== JSON.stringify(resultUi?.selectedIds ?? validIds)) {
        // A change that keeps the result date is an ordinary comparison write.
        // Track it with the other in-flight comparisons when returning to observation.
        const latest = current.current;
        if (pendingRangeUpdates.current || !latest?.result || latest.result !== projection.resultThrough ||
            !commonResultDates(repo.project(latest, latest.market), ids).includes(latest.result)) {
          changeSelection(state);
          return;
        }
      }
      setResultUi(state);
      const source = state.mode === 'compare' ? comparisonSource(projection.resultThrough, state.selectedIds, validIds) : '';
      if (source && source !== compareSource.current && current.current) {
        compareSource.current = source;
        const request = ++compareRequest.current, life = lifecycle.current, intent = viewIntent.current, errorOwner = errorRevision.current;
        const pending = repo.markSeen('compare', source, projection.resultThrough, current.current.revision).then(value => {
          if (life === lifecycle.current) {
            if (request === compareRequest.current && intent === viewIntent.current) apply(value);
            else if (!current.current || value.revision >= current.current.revision) current.current = value;
          }
          return value;
        }).catch(e => {
          if (life === lifecycle.current && intent === viewIntent.current && request === compareRequest.current) {
            compareSource.current = '';
            if (errorOwner === errorRevision.current) setError(userErrorMessage(e, '操作失败，请重试。'));
          }
          return null;
        });
        pendingComparisons.current.add(pending);
        void pending.finally(() => pendingComparisons.current.delete(pending));
      } else if (!source && compareSource.current) { compareSource.current = ''; compareRequest.current++; }
    }} onSelectResultDate={async (day) => {
      const life = lifecycle.current;
      pendingRangeUpdates.current++;
      const pending = selectionQueue.current.then(async () => {
        if (life !== lifecycle.current || !current.current) return;
        const value = await repo.selectResult(day, current.current.revision, resultUi?.mode === 'compare' ? resultUi.selectedIds : undefined);
        if (life === lifecycle.current) apply(value);
      });
      dateQueue.current = pending.then(() => undefined, () => undefined);
      try { await pending; } finally { pendingRangeUpdates.current--; }
    }} onReturnObserve={context => { selectionIntent.current++; void (async () => { if (!await view(context.day, context.combinationId)) return; setResultUi(context.returnContext); setInitialRanges(ranges.current[context.combinationId] ?? {}); setCombinationId(context.combinationId); setSelectedEventId(context.eventId); if (context.eventId) { setTab('调仓记录'); const event = projection.combinations.find(c=>c.id===context.combinationId)?.events.find(e=>e.id===context.eventId); if (event?.assetId) { setAssetId(event.assetId); setMode('candle'); } } startRangeSession(); resetObserveScroll.current = !context.eventId; setResults(false); onStageChange?.('observe'); })(); }} onDeriveDraft={derive} /></div></StrategyShell>;
  return <StrategyShell experimentId={experiment.id} strategySection="experiments" onStrategySectionChange={section => { leave(); onSectionChange?.(section); }} breadcrumb={`策略台 / 我的实验 / ${experiment.name}`}><div className="sw-content">

        <div className="sw-heading sw-observe-heading">
          <div>
            <h1>
              回测工作台
            </h1>
            <p>
              {experiment.name} · 示例数据，不代表真实行情
            </p>
          </div>
          <div className="sw-actions">
            <button onClick={() => { leave(); onCatalog(); }}>
              实验列表
            </button>
            <button onClick={() => void openResults(false)}>
              查看结果 / 比较
            </button>
            {run.result && <button onClick={() => void openResults(true)}>返回结果</button>}
            <div className="sw-more" ref={moreRegion}>
            <button ref={moreTrigger} type="button" aria-expanded={more} aria-controls={more ? 'sw-more-actions' : undefined} onClick={() => setMore(!more)}>
              更多
            </button>
            {more && <div id="sw-more-actions" className="sw-more-actions">
              <button onClick={() => { overlayTrigger.current = moreTrigger.current; pause(); setOverlay(true); setMore(false); }}>
                锁定配置
              </button>
              <button onClick={() => { setNotice('进度已自动保存，重开时暂停'); setMore(false); moreTrigger.current?.focus({ preventScroll:true }); }}>
                保存
              </button>
              <button onClick={() => { setMore(false); moreTrigger.current?.focus({ preventScroll:true }); void derive([combinationId]).catch(e => setError(userErrorMessage(e, '派生失败，请重试。'))); }}>
                基于此配置新建实验
              </button>
            </div>}
            </div>
          </div>
          <div className="sw-observe-heading-measure" aria-hidden="true"><h1>阶段结果</h1><div className="sw-result-mode-reserve"><p>{experiment.name} · {configuration.strategy.name} v{configuration.strategy.version} · 摘要截至 {run.result ?? limit}（非共同区间收益） · 示例数据{experiment.dataVersion === 'mock-1' ? '' : ` · 数据版本 ${experiment.dataVersion}`}</p></div></div>
        </div>

        {bias}
        <div className="sw-combos">
          <div className="sw-combo-controls">
          {experiment.combinations.slice(0, 2).map(c => <button key={c.id} className={c.id === configuration.id ? 'sw-selected' : ''} onClick={() => {
            metricIntent.current?.abort(); viewIntent.current++; viewPendingRef.current = false; setViewPending(false); pause(); setInitialRanges(ranges.current[c.id] ?? {}); setCombinationId(c.id);
          }}>
            {c.strategy.name} v{c.strategy.version}
            <small>
              独立本金
              {' '}{formatCapitalAmount(String(c.capital))} {c.currency}
            </small>
          </button>)}
          {experiment.combinations.length > 2 && <label>更多组合 <SelectPopover id="run-more-combination" label="更多组合" value={experiment.combinations.slice(2).some(c => c.id === combinationId) ? combinationId : ''} options={experiment.combinations.slice(2).map(c => ({value:c.id,label:`${c.strategy.name} v${c.strategy.version} · ${formatCapitalAmount(String(c.capital))} ${c.currency}`}))} onFocus={pause} onChange={value => { metricIntent.current?.abort(); viewIntent.current++; viewPendingRef.current = false; setViewPending(false); pause(); setInitialRanges(ranges.current[value] ?? {}); setCombinationId(value); }}/></label>}
          <button type="button" onClick={e => { overlayTrigger.current = e.currentTarget; pause(); setOverlay(true); }}>查看完整本金</button>
          </div>
          <div className="sw-observe-identity-measure" aria-hidden="true"><div className="sw-experiment-identity"><span className="sw-experiment-status">{runProgress}</span><div><strong>{configuration.strategy.name} v{configuration.strategy.version}</strong><p>{experiment.name} · 独立本金 <CapitalAmount value={String(configuration.capital)} currency={configuration.currency} /> · {experiment.t0} {experiment.time} {experiment.timezone}</p></div><time>{run.result ?? limit}</time></div></div>
        </div>

        {!status.valid && <div role="alert" className="sw-run-error">
          <span>{status.invalidReason?.replace(/^模拟执行失败/, '执行失败') || '当前组合未能完成交易，请重试。'}</span>
          <button disabled={busy} onClick={async () => {
            if (!current.current) return;
            const signal = operation.start();
            if (!signal) return;
            setBusy(true);
            try {
              apply(await repo.retryCombination(configuration.id, current.current.revision, signal));
              setError('');
            } catch (e) {
              if (signal.aborted) return;
              try { apply(await repo.get()); } catch {
                setError('进度读取失败，请重新读取。');
                return;
              }
              if (!(e instanceof Error && e.message === '已暂停')) setError(userErrorMessage(e, '操作失败，请重试。'));
            } finally {
              operation.finish(signal);
              setBusy(false);
            }
          }}>重试当前组合</button>
        </div>}
        {run.view > limit && <p role="status" className="sw-warning">当前查看日 {run.view} 的组合估值未知；图表历史截至 {limit}（执行至 {status.executionThrough}，估值至 {status.valuationThrough}）。</p>}
        <div className="sw-cards">
          {([['净资产', item.metrics.netAsset], ['收益率', item.metrics.returnPercent], ['最大回撤', item.metrics.drawdownPercent], ['仓位', item.metrics.exposurePercent]] as const).map(([label, value], i) => {
            const full = i === 0 ? detailAmount(value, configuration.currency) : detailPercent(value);
            return <MetricCard key={label} onOpen={openMetric} identity={`${combinationId}-${run.view}`} label={label} value={full} compactValue={typeof value === 'number' ? i === 0 ? compactMetricAmount(value) : detailPercent(value) : full} explanation={metricExplanations[label] + (value == null ? ` ${sampleLabel(item.metrics.unknownReason || '') || '该指标未知。'}` : '')} context={`${configuration.strategy.name} v${configuration.strategy.version} · 截至 ${run.view}${i === 0 ? ` · ${configuration.currency}` : ''}`} tone={i === 1 || i === 2 ? typeof value === 'number' && value > 0 ? 'sw-positive' : typeof value === 'number' && value < 0 ? 'sw-negative' : undefined : undefined} />;
          })}
        </div>

        <div className="sw-status">
          <div>
            <strong>
              {playing || revealing ? '正在播放' : busy && !rereading ? '确认进度中' : runProgress}
            </strong>
            <label>
              正在查看
              <select value={run.view} onChange={e => void view(e.target.value)}>{run.view > limit && <option value={run.view} disabled>{run.view} · 当前组合尚未完成</option>}
                {tradingDays.filter(d => d >= experiment.t0 && d <= limit).map(day => <option key={day}>
                  {day}
                </option>)}
              </select>
            </label>
            <span>
              行情已展开至 {run.market} · 组合执行至 {status.executionThrough}
            </span>
            {seen.length > 0 && <details className="sw-warning">
              <summary>
                已看过后续信息
              </summary>
              {seen.map((s, i) => <div key={i}>{seenSourceLabel(s, experiment, sourceExperiments)}</div>)}
            </details>}
          </div>
          <button aria-hidden="true" tabIndex={-1} disabled className="sw-history-measure">返回最新日期</button>
        </div>

        <div className="sw-stage">
          <section className="sw-panel sw-main">
            <div className="sw-panel-head">
              <strong>
                {configuration.strategy.name} v{configuration.strategy.version}
              </strong>
              <div className="sw-segment">
                {item.assetSeries && <div className="sw-chart-asset">
                  {mode === 'candle' && <label>标的 <select aria-label="图表标的" value={selectedAsset?.id ?? ''} onChange={e=>setAssetId(e.target.value)}>{item.assetSeries.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
                </div>}
                <label>周期 <select aria-label="图表周期" value={period} onChange={e => setPeriod(e.target.value as 'day' | 'week')}><option value="day">日线</option><option value="week">周线</option></select></label>
                <div className="sw-chart-modes">
                  <button className={mode === 'value' ? 'active' : ''} onClick={() => setMode('value')}>
                    组合净值
                  </button>
                  <button className={mode === 'candle' ? 'active' : ''} onClick={() => setMode('candle')}>
                    标的 K 线
                  </button>
                </div>
              </div>
            </div>
            {rangeError && <p role="alert" className="sw-error">图表范围保存失败，请再次调整图表范围。</p>}
            <Chart hideAssetCaption onManualNavigation={pause} assetBars={selectedAsset?.bars ?? (ledgerSource ? [] : undefined)} assetName={selectedAsset?.name} key={configuration.id} period={period} calendar={calendar} visibleThrough={run.view} bars={item.bars} fills={item.events.filter(e => e.side && e.quantity && (mode !== 'candle' || !selectedAsset || e.assetId === selectedAsset.id)).map(e => ({day:e.day,side:e.side!,quantity:e.quantity!}))} mode={mode} accountCapital={configuration.capital} initialRanges={initialRanges} onRange={() => {}} renderCaption={incomplete => <p className="sw-chart-caption sw-observe-caption">
              <span>当前查看日 {run.view}{run.view > limit && ` · 组合历史截至 ${limit}`} · 示例数据</span>
              <span className="sw-chart-caption-extra">{mode === 'candle' && selectedAsset && `${selectedAsset.name} · ${selectedAsset.bars.some(b=>b.value!==null) && selectedAsset.bars.filter(b=>b.value!==null).every(b=>b.open!==undefined && b.high!==undefined && b.low!==undefined) ? '开高低收' : '仅有收盘价'}`}</span>
              <span>{incomplete.length > 0 && <><span style={{color:'#e4b871'}}>●</span> 未完成周：{incomplete.join('、')}</>}{period === 'week' && weeklyBars(item.bars.filter(b => b.value !== null).map(b => ({day:b.day, open:b.value!, high:b.value!, low:b.value!, close:b.value!})), calendar, run.view).at(-1)?.complete === false && <>{incomplete.length > 0 && ' · '}当前周未完成</>}</span>
            </p>} onPeriodRange={(chartKey, range) => {
              if (!rangeActive.current || chartSession !== rangeSession.current) return;
              pendingRanges.current[configuration.id] = {...pendingRanges.current[configuration.id], [chartKey]:range};
              if (rangeTimer.current !== null) window.clearTimeout(rangeTimer.current);
              rangeTimer.current = window.setTimeout(() => {
                rangeTimer.current = null;
                if (!rangeActive.current || chartSession !== rangeSession.current) return;
                const next = {...ranges.current};
                for (const [id, values] of Object.entries(pendingRanges.current)) next[id] = {...next[id], ...values};
                pendingRanges.current = {};
                try {
                  const key = `tradereview.strategy-workbench.v12.view.${experiment.id}`;
                  const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
                  saved.ranges = next;
                  localStorage.setItem(key, JSON.stringify(saved));
                  ranges.current = next;
                  setRangeError(false);
                } catch { setRangeError(true); }
              }, 250);
            }} />
          </section>

          <aside className="sw-panel sw-inspect">
            <header className="sw-inspect-header"><p className="sw-inspect-eyebrow">当前组合</p><div className="sw-inspect-identity"><span>{configuration.strategy.name}</span><span className="sw-inspect-version">v{configuration.strategy.version}</span></div><h2 className="sw-inspect-title">持仓概览</h2></header>
            <div className="sw-tabs">
              {['概览', '调仓记录', '统计指标'].map(t => <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
                {t}
              </button>)}
            </div>
            {tab === '概览' && <>
              {item.holdings.map((holding, index) => <div className="sw-row sw-holding-row" key={`${holding.name}-${index}`}>
                <span>{sampleLabel(holding.name)}</span>
                <div><b>{holdingAmount(holding.value, configuration.currency)}</b><small>{holdingWeight(holding.value, item.metrics.netAsset)}</small></div>
              </div>)}
              {item.metrics.netAsset === null ? <div className="sw-row"><span>实际持仓</span><b>未知（估值缺失）</b></div> : !item.holdings.length && <div className="sw-row"><span>实际持仓</span><b>0 项</b></div>}
              <div className="sw-row sw-holding-row">
                <span>现金</span>
                <div><b>{item.metrics.cash === null ? '—（未知）' : holdingAmount(item.metrics.cash, configuration.currency)}</b><small>{holdingWeight(item.metrics.cash, item.metrics.netAsset)}</small></div>
              </div>
              <h3>
                {item.events.length ? '模拟成交' : configuration.strategy.previewStatus === 'empty' ? '无候选' : '候选计划'}
              </h3>
              <p className="sw-observation-summary">
                {(item.events.at(-1)?.description ? displayEvent(item.events.at(-1)!, configuration.currency) : undefined) ?? (configuration.strategy.previewStatus === 'empty' ? '该策略预览无候选，组合保持全现金。' : ledgerSource ? planSummary(item.plans.at(-1)) : '候选目标权重 50%；尚未成交。')}
              </p>
              <h3>
                规则原因
              </h3>
              <p>{configuration.strategy.packages.map(p => `${p.name}：${p.parameters}`).join('；')}。</p>
              <details><summary>查看当日规则详情</summary><p>{!ledgerSource && !localStorage.getItem(`tradereview.strategy-workbench.v12.input.${experiment.id}`) && frozenRuleEvidence(experiment.dataVersion,configuration,run.view) || '当日观测值未提供，无法核对规则阈值。'}</p></details>
            </>}
            {tab === '调仓记录' && <div>
              <h3>意图</h3><p>当日意图未提供。</p><h3>计划</h3>{item.plans.length ? item.plans.map(p=><p key={p.id}>{p.day} · {p.status} · {sampleLabel(p.description)}</p>) : <p>未提供计划。</p>}
              <h3>成交</h3>{item.events.length ? item.events.map(e => <p className="sw-observe-event" key={e.id} id={`observe-event-${e.id}`} tabIndex={-1}><strong>{e.id === selectedEventId ? '当前追溯事件 · ' : ''}</strong>{e.day} {displayEvent(e, configuration.currency)}{e.id === selectedEventId && <button type="button" onClick={() => { document.getElementById(`observe-event-${e.id}`)?.focus({ preventScroll: true }); setSelectedEventId(undefined); }}>关闭事件追溯</button>}</p>) : <p>尚无成交</p>}
              <details><summary>查看当日规则详情</summary><p>{!ledgerSource && !localStorage.getItem(`tradereview.strategy-workbench.v12.input.${experiment.id}`) && frozenRuleEvidence(experiment.dataVersion,configuration,run.view) || '当日观测值未提供，无法核对规则阈值。'}</p></details>
            </div>}
            {tab === '统计指标' && <div>
              <p>查看日 {run.view} · 估值截止 {status.valuationThrough}</p>
              <p>单组独立本金 {formatCapitalAmount(String(configuration.capital))} {configuration.currency}</p>
              {([['净资产', item.metrics.netAsset], ['收益率', item.metrics.returnPercent], ['最大回撤', item.metrics.drawdownPercent], ['仓位', item.metrics.exposurePercent]] as const).map(([label, value], i) => <div className="sw-row" key={label}><span>{label}</span><b>{typeof value === 'number' ? `${value.toLocaleString('zh-CN', {maximumFractionDigits: 2})}${i ? '%' : ` ${configuration.currency}`}` : '—'}</b></div>)}
            </div>}
          </aside>
        </div>

        <section className="sw-panel sw-replay-panel">
            <div className="sw-replay">
              <strong>
                回放 ·
                {run.view}
              </strong>
              <div className="sw-actions">
                <button onClick={() => void view(tradingDays[Math.max(tradingDays.indexOf(experiment.t0), tradingDays.indexOf(run.view) - 1)])} disabled={run.view === experiment.t0 || busy}>
                  回看上一日
                </button>
                <button className={playing || revealing || (!historyBlocked && run.market < experiment.actualEnd && !busy) ? "sw-primary" : undefined} onClick={() => playing || revealing ? pausePlayback() : setPlaying(true)} disabled={!playing && !revealing && (historyBlocked || run.market >= experiment.actualEnd || busy)}>
                  {playing || revealing ? '暂停' : '播放'}
                </button>
                <button disabled={historyBlocked || playing || revealing || run.market >= experiment.actualEnd || busy} onClick={() => { pause(); void advance(); }}>
                  下一交易日
                </button>
                <button className={canReturnLatest ? "sw-primary" : undefined} disabled={!canReturnLatest} onClick={() => void view(limit)}>返回最新日期</button>
                <label>
                  速度
                  <select value={speed} disabled={historyBlocked || run.market >= experiment.actualEnd} onChange={e => setSpeed(Number(e.target.value))}>
                    {[0.5, 1, 2, 4].map(x => <option key={x}>
                      {x}
                    </option>)}
                  </select>
                </label>
              </div>
            </div>
            <div className="sw-target">
              <label>
                指定展开至
                <select disabled={historyBlocked || playing || revealing || !tradingDays.some(day => day > run.market && day <= experiment.actualEnd)} value={target > run.market && target <= experiment.actualEnd && tradingDays.includes(target) ? target : ''} onChange={e => setTarget(e.target.value)}>
                  <option value="">
                    选择日期
                  </option>
                  {tradingDays.filter(day => day > run.market && day <= experiment.actualEnd).map(day => <option key={day}>
                    {day}
                  </option>)}
                </select>
              </label>
              <button ref={confirmTrigger} disabled={historyBlocked || playing || revealing || !target || target <= run.market || target > experiment.actualEnd || !tradingDays.includes(target) || busy} onClick={() => { pause(); setConfirm(true); }}>
                展开
              </button>
            </div>
            {error && <p ref={runError} role="alert" className="sw-error sw-run-error">
              {error}
              <button disabled={busy} onClick={() => void reread()}>
                {rereading ? '正在读取…' : '重新读取'}
              </button>
              <button type="button" aria-label="关闭错误提示" onClick={() => setError('')}>×</button>
            </p>}
            {notice && <p>
              {notice}
            </p>}
        </section>

      </div>
    {overlay && <div className="sw-backdrop">
      <div ref={overlayDialog} className="sw-overlay" role="dialog" aria-modal="true" aria-label={packageId ? '包详情' : '锁定配置'}>
        <header><button ref={overlayBack} onClick={() => { if (packageId) setPackageId(null); else { setOverlay(false); overlayTrigger.current?.focus(); } }}>返回</button><h2>{packageId ? '包详情' : '锁定配置'}</h2></header>
        <div ref={overlayBody} className="sw-overlay-body sw-locked-body">{packageId ? experiment.combinations.flatMap(c=>c.strategy.packages.filter(p=>packageKey(c.id,p.id,p.version)===packageId)).slice(0,1).map(p=><div key={p.id}><h3>{p.name} · v{p.version}</h3><p>{p.preset} · {p.parameters}</p><p>来源 {packageLabel(p, p.source)}</p><h3>执行说明</h3><p>{p.execution}</p><p>用途：{('description' in p && typeof p.description === 'string' ? packageLabel(p, p.description) : '') || '未提供'}</p><p>规则：{p.parameters || '未提供'}</p><p>输入：{interfaceLabel(p.interfaceInput)} · 输出：{interfaceLabel(p.interfaceOutput)}</p><p>数据依赖：{p.dataRequirements?.length ? p.dataRequirements.map(v => packageLabel(p, v)).join('、') : '未提供'}</p><p>市场：{p.marketScope || '未提供'} · 预热：{p.warmup ? packageLabel(p, p.warmup) : '未提供'}</p><p>脚本标记：未提供</p><p>执行兼容：{p.executionSemantics ? packageLabel(p, p.executionSemantics) : '未提供'}</p></div>) : <><p>{experiment.name} · {experiment.t0} {experiment.time} {experiment.timezone} 至 {experiment.actualEnd}（名义 {experiment.nominalEnd}）</p><p>{experiment.market} / {experiment.universe} · 数据来源 {sampleLabel(experiment.dataVersion)}</p><p>{experiment.coverage?.warmup ? sampleLabel(experiment.coverage.warmup) : ''} {experiment.coverage?.limitation ? sampleLabel(experiment.coverage.limitation) : ''}</p>{experiment.combinations.map(c=><div key={c.id}><h3>{c.strategy.name} v{c.strategy.version}</h3><p style={{overflowWrap: 'anywhere'}}>本金 {new Decimal(c.capital).toFixed()} {c.currency} · 费用 {new Decimal(c.feePercent).toFixed()}% · 滑点 {new Decimal(c.slippagePercent).toFixed()}% · {c.shareRule === 'whole' ? '整股' : '分股'}</p>{c.strategy.configuration && Object.entries(c.strategy.configuration).map(([key,value])=><p key={key}>{({ranking:'排序',allocation:'仓位分配',rebalance:'再平衡',priority:'冲突优先级',execution:'执行口径',feeSource:'费用来源'} as Record<string,string>)[key] ?? key}：{value}</p>)}{c.strategy.packages.map(p=><div className="sw-locked-package" key={p.id}><span>{p.name} v{p.version} · {p.preset} · {p.parameters}</span><button ref={node => { packageTriggers.current[packageKey(c.id,p.id,p.version)] = node; }} onClick={()=>{lockedScroll.current=overlayBody.current?.scrollTop ?? 0;lastPackageId.current=packageKey(c.id,p.id,p.version);setPackageId(lastPackageId.current);}}>查看说明</button></div>)}</div>)}</>}</div>
      </div>
    </div>}
    {confirm && <div className="sw-backdrop">
      <div ref={confirmDialog} className="sw-dialog" role="dialog" aria-modal="true" aria-labelledby="sw-confirm-title">
        <h2 id="sw-confirm-title">
          展开未来日期？
        </h2>
        <p>
          将逐个完整交易日推进至 {target}，这会记录已看来源，记录不可撤销。
        </p>
        <div className="sw-actions">
        <button onClick={() => { setConfirm(false); confirmTrigger.current?.focus(); }}>
          取消
        </button>
        <button className="sw-primary" onClick={() => void reveal()}>
          确认展开
        </button>
        </div>
      </div>
    </div>}
  </StrategyShell>;
}
