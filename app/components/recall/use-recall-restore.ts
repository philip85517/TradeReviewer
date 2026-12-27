import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import { createDrawingHistory, type DrawingHistory } from "../../lib/chart/drawing-commands";
import type { NormalizedDrawing } from "../../lib/chart/drawings";
import type { Candle, Timeframe } from "../../lib/market/types";
import { reconcileRecallDocument } from "../../lib/recall/document";
import type { RecallDocument, RecallPhase, RecallPlanInput } from "../../lib/recall/types";
import type { RecallReplayCursor } from "../../lib/replay/recall-replay";
import type { TradeEpisode, TradeExecution } from "../../lib/trades/types";
import { resolveEpisodeDraft, restoreEpisodeGraphs } from "./recall-episode";
import { mapCursorToTimeframe, marketRevealCursor, timeframeCandles, type WorkingGraph } from "./recall-working-graph";
import type { RecallRepository, RecallWorkspaceProps } from "./recall-workspace-types";
import type { RecallPersistence } from "./use-recall-persistence";
import type { SnapshotEditBackup } from "./use-recall-snapshot-edit";
import { canRestoreWorkingViewport, type RecallViewport } from "./use-recall-viewport";

type RestoreOptions = Pick<RecallWorkspaceProps, "importedTimelineCandles" | "candlesByTimeframe" | "timeframeAvailability">
  & Pick<RecallPersistence, "setSaving" | "draftRef" | "setDocument" | "markDirty" | "installDraft">
  & Pick<RecallViewport, "pendingViewportGraphRef" | "timeframeViewsRef" | "queuedViewportRestoreRef"
    | "globalWorkingContextRef" | "stageWorkingContextsRef" | "activeContextModeRef"
    | "requestReveal" | "restoreQueuedViewport">
  & {
    replay: RecallReplayCursor | null;
    timeframe: Timeframe;
    editingSnapshotId: string | null;
    fallbackTimeframe: Timeframe;
    currentExecutions: TradeExecution[];
    initialDrawings: NormalizedDrawing[];
    repository: RecallRepository;
    revealLoadRef: RefObject<object | null>;
    historyReplayBackupRef: RefObject<RecallReplayCursor | null>;
    historyBackupTimeframeRef: RefObject<Timeframe>;
    snapshotEditBackupRef: RefObject<SnapshotEditBackup | null>;
    drawingHistoryRef: RefObject<DrawingHistory>;
    setPhase: (phase: RecallPhase) => void;
    setTimeframe: (timeframe: Timeframe) => void;
    setSelectedDecisionId: (id: string | null) => void;
    setDrawingHistory: (history: DrawingHistory) => void;
    setReplay: (replay: RecallReplayCursor) => void;
    setPlaying: (playing: boolean) => void;
    setLoading: (loading: boolean) => void;
    setPhaseResolutionNotice: (notice: string | null) => void;
    setError: (message: string | null) => void;
    setPlanEdits: (edits: Record<string, { input: RecallPlanInput; error: string | null }>) => void;
    setHistoryMode: (enabled: boolean) => void;
    setEditingSnapshotId: (id: string | null) => void;
    setSnapshotCandles: (candles: Candle[] | null) => void;
    setSelectedDecisionIds: (ids: string[]) => void;
  };

export function useRecallRestore({
  replay, timeframe, editingSnapshotId, importedTimelineCandles, candlesByTimeframe, timeframeAvailability,
  fallbackTimeframe, currentExecutions, initialDrawings, repository, draftRef, revealLoadRef,
  historyReplayBackupRef, historyBackupTimeframeRef, snapshotEditBackupRef, pendingViewportGraphRef,
  timeframeViewsRef, queuedViewportRestoreRef, globalWorkingContextRef, stageWorkingContextsRef,
  activeContextModeRef, drawingHistoryRef, setDocument, setPhase, setTimeframe, setSelectedDecisionId,
  setDrawingHistory, setReplay, setPlaying, setLoading, setSaving, setPhaseResolutionNotice, setError, setPlanEdits,
  setHistoryMode, setEditingSnapshotId, setSnapshotCandles, setSelectedDecisionIds,
  markDirty, installDraft, requestReveal, restoreQueuedViewport,
}: RestoreOptions) {
  const pendingReloadRef = useRef<{
    episodeId: string;
    request: ReturnType<RecallRepository["load"]>;
  } | null>(null);
  const restoredExecutionsRef = useRef<{ episodeId: string; executions: TradeExecution[] } | null>(null);
  // The parent keeps a legacy timeline projection in sync with its own
  // timeframe state. That projection changes identity when Recall switches
  // timeframe, but it is not an episode-load boundary. Keep the latest
  // fallback available to explicit restores without making the load callback
  // churn and re-reading the old draft after a user change.
  const importedTimelineCandlesRef = useRef(importedTimelineCandles);
  const liveMarketViewRef = useRef({ replay, timeframe, editingSnapshotId });

  useLayoutEffect(() => {
    importedTimelineCandlesRef.current = importedTimelineCandles;
    liveMarketViewRef.current = { replay, timeframe, editingSnapshotId };
  }, [editingSnapshotId, importedTimelineCandles, replay, timeframe]);

  const restoreWorkingFromDocument = useCallback((nextDocument: RecallDocument, preferredTimeframe?: Timeframe, emitRevealRequest = true) => {
    pendingViewportGraphRef.current = null;
    timeframeViewsRef.current = null;
    queuedViewportRestoreRef.current = null;
    const {
      globalGraph, stageGraphs, activeGraph, activeDecisionId, activeContextMode, restoredPhase,
    } = restoreEpisodeGraphs({
      document: nextDocument,
      preferredTimeframe,
      timeframeAvailability,
      fallbackTimeframe,
      importedTimelineCandles: importedTimelineCandlesRef.current,
      candlesByTimeframe,
      currentExecutions,
    });
    globalWorkingContextRef.current = globalGraph;
    stageWorkingContextsRef.current = stageGraphs;
    activeContextModeRef.current = activeContextMode;
    setPhase(restoredPhase);
    setTimeframe(activeGraph.timeframe);
    setSelectedDecisionId(activeDecisionId);
    const nextHistory = createDrawingHistory(activeGraph.drawings);
    drawingHistoryRef.current = nextHistory;
    setDrawingHistory(nextHistory);
    setReplay(activeGraph.replay);
    const revealTime = emitRevealRequest ? marketRevealCursor(activeGraph.replay) : undefined;
    if (emitRevealRequest) requestReveal(revealTime);
    if (activeGraph.viewport) {
      queuedViewportRestoreRef.current = {
        viewport: activeGraph.viewport,
        restoreWorking: Boolean(revealTime) && canRestoreWorkingViewport(restoredPhase, activeGraph.replay),
      };
      restoreQueuedViewport();
    }
  }, [
    activeContextModeRef, candlesByTimeframe, currentExecutions, drawingHistoryRef, fallbackTimeframe,
    globalWorkingContextRef, pendingViewportGraphRef, queuedViewportRestoreRef, requestReveal,
    restoreQueuedViewport, setDrawingHistory, setPhase, setReplay, setSelectedDecisionId, setTimeframe,
    stageWorkingContextsRef, timeframeAvailability, timeframeViewsRef,
  ]);

  const loadEpisode = useCallback(async (episodeToLoad: TradeEpisode, cancelled: () => boolean, reason: "select" | "refresh" | "reload" = "reload") => {
    revealLoadRef.current = null;
    // A confirmed discard takes precedence over incoming quotes. Reuse the
    // read, but let the latest market inputs restore its graph and cursors.
    const pending = pendingReloadRef.current;
    const reload = reason === "refresh" && pending?.episodeId === episodeToLoad.id ? pending : null;
    pendingReloadRef.current = reload;
    const currentDraft = reason === "refresh" && !reload && draftRef.current?.episodeId === episodeToLoad.id
      ? draftRef.current
      : null;
    const liveView = liveMarketViewRef.current;
    if (currentDraft && restoredExecutionsRef.current?.episodeId === episodeToLoad.id &&
        restoredExecutionsRef.current.executions === episodeToLoad.executions &&
        timeframeAvailability[liveView.timeframe].enabled && liveView.replay) {
      const mapReplay = (value: RecallReplayCursor, targetTimeframe: Timeframe) =>
        mapCursorToTimeframe(value, episodeToLoad.executions, timeframeCandles(targetTimeframe, {
          importedTimelineCandles: importedTimelineCandlesRef.current, candlesByTimeframe,
        }));
      const mapGraph = (graph: WorkingGraph): WorkingGraph => ({ ...graph, replay: mapReplay(graph.replay, graph.timeframe) });
      if (!liveView.editingSnapshotId) setReplay(mapReplay(liveView.replay, liveView.timeframe));
      if (historyReplayBackupRef.current) historyReplayBackupRef.current = mapReplay(historyReplayBackupRef.current, historyBackupTimeframeRef.current);
      if (snapshotEditBackupRef.current) snapshotEditBackupRef.current = { ...snapshotEditBackupRef.current, replay: mapReplay(snapshotEditBackupRef.current.replay, snapshotEditBackupRef.current.timeframe) };
      if (globalWorkingContextRef.current) globalWorkingContextRef.current = mapGraph(globalWorkingContextRef.current);
      for (const [id, graph] of stageWorkingContextsRef.current) stageWorkingContextsRef.current.set(id, mapGraph(graph));
      return;
    }
    if (currentDraft) {
      // Market hydration changes the restoration inputs without changing the
      // selected episode. Keep its mounted controls and newest local edits;
      // a storage reread here can replace a draft whose save is still queued.
      const reconciliation = reconcileRecallDocument(currentDraft, episodeToLoad);
      setLoading(false);
      draftRef.current = reconciliation.document;
      setDocument(reconciliation.document);
      if (reconciliation.addedExecutionIds.length || reconciliation.removedExecutionIds.length) markDirty();
      setHistoryMode(false);
      historyReplayBackupRef.current = null;
      setEditingSnapshotId(null);
      setSnapshotCandles(null);
      setSelectedDecisionIds([]);
      restoreWorkingFromDocument(reconciliation.document, undefined, false);
      restoredExecutionsRef.current = { episodeId: episodeToLoad.id, executions: episodeToLoad.executions };
      return;
    }
    restoredExecutionsRef.current = null;
    const revealLoad = {};
    revealLoadRef.current = revealLoad;
    // Explicit reloads and automatic hydration may overlap. Only the
    // latest request owns the installed draft, the error and the spinner.
    const isCurrent = () => !cancelled() && revealLoadRef.current === revealLoad;
    setPlaying(false);
    setLoading(true);
    setSaving(false);
    setPhaseResolutionNotice(null);
    setError(null);
    try {
      const request = reload?.request ?? repository.load(episodeToLoad.id);
      if (reason === "reload") pendingReloadRef.current = { episodeId: episodeToLoad.id, request };
      const loaded = await request;
      if (!isCurrent()) return;
      // A missing server record cannot replace a local draft during conflict recovery.
      if (!loaded && (reason === "reload" || reload) && draftRef.current?.episodeId === episodeToLoad.id) {
        throw new Error("未找到此回合的保存记录，已保留本地内容。");
      }
      const { document: nextDocument, migratedDraft } = resolveEpisodeDraft(loaded, episodeToLoad, initialDrawings);
      if (!isCurrent()) return;
      // A repository reload is an explicit discard boundary for field-level
      // overlays. Market-data hydration takes the currentDraft branch above
      // and intentionally keeps those overlays/local inputs intact.
      setPlanEdits({});
      installDraft(nextDocument, migratedDraft);
      setHistoryMode(false);
      historyReplayBackupRef.current = null;
      setEditingSnapshotId(null);
      setSnapshotCandles(null);
      setSelectedDecisionIds([]);
      restoreWorkingFromDocument(nextDocument);
      restoredExecutionsRef.current = { episodeId: episodeToLoad.id, executions: episodeToLoad.executions };
    } catch (loadError) {
      if (!isCurrent()) return;
      const reason = loadError instanceof Error ? loadError.message : "";
      if (reason.startsWith("exitEvaluation.comparedPlanVersionId:")) {
        setError("退出评价引用的计划版本无效。为保护原记录，草稿未打开。请核对计划版本后重试。");
      } else if (reason.startsWith("exitEvaluation.comparedTargetId:")) {
        setError("退出评价引用的目标与计划版本不匹配。为保护原记录，草稿未打开。请核对目标后重试。");
      } else {
        setError(/[一-龥]/.test(reason) ? reason : "暂时无法读取复盘草稿，请重试或返回交易库。");
      }
    } finally {
      if (isCurrent()) {
        pendingReloadRef.current = null;
        revealLoadRef.current = null;
        setLoading(false);
      }
    }
  }, [
    candlesByTimeframe, draftRef, globalWorkingContextRef, historyBackupTimeframeRef,
    historyReplayBackupRef, initialDrawings, installDraft, markDirty, repository,
    restoreWorkingFromDocument, revealLoadRef, setDocument, setEditingSnapshotId, setError, setHistoryMode,
    setLoading, setPhaseResolutionNotice, setPlanEdits, setPlaying, setSaving, setSelectedDecisionIds,
    setSnapshotCandles, setReplay, snapshotEditBackupRef, stageWorkingContextsRef, timeframeAvailability,
  ]);

  return { restoreWorkingFromDocument, loadEpisode };
}
