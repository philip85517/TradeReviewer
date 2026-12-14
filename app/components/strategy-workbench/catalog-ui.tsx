'use client';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import Link from 'next/link';
import { Search, X } from 'lucide-react';
import { createCatalog, coverage, startSupportError, packageContractIssue, previewState, partialDiagnostic, acceptedPartial, nextStrategyVersion, packageVersions, resolvePackage, strategyKey, type Catalog, type Draft, type Funds, type ManagedPackage } from '../../lib/strategy-workbench/catalog';
import { createReferenceStatistics } from '../../lib/strategy-workbench/reference-statistics';
import type { ExperimentSnapshot, PackageKind, StrategySnapshot } from '../../lib/strategy-workbench/domain';
import type { RemoteRunStatus } from '../../lib/strategy-workbench/http-run-statuses';
import { readSavedRunStatus } from '../../lib/strategy-workbench/run-repository';
import { tradingDays } from '../../lib/strategy-workbench/repository';
import { packageLabel, packagePurpose, strategyPurpose, biasLabels, interfaceLabel } from '../../lib/strategy-workbench/presentation';
import { StrategyShell } from './strategy-shell';
import { CatalogLoading } from './catalog-loading';
import { StartCalendar } from './start-calendar';
import './catalog-ui.css';
import { SelectPopover } from './select-popover';
import { CapitalAmount, WizardRate } from './capital-amount';
import { readScroll, restoreScroll } from './strategy-scroll';
import { userErrorMessage } from './user-error';
import { seenSourceLabel } from '../../lib/strategy-workbench/seen-source-display';
const kinds: Record<PackageKind, string> = { screen: '标的筛选', entry: '买入信号', exit: '止盈止损' };
const freshDraft = (): Draft => ({ id: crypto.randomUUID(), submissionKey: crypto.randomUUID(), name: '', step: 1, date: '', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1个月', selected: [], funds: {}, partial: false });
const emptyFunds = (): Funds => ({ capital: '', currency: 'CNY', feePercent: '', slippagePercent: '', shareRule: 'whole' });
function CatalogEmpty({ title, guidance }: { title: string; guidance: string }) {
  return <div className="catalog-empty"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none"><circle cx="6" cy="6" r="5" stroke="currentColor" strokeWidth="1.7"/><path d="M10 10l5 5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg><div><strong>{title}</strong><p>{guidance}</p></div></div>;
}
type ConfirmPhase = { draft: Draft; revision: number };
const confirmationPhases = new WeakMap<ReturnType<typeof createCatalog>, ConfirmPhase>();
const confirmationDraft = (draft: Draft): Draft => draft.createdExperimentId ? { ...structuredClone(draft), step: 4 } : structuredClone(draft);
type Props = {
  catalog?: ReturnType<typeof createCatalog>;
  onOpenExperiment: (experiment: ExperimentSnapshot, initialStage?: 'observe' | 'result') => void;
  onBack: () => void;
  hasCurrentExperiment?: boolean;
  initialSection?: 'library' | 'experiments';
  externalRunStatus?: boolean;
  readRunStatuses?: (signal: AbortSignal) => Promise<Record<string, RemoteRunStatus>>;
};
export function CatalogUI({ catalog, onOpenExperiment, onBack, hasCurrentExperiment = false, initialSection = 'experiments', externalRunStatus = false, readRunStatuses }: Props) {
  const repo = useMemo(() => catalog ?? (typeof window === 'undefined' ? null : createCatalog(window.localStorage)), [catalog]);
  const [db, setDb] = useState<Catalog | null>(null);
  const referenceStatistics = useMemo(() => db ? createReferenceStatistics(db) : null, [db]);
  const [readAttempt, setReadAttempt] = useState(0);
  const [screen, setScreen] = useState<'library' | 'experiments' | 'wizard' | 'compose'>(initialSection);
  const [statusAttempt, setStatusAttempt] = useState(0);
  const [progress, setProgress] = useState<{
    db: Catalog;
    reader: NonNullable<Props['readRunStatuses']>;
    values: Record<string, RemoteRunStatus>;
  } | null>(null);
  useEffect(() => {
    if (!db?.experiments.length || !readRunStatuses) return;
    const request = new AbortController();
    const timeout = window.setTimeout(() => { finish({}); request.abort(); }, 10000);
    const finish = (values: Record<string, RemoteRunStatus>) => {
      window.clearTimeout(timeout);
      if (!request.signal.aborted) setProgress({ db, reader: readRunStatuses, values });
    };
    void readRunStatuses(request.signal).then(finish, () => finish({}));
    return () => { window.clearTimeout(timeout); request.abort(); };
  }, [db, readRunStatuses, statusAttempt]);
  const remotePending = !!readRunStatuses && !!db?.experiments.length &&
    (progress?.db !== db || progress.reader !== readRunStatuses);
  const runStatuses = useMemo(() => Object.fromEntries((db?.experiments ?? []).map(experiment => {
    if (readRunStatuses) {
      const values = progress?.db === db && progress.reader === readRunStatuses ? progress.values : null;
      return [experiment.id, values && Object.hasOwn(values, experiment.id) ? values[experiment.id] : '未知'];
    }
    try { return [experiment.id, readSavedRunStatus(window.localStorage, experiment, { external: externalRunStatus })]; }
    catch { return [experiment.id, '未知']; }
  })), [db, externalRunStatus, readRunStatuses, progress]);
  const [tab, setTab] = useState<'strategy' | PackageKind>('strategy');
  const librarySearch = useRef<HTMLInputElement>(null);
  const experimentSearch = useRef<HTMLInputElement>(null);
  const wizardSearch = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [wizardQuery, setWizardQuery] = useState('');
  const clearWizardSearchFromEmpty = () => {
    setWizardQuery('');
    const input = wizardSearch.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    const container = input.closest<HTMLElement>('[data-strategy-scroll]');
    if (!container) return;
    const rect = input.getBoundingClientRect();
    const viewport = container.getBoundingClientRect();
    if (!rect.height || !viewport.height) return;
    // The focus outline extends 4px beyond the input (2px offset + 2px stroke).
    const top = Math.max(0, viewport.top) + 4;
    const bottom = Math.min(window.innerHeight, viewport.bottom) - 4;
    if (rect.top < top) container.scrollTop += rect.top - top;
    else if (rect.bottom > bottom) container.scrollTop += rect.bottom - bottom;
  };

  const [wizardVersions, setWizardVersions] = useState<'all' | 'latest'>('all');
  const [wizardLifecycle, setWizardLifecycle] = useState<'active' | 'all' | 'archived'>('active');
  const [experimentQuery, setExperimentQuery] = useState('');
  const [experimentPage, setExperimentPage] = useState(1);
  const experimentRows = useRef<HTMLDivElement>(null);
  const [experimentLayout, setExperimentLayout] = useState<{ height: number; viewportWidth: number; viewportHeight: number; count: number; page: number; query: string; status: string; sort: string } | null>(null);
  const pendingExperimentPage = useRef<{ page: number; top: number; trigger: HTMLButtonElement; container: HTMLElement | null } | null>(null);
  const turnExperimentPage = (nextPage: number, trigger: HTMLButtonElement, count: number) => {
    const rows = experimentRows.current;
    const container = trigger.closest<HTMLElement>('[data-strategy-scroll]');
    if (rows) {
      const rect = rows.getBoundingClientRect();
      const viewportTop = Math.max(0, container?.getBoundingClientRect().top ?? 0);
      // Retain only the part that was visible, so unusually tall rows cannot
      // push a short final page out of the viewport.
      setExperimentLayout({ height: Math.max(0, Math.min(rect.height, rect.bottom - Math.max(rect.top, viewportTop))), viewportWidth: window.innerWidth, viewportHeight: window.innerHeight, count, page: nextPage, query: experimentQuery, status: experimentStatus, sort: experimentSort });
    }
    pendingExperimentPage.current = { page: nextPage, top: trigger.getBoundingClientRect().top, trigger, container };
    setExperimentPage(nextPage);
  };
  const [experimentStatus, setExperimentStatus] = useState('all');
  const [experimentSort, setExperimentSort] = useState('recent');
  useEffect(() => {
    const release = () => setExperimentLayout(null);
    window.addEventListener('resize', release);
    return () => window.removeEventListener('resize', release);
  }, []);
  useLayoutEffect(() => {
    const rows = experimentRows.current;
    if (screen !== 'experiments' || !rows || !experimentLayout) return;
    if (Number(rows.dataset.count) !== experimentLayout.count ||
      experimentLayout.page !== experimentPage || experimentLayout.query !== experimentQuery ||
      experimentLayout.status !== experimentStatus || experimentLayout.sort !== experimentSort) {
      rows.style.minHeight = '';
      setExperimentLayout(null);
    }
  }, [screen, db, progress, experimentLayout, experimentPage, experimentQuery, experimentStatus, experimentSort]);
  useLayoutEffect(() => {
    const pending = pendingExperimentPage.current;
    if (!pending || pending.page !== experimentPage) return;
    pendingExperimentPage.current = null;
    if (pending.container) pending.container.scrollTop += pending.trigger.getBoundingClientRect().top - pending.top;
    const target = pending.trigger.disabled
      ? document.getElementById(pending.trigger.id === 'catalog-experiment-next' ? 'catalog-experiment-previous' : 'catalog-experiment-next') as HTMLButtonElement | null
      : pending.trigger;
    if (target && !target.disabled) target.focus({ preventScroll: true });
  }, [experimentPage]);
  const [navigateHref, setNavigateHref] = useState<string | null>(null);
  const [leaveTarget, setLeaveTarget] = useState<'experiments' | 'library' | 'wizard' | 'back'>('experiments');
  const [detailStack, setDetailStack] = useState<(ManagedPackage | StrategySnapshot)[]>([]);
  const [detailFocus, setDetailFocus] = useState<HTMLElement | null>(null);
  const [nestedFocus, setNestedFocus] = useState<{ focus: HTMLElement; scroll: number }[]>([]);
  const detailTransition = useRef<{ scroll: number; focus?: HTMLElement | null; opening?: boolean; directoryReturn?: boolean; strategyId?: string } | null>(null);
  const composeReturn = useRef<HTMLElement | null>(null);
  const savedDetailReturn = useRef(false);
  const savedReturnStrategyId = useRef<string | undefined>(undefined);
  const savedReturnStrategyKey = useRef<string | undefined>(undefined);
  const matchingStrategiesRef = useRef<StrategySnapshot[]>([]);
  const [lifecycle, setLifecycle] = useState('active');
  const [source, setSource] = useState('all');
  const [tag, setTag] = useState('');
  const [direction, setDirection] = useState('desc');
  const [publishSort, setPublishSort] = useState(false);
  const [versionFilter, setVersionFilter] = useState<'latest' | 'all'>('latest');
  const [inspectKind, setInspectKind] = useState<PackageKind>('screen');
  const inspectTrigger = useRef<HTMLButtonElement | null>(null);
  const [inspectVisible, setInspectVisible] = useState(true);
  const inspectPanel = useRef<HTMLElement>(null);
  const [inspectRequest, setInspectRequest] = useState<{ scroll: number } | null>(null);
  useLayoutEffect(() => {
    if (!inspectRequest) return;
    const actions = inspectPanel.current?.querySelector<HTMLElement>('.compose-actions');
    const container = inspectPanel.current?.closest<HTMLElement>('[data-strategy-scroll]');
    if (!actions || !container) return;
    const rect = actions.getBoundingClientRect();
    const viewport = container.getBoundingClientRect();
    if (rect.bottom > viewport.bottom - 16) container.scrollTop += rect.bottom - viewport.bottom + 16;
    else if (rect.top < viewport.top + 16) container.scrollTop -= viewport.top + 16 - rect.top;
  }, [inspectRequest]);
  const closeInspection = () => {
    setInspectVisible(false);
    if (inspectRequest) restoreScroll(inspectRequest.scroll);
    setInspectRequest(null);
    inspectTrigger.current?.focus({ preventScroll: !!inspectRequest });
  };
  const [page, setPage] = useState(1);
  const pendingLibraryPage = useRef<{ page: number; tab: typeof tab; top: number; trigger: HTMLButtonElement; container: HTMLElement; focused: boolean } | null>(null);
  useLayoutEffect(() => {
    const pending = pendingLibraryPage.current;
    if (!pending) return;
    pendingLibraryPage.current = null;
    if (screen !== 'library' || tab !== pending.tab || page !== pending.page || !pending.trigger.isConnected) return;
    // Preserve the pager's viewport position across the change in real row count.
    pending.container.scrollTop += pending.trigger.getBoundingClientRect().top - pending.top;
    if (pending.focused) {
      const target = pending.trigger.disabled
        ? libraryPage.current?.querySelector<HTMLButtonElement>(pending.trigger.id === 'catalog-page-next' ? '#catalog-page-previous' : '#catalog-page-next')
        : pending.trigger;
      if (target && !target.disabled) target.focus({ preventScroll: true });
    }
  }, [page, screen, tab]);
  const [listContexts, setListContexts] = useState<Record<string, { query: string; lifecycle: string; source: string; tag: string; direction: string; page: number; publishSort?: boolean }>>({});
  const libraryPage = useRef<HTMLElement>(null);
  const libraryRetentionAnchor = useRef<'tabs' | 'order'>('tabs');
  const retainLibraryViewport = useCallback((targetScroll?: number, onlyShrink = false, anchor: 'tabs' | 'order' = 'tabs') => {
    const page = libraryPage.current;
    if (!page || (onlyShrink && !page.style.minHeight)) return;
    if (!onlyShrink) libraryRetentionAnchor.current = anchor;
    const container = page.closest<HTMLElement>('[data-strategy-scroll]');
    const boundary = page.querySelector<HTMLElement>(libraryRetentionAnchor.current === 'order' ? '#catalog-order-edit' : '.catalog-tabs');
    if (!container || !boundary) return;
    const top = container.getBoundingClientRect().top + container.clientTop;
    // Keep the relevant navigation target reachable, including its keyboard outline.
    const outline = libraryRetentionAnchor.current === 'order' ? 4 : 0;
    const y = Math.min(targetScroll ?? container.scrollTop, Math.max(0, boundary.getBoundingClientRect().top - top + container.scrollTop - outline));
    const needed = y > 0 ? Math.max(0, container.clientHeight + y - (page.getBoundingClientRect().top - top + container.scrollTop)) : 0;
    const current = page.style.minHeight ? parseFloat(getComputedStyle(page).minHeight) || 0 : 0;
    const height = onlyShrink ? Math.min(current, needed) : needed;
    // Track viewport height so a resize does not clamp the retained position first.
    page.style.minHeight = height > 0 ? `calc(100dvh + ${height - window.innerHeight}px)` : '';
    return y;
  }, []);
  useLayoutEffect(() => {
    if (screen !== 'library') return;
    const container = document.querySelector<HTMLElement>('[data-strategy-scroll]');
    const release = () => retainLibraryViewport(undefined, true);
    container?.addEventListener('scroll', release);
    window.addEventListener('resize', release);
    return () => { container?.removeEventListener('scroll', release); window.removeEventListener('resize', release); };
  }, [screen, db, retainLibraryViewport]);
  const switchTab = (next: typeof tab) => {
    if (packageWrite.current || (ordering && busy) || next === tab) return;
    if (ordering) { setPendingTab(next); setLeaveFocus(document.activeElement as HTMLElement); setLeave(true); return; }
    retainLibraryViewport();
    const tabHadFocus = document.activeElement?.id === `catalog-tab-${next}`;
    clearTaskError();
    setListContexts(v => ({ ...v, [tab]: { query, lifecycle, source, tag, direction, page, publishSort } }));
    const saved = listContexts[next];
    setQuery(saved?.query ?? ''); setLifecycle(saved?.lifecycle ?? 'active'); setSource(saved?.source ?? 'all');
    setTag(saved?.tag ?? ''); setDirection(saved?.direction ?? 'desc'); setPage(saved?.page ?? 1);
    setTab(next); setPublishSort(saved?.publishSort ?? false); setOrdering(null);
    if (tabHadFocus) requestAnimationFrame(() => document.getElementById(`catalog-tab-${next}`)?.focus({ preventScroll: true }));
  };
  const [pendingTab, setPendingTab] = useState<typeof tab | null>(null);
  const [detail, setDetail] = useState<ManagedPackage | StrategySnapshot | null>(null);
  useLayoutEffect(() => {
    const pending = detailTransition.current;
    if (!pending) return;
    detailTransition.current = null;
    const container = document.querySelector<HTMLElement>('.catalog-detail-page, .catalog-backdrop.nested .catalog-drawer');
    if (detail && container) container.scrollTop = pending.scroll;
    const focus = pending.focus?.id ? document.getElementById(pending.focus.id) : pending.focus;
    if (pending.directoryReturn) {
      const prefix = `strategy-edit-${pending.strategyId}@`;
      const sameStrategy = pending.strategyId ? Array.from(document.querySelectorAll<HTMLElement>('[id^="strategy-edit-"]'))
        .filter(button => button.id.startsWith(prefix))
        .sort((a, b) => b.id.slice(prefix.length).localeCompare(a.id.slice(prefix.length), undefined, { numeric: true }))[0] : null;
      const target = focus?.isConnected ? focus : sameStrategy ?? document.getElementById('catalog-new-strategy');
      if (target) {
        target.focus({ preventScroll: true });
        const scroll = target.closest<HTMLElement>('[data-strategy-scroll]');
        if (scroll) {
          const rect = target.getBoundingClientRect();
          const viewport = scroll.getBoundingClientRect();
          const top = Math.max(0, viewport.top + scroll.clientTop);
          const bottom = Math.min(window.innerHeight, viewport.bottom);
          const row = target.closest<HTMLElement>('.catalog-strategy-row')?.getBoundingClientRect();
          // Include both the complete row and the 2px outline with its 2px offset.
          const rowTop = Math.min(row?.top ?? rect.top, rect.top - 4);
          const rowBottom = Math.max(row?.bottom ?? rect.bottom, rect.bottom + 4);
          const contentTop = row && rowBottom - rowTop <= bottom - top ? rowTop : rect.top - 4;
          const contentBottom = row && rowBottom - rowTop <= bottom - top ? rowBottom : rect.bottom + 4;
          if (contentTop < top) scroll.scrollTop += Math.floor(contentTop - top);
          else if (contentBottom > bottom) scroll.scrollTop += Math.ceil(contentBottom - bottom);
        }
      }
    }
    else if (focus?.isConnected) focus.focus({ preventScroll: true });
    else if (detail && pending.opening) container?.querySelector<HTMLElement>('button:not([disabled])')?.focus({ preventScroll: true });
  }, [detail]);
  const [archive, setArchive] = useState<ManagedPackage | null>(null);
  const [manage, setManage] = useState<ManagedPackage | null>(null);
  const [managementFocus, setManagementFocus] = useState<HTMLElement | null>(null);
  const archiveCancelFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (archive || !archiveCancelFocus.current) return;
    const trigger = archiveCancelFocus.current;
    archiveCancelFocus.current = null;
    const target = trigger.isConnected && !trigger.matches(':disabled') ? trigger : document.getElementById('catalog-lifecycle-filter');
    target?.focus({ preventScroll: true });
  }, [archive]);
  const managementIndex = useRef(0);
  const closeManagement = useRef<() => void>(() => {});
  const managementReturn = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (manage || !managementReturn.current) return;
    const id = managementReturn.current;
    managementReturn.current = null;
    if (document.activeElement !== document.body && document.activeElement?.isConnected) return;
    focusVisible(document.getElementById(id));
  });
  const focusVisible = (target: HTMLElement | null) => {
    if (!target) return;
    target.focus({ preventScroll: true });
    const container = target.closest<HTMLElement>('[data-strategy-scroll]');
    const rect = target.getBoundingClientRect();
    const viewport = container?.getBoundingClientRect();
    if (viewport && (rect.top < viewport.top || rect.bottom > viewport.bottom)) target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };
  const [ordering, setOrdering] = useState<string[] | null>(null);
  const [orderSelected, setOrderSelected] = useState<string | null>(null);
  const [orderPositionError, setOrderPositionError] = useState(false);
  const orderExitScroll = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (ordering || orderExitScroll.current === null) return;
    const scroll = orderExitScroll.current;
    orderExitScroll.current = null;
    const target = document.getElementById('catalog-order-edit');
    const restoreFocus = document.activeElement === document.body;
    if (restoreFocus) target?.focus({ preventScroll: true });
    const retainedScroll = retainLibraryViewport(scroll, false, 'order');
    restoreScroll(restoreFocus ? retainedScroll ?? scroll : scroll);
  }, [ordering, retainLibraryViewport]);
  const orderNextFocus = useRef<'up' | 'down' | 'position' | null>(null);
  useLayoutEffect(() => {
    const target = orderNextFocus.current;
    if (!target || !ordering) return;
    orderNextFocus.current = null;
    document.querySelector<HTMLElement>(target === 'position' ? '.catalog-order-position input' : `.catalog-order-footer [data-move="${target}"]`)?.focus({ preventScroll: true });
  }, [ordering]);
  const [error, setError] = useState('');
  const [orderSaveFailed, setOrderSaveFailed] = useState(false);
  const [orderPending, setOrderPending] = useState<'save-footer' | 'save-retry' | 'read' | null>(null);
  const orderSavePending = useRef(false);
  const orderWaitFocus = useRef<Element | null>(null);
  const parkOrderFocus = (trigger: HTMLButtonElement, target: HTMLElement | null) => {
    if (document.activeElement === trigger && target) {
      errorReturnFocus.current = trigger;
      target.focus({ preventScroll: true });
    }
    orderWaitFocus.current = document.activeElement;
    if (error) focusedErrorEvent.current = errorEvent;
  };
  const [errorEvent, setErrorEvent] = useState(0);
  const errorPanel = useRef<HTMLDivElement>(null);
  const focusedErrorEvent = useRef(0);
  const errorReturnFocus = useRef<HTMLElement | null>(null);
  const reportError = useCallback((message: string) => { setError(message); setErrorEvent(event => event + 1); }, []);
  const [conflictDb, setConflictDb] = useState<Catalog | null>(null);
  const [packageMissing, setPackageMissing] = useState(false);
  const errorScope = useRef(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; errorScope.current++; }; }, []);
  const clearTaskError = (preserveOrderError = false) => { errorScope.current++; if (!preserveOrderError) { setError(''); setOrderSaveFailed(false); } setConflictDb(null); setPackageMissing(false); setBusy(false); setOrderPending(null); };
  const [busy, setBusy] = useState(false);
  const pendingOrderReread = useRef<{ scope: number; tab: typeof tab; order: string[]; previous: HTMLElement | null } | null>(null);
  useLayoutEffect(() => {
    const pending = pendingOrderReread.current;
    if (!pending) return;
    if (pending.scope !== errorScope.current || screen !== 'library' || tab !== pending.tab || !ordering) {
      pendingOrderReread.current = null;
      return;
    }
    if (busy || ordering !== pending.order) return;
    pendingOrderReread.current = null;
    if (document.activeElement !== document.body) return;
    const previous = pending.previous;
    if (previous && previous !== document.body && previous.isConnected && !previous.matches(':disabled')) previous.focus({ preventScroll: true });
    if (document.activeElement === document.body) focusVisible(document.querySelector<HTMLElement>('.catalog-order-panel .catalog-order-row input:not(:disabled), .catalog-order-panel .catalog-order-footer button:not(:disabled)'));
  }, [busy, ordering, screen, tab]);
  const packageWrite = useRef(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [savedDraftSnapshot, setSavedDraftSnapshot] = useState<string | null>(null);
  const confirmPhase = useRef<ConfirmPhase | null>(repo ? confirmationPhases.get(repo) ?? null : null);
  const [recoverConfirmation, setRecoverConfirmation] = useState(() => !!(repo && confirmationPhases.has(repo)));
  const wizardSteps = useRef<HTMLElement>(null);
  const wizardHeading = useRef<HTMLHeadingElement>(null);
  const focusWizardHeading = useRef(false);
  const selectedChips = useRef<HTMLDivElement>(null);
  const focusChipIndex = useRef<number | null>(null);
  const wizardReturn = useRef<{ scroll: number; focus: string } | null>(null);
  useEffect(() => {
    const nav = wizardSteps.current;
    const active = nav?.querySelector<HTMLElement>(':scope > .active');
    if (!nav || !active) return;
    const bounds = nav.getBoundingClientRect();
    const item = active.getBoundingClientRect();
    if (item.left < bounds.left) nav.scrollLeft += item.left - bounds.left;
    else if (item.right > bounds.right) nav.scrollLeft += item.right - bounds.right;
  }, [screen, draft?.step]);
  const [leave, setLeave] = useState(false);
  const pendingNavigation = useRef(false);
  const [leaveFocus, setLeaveFocus] = useState<HTMLElement | null>(null);
  const [composeName, setComposeName] = useState('');
  const [composeMode, setComposeMode] = useState<'edit' | 'copy'>('edit');
  const [composeCopyId, setComposeCopyId] = useState('');
  const [mockPreviewStatus, setMockPreviewStatus] = useState<NonNullable<StrategySnapshot['previewStatus']>>('ready');
  const [mockPartial, setMockPartial] = useState(false);
  const [mockPreviewReason, setMockPreviewReason] = useState('');
  const [slots, setSlots] = useState<Partial<Record<PackageKind, ManagedPackage>>>({});
  const [editParameters, setEditParameters] = useState<Partial<Record<PackageKind, boolean>>>({});
  const [chooseKind, setChooseKind] = useState<PackageKind | null>(null);
  const [configuration, setConfiguration] = useState({ ranking: '', allocation: '', rebalance: '', priority: '', execution: '', feeSource: '' });
  const [composeOrigin, setComposeOrigin] = useState<'library' | 'wizard'>('library');
  const [allowArchived, setAllowArchived] = useState(false);
  const [baseStrategy, setBaseStrategy] = useState<StrategySnapshot | null>(null);
  const [contextsHydrated, setContextsHydrated] = useState(false);
  useEffect(() => {
    if (!contextsHydrated) return;
    sessionStorage.setItem('strategy-library-context', JSON.stringify({ tab, contexts: listContexts, current: { query, lifecycle, source, tag, direction, page, publishSort }, versionFilter }));
  }, [contextsHydrated, tab, listContexts, query, lifecycle, source, tag, direction, page, publishSort, versionFilter]);
  useEffect(() => { if (!contextsHydrated) return; sessionStorage.setItem('strategy-experiment-context', JSON.stringify({ query: experimentQuery, page: experimentPage, status: experimentStatus, sort: experimentSort, layout: experimentLayout })); }, [contextsHydrated, experimentQuery, experimentPage, experimentStatus, experimentSort, experimentLayout]);
  useEffect(() => {
    let cancelled = false;
    repo?.read().then(value => {
      if (cancelled) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem('strategy-library-context') || 'null');
      if (saved) { setListContexts(saved.contexts || {}); setTab(saved.tab || 'strategy'); const c = saved.current; if (c) { setQuery(c.query); setLifecycle(c.lifecycle); setSource(c.source); setTag(c.tag); setDirection(c.direction); setPage(c.page); setPublishSort(c.publishSort ?? false); } setVersionFilter(saved.versionFilter || 'latest'); }
    } catch { /* Invalid session state is ignored. */ }
    try { const saved = JSON.parse(sessionStorage.getItem('strategy-experiment-context') || 'null'); if (saved) { setExperimentQuery(saved.query); setExperimentPage(saved.page); setExperimentStatus(saved.status); setExperimentSort(saved.sort ?? 'recent'); const layout = saved.layout; if (layout && Number.isFinite(layout.height) && layout.height > 0 && layout.height <= window.innerHeight && layout.viewportWidth === window.innerWidth && layout.viewportHeight === window.innerHeight) setExperimentLayout(layout); } } catch {}
    setContextsHydrated(true);
      const raw = sessionStorage.getItem('strategy-catalog-list-context');
      if (raw) {
        try {
          const state = JSON.parse(raw);
          setExperimentQuery(state.query);
          setExperimentPage(state.page);
          setExperimentStatus(state.status); setExperimentSort(state.sort ?? 'recent');
        } catch { /* Ignore an invalid saved list context. */ }
      }
      setDb(value);
    }).catch(e => { if (!cancelled) reportError(userErrorMessage(e, '读取失败，请重试。'));  });
    return () => { cancelled = true; };
  }, [repo, reportError, readAttempt]);
  const views = useRef<Record<string, { scroll: number; focus: string | null }>>({});
  const catalogReady = db !== null && !(screen === 'experiments' && remotePending);
  const viewKey = screen === 'library' ? 'library' : screen === 'experiments' ? 'experiments' : null;
  const loadingPage = useRef<HTMLElement>(null);
  const retryFocus = useRef(false);
  const draftSaveFocus = useRef<{ button: HTMLButtonElement; snapshot: string; succeeded: boolean } | null>(null);
  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      if (event.target !== document.body) retryFocus.current = false;
      if (event.target !== document.body && event.target !== draftSaveFocus.current?.button) draftSaveFocus.current = null;
    };
    document.addEventListener('focusin', onFocus);
    return () => document.removeEventListener('focusin', onFocus);
  }, []);
  useLayoutEffect(() => {
    if (busy || !draftSaveFocus.current) return;
    const pending = draftSaveFocus.current;
    draftSaveFocus.current = null;
    if (pending.succeeded && screen === 'wizard' && !leave && savedDraftSnapshot === pending.snapshot && JSON.stringify(draft) === pending.snapshot && pending.button.isConnected && !pending.button.disabled && document.activeElement === document.body)
      pending.button.focus({ preventScroll: true });
  }, [busy, screen, leave, savedDraftSnapshot, draft]);
  useLayoutEffect(() => {
    if (!catalogReady || !retryFocus.current) return;
    retryFocus.current = false;
    if (document.activeElement === document.body) document.querySelector<HTMLElement>('.catalog main h1')?.focus({ preventScroll: true });
  }, [catalogReady]);
  useLayoutEffect(() => { try { views.current = JSON.parse(sessionStorage.getItem('strategy-directory-views') || '{}') ?? {}; } catch { views.current = {}; } }, []);
  useLayoutEffect(() => {
    const page = loadingPage.current;
    if (!page || !viewKey || catalogReady) return;
    // Keep the same scroll range while data is loading, without inventing list rows.
    const y = error ? 0 : views.current[viewKey]?.scroll ?? 0;
    page.style.minHeight = y > 0 ? `calc(100dvh - 48px + ${y}px)` : '';
    restoreScroll(y);
  }, [catalogReady, viewKey, error]);
  // The shell survives screen changes. Restore the destination before its first paint.
  useLayoutEffect(() => {
    if (!catalogReady) return;
    let saved = viewKey ? views.current[viewKey] : undefined;
    if (screen === 'experiments') {
      const raw = sessionStorage.getItem('strategy-catalog-list-context');
      if (raw) {
        try {
          const state = JSON.parse(raw);
          if (Number.isFinite(state.scrollY) && typeof state.focusId === 'string') {
            saved = { scroll: state.scrollY, focus: state.focusId };
          }
        } catch { /* Use the directory position if the return context is invalid. */ }
        sessionStorage.removeItem('strategy-catalog-list-context');
      }
    }
    if (screen === 'wizard' && wizardReturn.current !== null) {
      saved = wizardReturn.current;
    }
    if (screen !== 'compose') wizardReturn.current = null;
    // On return a short list has already lost its old scroll range. Restore it
    // before the browser clamps the saved position to the new content height.
    if (screen === 'library' && saved?.scroll) retainLibraryViewport(saved.scroll);
    restoreScroll(saved?.scroll ?? 0);
    if (saved?.focus && !detail) document.getElementById(saved.focus)?.focus({ preventScroll: true });
    else if (screen === 'compose') document.querySelector<HTMLElement>('.catalog main h1')?.focus({ preventScroll: true });
  }, [catalogReady, viewKey, screen, retainLibraryViewport]);
  useLayoutEffect(() => {
    if (screen !== 'wizard' || !draft) return;
    if (focusWizardHeading.current) {
      focusWizardHeading.current = false;
      wizardHeading.current?.focus({ preventScroll: true });
    }
    if (focusChipIndex.current !== null) {
      const buttons = selectedChips.current?.querySelectorAll<HTMLButtonElement>('button');
      const target = buttons?.[Math.min(focusChipIndex.current, buttons.length - 1)] ?? wizardSearch.current;
      focusChipIndex.current = null;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [screen, draft?.step, draft?.selected]);
  useLayoutEffect(() => {
    if (!viewKey || !catalogReady || !contextsHydrated) return;
    const container = document.querySelector<HTMLElement>('[data-strategy-scroll]');
    const capture = () => { const active = document.activeElement as HTMLElement | null; views.current[viewKey] = { scroll: readScroll(), focus: active?.id && active.closest('.catalog') && !active.closest('.catalog-tabs') && !active.closest('[data-catalog-dialog]') ? active.id : views.current[viewKey]?.focus ?? null }; sessionStorage.setItem('strategy-directory-views', JSON.stringify(views.current)); };
    container?.addEventListener('scroll', capture); document.addEventListener('focusin', capture);
    // The next screen may already have shortened this container; keep the last live directory snapshot.
    return () => { container?.removeEventListener('scroll', capture); document.removeEventListener('focusin', capture); };
  }, [viewKey, catalogReady, contextsHydrated]);
  const openExperiment = (e: ExperimentSnapshot) => { sessionStorage.setItem('strategy-catalog-list-context', JSON.stringify({ query: experimentQuery, page: experimentPage, status: experimentStatus, sort: experimentSort, scrollY: readScroll(), focusId: `catalog-run-${e.id}` })); onOpenExperiment(e, runStatuses[e.id] === '完成' ? 'result' : runStatuses[e.id] === '暂停' ? 'observe' : undefined); };
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (screen === 'wizard' || screen === 'compose' || !!ordering) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn);
  }, [screen, composeOrigin, ordering]);
  const closeDetail = useCallback(() => {
    if (detailStack.length) {
      const saved = nestedFocus[nestedFocus.length - 1];
      detailTransition.current = { scroll: saved?.scroll ?? 0, focus: saved?.focus };
      setDetail(detailStack[detailStack.length - 1]); setDetailStack(v => v.slice(0, -1)); setNestedFocus(v => v.slice(0, -1));
    } else {
      if (savedDetailReturn.current && savedReturnStrategyId.current) {
        const items = matchingStrategiesRef.current;
        let index = items.findIndex(item => strategyKey(item) === savedReturnStrategyKey.current);
        if (index < 0) {
          const same = items.filter(item => item.id === savedReturnStrategyId.current).sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))[0];
          index = same ? items.indexOf(same) : -1;
        }
        if (index >= 0) setPage(Math.floor(index / 8) + 1);
      }
      detailTransition.current = { scroll: 0, focus: detailFocus, directoryReturn: savedDetailReturn.current, strategyId: savedReturnStrategyId.current };
      savedDetailReturn.current = false;
      savedReturnStrategyId.current = undefined;
      savedReturnStrategyKey.current = undefined;
      setDetail(null);
    }
  }, [detailStack, nestedFocus, detailFocus]);
  const pickerReturn = useRef<PackageKind | null>(null);
  useLayoutEffect(() => {
    if (chooseKind || !pickerReturn.current) return;
    const kind = pickerReturn.current;
    pickerReturn.current = null;
    const target = document.getElementById(`choose-package-${kind}`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [chooseKind]);
  const closePackagePicker = useCallback(() => {
    if (!chooseKind) return;
    const kind = chooseKind;
    pickerReturn.current = kind;
    setChooseKind(null);
  }, [chooseKind]);
  useLayoutEffect(() => {
    if (!detail && !chooseKind && !manage && !archive && !leave) return;
    const topDialog = () => Array.from(document.querySelectorAll<HTMLElement>('[data-catalog-dialog]')).at(-1);
    const focusables = (dialog: HTMLElement) => Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')).filter(item => !item.hidden);
    const frame = requestAnimationFrame(() => {
      const dialog = topDialog();
      if (dialog && !dialog.contains(document.activeElement)) (focusables(dialog)[0] ?? dialog).focus();
    });
    const fn = (event: KeyboardEvent) => {
      const dialog = topDialog();
      if (!dialog) return;
      if (event.key === 'Tab') {
        const items = focusables(dialog);
        const first = items[0], last = items.at(-1);
        if (!first || !last) { event.preventDefault(); dialog.focus(); }
        else if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
      } else if (event.key === 'Escape') {
        event.preventDefault();
        if (packageWrite.current) return;
        if (leave) { pendingNavigation.current = false; setLeave(false); setPendingTab(null); requestAnimationFrame(() => leaveFocus?.focus()); }
        else if (detail) closeDetail();
        else if (chooseKind) closePackagePicker();
        else if (manage) closeManagement.current();
        else if (archive) { archiveCancelFocus.current = managementFocus; setArchive(null); clearTaskError(); }
      }
    };
    window.addEventListener('keydown', fn);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('keydown', fn); };
  }, [detail, closeDetail, chooseKind, closePackagePicker, manage?.id, archive?.id, leave, leaveFocus, managementFocus]);
  const errorLocation = leave ? 'leave' : archive ? 'archive' : manage ? 'manage' : detail ? 'detail' : chooseKind ? 'picker' : 'page';
  useEffect(() => {
    if (!error || focusedErrorEvent.current === errorEvent) return;
    const frame = requestAnimationFrame(() => {
      const panel = errorPanel.current;
      if (!panel || focusedErrorEvent.current === errorEvent) return;
      focusedErrorEvent.current = errorEvent;
      const waitFocus = orderWaitFocus.current;
      orderWaitFocus.current = null;
      if (ordering && waitFocus && document.activeElement !== waitFocus && document.activeElement !== document.body) return;
      if (errorLocation === 'manage' && document.activeElement !== document.body && document.activeElement !== panel.closest('[data-catalog-dialog]') && !panel.contains(document.activeElement)) return;
      if (!panel.contains(document.activeElement) && document.activeElement !== waitFocus) errorReturnFocus.current = document.activeElement as HTMLElement | null;
      panel.focus({ preventScroll: true });
      if (errorLocation !== 'manage') panel.scrollIntoView({ block: ordering && errorLocation === 'page' ? 'nearest' : screen === 'wizard' && errorLocation === 'page' ? 'center' : 'start', inline: 'nearest', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [error, errorEvent, errorLocation, screen, ordering]);
  const dismissError = () => {
    const panel = errorPanel.current;
    if (panel?.contains(document.activeElement)) {
      const dialog = panel.closest<HTMLElement>('[data-catalog-dialog]');
      const previous = errorReturnFocus.current;
      if (previous?.isConnected && !previous.matches(':disabled') && (!dialog || dialog.contains(previous))) previous.focus({ preventScroll: true });
      else dialog?.focus({ preventScroll: true });
    }
    setError('');
  };
  async function action(fn: () => Promise<Catalog>, success?: (next: Catalog) => void, onFailure?: (message: string) => void, preserveOrderError = false) {
    clearTaskError(preserveOrderError); const scope = errorScope.current; setBusy(true); try {
      const next = await fn();
      if (scope === errorScope.current) { setDb(next); success?.(next); }
    }
      catch (e) {
        const message = userErrorMessage(e, '操作未完成，请重试。');
        if (scope !== errorScope.current) return;
        onFailure?.(message);
        reportError(message);
        if (message.includes('冲突')) repo?.read().then(next => { if (scope === errorScope.current) setConflictDb(next); }).catch(() => {});
      }
      finally {
      if (scope === errorScope.current) setBusy(false);
    }
  }
  async function packageAction(fn: () => Promise<Catalog>, success: (next: Catalog) => void) {
    if (packageWrite.current) return;
    packageWrite.current = true;
    try { await action(fn, success); } finally { packageWrite.current = false; }
  }
  if (!db || !repo || !catalogReady)
    return <StrategyShell breadcrumb={screen === 'library' ? '策略台 / 策略库' : '策略台 / 我的实验'} strategySection={screen === 'library' ? 'library' : 'experiments'} onStrategySectionChange={section => { sessionStorage.setItem('strategy-business-section', section); setScreen(section); return true; }}>
      <>{error ? <div className="catalog"><main ref={loadingPage} className="catalog-loading"><h1>{screen === 'library' ? '策略库' : '我的实验'}</h1><div role="alert" className="catalog-error">
          <p>{screen === 'library' ? '读取策略库失败，请稍后重试。' : '读取实验失败，请稍后重试。'}</p>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <button type="button" onClick={event => { retryFocus.current = document.activeElement === event.currentTarget; setError(''); setReadAttempt(n => n + 1); }}>重新读取</button>
            {hasCurrentExperiment ? <button type="button" onClick={onBack}>返回实验</button> : <Link href="/">返回首页</Link>}
          </div>
        </div></main></div> : <CatalogLoading ref={loadingPage} section={screen === 'library' ? 'library' : 'experiments'} />}</>
    </StrategyShell>;
  const openDetail = (item: ManagedPackage | StrategySnapshot) => {
    if (!detail) setDetailFocus(document.activeElement as HTMLElement);
    else { setDetailStack(v => [...v, detail]); setNestedFocus(v => [...v, { focus: document.activeElement as HTMLElement, scroll: document.querySelector<HTMLElement>('.catalog-detail-page, .catalog-backdrop.nested .catalog-drawer')?.scrollTop ?? 0 }]); }
    detailTransition.current = { scroll: 0, opening: true };
    setDetail(item);
  };

  const requestLeave = (target: 'experiments' | 'library' | 'wizard' | 'back') => { if (packageWrite.current || (ordering && busy)) return; setNavigateHref(null); if (screen === 'wizard' || screen === 'compose' || !!ordering) { setLeaveFocus(document.activeElement as HTMLElement); setLeaveTarget(target); setLeave(true); } else if (target === 'back') { clearTaskError(); onBack(); } else { clearTaskError(); setDetail(null); setDetailStack([]); setNestedFocus([]); sessionStorage.setItem('strategy-business-section', target); setScreen(target); } };
  const finishLeave = () => { clearTaskError(); setLeave(false); if (pendingNavigation.current) window.dispatchEvent(new Event('strategy-navigation-complete')); pendingNavigation.current = false; if (pendingTab) { const next = pendingTab; retainLibraryViewport(); setPendingTab(null); setOrdering(null); setListContexts(v => ({ ...v, [tab]: { query, lifecycle, source, tag, direction, page, publishSort } })); const saved = listContexts[next]; setQuery(saved?.query ?? ''); setLifecycle(saved?.lifecycle ?? 'active'); setSource(saved?.source ?? 'all'); setTag(saved?.tag ?? ''); setDirection(saved?.direction ?? 'desc'); setPage(saved?.page ?? 1); setPublishSort(saved?.publishSort ?? false); setTab(next); return; } setOrdering(null); if (navigateHref) { const href = navigateHref; setNavigateHref(null); window.location.assign(href); } else if (leaveTarget === 'back') onBack(); else { if (leaveTarget !== 'wizard') sessionStorage.setItem('strategy-business-section', leaveTarget); setScreen(leaveTarget); } };
  const selected = draft?.selected ?? [];
  const changeDraft = (patch: Partial<Draft>) => { setSavedDraftSnapshot(null); if (patch.step !== undefined && patch.step !== draft?.step) { focusWizardHeading.current = true; restoreScroll(0); } setDraft(d => d ? { ...d, ...patch, ...(['date', 'duration', 'time', 'timezone', 'market', 'universe'].some(k => k in patch && patch[k as keyof Draft] !== d[k as keyof Draft]) ? { acceptedCoverage: {}, partial: false } : {}) } : d); };
  const saveDraft = (after?: () => void, button?: HTMLButtonElement) => {
    if (draft)
      { const snapshot = JSON.stringify(draft); draftSaveFocus.current = button && document.activeElement === button ? { button, snapshot, succeeded: false } : null; setSavedDraftSnapshot(null); void action(() => repo.saveDraft(draft, db.revision), () => { if (after) after(); else { if (draftSaveFocus.current?.snapshot === snapshot) draftSaveFocus.current.succeeded = true; setSavedDraftSnapshot(snapshot); } }); }
  };
  const chooseFunds = (key: string, patch: Partial<Funds>) => { setSavedDraftSnapshot(null); setDraft(d => d ? { ...d, funds: { ...d.funds, [key]: { ...(d.funds[key] ?? emptyFunds()), ...patch } } } : d); };
  const queryUpdate = (fn: () => void) => { fn(); setPage(1); };
  const turnLibraryPage = (next: number, count: number, trigger: HTMLButtonElement) => {
    if (next < 1 || next > Math.ceil(count / 8)) return;
    const container = trigger.closest<HTMLElement>('[data-strategy-scroll]');
    pendingLibraryPage.current = container ? { page: next, tab, top: trigger.getBoundingClientRect().top, trigger, container, focused: document.activeElement === trigger } : null;
    setPage(next);
  };
  const experimentItems = screen !== 'experiments' ? [] : [...db.drafts.filter(d => !d.createdExperimentId && (experimentStatus === 'all' || experimentStatus === 'draft') && d.name.includes(experimentQuery)).map(d => ({ kind: 'draft' as const, item: d })), ...db.experiments.filter(e => (experimentStatus === 'all' || runStatuses[e.id] === experimentStatus) && e.name.includes(experimentQuery)).map(e => ({ kind: 'experiment' as const, item: e }))].sort((a, b) => { const timestamp = (entry: typeof a) => { const activity = entry.kind === 'experiment' ? localStorage.getItem(`tradereview.strategy-workbench.v12.activity.${entry.item.id}`) : null; return [entry.item.updatedAt, activity].filter((v): v is string => !!v && Number.isFinite(Date.parse(v))).sort().at(-1); }; const x = timestamp(a), y = timestamp(b); if (!x || !y) return x ? -1 : y ? 1 : 0; return experimentSort === 'recent' ? y.localeCompare(x) : x.localeCompare(y); });
  const packageMatches = (catalog: Catalog) => catalog.packages.filter(p => p.kind === tab && (lifecycle === 'all' || (lifecycle === 'archived' ? p.archived : !p.archived)) && (source === 'all' || p.source === source) && (!tag || p.tags.includes(tag)) && `${p.name} ${p.description} ${packagePurpose(p)} ${p.tags.join(' ')} ${p.id}`.toLowerCase().includes(query.toLowerCase())).sort((a, b) => Number(b.pinned) - Number(a.pinned) || (catalog.manualOrderKinds?.includes(tab as PackageKind) && !publishSort ? a.order - b.order : (direction === 'desc' ? b.publishedAt.localeCompare(a.publishedAt) : a.publishedAt.localeCompare(b.publishedAt))));
  const matchingPackages = packageMatches(db);
  const returnFromManagement = (catalog: Catalog) => {
    const items = packageMatches(catalog);
    const originalIndex = items.findIndex(item => item.id === manage?.id);
    const targetPage = originalIndex >= 0 ? Math.floor(originalIndex / 8) + 1 : Math.min(page, Math.max(1, Math.ceil(items.length / 8)));
    const visible = items.slice((targetPage - 1) * 8, targetPage * 8);
    const original = originalIndex >= 0 ? items[originalIndex] : undefined;
    const neighbor = visible[Math.min(managementIndex.current, visible.length - 1)];
    const fallback = tag ? 'catalog-tag-filter' : query ? 'catalog-library-search' : `catalog-tab-${tab}`;
    managementReturn.current = original || neighbor ? `package-manage-${(original ?? neighbor).id}` : fallback;
    setPage(targetPage); setManage(null); clearTaskError();
  };
  closeManagement.current = () => returnFromManagement(db);
  const latestStrategies = [...new Map([...db.strategies].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.version.localeCompare(a.version, undefined, { numeric: true })).map(s => [s.id, s] as const).reverse()).values()];
  const matchingStrategies = (versionFilter === 'latest' ? latestStrategies : db.strategies).filter(s => {
    const refs = s.packages.map(p => db.packages.find(item => item.id === p.id)).filter((p): p is ManagedPackage => !!p);
    const archived = refs.some(p => p.archived);
    return (lifecycle === 'all' || (lifecycle === 'archived' ? archived : !archived)) && (source === 'all' || refs.some(p => p.source === source)) && (!tag || refs.some(p => p.tags.includes(tag))) && `${s.name} ${s.id} ${strategyPurpose(s)} ${refs.map(p => `${p.name} ${p.description} ${p.tags.join(' ')}`).join(' ')}`.toLowerCase().includes(query.toLowerCase());
  }).sort((a, b) => direction === 'desc' ? b.publishedAt.localeCompare(a.publishedAt) : a.publishedAt.localeCompare(b.publishedAt));
  matchingStrategiesRef.current = matchingStrategies;
  const beginCompose = (origin: 'library' | 'wizard', base?: StrategySnapshot, trigger?: HTMLElement) => { if (origin === 'library') composeReturn.current = trigger ?? null; setInspectRequest(null); setInspectKind('screen'); setInspectVisible(true); inspectTrigger.current = null; setEditParameters({}); clearTaskError(); setComposeOrigin(origin); setAllowArchived(false); setBaseStrategy(base ?? null); setComposeMode('edit'); setComposeCopyId(base ? crypto.randomUUID() : ''); setMockPreviewStatus(base?.previewStatus ?? 'ready'); setMockPartial(base?.partialData ?? false); setMockPreviewReason(base?.previewReason ?? ''); setConfiguration(base?.configuration ?? { ranking: '', allocation: '', rebalance: '', priority: '', execution: '', feeSource: '' }); setComposeName(base?.name ?? ''); setSlots(base ? Object.fromEntries(base.packages.flatMap(p => { const resolved = resolvePackage(db, p); return resolved ? [[p.kind, resolved]] : []; })) : {}); if (base?.packages.some(p => !resolvePackage(db, p))) reportError('锁定包版本缺失，请替换后保存'); setScreen('compose'); };
  const beginWizardCompose = (event: MouseEvent<HTMLButtonElement>) => { wizardReturn.current = { scroll: readScroll(), focus: event.currentTarget.id }; beginCompose('wizard'); };
  const reloadConflict = async () => {
    if (!baseStrategy) return;
    const scope = errorScope.current;
    setBusy(true);
    try {
      const next = await repo.read();
      if (scope !== errorScope.current) return;
      const latest = next.strategies.filter(s => s.id === baseStrategy.id).sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))[0];
      if (!latest) throw new Error('策略已不存在');
      const resolved = latest.packages.map(p => resolvePackage(next, p));
      if (resolved.some(p => !p)) throw new Error('最新版本的锁定包缺失');
      setDb(next);
      setBaseStrategy(latest);
      setComposeName(latest.name);
      setConfiguration(latest.configuration ?? { ranking: '', allocation: '', rebalance: '', priority: '', execution: '', feeSource: '' });
      setEditParameters({});
      setSlots(Object.fromEntries(resolved.map(p => [p!.kind, p!])));
      setMockPreviewStatus(latest.previewStatus ?? 'ready');
      setMockPartial(latest.partialData ?? false);
      setMockPreviewReason(latest.previewReason ?? '');
      setAllowArchived(false);
      setConflictDb(null);
      dismissError();
    } catch (e) {
      if (scope === errorScope.current) reportError(`版本冲突：重新读取失败：${userErrorMessage(e, '请稍后重试。')}`);
    } finally { if (scope === errorScope.current) setBusy(false); }
  };
  const rereadPackage = async (target: ManagedPackage, mode: 'manage' | 'archive') => {
    const scope = errorScope.current;
    setBusy(true);
    try {
      const next = await repo.read();
      if (scope !== errorScope.current) return;
      const latest = next.packages.find(p => p.id === target.id && p.kind === target.kind);
      if (!latest) { setPackageMissing(true); reportError('该包已不存在，请取消并返回列表。'); return; }
      setDb(next);
      if (mode === 'manage') setManage(latest); else setArchive(latest);
      setPackageMissing(false);
      setConflictDb(null);
      dismissError();
    } catch (e) {
      if (scope === errorScope.current) reportError(`重新读取失败：${userErrorMessage(e, '请稍后重试。')}`);
    } finally { if (scope === errorScope.current) setBusy(false); }
  };
  const rereadConfirmation = async (phase: ConfirmPhase) => {
    const scope = errorScope.current;
    setBusy(true);
    try {
      const next = await repo.read();
      if (scope !== errorScope.current || confirmPhase.current !== phase) return;
      const latest = next.drafts.find(d => d.id === phase.draft.id && d.submissionKey === phase.draft.submissionKey);
      if (!latest) throw new Error('草稿已不存在，请返回列表查看。');
      const linked = latest.createdExperimentId && next.experiments.find(e => e.id === latest.createdExperimentId && e.submissionKey === latest.submissionKey);
      if (latest.createdExperimentId && !linked) throw new Error('实验暂时无法读取，请稍后重试。');
      setDb(next);
      setDraft(confirmationDraft(latest));
      const refreshed = { draft: structuredClone(latest), revision: next.revision };
      confirmPhase.current = refreshed;
      confirmationPhases.set(repo, refreshed);
      dismissError();
    } catch (e) {
      if (scope === errorScope.current) reportError(`重新读取失败：${userErrorMessage(e, '请稍后重试。')}`);
    } finally { if (scope === errorScope.current) setBusy(false); }
  };
  const saveStrategy = (copy: boolean, refresh = false) => {
    const packages = (['screen', 'entry', 'exit'] as PackageKind[]).map(k => slots[k]).filter((p): p is ManagedPackage => !!p); const strategy: StrategySnapshot = { id: baseStrategy ? (copy ? composeCopyId : baseStrategy.id) : crypto.randomUUID(), name: composeName, version: baseStrategy && !copy ? nextStrategyVersion(db.strategies, baseStrategy.id) : '1.0', packages, configuration, previewStatus: mockPreviewStatus, partialData: mockPreviewStatus === 'missing-data' && mockPartial, previewReason: mockPreviewReason, sourceStrategyId: copy ? baseStrategy?.id : baseStrategy?.sourceStrategyId, sourceStrategyVersion: copy ? baseStrategy?.version : baseStrategy?.sourceStrategyVersion, executable: true, publishedAt: new Date().toISOString().slice(0, 10) }; void action(async () => { const latest = refresh ? await repo.read() : db; if (refresh && baseStrategy && !copy) strategy.version = nextStrategyVersion(latest.strategies, baseStrategy.id); return repo.saveStrategy(strategy, latest.revision, allowArchived, baseStrategy?.id); }, () => {
      if (composeOrigin === 'wizard') {
        // Only cancellation returns to the trigger. A save starts at the updated selection.
        wizardReturn.current = null;
        focusWizardHeading.current = true;
        if (!baseStrategy) setDraft(d => d ? { ...d, selected: [...d.selected, strategyKey(strategy)] } : d);
        setScreen('wizard');
      }
      else {
        setDetailFocus(composeReturn.current);
        savedDetailReturn.current = true;
        savedReturnStrategyId.current = baseStrategy?.id;
        savedReturnStrategyKey.current = baseStrategy ? strategyKey(baseStrategy) : undefined;
        setDetailStack([]); setNestedFocus([]);
        detailTransition.current = { scroll: 0, opening: true };
        setScreen('library');
        setDetail(strategy);
      }
    });
  };
  const range = draft?.date ? (() => {
    try {
      return coverage(draft.date, draft.duration);
    }
    catch {
      return null;
    }
  })() : null;
  const startError = draft ? startSupportError(draft) : null;
  const invalidStartDate = !!draft?.date && !tradingDays.includes(draft.date);
  const invalidStartTime = !!draft && (!/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.time) || draft.time < '15:00');
  const invalidStartTimezone = !!draft && draft.timezone !== 'Asia/Shanghai';
  const visibleRange = draft?.date && !invalidStartDate && !invalidStartTime && !invalidStartTimezone ? range : null;
  const otherStartError = !!draft?.date && !!startError && !invalidStartDate && !invalidStartTime && !invalidStartTimezone && !(range?.incomplete && !draft.partial && range.actualEnd);
  const orderCounts = ordering ? (() => {
    const ids = new Set(ordering);
    const matches = (item: { id: string; kind: string }) => item.kind === tab && ids.has(item.id);
    return {
      strategies: db.referenceCoverage?.strategies === 'unknown' ? '—' : latestStrategies.filter(item => item.packages.some(matches)).length,
      experiments: db.referenceCoverage?.experiments === 'unknown' ? '—' : db.experiments.filter(item => item.combinations.some(c => c.strategy.packages.some(matches))).length,
    };
  })() : null;
  const referencesUnknown = db.referenceCoverage?.strategies === 'unknown' || db.referenceCoverage?.experiments === 'unknown';
  const composePackages = Object.values(slots).filter((p): p is ManagedPackage => !!p);
  const composeIssue = packageContractIssue(composePackages);
  const selectedArchived = composePackages.filter(p => db.packages.find(item => item.id === p.id)?.archived);
  const composeBlocked = busy || referencesUnknown || !composeName.trim() || !!composeIssue || new Set(composePackages.map(p => p.kind)).size !== 3 || composePackages.some(p => !p.parameters.trim() || !p.execution || !resolvePackage(db, p)) || Object.values(configuration).some(v => !v.trim()) || selectedArchived.some(p => !allowArchived || !baseStrategy || !db.strategies.some(s => s.id === baseStrategy.id && s.packages.some(old => old.id === p.id && old.version === p.version)));
  const configFields = ([['ranking', '排序'], ['allocation', '仓位分配'], ['rebalance', '再平衡'], ['priority', '冲突优先级'], ['execution', '执行口径'], ['feeSource', '费用来源']] as const).map(([key, label]) => ({ key, label, missing: !configuration[key].trim() }));
  const missingConfigCount = configFields.filter(field => field.missing).length;
  const previewBlocked = draft ? selected.some(key => { const f = draft.funds[key]; const strategy = db.strategies.find(s => strategyKey(s) === key); return !strategy || (previewState(strategy).status === 'failed' || (previewState(strategy).status === 'missing-data' && !acceptedPartial(strategy, draft.date, range?.actualEnd ?? '', draft.acceptedCoverage?.[key]))) || !f || !f.capital || !Number.isFinite(Number(f.capital)) || Number(f.capital) <= 0 || f.feePercent === '' || f.slippagePercent === '' || !Number.isFinite(Number(f.feePercent)) || !Number.isFinite(Number(f.slippagePercent)) || Number(f.feePercent) < 0 || Number(f.slippagePercent) < 0 || Number(f.feePercent) > 100 || Number(f.slippagePercent) > 100; }) : true;
  const hasPackages = db.packages.some(p => p.kind === tab);
  const errorContext = manage ? `管理${manage.name}` : archive ? `${archive.archived ? '恢复' : '归档'}${archive.name}` : detail ? `${detail.name}详情` : ordering && tab !== 'strategy' ? `${kinds[tab]}顺序` : screen === 'compose' ? `策略组装${composeName ? ` · ${composeName}` : ''}` : screen === 'wizard' ? `创建实验${draft?.name ? ` · ${draft.name}` : ''}` : screen === 'library' ? '策略库' : '我的实验';
  const saveOrder = (trigger: HTMLButtonElement) => {
    if (!ordering || tab === 'strategy' || busy || referencesUnknown || orderPositionError || ordering.length === 0 || orderSavePending.current) return;
    parkOrderFocus(trigger, trigger.closest<HTMLElement>('.catalog-order-footer, .catalog-error'));
    orderSavePending.current = true;
    const operation = action(() => repo.reorder(tab, ordering, db.revision), () => {
      orderWaitFocus.current = null; orderExitScroll.current = readScroll(); setPublishSort(false); setOrdering(null); setError(''); setOrderSaveFailed(false);
    }, message => setOrderSaveFailed(!message.includes('冲突') && !message.includes('顺序不完整') && !message.includes('跨组') && !message.includes('引用统计')), orderSaveFailed);
    const scope = errorScope.current;
    setOrderPending(trigger.closest('.catalog-order-footer') ? 'save-footer' : 'save-retry');
    void operation.finally(() => { orderSavePending.current = false; if (scope === errorScope.current) setOrderPending(null); });
  };
  const parkManagementFocus = (trigger: HTMLElement) => {
    const dialog = trigger.closest<HTMLElement>('.catalog-management-dialog');
    if (dialog?.contains(document.activeElement)) dialog.focus({ preventScroll: true });
  };
  const managementError = /^重新读取失败：[\s]*(?:读取失败[，,])?请稍后重试[。.]?$/.test(error)
    ? '重新读取失败' : error;
  const errorText = manage ? (busy ? <span role="status">正在重新读取…</span> : managementError) : orderSaveFailed ? <>{error === '保存失败，请稍后重试' ? '保存失败' : error === '保存结果暂时无法确认，请重试' ? '保存结果待确认' : error} · <span className="catalog-order-draft-retained">草稿保留</span></> : <>{errorContext}：{error}</>;
  const errorFeedback = error && <div ref={errorPanel} role="alert" aria-hidden={orderPending === 'save-footer' ? true : undefined} style={ordering && orderPending === 'save-footer' ? { visibility: 'hidden' } : undefined} tabIndex={-1} className={`catalog-error${ordering && orderPending ? ' catalog-order-waiting' : ''}`}>
      {ordering && orderPending ? <span className="catalog-order-pending-message"><span aria-hidden="true">{errorText}</span><span>{orderPending === 'read' ? '正在重新读取顺序…' : '正在保存顺序…'}</span></span> : <span tabIndex={manage ? 0 : undefined}>{errorText}</span>}
      {screen === 'compose' && baseStrategy && error.includes('冲突') && <><p>当前表单保留。来源版本：{baseStrategy?.name} v{baseStrategy?.version}；当前输入：{composeName}，{Object.values(slots).map(p => `${p?.name} v${p?.version}`).join(' / ')}。</p><p>库中同身份版本：{conflictDb ? conflictDb.strategies.filter(s => s.id === baseStrategy?.id).map(s => `v${s.version}（${s.packages.map(p => `${p.name} v${p.version}`).join(' / ')}）`).join('；') || '已不存在' : '读取中'}。请对照后选择保存方式。</p>{conflictDb && baseStrategy && (() => {
        const latest = conflictDb.strategies.filter(s => s.id === baseStrategy.id).sort((a,b) => b.version.localeCompare(a.version, undefined, {numeric:true}))[0];
        const format = (p: {name:string; version:string} | undefined) => p ? `${p.name} v${p.version}` : '未提供';
        const rows: [string, string, string, string][] = [
          ['名称', baseStrategy.name, composeName, latest?.name ?? '未提供'],
          ...(['screen','entry','exit'] as const).map(kind => [kinds[kind], format(baseStrategy.packages.find(p => p.kind === kind)), format(slots[kind]), format(latest?.packages.find(p => p.kind === kind))] as [string,string,string,string]),
          ...([['ranking','排序'],['allocation','仓位分配'],['rebalance','再平衡'],['priority','冲突优先级'],['execution','执行口径'],['feeSource','费用来源']] as const).map(([key,label]) => [label, baseStrategy.configuration?.[key] || '未提供', configuration[key] || '未提供', latest?.configuration?.[key] || '未提供'] as [string,string,string,string]),
        ];
        return <div className="catalog-conflict-table" role="region" aria-label="版本差异对照" tabIndex={0}><table><thead><tr><th>字段</th><th>编辑起始</th><th>当前输入</th><th>最新版本</th></tr></thead><tbody>{rows.map(([label,base,local,current]) => <tr key={label}><th scope="row">{label}</th><td>{base}</td><td>{local}</td><td>{current}</td></tr>)}</tbody></table></div>;
      })()}<button disabled={composeBlocked || !baseStrategy} onClick={() => saveStrategy(false, true)}>读取最新版本后保存同身份新版本</button><button disabled={composeBlocked || !baseStrategy} onClick={() => saveStrategy(true, true)}>读取最新版本后另存副本</button></>}
      {ordering && orderSaveFailed && <button className="primary" disabled={busy || orderPositionError} onClick={event => saveOrder(event.currentTarget)}>重试保存</button>}
      {!orderSaveFailed && !referencesUnknown && !error.includes('管理信息已更改') && error !== '请输入本组有效位置' && <button disabled={busy} onClick={event => {
        if (screen === 'wizard' && confirmPhase.current && confirmPhase.current.draft.id === draft?.id) void rereadConfirmation(confirmPhase.current);
        else if (manage) { parkManagementFocus(event.currentTarget); void rereadPackage(manage, 'manage'); }
        else if (archive) void rereadPackage(archive, 'archive');
        else if (screen === 'compose' && error.includes('冲突') && baseStrategy) void reloadConflict();
        else {
          const scope = errorScope.current;
          const restoreFocus = errorPanel.current?.contains(document.activeElement) ? errorReturnFocus.current : null;
          const rereadOrdering = !!ordering && tab !== 'strategy';
          if (rereadOrdering) parkOrderFocus(event.currentTarget, errorPanel.current);
          if (rereadOrdering) setOrderPending('read');
          setBusy(true);
          void repo.read().then(next => {
            if (scope !== errorScope.current) return;
            setDb(next);
            setConflictDb(null);
            if (rereadOrdering) {
              const order = next.packages.filter(p => p.kind === tab && !p.archived).sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.order - b.order).map(p => p.id);
              orderWaitFocus.current = null;
              pendingOrderReread.current = { scope, tab, order, previous: restoreFocus };
              setOrderPositionError(false);
              setOrderSelected(current => current && order.includes(current) ? current : order[0] ?? null);
              setOrdering(order);
              setError('');
            } else dismissError();
          }).catch(e => {
            if (scope === errorScope.current) {
              const reason = userErrorMessage(e, '请稍后重试。');
              reportError(rereadOrdering && /^读取失败[，,]请稍后重试[。.]?$/.test(reason) ? '重新读取失败，请稍后重试' : `重新读取失败：${reason}`);
            }
          }).finally(() => {
            if (scope !== errorScope.current) return;
            setBusy(false);
            if (rereadOrdering) setOrderPending(null);
            if (rereadOrdering) return;
            if (restoreFocus) requestAnimationFrame(() => {
              if (scope !== errorScope.current) return;
              if (restoreFocus && restoreFocus !== document.body && restoreFocus.isConnected && !restoreFocus.matches(':disabled')) restoreFocus.focus({ preventScroll: true });
            });
          });
        }
      }}>
        重新读取
      </button>}
    </div>;
  const unknownFeedback = referencesUnknown && <div className="catalog-error" role={manage && error ? "alert" : "status"} ref={manage && error ? errorPanel : undefined} tabIndex={manage && error ? -1 : undefined}><span tabIndex={manage ? 0 : undefined}>{manage ? (busy ? <span role={error ? "status" : undefined}>正在重新读取…</span> : error ? managementError : "引用统计暂不可用") : "部分引用统计暂不可用，重新读取后可保存。"}</span><button disabled={busy} onClick={event => {
    if (manage) parkManagementFocus(event.currentTarget);
    const scope = errorScope.current; setBusy(true);
    void repo.read().then(next => {
      if (scope !== errorScope.current) return;
      setDb(next);
      if (error.startsWith('重新读取失败：')) dismissError();
      if (detail && 'kind' in detail) { const latest = next.packages.find(p => p.id === detail.id && p.kind === detail.kind); if (latest) setDetail(latest); }
      if (archive) { const latest = next.packages.find(p => p.id === archive.id && p.kind === archive.kind); if (latest) setArchive(latest); else { setPackageMissing(true); reportError('该包已不存在，请取消并返回列表。'); } }
      if (manage) {
        const before = db.packages.find(p => p.id === manage.id && p.kind === manage.kind);
        const latest = next.packages.find(p => p.id === manage.id && p.kind === manage.kind);
        if (!latest) { setPackageMissing(true); reportError('该包已不存在，请取消并返回列表。'); }
        else if (!before || JSON.stringify([before.pinned, before.tags, before.note, before.archived, before.version]) !== JSON.stringify([latest.pinned, latest.tags, latest.note, latest.archived, latest.version])) { setPackageMissing(true); reportError('管理信息已更改，请取消并重新打开管理。'); }
      }
      if (ordering && tab !== 'strategy') setOrdering(next.packages.filter(p => p.kind === tab && !p.archived).sort((a,b) => Number(b.pinned) - Number(a.pinned) || a.order - b.order).map(p => p.id));
    }).catch(e => { if (scope === errorScope.current) reportError(`重新读取失败：${userErrorMessage(e, '请稍后重试。')}`); }).finally(() => { if (scope === errorScope.current) setBusy(false); });
  }}>重新读取</button></div>;
  const renderOrderFooter = (order: string[]) => {
    const id = orderSelected && order.includes(orderSelected) ? orderSelected : null;
    const index = id ? order.indexOf(id) : -1;
    const findPackage = (packageId: string) => db.packages.find(item => item.id === packageId && item.kind === tab);
    const selected = id ? findPackage(id) : undefined;
    const group = selected ? order.filter(item => findPackage(item)?.pinned === selected.pinned) : [];
    const position = id ? group.indexOf(id) + 1 : 0;
    const move = (direction: -1 | 1, trigger: HTMLButtonElement) => {
      if (!id) return;
      const next = [...order];
      [next[index], next[index + direction]] = [next[index + direction], next[index]];
      if (((direction === -1 && position === 2) || (direction === 1 && position === group.length - 1)) && document.activeElement === trigger) {
        orderNextFocus.current = direction === -1 ? 'down' : 'up';
      }
      setOrderPositionError(false);
      setOrdering(next);
    };
    const submitPosition = (input: HTMLInputElement, retainFocus: boolean) => {
      if (!id || !selected) return;
      const target = Number(input.value);
      if (!input.value.trim() || !Number.isInteger(target) || target < 1 || target > group.length) {
        setOrderPositionError(true);
        return;
      }
      setOrderPositionError(false);
      input.value = String(target);
      if (target === position) return;
      const next = order.filter(item => item !== id);
      const start = selected.pinned ? 0 : next.filter(item => findPackage(item)?.pinned).length;
      next.splice(start + target - 1, 0, id);
      if (retainFocus) orderNextFocus.current = 'position';
      setOrdering(next);
    };
    return <div className="catalog-order-footer" tabIndex={-1}>
      <button data-move="up" disabled={busy || !id || position <= 1} onClick={event => move(-1, event.currentTarget)}>上移</button>
      <button data-move="down" disabled={busy || !id || position >= group.length} onClick={event => move(1, event.currentTarget)}>下移</button>
      <button className="primary" disabled={busy || referencesUnknown || orderPositionError || order.length === 0} onClick={event => saveOrder(event.currentTarget)}>保存顺序</button>
      <button disabled={busy} onClick={() => { orderExitScroll.current = readScroll(); setOrdering(null); setOrderPositionError(false); clearTaskError(); }}>取消</button>
      <label className="catalog-order-position">移至第 <input
        aria-label={selected ? `${selected.name} 组内位置` : '组内位置'}
        aria-invalid={orderPositionError || undefined}
        aria-describedby={orderPositionError ? 'catalog-order-position-error' : undefined}
        type="number" min="1" max={group.length} key={`${id}-${selected?.pinned}-${position}`}
        defaultValue={position || ''} disabled={busy || !id}
        onKeyDown={event => {
          if (event.key === 'Enter') {
            event.preventDefault();
            submitPosition(event.currentTarget, true);
          }
        }}
        onBlur={event => submitPosition(event.currentTarget, false)}
      /> 位</label>
      <span className="catalog-order-feedback">
        {orderPositionError && <span id="catalog-order-position-error" role="alert">请输入本组有效位置</span>}
        <span className="catalog-order-save-status" role="status">{orderPending === 'save-footer' ? '正在保存顺序…' : ''}</span>
      </span>
    </div>;
  };
  return <StrategyShell strategySection={screen === 'library' || (screen === 'compose' && composeOrigin === 'library') ? 'library' : 'experiments'} onStrategySectionChange={section => { if (packageWrite.current || (ordering && busy)) return false; if (screen === section && !ordering) return true; pendingNavigation.current = screen === 'wizard' || screen === 'compose' || !!ordering; requestLeave(section); return !(screen === 'wizard' || screen === 'compose' || !!ordering); }} breadcrumb={screen === 'library' ? '策略台 / 策略库' : screen === 'wizard' ? '策略台 / 创建实验' : screen === 'compose' ? '策略台 / 组装策略' : '策略台 / 我的实验'} onNavigateRequest={href => { if (packageWrite.current || (ordering && busy)) return false; if (screen === 'wizard' || screen === 'compose' || !!ordering) { setLeaveFocus(document.activeElement as HTMLElement); setNavigateHref(href); setLeave(true); return false; } return true; }}><div className="catalog">
    <header className="catalog-header catalog-header-hidden" hidden>
      <div>

        <button onClick={() => requestLeave('back')}>
          返回实验
        </button>
        <button className={screen === 'experiments' ? 'active' : ''} onClick={() => requestLeave('experiments')}>
          我的实验
        </button>
        <button className={screen === 'library' ? 'active' : ''} onClick={() => requestLeave('library')}>
          策略库
        </button>
      </div>
      <small>
        模拟样本 · 本地保存
      </small>
    </header>

    {errorLocation === 'page' && unknownFeedback}
    {errorLocation === 'page' && screen !== 'wizard' && !ordering && errorFeedback}

    {screen === 'library' && <main ref={libraryPage} className="catalog-library-overview">
      <div className="catalog-library-heading"><h1 tabIndex={-1}>策略库</h1><p>管理完整策略与可复用的策略包</p></div>
      <div className="catalog-library-actions">{hasCurrentExperiment && <button onClick={() => requestLeave('back')}>返回实验</button>}<button id="catalog-new-strategy" className="primary" onClick={event => beginCompose('library', undefined, event.currentTarget)}>新建策略</button></div>
      <nav className="catalog-tabs" aria-label="策略库目录">{(['strategy', 'screen', 'entry', 'exit'] as const).map(k => <button id={`catalog-tab-${k}`} aria-pressed={tab === k} className={tab === k ? 'active' : ''} key={k} onClick={() => switchTab(k)}>{k === 'strategy' ? '完整策略' : kinds[k]}</button>)}</nav>
      <div className="catalog-library-search catalog-tools">
        <label>搜索策略、说明、标签或标识<span className="catalog-search-slot"><input ref={librarySearch} id="catalog-library-search" aria-label="搜索策略库" placeholder="搜索名称、说明、标签或标识" value={query} onChange={e => queryUpdate(() => setQuery(e.target.value))} />{query ? <button aria-label="清空搜索" onClick={() => { queryUpdate(() => setQuery('')); librarySearch.current?.focus({ preventScroll: true }); }}><X size={16}/></button> : <Search size={16} aria-hidden="true"/>}</span></label>
        <select id="catalog-lifecycle-filter" aria-label="生命周期" value={lifecycle} onChange={e => queryUpdate(() => setLifecycle(e.target.value))}>
          <option value="active">
            未归档
          </option>
          <option value="archived">
            已归档
          </option>
          <option value="all">
            全部生命周期
          </option>
        </select>
        <select id="catalog-source-filter" aria-label="来源" value={source} onChange={e => queryUpdate(() => setSource(e.target.value))}>
          <option value="all">
            全部来源
          </option>
          <option value="mock 样本">
            示例数据
          </option>
        </select>
        <input id="catalog-tag-filter" aria-label="标签" placeholder="标签" value={tag} onChange={e => queryUpdate(() => setTag(e.target.value))} />
        <button id="catalog-publish-sort" onClick={() => queryUpdate(() => { setDirection(x => tab !== 'strategy' && db.manualOrderKinds?.includes(tab) && !publishSort ? 'desc' : x === 'desc' ? 'asc' : 'desc'); setPublishSort(true); })}>
          {db.manualOrderKinds?.includes(tab as PackageKind) && !publishSort ? '手动顺序' : `发布时间 ${direction === 'desc' ? '↓' : '↑'}`}
        </button>
        {tab === 'strategy' ? <SelectPopover id="catalog-version-filter" label="版本范围" value={versionFilter} options={[{value:'latest',label:'最近版本'},{value:'all',label:'全部版本'}]} onChange={value => queryUpdate(() => setVersionFilter(value as 'latest' | 'all'))}/> : <button id="catalog-order-edit" onClick={() => { retainLibraryViewport(undefined, false, 'order'); setOrderPositionError(false); const ids = db.packages.filter(p => p.kind === tab && !p.archived).sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.order - b.order).map(p => p.id); setOrderSelected(ids[0] ?? null); setOrdering(ids); }}>
          整理顺序
        </button>}
      </div>

      {tab === 'strategy' ? (
      <div className="catalog-library-columns"><section className="catalog-strategy-list"><div className="catalog-section-title"><h2 tabIndex={-1}>完整策略</h2><small>{matchingStrategies.length} 个结果</small></div><div className="catalog-strategy-head"><span>名称</span><span>版本</span><span>三包组成</span><span>引用</span><span>操作</span></div>{matchingStrategies.slice((page - 1)*8,page*8).map(item => <div className="catalog-strategy-row" key={strategyKey(item)}><div><button id={`strategy-detail-${strategyKey(item)}`} className="link" onClick={() => openDetail(item)}>{item.name}</button><small>{item.packages.some(p => db.packages.find(x => x.id === p.id && x.kind === p.kind)?.archived) ? `使用的规则 ${item.packages.filter(p => db.packages.find(x => x.id === p.id && x.kind === p.kind)?.archived).map(p => p.name).join('、')} 已归档，请先恢复或替换，再加入新实验` : item.packages.some(p => !resolvePackage(db, p)) ? '锁定版本缺失，请替换后加入新实验' : item.executable ? strategyPurpose(item) || '可加入新实验' : '不可运行'}</small></div><span>v{item.version}</span><small>{item.packages.map(p => `${kinds[p.kind]} v${p.version}`).join(' · ')}</small><span>{db.referenceCoverage?.experiments === 'unknown' ? '—' : db.experiments.filter(e => e.combinations.some(c => c.strategy.id === item.id)).length} 个实验</span><button id={`strategy-edit-${strategyKey(item)}`} onClick={event => beginCompose('library', item, event.currentTarget)}>编辑</button></div>)}{matchingStrategies.length === 0 && <CatalogEmpty title={db.strategies.length ? "没有匹配的策略" : "策略目录为空"} guidance={db.strategies.length ? "调整搜索或筛选条件" : "新建策略以开始使用"} />}{matchingStrategies.length > 0 && <footer><button id="catalog-page-previous" disabled={page===1} onClick={event => turnLibraryPage(page-1, matchingStrategies.length, event.currentTarget)}>上一页</button> 第 {page} 页 <button id="catalog-page-next" disabled={page*8>=matchingStrategies.length} onClick={event => turnLibraryPage(page+1, matchingStrategies.length, event.currentTarget)}>下一页</button></footer>}</section>
      </div>
      ) : ordering ? <section className="catalog-panel catalog-order-panel">
        <div className="catalog-order-header"><div><h2>
          整理
          {kinds[tab]}
          顺序
        </h2>
        <p>
          {ordering.length ? `${ordering.length} 个包 · ${orderCounts?.strategies} 个完整策略引用 · ${orderCounts?.experiments} 个锁定实验` : `暂无可整理的${kinds[tab]}`}
        </p></div>{errorLocation === 'page' && errorFeedback}</div>
        <div className="catalog-order-columns"><span>包身份</span><span>当前版本</span><span>引用数</span><span>整理</span></div>
        {ordering.map(id => {
          const p = db.packages.find(x => x.id === id && x.kind === tab)!;
          return <div className="catalog-row catalog-order-row" data-order-id={id} key={id}>
            <label className="catalog-order-identity"><input type="checkbox" aria-label={`选择${p.name}`} checked={orderSelected === id} disabled={busy} onChange={() => { setOrderPositionError(false); setOrderSelected(orderSelected === id ? null : id); }} /><span>{p.name}</span></label>
            <span>v{p.version}</span><span className="catalog-order-count">{referenceStatistics!(p).latest}</span><span className={`catalog-order-badge ${p.pinned ? 'is-pinned' : ''}`}>{p.pinned ? '置顶' : '普通'}</span>
          </div>;
        })}
        <p className="catalog-order-hint">选中一个包后，可在置顶组或普通组内调整位置。</p>
        {renderOrderFooter(ordering)}
      </section> : <section className="catalog-package-list">
        <div className="catalog-section-title"><h2 tabIndex={-1}>{kinds[tab]}</h2><small>{matchingPackages.length} 个结果</small></div>
        <div className="catalog-row catalog-muted">
          <span>
            名称与说明
          </span>
          <span>
            版本 / 操作
          </span>
        </div>
        {matchingPackages.slice((page - 1) * 8, page * 8).map(item => <div className="catalog-row catalog-package-row" key={item.id + item.version}>
          <div>
            <button id={`catalog-item-${item.id}-${item.version}`} className="link" onClick={() => openDetail(item)}>
              {item.name}
            </button>
              {(item.pinned || item.archived) && <small className="catalog-package-state">{item.pinned ? '置顶' : ''}{item.archived ? '已归档' : ''}</small>}
              <div className="catalog-item-metadata">
                <p>{packagePurpose(item)}</p>
                {item.tags.length > 0 && <small>{item.tags.join(' / ')}</small>}
                <small>发布于 {item.publishedAt || '未知'}</small>
              </div>
          </div>
          <div>
            v
            {item.version}
            <small> · 引用策略 {referenceStatistics!(item).latest}</small>
            <button id={`package-detail-${item.id}`} onClick={() => openDetail(item)}>
              查看详情
            </button>
              <button id={`package-manage-${item.id}`} onClick={() => { setManagementFocus(document.activeElement as HTMLElement); managementIndex.current = matchingPackages.slice((page - 1) * 8, page * 8).findIndex(p => p.id === item.id); setManage(item); }}>
                管理
              </button>
              <button id={`package-archive-${item.id}`} onClick={event => { setManagementFocus(event.currentTarget); setArchive(item); }}>
                {item.archived ? '恢复' : '归档'}
              </button>
          </div>
        </div>)}
        {!matchingPackages.length && <CatalogEmpty title={hasPackages ? `没有匹配的${kinds[tab]}` : `暂无${kinds[tab]}`} guidance={hasPackages ? '调整搜索或筛选条件' : '可查看其他包目录'} />}
        {matchingPackages.length > 0 && <footer>
          <button id="catalog-page-previous" disabled={page === 1} onClick={event => turnLibraryPage(page - 1, matchingPackages.length, event.currentTarget)}>
            上一页
          </button>
          第 {page} 页
          <button id="catalog-page-next" disabled={page * 8 >= matchingPackages.length} onClick={event => turnLibraryPage(page + 1, matchingPackages.length, event.currentTarget)}>
            下一页
          </button>
        </footer>}
      </section>}
    </main>}

    {screen === 'experiments' && <main>
      <div className="catalog-library-heading">
        <div>
          <h1 tabIndex={-1}>
            我的实验
          </h1>
          <p>
            继续研究，或从一个新的历史起点开始
          </p>
        </div>
      </div>
      <div className="catalog-library-actions">{hasCurrentExperiment && <button onClick={() => requestLeave('back')}>返回实验</button>}<button id="catalog-new-experiment" className="primary" onClick={() => { clearTaskError(); focusWizardHeading.current = true; setDraft(freshDraft()); setScreen('wizard'); }}>新建实验</button></div>
      {recoverConfirmation && <button onClick={() => { const phase = confirmPhase.current; if (!phase) return; clearTaskError(); focusWizardHeading.current = true; setDraft(confirmationDraft(phase.draft)); setScreen('wizard'); }}>继续上次确认</button>}
      <section className="catalog-experiments-list">
        {readRunStatuses && db.experiments.some(e => runStatuses[e.id] === '未知') &&
          <div className="catalog-status-warning" role="status">部分实验状态暂时无法读取。
            <button type="button" onClick={() => setStatusAttempt(n => n + 1)}>重新读取状态</button>
          </div>}
        <label className="catalog-experiment-label" htmlFor="catalog-experiment-search">搜索实验</label>
        <div className="catalog-experiment-toolbar"><div className="catalog-experiment-search"><input ref={experimentSearch} id="catalog-experiment-search" placeholder="搜索实验名称" value={experimentQuery} onChange={e => { setExperimentQuery(e.target.value); setExperimentPage(1); setExperimentLayout(null); }} />{experimentQuery ? <button aria-label="清空搜索" onClick={() => { setExperimentQuery(''); setExperimentPage(1); setExperimentLayout(null); experimentSearch.current?.focus({ preventScroll: true }); }}><X size={16}/></button> : <Search size={16} aria-hidden="true" />}</div>
        <SelectPopover id="catalog-experiment-status" label="实验状态" value={experimentStatus} onChange={value => { setExperimentStatus(value); setExperimentPage(1); setExperimentLayout(null); }} options={[{value:'all',label:'全部状态'},{value:'draft',label:'草稿'},{value:'未开始',label:'未开始'},{value:'暂停',label:'暂停'},{value:'完成',label:'完成'},{value:'失败',label:'失败'},{value:'未知',label:'状态未知'}]}/><SelectPopover id="catalog-experiment-sort" label="实验排序" value={experimentSort} onChange={value => { setExperimentSort(value); setExperimentPage(1); setExperimentLayout(null); }} options={[{value:'recent',label:'最近更新'},{value:'oldest',label:'最早更新'}]}/></div>
        <div className="catalog-section-title">
          <h2 tabIndex={-1}>实验列表</h2>
          <small>{experimentItems.length} 条记录</small>
        </div>
        <div className="experiment-row experiment-head"><span>名称</span><span>状态</span><span>起点与期限</span><span>策略版本</span><span>下一步</span></div>
        <div ref={experimentRows} data-count={experimentItems.length} style={experimentLayout && experimentLayout.page === experimentPage && experimentLayout.query === experimentQuery && experimentLayout.status === experimentStatus && experimentLayout.sort === experimentSort && experimentLayout.count === experimentItems.length && experimentLayout.count > 8 ? { minHeight: experimentLayout.height } : undefined}>
        {experimentItems.slice((experimentPage - 1) * 8, experimentPage * 8).map(entry => entry.kind === 'draft' ? ((d: Draft) => (
          <div className={`experiment-row${d.selected.length > 1 ? ' experiment-row--multiple' : ''}`} key={d.id}>
            <strong>{d.name || '未命名草稿'}</strong>
            <span className="catalog-experiment-status catalog-experiment-status--draft">草稿 · 第 {d.step} 步</span>
            <span>{d.date || '起点未设置'} · {d.duration}</span>
            <div className="experiment-versions">
              {d.selected.length ? d.selected.map(key => {
                const strategy = db.strategies.find(item => strategyKey(item) === key);
                return <div key={key}>{strategy ? `${strategy.name} v${strategy.version}` : `锁定版本缺失：${key}，请继续编辑恢复`}</div>;
              }) : '未确认'}
            </div>
            <button id={`catalog-draft-resume-${d.id}`} onClick={() => { clearTaskError(); focusWizardHeading.current = true; setDraft(confirmationDraft(confirmPhase.current?.draft.id === d.id ? confirmPhase.current.draft : d)); setScreen('wizard'); }}>继续编辑</button>
          </div>
        ))(entry.item) : ((e: ExperimentSnapshot) => (
          <div className={`experiment-row${e.combinations.length > 1 ? ' experiment-row--multiple' : ''}`} key={e.id}>
            <strong>{e.name}</strong>
            <span className={`catalog-experiment-status catalog-experiment-status--${({'未开始': 'not-started', '暂停': 'paused', '完成': 'completed', '失败': 'failed', '未知': 'unknown'} as Record<string, string>)[runStatuses[e.id]] ?? 'loading'}`}>{runStatuses[e.id] ?? '读取中'}</span>
            <span>{e.t0} 至 {e.actualEnd}</span>
            <div className="experiment-versions">
              {e.combinations.map(c => <div key={c.id}>{`${c.strategy.name} v${c.strategy.version}`}</div>)}
            </div>
            <button id={`catalog-run-${e.id}`} onClick={() => openExperiment(e)}>{runStatuses[e.id] === '完成' ? '查看结果' : runStatuses[e.id] === '失败' ? '查看原因' : runStatuses[e.id] === '暂停' ? '继续观察' : '进入实验'}</button>
          </div>
        ))(entry.item))}
        </div>
        {experimentItems.length > 0 && <footer><button id="catalog-experiment-previous" disabled={experimentPage === 1} onClick={event => turnExperimentPage(experimentPage - 1, event.currentTarget, experimentItems.length)}>上一页</button> <span>第 <span className="catalog-experiment-page-number" style={{ width: `${String(Math.ceil(experimentItems.length / 8)).length}ch` }}>{experimentPage}</span> 页</span> <button id="catalog-experiment-next" disabled={experimentPage * 8 >= experimentItems.length} onClick={event => turnExperimentPage(experimentPage + 1, event.currentTarget, experimentItems.length)}>下一页</button></footer>}
        {(db.experiments.length > 0 || db.drafts.length > 0) && !db.drafts.some(d => !d.createdExperimentId && (experimentStatus === 'all' || experimentStatus === 'draft') && d.name.includes(experimentQuery)) && !db.experiments.some(e => (experimentStatus === 'all' || runStatuses[e.id] === experimentStatus) && e.name.includes(experimentQuery)) && <CatalogEmpty title="没有匹配的实验" guidance="调整搜索或状态筛选条件" />}
        {!db.experiments.length && !db.drafts.length && <CatalogEmpty title="还没有实验" guidance="新建实验以开始研究" />}
      </section>
    </main>}

    {screen === 'compose' && <main>
      <div className="catalog-title">
        <div>
          <h1 tabIndex={-1}>
            组装完整策略
          </h1>
          <p className="compose-subtitle">{baseStrategy ? '修改后可保存为新版本，也可创建独立副本' : '选择三个策略包，设置筛选、买入和卖出规则'}</p>
        </div>
        <button onClick={() => requestLeave(composeOrigin)}>
          取消
        </button>
      </div>
      {baseStrategy && <>
        <div className="compose-mode" aria-label="组装模式">
          <button type="button" aria-pressed={composeMode === 'edit'} onClick={() => setComposeMode('edit')}>编辑已有策略</button>
          <button type="button" aria-pressed={composeMode === 'copy'} onClick={() => setComposeMode('copy')}>复制历史版本</button>
        </div>
        <p className="compose-save-label">选择保存方式</p>
        <div className="compose-save-options">
          <div><strong>保存新版本</strong><p>同一策略身份 · 新版本号 · 历史实验不改写</p></div>
          <div><strong>创建副本</strong><p>独立策略 · 来源版本保留 · 可独立修改</p></div>
        </div>
      </>}
      <section className="catalog-panel compose-identity">
        <label>
          <span>策略名称</span>
          <input value={composeName} onChange={e => setComposeName(e.target.value)} />
        </label>
        {baseStrategy ? <>
          <div className="compose-source">
            <span>来源完整策略</span>
            <p><span className="compose-source-name">{baseStrategy.name}</span> · <span className="compose-source-id">{baseStrategy.id}</span> · <span className="compose-source-lock">v{baseStrategy.version} · 锁定来源版本</span></p>
          </div>
          <div className="compose-result-id">
            <span>{composeMode === 'copy' ? '副本新 ID' : '策略 ID'}</span>
            <output aria-label="预计策略 ID">{composeMode === 'copy' ? composeCopyId : baseStrategy.id}</output>
          </div>
          <div className="compose-actions compose-identity-actions">
            <button className={composeMode === 'edit' ? 'primary' : undefined} disabled={composeBlocked} onClick={() => saveStrategy(false)}>保存新版本</button>
            <button className={composeMode === 'copy' ? 'primary' : undefined} disabled={composeBlocked} onClick={() => saveStrategy(true)}>创建副本</button>
          </div>
        </> : <p>新建策略 · 创建独立的新策略身份</p>}
      </section>
      <div className="compose-slots-heading"><h2>三包配置</h2>{baseStrategy && <span>三包按当前配置保存，来源版本保持不变</span>}</div>
      <div className="compose-grid"><section className="compose-slots">
        {(['screen', 'entry', 'exit'] as PackageKind[]).map((k, i) => <div className={`catalog-slot compose-slot--${k}`} key={k}>
          <span className="compose-slot-number">{String(i + 1).padStart(2, '0')}</span><div className="compose-slot-content"><div className="compose-slot-summary">
            <h3>
              {kinds[k]}
            </h3>
            {slots[k] ? <>
              <strong>{slots[k]!.name}</strong>
              <p>标识：{slots[k]!.id} · 预设：{slots[k]!.preset} · 参数：
                <bdi className={(slots[k]!.parameters?.trim().length ?? 0) > 80 ? 'compose-slot-long' : undefined}
                  ref={node => {
                    if (!node || !node.classList.contains('compose-slot-long')) return;
                    const sync = () => {
                      if (node.scrollHeight > node.clientHeight) { node.tabIndex = 0; node.setAttribute('aria-label', `${kinds[k]}参数摘要，可滚动`); }
                      else { node.removeAttribute('tabindex'); node.removeAttribute('aria-label'); }
                    };
                    sync();
                    if (typeof ResizeObserver === 'undefined') return;
                    const observer = new ResizeObserver(sync); observer.observe(node);
                    return () => observer.disconnect();
                  }}>
                  {(slots[k]!.parameters?.trim() || '未提供').split(/(?<=[；;，])/u).map((part, index) =>
                    <bdi className="compose-slot-amount" key={index}>{part}</bdi>)}
                </bdi>{' '}
                <span style={{display:'inline-block', maxWidth:'100%'}}>· 来源：{packageLabel(slots[k]!, slots[k]!.source)}</span>
              </p>
            </> : <p>尚未选择</p>}
            </div><div className="compose-slot-controls"><SelectPopover id={`compose-version-${k}`} label={`${kinds[k]}版本`} value={slots[k]?.version ?? ''} disabled={!slots[k]} placeholder="版本不可用" options={slots[k] ? packageVersions(db, slots[k]!).map(p => ({value:p.version, label:`v${p.version}`})) : []} onChange={version => { if (version === slots[k]?.version) return; const selected = slots[k] && packageVersions(db, slots[k]!).find(p => p.version === version); if (selected) setSlots(v => ({...v, [k]:selected})); }}/>
            <button id={`choose-package-${k}`} onClick={e => { inspectTrigger.current = e.currentTarget; setInspectKind(k); setInspectVisible(true); setInspectRequest(null); setChooseKind(k); }}>{slots[k] ? '更换包' : '选择包'}</button>
            <button disabled={!slots[k]} onClick={e => { inspectTrigger.current = e.currentTarget; setInspectKind(k); setInspectVisible(true); setInspectRequest({ scroll: readScroll() }); }}>查看说明</button>
            <button disabled={!slots[k]} onClick={() => setEditParameters(v => ({...v, [k]: !v[k]}))}>{editParameters[k] ? "收起参数" : "编辑参数"}</button>
            <div className="compose-override-controls"><label><input type="checkbox" aria-label={`${kinds[k]}覆盖预设`} disabled={!slots[k]} checked={slots[k]?.presetParameters !== undefined} onChange={e => { if (e.target.checked) setEditParameters(v => ({...v, [k]:true})); setSlots(v => { const slot = v[k]; if (!slot) return v; const {presetParameters, ...rest} = slot; return {...v, [k]: e.target.checked ? {...slot, presetParameters:slot.parameters} : {...rest, parameters:presetParameters ?? slot.parameters}}; }); }}/>覆盖预设</label>
            <button aria-label={`${kinds[k]}恢复预设`} disabled={!slots[k] || slots[k]?.presetParameters === undefined} onClick={event => { const checkbox = event.currentTarget.parentElement?.querySelector<HTMLInputElement>('input[type=checkbox]'); checkbox?.focus({ preventScroll: true }); setSlots(v => { const slot = v[k]; if (!slot) return v; const {presetParameters, ...rest} = slot; return {...v, [k]:{...rest, parameters:presetParameters ?? slot.parameters}}; }); }}>恢复预设</button></div></div>
            {composeIssue?.slots[k]?.map(message => <p className="compose-slot-warning" key={message}>{message}</p>)}
            {editParameters[k] && <div className="compose-parameter-editor"><label>{kinds[k]}参数<input aria-label={`${kinds[k]}参数`} disabled={!slots[k]} readOnly={slots[k]?.presetParameters === undefined} value={slots[k]?.parameters ?? ''} onChange={e => setSlots(v => v[k] ? {...v, [k]:{...v[k]!, parameters:e.target.value}} : v)}/></label></div>}
          </div>
        </div>)}
      </section><aside ref={inspectPanel} className="catalog-panel compose-inspect">
        <h2 aria-label={`${kinds[inspectKind]}策略包 · 只读`}>{kinds[inspectKind]}策略包 <span className="compose-inspect-readonly">只读</span></h2>
        {inspectVisible && slots[inspectKind] ? (() => {
          const selected = slots[inspectKind]!;
          const locked = baseStrategy?.packages.find(p => p.kind === inspectKind);
          const changedPackage = !!locked && locked.id !== selected.id;
          const changedVersion = !!locked && !changedPackage && locked.version !== selected.version;
          const state = !baseStrategy ? '新建策略' : !locked ? '来源包缺失' : changedPackage ? '已更换包' : changedVersion ? '已更换版本' : '沿用来源版本';
          const purpose = packagePurpose(selected);
          const combinedPurpose = purpose === selected.parameters?.trim() && purpose !== '未提供';
          return <>
            <div key={`${inspectKind}:${selected.id}:${selected.version}`} className="compose-inspect-body" tabIndex={0} aria-label={`${kinds[inspectKind]}说明`}>
              <p className="compose-inspect-name">{selected.name || '未提供'}</p>
              <p className="compose-inspect-version">当前版本 v{selected.version} · {selected.id}</p>
              {!combinedPurpose && <p>用途：{purpose}</p>}
              <p>输入：{interfaceLabel(selected.interfaceInput)}</p>
              <div className="compose-inspect-reference">
                <p><strong>锁定引用</strong>：{baseStrategy ? <>{baseStrategy.name} · <span className="compose-inspect-reference-version">v{baseStrategy.version}（来源版本）</span></> : '新策略 · 尚未保存'}</p>
                {locked && (changedPackage || changedVersion) && <p>来源包：{locked.name} · v{locked.version} · {locked.id}</p>}
                <p>{combinedPurpose ? '用途及有效参数：' : '有效参数：'}{selected.parameters?.trim() || '未提供'}</p>
                <p>数据来源：{packageLabel(selected, selected.source) || '未提供'}</p>
                <p className="compose-inspect-return">返回来源：策略组装 · {state}</p>
              </div>
            </div>
            <div className="compose-actions"><button onClick={() => openDetail(selected)}>完整说明</button><button onClick={closeInspection}>关闭详情</button></div>
          </>;
        })() : <p>{inspectVisible ? '尚未选择策略包' : '详情已关闭'}</p>}
      </aside></div>
      <div className="catalog-panel compose-version-result">
        {baseStrategy ? <p className="compose-version-summary">
          <span>版本结果：{composeMode === 'copy' ? '创建副本' : '保存新版本'}后为 v{composeMode === 'copy' ? '1.0' : nextStrategyVersion(db.strategies, baseStrategy.id)}；</span>
          <span>来源 {baseStrategy.name} · v{baseStrategy.version} 保持不变。</span>
        </p> : <p>版本结果：创建独立策略，首次版本为 v1.0。</p>}
        {baseStrategy && <p className="compose-version-identity">
          <span>预计策略 ID：{composeMode === 'copy' ? composeCopyId : baseStrategy.id}</span>
          <span aria-hidden="true">预计策略 ID：{composeMode === 'copy' ? baseStrategy.id : composeCopyId}</span>
        </p>}
        {baseStrategy && <p>历史实验继续锁定原版本，不复制成交、持仓或收益。</p>}
      </div>
      <section className="catalog-panel compose-config"><div className="compose-config-heading">
        <h2>策略配置</h2>
        <span className={missingConfigCount ? undefined : 'complete'}>{missingConfigCount ? `${configFields.length} 项必填，还需填写 ${missingConfigCount} 项` : `${configFields.length} 项必填，已填写完整`}</span>
      </div>
        <div className="catalog-form">
          {configFields.map(({key, label, missing}) => <label key={key}>
            <span>{label}{missing && <span className="compose-config-missing" aria-hidden="true">待填写</span>}</span>
            <input aria-label={label} required value={configuration[key]} onChange={e => setConfiguration(v => ({ ...v, [key]: e.target.value }))} />
          </label>)}
        </div>

        {baseStrategy && selectedArchived.length > 0 && <label><input type="checkbox" checked={allowArchived} onChange={e => setAllowArchived(e.target.checked)} />明确沿用原归档包的历史版本；新实验仍需恢复或替换。</label>}
        {composeIssue && <p role="alert">{composeIssue.message}</p>}
        {!baseStrategy && <div className="compose-actions"><button className="primary" disabled={composeBlocked} onClick={() => saveStrategy(false)}>保存策略</button></div>}
      </section>
    </main>}

    {screen === 'wizard' && draft && <main className={draft.step === 2 ? 'wizard-select-page' : undefined}>
      <div className="catalog-title">
        <div>
          <h1 ref={wizardHeading} tabIndex={-1}>
            {['我的实验 · 新建实验', '我的实验 · 选择策略', '我的实验 · 预览组合', '我的实验 · 确认创建'][draft.step - 1]}
          </h1>
          <p>
            {['四步流程：设置起点 → 选择策略 → 预览组合 → 确认创建。', '可从草稿继续选择，也可以新建策略。创建后需手动开始观察。', '检查起点时可知的候选与目标仓位；预览不会创建实验，也不会产生交易。', '锁定完整策略版本、时间、资金与执行假设；确认失败保留全部输入。'][draft.step - 1]}
          </p>
        </div>
        <button onClick={() => requestLeave('experiments')}>
          离开
        </button>
      </div>
      <nav className="wizard-steps" ref={wizardSteps}>
        {['设置起点', '选择策略', '预览组合', '确认创建'].map((label, i) => <span className={draft.step === i + 1 ? 'active' : draft.step > i + 1 ? 'complete' : 'pending'} key={label}><b>{draft.step > i + 1 ? '✓' : i + 1}</b><span>{label}<small>{draft.step === i + 1 ? '当前步骤' : draft.step > i + 1 ? '已完成' : '待进入'}</small></span></span>)}
      </nav>
      {draft.sourceExperimentId && (() => {
        const source = db.experiments.find(e => e.id === draft.sourceExperimentId);
        const labelContext = source ?? { id: draft.sourceExperimentId, name: `来源实验不可读取（${draft.sourceExperimentId}）`, combinations: [] };
        const seen = draft.seenSources ?? [];
        const latestThrough = seen.reduce((latest, item) => item.through > latest ? item.through : latest, '');
        return <section className="derived-source" aria-label="实验来源">
          <h2>实验来源</h2>
          <p><strong>源实验：</strong>{source?.name ?? `不可读取（${draft.sourceExperimentId}）`}</p>
          <p><strong>源组合 / 锁定版本：</strong>{draft.sourceCombinationIds?.length ? draft.sourceCombinationIds.map(id => { const combination = source?.combinations.find(c => c.id === id); return <span key={id}>{combination ? `${combination.strategy.name} v${combination.strategy.version}` : `不可读取（${id}）`} </span>; }) : '未保留组合标识'}</p>
          <p><strong>已看历史：</strong>{seen.length ? `截至 ${latestThrough} · ${seen.length} 条记录` : '暂无已保存的已看记录'}</p>
          {seen.length > 0 && <details><summary>查看已看记录</summary>{seen.map((item, i) => <div key={i}>{seenSourceLabel(item, labelContext, db.experiments)}</div>)}</details>}
        </section>;
      })()}
      {draft.sourceCoverageBias?.map((raw, i) => { const b = biasLabels(raw); return <p className="catalog-note" key={i}>来源覆盖偏差（示例数据）：剩余 {b.remaining.join('、')}；缺失 {b.missing.join('、')}；{b.packageName} / {b.capability} / {b.start} 至 {b.end}。历史可知：{b.historical}；证券池：{b.universe}；交易模型：{b.trading}。</p>; })}
      <section className="catalog-panel wizard-body">
        {draft.step !== 1 && startError && <p role="alert" className="catalog-note">{startError} 请返回设置起点修改，已填写内容会保留。</p>}

        {draft.step === 1 && <>
          <h2>
            第 1 步 · 设置起点
          </h2>
          <p>
            选择交易日和收盘后的时间，确定研究范围。
          </p>
          <div className="catalog-form wizard-name-field">
            <label>
              实验名称
              <input value={draft.name} onChange={e => changeDraft({ name: e.target.value })} />
            </label>
          </div>
          <div className="catalog-form wizard-start-fields">
            <div className="wizard-start-field"><StartCalendar value={draft.date} onChange={date => changeDraft({ date })} days={tradingDays} describedBy="wizard-start-help" invalid={invalidStartDate} />
              <p id="wizard-start-help" role={invalidStartDate ? 'alert' : undefined} className={`wizard-start-help${invalidStartDate ? ' is-invalid' : ''}`}>{invalidStartDate ? '起点须为可用交易日。' : !draft.date ? '请选择起始日期。' : ''}</p>
            </div>
            <div className="wizard-start-field"><label>
              起始时间
              <input type="time" aria-describedby="wizard-time-help" aria-invalid={invalidStartTime} value={draft.time} onChange={e => changeDraft({ time: e.target.value })} />
            </label><p id="wizard-time-help" role={invalidStartTime ? 'alert' : undefined} className={`wizard-start-help${invalidStartTime ? ' is-invalid' : ''}`}>{invalidStartTime ? '起点时间须为 15:00 或之后。' : ''}</p></div>
            <div className="wizard-start-field"><label>
              业务时区
              <select value={draft.timezone} aria-describedby="wizard-timezone-help" aria-invalid={invalidStartTimezone} onChange={e => changeDraft({ timezone: e.target.value })}>
                {invalidStartTimezone && <option value={draft.timezone} disabled>{draft.timezone || '不支持的时区'}</option>}
                <option>
                  Asia/Shanghai
                </option>
              </select>
            </label><p id="wizard-timezone-help" role={invalidStartTimezone ? 'alert' : undefined} className={`wizard-start-help${invalidStartTimezone ? ' is-invalid' : ''}`}>{invalidStartTimezone ? '起点须使用上海时区。' : ''}</p></div>
            <div className="wizard-start-field"><label>
              期限
              <select value={draft.duration} aria-describedby="wizard-duration-help" onChange={e => changeDraft({ duration: e.target.value })}>
                {['1周', '1个月', '3个月', '半年', '1年'].map(x => <option key={x}>
                  {x}
                </option>)}
              </select>
            </label><p id="wizard-duration-help" role={otherStartError ? 'alert' : undefined} className={`wizard-start-help${otherStartError ? ' is-invalid' : ''}`}>{otherStartError ? startError : ''}</p></div>
          </div>
          <div className="wizard-start-grid"><section className="wizard-summary wizard-range-panel"><h3>区间口径</h3>
          <p className="wizard-start-description">按期限计算名义终点，实际取不晚于该日的最后一个完整交易日。</p>
          <dl className="wizard-range-lines">
            <div className="wizard-range-line"><dt>名义终点</dt><dd>{visibleRange?.nominalEnd || '待确定'}</dd></div>
            <div className="wizard-range-line"><dt>实际完整交易日</dt><dd className={visibleRange?.actualEnd ? 'wizard-actual-end' : undefined}>{visibleRange ? visibleRange.actualEnd || '无' : '待确定'}</dd></div>
            <div className="wizard-range-line"><dt>交易日</dt><dd>{visibleRange ? `${visibleRange.count} 个` : '待确定'}</dd></div>
            </dl>
            <p className="wizard-start-description">未完成日线不会进入信号。</p>
            <div className="wizard-partial-slot">{visibleRange?.incomplete && <label role={!draft.partial ? 'alert' : undefined}>
              <input type="checkbox" checked={draft.partial} onChange={e => changeDraft({ partial: e.target.checked })} />
              起点数据不足，明确选择部分区间
            </label>}</div>
          </section><section className="wizard-summary wizard-market-panel"><h3>市场与数据范围</h3><p className="wizard-start-description">资金和费率在选择策略后按组合设定。</p><div className="catalog-form">
            <label>
              市场
              <select value={draft.market} onChange={e => changeDraft({ market: e.target.value })}>
                <option>
                  A股
                </option>
              </select>
            </label>
            <label>
              证券池
              <select value={draft.universe} onChange={e => changeDraft({ universe: e.target.value })}>
                <option>
                  沪深300
                </option>
              </select>
            </label>
          </div>
          <p className="wizard-start-description">
            示例数据覆盖 {tradingDays[0]} 至 {tradingDays.at(-1)}，不代表真实行情。
          </p>
          </section></div>
        </>}

        {draft.step === 2 && <>
          <div className="catalog-title">
            <div>
              <h2>
                第 2 步 · 选择完整策略
              </h2>
              <p>
                按名称或版本搜索完整策略。创建实验时会锁定三个策略包的版本，每组本金独立。
              </p>
            </div>
          </div>
          <div className="wizard-filters"><label>搜索完整策略<span className="catalog-search-slot"><input ref={wizardSearch} aria-label="搜索完整策略" value={wizardQuery} onChange={e => setWizardQuery(e.target.value)} placeholder="搜索名称、版本或标识" />{wizardQuery ? <button aria-label="清空策略搜索" onClick={() => { setWizardQuery(''); wizardSearch.current?.focus({ preventScroll: true }); }}><X size={16}/></button> : <Search size={16} aria-hidden="true"/>}</span></label><select aria-label="策略版本" value={wizardVersions} onChange={e => setWizardVersions(e.target.value as typeof wizardVersions)}><option value="all">所有版本</option><option value="latest">最近版本</option></select><select aria-label="策略生命周期" value={wizardLifecycle} onChange={e => setWizardLifecycle(e.target.value as typeof wizardLifecycle)}><option value="active">仅未归档</option><option value="all">全部生命周期</option><option value="archived">已归档</option></select><button id="wizard-compose" onClick={beginWizardCompose}>＋ 新建策略</button></div>
          <div className="wizard-choice-grid"><div className="wizard-summary wizard-selection-list"><h3>完整策略列表</h3><p className="wizard-choice-description">完整策略及其版本，三包摘要可核对。</p><div className="wizard-strategy-head"><span>完整策略</span><span>版本</span><span>选择</span></div>
          {!(wizardVersions === 'all' ? db.strategies : latestStrategies).some(s => { const archived = s.packages.some(p => db.packages.find(x => x.id === p.id)?.archived); return (wizardLifecycle === 'all' || (wizardLifecycle === 'archived' ? archived : !archived)) && `${s.name} ${s.id} ${s.version}`.toLowerCase().includes(wizardQuery.toLowerCase()); }) && <><CatalogEmpty title="没有匹配的策略，请调整搜索或筛选条件。" guidance="可清空搜索或更改筛选条件" />{wizardQuery && <button onClick={clearWizardSearchFromEmpty}>清空搜索</button>}</>}
          {(wizardVersions === 'all' ? db.strategies : latestStrategies).filter(s => { const archived = s.packages.some(p => db.packages.find(x => x.id === p.id)?.archived); return (wizardLifecycle === 'all' || (wizardLifecycle === 'archived' ? archived : !archived)) && `${s.name} ${s.id} ${s.version}`.toLowerCase().includes(wizardQuery.toLowerCase()); }).map(s => {
            const key = strategyKey(s);
            const preflight = previewState(s);
            const archivedPackage = s.packages.find(p => db.packages.find(x => x.id === p.id)?.archived);
            const unavailableReason =
              preflight.status === 'failed' || (preflight.status === 'missing-data' && !partialDiagnostic(s, draft.date, range?.actualEnd ?? ''))
                ? preflight.reason || '缺少运行所需数据，请选择其他策略。'
                : archivedPackage ? `${archivedPackage.name} 已归档，请恢复或替换。`
                : s.packages.some(p => !resolvePackage(db, p)) ? '策略包的锁定版本缺失，请更换策略包。'
                : !s.configuration || Object.values(s.configuration).some(v => !v.trim()) ? '策略配置不完整，请在策略库中补全。'
                : !s.executable ? '该版本不可运行，请选择其他版本或策略。'
                : '';
            const unavailable = Boolean(unavailableReason);
            const requiredData = [...new Set(s.packages.flatMap(p =>
              (p.dataRequirements ?? []).map(requirement => packageLabel(p, requirement))
            ))].join('、');
            return <div className={`catalog-row wizard-strategy-row ${selected.includes(key) ? "selected" : ""}`} key={key}>
              <div className="wizard-strategy-name">
                <strong>
                  {s.name}
                </strong><span className="wizard-strategy-version">v{s.version}</span>
                <p>
                  {s.packages.map(p => `${p.name} v${p.version}`).join(' / ')}
                </p>
                {!unavailable && (preflight.status === 'ready' || preflight.status === 'empty') && (
                  <p>{requiredData} · {preflight.status === 'empty' ? '可运行，暂无候选，保留现金' : '可运行'}</p>
                )}
                {preflight.status === 'missing-data' && <div><p>历史可知数据：{s.partialData ? '示例标的 B 日线不可知，A 可评估' : '必需数据缺失'}；证券池：{s.partialData ? '示例集合 A、B，B 不可评估' : '覆盖未知'}；交易模型：示例收盘信号、下一可交易开盘，真实覆盖未知。</p><p>包 {s.packages[0]?.name} · 能力示例历史日线 · 缺口 {draft.date} 至 {range?.actualEnd || '未知'}</p><button onClick={() => changeDraft({step: 1})}>更换区间</button><button onClick={() => beginCompose('wizard', s)}>更换包</button>{partialDiagnostic(s, draft.date, range?.actualEnd ?? '') && <label><input type="checkbox" checked={!!acceptedPartial(s, draft.date, range?.actualEnd ?? '', draft.acceptedCoverage?.[key])} onChange={e => changeDraft({acceptedCoverage: {...draft.acceptedCoverage, [key]: e.target.checked ? ['Mock 示例标的 A'] : []}})} />明确按剩余集合运行：示例标的 A；缺失示例标的 B，存在覆盖偏差</label>}</div>}
                {unavailable && <small>{unavailableReason}</small>}
              </div>
              <div className="wizard-strategy-actions">
                <button onClick={() => openDetail(s)}>
                  查看详情
                </button>
                <label><input type="checkbox" aria-label={`选择 ${s.name} v${s.version}`} disabled={unavailable} checked={selected.includes(key)} onChange={e => changeDraft({ selected: e.target.checked ? [...selected, key] : selected.filter(x => x !== key) })} />{selected.includes(key) ? '已选' : '选择'}</label>
              </div>
            </div>;
          })}<div className="wizard-create-prompt"><div><span>找不到合适的完整策略？</span><button id="wizard-compose-bottom" onClick={beginWizardCompose}>新建策略</button></div><p>新建完成后返回本步，已选策略与独立本金不丢失。</p></div></div><aside className="wizard-summary wizard-selection-summary"><h3>本次选择</h3><p className="wizard-choice-description">各策略独立设置本金与费用，区间来自第 1 步。</p><small>选择区间 / T0</small><p>{draft.date} {draft.time} · {draft.timezone}</p><small>已选完整策略</small><div className="wizard-selected-chips" ref={selectedChips}>{selected.length ? selected.map(key => { const strategy = db.strategies.find(item => strategyKey(item) === key); return <span className="wizard-selected-item" key={key}>{strategy ? `${strategy.name} · v${strategy.version}` : `锁定版本缺失：${key}，请移除后重新选择`}<button aria-label={`移除 ${strategy ? `${strategy.name} v${strategy.version}` : key}`} onClick={() => { focusChipIndex.current = selected.indexOf(key); changeDraft({selected: selected.filter(id => id !== key)}); }}>×</button></span>; }) : <p>尚未选择策略</p>}</div><small>三包锁定摘要</small>{selected.map(key => { const strategy = db.strategies.find(item => strategyKey(item) === key); return <p key={key}>{strategy ? `${strategy.name}：${strategy.packages.map(p => `${kinds[p.kind]} v${p.version}`).join(' · ')}` : `锁定版本缺失：${key}，请移除后重新选择`}</p>; })}<div className="wizard-funds-grid">{selected.map(key => { const s = db.strategies.find(item => strategyKey(item) === key); const f = draft.funds[key] ?? emptyFunds(); return <section key={key}><h4>{s ? `${s.name} · v${s.version}` : `锁定版本缺失：${key}`}</h4>                <div className="catalog-form">
                  <label>
                    独立本金
                    <input type="number" min="0" value={f.capital} onChange={e => chooseFunds(key, { capital: e.target.value })} placeholder="请输入" />
                  </label>
                  <label>
                    币种
                    <select value={f.currency} onChange={e => chooseFunds(key, { currency: e.target.value })}>
                      <option>
                        CNY
                      </option>
                    </select>
                  </label>
                  <label>
                    费用 %
                    <input type="number" min="0" value={f.feePercent} onChange={e => chooseFunds(key, { feePercent: e.target.value })} placeholder="请输入" />
                  </label>
                  <label>
                    滑点 %
                    <input type="number" min="0" value={f.slippagePercent} onChange={e => chooseFunds(key, { slippagePercent: e.target.value })} placeholder="请输入" />
                  </label>
                  <label>
                    份额约束
                    <select value={f.shareRule} onChange={e => chooseFunds(key, { shareRule: e.target.value as Funds['shareRule'] })}>
                      <option value="whole">
                        整股
                      </option>
                      <option value="fractional">
                        分股
                      </option>
                    </select>
                  </label>
                </div></section>; })}</div></aside></div>
        </>}

        {draft.step === 3 && !startError && <>
          <h2>
            第 3 步 · 预览组合
          </h2>
          <p>
            数据截止 / T0：{draft.date} {draft.time} · {draft.timezone}。仅使用当时已结束的数据。候选为示例，真实行情覆盖未知。
          </p>
          <div className="wizard-preview-grid">{selected.map(key => {
            const s = db.strategies.find(x => strategyKey(x) === key); const f = draft.funds[key] ?? emptyFunds(); if (!s) return <p role="alert" key={key}>锁定版本缺失：{key}，请返回选择策略并移除后重新选择。</p>; return <article className="catalog-slot wizard-preview-slot" key={key}>
              <div>
                <h3>
                  {s?.name}{' · v'}{s?.version}
                </h3>
                {previewState(s).status === 'empty' ? <><p>无候选：{previewState(s).reason}；范围 {draft.date} 至 {range?.actualEnd ?? '未知'}。</p><div className="wizard-preview-table" role="region" aria-label={`${s.name} 现金预览`}><div className="wizard-preview-head"><span>组合</span><span>目标仓位</span><span>实际持仓（T0）</span><span>数据截止</span></div><div><span>现金 <small>· 起点尚未成交</small></span><span>100%</span><span>100%</span><span>{draft.date}</span></div></div><div className="wizard-preview-t0">T0 · 0 持仓 · 100% 现金</div></> : previewState(s).status !== 'ready' && !acceptedPartial(s, draft.date, range?.actualEnd ?? '', draft.acceptedCoverage?.[key]) ? <><p role="alert">{previewState(s).status === 'failed' ? '预览计算失败' : '缺少必要数据'}：{previewState(s).reason}，不能继续创建。候选与目标尚未生成；起点实际尚未成交，持仓为 0、现金为 100%。</p>{previewState(s).status === 'missing-data' && <><p>历史可知数据：{s.partialData ? '示例标的 B 日线不可知，A 可评估' : '必需数据缺失'}；证券池：{s.partialData ? '示例集合 A、B，B 不可评估' : '覆盖未知'}；交易模型：示例收盘信号、下一可交易开盘，真实覆盖未知。</p><p>包 {s.packages[0]?.name ?? '未知'} · 能力示例历史日线 · 缺口 {draft.date} 至 {range?.actualEnd || '未知'}</p>{partialDiagnostic(s, draft.date, range?.actualEnd ?? '') && <label><input type="checkbox" checked={!!acceptedPartial(s, draft.date, range?.actualEnd ?? '', draft.acceptedCoverage?.[key])} onChange={e => changeDraft({acceptedCoverage: {...draft.acceptedCoverage, [key]: e.target.checked ? ['Mock 示例标的 A'] : []}})} />明确按剩余集合运行：示例标的 A；缺失示例标的 B，存在覆盖偏差</label>}</>}<div className="wizard-preview-actions"><button onClick={() => changeDraft({step: 2})}>返回策略</button><button onClick={() => changeDraft({step: 1})}>更换区间</button><button onClick={() => beginCompose('wizard', s)}>更换包</button></div></> : <><div className="wizard-preview-table" role="region" aria-label={`${s.name} 候选与持仓预览`} tabIndex={0}><div className="wizard-preview-head"><span>候选标的 / 原因</span><span>目标仓位</span><span>实际持仓（T0）</span><span>数据截止</span></div><div><span>示例标的 A<br/><small>入围依据：{s.packages[0]?.parameters}</small></span><span>50%</span><span>0%</span><span>{draft.date}</span></div><div><span>现金 <small>· 起点尚未成交</small></span><span>50%</span><span>100%</span><span>T0</span></div></div><div className="wizard-preview-t0">T0 · 0 持仓 · 100% 现金</div>{acceptedPartial(s, draft.date, range?.actualEnd ?? '', draft.acceptedCoverage?.[key]) && <p>覆盖偏差：仅示例标的 A 可评估；示例标的 B 缺失，证券池身份保留。包 {s.packages[0]?.name ?? '未知'} · 能力示例历史日线 · 缺口 {draft.date} 至 {range?.actualEnd || '未知'}；历史可知、证券池和交易模型覆盖不足。</p>}</>}
                <p className="wizard-preview-preheat">预热数据覆盖：未知（当前为示例数据）</p>
                <p>本金 <CapitalAmount value={f.capital} currency={f.currency} /> · 费用 <WizardRate value={f.feePercent} label="费用" /> · 滑点 <WizardRate value={f.slippagePercent} label="滑点" /> · {f.shareRule === 'whole' ? '整股' : '分股'}</p>
              </div>
            </article>;
          })}</div>
          <div className="wizard-confirm-grid"><section className="wizard-summary wizard-preview-explanation"><h3>读懂预览</h3><p className="wizard-summary-subtitle">目标仓位是计划，实际持仓来自成交。</p><p className="wizard-preview-first-body">候选表示起点时满足筛选与买入规则的标的；当前为示例数据。</p><p>确认创建后，实验仍处于待开始状态。</p><p>推进至首个可执行交易日才可能成交。</p></section><section className="wizard-summary"><h3>预览范围</h3><p className="wizard-summary-subtitle wizard-preview-scope-note">{previewBlocked ? '预览未完成 · 请处理上述问题后继续' : '示例预览已生成 · 可继续核对创建信息'}</p><dl className="wizard-summary-lines">{selected.map((key, index) => { const s = db.strategies.find(item => strategyKey(item) === key); return <div className="wizard-summary-line" key={key}><dt>策略 {index + 1}</dt><dd>{s ? `${s.name} · v${s.version}` : key}</dd></div>; })}<div className="wizard-summary-line"><dt>下一步</dt><dd>{previewBlocked ? '处理阻断条件后核对创建信息' : '核对锁定版本、时间、资金与费用'}</dd></div></dl><p>收盘信号最早下一可交易日开盘执行；停牌、涨跌停或成交不足可能无法成交。日线无法判断盘中高低先后，止损不保证按触发价成交。</p></section></div>
        </>}

        {draft.step === 4 && <>
          <h2>
            第 4 步 · 确认创建
          </h2>
          <p>
            确认后锁定以下版本及条件，创建一个未开始的实验。
          </p>
          <div className="wizard-confirm-grid wizard-final-confirm-grid"><section className="wizard-summary"><h3>完整策略与锁定版本</h3><p className="wizard-summary-subtitle">创建后锁定策略及其包含的策略包版本。</p>{selected.map(key => { const strategy = db.strategies.find(item => strategyKey(item) === key); return <article className="wizard-confirm-strategy" key={key}><div className="wizard-confirm-strategy-heading"><strong>{strategy ? strategy.name : `锁定版本缺失：${key}`}</strong>{strategy && <span>v{strategy.version}</span>}</div>{!strategy && <p role="alert">请返回选择策略，移除缺失版本后重新选择。</p>}<p>{strategy?.packages.map(p => `${kinds[p.kind]} v${p.version}`).join(' · ')}</p>{strategy && <button onClick={() => openDetail(strategy)}>查看锁定版本</button>}</article>; })}</section><section className="wizard-summary"><h3>时间、资金与执行假设</h3><p className="wizard-summary-subtitle">核对起点、资金及费用等创建条件。</p><dl className="wizard-summary-lines"><div className="wizard-summary-line"><dt>实验名称</dt><dd>{draft.name}</dd></div><div className="wizard-summary-line"><dt>起点 / 时区</dt><dd>{draft.date} {draft.time} · {draft.timezone}</dd></div><div className="wizard-summary-line"><dt>市场 / 证券池</dt><dd>{draft.market} / {draft.universe}</dd></div><div className="wizard-summary-line"><dt>期限 / 实际</dt><dd>{draft.duration} · 名义 {range?.nominalEnd} · 实际 {range?.actualEnd} · 示例数据</dd></div><div className="wizard-summary-line"><dt>数据版本</dt><dd>示例数据 · 第 1 版</dd></div>{selected.map(key => { const strategy = db.strategies.find(item => strategyKey(item) === key); const f = draft.funds[key]; return <div className="wizard-confirm-funds" key={key}><div className="wizard-confirm-funds-name">{strategy ? strategy.name : `锁定版本缺失：${key}`}</div><div className="wizard-summary-line"><dt>本金 / 币种</dt><dd><span className="wizard-confirm-nowrap"><CapitalAmount value={f?.capital} currency={f?.currency} /></span></dd></div><div className="wizard-summary-line"><dt>费用 / 滑点</dt><dd><span className="wizard-confirm-fees"><WizardRate value={f?.feePercent} label="费用" /> / <WizardRate value={f?.slippagePercent} label="滑点" /></span></dd></div><div className="wizard-summary-line"><dt>交易单位</dt><dd><span className="wizard-confirm-nowrap">{f?.shareRule === 'whole' ? '整股' : '分股'}</span></dd></div></div>; })}</dl>{selected.map(key => { const s = db.strategies.find(item => strategyKey(item) === key); return s && acceptedPartial(s, draft.date, range?.actualEnd ?? '', draft.acceptedCoverage?.[key]) ? <p key={key}>覆盖偏差：{s.name} 按示例标的 A 运行；示例标的 B 缺失（示例历史日线，{draft.date} 至 {range?.actualEnd}）。</p> : null; })}<p>信号和成交分离；下一可交易开盘执行，停牌、涨跌停和流动性约束可能导致未成交。冲突优先级以各策略锁定配置为准。日线不推断盘中价格顺序。</p></section></div>
        </>}

        {errorLocation === 'page' && errorFeedback}
        {confirmPhase.current?.draft.id === draft.id && <p>请先重试确认，完成后再继续其他修改。</p>}
        <div className="wizard-actions">
          {draft.step > 1 && <button aria-label="上一步" aria-describedby="wizard-previous-destination" disabled={busy || confirmPhase.current?.draft.id === draft.id} onClick={() => changeDraft({ step: draft.step - 1 })}>
            上一步<span id="wizard-previous-destination">：{['设置起点', '选择策略', '预览组合'][draft.step - 2]}</span>
          </button>}
          <span className="wizard-save-status" role="status">{savedDraftSnapshot === JSON.stringify(draft) ? '草稿已保存' : ''}</span>
          <button disabled={busy || referencesUnknown || !!confirmPhase.current} onClick={event => saveDraft(undefined, event.currentTarget)}>
            保存草稿
          </button>
          {draft.step < 4 ? <button className="primary" aria-label="下一步" aria-describedby="wizard-next-destination" disabled={!!startError || (draft.step === 1 && (!draft.name.trim() || !range?.actualEnd || (range.incomplete && !draft.partial))) || (draft.step === 2 && !selected.length) || ((draft.step === 2 || draft.step === 3) && previewBlocked)} onClick={() => changeDraft({ step: draft.step + 1 })}>
            下一步<span id="wizard-next-destination">：{['选择策略', '预览组合', '确认创建'][draft.step - 1]} →</span>
          </button> : <button className="primary" disabled={!!startError || busy || referencesUnknown || selected.some(key => !db.strategies.some(strategy => strategyKey(strategy) === key))} onClick={() => void action(async () => {
            const scope = errorScope.current;
            const linked = db.experiments.find(e => e.submissionKey === draft.submissionKey);
            if (linked) {
              if (confirmPhase.current?.draft.id === draft.id) { confirmPhase.current = null; confirmationPhases.delete(repo); setRecoverConfirmation(false); }
              return db;
            }
            let phase = confirmPhase.current;
            if (phase && phase.draft.id !== draft.id) throw new Error('请先返回完成上一次确认。');
            if (!phase) {
              const existing = db.drafts.find(d => d.id === draft.id && d.submissionKey === draft.submissionKey);
              const saved = existing && JSON.stringify(existing) === JSON.stringify(draft) ? db : await repo.saveDraft(draft, db.revision);
              phase = { draft: structuredClone(draft), revision: saved.revision };
              confirmPhase.current = phase;
              confirmationPhases.set(repo, phase);
              if (mounted.current) setRecoverConfirmation(true);
              if (scope !== errorScope.current) return saved;
            }
            const next = await repo.confirm(phase.draft.id, phase.revision);
            if (scope === errorScope.current) { confirmPhase.current = null; confirmationPhases.delete(repo); setRecoverConfirmation(false); }
            return next;
          }, next => {
            const created = next.experiments.find(e => e.submissionKey === draft.submissionKey);
            if (created) onOpenExperiment(created);
          })}>
            确认创建
          </button>}
        </div>
        {draft.step === 4 && <p className="wizard-confirm-outcome">确认失败时保留全部输入；成功后实验尚未开始，需手动开始观察，不会自动推进。</p>}
      </section>
    </main>}

    {chooseKind && <div className="catalog-backdrop">
      <aside className="catalog-drawer" role="dialog" aria-modal="true" aria-label={`选择${kinds[chooseKind]}包`} data-catalog-dialog tabIndex={-1}>
        {errorLocation === 'picker' && unknownFeedback}
        {errorLocation === 'picker' && errorFeedback}
        <header>
          <h2>
            选择
            {kinds[chooseKind]}
            包
          </h2>
          <button onClick={closePackagePicker}>
            关闭
          </button>
        </header>
        {db.packages.filter(p => p.kind === chooseKind && !p.archived).map(p => <div className="catalog-row" key={p.id}>
          <div>
            <strong>
              {p.name}{' · '}v{p.version}
            </strong>
            <p>
              {p.parameters}
            </p>
          </div>
          <div>
            <button onClick={() => openDetail(p)}>
              查看说明
            </button>
            <button onClick={() => { const nextSlots = { ...slots, [chooseKind]: p }; setSlots(nextSlots); if (baseStrategy?.packages.every(item => nextSlots[item.kind])) setError(current => current === '锁定包版本缺失，请替换后保存' ? '' : current); closePackagePicker(); }}>
              使用此包
            </button>
          </div>
        </div>)}
      </aside>
    </div>}

    {detail && <div className={screen === 'library' && !chooseKind ? "catalog-detail-page" : "catalog-backdrop nested"}>
      <aside className={screen === 'library' && !chooseKind ? "catalog-detail-content" : "catalog-drawer"} role="dialog" aria-modal="true" aria-label={`${detail.name}详情`} data-catalog-dialog tabIndex={-1}>
        {errorLocation === 'detail' && unknownFeedback}
        {errorLocation === 'detail' && errorFeedback}
        <header>
          <h2>
            {detail.name}{' · v'}{detail.version}
          </h2>
          <button onClick={closeDetail}>
            关闭
          </button>
        </header>
        {'kind' in detail ? <>
          <h3>用途</h3><p>{packagePurpose(detail)}</p>
          <h3>
            规则与参数
          </h3>
          <dl className="catalog-detail-fields"><div><dt>参数 / 单位</dt><dd>{detail.parameters || '未提供'}</dd></div><div><dt>预设</dt><dd>{detail.preset || '未提供'}</dd></div></dl>
          <h3>该包的执行说明</h3>
          <p>{detail.execution || '未提供'}</p>
          <dl className="catalog-detail-fields">
            <div><dt>执行口径</dt><dd>{detail.executionSemantics ? packageLabel(detail, detail.executionSemantics) : '未提供'}</dd></div>
          </dl>
          <h3>完整策略的成交限制</h3>
          <p>跳空、未成交、再入场和止损成交价格均未单独提供，具体内容以各包执行说明原文为准。日线不能推断盘中先后，不保证以止损价成交。</p>
          <h3>数据与兼容性</h3>
          <dl className="catalog-detail-fields">
            <div className="catalog-detail-meta"><dt>来源</dt><dd>{packageLabel(detail, detail.source)}</dd></div>
            <div><dt>输入 / 输出</dt><dd>{interfaceLabel(detail.interfaceInput)} → {interfaceLabel(detail.interfaceOutput)}</dd></div>
            <div><dt>数据依赖</dt><dd>{detail.dataRequirements?.map(v => packageLabel(detail, v)).join('、') || '未提供'}</dd></div>
            <div><dt>预热</dt><dd>{detail.warmup ? packageLabel(detail, detail.warmup) : '未提供'}</dd></div>
            <div><dt>市场</dt><dd>{detail.marketScope ?? '未提供'}</dd></div>
            <div><dt>兼容性</dt><dd>未提供</dd></div><div><dt>脚本</dt><dd>未提供</dd></div>
          </dl>
          <div className="catalog-detail-meta catalog-detail-references">
            <span>首次开发 {detail.firstDevelopedAt}</span>
            <span>版本发布 {detail.publishedAt}</span>
            <span>导入 {detail.importedAt ?? '—'}</span>
          </div>
          <div className="catalog-detail-meta catalog-detail-references">
            <span>最新策略引用 {referenceStatistics!(detail).latest}</span>
            <span>当前包版本引用 {referenceStatistics!(detail).current}</span>
            <span>历史版本引用 {referenceStatistics!(detail).historical}</span>
            <span>锁定实验引用 {referenceStatistics!(detail).experiments}</span>
          </div>
        </> : <>
          {detail.sourceStrategyId && <p className="catalog-detail-meta">来源策略：{db.strategies.find(s => s.id === detail.sourceStrategyId && s.version === detail.sourceStrategyVersion)?.name ?? '未知来源策略'} · {detail.sourceStrategyVersion ? `v${detail.sourceStrategyVersion}` : '版本未知'}</p>}<p>配置：{detail.configuration ? Object.entries(detail.configuration).map(([k, v]) => `${({ranking:'排序',allocation:'仓位分配',rebalance:'再平衡',priority:'冲突优先级',execution:'执行口径',feeSource:'费用来源'} as Record<string,string>)[k] ?? k}：${v}`).join('；') : '未提供'} </p>
          <p className="catalog-detail-meta">
            完整策略
          </p>
          {detail.packages.map(p => <div className="catalog-slot" key={p.id}>
            <div>
              <strong>
                {kinds[p.kind]}{' · '}{p.name}{' v'}{p.version}
              </strong>
              <p>
                {p.parameters}
              </p>
              <button id={`detail-package-${p.id}`} onClick={() => { const item = resolvePackage(db, p); if (item) openDetail(item); else reportError("锁定包版本缺失，无法查看说明"); }}>
                查看包说明
              </button>
            </div>
          </div>)}
        </>}
      </aside>
    </div>}

    {manage && <div className="catalog-backdrop nested">
      <div className="catalog-dialog catalog-management-dialog" role="dialog" aria-modal="true" aria-label={manage ? `管理${manage.name}` : archive ? `${archive.archived ? '恢复' : '归档'}${archive.name}` : '离开创建实验'} data-catalog-dialog tabIndex={-1}>
        <h2>
          管理
          {manage.name}
        </h2>
        <label>
          <input type="checkbox" disabled={busy} checked={manage.pinned} onChange={e => setManage({ ...manage, pinned: e.target.checked })} />
          置顶
        </label>
        <label>
          标签（逗号分隔）
          <input disabled={busy} value={manage.tags.join(',')} onChange={e => setManage({ ...manage, tags: e.target.value.split(',') })} />
        </label>
        <label>
          备注
          <textarea disabled={busy} value={manage.note} onChange={e => setManage({ ...manage, note: e.target.value })} />
        </label>
        <div className="catalog-management-actions">
          <div className="catalog-management-buttons">
            <button disabled={busy && packageWrite.current} onClick={() => { if (packageWrite.current) return; returnFromManagement(db); }}>取消</button>
            <button className="primary" disabled={busy || packageMissing || referencesUnknown} onClick={event => {
              parkManagementFocus(event.currentTarget);
              void packageAction(() => repo.manage(manage.id, { pinned: manage.pinned, tags: manage.tags, note: manage.note }, db.revision, manage.kind), next => returnFromManagement(next));
            }}>保存</button>
          </div>
          <div className="catalog-management-feedback">
            {busy && !error && !referencesUnknown && <div role="status">{packageWrite.current ? '正在保存…' : '正在重新读取…'}</div>}
            {errorLocation === 'manage' && (referencesUnknown ? unknownFeedback : errorFeedback)}
          </div>
        </div>
      </div>
    </div>}

    {archive && <div className="catalog-backdrop nested">
      <div className="catalog-dialog catalog-archive-dialog" role="dialog" aria-modal="true" aria-label={manage ? `管理${manage.name}` : archive ? `${archive.archived ? '恢复' : '归档'}${archive.name}` : '离开创建实验'} data-catalog-dialog tabIndex={-1}>
        {errorLocation === 'archive' && unknownFeedback}
        {errorLocation === 'archive' && errorFeedback}
        <h2>{archive.archived ? '恢复确认' : '归档确认'}</h2>
        <p className="catalog-archive-scope">作用于包身份及全部版本</p>
        <p className={`catalog-archive-status${archive.archived ? ' is-restore' : ''}`}>
          {archive.archived ? '即将恢复' : '将被归档'}
        </p>
        <div className="catalog-archive-object">
          <strong>{archive.name}</strong>
          <span>当前版本 v{archive.version}</span>
        </div>
        <section className="catalog-archive-impact" aria-label="影响范围">
          <h3>影响范围</h3>
          <p>{archive.archived ? '恢复后可再次用于新选择。' : '归档后将从新增选择中隐藏，新选择不可使用归档包。'}</p>
          <p className="catalog-archive-reference">已有策略和锁定实验保留引用，是否能够继续执行仍需检查对应版本能力。</p>
          <p className="catalog-archive-reference">
            引用策略 {referenceStatistics!(archive).latest}
            {' · '}锁定实验 {referenceStatistics!(archive).experiments}
          </p>
        </section>
        {!archive.archived && <p className="catalog-archive-guidance">版本身份与来源保留，可在已归档筛选中恢复。</p>}
        <div className="catalog-archive-actions">
        <button disabled={busy && packageWrite.current} onClick={() => { if (packageWrite.current) return; archiveCancelFocus.current = managementFocus; setArchive(null); clearTaskError(); }}>
          取消
        </button>
        <button className="primary" disabled={busy || packageMissing || referencesUnknown} onClick={() => void packageAction(() => repo.archive(archive.id, !archive.archived, db.revision, archive.kind), next => { setArchive(null); const remaining = next.packages.filter(p => p.kind === tab && (lifecycle === 'all' || (lifecycle === 'archived' ? p.archived : !p.archived)) && (source === 'all' || p.source === source) && (!tag || p.tags.includes(tag)) && `${p.name} ${p.description} ${p.tags.join(' ')} ${p.id}`.toLowerCase().includes(query.toLowerCase())).sort((a, b) => Number(b.pinned) - Number(a.pinned) || (next.manualOrderKinds?.includes(tab as PackageKind) && !publishSort ? a.order - b.order : direction === 'desc' ? b.publishedAt.localeCompare(a.publishedAt) : a.publishedAt.localeCompare(b.publishedAt))); const targetPage = Math.min(page, Math.max(1, Math.ceil(remaining.length / 8))); const neighbor = remaining[(targetPage - 1) * 8]; setPage(targetPage); requestAnimationFrame(() => document.getElementById(neighbor ? `package-detail-${neighbor.id}` : 'catalog-lifecycle-filter')?.focus()); })}>
          {busy && packageWrite.current ? (archive.archived ? '正在恢复…' : '正在归档…') : (archive.archived ? '确认恢复' : '确认归档')}
        </button>
        </div>
      </div>
    </div>}

    {leave && <div className="catalog-backdrop nested">
      <div className="catalog-dialog" role="dialog" aria-modal="true" aria-label={ordering ? '放弃顺序修改？' : screen === 'compose' ? '离开策略组装？' : '离开创建实验？'} data-catalog-dialog tabIndex={-1}>
        {errorLocation === 'leave' && unknownFeedback}
        {errorLocation === 'leave' && errorFeedback}
        <h2>
          {ordering ? '放弃顺序修改？' : screen === 'compose' ? '离开策略组装？' : '离开创建实验？'}
        </h2>
        <p>
          {ordering ? '离开将放弃尚未保存的顺序。' : screen === 'compose' ? '离开将放弃当前组装输入。' : '保存草稿以保留当前步骤和输入。'}
        </p>
        <button onClick={() => { pendingNavigation.current = false; setLeave(false); setPendingTab(null); requestAnimationFrame(() => leaveFocus?.focus()); }}>
          继续编辑
        </button>
        <button onClick={finishLeave}>
          放弃本次修改
        </button>
        {screen === 'wizard' && <button className="primary" disabled={busy || referencesUnknown || !!confirmPhase.current} onClick={() => saveDraft(finishLeave)}>保存草稿</button>}
      </div>
    </div>}

  </div></StrategyShell>;
}
