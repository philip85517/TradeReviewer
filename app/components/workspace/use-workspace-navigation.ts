import { useRef, useState, useLayoutEffect, type RefObject } from "react";
import { DirectoryExpired, type useLiveDirectory } from "./use-live-directory";
import type { RecallLeaveGuard } from "../recall/recall-workspace";
import type { GlobalSearchResult } from "../../lib/reviews/trading-room-global-entries";
import type { SharedScope } from "../../lib/reviews/shared-scope";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import { captureMarketReturn, restoreMarketReturn } from "../insights/market-breakdown";
import type { useWorkspaceReload } from "./use-workspace-revisions";
import type { NavigationRead, WorkspaceView } from "./workspace-bootstrap";
import { isAbortError } from "./market-read";

type DirectoryUpgrade = { promise: Promise<void> };

type CommittedDirectoryApi = {
  entries: readonly TradeLibraryEntry[];
  showSearchResult: (result: GlobalSearchResult) => void;
};

type DeferredNavigationApi = {
  changeLibraryScope: (patch: Partial<SharedScope>) => void;
};

type WorkspaceNavigationInput = {
  activeView: WorkspaceView;
  sharedScope: SharedScope;
  reviewReturnView: WorkspaceView;
  isScoped: boolean;
  directoryPage: boolean;
  directory: Pick<ReturnType<typeof useLiveDirectory>, "model" | "requireStock">;
  directoryUpgrade: RefObject<DirectoryUpgrade | null>;
  getCommitted: () => CommittedDirectoryApi | undefined;
  requireAuthoritative: () => Promise<void>;
  deferNavigation: (action: (api: DeferredNavigationApi) => void) => void;
  updateSharedScope: (
    patch: Partial<SharedScope>,
    fullDataReady?: boolean,
    explicitSource?: boolean,
    focusGeneration?: number,
  ) => void;
  showSearchResult: (result: Pick<GlobalSearchResult, "instrumentId" | "episodeId">) => void;
  openLibraryEpisode: (
    instrumentId: string,
    episodeId: string,
    scopeKey?: string,
    returnView?: "insights",
  ) => void;
  insightScope: string;
  focusInteractionGeneration: RefObject<number>;
  navigationAttemptRef: RefObject<number>;
  liveRevision: RefObject<string | undefined>;
  sharedScopeChangeGeneration: RefObject<number>;
  reload: Pick<ReturnType<typeof useWorkspaceReload>, "bootstrapGeneration" | "rawGenerationRef" | "reloadOwnerMounted" | "pendingMigrationReloads">;
  reloadForNavigation: RefObject<((read: NavigationRead) => Promise<boolean | undefined>) | undefined>;
  recallLeaveGuardRef: RefObject<RecallLeaveGuard | null>;
  setNavigationNotice: (notice: string | null) => void;
  cancelTraversal: () => void;
};

export function useWorkspaceNavigation({
  activeView, reviewReturnView, sharedScope, isScoped, insightScope,
  directoryPage, directory, directoryUpgrade, getCommitted,
  requireAuthoritative, deferNavigation, updateSharedScope, showSearchResult, openLibraryEpisode,
  focusInteractionGeneration, navigationAttemptRef, liveRevision, sharedScopeChangeGeneration,
  reload, reloadForNavigation, recallLeaveGuardRef, setNavigationNotice, cancelTraversal,
}: WorkspaceNavigationInput) {
  const { rawGenerationRef, bootstrapGeneration, reloadOwnerMounted, pendingMigrationReloads } = reload;
  const insightsPage = useRef<HTMLDivElement>(null);
  const marketReturn = useRef<ReturnType<typeof captureMarketReturn>>(null);
  const [resumeMarket, setResumeMarket] = useState<"market" | "overall" | "ipo" | null>(null);
  // Only consume the return position after leaving review, never on a rejected save.
  useLayoutEffect(() => {
    if (activeView === "review" && reviewReturnView === "insights") return;
    const position = marketReturn.current;
    marketReturn.current = null;
    if (activeView === "insights" && resumeMarket && insightsPage.current && position?.scope === insightScope) {
      restoreMarketReturn(insightsPage.current, position);
    }
  }, [activeView, insightScope, resumeMarket, reviewReturnView]);

  function prepareInsightReturn() {
    const position = marketReturn.current;
    setResumeMarket(activeView === "review" && reviewReturnView === "insights" && position?.scope === insightScope ? position.view : null);
  }

  function withCurrentTrades(open: (reloaded: boolean) => void, targetNature = sharedScope.nature) {
    const revision = liveRevision.current;
    if (!revision || targetNature !== "live" || isScoped) {
      open(false);
      return;
    }
    const attempt = ++navigationAttemptRef.current;
    const scope = sharedScopeChangeGeneration.current;
    const raw = rawGenerationRef.current;
    const generation = bootstrapGeneration.current;
    const current = () => reloadOwnerMounted.current && attempt === navigationAttemptRef.current
      && scope === sharedScopeChangeGeneration.current;
    void (async () => {
      try {
        const response = await fetch("/api/storage/live-index?revision=1", { cache: "no-store" });
        if (!response.ok) throw new Error("Revision unavailable");
        const result = await response.json();
        if (!current() || generation !== bootstrapGeneration.current || raw !== rawGenerationRef.current) return;
        if (!result || typeof result !== "object" || !("revision" in result) ||
            typeof result.revision !== "string" || !result.revision) throw new Error("Revision unavailable");
        if (revision === result.revision) {
          open(false);
          return;
        }
        const reload = reloadForNavigation.current;
        if (!reload || pendingMigrationReloads.current.length) return;
        const refreshed = await reload({
          current: () => current() && generation === bootstrapGeneration.current && raw === rawGenerationRef.current,
          canLeave: async () => {
            if (activeView !== "review" || !recallLeaveGuardRef.current) return true;
            try { return await recallLeaveGuardRef.current(); }
            catch {
              if (current()) setNavigationNotice("复盘尚未保存，请重试保存后再离开。");
              return false;
            }
          },
        });
        if (refreshed && current() && generation === bootstrapGeneration.current && raw + 1 === rawGenerationRef.current) open(true);
      } catch {
        if (current() && generation === bootstrapGeneration.current && raw === rawGenerationRef.current) setNavigationNotice("无法核对最新交易数据，请重试或刷新页面。");
      } finally {
        if (current()) cancelTraversal();
      }
    })();
  }

  function changeLibraryScope(patch: Partial<SharedScope>) {
    if (directoryPage) {
      deferNavigation(api => api.changeLibraryScope(patch));
      return;
    }
    const next = patch.nature ? { nature: patch.nature } : patch;
    if (patch.nature !== "live" || sharedScope.nature === "live") {
      updateSharedScope(next);
      return;
    }
    const focus = focusInteractionGeneration.current;
    withCurrentTrades(() => updateSharedScope(next, false, false, focus), "live");
  }

  function openInsightEpisode(instrumentId: string, episodeId: string) {
    const position = captureMarketReturn(insightsPage.current, episodeId, insightScope);
    withCurrentTrades(refreshed => {
      if (refreshed) showSearchResult({ instrumentId, episodeId });
      else {
        marketReturn.current = position;
        openLibraryEpisode(instrumentId, episodeId, undefined, "insights");
      }
    });
  }

  async function requireCurrentStock(id: string) {
    try {
      await directory.requireStock(id);
    } catch (error) {
      if (!(error instanceof DirectoryExpired)) throw error;
      // A stale revision cannot be retried against the old directory.
      await requireAuthoritative();
    }
  }

  function openGlobalSearchResult(result: GlobalSearchResult) {
    if (!directoryPage) {
      withCurrentTrades(() => showSearchResult(result));
      return;
    }
    const attempt = ++navigationAttemptRef.current;
    const expected = directory.model?.ordered.find(row => row.instrument.id === result.instrumentId && row.episodeId === result.episodeId);
    const current = () => attempt === navigationAttemptRef.current && reloadOwnerMounted.current;
    setNavigationNotice(null);
    void (async () => {
      try {
        if (!directoryUpgrade.current) {
          try {
            await requireCurrentStock(result.instrumentId);
          } catch (error) {
            // A different stock may have finished upgrading this directory
            // and aborted the pending fetch. Only a committed full snapshot
            // can take its place. The attempt and target are checked below.
            if (!isAbortError(error) || !getCommitted()) throw error;
          }
        }
        if (!current()) return;
        if (directoryUpgrade.current) await directoryUpgrade.current.promise;
        if (!current()) return;
        // A full snapshot may have committed before the original read returned.
        // Re-identify a search target on that snapshot, never transfer a write.
        const api = getCommitted();
        if (!api) {
          showSearchResult(result);
          return;
        }
        if (!expected || !api.entries.some(entry => entry.instrument.id === result.instrumentId &&
            entry.instrument.market === result.market && entry.episodes.some(({ episode }) =>
              episode.id === result.episodeId && episode.accountId === expected.accountId))) {
          setNavigationNotice("交易数据已变化，请重新选择。");
          return;
        }
        api.showSearchResult(result);
      } catch (error) {
        if (current() && !isAbortError(error)) setNavigationNotice("读取股票详情失败，请重试或刷新交易库。");
      }
    })();
  }

  return {
    insightsPage, resumeMarket, prepareInsightReturn,
    withCurrentTrades,
    changeLibraryScope,
    openInsightEpisode,
    requireCurrentStock,
    openGlobalSearchResult,
  };
}
