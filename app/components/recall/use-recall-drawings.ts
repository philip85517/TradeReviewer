import {
  useCallback,
  useMemo,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import {
  applyDrawingCommand,
  canRedoDrawingAtCursor,
  canUndoDrawingAtCursor,
  redoDrawingAtCursor,
  setAllDrawingsLockedAtCursor,
  undoDrawingAtCursor,
  type DrawingCommand,
  type DrawingHistory,
} from "../../lib/chart/drawing-commands";
import { visibleDrawingsAtCursor, type NormalizedDrawing } from "../../lib/chart/drawings";
import type { Timeframe } from "../../lib/market/types";
import type { RecallDocument, RecallPhase, RecallSnapshot, RecallWorkingContext } from "../../lib/recall/types";
import type { RecallReplayCursor } from "../../lib/replay/recall-replay";
import { cloneDrawings, stampRecallDrawingCommand } from "./recall-snapshot";
import { nowIso, touchRecallDraft, upsertDecisionDraft } from "./recall-draft";
import { persistedEditingContext, type WorkingGraph } from "./recall-working-graph";

export type UseRecallDrawingsOptions = {
  drawingHistory: DrawingHistory;
  drawingHistoryRef: RefObject<DrawingHistory>;
  setDrawingHistory: Dispatch<SetStateAction<DrawingHistory>>;
  episodeStartedAt: string;
  replay: RecallReplayCursor | null;
  timeframe: Timeframe;
  phase: RecallPhase;
  selectedDecisionId: string | "global" | null;
  snapshotEdit?: RecallSnapshot;
  document: RecallDocument | null;
  editingSnapshotId: string | null;
  readOnly: boolean;
  globalWorkingContextRef: RefObject<WorkingGraph | null>;
  stageWorkingContextsRef: RefObject<Map<string, WorkingGraph>>;
  activeContextModeRef: RefObject<RecallWorkingContext["mode"]>;
  setDocument: Dispatch<SetStateAction<RecallDocument | null>>;
  markDirty: () => void;
  setSnapshotEditDirty: Dispatch<SetStateAction<boolean>>;
};

export type UseRecallDrawingsResult = {
  visibleDrawings: NormalizedDrawing[];
  manageableDrawings: NormalizedDrawing[];
  canUndo: boolean;
  canRedo: boolean;
  allLocked: boolean;
  commitDrawingHistory: (nextHistory: DrawingHistory) => void;
  applyCommand: (command: DrawingCommand) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onToggleLock: () => void;
};

export function useRecallDrawings({
  drawingHistory,
  drawingHistoryRef,
  setDrawingHistory,
  episodeStartedAt,
  replay,
  timeframe,
  phase,
  selectedDecisionId,
  snapshotEdit,
  document,
  editingSnapshotId,
  readOnly,
  globalWorkingContextRef,
  stageWorkingContextsRef,
  activeContextModeRef,
  setDocument,
  markDirty,
  setSnapshotEditDirty,
}: UseRecallDrawingsOptions): UseRecallDrawingsResult {
  const visible = useMemo(
    () => visibleDrawingsAtCursor(drawingHistory.present, replay?.cursor ?? episodeStartedAt, timeframe),
    [drawingHistory.present, episodeStartedAt, replay?.cursor, timeframe],
  );
  // Only the canvas gets a locked projection. The toolbar and layer list
  // should still describe the actual lock state of the working document.
  const visibleDrawings = useMemo(
    () => readOnly ? visible.map(drawing => ({ ...drawing, locked: true })) : visible,
    [readOnly, visible],
  );
  // The layer manager must retain hidden drawings, but never disclose drawings
  // beyond the same cursor/timeframe boundary used by the chart.
  const manageableDrawings = useMemo(() => {
    const cursor = replay?.cursor ?? episodeStartedAt;
    return drawingHistory.present.filter((drawing) =>
      drawing.createdAtCursor <= cursor &&
      (drawing.visibleOn === "all" || drawing.visibleOn.includes(timeframe)),
    );
  }, [drawingHistory.present, episodeStartedAt, replay?.cursor, timeframe]);
  const canUndo = replay ? canUndoDrawingAtCursor(drawingHistory, replay.cursor, timeframe) : false;
  const canRedo = replay ? canRedoDrawingAtCursor(drawingHistory, replay.cursor, timeframe) : false;
  const allLocked = visible.length > 0 && visible.every((drawing) => drawing.locked);

  const commitDrawingHistory = useCallback((nextHistory: DrawingHistory) => {
    if (readOnly || nextHistory === drawingHistory) return;
    // Chart capture can commit a focused text editor immediately before it
    // resolves. Keep this ref ahead of React's effect phase so retention and
    // finalization never clone the previous drawing list.
    drawingHistoryRef.current = nextHistory;
    setDrawingHistory(nextHistory);
    if (!editingSnapshotId) {
      const stageDecisionId = activeContextModeRef.current === "decision" && selectedDecisionId && selectedDecisionId !== "global"
        ? selectedDecisionId
        : null;
      if (stageDecisionId && replay) {
        const graph: WorkingGraph = {
          drawings: cloneDrawings(nextHistory.present),
          replay,
          timeframe,
        };
        stageWorkingContextsRef.current.set(stageDecisionId, graph);
        const context = persistedEditingContext("decision", stageDecisionId, graph);
        setDocument((current) => current ? touchRecallDraft({
          ...current,
          updatedAt: nowIso(),
          working: {
            ...current.working,
            selectedDecisionId: stageDecisionId,
            editingContext: context,
            decisionDrafts: upsertDecisionDraft(current.working.decisionDrafts, context),
          },
        }) : current);
      } else {
        const currentGlobal = globalWorkingContextRef.current;
        if (currentGlobal && replay) {
          globalWorkingContextRef.current = {
            ...currentGlobal,
            drawings: cloneDrawings(nextHistory.present),
            replay,
            timeframe,
          };
        }
        setDocument((current) => current ? touchRecallDraft({
          ...current,
          updatedAt: nowIso(),
          working: { ...current.working, drawings: cloneDrawings(nextHistory.present) },
        }) : current);
      }
      markDirty();
    } else {
      setSnapshotEditDirty(true);
    }
  }, [
    activeContextModeRef,
    drawingHistory,
    drawingHistoryRef,
    editingSnapshotId,
    globalWorkingContextRef,
    readOnly,
    markDirty,
    replay,
    selectedDecisionId,
    setDocument,
    setDrawingHistory,
    setSnapshotEditDirty,
    stageWorkingContextsRef,
    timeframe,
  ]);

  const applyCommand = useCallback((command: DrawingCommand) => {
    const stamped = stampRecallDrawingCommand(
      command,
      drawingHistory.present,
      snapshotEdit?.decisionId ?? selectedDecisionId,
      snapshotEdit?.phase ?? phase,
      document?.working.hasSeenFuture === true,
    );
    const nextHistory = applyDrawingCommand(drawingHistory, stamped);
    commitDrawingHistory(nextHistory);
  }, [commitDrawingHistory, document?.working.hasSeenFuture, drawingHistory, phase, selectedDecisionId, snapshotEdit?.decisionId, snapshotEdit?.phase]);

  const onUndo = useCallback(() => {
    if (replay) commitDrawingHistory(undoDrawingAtCursor(drawingHistory, replay.cursor, timeframe));
  }, [commitDrawingHistory, drawingHistory, replay, timeframe]);

  const onRedo = useCallback(() => {
    if (replay) commitDrawingHistory(redoDrawingAtCursor(drawingHistory, replay.cursor, timeframe));
  }, [commitDrawingHistory, drawingHistory, replay, timeframe]);

  const onClear = useCallback(() => {
    commitDrawingHistory(applyDrawingCommand(drawingHistory, { type: "clear-unlocked" }));
  }, [commitDrawingHistory, drawingHistory]);

  const onToggleLock = useCallback(() => {
    if (replay) commitDrawingHistory(setAllDrawingsLockedAtCursor(drawingHistory, replay.cursor, timeframe));
  }, [commitDrawingHistory, drawingHistory, replay, timeframe]);

  return {
    visibleDrawings,
    manageableDrawings,
    canUndo,
    canRedo,
    allLocked,
    commitDrawingHistory,
    applyCommand,
    onUndo,
    onRedo,
    onClear,
    onToggleLock,
  };
}
