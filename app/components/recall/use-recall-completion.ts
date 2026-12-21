import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { flushSync } from "react-dom";
import { createDrawingHistory, type DrawingHistory } from "../../lib/chart/drawing-commands";
import type { Candle, Timeframe } from "../../lib/market/types";
import { isConflict } from "./recall-draft";
import {
  completeCapturedDocument,
  completionGraph,
  freezesInitialPlan,
  initialPlanChanged,
  postReviewDocument,
} from "./recall-completion";
import type { RecallDocument, RecallPhase, RecallWorkingContext } from "../../lib/recall/types";
import type { RecallReplayCursor } from "../../lib/replay/recall-replay";
import type { TradeEpisode, TradeExecution } from "../../lib/trades/types";
import type { RecallPersistence } from "./use-recall-persistence";
import {
  cloneDrawings,
  type ChartViewport,
} from "./recall-snapshot";
import {
  persistedEditingContext,
  timeframeCandles,
  type WorkingGraph,
} from "./recall-working-graph";
import type { RecallChartHandle, RecallRepository } from "./recall-workspace";
import { upsertDecisionDraft } from "./recall-draft";

export const missingSnapshots = Symbol("missing-snapshots");

type CompletionPersistence = Pick<RecallPersistence,
  | "document"
  | "draftRef"
  | "draftGenerationRef"
  | "saveQueueRef"
  | "acceptedQueuedSavesRef"
  | "saveBlockedRef"
  | "setDocument"
  | "setFormalBaseline"
  | "setSaving"
  | "setConflict"
  | "completionBase"
  | "acknowledgeSave"
>;

type CompletionSetError = Dispatch<SetStateAction<string | typeof missingSnapshots | null>>;

export type RecallCompletionOptions = {
  persistence: CompletionPersistence;
  chartHandleRef: RefObject<RecallChartHandle | null>;
  drawingHistoryRef: RefObject<DrawingHistory>;
  episodeRef: RefObject<TradeEpisode>;
  globalWorkingContextRef: RefObject<WorkingGraph | null>;
  stageWorkingContextsRef: RefObject<Map<string, WorkingGraph>>;
  activeContextModeRef: RefObject<RecallWorkingContext["mode"]>;
  pendingViewportRestoreRef: RefObject<ChartViewport | null>;
  initialPlanFreezeEpisodeRef: RefObject<string | null>;
  setInitialPlanFreezeEpisode: Dispatch<SetStateAction<string | null>>;
  setDrawingHistory: Dispatch<SetStateAction<DrawingHistory>>;
  setSelectedDecisionId: Dispatch<SetStateAction<string | "global" | null>>;
  setTimeframe: Dispatch<SetStateAction<Timeframe>>;
  setReplay: Dispatch<SetStateAction<RecallReplayCursor | null>>;
  setPhase: Dispatch<SetStateAction<RecallPhase>>;
  setError: CompletionSetError;
  capture: RecallChartHandle["capture"];
  confirmCaptureWarnings: (warnings?: string[]) => Promise<boolean>;
  repository: RecallRepository;
  episode: TradeEpisode;
  replay: RecallReplayCursor | null;
  historyMode: boolean;
  editingSnapshotId: string | null;
  missing: readonly string[];
  selectedDecisionId: string | "global" | null;
  timeframe: Timeframe;
  currentExecutions: TradeExecution[];
  importedTimelineCandles: Candle[];
  candlesByTimeframe?: Partial<Record<Timeframe, Candle[]>>;
  onSaved?: (document: RecallDocument) => void;
  onFormalCompletion?: (document: RecallDocument) => void;
};

export function useRecallCompletion({
  persistence,
  chartHandleRef,
  drawingHistoryRef,
  episodeRef,
  globalWorkingContextRef,
  stageWorkingContextsRef,
  activeContextModeRef,
  pendingViewportRestoreRef,
  initialPlanFreezeEpisodeRef,
  setInitialPlanFreezeEpisode,
  setDrawingHistory,
  setSelectedDecisionId,
  setTimeframe,
  setReplay,
  setPhase,
  setError,
  capture,
  confirmCaptureWarnings,
  repository,
  episode,
  replay,
  historyMode,
  editingSnapshotId,
  missing,
  selectedDecisionId,
  timeframe,
  currentExecutions,
  importedTimelineCandles,
  candlesByTimeframe,
  onSaved,
  onFormalCompletion,
}: RecallCompletionOptions) {
  const {
    document,
    draftRef,
    draftGenerationRef,
    saveQueueRef,
    acceptedQueuedSavesRef,
    saveBlockedRef,
    setDocument,
    setFormalBaseline,
    setSaving,
    setConflict,
    completionBase,
    acknowledgeSave,
  } = persistence;

  const complete = useCallback(async () => {
    if (!document || !replay) return;
    if (historyMode) {
      setError("请先返回逐步回放，再保存并完成回合复盘；完整历史仅用于事后查看。");
      return;
    }
    if (editingSnapshotId) {
      setError("请先返回工作图，再捕获全局总结。");
      return;
    }
    if (episode.status !== "closed") {
      setError("交易回合尚未清仓，暂不能保存并完成。");
      return;
    }
    if (document.reconciliation?.stale || (document.reconciliation?.removedExecutionIds.length ?? 0) > 0) {
      setError("请先处理上方行情变更，再完成回合复盘。");
      return;
    }
    if (missing.length > 0) {
      setError(missingSnapshots);
      return;
    }
    if (document.snapshots.some((snapshot) => snapshot.decisionId === "unassigned")) {
      setError("拆分后的快照仍有未归属项，请先选择所属决策。");
      return;
    }
    const isCurrentEpisode = () => episodeRef.current.id === episode.id;
    try {
      // Reserve the queue before capture: a debounce can fire while the chart
      // flushes its editor or renders, and must not race finalization's CAS.
      const completionTask = saveQueueRef.current.then(async () => {
        if (!isCurrentEpisode()) return;
        const generationAtStart = draftGenerationRef.current;
        const baseDocument = completionBase(episode.id, document);
        // A focused Text editor can still belong to the selected decision
        // overlay. Commit it once in that context, then switch the chart to the
        // preserved global graph before taking the actual global image. The
        // first image is deliberately discarded and can never be mislabeled as
        // the global snapshot.
        const completionDecisionId = activeContextModeRef.current === "decision"
          && selectedDecisionId
          && selectedDecisionId !== "global"
          ? selectedDecisionId
          : null;
        let completionDocument = baseDocument;
        // The global graph is the owner of the final summary. It is normally
        // initialized during restore, but keep completion safe if a load or
        // context switch has not populated the ref yet: derive a global graph
        // from the current draft and rebuild its replay boundary below.
        const savedGlobalGraph = globalWorkingContextRef.current ?? {
          drawings: cloneDrawings(baseDocument.working.drawings),
          replay,
          timeframe: baseDocument.working.timeframe,
        };
        // A decision capture may commit its focused Text synchronously. The
        // generation after that capture is the completion barrier; edits made
        // while switching to the global chart must reject the formal save so
        // the image and structured evidence cannot come from different drafts.
        let completionGeneration = draftGenerationRef.current;
        if (completionDecisionId) {
          await capture();
          if (!isCurrentEpisode()) return;
          completionGeneration = draftGenerationRef.current;
          const stageGraph: WorkingGraph = {
            drawings: cloneDrawings(drawingHistoryRef.current.present),
            replay,
            timeframe,
          };
          const stageContext = persistedEditingContext("decision", completionDecisionId, stageGraph);
          completionDocument = {
            ...baseDocument,
            working: {
              ...baseDocument.working,
              selectedDecisionId: completionDecisionId,
              editingContext: stageContext,
              decisionDrafts: upsertDecisionDraft(baseDocument.working.decisionDrafts, stageContext),
            },
          };
          stageWorkingContextsRef.current.set(completionDecisionId, stageGraph);
        }
        // Completion always reveals full history on the global timeframe.
        const globalCandles = timeframeCandles(savedGlobalGraph.timeframe, { importedTimelineCandles, candlesByTimeframe });
        const currentViewport = timeframe === savedGlobalGraph.timeframe ? chartHandleRef.current?.getViewport() : undefined;
        const globalGraph = completionGraph(savedGlobalGraph, globalCandles, currentExecutions, currentViewport);
        globalWorkingContextRef.current = globalGraph;
        activeContextModeRef.current = "global";
        const globalHistory = createDrawingHistory(globalGraph.drawings);
        drawingHistoryRef.current = globalHistory;
        completionDocument = postReviewDocument(completionDocument, globalGraph, cloneDrawings(globalGraph.drawings));
        // Sidebar edits made during capture belong to the live draft only.
        const currentDraft = draftRef.current;
        const liveGlobalDocument = generationAtStart !== draftGenerationRef.current && currentDraft?.episodeId === episode.id
          ? postReviewDocument(currentDraft, globalGraph, completionDocument.working.drawings)
          : completionDocument;
        draftRef.current = liveGlobalDocument;
        flushSync(() => {
          setDrawingHistory(globalHistory);
          setSelectedDecisionId("global");
          setTimeframe(globalGraph.timeframe);
          setReplay(globalGraph.replay);
          setDocument(liveGlobalDocument);
        });
        if (globalGraph.viewport) {
          pendingViewportRestoreRef.current = globalGraph.viewport;
          chartHandleRef.current?.restoreViewport(globalGraph.viewport);
        } else {
          // A different period has no safe logical-range mapping. Clear any
          // older pending restore before fitting the newly revealed data.
          pendingViewportRestoreRef.current = null;
        }
        await chartHandleRef.current?.flush();
        if (!globalGraph.viewport) {
          chartHandleRef.current?.fitAll();
        }
        if (!isCurrentEpisode()) return;
        const captureContext = globalWorkingContextRef.current ?? globalGraph;
        if (draftGenerationRef.current !== completionGeneration) {
          throw new Error("截图期间内容已修改，未留存或完成，请重试。");
        }
        const captureResult = await capture();
        if (!isCurrentEpisode()) return;
        if (!await confirmCaptureWarnings(captureResult.warnings)) {
          setError("截图文字可能被裁切；已取消完成，请调整视野后重试。");
          return;
        }
        // ReplayChart may commit a focused Text editor while capture is in
        // flight. Read the synchronously updated drawing ref and carry that
        // same working graph into both the global snapshot and final payload.
        const capturedGraph: WorkingGraph = {
          drawings: cloneDrawings(drawingHistoryRef.current.present),
          replay: captureContext.replay,
          timeframe: captureContext.timeframe,
          // The chart capture is the authoritative post-flush viewport. This
          // keeps retained metadata aligned with the pixels after fitAll and
          // avoids carrying a logical range across timeframe changes.
          viewport: captureResult.viewport,
        };
        globalWorkingContextRef.current = capturedGraph;
        const completed = completeCapturedDocument(
          completionDocument, capturedGraph, captureResult, episode,
        );
        if (initialPlanChanged(draftRef.current, baseDocument, completed)) {
          setError("截图期间计划已修改，未完成保存，请重试。");
          return;
        }
        setSaving(true);
        const freezingInitialPlan = freezesInitialPlan(baseDocument, completed);
        if (freezingInitialPlan) {
          initialPlanFreezeEpisodeRef.current = episode.id;
          setInitialPlanFreezeEpisode(episode.id);
        }
        let saved: RecallDocument;
        try {
          saved = await repository.save(completed, { expectedRevision: completionDocument.revision, finalize: true });
        } finally {
          if (freezingInitialPlan && initialPlanFreezeEpisodeRef.current === episode.id) {
            initialPlanFreezeEpisodeRef.current = null;
            setInitialPlanFreezeEpisode(null);
          }
        }
        acceptedQueuedSavesRef.current.set(saved.episodeId, { document: saved, generation: generationAtStart });
        onSaved?.(saved);
        onFormalCompletion?.(saved);
        if (!isCurrentEpisode()) return;
        // Keep the in-flight editor usable while capture/finalization is
        // pending. Once the server accepts the formal candidate, the local
        // phase follows the persisted post-review working state as well.
        setPhase(saved.working.phase ?? "post-review");
        setFormalBaseline(saved.lastCompleted ?? saved);
        acknowledgeSave(saved, generationAtStart);
        setConflict(false);
        setError(null);
      });
      saveQueueRef.current = completionTask.then(() => undefined, () => undefined);
      await completionTask;
    } catch (completeError) {
      if (!isCurrentEpisode()) return;
      if (isConflict(completeError)) {
        saveBlockedRef.current = true;
        setConflict(true);
      } else setError(completeError instanceof Error ? completeError.message : "完成回合保存失败");
    } finally {
      if (isCurrentEpisode()) setSaving(false);
    }
  }, [
    acceptedQueuedSavesRef, acknowledgeSave, activeContextModeRef, candlesByTimeframe,
    capture, chartHandleRef, completionBase,
    confirmCaptureWarnings, currentExecutions, document, draftGenerationRef, draftRef,
    drawingHistoryRef, editingSnapshotId, episode, episodeRef, globalWorkingContextRef,
    historyMode, importedTimelineCandles, initialPlanFreezeEpisodeRef, missing,
    onFormalCompletion, onSaved, pendingViewportRestoreRef, replay, repository,
    saveBlockedRef, saveQueueRef, selectedDecisionId, setConflict, setDocument,
    setDrawingHistory, setError, setFormalBaseline, setInitialPlanFreezeEpisode,
    setPhase, setReplay, setSaving, setSelectedDecisionId, setTimeframe,
    stageWorkingContextsRef, timeframe,
  ]);

  return { complete };
}
