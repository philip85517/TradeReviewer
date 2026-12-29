import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LibraryReadError, type LibraryOptions, type LibraryReadPort, type PracticePage, type PracticeQuery, type PreviewLocation, type PracticeKey, type PracticeDetail, type PairPage } from '../../lib/simulation-library/contracts';
import { decodePreviewLocation, encodePreviewLocation, validatePreviewLocation } from '../../lib/simulation-library/preview-url';
import type { StatisticsReport, StatisticsSelection } from '../../lib/library-statistics';
import { rememberLibraryMode } from '../../lib/navigation/library-mode';

type State = {
  options: LibraryOptions | null;
  page: PracticePage | null;
  statistics?: StatisticsReport & {snapshotVersion: string};
  error: string;
  listReadError: LibraryReadError | null;
  confirmedImportReadFailure?: boolean;
  pending: boolean;
  returningIdentity?: { market: string; account: PracticeDetail['practice']['account'] };
  historyRevision: number;
  appliedLocation: PreviewLocation;
  notice: string;
  desiredLocation: PreviewLocation;
  detail: PracticeDetail | null;
  pairs: PairPage | null;
  detailStatus: 'idle' | 'loading' | 'ready' | 'error';
  detailError: LibraryReadError | null;
  pairPending: boolean;
  pairError: LibraryReadError | null;
};

const write = (location: PreviewLocation, method: 'push' | 'replace') => {
  if (typeof window === 'undefined') return;
  const url = locationUrl(location);
  window.history[method === 'push' ? 'pushState' : 'replaceState'](window.history.state, '', url);
};
const locationUrl = (location: PreviewLocation) => {
  const search = new URLSearchParams(encodePreviewLocation(location));
  const { pathname, hash } = window.location;
  if (pathname === '/trades') search.set('view', 'simulation');
  return pathname + '?' + search.toString() + hash;
};
const rememberAppliedMode = () => {
  if (typeof window === 'undefined' || window.location.pathname !== '/trades') return;
  rememberLibraryMode('simulation', `${window.location.pathname}${window.location.search}`);
};

const asError = (error: unknown) => error instanceof LibraryReadError ? error : new LibraryReadError('network', error instanceof Error ? error.message : String(error), true);
const sameKey = (a: PracticeKey, b: PracticeKey) => a.practiceId === b.practiceId && a.revisionId === b.revisionId && a.practiceVersion === b.practiceVersion;
const validatePairs = (pairs: PairPage, key: PracticeKey, snapshot: string) => {
  if (!sameKey(pairs.key, key) || pairs.rows.some(row => !sameKey(row.key, key))) throw new LibraryReadError('contract', '配对身份不匹配', false);
  if (pairs.snapshotVersion !== snapshot) throw new LibraryReadError('version-expired', '快照已过期', false);
};

export function useSimulationLibrary(port: LibraryReadPort, initialLocation?: PreviewLocation, beforePop?: () => boolean) {
  const beforePopRef = useRef(beforePop); useLayoutEffect(() => { beforePopRef.current = beforePop; }, [beforePop]);
  const [initial] = useState(() => initialLocation ?? decodePreviewLocation(''));
  const [state, setState] = useState<State>(() => ({
    options: null, page: null, error: '', listReadError: null, pending: false,
    historyRevision: 0, appliedLocation: initial, desiredLocation: initial, notice: '', detail: null, pairs: null, detailStatus: 'idle', detailError: null, pairPending: false, pairError: null,
  }));
  const stateRef = useRef(state);
  type Intent = 'initial' | 'push' | 'replace' | 'pop';
  const failedTarget = useRef<{ target: PreviewLocation; intent: Intent; afterImport?: boolean } | null>(null);
  const currentIntent = useRef<Intent>('initial');
  const requestId = useRef(0);
  const failedPair = useRef<number | null>(null);
  const controller = useRef<AbortController | null>(null);
  const skipPop = useRef(false);
  const update = useCallback((next: State) => {
    if (!next.pending && next.returningIdentity) next = { ...next, returningIdentity: undefined };
    stateRef.current = next;
    setState(next);
  }, []);

  const run = useCallback(async (target: PreviewLocation, intent: Intent, afterImport = false) => {
    currentIntent.current = intent;
    controller.current?.abort();
    const id = ++requestId.current;
    const abort = new AbortController();
    controller.current = abort;
    const active = () => id === requestId.current && !abort.signal.aborted;
    if (target.detail) {
      if (intent === 'push') {
        const predecessor = !stateRef.current.desiredLocation.detail ? locationUrl(stateRef.current.appliedLocation) : null;
        window.history.pushState({ ...window.history.state, previewListPredecessor: predecessor }, '', locationUrl(target));
      }
      update({ ...stateRef.current, desiredLocation: target, detail: null, pairs: null, detailStatus: 'loading', detailError: null, pairPending: false, pairError: null, pending: false });
      try {
        const detail = await port.readPracticeDetail(target.detail, { signal: abort.signal,
          ...(target.statistics && intent === 'push' ? { snapshotVersion: stateRef.current.statistics?.snapshotVersion } : {}) });
        if (!active()) return;
        const requested = target.detail;
        const key = detail.practice.key;
        if (key.practiceId !== requested.practiceId || (requested.revisionId !== undefined && key.revisionId !== requested.revisionId) || (requested.practiceVersion !== undefined && key.practiceVersion !== requested.practiceVersion)) throw new LibraryReadError('version-expired', '版本已过期', false);
        validatePairs(detail.pairs, key, detail.snapshotVersion);
        const resolved = { ...target, detail: key };
        write(resolved, 'replace');
        update({ ...stateRef.current, desiredLocation: resolved, detail, pairs: detail.pairs, detailStatus: 'ready', detailError: null });
      } catch (error) {
        if (active()) update({ ...stateRef.current, detailStatus: 'error', detailError: asError(error) });
      }
      return;
    }
    const validation = validatePreviewLocation(target);
    if (validation) {
      failedTarget.current = { target, intent, afterImport };
      if (intent === 'pop' && (stateRef.current.page || stateRef.current.statistics)) write(stateRef.current.appliedLocation, 'replace');
      update({ ...stateRef.current, desiredLocation: intent === 'pop' && (stateRef.current.page || stateRef.current.statistics) ? stateRef.current.appliedLocation : target, detail: null, pairs: null, detailStatus: 'idle', detailError: null, pairPending: false, pairError: null, pending: false, listReadError: null, confirmedImportReadFailure: false, error: `${(stateRef.current.page || stateRef.current.statistics) ? '新范围未应用：' : ''}${validation}` });
      return;
    }
    // A deep link has no list options yet. Keep only the matching display label during the return.
    const practice = stateRef.current.detail?.practice;
    const returningIdentity = practice && !stateRef.current.options && target.query.accountId === practice.account.id
      && (target.query.market === 'all' || target.query.market === practice.instrument.market)
      ? { market: practice.instrument.market, account: practice.account } : undefined;
    update({ ...stateRef.current, returningIdentity, desiredLocation: target, detail: null, pairs: null, detailStatus: 'idle', detailError: null, pairPending: false, pairError: null, pending: true, error: '', listReadError: null, confirmedImportReadFailure: false });
    // Keep the address bar aligned with the user's pending mode/filter. A
    // pushed entry is removed again on failure so a failed transition does
    // not leave a duplicate applied entry in the back stack.
    let pushedHistory = false;
    // Only the list/statistics mode transition gets optimistic URL history.
    // Query/search/pagination changes retain their existing commit-on-success
    // behavior and therefore stay outside this fix's scope.
    const modeTransition = intent !== 'initial' && intent !== 'pop' &&
      (typeof window !== 'undefined'
        ? Boolean(target.statistics) !== Boolean(decodePreviewLocation(window.location.search).statistics)
        : Boolean(target.statistics) !== Boolean(stateRef.current.appliedLocation.statistics));
    if (typeof window !== 'undefined' && modeTransition) {
      const targetSearch = new URL(locationUrl(target), window.location.origin).search;
      if (intent === 'push' && window.location.search !== targetSearch) {
        write(target, 'push');
        pushedHistory = true;
      } else {
        write(target, 'replace');
      }
    }
    try {
      const { from, to } = target.query;
      const previous = stateRef.current;
      // Metric and member-page changes stay on the snapshot already displayed.
      // A list return from statistics can use the same options only when the
      // statistics report confirms that it was built from that snapshot.
      const selectionTransition = target.statistics !== previous.appliedLocation.statistics;
      const reuse = target.query === previous.appliedLocation.query &&
        previous.options && selectionTransition && !failedTarget.current &&
        ((Boolean(target.statistics) && intent !== 'initial') ||
          (!target.statistics && Boolean(previous.appliedLocation.statistics) && intent === 'push' &&
            previous.statistics?.snapshotVersion === previous.options.snapshotVersion));
      let options = reuse && previous.options ? previous.options : await port.readOptions({ mode: 'simulation', from, to }, { signal: abort.signal });
      if (!active()) return;
      const loadResult = async (currentOptions: LibraryOptions) => {
        const market = target.query.market === 'all' || currentOptions.markets.some(item => item.id === target.query.market) ? target.query.market : 'all';
        const accountId = target.query.accountId === 'all' || currentOptions.accounts.some(item => item.id === target.query.accountId) ? target.query.accountId : 'all';
        const notice = market !== target.query.market || accountId !== target.query.accountId ? '未知市场或账户已重置为全部' : '';
        const useDefaults = intent === 'initial' && window.location.pathname === '/trades' && !new URLSearchParams(window.location.search).has('from') && !new URLSearchParams(window.location.search).has('to');
        const query = { ...target.query, ...(useDefaults ? { from: currentOptions.defaultScope.from, to: currentOptions.defaultScope.to } : {}), market, accountId };
        const context = { signal: abort.signal, snapshotVersion: currentOptions.snapshotVersion };
        const statistics = target.statistics && port.readStatistics
          ? await port.readStatistics(query, target.statistics, context) : undefined;
        const page = statistics ? null : await port.readPracticePage(query, context);
        if (!active()) return null;
        if ((statistics ?? page)?.snapshotVersion !== currentOptions.snapshotVersion) throw new LibraryReadError('contract', '列表快照不匹配', false);
        return { query, statistics, page, notice };
      };
      let loaded;
      try {
        loaded = await loadResult(options);
      } catch (error) {
        if (!reuse || !(error instanceof LibraryReadError) || error.code !== 'version-expired') throw error;
        if (!active()) return;
        options = await port.readOptions({ mode: 'simulation', from, to }, { signal: abort.signal });
        if (!active()) return;
        loaded = await loadResult(options);
      }
      if (!loaded) return;
      const { query, statistics, page, notice } = loaded;
      failedTarget.current = null;
      const applied = { ...target, query: page?.query ?? query, statistics: statistics?.selection };
      if (typeof window !== 'undefined') {
        const targetSearch = new URL(locationUrl(applied), window.location.origin).search;
        // The pending push already owns the current history entry. Replace it
        // after options/page normalization instead of pushing a second entry.
        if (intent === 'push') write(applied, pushedHistory || window.location.search === targetSearch ? 'replace' : 'push');
        else if (intent !== 'pop' || window.location.search !== targetSearch) write(applied, 'replace');
        rememberAppliedMode();
      }
      update({ ...stateRef.current, options, page, statistics, historyRevision: previous.historyRevision + (intent === 'pop' ? 1 : 0), error: '', listReadError: null, pending: false, appliedLocation: applied, desiredLocation: applied, notice });
    } catch (error) {
      if (!active()) return;
      failedTarget.current = { target, intent, afterImport };
      if (stateRef.current.page || stateRef.current.statistics) {
        if (pushedHistory) {
          // Restore the visible URL immediately, then remove the failed
          // pushed entry. The pop is consumed without starting another read.
          write(stateRef.current.appliedLocation, 'replace');
          skipPop.current = true;
          window.history.back();
        } else if (intent === 'pop' || intent === 'replace') {
          write(stateRef.current.appliedLocation, 'replace');
        }
      }
      const reason = error instanceof Error ? error.message : String(error);
      update({ ...stateRef.current, pending: false, listReadError: asError(error), confirmedImportReadFailure: afterImport, error: `${(stateRef.current.page || stateRef.current.statistics) ? '新范围未应用：' : ''}${reason}` });
    }
  }, [port, update]);

  useEffect(() => {
    void run(initial, 'initial');
    let hidden = false;
    let hiddenUrl = '';
    let restoreTimer: ReturnType<typeof setTimeout> | undefined;
    let popDuringRestore = false;
    const onPop = () => {
      if (skipPop.current) { skipPop.current = false; return; }
      if (hidden || restoreTimer !== undefined) { popDuringRestore = true; return; }
      const next = decodePreviewLocation(window.location.search);
      if (next.scenario === initial.scenario) { if (!beforePopRef.current?.()) void run(next, 'pop'); }
    };
    const cancelRequest = () => {
      controller.current?.abort();
      requestId.current++;
    };
    const onHide = () => {
      hidden = true;
      hiddenUrl = window.location.href;
      popDuringRestore = false;
      if (restoreTimer !== undefined) clearTimeout(restoreTimer);
      restoreTimer = undefined;
      cancelRequest();
    };
    const onShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      hidden = false;
      if (restoreTimer !== undefined) clearTimeout(restoreTimer);
      restoreTimer = setTimeout(() => {
        restoreTimer = undefined;
        const navigated = popDuringRestore && window.location.href !== hiddenUrl;
        popDuringRestore = false;
        if (navigated) onPop();
        else void run(stateRef.current.desiredLocation, currentIntent.current === 'initial' && !(stateRef.current.page || stateRef.current.statistics) ? 'initial' : 'replace');
      }, 0);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('popstate', onPop);
      window.addEventListener('pagehide', onHide);
      window.addEventListener('pageshow', onShow);
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('popstate', onPop);
        window.removeEventListener('pagehide', onHide);
        window.removeEventListener('pageshow', onShow);
      }
      if (restoreTimer !== undefined) clearTimeout(restoreTimer);
      cancelRequest();
    };
  }, [initial, run]);

  const changeQuery = useCallback((query: PracticeQuery, afterImport = false) => {
    const { scenario, statistics } = stateRef.current.appliedLocation;
    void run({ scenario, query, statistics: statistics && { metric: statistics.metric, bucket: null, page: 1 } }, 'push', afterImport);
  }, [run]);
  const changeStatistics = useCallback((statistics?: StatisticsSelection) => {
    const { scenario, query, statistics: last } = stateRef.current.appliedLocation;
    void run({ scenario, query, statistics }, last && statistics ? 'replace' : 'push');
  }, [run]);
  const refresh = useCallback((afterImport = false) => { void run(stateRef.current.appliedLocation, 'replace', afterImport); }, [run]);
  const retry = useCallback(() => { const failed = failedTarget.current; void run(failed?.target ?? stateRef.current.appliedLocation, failed?.intent ?? 'replace', failed?.afterImport); }, [run]);
  const openDetail = useCallback((key: PracticeKey) => { void run({ ...stateRef.current.appliedLocation, detail: key }, 'push'); }, [run]);
  const backToList = useCallback(() => {
    const predecessor = window.history.state?.previewListPredecessor;
    const list = { ...stateRef.current.desiredLocation };
    delete list.detail;
    if (predecessor === locationUrl(list)) { window.history.back(); return; }
    write(list, 'replace'); void run(list, 'replace');
  }, [run]);
  const retryDetail = useCallback(() => { void run(stateRef.current.desiredLocation, 'replace'); }, [run]);
  const changePairPage = useCallback(async (pageIndex: number) => {
    const detail = stateRef.current.detail;
    if (!detail) return;
    controller.current?.abort(); const id = ++requestId.current; const abort = new AbortController(); controller.current = abort;
    failedPair.current = pageIndex;
    update({ ...stateRef.current, pairPending: true, pairError: null });
    try {
      const pairs = await port.readPairPage(detail.practice.key, { pageIndex, pageSize: 6 }, { signal: abort.signal, snapshotVersion: detail.snapshotVersion });
      if (id !== requestId.current || abort.signal.aborted) return;
      validatePairs(pairs, detail.practice.key, detail.snapshotVersion);
      failedPair.current = null; update({ ...stateRef.current, pairs, pairPending: false, pairError: null });
    } catch (error) { if (id === requestId.current && !abort.signal.aborted) update({ ...stateRef.current, pairPending: false, pairError: asError(error) }); }
  }, [port, update]);
  const retryPairs = useCallback(() => { if (failedPair.current !== null) void changePairPage(failedPair.current); }, [changePairPage]);
  return { ...state, changeQuery, changeStatistics, refresh, retry, openDetail, backToList, retryDetail, changePairPage, retryPairs };
}
