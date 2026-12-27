import { useCallback, useEffect, useEffectEvent, type RefObject } from "react";
import { createDrawingHistory, type DrawingHistory } from "../../lib/chart/drawing-commands";
import { candleKnowledgeAt, type Timeframe } from "../../lib/market/types";
import type { RecallPhase } from "../../lib/recall/types";
import {
  NO_REVEALED_EXECUTIONS, revealRecallDecision, revealRecallHistory,
  revealableCandlesThroughCursor, type RecallReplayCursor,
} from "../../lib/replay/recall-replay";
import type { TradeExecution } from "../../lib/trades/types";
import { upsertDecisionDraft } from "./recall-draft";
import { cloneDrawings } from "./recall-snapshot";
import {
  firstDecisionInExecutionOrder, matchingTimeframeViews, marketRevealCursor, persistedEditingContext, replayStateIsLater,
  restorePersistedWorkingGraph, timeframeCandles, type WorkingGraph,
} from "./recall-working-graph";
import type { RecallWorkspaceProps } from "./recall-workspace-types";
import type { RecallPersistence } from "./use-recall-persistence";
import { applyViewportRestore, canRestoreWorkingViewport, type RecallViewport } from "./use-recall-viewport";

type RecallPhaseOptions = Pick<RecallWorkspaceProps, "episode" | "importedTimelineCandles" | "candlesByTimeframe">
  & Pick<RecallPersistence, "document" | "setDocument" | "markDirty" | "dirtyRef">
  & Pick<RecallViewport, "chartHandleRef" | "requestReveal" | "revealRequest" | "activeContextModeRef"
    | "pendingViewportGraphRef" | "queuedViewportRestoreRef" | "globalWorkingContextRef" | "stageWorkingContextsRef"
    | "phaseViewportRestoreRef" | "phaseViewportRestoreGenerationRef" | "phaseViewportContextTransitionRef"
    | "phaseViewportRestoreToken" | "setPhaseViewportRestoreToken">
  & {
    takeWorkingGraph: () => WorkingGraph | null;
    currentExecutions: TradeExecution[];
    drawingHistory: DrawingHistory;
    drawingHistoryRef: RefObject<DrawingHistory>;
    selectedDecisionId: string | null;
    editingSnapshotId: string | null;
    phase: RecallPhase;
    replay: RecallReplayCursor | null;
    timeframe: Timeframe;
    historyMode: boolean;
    loading: boolean;
    setPlaying: (playing: boolean) => void;
    setDrawingHistory: (history: DrawingHistory) => void;
    setTimeframe: (timeframe: Timeframe) => void;
    setReplay: (replay: RecallReplayCursor) => void;
    setSelectedDecisionId: (id: string) => void;
    setPhase: (phase: RecallPhase) => void;
  };

export function useRecallPhase({
  chartHandleRef, phaseViewportRestoreRef, phaseViewportRestoreGenerationRef, phaseViewportContextTransitionRef,
  pendingViewportGraphRef, queuedViewportRestoreRef, globalWorkingContextRef, stageWorkingContextsRef,
  activeContextModeRef, drawingHistoryRef, document, setDocument, episode, importedTimelineCandles,
  candlesByTimeframe, currentExecutions, phase, replay, timeframe, drawingHistory, selectedDecisionId, takeWorkingGraph,
  editingSnapshotId, historyMode, loading, dirtyRef, revealRequest, setPlaying, setDrawingHistory, setTimeframe,
  setReplay, setSelectedDecisionId, setPhase, setPhaseViewportRestoreToken,
  phaseViewportRestoreToken, requestReveal, markDirty,
}: RecallPhaseOptions) {
  const readPhaseContextForEffect = useEffectEvent((targetPhase: RecallPhase) =>
    document?.working.phaseContexts?.[targetPhase]);

  const switchPhase = useCallback(async (nextPhase: RecallPhase) => {
    if (!document || !replay || editingSnapshotId || nextPhase === phase) return;
    setPlaying(false);
    await chartHandleRef.current?.flush();
    const leaving = takeWorkingGraph();
    if (!leaving) return;
    const context = persistedEditingContext(selectedDecisionId && selectedDecisionId !== "global" ? "decision" : "global", selectedDecisionId ?? "global", leaving);
    const saved = document.working.phaseContexts?.[nextPhase];
    const firstHolding = !saved && nextPhase === "holding"
      ? firstDecisionInExecutionOrder(document, currentExecutions) : undefined;
    const nextTimeframe = saved?.timeframe ?? timeframe;
    const candles = timeframeCandles(nextTimeframe, { importedTimelineCandles, candlesByTimeframe });
    let graph = saved ? restorePersistedWorkingGraph(saved, document.decisions, currentExecutions, candles) : {
      drawings: cloneDrawings(leaving.drawings), replay: leaving.replay, timeframe: nextTimeframe,
    };
    if (nextPhase === "post-review") graph = { ...graph, replay: revealRecallHistory(candles, currentExecutions) };
    else if (!saved && nextPhase === "pre-entry") {
      const cursor = new Date(Date.parse(currentExecutions[0]?.executedAt ?? episode.startedAt) - 1).toISOString();
      const known = revealableCandlesThroughCursor(candles, cursor);
      graph = { ...graph, replay: { cursor, executionCursor: NO_REVEALED_EXECUTIONS, mode: "replay", revealedCandleCursor: known.at(-1) ? candleKnowledgeAt(known.at(-1)!) : null, revealedCandles: known, revealedExecutions: [], currentCandle: known.at(-1) } };
    } else if (!saved && nextPhase === "holding") {
      if (!firstHolding) return;
      graph = { ...graph, replay: revealRecallDecision({ candles, executions: currentExecutions, decisions: document.decisions, decisionId: firstHolding.id }) };
    }
    // An orphan remains in the phase where it was written. Looking ahead to
    // reconcile imports must not clone its unassigned drawings into a new phase.
    const orphan = !saved && document.decisions.some(d => d.id === selectedDecisionId && !d.executionIds.length);
    if (orphan) graph = { ...graph, drawings: [] };
    const nextOwner = orphan ? "global"
      : saved?.decisionId ?? firstHolding?.id ?? selectedDecisionId ?? document.decisions[0]?.id ?? "global";
    activeContextModeRef.current = nextOwner === "global" ? "global" : "decision";
    const history = createDrawingHistory(graph.drawings);
    drawingHistoryRef.current = history;
    setDrawingHistory(history);
    setTimeframe(graph.timeframe);
    setReplay(graph.replay);
    requestReveal(marketRevealCursor(graph.replay));
    setSelectedDecisionId(nextOwner);
    setPhase(nextPhase);
    phaseViewportContextTransitionRef.current = {
      phase: nextPhase,
      timeframe: graph.timeframe,
      cursor: graph.replay.cursor,
    };
    setDocument(current => current ? { ...current, working: { ...current.working, phase: nextPhase,
      hasSeenFuture: current.working.hasSeenFuture === true
        || nextPhase === "post-review"
        // Entering holding/post-review reveals the target graph. Returning to
        // pre-entry preserves that later exposure even when the current graph
        // is exactly at the first decision boundary.
        || (nextPhase === "pre-entry"
          ? replayStateIsLater(leaving.replay, graph.replay, currentExecutions)
          : replayStateIsLater(graph.replay, leaving.replay, currentExecutions)),
      phaseContexts: { ...current.working.phaseContexts, [phase]: context, [nextPhase]: persistedEditingContext(activeContextModeRef.current, nextOwner, graph) },
    } } : current);
    if (saved?.viewport && graph.viewport) {
      // Wait for the chart's new revealed-candle set and reveal request to
      // commit before restoring the phase-owned window. A direct rAF here can
      // race the chart's setData path and leave the early phase at a two-bar
      // nearest-time mapping.
      const generation = ++phaseViewportRestoreGenerationRef.current;
      phaseViewportRestoreRef.current = {
        generation,
        phase: nextPhase,
        timeframe: graph.timeframe,
        cursor: graph.replay.cursor,
        viewport: graph.viewport,
        restoreWorking: canRestoreWorkingViewport(nextPhase, graph.replay),
      };
      setPhaseViewportRestoreToken(token => token + 1);
    }
    markDirty();
  }, [
    activeContextModeRef, candlesByTimeframe, chartHandleRef, currentExecutions, document,
    drawingHistoryRef, editingSnapshotId, episode.startedAt, importedTimelineCandles, markDirty, phase,
    phaseViewportContextTransitionRef, phaseViewportRestoreGenerationRef, phaseViewportRestoreRef, replay,
    requestReveal, selectedDecisionId, setDocument, setDrawingHistory, setPhase,
    setPhaseViewportRestoreToken, setPlaying, setReplay, setSelectedDecisionId, setTimeframe, takeWorkingGraph, timeframe,
  ]);

  // Keep the active phase's resumable graph alongside the existing global and
  // decision drafts. Snapshots remain independent immutable captures.
  useEffect(() => {
    if (!replay || loading || editingSnapshotId || historyMode) return;
    // A period switch or replay step has already selected the graph to
    // resume. Read its range, spacing and prices together after the scale
    // settles. Opening a saved graph or changing phase has its own restore.
    if (pendingViewportGraphRef.current) {
      const owner = activeContextModeRef.current === "decision" ? selectedDecisionId : null;
      const graph = owner ? stageWorkingContextsRef.current.get(owner) : globalWorkingContextRef.current;
      if (graph === pendingViewportGraphRef.current && graph.replay === replay && graph.timeframe === timeframe) {
        if (!replay.revealedCandles.length) return;
        const frame = window.requestAnimationFrame(() => {
          const active = owner ? stageWorkingContextsRef.current.get(owner) : globalWorkingContextRef.current;
          if (active !== graph || pendingViewportGraphRef.current !== graph) return;
          pendingViewportGraphRef.current = null;
          const viewport = chartHandleRef.current?.getViewport();
          if (!viewport?.logicalRange) return;
          const updated = { ...graph, viewport };
          if (owner) stageWorkingContextsRef.current.set(owner, updated);
          else globalWorkingContextRef.current = updated;
          setDocument(current => {
            const working = current?.working;
            const saved = working?.phaseContexts?.[phase];
            if (!current || !working || !saved || saved.timeframe !== timeframe ||
              saved.decisionId !== (owner ?? "global") || saved.cursor !== replay.cursor) return current;
            const context = persistedEditingContext(owner ? "decision" : "global", owner ?? "global", updated);
            return { ...current, working: { ...working,
              phaseContexts: { ...working.phaseContexts, [phase]: context },
              ...(owner && working.editingContext?.decisionId === owner ? {
                editingContext: context,
                decisionDrafts: upsertDecisionDraft(working.decisionDrafts, context, phase),
              } : {}),
            } };
          });
        });
        return () => window.cancelAnimationFrame(frame);
      }
    }
    const transition = phaseViewportContextTransitionRef.current;
    const isPhaseTransition = transition?.phase === phase
      && transition.timeframe === timeframe
      && transition.cursor === replay.cursor;
    const phaseViewport = phaseViewportRestoreRef.current?.phase === phase
      && phaseViewportRestoreRef.current.timeframe === timeframe
      && phaseViewportRestoreRef.current.cursor === replay.cursor
      ? phaseViewportRestoreRef.current.viewport
      : undefined;
    // Keep a persisted restore in the phase draft until the async chart has
    // applied it. Reading the chart here can otherwise capture its temporary
    // full-history fit and overwrite the saved window during reload.
    const viewport = phaseViewport ?? (isPhaseTransition
      ? undefined
      : queuedViewportRestoreRef.current?.viewport ?? chartHandleRef.current?.getViewport());
    const context = persistedEditingContext(selectedDecisionId && selectedDecisionId !== "global" ? "decision" : "global", selectedDecisionId ?? "global", {
      drawings: drawingHistory.present,
      replay,
      timeframe,
      ...(viewport ? { viewport } : {}),
      otherTimeframeViews: matchingTimeframeViews(readPhaseContextForEffect(phase), selectedDecisionId, timeframe, replay),
    });
    if (isPhaseTransition) phaseViewportContextTransitionRef.current = null;
    // The same legacy holding graph takes precedence on reopen. Keep its
    // drawings in sync without creating a phase for unrelated old drafts.
    const editingDraft = dirtyRef.current;
    const editingHolding = phase === "holding" && editingDraft;
    setDocument(current => {
      if (!current) return current;
      const { working } = current;
      // On completion the phase switches after the server accepts the capture.
      // A fresh viewport read can differ from that capture as the chart settles.
      // Keep the accepted context until an edit starts a new draft.
      if (current.status === "completed" && !editingDraft) return current;
      const legacyEdit = editingHolding && !working.phase && working.phaseContexts?.holding;
      if (working.phase !== phase && !legacyEdit) return current;
      return { ...current, working: { ...working,
        phaseContexts: { ...working.phaseContexts, [phase]: context },
      } };
    });
    if (isPhaseTransition && phase === "post-review" && !phaseViewport && replay.revealedCandles.length) {
      // The previous phase's window is invalid until the chart has applied
      // the full history and positioned the last bar. Save that first view.
      const generation = phaseViewportRestoreGenerationRef.current;
      const frame = window.requestAnimationFrame(() => {
        if (phaseViewportRestoreGenerationRef.current !== generation) return;
        const settled = chartHandleRef.current?.getViewport();
        if (!settled?.logicalRange) return;
        setDocument(current => {
          if (current?.working.phase !== phase || current.working.phaseContexts?.[phase] !== context) return current;
          return { ...current, working: { ...current.working,
            phaseContexts: { ...current.working.phaseContexts, [phase]: { ...context, viewport: settled } },
          } };
        });
      });
      return () => window.cancelAnimationFrame(frame);
    }
  }, [
    activeContextModeRef, chartHandleRef, dirtyRef, drawingHistory.present, editingSnapshotId,
    globalWorkingContextRef, historyMode, loading, pendingViewportGraphRef, phase,
    phaseViewportContextTransitionRef, phaseViewportRestoreGenerationRef, phaseViewportRestoreRef,
    queuedViewportRestoreRef, replay, revealRequest, selectedDecisionId, setDocument,
    stageWorkingContextsRef, timeframe,
  ]);

  useEffect(() => {
    const request = phaseViewportRestoreRef.current;
    if (!request || editingSnapshotId) return;
    const frame = window.requestAnimationFrame(() => {
      const current = phaseViewportRestoreRef.current;
      if (!current
        || current.generation !== request.generation
        || current.generation !== phaseViewportRestoreGenerationRef.current
        || current.phase !== phase
        || current.timeframe !== timeframe
        || current.cursor !== replay?.cursor) {
        if (current?.generation === request.generation) phaseViewportRestoreRef.current = null;
        return;
      }
      const handle = chartHandleRef.current;
      if (!handle) return;
      phaseViewportRestoreRef.current = null;
      applyViewportRestore(handle, current);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    chartHandleRef, editingSnapshotId, phase, phaseViewportRestoreGenerationRef, phaseViewportRestoreRef,
    phaseViewportRestoreToken, replay?.cursor, timeframe,
  ]);

  return { switchPhase };
}
