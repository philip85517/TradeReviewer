import type { Dispatch, MutableRefObject, SetStateAction } from "react";

import {
  createDrawingHistory,
  type DrawingHistory,
} from "../../lib/chart/drawing-commands";
import type { DemoReplayFrame } from "../../lib/demo/replay-frame";
import type { DrawingTool } from "../../lib/chart/drawings";
import type { Candle, Timeframe } from "../../lib/market/types";
import type { EpisodeReviewState } from "../../lib/storage/review-storage";
import type { InstrumentTradeSummary } from "../../lib/trades/instruments";
import type { TradeEpisode } from "../../lib/trades/types";
import type { RecallDisplaySnapshot } from "../../lib/recall/evidence-publication";
import type { ReviewChartLocateRequest } from "../review/review-chart-workspace";
import type { RecallLeaveGuard } from "../recall/recall-workspace";
import type { WorkspaceView } from "./workspace-bootstrap";
import {
  replayCursorForEpisode,
  replayHistoryStartsAfter,
  resolveEpisodeTimeframeAvailability,
  sourceCandlesForTimeframe,
} from "./episode-timeline";
import { REVIEW_ID, fetchDemoFrame } from "./demo-session";
import {
  emptyMarketState,
  sortedEpisodes,
  type InstrumentMarketState,
} from "./market-read";

type StateSetter<T> = Dispatch<SetStateAction<T>>;

export type WorkspaceReviewSelectionInput = {
  activeView: WorkspaceView;
  currentDisplay: RecallDisplaySnapshot | undefined;
  drawingDraftsRef: MutableRefObject<Record<string, EpisodeReviewState>>;
  drawingEpisodeRef: MutableRefObject<string | undefined>;
  frame: DemoReplayFrame;
  importedInstruments: readonly InstrumentTradeSummary[];
  marketStates: Record<string, InstrumentMarketState>;
  navigationAttemptRef: MutableRefObject<number>;
  recallLeaveGuardRef: MutableRefObject<RecallLeaveGuard | null>;
  replayRequestSequence: MutableRefObject<number>;
  reviewStates: Record<string, EpisodeReviewState>;
  selectedMarketState: InstrumentMarketState;
  episodes: readonly TradeEpisode[];
  showDemo: boolean;
  invalidatePendingImportedReplayRestore: () => void;
  setActivePanelTab: StateSetter<"stats" | "notes">;
  setActiveTool: StateSetter<DrawingTool>;
  setDrawerOpen: StateSetter<boolean>;
  setDrawingHistory: StateSetter<DrawingHistory>;
  setImportManagementOpen: StateSetter<boolean>;
  setImportedCursor: StateSetter<string>;
  setLayersOpen: StateSetter<boolean>;
  setLocateRequest: StateSetter<ReviewChartLocateRequest | undefined>;
  setPlaying: StateSetter<boolean>;
  setReplayError: StateSetter<string | null>;
  setRestoring: StateSetter<boolean>;
  setReviewQueueIds: StateSetter<string[] | undefined>;
  libraryCandidateIds: ReadonlySet<string> | undefined;
  setLibraryCandidateIds: (ids: ReadonlySet<string> | undefined) => void;
  selectedInstrumentId: string;
  setSelectedDrawingId: StateSetter<string | null>;
  setSelectedEpisodeId: StateSetter<string>;
  setSelectedInstrumentId: StateSetter<string>;
  stopDemoPlayback: (reason: "switch") => void;
  setTimeframe: StateSetter<Timeframe>;
  setFrame: StateSetter<DemoReplayFrame>;
};

export type WorkspaceReviewSelection = ReturnType<typeof createWorkspaceReviewSelection>;

/**
 * Selection transitions for the review workspace.
 *
 * This is deliberately a small stateful adapter around the host-owned state:
 * it does not fetch market data or persist review state. Keeping those
 * boundaries explicit makes the leave guard and stale demo-restore token
 * behavior visible to the host that owns the corresponding refs.
 */
export function createWorkspaceReviewSelection(input: WorkspaceReviewSelectionInput) {
  const {
    activeView,
    currentDisplay,
    drawingDraftsRef,
    drawingEpisodeRef,
    frame,
    importedInstruments,
    marketStates,
    navigationAttemptRef,
    recallLeaveGuardRef,
    replayRequestSequence,
    reviewStates,
    selectedMarketState,
    episodes,
    showDemo,
    invalidatePendingImportedReplayRestore,
    setActivePanelTab,
    setActiveTool,
    setDrawerOpen,
    setDrawingHistory,
    setImportManagementOpen,
    setImportedCursor,
    setLayersOpen,
    setLocateRequest,
    setPlaying,
    setReplayError,
    setRestoring,
    setReviewQueueIds,
    libraryCandidateIds, setLibraryCandidateIds, selectedInstrumentId,
    setSelectedDrawingId,
    setSelectedEpisodeId,
    setSelectedInstrumentId,
    stopDemoPlayback,
    setTimeframe,
    setFrame,
  } = input;

  function restoreEpisodeUi(
    episodeId: string,
    fallbackCursor: string,
    preferredTimeframe: Timeframe,
    source: Candle[] = [],
    episodeStartedAt = fallbackCursor,
  ) {
    const stored = drawingDraftsRef.current[episodeId] ?? reviewStates[episodeId];
    drawingEpisodeRef.current = episodeId;
    setTimeframe(stored?.timeframe ?? preferredTimeframe);
    const storedCursor = stored?.replayCursor;
    setImportedCursor(
      storedCursor &&
        source.length > 0 &&
        replayHistoryStartsAfter(source, storedCursor, episodeStartedAt)
        ? replayCursorForEpisode(source, episodeStartedAt)
        : storedCursor ?? fallbackCursor,
    );
    setActivePanelTab(stored?.activePanelTab ?? "stats");
    setDrawingHistory(createDrawingHistory(stored?.drawings ?? []));
    setActiveTool("cursor");
    setSelectedDrawingId(null);
    setLayersOpen(false);
    setDrawerOpen(false);
  }

  function selectImportedSummary(summary: InstrumentTradeSummary, episodeId?: string, candidates?: ReadonlySet<string>) {
    const availableEpisodes = currentDisplay
      ? currentDisplay.episodesForInstrument(summary.instrument.id)
      : sortedEpisodes(summary);
    const newest = episodeId
      ? availableEpisodes.find((episode) => episode.id === episodeId)
      : candidates ? availableEpisodes.find(episode => candidates.has(episode.id)) : availableEpisodes[0];
    if (!newest) return false;
    // Independent entries (search, notifications, imports) have no library
    // filter. The library installs its own snapshot after successful selection.
    setLibraryCandidateIds(candidates);
    invalidatePendingImportedReplayRestore();
    setImportManagementOpen(false);
    stopDemoPlayback("switch");
    setReplayError(null);
    setLocateRequest(undefined);
    setSelectedInstrumentId(summary.instrument.id);
    setSelectedEpisodeId(newest.id);
    const state = marketStates[summary.instrument.id] ?? emptyMarketState();
    const availability = resolveEpisodeTimeframeAvailability(state, newest);
    const preferred =
      state.intradayInterval === "1h" && availability["1h"].enabled
        ? "1h"
        : availability["15m"].enabled
          ? "15m"
          : "1D";
    const source = sourceCandlesForTimeframe(state, preferred);
    const fallback = replayCursorForEpisode(source, newest.startedAt);
    restoreEpisodeUi(newest.id, fallback, preferred, source, newest.startedAt);
    return true;
  }

  function switchReviewObject(select: () => void) {
    const guard = recallLeaveGuardRef.current;
    if (activeView !== "review" || !guard) return select();
    const attempt = ++navigationAttemptRef.current;
    void guard().then((allowed) => {
      if (allowed && attempt === navigationAttemptRef.current) select();
    });
  }

  function selectInstrument(instrumentId: string) {
    if (libraryCandidateIds && instrumentId === selectedInstrumentId) return;
    switchReviewObject(() => selectInstrumentAfterSave(instrumentId));
  }

  function selectInstrumentAfterSave(instrumentId: string) {
    setReviewQueueIds(undefined);
    invalidatePendingImportedReplayRestore();
    if (instrumentId === "demo") {
      if (!showDemo) return;
      setLibraryCandidateIds(undefined);
      setImportManagementOpen(false);
      setPlaying(false);
      setSelectedInstrumentId("demo");
      setSelectedEpisodeId(REVIEW_ID);
      setLocateRequest(undefined);
      const stored = drawingDraftsRef.current[REVIEW_ID] ?? reviewStates[REVIEW_ID];
      drawingEpisodeRef.current = REVIEW_ID;
      setTimeframe(stored?.timeframe ?? "1D");
      setActivePanelTab(stored?.activePanelTab ?? "stats");
      setDrawingHistory(createDrawingHistory(stored?.drawings ?? []));
      setSelectedDrawingId(null);
      setLayersOpen(false);
      setDrawerOpen(false);
      setReplayError(null);
      if (stored?.replayCursor && stored.replayCursor !== frame.cursor) {
        const requestId = ++replayRequestSequence.current;
        setRestoring(true);
        void fetchDemoFrame("restore", stored.replayCursor)
          .then((restoredFrame) => {
            if (requestId === replayRequestSequence.current) {
              setFrame(restoredFrame);
            }
          })
          .catch(() => {
            if (requestId === replayRequestSequence.current) {
              setReplayError("上次演示回放位置无法恢复，已保留当前安全位置。");
            }
          })
          .finally(() => {
            if (requestId === replayRequestSequence.current) {
              setRestoring(false);
            }
          });
      }
      return;
    }
    const summary = importedInstruments.find(
      (item) => item.instrument.id === instrumentId,
    );
    if (summary) selectImportedSummary(summary, undefined, libraryCandidateIds);
  }

  function selectEpisode(episodeId: string) {
    if (libraryCandidateIds && !libraryCandidateIds.has(episodeId)) return;
    switchReviewObject(() => selectEpisodeAfterSave(episodeId));
  }

  function selectEpisodeAfterSave(episodeId: string) {
    const episode = episodes.find((item) => item.id === episodeId);
    if (!episode) return;
    if (!libraryCandidateIds) setReviewQueueIds(undefined);
    invalidatePendingImportedReplayRestore();
    setPlaying(false);
    setLocateRequest(undefined);
    setSelectedEpisodeId(episode.id);
    const availability = resolveEpisodeTimeframeAvailability(
      selectedMarketState,
      episode,
    );
    const preferred =
      selectedMarketState.intradayInterval === "1h" &&
      availability["1h"].enabled
        ? "1h"
        : availability["15m"].enabled
          ? "15m"
          : "1D";
    const source = sourceCandlesForTimeframe(selectedMarketState, preferred);
    const fallback = replayCursorForEpisode(source, episode.startedAt);
    restoreEpisodeUi(episode.id, fallback, preferred, source, episode.startedAt);
  }

  return {
    selectImportedSummary,
    selectInstrument,
    selectEpisode,
  };
}
