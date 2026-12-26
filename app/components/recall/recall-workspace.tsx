"use client";

import type { RecallChartHandle, RecallWorkspaceProps } from "./recall-workspace-types";
import { RevealedExecutionIds } from "./recall-data-check-action";
import { MarketReadNotice, missingSnapshotNotice } from "./recall-notices";
import { useRecallConfirmation } from "./use-recall-confirmation";
import { useRecallPhase } from "./use-recall-phase";
import { useRecallPlayback } from "./use-recall-playback";
import { useRecallRestore } from "./use-recall-restore";
import { useRecallViewport } from "./use-recall-viewport";
import { useRecallWorkingGraph } from "./use-recall-working-graph";
import { useRecallPlan } from "./use-recall-plan";
import { useRecallDrawings } from "./use-recall-drawings";
import { useRecallEvidence, useRecallPosition } from "./use-recall-position";
import { useRecallReplaySource } from "./use-recall-replay-source";
import { useRecallPersistence } from "./use-recall-persistence";
import { useRecallSnapshotCapture } from "./use-recall-snapshot-capture";
import { useRecallSnapshotList } from "./use-recall-snapshot-list";
import { useRecallShortcuts } from "./use-recall-shortcuts";
import { useRecallSnapshotEdit, type SnapshotEditBackup } from "./use-recall-snapshot-edit";
import { missingSnapshots, useRecallCompletion } from "./use-recall-completion";
import { useRecallSession } from "./use-recall-session";
import { CircleAlert, ClipboardPenLine, History, X } from "lucide-react";
import { RecallHeader } from "./recall-header";
import { useRecallSplit } from "./use-recall-split";
import { RecallDecisionSidebar } from "./recall-decision-sidebar";
import { RecallStagePanels } from "./recall-stage-panels";
import { RecallReplayFooter } from "./recall-replay-footer";
import { formatMarketCursor, formatMarketCursorShort, money } from "./recall-format";
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type ComponentProps, type ReactElement,
} from "react";

import {
  createDrawingHistory, type DrawingHistory,
} from "../../lib/chart/drawing-commands";
import type { DrawingTool, NormalizedDrawing } from "../../lib/chart/drawings";
import { type Candle, type Timeframe } from "../../lib/market/types";
import { executionHasExactTime } from "../../lib/import/statement-evidence";
import {
  mergeRecallDecisions, missingDecisionIds, resolveRecallReconciliation, resolveRecallPhaseContext,
  splitRecallDecision, updateRecallSnapshot,
} from "../../lib/recall/document";
import { createRecallRepository } from "../../lib/recall/repository";
import type {
  RecallDecision, RecallPhase, RecallPlanInput, RecallSnapshot, RecallSplitGroup,
} from "../../lib/recall/types";
import {
  recallExecutionKnowledgeAt, NO_REVEALED_EXECUTIONS, type RecallReplayCursor,
} from "../../lib/replay/recall-replay";
import type { TradeEpisode } from "../../lib/trades/types";
import type { ChartToolbar } from "../chart/chart-toolbar";
import { DrawingLayersPanel } from "../chart/drawing-layers-panel";
import { DrawingToolbar } from "../chart/drawing-toolbar";
import { ReplayChart } from "../chart/replay-chart";
import { useFullscreen } from "../chart/use-fullscreen";
import { RecallExportDialog } from "../recall-export";
import { RecallIsolatedCapture, type RecallIsolatedCaptureHandle } from "./recall-isolated-capture";
import type { WorkingGraph } from "./recall-working-graph";

import { useEvidenceSummary } from "./use-evidence-summary";
import { useModalFocus } from "../import/use-modal-focus";

import { createSqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import {
  type RecallPanelState, type RecallPanelAction, transitionRecallPanelState,
} from "./recall-panel-state";
import { touchRecallDraft, formalContentKey } from "./recall-draft";
import {
  firstEnabledTimeframe, decisionForExecution, firstDecisionInExecutionOrder, replayMarketCursor,
} from "./recall-working-graph";
import "./recall.css";
import "./recall-save-feedback.css";

export type {
  RecallChartHandle, RecallConfirmRequest, RecallLeaveDestination, RecallLeaveGuard,
  RecallRepository, RecallWorkspaceProps,
} from "./recall-workspace-types";
export { type RecallPanelState, type RecallPanelAction, transitionRecallPanelState } from "./recall-panel-state";
export { reconcileRecallSaveResponse } from "./recall-draft";

const defaultEvidenceClient = createSqliteHttpClient();
const defaultEvidenceReload = () => {};

const defaultRecallRepository = createRecallRepository();
const EMPTY_DRAWINGS: NormalizedDrawing[] = [];
const EMPTY_CANDLES_BY_TIMEFRAME: Partial<Record<Timeframe, Candle[]>> = {};
const EMPTY_DATA_DETAILS: ComponentProps<typeof ChartToolbar>["dataDetails"] = [];

/**
 * Recall's actual imported-trade workspace. It owns only review state; the
 * parent continues to own ingestion, market-data loading and episode facts.
 */
export function RecallWorkspace({
  episode,
  evidencePublication,
  evidenceClient = defaultEvidenceClient,
  reloadEvidence = defaultEvidenceReload,
  episodes,
  episodeNumbers,
  instrument,
  instruments,
  timeframeAvailability,
  importedTimelineCandles,
  candlesByTimeframe = EMPTY_CANDLES_BY_TIMEFRAME,
  marketReadIssues,
  onRetryMarketRead,
  settings,
  chartSettingsError,
  initialDrawings = EMPTY_DRAWINGS,
  dataDetails = EMPTY_DATA_DETAILS,
  repository = defaultRecallRepository,
  onEpisodeChange,
  onInstrumentChange,
  onTimeframeChange,
  onSettingsChange,
  onRefreshMarketData,
  onLeaveGuardChange,
  reviewStateSave,
  onFullDataRevealHandlerChange,
  onSaved,
  onFormalCompletion,
  focused,
  fullscreenTarget,
  onTradeSummaryEpisodeChange,
  onFocusedChange,
  onExport,
  showHoldingAccount,
  headerActions,
}: RecallWorkspaceProps) {
  const evidenceSummary = useEvidenceSummary(evidencePublication, episode, evidenceClient, reloadEvidence);
  const fallbackTimeframe = firstEnabledTimeframe(timeframeAvailability, candlesByTimeframe);
  const viewport = useRecallViewport();
  const {
    chartHandleRef, chartActionReady, handleChartReady, requestReveal, revealRequest,
    globalWorkingContextRef, stageWorkingContextsRef, activeContextModeRef, pendingViewportRestoreRef,
  } = viewport;
  const isolatedCaptureRef = useRef<RecallIsolatedCaptureHandle | null>(null);
  const captureGlobal = useCallback((graph: WorkingGraph) => {
    const capture = isolatedCaptureRef.current?.capture;
    return capture
      ? capture(graph)
      : Promise.reject(new Error("图表尚未就绪，无法生成独立截图"));
  }, []);
  const getVisibleChartSize = useCallback(() => {
    try {
      const viewport = chartHandleRef.current?.getViewport();
      if (viewport && viewport.width > 0 && viewport.height > 0) {
        return { width: viewport.width, height: viewport.height };
      }
    } catch {
      // A mock or a late teardown may not expose a viewport yet. The isolated
      // chart keeps its production desktop fallback and fails safely later.
    }
    return undefined;
  }, [chartHandleRef]);
  const handleChartReadyWithGlobal = useCallback((handle: RecallChartHandle | null) => {
    if (!handle || handle.captureGlobal) {
      handleChartReady(handle);
      return;
    }
    handleChartReady({ ...handle, captureGlobal });
  }, [captureGlobal, handleChartReady]);
  const episodeRef = useRef(episode);
  const revealLoadRef = useRef<object | null>(null);
  const revealEpisodeRef = useRef(episode.id);
  const initialPlanFreezeEpisodeRef = useRef<string | null>(null);
  const [initialPlanFreezeEpisode, setInitialPlanFreezeEpisode] = useState<string | null>(null);
  const snapshotEditBackupRef = useRef<SnapshotEditBackup | null>(null);
  const historyReplayBackupRef = useRef<RecallReplayCursor | null>(null);
  const historyBackupTimeframeRef = useRef<Timeframe>(fallbackTimeframe);
  const [error, setError] = useState<string | typeof missingSnapshots | null>(null);
  const persistence = useRecallPersistence({ repository, episodeRef, setError, onSaved });
  const {
    document, setDocument, draftRef, formalBaseline, dirty, dirtyRef,
    saveBlockedRef, saving, setSaving, conflict, draftFailure, setDraftFailure,
    markDirty, installDraft, saveNow,
  } = persistence;
  const [replay, setReplay] = useState<RecallReplayCursor | null>(null);
  const [drawingHistory, setDrawingHistory] = useState<DrawingHistory>(() => createDrawingHistory());
  const drawingHistoryRef = useRef<DrawingHistory>(drawingHistory);
  const [timeframe, setTimeframe] = useState<Timeframe>(fallbackTimeframe);
  const [selectedDecisionId, setSelectedDecisionId] = useState<string | "global" | null>(null);
  const [selectedDecisionIds, setSelectedDecisionIds] = useState<string[]>([]);
  const [layersOpen, setLayersOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [leftNavOpen, setLeftNavOpen] = useState<boolean | null>(null);
  const [workspaceWidth, setWorkspaceWidth] = useState(() => typeof window === "undefined" ? 0 : window.innerWidth);
  const navToggleRef = useRef<HTMLButtonElement>(null);
  const [mobileRecordsOpen, setMobileRecordsOpen] = useState(false);
  const [activeTool, setActiveTool] = useState<DrawingTool>("cursor");
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [historyMode, setHistoryMode] = useState(false);
  const [panelState, setPanelState] = useState<RecallPanelState>(() => ({
    episodeId: episode.id,
    planOpen: true,
    moreOpen: false,
    rememberedPlanOpen: null,
  }));
  const { moreOpen } = panelState;
  // Focus temporarily hides the plan without losing its previous open state.
  const planOpen = panelState.planOpen && !focused;
  const [phase, setPhase] = useState<RecallPhase>("holding");
  const [playing, setPlaying] = useState(false);
  const [editingSnapshotId, setEditingSnapshotId] = useState<string | null>(null);
  useLayoutEffect(() => {
    revealEpisodeRef.current = episode.id;
  }, [episode.id]);
  const [snapshotEditDirty, setSnapshotEditDirty] = useState(false);
  const [snapshotCandles, setSnapshotCandles] = useState<Candle[] | null>(null);
  const { splitDrafts, setSplitDrafts, splitChanged, beginSplit } = useRecallSplit(episode.id, selectedDecisionId);
  const [phaseResolutionNotice, setPhaseResolutionNotice] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  // The existing horizontal chart/plan layout needs 1134 px plus the rail.
  const desktopPanels = workspaceWidth >= 1174;
  const singlePanel = desktopPanels && workspaceWidth < 1380;
  const navOpen = !focused && !(singlePanel && planOpen) &&
    (leftNavOpen ?? (desktopPanels ? !singlePanel : focused === undefined));
  const focusMode = !navOpen;

  useEffect(() => {
    draftRef.current = document;
    dirtyRef.current = dirty;
    drawingHistoryRef.current = drawingHistory;
  }, [dirtyRef, draftRef, document, dirty, drawingHistory]);

  useEffect(() => {
    episodeRef.current = episode;
  }, [episode]);

  const pendingPlanField = useRef<string | null>(null);
  const [selectedRevisionPlanId, setSelectedRevisionPlanId] = useState<string | undefined>();
  const [revisionInputError, setRevisionInputError] = useState<string | null>(null);
  const [evaluationInputError, setEvaluationInputError] = useState<string | null>(null);
  const [manualEvaluationInputError, setManualEvaluationInputError] = useState<string | null>(null);
  const [manualEvaluationValid, setManualEvaluationValid] = useState(true);
  const [revisionDragError, setRevisionDragError] = useState<string | null>(null);
  const [planEdits, setPlanEdits] = useState<Record<string, { input: RecallPlanInput; error: string | null }>>({});
  const planToggleRef = useRef<HTMLButtonElement>(null);
  const workspaceElementRef = useRef<HTMLElement>(null);
  const fullscreen = useFullscreen(fullscreenTarget ?? workspaceElementRef);
  const planHasError = Object.values(planEdits).some(edit => edit.error);
  const structuredInputError = revisionInputError || evaluationInputError || manualEvaluationInputError
    || (!manualEvaluationValid ? "人工标签尚未通过校验" : null);
  const localEditIssue = splitChanged ? "请先确认或取消决策拆分"
    : editingSnapshotId && snapshotEditDirty ? "请先处理当前快照的未提交编辑"
    : planHasError ? "请先修正计划输入"
    : structuredInputError ? "请先修正结构化记录" : null;
  const { openConfirm, confirmRoomLeave, dialog: confirmation } =
    useRecallConfirmation(loading, localEditIssue, setPlaying);
  const exportDialogRef = useModalFocus(() => setExportOpen(false), exportOpen);
  const recallPanelContentWidth = useCallback(() => {
    const chartAndPlan = workspaceElementRef.current?.querySelector<HTMLElement>(".recall-chart-and-plan");
    return chartAndPlan?.getBoundingClientRect().width ?? Number.POSITIVE_INFINITY;
  }, []);
  const updateRecallPanelState = useCallback((action: RecallPanelAction) => {
    setPanelState(current => transitionRecallPanelState(current, action));
  }, []);
  const toggleNavigation = () => {
    if (!navOpen && singlePanel) updateRecallPanelState({ type: "close-plan" });
    setLeftNavOpen(!navOpen);
    if (focused) onFocusedChange?.(false);
  };
  const openPlanAndCloseMore = useCallback(() => {
    if (focused) onFocusedChange?.(false);
    updateRecallPanelState({ type: "open-plan", closeMore: true });
  }, [focused, onFocusedChange, updateRecallPanelState]);
  if (panelState.episodeId !== episode.id) {
    setPlaying(false);
    setSelectedRevisionPlanId(undefined);
    setPlanEdits({});
    setRevisionDragError(null);
    setPanelState(transitionRecallPanelState(panelState, { type: "episode-change", episodeId: episode.id }));
  }
  const manualScope = editingSnapshotId ?? (phase === "post-review" ? phase : null);
  const [previousManualScope, setPreviousManualScope] = useState(manualScope);
  if (previousManualScope !== manualScope) {
    setPreviousManualScope(manualScope);
    if (!manualScope) {
      setManualEvaluationInputError(null);
      setManualEvaluationValid(true);
    }
  }
  const focusPlanField = useCallback((label: string) => {
    workspaceElementRef.current?.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)?.focus();
  }, []);
  const requestPlanFocus = (label: string) => {
    if (planOpen) focusPlanField(label);
    else pendingPlanField.current = label;
  };
  useLayoutEffect(() => {
    if (!planOpen || !pendingPlanField.current) return;
    focusPlanField(pendingPlanField.current);
    pendingPlanField.current = null;
  }, [planOpen, focusPlanField]);
  useEffect(() => {
    const workspace = workspaceElementRef.current;
    if (!workspace) return;
    const measure = () => {
      const viewport = window.visualViewport;
      const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
      // Document coordinates remain stable when native focus scrolls an
      // ancestor. Viewport-relative origins caused the height to grow as
      // the page scrolled, which in turn invited another focus scroll.
      const top = workspace.getBoundingClientRect().top + window.scrollY;
      workspace.style.setProperty("--recall-available-height", `${Math.max(240, bottom - Math.max(0, top))}px`);
      const chart = workspace.querySelector(".recall-chart-and-plan");
      if (chart) {
        const main = workspace.querySelector(".recall-main");
        const chartTop = chart.getBoundingClientRect().top + window.scrollY + (main?.scrollTop ?? 0);
        const formHeight = Math.max(88, bottom - chartTop - 234 - 12);
        workspace.style.setProperty("--recall-plan-form-height", `${formHeight}px`);
      }
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(workspace);
    if (workspace.parentElement) observer?.observe(workspace.parentElement);
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("scroll", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("scroll", measure);
    };
  }, [loading, document?.episodeId, planOpen]);
  useLayoutEffect(() => {
    const workspace = workspaceElementRef.current;
    const chartAndPlan = workspace?.querySelector<HTMLElement>(".recall-chart-and-plan");
    if (!chartAndPlan) return;
    const syncMoreWidth = () => {
      if (workspace?.clientWidth) setWorkspaceWidth(workspace.clientWidth);
      setPanelState(current => transitionRecallPanelState(current, {
        type: "sync-more-width",
        contentWidth: chartAndPlan.getBoundingClientRect().width,
      }));
    };
    syncMoreWidth();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(syncMoreWidth);
    observer?.observe(chartAndPlan);
    if (workspace) observer?.observe(workspace);
    window.addEventListener("resize", syncMoreWidth);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", syncMoreWidth);
    };
  }, [document?.episodeId, episode.id, loading]);
  const {
    viewedSnapshot, viewedBundle, missingCapture, displayEpisode, directionUncertain, entryVerb, preEntryLabel,
  } = useRecallEvidence({ episode, document, editingSnapshotId });
  const {
    openingSide, openingDecisions, planDecisionId, planDraft, frozenPlan, planEdit,
    snapshotPlan, snapshotPlanAmbiguous, planInput, planReadOnly, revisionPlanId,
    chartPlanEditable, planPriceLines, editPlan, closePlan, selectPlanPrice, changePlanPrice,
  } = useRecallPlan({
    episode, instrument, document, replay, phase, selectedDecisionId, editingSnapshotId,
    viewedSnapshot, viewedBundle, planEdits, selectedRevisionPlanId,
    initialPlanFreezeEpisode, initialPlanFreezeEpisodeRef, setDocument, setPlanEdits,
    setPlaying, requestPlanFocus, setRevisionDragError, markDirty,
    updateRecallPanelState, openPlanAndCloseMore, planToggleRef,
  });

  const {
    allCandles, currentExecutions, replaySource, eventReplaySource,
    frozenExecutionOrder, executionCandleIndex, unmatchedDecisionIds,
  } = useRecallReplaySource({ episode, timeframe, document, phase, importedTimelineCandles, candlesByTimeframe });
  const currentDecision = document?.decisions.find((decision) => decision.id === selectedDecisionId);
  const snapshotEdit = viewedSnapshot;
  const chartCandles = snapshotCandles ?? replay?.revealedCandles ?? allCandles;
  const {
    chartExecutions, markerExecutions, latestCandle, actualMetrics, positionProjection, position,
    tradeNature, simulationRunId, pnlAvailable, quantityAvailable, visibleSourceReport,
  } = useRecallPosition({
    episode, currentExecutions, displayEpisode, directionUncertain, missingCapture, viewedBundle,
    snapshotEdit, editingSnapshotId, evidenceSummary, evidencePublication, document, replay, phase,
    historyMode, snapshotCandles, chartCandles, allCandles, eventReplaySource,
  });
  // Scoped and full reads can order evidence differently. Sort only the numbered picker options.
  const episodePickerOptions = useMemo(() => {
    if (tradeNature !== "live" || !episodeNumbers || episodes.some(item => !episodeNumbers.has(item.id))) return episodes;
    return [...episodes].sort((left, right) => episodeNumbers.get(right.id)! - episodeNumbers.get(left.id)!);
  }, [episodes, episodeNumbers, tradeNature]);
  const missing = useMemo(() => document ? missingDecisionIds(document) : [], [document]);
  const hasFormalDraft = useMemo(() => {
    if (!document || document.status !== "completed") return false;
    const baseline = document.lastCompleted ?? formalBaseline;
    return baseline ? formalContentKey(document) !== formalContentKey(baseline) : false;
  }, [document, formalBaseline]);
  const reconciliationOrphans = useMemo(
    () => document?.decisions.filter((decision) => decision.executionIds.length === 0) ?? [],
    [document],
  );
  // A snapshot can overlay full history. Only the underlying work chart
  // shows every execution and offers a return to step replay.
  const showingFullHistory = historyMode && !editingSnapshotId;
  const {
    visibleDrawings, manageableDrawings, canUndo, canRedo, allLocked,
    applyCommand, onUndo, onRedo, onClear, onToggleLock,
  } = useRecallDrawings({
    drawingHistory, drawingHistoryRef, setDrawingHistory, episodeStartedAt: episode.startedAt,
    replay, timeframe, phase, selectedDecisionId, snapshotEdit, document, editingSnapshotId,
    readOnly: showingFullHistory, globalWorkingContextRef, stageWorkingContextsRef, activeContextModeRef,
    setDocument, markDirty, setSnapshotEditDirty,
  });

  const graphOptions = {
    ...viewport, currentExecutions, timeframeAvailability, importedTimelineCandles, candlesByTimeframe,
    drawingHistoryRef, historyReplayBackupRef, historyBackupTimeframeRef,
    replay, timeframe, editingSnapshotId, setReplay, setTimeframe, setSelectedDecisionId,
    setPhase, setHistoryMode, setDrawingHistory, setDocument, markDirty,
  };
  const { restoreWorkingFromDocument, loadEpisode } = useRecallRestore({
    ...graphOptions, repository, initialDrawings, fallbackTimeframe, revealLoadRef, snapshotEditBackupRef,
    draftRef, installDraft, setPlaying, setLoading, setSaving, setError, setPhaseResolutionNotice,
    setEditingSnapshotId, setSnapshotCandles, setSelectedDecisionIds, setPlanEdits,
  });

  const promptSplit = useCallback(() => {
    setPlaying(false);
    openConfirm({
      title: "复盘尚未保存",
      message: "决策拆分尚未确认。取消可继续编辑，放弃拆分后会留在当前复盘。",
      confirmLabel: "放弃拆分",
      onConfirm: () => setSplitDrafts(null),
    });
  }, [openConfirm, setSplitDrafts]);

  const markFullDataSeen = useRecallSession({
    onPendingSplitLeave: splitChanged ? promptSplit : undefined,
    episode, repository, episodeRef, revealEpisodeRef, revealLoadRef, loadEpisode, reviewStateSave,
    onLeaveGuardChange, onFullDataRevealHandlerChange, persistence, confirmRoomLeave, hasLocalEdits: Boolean(localEditIssue),
  });

  const episodeUnavailable = loading || document?.episodeId !== episode.id;
  useLayoutEffect(() => {
    const workspace = workspaceElementRef.current;
    if (!fullscreenTarget || episodeUnavailable || !workspace) return;
    const owner = workspace.ownerDocument;
    if (owner.activeElement === owner.body) workspace.focus({ preventScroll: true });
  }, [episode.id, episodeUnavailable, fullscreenTarget]);
  const workingOptions = {
    ...graphOptions, document, phase, historyMode, drawingHistory, selectedDecisionId, setPlaying,
  };
  const { setWorking, selectDecision, handleExecutionSelect, takeWorkingGraph } = useRecallWorkingGraph({
    ...workingOptions, chartExecutions, setSelectedDecisionIds, setSnapshotEditDirty,
  });
  const { switchPhase } = useRecallPhase({ ...workingOptions, episode, dirtyRef, loading: episodeUnavailable, takeWorkingGraph });
  const { nextDecision, nextBar, toggleHistory, changeTimeframe } = useRecallPlayback({
    ...workingOptions, episode, eventReplaySource, allCandles, frozenExecutionOrder, playing: playing && !episodeUnavailable,
    desktopPanels, openPlanAndCloseMore, updateRecallPanelState, onTimeframeChange,
    setWorking, setPhaseResolutionNotice, setSnapshotEditDirty,
  });

  const { handleWorkspaceKeyDown, openShortcuts, closeShortcuts, shortcutsOpen, shortcutCloseRef } = useRecallShortcuts({
    modalOpen: Boolean(confirmation) || exportOpen,
    replayReady: !episodeUnavailable && Boolean(replay),
    historyMode: showingFullHistory,
    navigationLocked: Boolean(editingSnapshotId) || phase === "post-review",
    canPlay: Boolean(replay && replay.revealedCandles.length < allCandles.length),
    changeDrawingHistory: redo => redo ? onRedo() : onUndo(),
    selectText: () => { setPlaying(false); setActiveTool("text"); },
    nextBar, nextDecision,
    previousBar: () => { if (replay) setWorking(eventReplaySource().rewindBar(replay)); },
    previousDecision: () => {
      if (!document || !replay) return;
      const previous = eventReplaySource().previousDecision(document.decisions, replay);
      const id = decisionForExecution(document, previous.executionCursor) ?? selectedDecisionId;
      setSelectedDecisionId(id);
      setWorking(previous, id);
    },
    togglePlaying: () => setPlaying(current => !current),
  });

  const { editSnapshot, leaveSnapshotEditNow } = useRecallSnapshotEdit({
    chartHandleRef, drawingHistoryRef, snapshotEditBackupRef, pendingViewportRestoreRef,
    document, drawingHistory, replay, selectedDecisionId, timeframe, currentExecutions,
    snapshotEdit, editingSnapshotId, snapshotEditDirty, requestReveal, markDirty,
    setDocument, setError, setPlaying, setReplay, setEditingSnapshotId, setSnapshotEditDirty,
    setSnapshotCandles, setTimeframe, setSelectedDecisionId, setDrawingHistory,
  });

  const { capture, confirmCaptureWarnings, retain, updateSnapshot } = useRecallSnapshotCapture({
    persistence, chartHandleRef, drawingHistoryRef, episodeRef, setError, openConfirm,
    planHasError, structuredInputError, episode, replay, phase, timeframe, chartCandles,
    selectedDecisionId, unmatchedDecisionIds, snapshotEdit, leaveSnapshotEditNow,
  });

  const leaveSnapshotEdit = useCallback(() => {
    if (snapshotEditDirty) {
      openConfirm({
        message: "当前快照有未提交编辑。确定更新快照吗？取消将保留旧快照并返回工作图。",
        confirmLabel: "更新快照",
        onConfirm: () => updateSnapshot(),
        onCancel: leaveSnapshotEditNow,
      });
      return;
    }
    leaveSnapshotEditNow();
  }, [leaveSnapshotEditNow, openConfirm, snapshotEditDirty, updateSnapshot]);

  const { deletedNotice, removeSnapshot, undoDeleteSnapshot, onSnapshotDrop, persistExportOrder } = useRecallSnapshotList({
    persistence, episodeId: episode.id, editingSnapshotId, leaveSnapshotEditNow,
  });

  const merge = useCallback(() => {
    if (!document || selectedDecisionIds.length < 2) return;
    if (splitChanged) return promptSplit();
    try {
      setDocument(touchRecallDraft(mergeRecallDecisions(document, selectedDecisionIds)));
      setSplitDrafts(null);
      setSelectedDecisionIds([]);
      markDirty();
      setError(null);
    } catch (mergeError) {
      setError(mergeError instanceof Error ? mergeError.message : "合并决策失败");
    }
  }, [setDocument, document, markDirty, selectedDecisionIds, splitChanged, promptSplit, setSplitDrafts]);

  const openSplit = useCallback(() => {
    if (!document || !currentDecision || currentDecision.executionIds.length < 2 || splitDrafts) return;
    if (splitChanged) return promptSplit();
    beginSplit(document, currentDecision);
  }, [beginSplit, currentDecision, document, promptSplit, splitChanged, splitDrafts]);

  const applySplit = useCallback(() => {
    if (!document || !currentDecision || !splitDrafts) return;
    try {
      const groups: RecallSplitGroup[] = splitDrafts.map((draft, index) => ({
        id: index === 0 ? currentDecision.id : draft.id.trim(),
        executionIds: draft.executionIds,
        snapshotIds: draft.snapshotIds,
      }));
      const next = touchRecallDraft(splitRecallDecision(document, currentDecision.id, groups));
      setDocument(next);
      if (next.working.selectedDecisionId !== currentDecision.id) restoreWorkingFromDocument(next);
      markDirty();
      setSplitDrafts(null);
      setError(null);
    } catch (splitError) {
      setError(splitError instanceof Error ? splitError.message : "拆分决策失败");
    }
  }, [setDocument, currentDecision, document, markDirty, restoreWorkingFromDocument, setSplitDrafts, splitDrafts]);

  const reassignReconciliationSnapshot = useCallback((snapshot: RecallSnapshot, decisionId: string) => {
    if (!document || !decisionId || !document.decisions.some((decision) => decision.id === decisionId && decision.executionIds.length > 0)) return;
    try {
      setDocument(touchRecallDraft(updateRecallSnapshot(document, { ...snapshot, decisionId })));
      markDirty();
      setError(null);
    } catch (reassignError) {
      setError(reassignError instanceof Error ? reassignError.message : "快照归属更新失败");
    }
  }, [setDocument, document, markDirty]);

  const reassignPhaseContext = useCallback((phaseToResolve: RecallPhase, decisionId: string) => {
    if (!document || !decisionId) return;
    try {
      const next = resolveRecallPhaseContext(document, phaseToResolve, decisionId);
      setPhaseResolutionNotice(`阶段图文已保留到${decisionId === "global" ? "全局总结" : `决策 ${document.decisions.findIndex(decision => decision.id === decisionId) + 1}`}，原图文内容与观察边界保持不变。`);
      setDocument(next);
      // If the reassigned graph is active, update its live identity too so
      // the next ordinary edit cannot write the orphan reference back.
      if (phaseToResolve === phase && document.working.phase === phase) restoreWorkingFromDocument(next);
      markDirty();
      setError(null);
    } catch (reassignError) {
      setError(reassignError instanceof Error ? reassignError.message : "阶段草稿归属更新失败");
    }
  }, [setDocument, document, markDirty, phase, restoreWorkingFromDocument]);

  const resolveReconciliation = useCallback(() => {
    if (!document?.reconciliation?.stale) return;
    try {
      const resolved = resolveRecallReconciliation(document, {
        addedExecutionIds: document.reconciliation.addedExecutionIds,
        removedExecutionIds: document.reconciliation.removedExecutionIds,
        decisionIdsToRemove: reconciliationOrphans.map((decision) => decision.id),
      });
      const nextDocument = touchRecallDraft(resolved);
      setDocument(nextDocument);
      restoreWorkingFromDocument(nextDocument);
      markDirty();
      setError(null);
    } catch (resolveError) {
      setError(resolveError instanceof Error ? resolveError.message : "行情变更尚未处理完成");
    }
  }, [setDocument, document, markDirty, reconciliationOrphans, restoreWorkingFromDocument]);

  const { complete, completionStatus } = useRecallCompletion({
    persistence, repository, episode, episodeRef, chartHandleRef, drawingHistoryRef,
    globalWorkingContextRef, stageWorkingContextsRef, activeContextModeRef,
    pendingViewportRestoreRef, initialPlanFreezeEpisodeRef, setInitialPlanFreezeEpisode,
    setDrawingHistory, setSelectedDecisionId, setTimeframe, setReplay, setPhase, setError,
    capture, confirmCaptureWarnings, replay, historyMode, editingSnapshotId, missing,
    selectedDecisionId, timeframe, currentExecutions, importedTimelineCandles,
    candlesByTimeframe, onSaved, onFormalCompletion,
  });

  // Outcome labels are only knowable in explicit full-history/post-review
  // views. Holding may expose a first fill while later exits remain hidden.
  const sidebarPhase: RecallPhase = editingSnapshotId
    ? viewedBundle?.captureContext.phase ?? viewedSnapshot?.phase ?? "holding"
    : phase;
  const blindEpisodeSelection = (Boolean(editingSnapshotId) || !historyMode) && sidebarPhase !== "post-review";
  useLayoutEffect(() => {
    if (!onTradeSummaryEpisodeChange) return;
    onTradeSummaryEpisodeChange(!episodeUnavailable && !blindEpisodeSelection ? episode.id : null);
    return () => onTradeSummaryEpisodeChange(null);
  }, [blindEpisodeSelection, episode.id, episodeUnavailable, onTradeSummaryEpisodeChange]);

  if (loading) {
    return <section className="recall-workspace recall-loading" aria-busy="true"><ClipboardPenLine size={20} /><strong>正在读取复盘草稿…</strong></section>;
  }
  const reloadEpisode = () => loadEpisode(episode, () => revealEpisodeRef.current !== episode.id);
  if (document?.episodeId !== episode.id || !replay) {
    return <section className="recall-workspace recall-loading" role="alert">
      <CircleAlert size={20} /><strong>{typeof error === "string" ? error : "复盘草稿不可用"}</strong>
      <button type="button" className="recall-secondary-action" onClick={reloadEpisode}>重试读取复盘草稿</button>
    </section>;
  }

  const reviewFailure = !reviewStateSave?.pending && reviewStateSave?.error;
  const saveStatus = conflict ? "版本冲突"
    : completionStatus === "checking" ? "核对中…"
    : completionStatus === "unconfirmed" || completionStatus === "retryable" ? "完成待核对"
    : draftFailure || reviewFailure ? "保存失败"
    : localEditIssue ? "未提交"
    : saving || dirty || reviewStateSave?.pending ? "保存中…" : document.revision > 0 ? "已保存" : "尚未保存";
  const decisionSnapshots = document.snapshots.filter((snapshot) => snapshot.decisionId !== "global");
  const globalSnapshot = document.snapshots.find((snapshot) => snapshot.decisionId === "global");
  const revealedExecutionIds = new Set(chartExecutions.map((execution) => execution.id));
  const isListed = (decision: RecallDecision) =>
    showingFullHistory || decision.executionIds.some(id => revealedExecutionIds.has(id));
  const alertMessage = error === missingSnapshots
    ? showingFullHistory
      ? "请先返回回放，再补齐决策快照。"
      : missingSnapshotNotice(document.decisions, missing, isListed, navOpen ? null : desktopPanels ? "展开交易列表" : "展开复盘导航")
    : error;
  const decisionNumber = selectedDecisionId && selectedDecisionId !== "global"
    ? document.decisions.findIndex((decision) => decision.id === selectedDecisionId) + 1
    : 0;
  const exitAtCursor = desktopPanels && !editingSnapshotId && !historyMode && !directionUncertain && sidebarPhase === "holding"
    ? chartExecutions.find(fill => fill.id === replay.executionCursor && fill.side !== openingSide)
    : undefined;
  const roundNumber = (item: TradeEpisode, index: number) => episodeNumbers?.get(item.id) ?? episodes.length - index;
  const firstDecision = phase === "pre-entry" ? firstDecisionInExecutionOrder(document, currentExecutions, frozenExecutionOrder) : undefined;
  const hasNextDecision = phase === "pre-entry"
    ? Boolean(firstDecision)
    : replaySource.hasNextDecision(document.decisions, replay);
  const daily = timeframe === "1D" || timeframe === "1W";
  const marketIssue = marketReadIssues?.[daily ? "daily" : "intraday"];
  const marketCutoff = replay.mode === "history" ? replay.cursor : replayMarketCursor(replay);
  const alignedMarketCutoff = marketCutoff ? formatMarketCursor(marketCutoff, instrument.market) : "尚未揭示";
  const alignedMarketCutoffShort = marketCutoff ? formatMarketCursorShort(marketCutoff, instrument.market) : "尚未揭示";
  const visibleExecution = chartExecutions.at(-1);
  const marketDetail = dataDetails.find(detail => (detail.nativeInterval === "1D") === daily);
  const showMarketNotice = !editingSnapshotId && (marketIssue || !allCandles.length || unmatchedDecisionIds.size > 0);
  const snapshotUnmatched = Boolean(selectedDecisionId && selectedDecisionId !== "global" && unmatchedDecisionIds.has(selectedDecisionId));
  // A known fill can precede the close of the very first bar.
  const waitingForFirstBar = phase === "holding" && !historyMode && !editingSnapshotId &&
    !chartCandles.length && allCandles.length > 0;
  const fillBeforeFirstClose = waitingForFirstBar && visibleExecution &&
    executionCandleIndex.get(visibleExecution.id) === 0;
  const visibleExecutionCutoff = visibleExecution ? recallExecutionKnowledgeAt(visibleExecution) : undefined;
  const dateOnlyExecution = visibleExecution && !executionHasExactTime(visibleExecution);
  const executionCutoff = visibleExecutionCutoff ? dateOnlyExecution ? `${visibleExecutionCutoff.slice(0, 10)}（仅日期）` : formatMarketCursor(visibleExecutionCutoff, instrument.market) : "成交尚未揭示";
  const executionCutoffShort = visibleExecutionCutoff && !dateOnlyExecution ? formatMarketCursorShort(visibleExecutionCutoff, instrument.market) : executionCutoff;
  const phaseLabel = phase === "pre-entry" ? preEntryLabel : phase === "holding" ? "持仓过程" : "事后复盘";
  const selectedDecisionVisible = Boolean(currentDecision && isListed(currentDecision));
  // A selected decision can remain in local working state after rewinding. Do
  // not let its ordinal leak through the compact footer while its fill is
  // outside the current knowledge boundary.
  const recordLabel = selectedDecisionId === "global"
    ? "全局"
    : selectedDecisionVisible
      ? `决策 ${decisionNumber}`
      : currentDecision
        ? phaseLabel
        : "未选择";
  const observation = editingSnapshotId ? "正在编辑已留存快照"
    : showingFullHistory ? `回放阶段 · ${phaseLabel}`
    : phase === "pre-entry" ? `复盘补记 · ${entryVerb}事实尚未揭示`
    : phase === "holding" ? "持仓过程 · 仅展示当前已知事实"
    : "事后复盘 · 完整历史已主动揭示";
  const replayCutoff = (
    <small className="recall-replay-cutoff" aria-label={showingFullHistory ? "完整历史" : `行情时间 ${alignedMarketCutoff}；${executionCutoff}`}>
      {showingFullHistory ? <span>完整历史</span> : <><span title={alignedMarketCutoff}>行情时间 {alignedMarketCutoffShort}</span><span title={executionCutoff}>{visibleExecutionCutoff ? `成交截止 ${executionCutoffShort}` : executionCutoff}</span></>}
    </small>
  );

  return (
    <>
    <section ref={workspaceElementRef} className="recall-workspace trade-review-workspace--recall-frame" data-layout={focusMode ? "focus" : "standard"} aria-label="导入交易回忆复盘工作区" tabIndex={-1} onKeyDown={handleWorkspaceKeyDown} onFocusCapture={(event) => { if ((event.target as HTMLElement).matches("input, textarea, select, [contenteditable=true]")) setPlaying(false); }}>
      <div className="recall-workspace-content" inert={Boolean(confirmation || exportOpen)}>
      <RecallHeader
        showHoldingAccount={showHoldingAccount}
        tradeNature={tradeNature}
        instrument={instrument}
        document={document}
        episode={episode}
        episodes={episodePickerOptions}
        roundNumber={roundNumber}
        toolbar={{
          timeframe, timeframeAvailability, instruments, dataDetails, onRefreshMarketData, refreshDisabledReason: undefined,
          onTimeframeChange: changeTimeframe, onFitAll: () => chartHandleRef.current?.fitAll(),
          onSelectInstrument: onInstrumentChange, layersOpen,
          layersDisabledReason: manageableDrawings.length === 0 ? "当前没有可管理绘图" : undefined,
          onToggleLayers: () => setLayersOpen(open => !open),
          onOpenShortcuts: () => openShortcuts(), fullscreen, settings, onSettingsChange,
        }}
        evidenceSummary={evidenceSummary}
        evidencePublicationAvailable={Boolean(evidencePublication)}
        editingSnapshot={Boolean(editingSnapshotId)}
        blindEpisodeSelection={blindEpisodeSelection}
        conflict={conflict}
        phase={phase}
        snapshotPhase={snapshotEdit?.phase}
        preEntryLabel={preEntryLabel}
        navOpen={navOpen}
        focusMode={focusMode}
        statsOpen={statsOpen}
        shortcutsOpen={shortcutsOpen}
        dirty={dirty}
        hasFormalDraft={hasFormalDraft}
        saveStatus={saveStatus}
        draftFailure={draftFailure}
        reviewFailure={reviewFailure}
        onOpenConfirm={openConfirm}
        onReloadEpisode={reloadEpisode}
        onRetryDraft={() => {
          saveBlockedRef.current = false;
          setDraftFailure(null);
          void saveNow();
        }}
        onRetryReview={reviewStateSave?.retry}
        onPhaseChange={switchPhase}
        onEpisodeChange={onEpisodeChange}
        onToggleNavigation={toggleNavigation}
        onToggleStats={() => setStatsOpen((open) => !open)}
        onOpenExport={() => {
          setPlaying(false);
          const openExport = () => {
            if (onExport) onExport(draftRef.current ?? document);
            else setExportOpen(true);
          };
          if (!blindEpisodeSelection) return openExport();
          openConfirm({
            title: "查看完整复盘内容？",
            message: "导出预览和文件可能包含尚未揭示的成交和快照。继续将标记为已看后续，当前回放位置不变。",
            confirmLabel: "继续导出",
            onConfirm: () => {
              if (markFullDataSeen(episode.id)) openExport();
            },
          });
        }}
        onCloseShortcuts={closeShortcuts}
        navToggleRef={navToggleRef}
        shortcutCloseRef={shortcutCloseRef}
        headerActions={headerActions && <RevealedExecutionIds.Provider value={revealedExecutionIds}>{headerActions}</RevealedExecutionIds.Provider>}
      />

      {tradeNature === "simulation" && (
        <div className="tradingview-replay-notice" data-testid="tradingview-replay-notice">
          <strong>模拟盘回放</strong>
          <span>成交日期按 TradingView 导出记录保留；游标回放只显示当前时点已知的行情与成交。</span>
          {simulationRunId && (
            <details className="tradingview-run-provenance">
              <summary>运行标识</summary>
              <code>{simulationRunId}</code>
            </details>
          )}
        </div>
      )}

      {visibleSourceReport && tradeNature === "simulation" && (
        <div className="tradingview-source-report" data-testid="tradingview-source-report">
          <div>
            <span>TradingView 报告净盈亏</span>
            <strong className={Number(visibleSourceReport.netPnl) >= 0 ? "positive" : "negative"}>
              {money(visibleSourceReport.netPnl, instrument.currency)}
            </strong>
          </div>
          <div>
            <span>报告收益率</span>
            <strong>{visibleSourceReport.returnPercent}%</strong>
          </div>
          <div>
            <span>持仓 K 线</span>
            <strong>{visibleSourceReport.durationBars}</strong>
          </div>
          <small>报告字段仅作来源对照，不并入本地成交账本的计算。</small>
        </div>
      )}

      {alertMessage && <div className="recall-alert" role="alert"><CircleAlert size={16} /><span>{alertMessage}</span><button type="button" aria-label="关闭提示" onClick={() => setError(null)}><X size={14} /></button></div>}
      {phaseResolutionNotice && <div className="recall-phase-provenance" role="status">{phaseResolutionNotice}</div>}
      {document.reconciliation?.stale && (
        <section className="recall-reconciliation" aria-label="行情变更处理" role="status">
          <div className="recall-reconciliation-heading"><strong>导入行情已有变更</strong><span>请明确确认新增/移除成交，避免旧快照悄悄完成。</span></div>
          <div className="recall-reconciliation-facts">
            {document.reconciliation.addedExecutionIds.length > 0 && <span>新增 {document.reconciliation.addedExecutionIds.length} 笔成交</span>}
            {document.reconciliation.removedExecutionIds.length > 0 && <span>移除 {document.reconciliation.removedExecutionIds.length} 笔成交</span>}
          </div>
          {reconciliationOrphans.length > 0 && <div className="recall-reconciliation-orphans">
            {reconciliationOrphans.flatMap((decision) => document.snapshots.filter((snapshot) => snapshot.decisionId === decision.id).map((snapshot) => (
              <label key={snapshot.id}>
                <span>快照 {snapshot.id.slice(-6)} 原决策已无成交</span>
                <select aria-label={`重新关联快照 ${snapshot.id}`} value="" onChange={(event) => reassignReconciliationSnapshot(snapshot, event.target.value)}>
                  <option value="">选择新决策</option>
                  {document.decisions.filter((candidate) => candidate.executionIds.length > 0).map((candidate) => <option key={candidate.id} value={candidate.id}>决策 {document.decisions.indexOf(candidate) + 1}</option>)}
                </select>
                <button type="button" onClick={() => removeSnapshot(snapshot)}>删除快照</button>
              </label>
            )))}
          </div>}
          <div className="recall-reconciliation-orphans">
            {Object.entries(document.working.phaseContexts ?? {}).filter(([, context]) => reconciliationOrphans.some(decision => decision.id === context?.decisionId)).map(([contextPhase, context]) => {
              const label = contextPhase === "pre-entry" ? preEntryLabel : contextPhase === "holding" ? "持仓过程" : "事后复盘";
              return <label key={contextPhase}><span>{label}草稿原决策已无成交 · 保留 {context?.drawings.length ?? 0} 个图文</span><select aria-label={`重新关联${label}草稿`} value="" onChange={event => reassignPhaseContext(contextPhase as RecallPhase, event.target.value)}><option value="">选择草稿新归属</option><option value="global">全局总结</option>{document.decisions.filter(decision => decision.executionIds.length > 0).map((decision) => <option key={decision.id} value={decision.id}>决策 {document.decisions.indexOf(decision) + 1}</option>)}</select></label>;
            })}
          </div>
          <button type="button" className="recall-reconciliation-confirm" disabled={reconciliationOrphans.some((decision) => document.snapshots.some((snapshot) => snapshot.decisionId === decision.id) || Object.values(document.working.phaseContexts ?? {}).some(context => context?.decisionId === decision.id))} onClick={resolveReconciliation}>确认已处理行情变更</button>
        </section>
      )}

      <div className={`recall-layout${navOpen ? "" : " nav-collapsed"}`}>
        <RecallDecisionSidebar
          desktopPanels={desktopPanels}
          navOpen={navOpen}
          mobileRecordsOpen={mobileRecordsOpen}
          setMobileRecordsOpen={setMobileRecordsOpen}
          toggleNavigation={toggleNavigation}
          navToggleRef={navToggleRef}
          episode={episode}
          episodes={episodePickerOptions}
          roundNumber={roundNumber}
          onEpisodeChange={onEpisodeChange}
          instrument={instrument}
          displayEpisode={displayEpisode}
          openingDecisions={openingDecisions}
          openingSide={openingSide}
          directionUncertain={directionUncertain}
          editingSnapshotId={editingSnapshotId}
          document={document}
          decisionSnapshots={decisionSnapshots}
          globalSnapshot={globalSnapshot}
          planDecisionId={planDecisionId}
          hasPlanRecord={Boolean(planDraft || frozenPlan || planEdit)}
          historyMode={showingFullHistory}
          revealedExecutionIds={revealedExecutionIds}
          unmatchedDecisionIds={unmatchedDecisionIds}
          isListed={isListed}
          selectedDecisionId={selectedDecisionId}
          replayExecutionCursor={replay.executionCursor}
          selectedDecisionIds={selectedDecisionIds}
          setSelectedDecisionIds={setSelectedDecisionIds}
          selectDecision={selectDecision}
          merge={merge}
          currentDecision={currentDecision}
          openSplit={openSplit}
          splitDrafts={splitDrafts}
          setSplitDrafts={setSplitDrafts}
          applySplit={applySplit}
        />

        <div className="recall-main">

          <div className="recall-phase-provenance recall-observation" role="status">
            {desktopPanels && <>{replayCutoff}<span>记录 · {recordLabel}</span></>}
            <span>{observation}{document.working.hasSeenFuture && " · 已看后续补记"}</span>
            {chartSettingsError && <div className="recall-chart-settings-error" role="alert">
              <CircleAlert size={14} aria-hidden="true" /><span>{chartSettingsError}</span>
            </div>}
          </div>
          {showingFullHistory && <div className="recall-history-banner"><History size={15} />完整历史：当前回合成交全部显示；返回后恢复原回放边界。<button type="button" onClick={toggleHistory}>返回回放</button></div>}

          <div className={`recall-chart-and-plan${planOpen ? " plan-open" : ""}`}><div className="recall-chart-shell">
            <DrawingToolbar
              readOnly={showingFullHistory}
              compact
              onFitPlanPrices={chartActionReady && planPriceLines.some(line => Number.isFinite(line.price) && line.price > 0)
                ? () => chartHandleRef.current?.fitPlanPrices?.() : undefined}
              activeTool={showingFullHistory ? "cursor" : activeTool}
              canUndo={canUndo}
              canRedo={canRedo}
              allLocked={allLocked}
              onToolChange={(tool) => { setPlaying(false); setActiveTool(tool); }}
              onUndo={onUndo}
              onRedo={onRedo}
              onClear={onClear}
              onToggleLock={onToggleLock}
            />
            <div className="recall-chart-column">
              <ReplayChartWithHandle
                phaseKey={phase}
                episodeId={episode.id}
                timeframe={timeframe}
                viewportKey={JSON.stringify([episode.id, editingSnapshotId, timeframe, chartCandles[0]?.time, chartCandles.at(-1)?.time])}
                candles={chartCandles}
                executions={markerExecutions}
                focusRange={{ start: displayEpisode.startedAt, end: editingSnapshotId ? replay.cursor : episode.endedAt ?? replay.cursor }}
                cursor={replay.cursor}
                revealRequest={revealRequest}
                averageCost={pnlAvailable ? Number(position.averageCost) : 0}
                drawings={visibleDrawings}
                activeTool={showingFullHistory ? "cursor" : activeTool}
                settings={pnlAvailable ? settings : { ...settings, showAverageCost: false }}
                selectedDrawingId={selectedDrawingId}
                planPriceLines={planPriceLines}
                hidePlanPriceAction
                planLinesEditable={chartPlanEditable}
                onPlanPriceChange={changePlanPrice}
                onPlanPriceSelect={selectPlanPrice}
                onPlanInteractionStart={() => setPlaying(false)}
                onExecutionSelect={handleExecutionSelect}
                plannedRiskAmount={undefined}
                currency={instrument.currency}
                onSelectDrawing={setSelectedDrawingId}
                onCommand={applyCommand}
                onReady={handleChartReadyWithGlobal}
              />
              {showMarketNotice && <MarketReadNotice
                key={JSON.stringify([episode.id, timeframe])}
                timeframe={timeframe}
                provider={marketDetail?.providerLabel}
                issue={marketIssue}
                empty={!allCandles.length}
                unmatched={unmatchedDecisionIds.size > 0}
                retry={onRetryMarketRead && (period => { setPlaying(false); return onRetryMarketRead(period); })}
              />}
              {fillBeforeFirstClose && !visibleDrawings.length && <p className="recall-chart-empty">已有成交，尚无完整 K 线</p>}
              {waitingForFirstBar && !visibleDrawings.length && !marketCutoff && replay.executionCursor === NO_REVEALED_EXECUTIONS && (
                <p className="recall-chart-empty">尚未揭示 K 线，点击「下一根 K 线」后可添加标注</p>
              )}
              {layersOpen && (
                <div className="recall-drawing-layers" role="region" aria-label="绘图图层面板">
                  <div className="recall-drawing-layers__heading">
                    <strong>绘图图层</strong>
                    <button type="button" aria-label="关闭绘图图层" onClick={() => setLayersOpen(false)}>
                      <X size={16} aria-hidden="true" />
                    </button>
                  </div>
                  <DrawingLayersPanel readOnly={showingFullHistory} drawings={manageableDrawings} onCommand={applyCommand} onSelectDrawing={setSelectedDrawingId} selectedDrawingId={selectedDrawingId} />
                </div>
              )}
            </div>
          </div>

          <RecallStagePanels
            plan={{
              entryVerb, input: planInput, readOnly: planReadOnly, error: planEdit?.error,
              missingReason: snapshotPlanAmbiguous ? "此快照包含多个原计划，尚未明确所展示的计划；请按原决策查看对应留存。" : undefined,
              retained: Boolean(editingSnapshotId ? snapshotPlan : frozenPlan),
              onChange: editPlan, onClose: closePlan,
              knownQuantity: quantityAvailable ? position.quantity : undefined,
            }}
            phase={sidebarPhase}
            viewedBundle={viewedBundle}
            exitAtCursor={exitAtCursor}
            instrumentMarket={instrument.market}
            positionNotes={positionProjection.notes}
            editingSnapshotId={editingSnapshotId}
            actualMetrics={actualMetrics}
            latestCandle={latestCandle}
            document={document}
            episode={episode}
            displayEpisode={displayEpisode}
            knowledgeCutoff={{ cursor: replay.cursor, executionCursor: replay.executionCursor }}
            onSwitchPhase={switchPhase}
            onChangeDocument={next => { setDocument(touchRecallDraft(next)); markDirty(); }}
            onEvaluationValidationChange={setEvaluationInputError}
            onManualEvaluationValidityChange={setManualEvaluationValid}
            onManualEvaluationValidationChange={setManualEvaluationInputError}
            revisionPlanId={revisionPlanId}
            onRevisionPlanIdChange={setSelectedRevisionPlanId}
            onRevisionValidationChange={setRevisionInputError}
            onRevisionChangeDocument={next => { setDocument(touchRecallDraft(next)); markDirty(); setRevisionDragError(null); }}
            revisionDragError={revisionDragError}
            desktopPanels={desktopPanels}
            planOpen={planOpen}
            onOpenPlan={openPlanAndCloseMore}
            planToggleRef={planToggleRef}
          />
          </div>

          <RecallReplayFooter
            playback={{
              phase, sidebarPhase, preEntryLabel, historyMode: showingFullHistory, playing, hasNextDecision,
              revealedCount: replay.revealedCandles.length, candleCount: allCandles.length,
              marketIssue, fillBeforeFirstClose: Boolean(fillBeforeFirstClose),
              rewind: () => setWorking(eventReplaySource().rewindBar(replay)),
              togglePlaying: () => setPlaying(current => !current),
              nextBar, nextDecision, toggleHistory, returnToPreEntry: () => void switchPhase("pre-entry"),
            }}
            panels={{
              desktopPanels, planOpen, moreOpen, statsOpen, planToggleRef, replayCutoff, recordLabel,
              togglePlan: () => focused
                ? openPlanAndCloseMore()
                : updateRecallPanelState({ type: "toggle-plan", contentWidth: recallPanelContentWidth() }),
              toggleMore: () => updateRecallPanelState({ type: "toggle-more", contentWidth: recallPanelContentWidth() }),
              closeStats: () => setStatsOpen(false),
            }}
            observation={{
              episodeId: episode.id, instrument, displayEpisode, chartExecutions,
              executionCount: currentExecutions.length, revealedExecutionIds, currentDecision,
              selectedDecisionId, decisionNumber, planInput, position, positionProjection, missingCapture,
              directionUncertain, quantityAvailable, pnlAvailable, latestCandle,
            }}
            records={{
              document, saveStatus, deletedNotice, editingSnapshotId, snapshotEditDirty, snapshotUnmatched,
              decisionSnapshotCount: decisionSnapshots.length, hasGlobalSnapshot: Boolean(globalSnapshot),
              storyboardDisabled: saving || conflict || Boolean(draftFailure) || Boolean(editingSnapshotId),
              completionDisabled: document.status === "completed" && !dirty && !hasFormalDraft,
              completionStatus,
              onChangeDocument: next => { setDocument(touchRecallDraft(next)); markDirty(); },
              retain, updateSnapshot, leaveSnapshotEdit, editSnapshot, removeSnapshot,
              undoDeleteSnapshot, onSnapshotDrop, complete,
            }}
          />

        </div>
      </div>
      </div>
      {exportOpen && (
        <section ref={exportDialogRef} className="recall-export-modal">
          <RecallExportDialog
            document={document}
            episode={episode}
            onClose={() => setExportOpen(false)}
            onOrderChange={persistExportOrder}
          />
        </section>
      )}
      {confirmation}
    </section>
    <RecallIsolatedCapture
      ref={isolatedCaptureRef}
      episodeId={episode.id}
      settings={pnlAvailable ? settings : { ...settings, showAverageCost: false }}
      averageCost={pnlAvailable ? Number(position.averageCost) : 0}
      currency={instrument.currency}
      planPriceLines={planPriceLines}
      focusRange={{ start: displayEpisode.startedAt, end: editingSnapshotId ? replay.cursor : episode.endedAt ?? replay.cursor }}
      getVisibleChartSize={getVisibleChartSize}
    />
    </>
  );
}

type ReplayChartWithHandleProps = ComponentProps<typeof ReplayChart> & {
  onReady?: (handle: RecallChartHandle | null) => void;
  revealRequest?: { id: number; time: string };
};
const ReplayChartWithHandle = ReplayChart as unknown as (props: ReplayChartWithHandleProps) => ReactElement;
