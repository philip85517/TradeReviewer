import type { Dispatch, MutableRefObject, SetStateAction } from "react";

import type { InstrumentTradeSummary } from "../../lib/trades/instruments";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import type { RoomPendingSourceSnapshot } from "../../lib/reviews/trading-room-pending";
import { buildReviewQueue } from "../../lib/reviews/review-queue";
import { displayTradeNature } from "../../lib/trades/trading-nature";
import type { TradeEpisode } from "../../lib/trades/types";
import type { SharedScope } from "../../lib/reviews/shared-scope";
import type { WorkspaceLibraryNavigation } from "./workspace-library-entry";
import type { WorkspaceView } from "./workspace-bootstrap";

type StateSetter<T> = Dispatch<SetStateAction<T>>;

export type ReviewReturnView = Exclude<WorkspaceView, "review">;

export type WorkspaceReviewRoutingInput = WorkspaceLibraryNavigation & {
  activeView: WorkspaceView;
  activeEpisodeId: string;
  hasDashboard: boolean;
  importedInstruments: readonly InstrumentTradeSummary[];
  setLibraryFocusByNature: StateSetter<Partial<Record<SharedScope["nature"], string>>>;
  setLibraryFocusReturnTrigger: StateSetter<Element | null>;
  librarySourceSnapshot: RoomPendingSourceSnapshot | null;
  notificationOrigin: MutableRefObject<ReviewReturnView | null>;
  reviewQueueIds: string[] | undefined;
  reviewReturnView: ReviewReturnView;
  selectedEpisode: TradeEpisode | undefined;
  selectedEpisodeId: string;
  selectedImportedInstrumentId: string | undefined;
  tradeLibraryEntries: TradeLibraryEntry[];
  selectImportedSummary: (summary: InstrumentTradeSummary, episodeId?: string) => boolean;
  withCurrentTrades: (open: (reloaded: boolean) => void) => void;
  notify: (message: string) => void;
  setActivePanelTab: StateSetter<"stats" | "notes">;
  setHistoryMode: StateSetter<"history" | "replay">;
  setHomeActivityRange: (range: null) => void;
  setImportManagementOpen: StateSetter<boolean>;
  setReviewQueueIds: StateSetter<string[] | undefined>;
  setReviewReturnView: (view: ReviewReturnView) => void;
};

export function createWorkspaceReviewRouting(input: WorkspaceReviewRoutingInput) {
  const {
    activeEpisodeId, activeView, hasDashboard, importedInstruments, librarySourceSnapshot,
    libraryBrowseByNature, libraryBrowseState, libraryTargetSequence, sharedScope, updateSharedScope,
    notificationOrigin, reviewQueueIds, reviewReturnView, selectedEpisode, selectedEpisodeId,
    selectedImportedInstrumentId, tradeLibraryEntries, selectImportedSummary, withCurrentTrades, notify,
    setActivePanelTab, setActiveView, setDashboardRestoreContext, setHistoryMode, setHomeActivityRange,
    setImportManagementOpen, setLibraryBrowseState, setLibraryFocusByNature, setLibraryFocusReturnTrigger,
    setLibrarySourceSnapshot, setLibraryTarget, setNavigationNotice, setPlaying, setReviewQueueIds,
    setReviewReturnView,
  } = input;

  function latestBrowseState() {
    return libraryBrowseByNature.current.get(sharedScope.nature) ?? libraryBrowseState;
  }

  function restoreList() {
    const latest = latestBrowseState();
    setLibraryBrowseState(latest ? { ...latest, selectedInstrumentId: null, selectedEpisodeId: null } : undefined);
  }

  function openLibraryEpisode(
    instrumentId: string,
    episodeId: string,
    scopeKey?: string,
    nextReturnView: ReviewReturnView = "library",
    source?: "notification",
  ) {
    setReviewReturnView(nextReturnView);
    const summary = importedInstruments.find((item) => item.instrument.id === instrumentId);
    if (summary && selectImportedSummary(summary, episodeId)) {
      notificationOrigin.current = source === "notification" ? nextReturnView : null;
      setHistoryMode("history");
      setReviewQueueIds(undefined);
      setActivePanelTab("notes");
      setLibraryTarget(undefined);
      setNavigationNotice(null);
      setActiveView("review");
      return true;
    }
    setLibraryBrowseState(latestBrowseState());
    setLibraryTarget({
      requestId: ++libraryTargetSequence.current,
      instrumentId,
      episodeId,
      ...(scopeKey ? { scopeKey } : {}),
    });
    setActiveView("library");
    return false;
  }

  function showLibraryList() {
    if (activeView !== "library") setLibraryFocusReturnTrigger(document.activeElement);
    // A correction can change the episode ID. Restore its stock, never a different round.
    if (activeView === "review" && !selectedEpisode && selectedImportedInstrumentId) {
      setLibraryFocusByNature(current => current[sharedScope.nature] === `control:stock-round:${selectedEpisodeId}`
        ? { ...current, [sharedScope.nature]: `control:stock:${selectedImportedInstrumentId}` }
        : current);
    }
    setImportManagementOpen(false);
    setPlaying(false);
    setLibraryTarget(undefined);
    restoreList();
    setActiveView("library");
  }

  function returnToLibrary() {
    withCurrentTrades(showLibraryList);
  }

  function clearHomeActivityRange() {
    setHomeActivityRange(null);
    // Reload must retain the explicit all-period choice instead of replaying
    // the homepage's original date query. Keep the other source context.
    const url = new URL(window.location.href);
    url.searchParams.set("rangeMode", "all");
    for (const key of ["from", "to", "tradeStart", "tradeEnd"]) url.searchParams.delete(key);
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }

  function returnToDashboardSource() {
    const source = librarySourceSnapshot;
    if (!source) {
      setActiveView(hasDashboard ? "dashboard" : "library");
      return;
    }
    if (!hasDashboard) {
      setLibrarySourceSnapshot(null);
      setDashboardRestoreContext(null);
      setActiveView("library");
      return;
    }
    updateSharedScope(source.sharedScope, false, true);
    setDashboardRestoreContext(source);
    setLibrarySourceSnapshot(null);
    setLibraryTarget(undefined);
    setPlaying(false);
    setActiveView("dashboard");
  }

  function returnFromReview() {
    if (reviewReturnView === "library") {
      returnToLibrary();
      return;
    }
    setPlaying(false);
    setLibraryTarget(undefined);
    if (reviewReturnView === "dashboard") returnToDashboardSource();
    else setActiveView(reviewReturnView);
  }

  function continueFromReview() {
    const candidates = buildReviewQueue(tradeLibraryEntries, {
      status: "pending",
      ...(reviewQueueIds
        ? {}
        : {
            account: selectedEpisode?.accountId,
            nature: selectedEpisode?.executions[0]
              ? displayTradeNature(selectedEpisode.executions[0])
              : undefined,
            simulationRunId: selectedEpisode?.simulationRunId,
          }),
    });
    const next = reviewQueueIds
      ? candidates
          .filter((row) => reviewQueueIds.indexOf(row.item.episode.id) > reviewQueueIds.indexOf(activeEpisodeId))
          .sort((left, right) => reviewQueueIds.indexOf(left.item.episode.id) - reviewQueueIds.indexOf(right.item.episode.id))[0]
      : candidates.find((row) => row.item.episode.id !== activeEpisodeId);
    if (next) {
      const summary = importedInstruments.find((item) => item.instrument.id === next.entry.instrument.id);
      if (summary && selectImportedSummary(summary, next.item.episode.id)) {
        setActivePanelTab("notes");
        setPlaying(false);
        return;
      }
    }
    setReviewQueueIds(undefined);
    setLibraryTarget(undefined);
    if (reviewReturnView === "library") {
      restoreList();
    }
    notify("本轮复盘已完成，可以到阶段总结整理下一步。");
    setActiveView(reviewReturnView);
  }

  return {
    openLibraryEpisode,
    returnToLibrary,
    clearHomeActivityRange,
    returnToDashboardSource,
    returnFromReview,
    continueFromReview,
  };
}
