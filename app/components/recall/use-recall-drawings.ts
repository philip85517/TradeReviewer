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
import { marketRevealCursor, persistedEditingContext, type WorkingGraph } from "./recall-working-graph";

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
  // Execution knowledge may be later in the day than the market bar currently
  // revealed. Drawing visibility and edits use the market cutoff instead.
  const drawingCursor = replay
    ? editingSnapshotId
      ? replay.cursor
      : marketRevealCursor(replay) ?? replay.cursor
    : episodeStartedAt;
  const visible = useMemo(
    () => visibleDrawingsAtCursor(drawingHistory.present, drawingCursor, timeframe),
    [drawingHistory.present, drawingCursor, timeframe],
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
    return drawingHistory.present.filter((drawing) =>
      drawing.createdAtCursor <= drawingCursor &&
      (drawing.visibleOn === "all" || drawing.visibleOn.includes(timeframe)),
    );
  }, [drawingHistory.present, drawingCursor, timeframe]);
  const canUndo = replay ? canUndoDrawingAtCursor(drawingHistory, drawingCursor, timeframe) : false;
  const canRedo = replay ? canRedoDrawingAtCursor(drawingHistory, drawingCursor, timeframe) : false;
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
            decisionDrafts: upsertDecisionDraft(current.working.decisionDrafts, context, phase),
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
    phase,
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
    // A canvas command can carry the logical end of an unfinished bar.
    // Use the same cutoff for new content, edits and layer names.
    const boundedCommand = command.type === "add"
      ? { ...command, drawing: { ...command.drawing, createdAtCursor: drawingCursor } }
      : command;
    const stamped = stampRecallDrawingCommand(
      boundedCommand,
      drawingHistory.present,
      snapshotEdit?.decisionId ?? selectedDecisionId,
      snapshotEdit?.phase ?? phase,
      document?.working.hasSeenFuture === true,
    );
    const nextHistory = applyDrawingCommand(drawingHistory, stamped, drawingCursor);
    commitDrawingHistory(nextHistory);
  }, [commitDrawingHistory, document?.working.hasSeenFuture, drawingCursor, drawingHistory, phase, selectedDecisionId, snapshotEdit?.decisionId, snapshotEdit?.phase]);

  const onUndo = useCallback(() => {
    if (replay) commitDrawingHistory(undoDrawingAtCursor(drawingHistoryRef.current, drawingCursor, timeframe));
  }, [commitDrawingHistory, drawingCursor, drawingHistoryRef, replay, timeframe]);

  const onRedo = useCallback(() => {
    if (replay) commitDrawingHistory(redoDrawingAtCursor(drawingHistoryRef.current, drawingCursor, timeframe));
  }, [commitDrawingHistory, drawingCursor, drawingHistoryRef, replay, timeframe]);

  const onClear = useCallback(() => {
    commitDrawingHistory(applyDrawingCommand(drawingHistory, { type: "clear-unlocked" }, drawingCursor));
  }, [commitDrawingHistory, drawingCursor, drawingHistory]);

  const onToggleLock = useCallback(() => {
    if (replay) commitDrawingHistory(setAllDrawingsLockedAtCursor(drawingHistory, drawingCursor, timeframe));
  }, [commitDrawingHistory, drawingCursor, drawingHistory, replay, timeframe]);

  return {
    visibleDrawings,
    manageableDrawings,
    canUndo,
    canRedo,
    allLocked,
    applyCommand,
    onUndo,
    onRedo,
    onClear,
    onToggleLock,
  };
}
