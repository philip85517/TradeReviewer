import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { HomeMarketReadScheduler } from "../../lib/market/home-market-read-scheduler";
import { preparedDisplaySummaryCache, type RecallEvidencePublication } from "../../lib/recall/evidence-publication";
import { seedInstrumentSummaryCache, type InstrumentSummaryCache } from "../../lib/reviews/instrument-derived-cache";
import { tradeRepairClient } from "../../lib/storage/trade-repair-client";
import type { TradeRevisionRequest } from "../../lib/storage/trade-revisions";
import { buildInstrumentTradeSummaries } from "../../lib/trades/instruments";
import type { TradeExecution } from "../../lib/trades/types";
import type { useLibraryDataScope } from "./library-data-scope";
import { sortedEpisodes } from "./market-read";
import type { WorkspaceView, RetainedDisplay, RevisionDisplayOwner } from "./workspace-bootstrap";

type ReloadInput = {
  reloadKey: number;
  invalidateBootstrapRef: RefObject<() => void>;
  sharedScopeChangeGeneration: RefObject<number>;
  evidencePublicationRef: RefObject<RecallEvidencePublication | undefined>;
  setEvidencePublication: Dispatch<SetStateAction<RecallEvidencePublication | undefined>>;
};

export function useWorkspaceReload({
  reloadKey, invalidateBootstrapRef, sharedScopeChangeGeneration, evidencePublicationRef, setEvidencePublication,
}: ReloadInput) {
  const [bootstrapAttempt, setBootstrapAttempt] = useState<object>({});
  const importedExecutionsRef = useRef<TradeExecution[] | null>(null);
  const rawExecutionsRef = useRef<TradeExecution[] | null>(null);
  const rawGenerationRef = useRef(0);
  const currentExecutionSnapshot = useCallback(() => importedExecutionsRef.current ?? [], []);

  const retainedDisplayRef = useRef<RetainedDisplay | undefined>(undefined);
  const revisionDisplayOwner = useRef<RevisionDisplayOwner | undefined>(undefined);
  const currentBootstrapEffect = useRef<object | undefined>(undefined);
  const currentDisplayReloadKey = useRef(reloadKey);
  useLayoutEffect(() => { currentDisplayReloadKey.current = reloadKey; }, [reloadKey]);
  const [retained, setRetained] = useState<RetainedDisplay>();
  const bootstrapGeneration = useRef(0);
  const bootstrapController = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    invalidateBootstrapRef.current = () => {
      retainedDisplayRef.current = undefined;
      setRetained(undefined);
      revisionDisplayOwner.current = undefined;
      bootstrapGeneration.current += 1;
      bootstrapController.current?.abort();
      evidencePublicationRef.current?.revoke();
      evidencePublicationRef.current = undefined;
      setEvidencePublication(undefined);
    };
  }, [evidencePublicationRef, invalidateBootstrapRef, setEvidencePublication]);
  const pendingMigrationReloads = useRef<Array<{ resolve: () => void; reject: (error: unknown) => void }>>([]);
  const reloadOwnerMounted = useRef(true);
  useEffect(() => {
    const pendingReloads = pendingMigrationReloads.current;
    reloadOwnerMounted.current = true;
    return () => {
      reloadOwnerMounted.current = false; revisionDisplayOwner.current = undefined; retainedDisplayRef.current = undefined;
      for (const request of pendingReloads.splice(0)) request.reject(new DOMException("Cancelled", "AbortError"));
    };
  }, []);
  const startRevisionAwareReload = useCallback((owner?: NonNullable<typeof revisionDisplayOwner.current>) => new Promise<void>((resolve, reject) => {
    if (!reloadOwnerMounted.current) {
      reject(new DOMException("Cancelled", "AbortError"));
      return;
    }
    // Only the same owner may carry a display across its own authoritative reload.
    const retained = owner
      && revisionDisplayOwner.current === owner
      && retainedDisplayRef.current === owner.display
      && owner.display.executions === currentExecutionSnapshot()
      && owner.display.scopeGeneration === sharedScopeChangeGeneration.current
      && owner.display.rawGeneration === rawGenerationRef.current
      && owner.display.reloadKey === currentDisplayReloadKey.current
      ? owner : undefined;
    invalidateBootstrapRef.current();
    const attempt = {};
    if (retained) {
      retained.toAttempt = attempt;
      revisionDisplayOwner.current = retained;
      retainedDisplayRef.current = retained.display;
      setRetained(retained.display);
    }
    pendingMigrationReloads.current.push({ resolve, reject });
    setBootstrapAttempt(attempt);
  }), [currentExecutionSnapshot, invalidateBootstrapRef, sharedScopeChangeGeneration]);
  const reloadAfterMigrationCommit = useCallback(() => startRevisionAwareReload(), [startRevisionAwareReload]);

  return {
    bootstrapAttempt, setBootstrapAttempt, bootstrapGeneration, bootstrapController, pendingMigrationReloads,
    currentExecutionSnapshot, importedExecutionsRef, rawExecutionsRef, rawGenerationRef,
    retained, setRetained, currentBootstrapEffect, revisionDisplayOwner, retainedDisplayRef, currentDisplayReloadKey,
    reloadOwnerMounted, startRevisionAwareReload, reloadAfterMigrationCommit,
  };
}

type RevisionInput = {
  reload: ReturnType<typeof useWorkspaceReload>;
  libraryDataScope: Pick<ReturnType<typeof useLibraryDataScope>, "reloadKey" | "request" | "context">;
  invalidateBootstrapRef: ReloadInput["invalidateBootstrapRef"];
  sharedScopeChangeGeneration: ReloadInput["sharedScopeChangeGeneration"];
  evidencePublicationRef: ReloadInput["evidencePublicationRef"];
  instrumentSummaryCacheRef: RefObject<InstrumentSummaryCache | undefined>;
  selectedInstrumentId: string;
  selectedEpisodeId: string;
  selectedAccountId?: string;
  activeView: WorkspaceView;
  dataTarget: object | undefined;
  marketReadScheduler: Pick<HomeMarketReadScheduler, "pauseBackground">;
  setNavigationNotice: Dispatch<SetStateAction<string | null>>;
  showDemo: boolean;
};

export function useWorkspaceRevisions({
  reload, libraryDataScope, invalidateBootstrapRef, sharedScopeChangeGeneration, evidencePublicationRef,
  instrumentSummaryCacheRef, selectedInstrumentId, selectedEpisodeId, selectedAccountId, activeView,
  dataTarget, marketReadScheduler, setNavigationNotice, showDemo,
}: RevisionInput) {
  const {
    currentExecutionSnapshot, rawGenerationRef, retainedDisplayRef, setRetained,
    currentBootstrapEffect, revisionDisplayOwner, reloadAfterMigrationCommit, startRevisionAwareReload,
  } = reload;
  const selectionKey = JSON.stringify([selectedInstrumentId, selectedEpisodeId, activeView]);
  const selectionIdentityRef = useRef({ key: selectionKey, id: selectedEpisodeId, generation: 0 });
  useLayoutEffect(() => {
    if (selectionIdentityRef.current.key !== selectionKey) {
      selectionIdentityRef.current = { key: selectionKey, id: selectedEpisodeId, generation: selectionIdentityRef.current.generation + 1 };
    }
  }, [selectionKey, selectedEpisodeId]);
  const identityLifeRef = useRef(0);
  const invalidateIdentityLife = useEffectEvent((life: number) => {
    if (identityLifeRef.current === life) identityLifeRef.current++;
  });
  // Retain the dialog lifecycle guard for revisions without creating the
  // removed identity-verification worker.
  useEffect(() => {
    const life = ++identityLifeRef.current;
    return () => invalidateIdentityLife(life);
  }, [dataTarget]);
  async function reviseCurrentTrades(input: TradeRevisionRequest) {
    const releaseBackground = marketReadScheduler.pauseBackground();
    try {
      const life = identityLifeRef.current;
      const selection = selectionIdentityRef.current;
      const instrumentId = selectedInstrumentId;
      const scopeGeneration = sharedScopeChangeGeneration.current;
      const scopeRequest = libraryDataScope.request;
      const prior = evidencePublicationRef.current;
      const display = prior?.effectiveExecutions === currentExecutionSnapshot() ? prior.displaySnapshot : undefined;
      invalidateBootstrapRef.current();
      if (display) instrumentSummaryCacheRef.current = preparedDisplaySummaryCache(display) ?? seedInstrumentSummaryCache(display.summaries);
      if (display) retainedDisplayRef.current = {
        display,
        executions: currentExecutionSnapshot(),
        scopeGeneration: sharedScopeChangeGeneration.current,
        rawGeneration: rawGenerationRef.current,
        reloadKey: libraryDataScope.reloadKey
      };
      setRetained(retainedDisplayRef.current);
      const owner = retainedDisplayRef.current && currentBootstrapEffect.current
        ? { display: retainedDisplayRef.current, fromEffect: currentBootstrapEffect.current, claimed: false }
        : undefined;
      revisionDisplayOwner.current = owner;
      try {
        await tradeRepairClient.reviseChanges(input);
      } catch (error) {
        revisionDisplayOwner.current = undefined; retainedDisplayRef.current = undefined; setRetained(undefined);
        try { await reloadAfterMigrationCommit(); } catch { /* Preserve the original write error. */ }
        throw error;
      }
      const live = () => identityLifeRef.current === life
        && selectionIdentityRef.current === selection
        && sharedScopeChangeGeneration.current === scopeGeneration;
      const warning = "修订已保存，但本地数据或回合核对未完成。请重新载入已保存数据后继续核对。";
      try {
        await startRevisionAwareReload(owner);
        if (!live()) return { kind: "verification-failed" as const };
        const publication = evidencePublicationRef.current;
        if (!showDemo && (!publication || publication.effectiveExecutions !== currentExecutionSnapshot())) throw new Error("权威数据不可用");
        if (selection.id) {
          if (!instrumentId) throw new Error("证券不可用");
          if (libraryDataScope.context.current && (
            !scopeRequest
            || scopeRequest.accountId !== selectedAccountId
            || scopeRequest.instrumentId !== instrumentId
            || libraryDataScope.context.current.scope.accountId !== selectedAccountId
            || libraryDataScope.context.current.scope.instrumentId !== instrumentId
          )) throw new Error("范围不覆盖原选择");
          const episodes = publication
            ? publication.episodesForInstrument(instrumentId)
            : sortedEpisodes(buildInstrumentTradeSummaries(currentExecutionSnapshot()).find(summary => summary.instrument.id === instrumentId));
          if (!episodes.some(episode => episode.id === selection.id))
            setNavigationNotice("成交已修订，原回合身份发生变化。请重新选择回合；原笔记和绘图已保留，可在数据检查中核对。");
          else setNavigationNotice(previous => previous === warning ? null : previous);
        }
      } catch {
        if (live()) setNavigationNotice(warning);
        return { kind: "verification-failed" as const };
      }
    } finally {
      releaseBackground();
    }
  }

  return { selectionIdentityRef, reviseCurrentTrades };
}
