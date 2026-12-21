import type { Dispatch, MutableRefObject, SetStateAction } from "react";

import type { GlobalSearchResult } from "../../lib/reviews/trading-room-global-entries";
import {
  roomFiltersFromScope,
  type HistoryLibraryNavigationRequest,
  type PendingLibraryNavigationRequest,
  type RoomPendingSourceSnapshot,
} from "../../lib/reviews/trading-room-pending";
import type { SharedScope } from "../../lib/reviews/shared-scope";
import { normalizeTradeLibraryBrowseState } from "../library/library-browse-state";
import type {
  TradeLibraryBrowseState,
  TradeLibraryTarget,
} from "../library/trade-library";
import type { WorkspaceView } from "./workspace-bootstrap";

type StateSetter<T> = Dispatch<SetStateAction<T>>;

export type WorkspaceLibraryNavigation = {
  libraryBrowseByNature: MutableRefObject<
    Map<SharedScope["nature"], TradeLibraryBrowseState>
  >;
  libraryBrowseState: TradeLibraryBrowseState | undefined;
  libraryTargetSequence: MutableRefObject<number>;
  sharedScope: SharedScope;
  setActiveView: (view: WorkspaceView) => void;
  setDashboardRestoreContext: StateSetter<RoomPendingSourceSnapshot | null>;
  setLibraryBrowseState: StateSetter<TradeLibraryBrowseState | undefined>;
  setLibrarySourceSnapshot: StateSetter<RoomPendingSourceSnapshot | null>;
  setLibraryTarget: StateSetter<TradeLibraryTarget | undefined>;
  setNavigationNotice: StateSetter<string | null>;
  setPlaying: StateSetter<boolean>;
  updateSharedScope: (
    patch: Partial<SharedScope>,
    fullDataReady?: boolean,
    explicitSource?: boolean,
  ) => void;
};

export function createWorkspaceLibraryEntry(input: WorkspaceLibraryNavigation) {
  const {
    libraryBrowseByNature, libraryBrowseState, libraryTargetSequence, sharedScope, updateSharedScope,
    setActiveView, setDashboardRestoreContext, setLibraryBrowseState, setLibrarySourceSnapshot,
    setLibraryTarget, setNavigationNotice, setPlaying,
  } = input;

  function enterLibrary(
    request?: PendingLibraryNavigationRequest | HistoryLibraryNavigationRequest,
  ) {
    const mode = request ? "queue" : "stocks";
    const scope = request ? request.sourceSnapshot?.sharedScope : sharedScope;
    const nature = scope?.nature === "simulation" ? "simulation" : "live";
    // Reset both list pages and local filters. Preserve independent fill and statistics preferences.
    const previous = libraryBrowseByNature.current.get(sharedScope.nature) ?? libraryBrowseState;
    setLibraryBrowseState({
      ...previous,
      ...normalizeTradeLibraryBrowseState({
        account: "all",
        accounts: request && scope ? [...scope.accountIds] : [],
        closeDateFrom: request?.closeDateFrom,
        closeDateTo: request?.closeDateTo,
        roomFilters: roomFiltersFromScope(request?.sourceSnapshot?.roomScope),
        tradeNature: nature,
        simulationRunId: nature === "simulation" ? scope?.simulationRunId ?? "all" : "all",
        reviewStatus: request?.reviewStatus ?? "all",
        positionStatus: request?.positionStatus ?? "all",
      }, mode),
    });
    setActiveView("library");
  }

  function showSearchResult(
    result: Pick<GlobalSearchResult, "instrumentId" | "episodeId">,
  ) {
    setPlaying(false);
    setNavigationNotice(null);
    setLibrarySourceSnapshot(null);
    setDashboardRestoreContext(null);
    setLibraryTarget({
      requestId: ++libraryTargetSequence.current,
      instrumentId: result.instrumentId,
      episodeId: result.episodeId,
    });
    enterLibrary();
  }

  function openLibraryQueue(request: PendingLibraryNavigationRequest | HistoryLibraryNavigationRequest) {
    const source = request.sourceSnapshot;
    if (source) updateSharedScope(source.sharedScope, false, true);
    setPlaying(false);
    setNavigationNotice(null);
    setLibrarySourceSnapshot(source);
    setLibraryTarget(undefined);
    enterLibrary(request);
  }

  return { showSearchResult, openLibraryQueue };
}
