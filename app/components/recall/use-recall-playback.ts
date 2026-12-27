import { useCallback, useEffect, useEffectEvent, type RefObject } from "react";
import type { DrawingHistory } from "../../lib/chart/drawing-commands";
import type { Timeframe } from "../../lib/market/types";
import type { RecallPhase } from "../../lib/recall/types";
import { revealRecallHistory, type RecallReplayCursor } from "../../lib/replay/recall-replay";
import { nowIso, touchRecallDraft, upsertDecisionDraft } from "./recall-draft";
import { cloneDrawings } from "./recall-snapshot";
import {
  decisionForExecution, mapCursorToTimeframe, marketRevealCursor, matchingTimeframeViews,
  persistedEditingContext, firstDecisionInExecutionOrder, timeframeCandles, type WorkingGraph,
} from "./recall-working-graph";
import type { RecallWorkspaceProps } from "./recall-workspace-types";
import type { RecallPersistence } from "./use-recall-persistence";
import type { useRecallReplaySource } from "./use-recall-replay-source";
import type { RecallViewport } from "./use-recall-viewport";
import type { useRecallWorkingGraph } from "./use-recall-working-graph";

type PlaybackOptions = Pick<RecallWorkspaceProps, "episode" | "importedTimelineCandles"
  | "candlesByTimeframe" | "timeframeAvailability" | "onTimeframeChange">
  & Pick<RecallPersistence, "document" | "setDocument" | "markDirty">
  & Pick<ReturnType<typeof useRecallReplaySource>, "allCandles" | "currentExecutions"
    | "eventReplaySource" | "frozenExecutionOrder">
  & Pick<ReturnType<typeof useRecallWorkingGraph>, "setWorking">
  & Pick<RecallViewport, "activeContextModeRef" | "requestReveal" | "timeframeViewsRef"
    | "readWorkingViewport" | "historyWindowsRef" | "pendingViewportGraphRef"
    | "globalWorkingContextRef" | "stageWorkingContextsRef">
  & {
    drawingHistoryRef: RefObject<DrawingHistory>;
    historyReplayBackupRef: RefObject<RecallReplayCursor | null>;
    historyBackupTimeframeRef: RefObject<Timeframe>;
    phase: RecallPhase;
    replay: RecallReplayCursor | null;
    timeframe: Timeframe;
    selectedDecisionId: string | null;
    editingSnapshotId: string | null;
    historyMode: boolean;
    playing: boolean;
    speed?: number;
    setPhase: (phase: RecallPhase) => void;
    setReplay: (replay: RecallReplayCursor) => void;
    setTimeframe: (timeframe: Timeframe) => void;
    setSelectedDecisionId: (id: string | null) => void;
    setPlaying: (playing: boolean) => void;
    setHistoryMode: (history: boolean) => void;
    setSnapshotEditDirty: (dirty: boolean) => void;
    setPhaseResolutionNotice: (notice: string) => void;
  };

export function useRecallPlayback({
  allCandles, currentExecutions, document, phase, replay, timeframe, timeframeAvailability,
  importedTimelineCandles, candlesByTimeframe, selectedDecisionId, editingSnapshotId,
  historyMode, playing, speed, frozenExecutionOrder, episode, setDocument, setPhase,
  setReplay, setTimeframe, setSelectedDecisionId, setPlaying, setHistoryMode,
  setSnapshotEditDirty, setWorking, eventReplaySource, requestReveal,
  drawingHistoryRef, activeContextModeRef, historyReplayBackupRef, historyBackupTimeframeRef,
  timeframeViewsRef, markDirty, onTimeframeChange,
  readWorkingViewport, historyWindowsRef, setPhaseResolutionNotice,
  pendingViewportGraphRef, globalWorkingContextRef, stageWorkingContextsRef,
}: PlaybackOptions) {
  const nextDecision = useCallback(() => {
    if (!document || !replay || editingSnapshotId || historyMode || phase === "post-review") return;
    if (phase === "pre-entry") {
      const firstDecision = firstDecisionInExecutionOrder(document, currentExecutions, frozenExecutionOrder);
      if (!firstDecision) {
        setPhaseResolutionNotice("当前回合没有可定位的成交决策；请先补齐行情或从已有阶段入口回看。");
        return;
      }
      const preEntryContext = persistedEditingContext(
        selectedDecisionId && selectedDecisionId !== "global" ? "decision" : "global",
        selectedDecisionId ?? "global",
        { drawings: drawingHistoryRef.current.present, replay, timeframe, viewport: readWorkingViewport() },
      );
      const next = eventReplaySource().revealDecision(document.decisions, firstDecision.id);
      activeContextModeRef.current = "decision";
      setPhase("holding");
      setSelectedDecisionId(firstDecision.id);
      setDocument(current => current ? touchRecallDraft({
        ...current,
        working: {
          ...current.working,
          phase: "holding",
          hasSeenFuture: true,
          phaseContexts: { ...current.working.phaseContexts, "pre-entry": preEntryContext },
        },
      }) : current);
      setWorking(next, firstDecision.id);
      return;
    }
    // Decision navigation is an explicit positioning action. It must not
    // leave automatic playback running while the destination is projected.
    setPlaying(false);
    const next = eventReplaySource().nextDecision(document.decisions, replay);
    const nextDecisionId = decisionForExecution(document, next.executionCursor) ?? selectedDecisionId;
    // “下一笔” changes the record object as well as the replay boundary. Keep
    // the global graph in its own ref, while the inherited graph is persisted
    // as the newly selected decision's working context for reload/navigation.
    if (!editingSnapshotId && nextDecisionId && nextDecisionId !== "global") activeContextModeRef.current = "decision";
    setSelectedDecisionId(nextDecisionId ?? null);
    setWorking(next, nextDecisionId ?? null);
  }, [
    activeContextModeRef, readWorkingViewport, currentExecutions, document, drawingHistoryRef,
    editingSnapshotId, eventReplaySource, frozenExecutionOrder, historyMode, phase,
    replay, selectedDecisionId, setDocument, setPhase, setPhaseResolutionNotice, setSelectedDecisionId,
    setPlaying, setWorking, timeframe,
  ]);

  const nextBar = useCallback(() => {
    if (!replay || editingSnapshotId || historyMode || phase === "post-review" || replay.revealedCandles.length >= allCandles.length) return;
    const next = eventReplaySource().revealBar(replay);
    if (phase === "pre-entry" && next.revealedExecutions.length > 0) {
      const context = persistedEditingContext(selectedDecisionId && selectedDecisionId !== "global" ? "decision" : "global", selectedDecisionId ?? "global", {
        drawings: drawingHistoryRef.current.present, replay, timeframe, viewport: readWorkingViewport(),
      });
      setPhase("holding");
      setDocument(current => current ? { ...current, working: { ...current.working, phase: "holding", hasSeenFuture: true, phaseContexts: { ...current.working.phaseContexts, "pre-entry": context } } } : current);
    }
    // A plain bar needs the chart space, but neither a plain bar nor a newly
    // visible execution is allowed to change the user's record-panel choice.
    const newFill = next.revealedExecutions.length > replay.revealedExecutions.length;
    setWorking(next);
    if (newFill || next.revealedCandles.length >= allCandles.length) setPlaying(false);
  }, [
    allCandles, readWorkingViewport, drawingHistoryRef, editingSnapshotId, eventReplaySource,
    historyMode, phase, replay, selectedDecisionId, setDocument, setPhase, setPlaying, setWorking, timeframe,
  ]);

  // Read the latest committed observation without rearming the clock on
  // every chart paint, draft acknowledgement or unrelated controls update.
  const tick = useEffectEvent(() => {
    if (!playing || !replay || historyMode || editingSnapshotId || phase === "post-review") return;
    if (replay.revealedCandles.length >= allCandles.length) {
      setPlaying(false);
      return;
    }
    nextBar();
  });
  const canTick = playing && !historyMode && !editingSnapshotId && phase !== "post-review" && Boolean(replay);
  useEffect(() => {
    if (!canTick) return;
    const timer = window.setInterval(tick, 1000 / (speed ?? 1));
    const pause = () => setPlaying(false);
    const onVisibility = () => { if (window.document.hidden) pause(); };
    window.addEventListener("blur", pause);
    window.document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("blur", pause);
      window.document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [canTick, episode.id, setPlaying, speed]);

  const toggleHistory = useCallback(() => {
    if (!replay || editingSnapshotId) return;
    setPlaying(false);
    if (historyMode) {
      const selected = historyReplayBackupRef.current ?? replay;
      // A history round trip restores an observation, including a user pan
      // that deliberately left the latest bar outside the visible window.
      const original = historyBackupTimeframeRef.current;
      const workingViewport = historyWindowsRef.current[original] ?? null;
      setTimeframe(original);
      setHistoryMode(false);
      setReplay(selected);
      requestReveal(marketRevealCursor(selected), workingViewport);
      historyReplayBackupRef.current = null;
      return;
    }
    if (document && !document.working.hasSeenFuture) {
      setDocument(current => {
        if (!current || current.working.hasSeenFuture) return current;
        return { ...current, working: { ...current.working, hasSeenFuture: true } };
      });
      markDirty();
    }
    // Keep the actual zoom from just before opening history, including
    // windows for other periods if the user navigates away inside history.
    const viewport = readWorkingViewport();
    historyWindowsRef.current = {
      ...matchingTimeframeViews(document?.working.phaseContexts?.[phase], selectedDecisionId, timeframe, replay),
      ...(viewport ? { [timeframe]: viewport } : {}),
    };
    historyReplayBackupRef.current = replay;
    historyBackupTimeframeRef.current = timeframe;
    setHistoryMode(true);
    const history = revealRecallHistory(allCandles, currentExecutions);
    setReplay(history);
    requestReveal(marketRevealCursor(history), viewport);
  }, [
    allCandles, currentExecutions, document, editingSnapshotId, historyBackupTimeframeRef, historyMode,
    historyWindowsRef, phase, readWorkingViewport, selectedDecisionId,
    historyReplayBackupRef, markDirty, replay, requestReveal, setDocument, setHistoryMode, setPlaying,
    setReplay, setTimeframe, timeframe,
  ]);

  const changeTimeframe = useCallback((nextTimeframe: Timeframe) => {
    // The toolbar also lets users click the active period. Treat that as a
    // no-op: remapping the same cursor would otherwise look like an edit and
    // can enqueue a stale draft or notify the parent unnecessarily.
    if (!timeframeAvailability[nextTimeframe].enabled || !document || !replay || nextTimeframe === timeframe) return;
    const nextCandles = timeframeCandles(nextTimeframe, { importedTimelineCandles, candlesByTimeframe });
    const mapped = mapCursorToTimeframe(replay, currentExecutions, nextCandles);
    // Logical coordinates are local to a period. Keep only this observation's
    // windows and sample the departing view at the click, including user zoom.
    const scope = JSON.stringify([episode.id, phase, activeContextModeRef.current, selectedDecisionId,
      editingSnapshotId, historyMode, replay.cursor, replay.executionCursor, marketRevealCursor(replay)]);
    if (timeframeViewsRef.current?.scope !== scope) {
      const saved = !historyMode && !editingSnapshotId ? document.working.phaseContexts?.[phase] : undefined;
      timeframeViewsRef.current = { scope, windows: { ...matchingTimeframeViews(saved, selectedDecisionId, timeframe, replay) } };
    }
    const windows = timeframeViewsRef.current.windows;
    if (replay.revealedCandles.length) {
      const source = readWorkingViewport();
      if (source?.logicalRange) windows[timeframe] = source;
    }
    const target = mapped.revealedCandles.length ? windows[nextTimeframe] : undefined;
    setTimeframe(nextTimeframe);
    setReplay(mapped);
    requestReveal(marketRevealCursor(mapped), target ?? null);
    if (!historyMode) onTimeframeChange?.(nextTimeframe);
    if (!historyMode && !editingSnapshotId) {
      const stageDecisionId = activeContextModeRef.current === "decision" && selectedDecisionId && selectedDecisionId !== "global"
        ? selectedDecisionId
        : null;
      const otherTimeframeViews = { ...windows };
      delete otherTimeframeViews[nextTimeframe];
      const graph: WorkingGraph = {
        otherTimeframeViews: Object.keys(otherTimeframeViews).length ? otherTimeframeViews : undefined,
        drawings: cloneDrawings(drawingHistoryRef.current.present),
        replay: mapped,
        timeframe: nextTimeframe,
        viewport: target,
      };
      pendingViewportGraphRef.current = graph;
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
            decisionDrafts: upsertDecisionDraft(current.working.decisionDrafts, context, phase),
            phaseContexts: { ...current.working.phaseContexts, [phase]: context },
          },
        }) : current);
      } else {
        globalWorkingContextRef.current = graph;
        setDocument((current) => current ? touchRecallDraft({
          ...current,
          updatedAt: nowIso(),
          working: {
            ...current.working,
            timeframe: nextTimeframe,
            cursor: mapped.cursor,
            executionCursor: mapped.executionCursor,
            drawings: cloneDrawings(drawingHistoryRef.current.present),
            editingContext: undefined,
            phaseContexts: { ...current.working.phaseContexts, [phase]: persistedEditingContext("global", "global", graph) },
          },
        }) : current);
      }
      markDirty();
    } else if (editingSnapshotId) {
      setSnapshotEditDirty(true);
    }
  }, [
    activeContextModeRef, candlesByTimeframe, currentExecutions, document,
    drawingHistoryRef, editingSnapshotId, episode.id, globalWorkingContextRef, historyBackupTimeframeRef,
    historyMode, historyReplayBackupRef, importedTimelineCandles, markDirty, onTimeframeChange,
    pendingViewportGraphRef, phase, readWorkingViewport, replay,
    requestReveal, selectedDecisionId, setDocument, setReplay, setSnapshotEditDirty, setTimeframe,
    stageWorkingContextsRef, timeframe, timeframeAvailability, timeframeViewsRef,
  ]);

  return { nextDecision, nextBar, toggleHistory, changeTimeframe };
}
