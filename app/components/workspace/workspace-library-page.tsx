"use client";

import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import {
  TradeLibrary,
  type TradeLibraryBrowseState,
} from "../library/trade-library";
import { filterEntriesBySharedScope, type SharedScope } from "../../lib/reviews/shared-scope";

import type { InstrumentTradeSummary } from "../../lib/trades/instruments";
import type { RoomPendingSourceSnapshot } from "../../lib/reviews/trading-room-pending";
import type { LiveDirectoryBootstrap } from "../../lib/storage/sqlite-contracts";
import type { useMarketRefreshController } from "./use-market-refresh-controller";
import type { useLibraryDataScope } from "./library-data-scope";
import { clearLibraryHistoryTransient, hasLibraryHistoryTransient, libraryHistoryTransientRangeKey, readLibraryHistoryTransient, restoreLibraryHistoryTransient } from "../library/library-history-transient";

type TradeLibraryProps = ComponentProps<typeof TradeLibrary>;
type FocusByNature = Partial<Record<SharedScope["nature"], string>>;

type TradeLibraryPassthroughProps = Omit<TradeLibraryProps,
  | "directoryRevision" | "liveFillList" | "homeActivity" | "hasImportedTrades"
  | "claimDirectoryMount" | "onRequireStock" | "dailyReady" | "dailyReadStatuses"
  | "onRequireDaily" | "onVisibleInstruments" | "onOpenSimulation" | "sourceBar"
  | "onRequireFullData" | "onSharedScopeChange" | "defaultMode" | "initialBrowseState"
  | "initialFocusKey" | "focusReturnTrigger" | "onFocusKeyChange" | "onBrowseStateChange"
  | "scopeFilterEntries" | "sharedSimulationRunEntries"
  | "onOpenInReview" | "onSaveReview"
  | "onInspectData" | "onRefreshMarketData" | "onImport"
>;

type StartMarketDataUpdate = ReturnType<typeof useMarketRefreshController>["startMarketDataUpdate"];

type PendingRefreshReview = {
  instrumentId: string;
  episodeId: string;
  instrumentName: string;
  instrumentSymbol: string;
  accountId: string;
  startedAt: string;
  executionIds: readonly string[];
  queueIds: string[];
  candidateIds: string[];
  returnFocus: HTMLElement | null;
  scopeIdentity: string;
};

function episodeIdentity(entry: TradeLibraryProps["entries"][number], episodeId: string) {
  const episode = entry.episodes.find(item => item.episode.id === episodeId)?.episode;
  if (!episode) return undefined;
  return {
    accountId: episode.accountId,
    startedAt: episode.startedAt,
    executionIds: episode.executions.map(execution => execution.id),
  };
}

export function sameRefreshReviewIdentity(
  pending: Pick<PendingRefreshReview, "instrumentId" | "episodeId" | "accountId" | "startedAt" | "executionIds">,
  entry: TradeLibraryProps["entries"][number] | undefined,
) {
  if (!entry || entry.instrument.id !== pending.instrumentId) return false;
  const current = episodeIdentity(entry, pending.episodeId);
  return Boolean(current && current.accountId === pending.accountId &&
    current.startedAt === pending.startedAt &&
    current.executionIds.length === pending.executionIds.length &&
    current.executionIds.every((id, index) => id === pending.executionIds[index]));
}

export type WorkspaceLibraryPageProps = TradeLibraryPassthroughProps & {
  homeLibraryEntry?: {
    returnTo?: string;
    notice?: string;
  };
  libraryDataScope: ReturnType<typeof useLibraryDataScope>;
  sharedScope: SharedScope;
  directoryPage?: LiveDirectoryBootstrap;
  formalSimulationEntry: boolean;
  showDemo: boolean;
  tradeLibraryEntries: TradeLibraryProps["entries"];
  homeActivityRange: { from: string | null; to: string | null } | null;
  localizeVisibleOnly: boolean;
  hydrated: boolean;
  quotedEntry: boolean;
  hydratedMarketIds: ReadonlySet<string>;
  marketDataDailyStatuses: NonNullable<TradeLibraryProps["dailyReadStatuses"]>;
  librarySourceSnapshot: RoomPendingSourceSnapshot | null;
  libraryBrowseState?: TradeLibraryBrowseState;
  libraryFocusRestoreOverride?: string | null;
  libraryFocusByNature: FocusByNature;
  libraryFocusReturnTrigger: Element | null;
  selectRoom: (room: "home") => void;
  returnToDashboardSource: () => void;
  clearHomeActivityRange: () => void;
  onOpenSimulation: () => void;
  requireAuthoritative: () => Promise<void>;
  saveEpisodeReview: NonNullable<TradeLibraryProps["onSaveReview"]>;
  openDataCheck: NonNullable<TradeLibraryProps["onInspectData"]>;
  startMarketDataUpdate: StartMarketDataUpdate;
  localizeLibraryPage: (ids: ReadonlySet<string>) => void;
  changeLibraryScope: (patch: Partial<SharedScope>) => void;
  claimDirectoryMount: () => boolean;
  requireCurrentStock: (instrumentId: string) => Promise<void>;
  setDetailDailyId: (id?: string) => void;
  deferNavigation: (
    action: (api: {
      openLibraryEpisode: (instrumentId: string, episodeId: string) => boolean;
      openDataCheck: (instrumentId: string, accountId: string) => void;
      startMarketDataUpdate: StartMarketDataUpdate;
    }) => void,
    instrumentId: string,
    episodeId?: string,
    accountId?: string,
  ) => void;
  withCurrentTrades: (callback: (refreshed: boolean) => void) => void;
  importedInstruments: readonly InstrumentTradeSummary[];
  selectImportedSummary: (summary: InstrumentTradeSummary, episodeId: string) => boolean;
  setNavigationNotice: (notice: string | null) => void;
  setReviewQueueIds: (ids?: string[]) => void;
  setLibraryCandidateIds: (ids: ReadonlySet<string>) => void;
  setHistoryMode: (mode: "history") => void;
  setActivePanelTab: (tab: "notes") => void;
  setReviewReturnView: (view: "library") => void;
  setLibraryTarget: (target: undefined) => void;
  setActiveView: (view: "data" | "review", tab?: "import") => void;
  setLibraryFocusByNature: (update: (current: FocusByNature) => FocusByNature) => void;
  liveList: {
    captureFocus: (key: string | null) => void;
    commit: (state: TradeLibraryBrowseState) => void;
  };
  libraryBrowseByNature: { current: Map<SharedScope["nature"], TradeLibraryBrowseState> };
  setLibraryFocusRestoreOverride: (value: undefined) => void;
  setLibraryFocusReturnTrigger: (value: null) => void;
};

export function WorkspaceLibraryPage(props: WorkspaceLibraryPageProps) {
  const {
    homeLibraryEntry,
    libraryDataScope,
    directoryPage,
    formalSimulationEntry,
    showDemo,
    tradeLibraryEntries,
    homeActivityRange,
    localizeVisibleOnly,
    hydrated,
    quotedEntry,
    hydratedMarketIds,
    marketDataDailyStatuses,
    librarySourceSnapshot,
    libraryBrowseState,
    libraryFocusRestoreOverride,
    libraryFocusByNature,
    libraryFocusReturnTrigger,
    selectRoom,
    returnToDashboardSource,
    clearHomeActivityRange,
    onOpenSimulation,
    requireAuthoritative,
    saveEpisodeReview,
    openDataCheck,
    startMarketDataUpdate,
    localizeLibraryPage,
    changeLibraryScope,
    claimDirectoryMount,
    requireCurrentStock,
    setDetailDailyId,
    deferNavigation,
    withCurrentTrades,
    importedInstruments,
    selectImportedSummary,
    setNavigationNotice,
    setReviewQueueIds,
    setLibraryCandidateIds,
    setHistoryMode,
    setActivePanelTab,
    setReviewReturnView,
    setLibraryTarget,
    setActiveView,
    setLibraryFocusByNature,
    liveList,
    libraryBrowseByNature,
    setLibraryFocusRestoreOverride,
    setLibraryFocusReturnTrigger,
    ...libraryProps
  } = props;

  const [pendingRefreshReview, setPendingRefreshReview] = useState<PendingRefreshReview | null>(null);
  const continueRefreshReviewRef = useRef<HTMLButtonElement>(null);
  const pendingRefreshAttemptRef = useRef(0);
  const sharedScopeIdentity = JSON.stringify(libraryProps.sharedScope);
  // Drop an obsolete confirmation before paint, including changes via browser history.
  if (pendingRefreshReview && pendingRefreshReview.scopeIdentity !== sharedScopeIdentity) {
    setPendingRefreshReview(null);
  }
  const previousPendingScope = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (previousPendingScope.current && previousPendingScope.current !== sharedScopeIdentity) {
      clearLibraryHistoryTransient();
      pendingRefreshAttemptRef.current += 1;
    }
    previousPendingScope.current = pendingRefreshReview?.scopeIdentity;
    if (pendingRefreshReview) continueRefreshReviewRef.current?.focus();
  }, [pendingRefreshReview, sharedScopeIdentity]);

  const cancelRefreshedReview = () => {
    const returnFocus = pendingRefreshReview?.returnFocus;
    clearLibraryHistoryTransient();
    pendingRefreshAttemptRef.current += 1;
    setPendingRefreshReview(null);
    returnFocus?.focus();
  };

  const continueRefreshedReview = () => {
    const pending = pendingRefreshReview;
    if (!pending) return;
    const attempt = pendingRefreshAttemptRef.current;
    withCurrentTrades(refreshed => {
      if (attempt !== pendingRefreshAttemptRef.current) return;
      if (refreshed) {
        clearLibraryHistoryTransient();
        pendingRefreshAttemptRef.current += 1;
        setPendingRefreshReview(null);
        setNavigationNotice("交易库再次变化，请返回列表重新选择。");
        pending.returnFocus?.focus();
        return;
      }
      const entry = tradeLibraryEntries.find(item => item.instrument.id === pending.instrumentId);
      if (!sameRefreshReviewIdentity(pending, entry)) {
        clearLibraryHistoryTransient();
        pendingRefreshAttemptRef.current += 1;
        setPendingRefreshReview(null);
        setNavigationNotice("交易回合或所属账户已变化，请留在交易库重新选择。");
        pending.returnFocus?.focus();
        return;
      }
      const summary = importedInstruments.find(item => item.instrument.id === pending.instrumentId);
      if (!summary || !selectImportedSummary(summary, pending.episodeId)) {
        clearLibraryHistoryTransient();
        pendingRefreshAttemptRef.current += 1;
        setPendingRefreshReview(null);
        setNavigationNotice("该交易回合已合并或消失，请留在交易库重新选择。");
        pending.returnFocus?.focus();
        return;
      }
      setPendingRefreshReview(null);
      setNavigationNotice(null);
      setReviewQueueIds(pending.queueIds);
      setLibraryCandidateIds(new Set(pending.candidateIds));
      setHistoryMode("history");
      setActivePanelTab("notes");
      setReviewReturnView("library");
      setLibraryTarget(undefined);
      setActiveView("review");
    });
  };

  const restoredLibraryTransient = restoreLibraryHistoryTransient(libraryBrowseState, tradeLibraryEntries, formalSimulationEntry && !showDemo);
  const effectiveLibraryBrowseState = restoredLibraryTransient?.browseState ?? libraryBrowseState;
  const effectiveLibraryFocusKey = restoredLibraryTransient?.transient.focusKey ??
    (hasLibraryHistoryTransient() ? undefined : libraryFocusByNature[libraryProps.sharedScope.nature]);
  const currentLibraryTransient = readLibraryHistoryTransient();

  return (
    <div className="library-page-shell">
      {homeLibraryEntry?.notice && <p role="status">{homeLibraryEntry.notice}</p>}
      {libraryDataScope.isScoped && (libraryDataScope.error || libraryDataScope.phase === "upgrading") && (
        <p role="status" className="navigation-notice">
          {libraryDataScope.error ? <>完整交易库读取失败：{libraryDataScope.error} <button className="library-scope-retry" onClick={() => void libraryDataScope.ensureFull().catch(() => undefined)}>重试完整读取</button></> : libraryDataScope.phase === "upgrading" ? "正在读取完整交易库，当前证券和筛选保持不变…" : null}
        </p>
      )}
      <TradeLibrary
        {...libraryProps}
        directoryRevision={directoryPage?.liveDirectoryRevision}
        liveFillList={formalSimulationEntry && !showDemo}
        homeActivity={homeActivityRange}
        hasImportedTrades={tradeLibraryEntries.length > 0}
        claimDirectoryMount={directoryPage ? claimDirectoryMount : undefined}
        onRequireStock={directoryPage ? requireCurrentStock : undefined}
        dailyReady={quotedEntry ? hydratedMarketIds : undefined}
        dailyReadStatuses={quotedEntry ? marketDataDailyStatuses : undefined}
        onRequireDaily={quotedEntry ? setDetailDailyId : undefined}
        onVisibleInstruments={localizeVisibleOnly && hydrated && !directoryPage && !libraryDataScope.isScoped && libraryProps.sharedScope.nature === "live" ? localizeLibraryPage : undefined}
        onOpenSimulation={formalSimulationEntry ? onOpenSimulation : undefined}
        deferReviewSelection
        sourceBar={(pendingRefreshReview || homeLibraryEntry?.returnTo || librarySourceSnapshot || (libraryProps.sharedScope.nature === "live" && homeActivityRange && (homeActivityRange.from || homeActivityRange.to))) && <div className="library-source-bar">
          {pendingRefreshReview && <div role="status" aria-live="polite">
            {pendingRefreshReview.instrumentName}（{pendingRefreshReview.instrumentSymbol}）· 入场 {pendingRefreshReview.startedAt.slice(0, 10)} 已刷新，仍在当前列表。
            <button type="button" className="library-source-return" ref={continueRefreshReviewRef} onClick={continueRefreshedReview}>继续同一回合</button>
            <button type="button" className="library-source-return" onClick={cancelRefreshedReview}>取消</button>
          </div>}
          {libraryProps.sharedScope.nature === "live" && homeActivityRange && (homeActivityRange.from || homeActivityRange.to) && <span role="status">首页成交期间：{homeActivityRange.from ?? "最早"} 至 {homeActivityRange.to ?? "最新"}</span>}
          {homeLibraryEntry?.returnTo && <a className="library-source-return" href={homeLibraryEntry.returnTo} onClick={event => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            selectRoom("home");
          }}>返回我的交易室</a>}
          {librarySourceSnapshot && <button type="button" className="library-source-return" onClick={returnToDashboardSource}>返回我的交易室</button>}
          {libraryProps.sharedScope.nature === "live" && homeActivityRange && (homeActivityRange.from || homeActivityRange.to) && <button type="button" className="library-source-return" onClick={clearHomeActivityRange}>清除成交期间</button>}
        </div>}
        onRequireFullData={directoryPage ? requireAuthoritative : libraryDataScope.isScoped ? libraryDataScope.ensureFull : undefined}
        onSharedScopeChange={changeLibraryScope}
        sharedSimulationRunEntries={libraryDataScope.isScoped ? undefined : tradeLibraryEntries}
        defaultMode="stocks"
        key={`${libraryProps.target?.requestId ?? 0}:${libraryProps.sharedScope.nature}`}
        initialBrowseState={effectiveLibraryBrowseState}
        queueSelectionScopeReady={libraryProps.reviewsHydrated && libraryDataScope.phase !== "loading" && libraryDataScope.phase !== "upgrading"}
        initialFocusKey={libraryFocusRestoreOverride === undefined ? effectiveLibraryFocusKey : libraryFocusRestoreOverride ?? undefined}
        focusReturnTrigger={libraryFocusReturnTrigger}
        onFocusKeyChange={key => {
          if (restoredLibraryTransient && key !== restoredLibraryTransient.transient.focusKey) {
            clearLibraryHistoryTransient();
          }
          if (libraryProps.sharedScope.nature === "live") liveList.captureFocus(key);
          const nextKey = key || undefined;
          setLibraryFocusByNature(current => current[libraryProps.sharedScope.nature] === nextKey ? current : { ...current, [libraryProps.sharedScope.nature]: nextKey });
        }}
        onBrowseStateChange={state => {
          const transient = currentLibraryTransient ?? restoredLibraryTransient?.transient;
          // Do not consume a valid entry while the first indexed page is still
          // loading. Once restoration has succeeded, a missing expansion is
          // an explicit collapse and must invalidate the one-shot snapshot.
          const restored = restoredLibraryTransient?.transient;
          const expansionInvalid = restored?.mode === "stocks" &&
            (restored.expandedFill
              ? state.showFills !== false && state.expandedFill?.id !== restored.expandedFill.id
              : !state.expandedStockIds.includes(restored.instrumentId));
          if (transient && (transient.rangeKey !== libraryHistoryTransientRangeKey(state) || expansionInvalid)) {
            clearLibraryHistoryTransient();
            setLibraryFocusByNature(current => current[libraryProps.sharedScope.nature] === transient.focusKey
              ? { ...current, [libraryProps.sharedScope.nature]: undefined }
              : current);
          }
          libraryBrowseByNature.current.set(libraryProps.sharedScope.nature, state);
          liveList.commit(state);
          setLibraryFocusRestoreOverride(undefined);
          setLibraryFocusReturnTrigger(null);
        }}
        scopeFilterEntries={homeLibraryEntry ? filterEntriesBySharedScope(tradeLibraryEntries, libraryProps.sharedScope) : undefined}
        onOpenInReview={(instrumentId, episodeId, queueIds, candidateIds) => directoryPage ? deferNavigation(api => {
          if (!api.openLibraryEpisode(instrumentId, episodeId)) return;
          setReviewQueueIds(queueIds);
          setLibraryCandidateIds(new Set(candidateIds));
        }, instrumentId, episodeId) : withCurrentTrades(refreshed => {
          if (pendingRefreshReview) {
            pendingRefreshAttemptRef.current += 1;
            setPendingRefreshReview(null);
          }
          if (refreshed) {
            const entry = tradeLibraryEntries.find(item => item.instrument.id === instrumentId);
            const identity = entry && episodeIdentity(entry, episodeId);
            if (!identity) {
              setNavigationNotice("该交易回合已变化，请留在交易库重新选择。");
              return;
            }
            pendingRefreshAttemptRef.current += 1;
            setPendingRefreshReview({
              instrumentId,
              episodeId,
              instrumentName: entry.instrument.name,
              instrumentSymbol: entry.instrument.symbol,
              ...identity,
              queueIds,
              candidateIds,
              returnFocus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
              scopeIdentity: sharedScopeIdentity,
            });
            return;
          }
          const summary = importedInstruments.find(item => item.instrument.id === instrumentId);
          if (!summary || !selectImportedSummary(summary, episodeId)) {
            setNavigationNotice("该交易回合已变化，请返回股票库重新选择。");
            return;
          }
          setNavigationNotice(null);
          setReviewQueueIds(queueIds);
          setLibraryCandidateIds(new Set(candidateIds));
          setHistoryMode("history");
          setActivePanelTab("notes");
          setReviewReturnView("library");
          setLibraryTarget(undefined);
          setActiveView("review");
        })}
        onSaveReview={async record => {
          if (directoryPage) {
            await requireAuthoritative();
            throw Error("已读取完整记录，请核对后再次保存。");
          }
          await libraryDataScope.ensureFull();
          await saveEpisodeReview(record);
        }}
        onInspectData={directoryPage
          ? (id, account) => deferNavigation(api => api.openDataCheck(id, account), id, undefined, account)
          : openDataCheck}
        onRefreshMarketData={instrumentId => directoryPage
          ? deferNavigation(api => void api.startMarketDataUpdate([instrumentId], { refreshMetadata: true, priority: "interactive" }), instrumentId)
          : void libraryDataScope.ensureFull().then(() => startMarketDataUpdate([instrumentId], { refreshMetadata: true, priority: "interactive" })).catch(() => undefined)}
        onImport={() => setActiveView("data", "import")}
      />
    </div>
  );
}
