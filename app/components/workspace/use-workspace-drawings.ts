import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { createDrawingHistory, type DrawingHistory } from "../../lib/chart/drawing-commands";
import { REVIEW_ID } from "./demo-session";
import type { Timeframe } from "../../lib/market/types";
import type { EpisodeReviewState } from "../../lib/storage/review-storage";
import type { SqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import type { WorkspaceView } from "./workspace-bootstrap";
import type { LiveDirectoryBootstrap } from "../../lib/storage/sqlite-contracts";
import type { RecallEvidencePublication } from "../../lib/recall/evidence-publication";
import type { InstrumentTradeSummary } from "../../lib/trades/instruments";
import type { TradeEpisode } from "../../lib/trades/types";

type Options = {
  storageClient: SqliteHttpClient;
  libraryDataScope: { isScoped: boolean };
  activeView: WorkspaceView;
  restoring: boolean;
  drawingHistory: DrawingHistory;
  activePanelTab: "stats" | "notes";
  hydrated: boolean;
  reviewStates: Record<string, EpisodeReviewState>;
  setReviewStates: Dispatch<SetStateAction<Record<string, EpisodeReviewState>>>;
  drawingDraftsRef: MutableRefObject<Record<string, EpisodeReviewState>>;
  drawingSaveErrorsRef: MutableRefObject<Record<string, string>>;
  drawingEpisodeRef: MutableRefObject<string | undefined>;
  setDrawingHistory: Dispatch<SetStateAction<DrawingHistory>>;
  selectedEpisode: TradeEpisode | undefined;
  effectiveImportedCursor: string;
  activeEpisodeId: string;
  showDemo: boolean;
  selectedImportedInstrument: InstrumentTradeSummary | undefined;
  quotedEntry: RecallEvidencePublication | LiveDirectoryBootstrap | undefined;
  selectedMarketHydrated: boolean;
  activeCursor: string;
  timeframe: Timeframe;
};

export function useWorkspaceDrawings(options: Options) {
  const {
    storageClient,
    libraryDataScope,
    activeView,
    restoring,
    drawingHistory,
    activePanelTab,
    hydrated,
    reviewStates,
    setReviewStates,
    drawingDraftsRef,
    drawingSaveErrorsRef,
    drawingEpisodeRef,
    setDrawingHistory,
    selectedEpisode,
    effectiveImportedCursor,
    activeEpisodeId,
    showDemo,
    selectedImportedInstrument,
    quotedEntry,
    selectedMarketHydrated,
    activeCursor,
    timeframe,
  } = options;
  const drawingSaveQueuesRef = useRef<Record<string, Promise<void>>>({});
  const drawingSaveSequencesRef = useRef<Record<string, number>>({});
  const [drawingSaveErrors, setDrawingSaveErrors] = useState<Record<string, string>>({});
  const [drawingSavePending, setDrawingSavePending] = useState<Record<string, boolean>>({});

  function setDrawingSaveError(episodeId: string, message: string) {
    drawingSaveErrorsRef.current[episodeId] = message;
    setDrawingSaveErrors((current) => ({ ...current, [episodeId]: message }));
  }

  function clearDrawingSaveError(episodeId: string) {
    delete drawingSaveErrorsRef.current[episodeId];
    setDrawingSaveErrors((current) => {
      if (!(episodeId in current)) return current;
      const next = { ...current };
      delete next[episodeId];
      return next;
    });
  }

  function enqueueDrawingState(state: EpisodeReviewState): Promise<void> {
    const episodeId = state.episodeId;
    drawingDraftsRef.current[episodeId] = state;
    const sequence = (drawingSaveSequencesRef.current[episodeId] ?? 0) + 1;
    drawingSaveSequencesRef.current[episodeId] = sequence;
    setDrawingSavePending((current) => ({ ...current, [episodeId]: true }));

    const previous = drawingSaveQueuesRef.current[episodeId] ?? Promise.resolve();
    const operation = previous
      .catch(() => undefined)
      .then(async () => {
        if (drawingSaveSequencesRef.current[episodeId] !== sequence) return;
        await storageClient.putReviewState(state);
        if (drawingSaveSequencesRef.current[episodeId] !== sequence) return;
        setReviewStates((current) => ({ ...current, [episodeId]: state }));
        clearDrawingSaveError(episodeId);
      });
    drawingSaveQueuesRef.current[episodeId] = operation;
    void operation.then(
      () => {
        if (drawingSaveSequencesRef.current[episodeId] === sequence) {
          setDrawingSavePending((current) => ({ ...current, [episodeId]: false }));
        }
      },
      (error) => {
        if (drawingSaveSequencesRef.current[episodeId] === sequence) {
          setDrawingSavePending((current) => ({ ...current, [episodeId]: false }));
          setDrawingSaveError(
            episodeId,
            error?.status === 503 ? "服务暂不可用（503）" : "未收到服务端确认",
          );
        }
      },
    );
    return operation;
  }

  // Observe the latest mirror write without enqueueing a second write on exit.
  const awaitReviewState = useCallback(async (episodeId: string) => {
    let operation;
    do {
      operation = drawingSaveQueuesRef.current[episodeId];
      await operation?.catch(() => undefined);
    } while (operation !== drawingSaveQueuesRef.current[episodeId]);
    return !drawingSaveErrorsRef.current[episodeId];
  }, [drawingSaveErrorsRef]);

  function retryDrawingState(episodeId: string): Promise<void> {
    const draft = drawingDraftsRef.current[episodeId];
    return draft ? enqueueDrawingState(draft) : Promise.resolve();
  }

  async function flushLatestDrawingState(state: EpisodeReviewState) {
    let operation = enqueueDrawingState(state);
    let expectedSequence = drawingSaveSequencesRef.current[state.episodeId] ?? 0;
    for (;;) {
      await operation;
      const latestOperation = drawingSaveQueuesRef.current[state.episodeId];
      const latestSequence = drawingSaveSequencesRef.current[state.episodeId] ?? 0;
      if (latestSequence === expectedSequence && latestOperation === operation) {
        return;
      }
      if (latestOperation && latestOperation !== operation) {
        operation = latestOperation;
        expectedSequence = latestSequence;
        continue;
      }
      const candidate = drawingDraftsRef.current[state.episodeId] ?? state;
      operation = enqueueDrawingState(candidate);
      expectedSequence = drawingSaveSequencesRef.current[state.episodeId] ?? 0;
    }
  }

  function enqueueImportedTimeframeState(nextTimeframe: Timeframe) {
    const episodeId = selectedEpisode?.id;
    if (
      activeView !== "review" ||
      libraryDataScope.isScoped ||
      !hydrated ||
      restoring ||
      !episodeId ||
      episodeId !== activeEpisodeId ||
      drawingEpisodeRef.current !== episodeId
    ) return;
    // Recall owns the live chart. Mirror only the explicit period change into
    // the legacy state, retaining that episode's own cursor, panel and drawings.
    const stored = drawingDraftsRef.current[episodeId] ?? reviewStates[episodeId];
    void enqueueDrawingState({
      version: 2,
      episodeId,
      replayCursor: stored?.replayCursor ?? effectiveImportedCursor,
      timeframe: nextTimeframe,
      activePanelTab: stored?.activePanelTab ?? activePanelTab,
      drawings: stored?.drawings ?? drawingHistory.present,
    });
  }

  const enqueueLatestDrawingState = useEffectEvent(enqueueDrawingState);

  useEffect(() => {
    // Only the demo chart is edited through the parent state. Hydrating an
    // imported chart or receiving new quotes is not a user edit.
    if (
      !showDemo ||
      activeEpisodeId !== REVIEW_ID ||
      selectedImportedInstrument ||
      activeView !== "review" ||
      libraryDataScope.isScoped ||
      !hydrated ||
      restoring ||
      (quotedEntry && !selectedMarketHydrated) ||
      drawingEpisodeRef.current !== activeEpisodeId
    ) return;
    const state: EpisodeReviewState = {
      version: 2,
      episodeId: activeEpisodeId,
      replayCursor: activeCursor,
      timeframe,
      activePanelTab,
      drawings: drawingHistory.present,
    };
    void enqueueLatestDrawingState(state);
  }, [
    activeView,
    quotedEntry,
    selectedMarketHydrated,
    activeCursor,
    activeEpisodeId,
    activePanelTab,
    drawingHistory.present,
    hydrated,
    restoring,
    storageClient,
    timeframe,
    showDemo,
    selectedImportedInstrument,
    libraryDataScope.isScoped,
    drawingEpisodeRef,
  ]);

  useEffect(() => {
    if (activeView !== "review" || !activeEpisodeId) return;
    const draft = drawingDraftsRef.current[activeEpisodeId];
    if (!draft) return;
    setDrawingHistory((current) =>
      current.present === draft.drawings
        ? current
        : createDrawingHistory(draft.drawings),
    );
  }, [activeEpisodeId, activeView, drawingDraftsRef, setDrawingHistory]);

  return {
    drawingSaveErrors,
    drawingSavePending,
    awaitReviewState,
    retryDrawingState,
    flushLatestDrawingState,
    getDrawingSaveError: (episodeId: string) => drawingSaveErrorsRef.current[episodeId],
    enqueueImportedTimeframeState,
  };
}
