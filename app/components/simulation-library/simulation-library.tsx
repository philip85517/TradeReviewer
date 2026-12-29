'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PairReplaySelection } from '../../lib/library-read-model/pair-replay';
import type { LibraryReadPort, PreviewLocation, PracticeQuery } from '../../lib/simulation-library/contracts';
import { decodePreviewLocation, encodePreviewLocation } from '../../lib/simulation-library/preview-url';
import { saveReturnContext, readReturnContext } from '../../lib/simulation-library/return-context';
import { useSimulationLibrary } from './use-simulation-library';
import { homeHref, type LibraryReturnPath } from '../../lib/navigation/library-preview-bridge';
import { SimulationShell } from './simulation-shell';
import { StatisticsPanel } from '../library/statistics-panel';
import { defaultStatistics } from '../../lib/navigation/statistics-selection';
import { PracticeList, PracticeSearch } from './practice-list';
import { PracticeDetailView } from './practice-detail';
import { PracticeImport } from './practice-import';
import './preview.css';

export function SimulationLibrary({ port, initialLocation, returnPath = '/trades', dateNow, liveHref, renderReplay }: {
 renderReplay?: (selection: PairReplaySelection, close: () => void) => React.ReactNode;
  port: LibraryReadPort; initialLocation?: PreviewLocation | string; returnPath?: LibraryReturnPath; dateNow?: () => Date; liveHref?: string }) {
 const initial = typeof initialLocation === 'string' ? decodePreviewLocation(initialLocation) : initialLocation;
 const beforePopRef = useRef<() => boolean>(() => false);
 const { historyRevision, page, statistics, changeStatistics, error, listReadError, confirmedImportReadFailure, refresh, retry, pending, returningIdentity, options, appliedLocation, desiredLocation, detail, pairs, detailStatus, detailError, pairPending, pairError, openDetail, backToList, changePairPage, retryDetail, retryPairs, notice, changeQuery } = useSimulationLibrary(port, initial, () => beforePopRef.current());
 const host = useRef<HTMLDivElement>(null);
 const retryFocus = useRef(false);
 useLayoutEffect(() => {
   if (!retryFocus.current || pending) return;
   retryFocus.current = false;
   if (document.activeElement !== document.body) return;
   host.current?.querySelector<HTMLElement>(error
     ? '#practice-stats-heading [role="status"] button'
     : '#practice-stats-heading button[aria-pressed="true"]')?.focus();
 }, [pending, error, statistics]);
 const restore = useRef(true);
 const ready = useRef(false);
 const key = encodePreviewLocation({ ...appliedLocation, detail: undefined });
 const keyRef = useRef(key); useLayoutEffect(() => { keyRef.current = key; }, [key]);
 // Focus passes through the mode button before the click. Remember the
 // last control within the list, including the search field and sort button.
 const lastFocus = useRef<string | null>(null);
 const captureFocus = (event: React.FocusEvent<HTMLDivElement>) => {
   if (/^practice-(row|control)-/.test(event.target.id)) lastFocus.current = event.target.id;
 };
 const save = useCallback(() => {
   if (!ready.current) return;
   const container = host.current?.querySelector<HTMLElement>('.library-preview');
   if (container) saveReturnContext(keyRef.current, { scrollTop: container.scrollTop, focusId: lastFocus.current });
 }, []);
 // Keep the detail and its exact pair page in memory while unmounting its
 // financial results from the replay DOM. Back returns to this history entry.
 const [playing, setPlaying] = useState(false);
 const [origin, setOrigin] = useState<{ href: string; scrollTop: number; selection: PairReplaySelection } | null>(null);
 const resume = useRef(false);
 const detailKey = detail && renderReplay ? 'pair:' + encodePreviewLocation(desiredLocation) : null;
 const restoredDetail = useRef<string | null>(null);
 const selection = origin?.selection;
 const replay = playing && selection && detail?.snapshotVersion === selection.target.snapshotVersion &&
   detail.practice.key.practiceId === selection.target.practiceId && renderReplay;
 useLayoutEffect(() => { beforePopRef.current = () => {
   if (origin?.href === window.location.href && detail && selection?.target.snapshotVersion === detail.snapshotVersion) {
     const forward = window.history.state?.practiceReplay === selection.target.pairId;
     resume.current = !forward;
     setPlaying(forward);
     return true;
   }
   setOrigin(null);
   setPlaying(false);
   save(); restore.current = true; ready.current = false;
   return false;
 }; });
 useLayoutEffect(() => {
   if (!detailKey) { restoredDetail.current = null; return; }
   if (playing || pairPending || !pairs || (restoredDetail.current === detailKey && !resume.current)) return;
   if (pairError) { restoredDetail.current = detailKey; return; }
   const saved = readReturnContext(detailKey);
   const page = resume.current ? pairs.pageIndex : Number(saved?.focusId?.split(':', 1)[0]);
   if (Number.isSafeInteger(page) && page > 0 && page <= pairs.pageCount && page !== pairs.pageIndex) {
     void changePairPage(page);
     return;
   }
   const target = resume.current && origin
     ? { scrollTop: origin.scrollTop, focusId: pairs.pageIndex + ':' + origin.selection.target.pairId }
     : saved;
   resume.current = false;
   restoredDetail.current = detailKey;
   const container = host.current?.querySelector<HTMLElement>('.library-preview');
   if (!container || !target) return;
   const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-replay-pair]'));
   const button = buttons.find(b => pairs.pageIndex + ':' + b.dataset.replayPair === target.focusId);
   if (button) {
     container.scrollTop = target.scrollTop;
     button.focus({ preventScroll: true });
   }
 }, [detailKey, playing, pairPending, pairError, pairs, origin, changePairPage]);
 useEffect(() => { window.addEventListener('pagehide', save); const container = host.current?.querySelector<HTMLElement>('.library-preview'); container?.addEventListener('scroll', save); return () => { window.removeEventListener('pagehide', save); container?.removeEventListener('scroll', save); }; }, [save, playing]);
 useLayoutEffect(() => {
   if (desiredLocation.detail || (!page && !statistics) || pending || !restore.current) return;
   const container = host.current?.querySelector<HTMLElement>('.library-preview');
   if (!container) return;
   const stored = readReturnContext(key);
   container.scrollTop = stored?.scrollTop ?? 0;
   const target = stored?.focusId ? document.getElementById(stored.focusId) : null;
   lastFocus.current = null;
   const available = target && container.contains(target) && !target.matches(':disabled') &&
     /^practice-(row|control)-/.test(target.id);
   (available ? target : document.getElementById(statistics ? 'practice-stats-heading' : 'practice-list-heading'))?.focus({ preventScroll: true });
   restore.current = false;
   ready.current = true;
 }, [page, statistics, pending, key, desiredLocation.detail]);
 const change = (query: PracticeQuery) => { save(); changeQuery(query); };
 const isDetail = !!desiredLocation.detail;
 // During a list/statistics transition, the applied result remains visible for
 // failure recovery. The selected mode must nevertheless follow the pending
 // target so a slow list read does not leave the old statistics chart looking
 // like the list click was ignored. Once the request fails, fall back to the
 // last applied result and keep its retry affordance.
 const displayLocation = !pending && error ? appliedLocation : desiredLocation;
 const showStats = !!port.readStatistics && !!(isDetail ? desiredLocation : displayLocation).statistics;
 const modeSwitchFailed = !isDetail && !pending && !!error &&
   Boolean(desiredLocation.statistics) !== Boolean(appliedLocation.statistics);
 const modeRetryLabel = desiredLocation.statistics ? '重新打开统计' : '重新打开列表';
 const modeSwitchMessage = modeSwitchFailed
   ? `${desiredLocation.statistics ? '统计未打开，仍保留上次列表结果' : '列表未打开，仍保留上次统计结果'}：${error.replace(/^新范围未应用：/, '').replace(/^错误响应格式无效$/, '暂时无法读取数据，请重新打开')}`
   : error;
 const retryMode = () => {
   restore.current = true;
   ready.current = false;
   changeStatistics(desiredLocation.statistics);
 };
 const switchView = (next: boolean) => {
   if (next === showStats) {
     if (isDetail) backToList();
     return;
   }
   save();
   restore.current = true;
   ready.current = false;
   changeStatistics(next ? defaultStatistics : undefined);
 };
 const open = (key: Parameters<typeof openDetail>[0], target: HTMLElement) => {
   target.focus();
   save();
   restore.current = true;
   ready.current = false;
   openDetail(key);
 };
 if (replay && selection) return replay(selection, () => window.history.back());
 return <div ref={host} onFocusCapture={captureFocus}>
   <SimulationShell liveHref={liveHref} dateNow={dateNow}
     homeHref={homeHref(encodePreviewLocation({ ...appliedLocation, detail: desiredLocation.detail }), returnPath)}
     onHome={save} onLive={save} query={isDetail ? desiredLocation.query : appliedLocation.query}
     statistics={showStats} onView={port.readStatistics ? switchView : undefined}
     search={showStats && !isDetail && <PracticeSearch key={historyRevision} query={appliedLocation.query} onQueryChange={change} onRefresh={() => refresh()} pending={pending} error={error} />}
     importAction={liveHref && (isDetail || !showStats) && <PracticeImport onImported={symbol => {
       if (!symbol) { refresh(true); return; }
       if (showStats) { backToList(); return; }
       save();
       changeQuery({ ...appliedLocation.query, market: 'all', accountId: 'all', from: '', to: '', search: symbol, pageIndex: 1 }, true);
     }} />}
     options={options} detailIdentity={detail ? { market: detail.practice.instrument.market, account: detail.practice.account } : returningIdentity}
     detailState={detailStatus === 'idle' ? 'loading' : detailStatus} onQueryChange={isDetail ? undefined : change} isDetail={isDetail}>
     {isDetail ? <PracticeDetailView fromStatistics={showStats} detail={detail} pairs={pairs}
       onReplay={detailKey && detail && pairs ? (pair, pairNumber) => {
         const { practice, snapshotVersion } = detail;
         const scrollTop = host.current?.querySelector('.library-preview')?.scrollTop ?? 0;
         saveReturnContext(detailKey, { scrollTop, focusId: pairs.pageIndex + ':' + pair.pairId });
         setOrigin({
           href: window.location.href,
           scrollTop,
           selection: { target: { ...practice.key, pairId: pair.pairId, snapshotVersion },
             practiceLabel: practice.practiceDate + ' #' + String(practice.sequence).padStart(2, '0'),
             instrument: practice.instrument, displayTimezone: practice.displayTimezone, pairNumber },
         });
         if (window.history.state?.practiceReplay) {
           window.history.replaceState({ ...window.history.state, practiceReplay: null }, '', window.location.href);
         }
         window.history.pushState({ ...window.history.state, practiceReplay: pair.pairId }, '', window.location.href);
         setPlaying(true);
       } : undefined}
       status={detailStatus === 'idle' ? 'loading' : detailStatus} error={detailError?.message ?? ''} retryable={detailError?.retryable}
       onBack={backToList} onPairPage={changePairPage} onRetry={retryDetail} pairPending={pairPending} pairError={pairError?.message}
       onPairRetry={pairError?.retryable ? retryPairs : undefined} />
       : showStats ? <section id="practice-stats-heading" tabIndex={-1} aria-label="模拟统计" aria-busy={pending}>
         {(error || pending || notice) && <div className={pending && statistics ? "practice-stats-pending" : "practice-list-status"} role="status">
           {error ? <>{modeSwitchMessage} {!modeSwitchFailed && listReadError?.retryable !== false && <button type="button" onClick={() => {
             retryFocus.current = true;
             retry();
           }}>重试</button>} {modeSwitchFailed && <button type="button" onClick={retryMode}>{modeRetryLabel}</button>}</> :
             pending ? '正在读取模拟统计…' : notice}
         </div>}
         {statistics && <StatisticsPanel report={statistics} searching={!!appliedLocation.query.search.trim()} onSelect={changeStatistics}
           onOpen={(member, button) => { if (member.practiceKey) open(member.practiceKey, button); }} />}
       </section> : <PracticeList historyRevision={historyRevision} page={page} error={modeSwitchMessage} onRefresh={() => refresh()}
         onRetry={modeSwitchFailed || listReadError?.retryable === false ? undefined : () => {
           host.current?.querySelector<HTMLElement>('#practice-list-heading')?.focus();
           retry();
         }} onModeRetry={modeSwitchFailed ? retryMode : undefined} modeRetryLabel={modeRetryLabel}
         pending={pending} notice={notice} confirmedImportReadFailure={confirmedImportReadFailure}
         options={options} appliedQuery={appliedLocation.query} onQueryChange={change} onOpen={open} />}
   </SimulationShell>
 </div>;
}
