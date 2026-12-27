import { selectRecallStageNotes } from "../../lib/recall/stage-notes";
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import type { DrawingHistory } from "../../lib/chart/drawing-commands";
import type { Candle, Timeframe } from "../../lib/market/types";
import type { RecallPhase, RecallSnapshot } from "../../lib/recall/types";
import type { TradeEpisode } from "../../lib/trades/types";
import { NO_REVEALED_EXECUTIONS, type RecallReplayCursor } from "../../lib/replay/recall-replay";
import { isConflict } from "./recall-draft";
import { createSnapshot, saveDecisionSnapshot } from "./recall-snapshot";
import { snapshotOwnerLabel } from "./recall-format";
import { useToast } from "../ui/toast-provider";
import type { RecallPersistence } from "./use-recall-persistence";
import type { RecallChartHandle, RecallConfirmRequest } from "./recall-workspace";
import { marketRevealCursor } from "./recall-working-graph";

type SnapshotCaptureOptions = {
  chartHandleRef: RefObject<RecallChartHandle | null>;
  drawingHistoryRef: RefObject<DrawingHistory>;
  episodeRef: RefObject<TradeEpisode>;
  persistence: Pick<RecallPersistence, "document" | "setDocument" | "markDirty" | "draftGenerationRef" | "saveTemporary" | "acknowledgeSave">;
  setError: (error: string | null) => void;
  openConfirm: (request: RecallConfirmRequest) => void;
  planHasError: boolean;
  structuredInputError: string | null;
  episode: TradeEpisode;
  replay: RecallReplayCursor | null;
  selectedDecisionId: string | null;
  unmatchedDecisionIds: ReadonlySet<string>;
  timeframe: Timeframe;
  chartCandles: Candle[];
  phase: RecallPhase;
  snapshotEdit: RecallSnapshot | undefined;
  leaveSnapshotEditNow: () => void;
};

export function useRecallSnapshotCapture({
  chartHandleRef,
  drawingHistoryRef,
  episodeRef,
  persistence,
  setError,
  openConfirm,
  planHasError,
  structuredInputError,
  episode,
  replay,
  selectedDecisionId,
  unmatchedDecisionIds,
  timeframe,
  chartCandles,
  phase,
  snapshotEdit,
  leaveSnapshotEditNow,
}: SnapshotCaptureOptions) {
  const { document, setDocument, markDirty, draftGenerationRef, saveTemporary, acknowledgeSave } = persistence;
  const { showToast } = useToast();
  const updateInFlightRef = useRef<object | null>(null);
  // Returning to the work chart (even if the same image is reopened) ends
  // this editing session. A late response cannot dismiss the next editor.
  useLayoutEffect(() => () => { updateInFlightRef.current = null; }, [episode.id, snapshotEdit?.id]);

  const capture = useCallback(async () => {
    if (planHasError) throw new Error("请先修正计划输入；当前输入已保留，尚未留存。");
    if (structuredInputError) {
      throw new Error(`请先修正结构化记录：${structuredInputError}；输入已保留，尚未留存。`);
    }
    const chartHandle = chartHandleRef.current;
    if (!chartHandle) throw new Error("图表尚未完成渲染，无法留存截图");
    // ReplayChart commits a focused Text editor before returning its
    // capture promise. The generation and drawing identity checks bind the PNG to
    // that committed draft, and reject edits made while capture is pending.
    const pendingCapture = chartHandle.capture();
    const capturedGeneration = draftGenerationRef.current;
    const capturedDrawings = drawingHistoryRef.current.present;
    const capturedEpisodeId = episodeRef.current.id;
    const captureResult = await pendingCapture;
    if (capturedGeneration !== draftGenerationRef.current
      || capturedDrawings !== drawingHistoryRef.current.present
      || capturedEpisodeId !== episodeRef.current.id) {
      throw new Error("截图期间内容已修改，未留存或完成，请重试。");
    }
    if (!captureResult.imageDataUrl.startsWith("data:image/")) {
      throw new Error("图表截图无效，未创建快照");
    }
    return captureResult;
  }, [
    chartHandleRef,
    draftGenerationRef,
    drawingHistoryRef,
    episodeRef,
    planHasError,
    structuredInputError,
  ]);

  const confirmCaptureWarnings = useCallback((warnings?: string[]) => {
    if (!warnings || warnings.length === 0) return Promise.resolve(true);
    const message = `${warnings.join("；")}。仍按当前视野留存吗？`;
    return new Promise<boolean>((resolve) => {
      openConfirm({
        message,
        confirmLabel: "仍然留存",
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
  }, [openConfirm]);

  const retain = useCallback(async () => {
    if (!document || !replay || !selectedDecisionId) return;
    if (selectedDecisionId !== "global" && unmatchedDecisionIds.has(selectedDecisionId)) {
      setError("当前决策没有对应行情，补齐行情后才能留存对应快照。");
      return;
    }
    try {
      const captureResult = await capture();
      if (!await confirmCaptureWarnings(captureResult.warnings)) {
        setError("截图文字可能被裁切；已取消留存，请调整视野后重试。");
        return;
      }
      const drawingCutoff = replay && !snapshotEdit
        ? marketRevealCursor(replay) ?? replay.cursor
        : undefined;
      const snapshotDrawings = drawingCutoff
        ? drawingHistoryRef.current.present.filter(drawing => drawing.createdAtCursor <= drawingCutoff)
        : drawingHistoryRef.current.present;
      const notes = selectRecallStageNotes(document.working.notes, {
        phase, decisionId: selectedDecisionId, scope: selectedDecisionId === "global" ? "global" : "decision",
        boundary: { cursor: drawingCutoff ?? replay.cursor, executionCursor: replay.executionCursor },
        isExecutionVisible: ({ knowledgeCutoff: { executionCursor: id } }) => id === replay.executionCursor ||
          id === NO_REVEALED_EXECUTIONS || replay.revealedExecutions.some(fill => fill.id === id),
      });
      const nextSnapshot = {
        ...(notes.length ? { notes } : {}),
        ...createSnapshot(undefined, selectedDecisionId, timeframe, replay, snapshotDrawings, chartCandles, captureResult),
        phase,
        hasSeenFuture: document.working.hasSeenFuture === true,
      };
      setDocument((current) => current ? saveDecisionSnapshot(current, nextSnapshot, episode) : current);
      markDirty();
      setError(null);
      // Desktop shows the per-decision count on the control. A floating
      // confirmation here would obscure the volume bars during playback.
      if (!window.matchMedia?.("(min-width: 1024px)").matches) {
        const owner = snapshotOwnerLabel(document.decisions, nextSnapshot.decisionId);
        showToast({ message: `${owner}的快照已加入草稿`, variant: "status" });
      }
      return nextSnapshot.id;
    } catch (captureError) {
      setError(captureError instanceof Error ? captureError.message : "图表截图失败，未创建快照");
    }
  }, [
    capture,
    chartCandles,
    confirmCaptureWarnings,
    document,
    drawingHistoryRef,
    episode,
    markDirty,
    phase,
    replay,
    selectedDecisionId,
    setDocument,
    setError,
    showToast,
    snapshotEdit,
    timeframe,
    unmatchedDecisionIds,
  ]);

  const updateSnapshot = useCallback(async () => {
    if (!document || !snapshotEdit || !replay || updateInFlightRef.current) return;
    const request = {};
    updateInFlightRef.current = request;
    const stillEditing = () => updateInFlightRef.current === request;
    try {
      const captureResult = await capture();
      if (!stillEditing()) return;
      const approved = await confirmCaptureWarnings(captureResult.warnings);
      if (!stillEditing()) return;
      if (!approved) {
        setError("截图文字可能被裁切；已取消更新，请调整视野后重试。");
        return;
      }
      const nextSnapshot = {
        ...createSnapshot(snapshotEdit, snapshotEdit.decisionId, timeframe, replay, drawingHistoryRef.current.present, chartCandles, captureResult),
        ...(snapshotEdit.notes ? { notes: snapshotEdit.notes } : {}),
        phase: snapshotEdit.phase,
        hasSeenFuture: snapshotEdit.hasSeenFuture === true || document.working.hasSeenFuture === true,
      };
      const nextDocument = saveDecisionSnapshot(document, nextSnapshot, episode, snapshotEdit);
      const saveGeneration = draftGenerationRef.current;
      const capturedDrawings = drawingHistoryRef.current.present;
      const saved = await saveTemporary(nextDocument, saveGeneration);
      if (saved) acknowledgeSave(saved, saveGeneration);
      if (!stillEditing()) return;
      if (!saved) {
        setError("快照更新未得到服务端确认，请重试；当前编辑仍保留。");
        return;
      }
      if (draftGenerationRef.current !== saveGeneration || drawingHistoryRef.current.present !== capturedDrawings) {
        // The server has accepted the captured image, but a newer drawing is
        // still being edited locally. Reconcile the accepted revision without
        // leaving edit mode; the next click will capture the newer drawing.
        setError("当前快照已保存；绘图有新改动，请再次更新。");
        return;
      }
      setError(null);
      leaveSnapshotEditNow();
    } catch (captureError) {
      if (!stillEditing()) return;
      if (isConflict(captureError)) {
        setError("快照版本冲突，当前编辑仍保留。请核对后再重新载入。");
        return;
      }
      const rawMessage = captureError instanceof Error ? captureError.message : "";
      const message = /[一-鿿]/.test(rawMessage) ? rawMessage : "服务暂不可用或未收到服务端确认";
      setError(`快照更新失败：${message}；当前编辑仍保留，请重试。`);
    } finally {
      if (stillEditing()) updateInFlightRef.current = null;
    }
  }, [
    capture,
    chartCandles,
    confirmCaptureWarnings,
    document,
    drawingHistoryRef,
    draftGenerationRef,
    episode,
    acknowledgeSave,
    leaveSnapshotEditNow,
    replay,
    saveTemporary,
    setError,
    snapshotEdit,
    timeframe,
    updateInFlightRef,
  ]);

  return { capture, confirmCaptureWarnings, retain, updateSnapshot };
}
