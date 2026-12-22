import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { createDrawingHistory, type DrawingHistory } from "../../lib/chart/drawing-commands";
import type { Timeframe } from "../../lib/market/types";
import type { RecallPhase, RecallWorkingContext } from "../../lib/recall/types";
import { revealRecallDecision, type RecallReplayCursor } from "../../lib/replay/recall-replay";
import type { TradeExecution } from "../../lib/trades/types";
import type { DecisionSelectionOptions } from "./recall-decision-sidebar";
import { decisionDraftFor, nowIso, touchRecallDraft, upsertDecisionDraft } from "./recall-draft";
import { cloneDrawings, drawingsAtDecisionBoundary } from "./recall-snapshot";
import {
  type WorkingGraph, decisionForExecution, mapCursorToTimeframe, marketRevealCursor, matchingTimeframeViews, persistedEditingContext,
  replayStateIsLater, restorePersistedWorkingGraph, revealRecallExecutionBoundary, selectHoldingDrawings, timeframeCandles,
} from "./recall-working-graph";
import type { RecallWorkspaceProps } from "./recall-workspace-types";
import type { RecallPersistence } from "./use-recall-persistence";
import type { RecallViewport } from "./use-recall-viewport";

type WorkingGraphOptions = Pick<RecallPersistence, "document" | "setDocument" | "markDirty">
  & Pick<RecallWorkspaceProps, "importedTimelineCandles" | "candlesByTimeframe" | "timeframeAvailability">
  & Pick<RecallViewport, "activeContextModeRef" | "globalWorkingContextRef" | "stageWorkingContextsRef"
    | "readWorkingViewport" | "historyWindowsRef" | "chartHandleRef" | "pendingViewportGraphRef" | "requestReveal">
  & {
    currentExecutions: TradeExecution[];
    chartExecutions: TradeExecution[];
    phase: RecallPhase;
    replay: RecallReplayCursor | null;
    timeframe: Timeframe;
    selectedDecisionId: string | null;
    historyMode: boolean;
    historyReplayBackupRef: RefObject<RecallReplayCursor | null>;
    editingSnapshotId: string | null;
    drawingHistoryRef: RefObject<DrawingHistory>;
    setDrawingHistory: (history: DrawingHistory) => void;
    setPlaying: (playing: boolean) => void;
    setPhase: (phase: RecallPhase) => void;
    setTimeframe: (timeframe: Timeframe) => void;
    setReplay: (replay: RecallReplayCursor) => void;
    setSelectedDecisionId: (decisionId: string) => void;
    setSelectedDecisionIds: Dispatch<SetStateAction<string[]>>;
    setSnapshotEditDirty: (dirty: boolean) => void;
    setHistoryMode: (enabled: boolean) => void;
  };

// A bar step and an explicit decision selection have different graph owners.
// Keep their draft updates together so neither overwrites the other owner.
export function useRecallWorkingGraph({
  document, setDocument, markDirty, currentExecutions, chartExecutions,
  phase, replay, timeframe, selectedDecisionId, historyMode, historyReplayBackupRef,
  editingSnapshotId, drawingHistoryRef, importedTimelineCandles,
  candlesByTimeframe, timeframeAvailability, activeContextModeRef, globalWorkingContextRef,
  stageWorkingContextsRef, chartHandleRef, pendingViewportGraphRef, requestReveal, readWorkingViewport, historyWindowsRef,
  setDrawingHistory, setPlaying, setPhase, setTimeframe, setReplay, setSelectedDecisionId,
  setSelectedDecisionIds, setSnapshotEditDirty, setHistoryMode,
}: WorkingGraphOptions) {
  const setWorking = useCallback((nextReplay: RecallReplayCursor, nextSelectedDecisionId = selectedDecisionId) => {
    requestReveal(marketRevealCursor(nextReplay));
    setReplay(nextReplay);
    if (editingSnapshotId) {
      setSnapshotEditDirty(true);
      return;
    }
    if (historyMode) return;
    const stageDecisionId = activeContextModeRef.current === "decision" && nextSelectedDecisionId && nextSelectedDecisionId !== "global"
      ? nextSelectedDecisionId
      : null;
    const holdingDrawings = selectHoldingDrawings({
      phase,
      nextReplay,
      owner: stageDecisionId ?? "global",
      phaseContexts: document?.working.phaseContexts,
    });
    // Revisit the destination's annotations without restoring its later replay cursor.
    // A saved empty drawing list is intentional. Only a new decision inherits drawings.
    const enteringHoldingFromPreEntry = phase === "pre-entry" && nextReplay.revealedExecutions.length > 0;
    const decisionDraft = stageDecisionId
      ? decisionDraftFor(document?.working.decisionDrafts, stageDecisionId)
      : undefined;
    // The active in-memory graph may belong to the pre-entry editor.
    const savedDrawings = enteringHoldingFromPreEntry
      ? holdingDrawings ?? decisionDraft?.drawings
      : stageDecisionId && stageDecisionId !== selectedDecisionId
        ? stageWorkingContextsRef.current.get(stageDecisionId)?.drawings ?? decisionDraft?.drawings
        : undefined;
    if (savedDrawings) {
      const history = createDrawingHistory(cloneDrawings(savedDrawings));
      drawingHistoryRef.current = history;
      setDrawingHistory(history);
    }
    // A step within the current holding view can move a panned chart.
    // Phase and decision transitions keep their own restore semantics.
    const isHoldingStep = phase === "holding" && nextSelectedDecisionId === selectedDecisionId;
    const currentDrawings = drawingHistoryRef.current.present;
    const graph: WorkingGraph = {
      drawings: cloneDrawings(savedDrawings ?? currentDrawings),
      replay: nextReplay,
      timeframe,
      viewport: isHoldingStep ? undefined : globalWorkingContextRef.current?.viewport ?? chartHandleRef.current?.getViewport(),
    };
    if (isHoldingStep) pendingViewportGraphRef.current = graph;
    if (stageDecisionId) {
      stageWorkingContextsRef.current.set(stageDecisionId, graph);
      const context = persistedEditingContext("decision", stageDecisionId, graph);
      setDocument((current) => current ? touchRecallDraft({
        ...current,
        updatedAt: nowIso(),
        working: {
          ...current.working,
          selectedDecisionId: stageDecisionId,
          editingContext: context,
          ...(isHoldingStep ? { phaseContexts: { ...current.working.phaseContexts, [phase]: context } } : {}),
          decisionDrafts: upsertDecisionDraft(current.working.decisionDrafts, context, enteringHoldingFromPreEntry ? "holding" : phase),
        },
      }) : current);
    } else {
      globalWorkingContextRef.current = graph;
      setDocument((current) => current ? touchRecallDraft({
        ...current,
        updatedAt: nowIso(),
        working: {
          ...current.working,
          cursor: nextReplay.cursor,
          executionCursor: nextReplay.executionCursor,
          selectedDecisionId: nextSelectedDecisionId,
          timeframe,
          drawings: cloneDrawings(currentDrawings),
          editingContext: undefined,
          ...(isHoldingStep ? { phaseContexts: { ...current.working.phaseContexts, [phase]: persistedEditingContext("global", "global", graph) } } : {}),
        },
      }) : current);
    }
    markDirty();
  }, [activeContextModeRef, chartHandleRef, document?.working.decisionDrafts, document?.working.phaseContexts, drawingHistoryRef,
    globalWorkingContextRef, pendingViewportGraphRef, setDrawingHistory,
    setReplay, setSnapshotEditDirty, stageWorkingContextsRef, setDocument, editingSnapshotId, historyMode, markDirty, phase, requestReveal, selectedDecisionId, timeframe]);

  // History is a temporary projection. Only the underlying working view
  // can become the departing phase, global graph or decision draft.
  const takeWorkingGraph = useCallback((): WorkingGraph | null => {
    const cursor = historyMode ? historyReplayBackupRef.current : replay;
    if (!cursor || editingSnapshotId) return null;
    const saved = document?.working.phaseContexts?.[phase];
    const windows = historyMode ? { ...historyWindowsRef.current }
      : { ...matchingTimeframeViews(saved, selectedDecisionId, timeframe, cursor) };
    const viewport = historyMode ? windows[timeframe] : readWorkingViewport();
    delete windows[timeframe];
    if (historyMode) {
      setHistoryMode(false);
      historyReplayBackupRef.current = null;
    }
    return {
      drawings: cloneDrawings(drawingHistoryRef.current.present),
      replay: cursor, timeframe, viewport,
      otherTimeframeViews: Object.keys(windows).length ? windows : undefined,
    };
  }, [document, drawingHistoryRef, editingSnapshotId, historyMode, historyWindowsRef, readWorkingViewport,
    historyReplayBackupRef, phase, replay, selectedDecisionId, setHistoryMode, timeframe]);

  const selectDecision = useCallback((decisionId: string | "global", options: DecisionSelectionOptions = {}) => {
    if (!document || editingSnapshotId) return;
    const graph = takeWorkingGraph();
    if (!graph) return;
    const currentReplay = graph.replay;
    setPlaying(false);
    if (document.working.phase && phase !== "holding") {
      const leaving = persistedEditingContext(selectedDecisionId && selectedDecisionId !== "global" ? "decision" : "global", selectedDecisionId ?? "global", graph);
      setPhase("holding");
      setDocument(current => current ? { ...current, working: { ...current.working, phase: "holding", phaseContexts: { ...current.working.phaseContexts, [phase]: leaving } } } : current);
    }
    let leavingStageContext: RecallWorkingContext | undefined;
    if (activeContextModeRef.current === "global") {
      globalWorkingContextRef.current = {
        ...graph, viewport: graph.viewport ?? globalWorkingContextRef.current?.viewport,
      };
    } else if (selectedDecisionId && selectedDecisionId !== "global") {
      if (phase !== "pre-entry") stageWorkingContextsRef.current.set(selectedDecisionId, graph);
      leavingStageContext = persistedEditingContext("decision", selectedDecisionId, graph);
    }
    setSelectedDecisionId(decisionId);
    setSelectedDecisionIds((ids) => ids.includes(decisionId) ? ids : [...ids, decisionId]);
    if (decisionId === "global") {
      activeContextModeRef.current = "global";
      const global = globalWorkingContextRef.current;
      if (!global) return;
      const globalHistory = createDrawingHistory(global.drawings);
      drawingHistoryRef.current = globalHistory;
      setDrawingHistory(globalHistory);
      setTimeframe(global.timeframe);
      setReplay(global.replay);
      requestReveal(marketRevealCursor(global.replay));
      if (global.viewport) {
        window.requestAnimationFrame(() => chartHandleRef.current?.restoreViewport(global.viewport!));
      }
      setDocument((current) => current ? touchRecallDraft({
        ...current,
        updatedAt: nowIso(),
        working: {
          ...current.working,
          drawings: cloneDrawings(global.drawings),
          timeframe: global.timeframe,
          cursor: global.replay.cursor,
          executionCursor: global.replay.executionCursor,
          selectedDecisionId: "global",
          editingContext: undefined,
          hasSeenFuture: current.working.hasSeenFuture === true
            || Boolean(currentReplay && replayStateIsLater(global.replay, currentReplay, currentExecutions)),
          ...(leavingStageContext
            ? { decisionDrafts: upsertDecisionDraft(current.working.decisionDrafts, leavingStageContext, phase) }
            : {}),
        },
      }) : current);
      markDirty();
      return;
    }
    const decision = document.decisions.find((item) => item.id === decisionId);
    if (!decision) return;
    activeContextModeRef.current = "decision";
    // The sidebar can jump straight from pre-entry to the opening fill.
    // A pre-entry edit or period switch may have cached that editor under the same id.
    const holding = document.working.phaseContexts?.holding;
    const persistedStage = phase === "pre-entry" && holding?.decisionId === decisionId
      ? holding
      : decisionDraftFor(document.working.decisionDrafts, decisionId);
    const cachedStage = phase === "pre-entry" && persistedStage
      ? undefined
      : stageWorkingContextsRef.current.get(decisionId);
    const boundarySnapshot = document.snapshots.filter((snapshot) => snapshot.decisionId === decisionId).at(-1);
    const nextTimeframe = cachedStage?.timeframe
      ?? (persistedStage && timeframeAvailability[persistedStage.timeframe].enabled ? persistedStage.timeframe : undefined)
      ?? (boundarySnapshot && timeframeAvailability[boundarySnapshot.timeframe].enabled ? boundarySnapshot.timeframe : timeframe);
    const nextCandles = timeframeCandles(nextTimeframe, { importedTimelineCandles, candlesByTimeframe });
    const persistedStageGraph = persistedStage
      ? restorePersistedWorkingGraph({ ...persistedStage, timeframe: nextTimeframe }, document.decisions, currentExecutions, nextCandles)
      : undefined;
    const savedStage = cachedStage ?? persistedStageGraph;
    const boundaryExecution = options.boundaryExecutionId
      ? currentExecutions.find((execution) => execution.id === options.boundaryExecutionId && decision.executionIds.includes(execution.id))
      : undefined;
    const next = boundaryExecution
      ? revealRecallExecutionBoundary(boundaryExecution, currentExecutions, nextCandles)
      : savedStage?.replay ?? revealRecallDecision({
        candles: nextCandles,
        executions: currentExecutions,
        decisions: document.decisions,
        decisionId,
      });
    const boundaryDrawings = savedStage?.drawings ?? drawingsAtDecisionBoundary(document, decisionId);
    const stageGraph: WorkingGraph = {
      drawings: cloneDrawings(boundaryDrawings),
      replay: boundaryExecution ? next : savedStage?.replay ?? mapCursorToTimeframe(next, currentExecutions, nextCandles),
      timeframe: nextTimeframe,
    };
    stageWorkingContextsRef.current.set(decisionId, stageGraph);
    const stageHistory = createDrawingHistory(stageGraph.drawings);
    drawingHistoryRef.current = stageHistory;
    setDrawingHistory(stageHistory);
    setTimeframe(nextTimeframe);
    setReplay(stageGraph.replay);
    requestReveal(marketRevealCursor(stageGraph.replay));
    const context = persistedEditingContext("decision", decisionId, stageGraph);
    setDocument((current) => current ? touchRecallDraft({
      ...current,
      updatedAt: nowIso(),
      working: {
        ...current.working,
        selectedDecisionId: decisionId,
        editingContext: context,
        decisionDrafts: upsertDecisionDraft(current.working.decisionDrafts, context),
        hasSeenFuture: current.working.hasSeenFuture === true
          || Boolean(currentReplay && replayStateIsLater(stageGraph.replay, currentReplay, currentExecutions)),
      },
    }) : current);
    markDirty();
  }, [
    activeContextModeRef, candlesByTimeframe, chartHandleRef, currentExecutions, document,
    drawingHistoryRef, editingSnapshotId, globalWorkingContextRef, importedTimelineCandles,
    markDirty, phase, requestReveal, selectedDecisionId, setDocument, setDrawingHistory, setPhase,
    setPlaying, setReplay, setSelectedDecisionId, setSelectedDecisionIds, setTimeframe,
    stageWorkingContextsRef, takeWorkingGraph, timeframe, timeframeAvailability,
  ]);

  const handleExecutionSelect = useCallback((executionId: string) => {
    if (editingSnapshotId) return;
    if (!document || !chartExecutions.some((execution) => execution.id === executionId)) return;
    const decisionId = decisionForExecution(document, executionId);
    if (!decisionId) return;
    setPlaying(false);
    selectDecision(decisionId, { boundaryExecutionId: executionId });
  }, [chartExecutions, document, editingSnapshotId, selectDecision, setPlaying]);

  return { setWorking, selectDecision, handleExecutionSelect, takeWorkingGraph };
}
