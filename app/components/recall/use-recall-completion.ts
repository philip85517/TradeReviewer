import { useCallback, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { flushSync } from "react-dom";
import { createDrawingHistory, type DrawingHistory } from "../../lib/chart/drawing-commands";
import type { Candle, Timeframe } from "../../lib/market/types";
import { RecallRepositoryError } from "../../lib/recall/repository";
import { reconcileCompletion } from "./recall-completion-reconcile";
import { isConflict } from "./recall-draft";
import {
  completeCapturedDocument,
  completionGraph,
  freezesInitialPlan,
  initialPlanChanged,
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
  | "installationRef"
  | "installationId"
  | "setFormalBaseline"
  | "setSaving"
  | "setConflict"
  | "completionBase"
  | "acknowledgeSave"
>;

type CompletionSetError = Dispatch<SetStateAction<string | typeof missingSnapshots | null>>;

export type RecallCompletionStatus = "idle" | "preparing" | "saving" | "failed" | "conflict"
  | "checking" | "unconfirmed" | "retryable" | "edited";

type CompletionCandidate = {
  completed: RecallDocument;
  generation: number;
  installation: number;
  graph: WorkingGraph;
  fit: boolean;
  freezePlan: boolean;
};

export type CompletionAction = "check" | "retry";

type RecallCompletionState = {
  episodeId: string;
  status: RecallCompletionStatus;
  installationId: number;
};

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
    installationRef,
    installationId,
    setFormalBaseline,
    setSaving,
    setConflict,
    completionBase,
    acknowledgeSave,
  } = persistence;
  // Keep the round identity alongside the status. On a round change, render
  // immediately derives idle for the new round without an effect that briefly
  // exposes the prior round's progress.
  const [completionState, setCompletionState] = useState<RecallCompletionState>({
    episodeId: episode.id,
    status: "idle",
    installationId,
  });
  const completionStatus = completionState.episodeId !== episode.id
    || completionState.installationId !== installationId
    ? "idle"
    : completionState.status;
  const setCompletionStatus = useCallback((status: RecallCompletionStatus) => {
    setCompletionState({
      episodeId: episode.id,
      status,
      installationId,
    });
  }, [installationId, episode.id]);
  const clearInFlightCompletionStatus = useCallback((episodeId: string) => {
    setCompletionState(previous => previous.episodeId === episodeId
      && (previous.status === "preparing" || previous.status === "saving" || previous.status === "checking")
      ? { ...previous, status: "idle" }
      : previous);
  }, []);
  // Completion is a business command, so disabling the button after the
  // render is too late. Reserve each round synchronously before entering the
  // shared save queue; a failed task removes its own reservation and can be
  // retried without affecting another round.
  const completionReservationsRef = useRef(new Map<string, object>());
  const pendingRef = useRef<CompletionCandidate | null>(null);
  const complete = useCallback(async (action?: CompletionAction) => {
    if (!document || !replay || completionReservationsRef.current.has(episode.id)) return;
    const installation = installationRef.current;
    if (installation !== installationId) return;
    const pending = pendingRef.current?.installation === installation
      && pendingRef.current.completed.episodeId === episode.id ? pendingRef.current : null;
    if (action) {
      if (!pending || (action === "retry" && completionStatus !== "retryable")) return;
    } else {
      if (pending) return;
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
        setError("请在状态行打开「成交变更待核对」，处理后再完成。");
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
      if (saveBlockedRef.current) {
        setConflict(true);
        setCompletionStatus("conflict");
        setError("当前复盘写入已阻断，请先重新载入或重试保存后再完成。");
        return;
      }
    }

    const reservation = {};
    const queuedEpisodeId = episode.id;
    const queuedGeneration = draftGenerationRef.current;
    completionReservationsRef.current.set(queuedEpisodeId, reservation);
    setCompletionStatus(action === "check" ? "checking" : action ? "saving" : "preparing");
    const isCurrentEpisode = () => episodeRef.current.id === episode.id && installationRef.current === installation;
    let completionTask: Promise<void>;
    try {
      // Reserve the queue before capture: a debounce can fire while the chart
      // flushes its editor or renders, and must not race finalization's CAS.
      completionTask = saveQueueRef.current.then(async () => {
        if (!isCurrentEpisode()) return;
        if (!pending && saveBlockedRef.current) {
          setCompletionStatus("idle");
          return;
        }
        const prepare = async (): Promise<CompletionCandidate | null> => {
          const checkGeneration = (generation: number) => {
            if (draftGenerationRef.current !== generation) {
              throw new Error("截图期间内容已修改，未留存或完成，请重试。");
            }
          };
          checkGeneration(queuedGeneration);
          const base = completionBase(episode.id, document);
          const decision = activeContextModeRef.current === "decision"
            && selectedDecisionId && selectedDecisionId !== "global" ? selectedDecisionId : null;
          // Commit any focused chart Text in its original owner and validate the
          // current inputs. Its visible image must never become the global PNG.
          await capture();
          if (!isCurrentEpisode()) return null;
          const generation = draftGenerationRef.current;
          const drawings = cloneDrawings(drawingHistoryRef.current.present);
          let source = base;
          if (decision) {
            const stage = { drawings, replay, timeframe };
            const editingContext = persistedEditingContext("decision", decision, stage);
            source = { ...base, working: {
              ...base.working, selectedDecisionId: decision, editingContext,
              decisionDrafts: upsertDecisionDraft(base.working.decisionDrafts, editingContext),
            } };
            stageWorkingContextsRef.current.set(decision, stage);
          }
          const global = globalWorkingContextRef.current ?? {
            drawings: base.working.drawings, replay, timeframe: base.working.timeframe,
          };
          const chart = chartHandleRef.current;
          if (!chart?.captureGlobal) throw new Error("独立复盘图尚未就绪，请稍后重试。");
          await chart.flush();
          if (!isCurrentEpisode()) return null;
          checkGeneration(generation);
          const graph = completionGraph(
            { ...global, drawings: decision ? cloneDrawings(global.drawings) : drawings },
            timeframeCandles(global.timeframe, { importedTimelineCandles, candlesByTimeframe }),
            currentExecutions, timeframe === global.timeframe ? chart.getViewport() : undefined,
          );
          const image = await chart.captureGlobal(graph);
          if (!isCurrentEpisode()) return null;
          checkGeneration(generation);
          if (!image.imageDataUrl.startsWith("data:image/")) throw new Error("图表截图无效，未创建快照");
          if (!await confirmCaptureWarnings(image.warnings)) {
            throw new Error("截图文字可能被裁切；已取消完成，请调整视野后重试。");
          }
          if (!isCurrentEpisode()) return null;
          checkGeneration(generation);
          const captured = { ...graph, viewport: image.viewport };
          const completed = completeCapturedDocument(source, captured, image, episode);
          if (initialPlanChanged(draftRef.current, base, completed)) {
            throw new Error("截图期间计划已修改，未完成保存，请重试。");
          }
          return { completed, graph: captured, generation, installation, fit: !graph.viewport,
            freezePlan: Boolean(freezesInitialPlan(base, completed)) };
        };

        const candidate = pending ?? await prepare();
        if (!candidate || !isCurrentEpisode()) return;
        const { completed, graph, generation, freezePlan } = candidate;
        setError(null);
        setSaving(true);
        let saved: RecallDocument | undefined;
        if (action !== "check") {
          setCompletionStatus("saving");
          if (freezePlan) {
            initialPlanFreezeEpisodeRef.current = episode.id;
            setInitialPlanFreezeEpisode(episode.id);
          }
          try {
            saved = await repository.save(completed, { expectedRevision: completed.revision, finalize: true });
          } catch (error) {
            // A definitive client rejection cannot have committed. A retry can
            // conflict with the original request, so verify that case by GET.
            if (error instanceof RecallRepositoryError && error.status >= 400 && error.status < 500
              && error.status !== 408 && !(pending && isConflict(error))) throw error;
          } finally {
            if (freezePlan && initialPlanFreezeEpisodeRef.current === episode.id) {
              initialPlanFreezeEpisodeRef.current = null;
              setInitialPlanFreezeEpisode(null);
            }
          }
        }
        if (!isCurrentEpisode()) return;
        if (!saved) {
          // Block debounced and leave-triggered writes before releasing the queue.
          // Even a stale read is not proof that the original PUT was rejected.
          pendingRef.current = candidate;
          saveBlockedRef.current = true;
          setCompletionStatus("checking");
          const result = await reconcileCompletion(repository, completed, completed.revision);
          if (!isCurrentEpisode()) return;
          if (result.kind !== "confirmed") {
            if (result.kind === "conflict") {
              pendingRef.current = null;
              setConflict(true);
              setCompletionStatus("conflict");
            } else {
              setCompletionStatus(result.kind === "unchanged" ? "retryable" : "unconfirmed");
            }
            return;
          }
          saved = result.document;
        }
        pendingRef.current = null;
        saveBlockedRef.current = false;
        acceptedQueuedSavesRef.current.set(saved.episodeId, { document: saved, generation });
        const edited = generation !== draftGenerationRef.current;
        // Commit the disclosure boundary, cursors and graph in one render. A
        // newer draft instead keeps its own graph and receives only save stamps.
        flushSync(() => {
          if (!edited) {
            globalWorkingContextRef.current = graph;
            activeContextModeRef.current = "global";
            const history = createDrawingHistory(graph.drawings);
            drawingHistoryRef.current = history;
            pendingViewportRestoreRef.current = graph.viewport ?? null;
            setDrawingHistory(history);
            setSelectedDecisionId("global");
            setTimeframe(graph.timeframe);
            setReplay(graph.replay);
            setPhase(saved.working.phase ?? "post-review");
          }
          setFormalBaseline(saved.lastCompleted ?? saved);
          acknowledgeSave(saved, generation);
          setConflict(false);
          setError(null);
          setCompletionStatus(edited ? "edited" : "idle");
        });
        if (!edited) {
          if (candidate.fit) chartHandleRef.current?.fitAll();
          else if (graph.viewport) chartHandleRef.current?.restoreViewport(graph.viewport);
        }
        onSaved?.(saved);
        onFormalCompletion?.(saved);
      });
      saveQueueRef.current = completionTask.then(() => undefined, () => undefined);
      await completionTask;
    } catch (completeError) {
      if (!isCurrentEpisode()) return;
      if (isConflict(completeError)) {
        pendingRef.current = null;
        saveBlockedRef.current = true;
        setConflict(true);
        setError(null);
        setCompletionStatus("conflict");
      } else {
        if (pending) {
          pendingRef.current = null;
          saveBlockedRef.current = false;
        }
        setError(completeError instanceof Error ? completeError.message : "完成回合保存失败");
      }
      if (!isConflict(completeError)) setCompletionStatus("failed");
    } finally {
      if (completionReservationsRef.current.get(queuedEpisodeId) === reservation) {
        completionReservationsRef.current.delete(queuedEpisodeId);
      }
      // If the user switched away while this task was pending, clear only the
      // stale round's in-flight label. Never overwrite a newer round's state.
      clearInFlightCompletionStatus(queuedEpisodeId);
      if (isCurrentEpisode()) setSaving(false);
    }
  }, [
    acceptedQueuedSavesRef, acknowledgeSave, activeContextModeRef, candlesByTimeframe,
    capture, chartHandleRef, completionBase,
    confirmCaptureWarnings, currentExecutions, document, draftGenerationRef, draftRef,
    drawingHistoryRef, editingSnapshotId, episode, episodeRef, globalWorkingContextRef,
    historyMode, importedTimelineCandles, initialPlanFreezeEpisodeRef, missing,
    onFormalCompletion, onSaved, pendingViewportRestoreRef, replay, repository,
    saveBlockedRef, saveQueueRef, selectedDecisionId, setCompletionStatus, setConflict, installationRef, installationId, completionStatus,
    setDrawingHistory, setError, setFormalBaseline, setInitialPlanFreezeEpisode,
    setPhase, setReplay, setSaving, setSelectedDecisionId, setTimeframe,
    stageWorkingContextsRef, timeframe, clearInFlightCompletionStatus,
  ]);

  return { complete, completionStatus };
}
