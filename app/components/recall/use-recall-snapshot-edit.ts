import {
  useCallback,
  useEffect,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { createDrawingHistory, type DrawingHistory } from "../../lib/chart/drawing-commands";
import type { NormalizedDrawing } from "../../lib/chart/drawings";
import type { Candle, Timeframe } from "../../lib/market/types";
import type { RecallDocument, RecallSnapshot } from "../../lib/recall/types";
import {
  marketRevealCursor,
} from "./recall-working-graph";
import {
  cloneDrawings,
  snapshotEditBoundary,
  type ChartViewport,
} from "./recall-snapshot";
import type { RecallReplayCursor } from "../../lib/replay/recall-replay";
import type { TradeExecution } from "../../lib/trades/types";
import type { RecallChartHandle } from "./recall-workspace";

/** The working state that must be restored when a snapshot edit is cancelled. */
export type SnapshotEditBackup = {
  drawings: NormalizedDrawing[];
  replay: RecallReplayCursor;
  selectedDecisionId: string | "global" | null;
  timeframe: Timeframe;
  viewport?: ChartViewport;
};

type RecallSnapshotEditOptions = {
  chartHandleRef: RefObject<RecallChartHandle | null>;
  drawingHistoryRef: RefObject<DrawingHistory>;
  snapshotEditBackupRef: RefObject<SnapshotEditBackup | null>;
  pendingViewportRestoreRef: RefObject<ChartViewport | null>;
  document: RecallDocument | null;
  drawingHistory: DrawingHistory;
  replay: RecallReplayCursor | null;
  selectedDecisionId: string | "global" | null;
  timeframe: Timeframe;
  currentExecutions: readonly TradeExecution[];
  snapshotEdit?: RecallSnapshot;
  editingSnapshotId: string | null;
  snapshotEditDirty: boolean;
  requestReveal: (time: string | undefined) => void;
  markDirty: () => void;
  setDocument: Dispatch<SetStateAction<RecallDocument | null>>;
  setError: (error: string | null) => void;
  setPlaying: Dispatch<SetStateAction<boolean>>;
  setReplay: Dispatch<SetStateAction<RecallReplayCursor | null>>;
  setEditingSnapshotId: Dispatch<SetStateAction<string | null>>;
  setSnapshotEditDirty: Dispatch<SetStateAction<boolean>>;
  setSnapshotCandles: Dispatch<SetStateAction<Candle[] | null>>;
  setTimeframe: Dispatch<SetStateAction<Timeframe>>;
  setSelectedDecisionId: Dispatch<SetStateAction<string | "global" | null>>;
  setDrawingHistory: Dispatch<SetStateAction<DrawingHistory>>;
};

/**
 * Owns the transient boundary used while editing a retained chart snapshot.
 *
 * The host intentionally supplies its refs and state: replay, drawings and
 * viewport are shared with the working chart and must not be shadowed here.
 */
export function useRecallSnapshotEdit({
  chartHandleRef,
  drawingHistoryRef,
  snapshotEditBackupRef,
  pendingViewportRestoreRef,
  document,
  drawingHistory,
  replay,
  selectedDecisionId,
  timeframe,
  currentExecutions,
  snapshotEdit,
  editingSnapshotId,
  snapshotEditDirty,
  requestReveal,
  markDirty,
  setDocument,
  setError,
  setPlaying,
  setReplay,
  setEditingSnapshotId,
  setSnapshotEditDirty,
  setSnapshotCandles,
  setTimeframe,
  setSelectedDecisionId,
  setDrawingHistory,
}: RecallSnapshotEditOptions) {
  const editSnapshot = useCallback((snapshot: RecallSnapshot) => {
    if (editingSnapshotId && snapshotEditDirty) return;
    if (!replay || !document) return;
    // Keep the original working graph as the restore point when moving from
    // one snapshot to another. The initial replay is also the knowledge
    // cutoff for legacy snapshots that do not carry their own boundary.
    const boundaryReplay = editingSnapshotId
      ? snapshotEditBackupRef.current?.replay
      : replay;
    if (!boundaryReplay) return;
    if (!editingSnapshotId) {
      snapshotEditBackupRef.current = {
        drawings: cloneDrawings(drawingHistory.present),
        replay: boundaryReplay,
        selectedDecisionId,
        timeframe,
        viewport: chartHandleRef.current?.getViewport(),
      };
    }
    const { replay: snapshotReplay, exposesFuture } = snapshotEditBoundary(
      snapshot, boundaryReplay, currentExecutions, marketRevealCursor(boundaryReplay),
    );
    setPlaying(false);
    if (!document.working.hasSeenFuture && exposesFuture) {
      setDocument(current => current ? { ...current, working: { ...current.working, hasSeenFuture: true } } : current);
      markDirty();
    }
    setEditingSnapshotId(snapshot.id);
    setSnapshotEditDirty(false);
    setSnapshotCandles(snapshotReplay.revealedCandles.map((candle) => ({
      ...candle,
      tradingDates: candle.tradingDates ? [...candle.tradingDates] : undefined,
    })));
    setTimeframe(snapshot.timeframe);
    setSelectedDecisionId(snapshot.decisionId === "global" ? "global" : snapshot.decisionId);
    const snapshotHistory = createDrawingHistory(snapshot.drawings);
    drawingHistoryRef.current = snapshotHistory;
    setDrawingHistory(snapshotHistory);
    setReplay(snapshotReplay);
    requestReveal(marketRevealCursor(snapshotReplay));
    setError(null);
  }, [
    chartHandleRef,
    currentExecutions,
    document,
    drawingHistory.present,
    drawingHistoryRef,
    editingSnapshotId,
    markDirty,
    replay,
    requestReveal,
    selectedDecisionId,
    setDocument,
    setDrawingHistory,
    setEditingSnapshotId,
    setError,
    setPlaying,
    setReplay,
    setSelectedDecisionId,
    setSnapshotCandles,
    setSnapshotEditDirty,
    setTimeframe,
    snapshotEditDirty,
    snapshotEditBackupRef,
    timeframe,
  ]);

  useEffect(() => {
    const viewport = snapshotEdit?.viewport;
    if (!editingSnapshotId || !viewport) return;
    const frame = window.requestAnimationFrame(() => {
      chartHandleRef.current?.restoreViewport(viewport);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [chartHandleRef, editingSnapshotId, snapshotEdit?.viewport]);

  const leaveSnapshotEditNow = useCallback(() => {
    const backup = snapshotEditBackupRef.current;
    if (backup) {
      pendingViewportRestoreRef.current = backup.viewport ?? null;
      const workingHistory = createDrawingHistory(backup.drawings);
      drawingHistoryRef.current = workingHistory;
      setDrawingHistory(workingHistory);
      setReplay(backup.replay);
      requestReveal(marketRevealCursor(backup.replay));
      setSelectedDecisionId(backup.selectedDecisionId);
      setTimeframe(backup.timeframe);
    }
    snapshotEditBackupRef.current = null;
    setEditingSnapshotId(null);
    setSnapshotEditDirty(false);
    setSnapshotCandles(null);
  }, [
    drawingHistoryRef,
    pendingViewportRestoreRef,
    requestReveal,
    setDrawingHistory,
    setEditingSnapshotId,
    setSelectedDecisionId,
    setReplay,
    setSnapshotCandles,
    setSnapshotEditDirty,
    setTimeframe,
    snapshotEditBackupRef,
  ]);

  useEffect(() => {
    if (editingSnapshotId || !pendingViewportRestoreRef.current) return;
    const viewport = pendingViewportRestoreRef.current;
    const frame = window.requestAnimationFrame(() => {
      const handle = chartHandleRef.current;
      if (!handle) return;
      pendingViewportRestoreRef.current = null;
      handle.restoreViewport(viewport);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [chartHandleRef, editingSnapshotId, pendingViewportRestoreRef]);

  return { editSnapshot, leaveSnapshotEditNow };
}
