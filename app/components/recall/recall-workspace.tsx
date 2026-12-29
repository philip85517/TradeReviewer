"use client";

import type { RecallChartHandle, RecallWorkspaceProps } from "./recall-workspace-types";
import { createRecallStageNote, selectRecallStageNotes, upsertRecallStageNote } from "../../lib/recall/stage-notes";
import { RevealedExecutionIds } from "./recall-data-check-action";
import { MarketGapDetails, MarketReadNotice, missingSnapshotNotice } from "./recall-notices";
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
import { formatMarketCursor, money, unmatchedSnapshotReason } from "./recall-format";
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type ComponentProps, type ReactElement,
} from "react";

import {
  createDrawingHistory, type DrawingHistory,
} from "../../lib/chart/drawing-commands";
import type { DrawingTool, NormalizedDrawing } from "../../lib/chart/drawings";
import { candleKnowledgeAt, type Candle, type Timeframe } from "../../lib/market/types";
import { executionHasExactTime } from "../../lib/import/statement-evidence";
import {
  mergeRecallDecisions, decisionsWithoutSnapshots, resolveRecallReconciliation, resolveRecallPhaseContext,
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
import { MarketDataPopover } from "../chart/market-data-popover";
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
import { touchRecallDraft, differsFromFormal } from "./recall-draft";
import {
  firstEnabledTimeframe, decisionForExecution, firstDecisionInExecutionOrder, marketRevealCursor,
} from "./recall-working-graph";

import "./recall.css";
import "./recall-save-feedback.css";
import "./recall-a.css";
import "./recall-b.css";
import { RecallLedger } from "./recall-ledger";
import { marketZoneLabel } from "../../lib/market/format-market-time";
import { formatReplayCursor, replayClientZoneLabel } from "../../lib/recall/replay-clock";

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
  returnAction, headerActions,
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
  const [drawingsHidden, setDrawingsHidden] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);
  const [cutoffOpen, setCutoffOpen] = useState(false);
  const cutoffButton = useRef<HTMLButtonElement>(null);
  const [layersOpen, setLayersOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const focusLedger = useRef(false);
  const [workspaceWidth, setWorkspaceWidth] = useState(() => typeof window === "undefined" ? 0 : window.innerWidth);
  const [mobileRecordsOpen, setMobileRecordsOpen] = useState(true);
  // A fill click is an explicit request to inspect its review record. Keep
  // this separate from replay.executionCursor so advancing playback does not
  // unexpectedly switch the ledger away from the user's current tab.
  const locateSequence = useRef(0);
  const [inspection, setInspection] = useState<{
    episodeId: string; instrumentId: string; executionId: string; requestId: string; allowTimeAnchor: boolean;
  }>();
  const [activeTool, setActiveTool] = useState<DrawingTool>("cursor");
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [historyMode, setHistoryMode] = useState(false);
  const [panelState, setPanelState] = useState<RecallPanelState>(() => ({
    episodeId: episode.id,
    planOpen: false,
    moreOpen: false,
    ledgerOpen: false,
    lastDock: "ledger",
  }));
  const { moreOpen } = panelState;
  const planOpen = panelState.planOpen;
  const [density, setDensity] = useState<180 | 200 | 220>(200);
  const [densityRequest, setDensityRequest] = useState(0);
  const [geometry, setGeometry] = useState<{ count: number; spacing: number; ratio: number }>();
  const [showMA, setShowMA] = useState(true);
  const [speed, setSpeed] = useState(1);
  // Volume starts collapsed in the replay surface. Do not overwrite the shared
  // chart preference just by entering this room or changing another setting.
  // The general chart defaults to volume on. Keep the focus view's explicit
  // preference separate, so a new browser still opens on a price-only chart.
  const [showVolume, setShowVolume] = useState(() => {
    try { return localStorage.getItem("recall.showVolume") === "true"; }
    catch { return false; }
  });
  const [volumeError, setVolumeError] = useState<string | null>(null);
  const displaySettings = useMemo(() => ({ ...settings, showVolume }), [settings, showVolume]);
  const [phase, setPhase] = useState<RecallPhase>("holding");
  const [playing, setPlaying] = useState(false);
  const [editingSnapshotId, setEditingSnapshotId] = useState<string | null>(null);
  const viewKey = JSON.stringify([episode.id, editingSnapshotId, historyMode]);
  const [lastViewKey, setLastViewKey] = useState(viewKey);
  if (lastViewKey !== viewKey) {
    setLastViewKey(viewKey);
    setDrawingsHidden(false);
    setCutoffOpen(false);
    setChangesOpen(false);
  }
  useLayoutEffect(() => {
    revealEpisodeRef.current = episode.id;
  }, [episode.id]);
  const [snapshotEditDirty, setSnapshotEditDirty] = useState(false);
  const [snapshotCandles, setSnapshotCandles] = useState<Candle[] | null>(null);
  const { splitDrafts, setSplitDrafts, splitChanged, beginSplit } = useRecallSplit(episode.id, selectedDecisionId);
  const [phaseResolutionNotice, setPhaseResolutionNotice] = useState<string | null>(null);
  const [dismissedPhaseSource, setDismissedPhaseSource] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const desktopPanels = workspaceWidth >= 960;
  const navOpen = panelState.ledgerOpen;
  const focusMode = focused ?? true;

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
  useEffect(() => {
    if (!layersOpen) return;
    const workspace = workspaceElementRef.current;
    const owner = workspace?.ownerDocument;
    if (!workspace || !owner) return;
    const trigger = workspace.querySelector<HTMLButtonElement>('.drawing-toolbar [aria-label="关闭图层管理"]');
    const panel = workspace.querySelector(".recall-drawing-layers");
    const higherSurfaceSelector = '[aria-modal="true"]:not([hidden]), dialog[open], [role="dialog"]:not([hidden]), .recall-confirm-backdrop';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      // Reordering can disable the focused button, leaving no workspace
      // target for Escape. Never intercept an unrelated editor's keystroke.
      const target = event.target;
      if (!(target instanceof Node) || (target !== owner.body && target !== trigger && !panel?.contains(target))) return;
      // Closed native popovers remain mounted without a hidden attribute.
      if (Array.from(owner.querySelectorAll(higherSurfaceSelector)).some(surface =>
        !surface.hasAttribute("popover") || surface.getClientRects().length > 0)) return;
      event.preventDefault();
      event.stopPropagation();
      setLayersOpen(false);
      trigger?.focus({ preventScroll: true });
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target || panel?.contains(target) || trigger?.contains(target)) return;
      if (target.closest(higherSurfaceSelector)) return;
      const drawingSurface = target.closest(".drawing-canvas, .lightweight-chart");
      if (drawingSurface && workspace.contains(drawingSurface)) {
        // The layer surface owns the first chart click. Do not let the chart
        // start a drawing or move a selected item under the closing panel.
        event.preventDefault();
        event.stopPropagation();
      }
      setLayersOpen(false);
    };
    owner.addEventListener("keydown", onKeyDown, true);
    owner.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      owner.removeEventListener("keydown", onKeyDown, true);
      owner.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [layersOpen]);
  // The reconciliation button disappears on confirmation. Only return
  // focus if the user has not moved on while the save was in flight.
  const restoreSaveFocus = useRef(false);
  const saveRetryFocusTarget = useRef<"header" | "inline">("header");
  // Keep the actual field across repeated failures, never a selector that
  // could match a new plan after the user has changed episodes.
  const planSaveField = useRef<HTMLInputElement | null>(null);
  const [retryAnchor, setRetryAnchor] = useState<{
    episodeId: string; planOpen: boolean; label: string;
  } | null>(null);
  // A newly opened plan must never inherit a retry from the previous panel.
  const samePanel = retryAnchor?.episodeId === episode.id && retryAnchor.planOpen === planOpen;
  if (retryAnchor && !samePanel) setRetryAnchor(null);
  const failedPlanField = samePanel ? retryAnchor.label : null;
  const cancelSaveFocus = () => { restoreSaveFocus.current = false; };
  useLayoutEffect(() => {
    return () => {
      restoreSaveFocus.current = false;
      planSaveField.current = null;
    };
  }, [episode.id, planOpen]);
  useLayoutEffect(() => {
    if (!restoreSaveFocus.current || changesOpen || (dirty && !draftFailure && !conflict)) return;
    const root = workspaceElementRef.current;
    const field = planSaveField.current;
    const inlineRetry = failedPlanField
      ? root?.querySelector<HTMLButtonElement>(".recall-plan-inline-retry")
      : undefined;
    const target = draftFailure
      ? (saveRetryFocusTarget.current === "inline" ? inlineRetry : undefined)
        ?? root?.querySelector('[aria-label="重试保存复盘草稿"]')
      : conflict ? root?.querySelector(".recall-save-error button")
      : field && root?.contains(field) && !field.disabled ? field
      : root?.querySelector('[aria-label="复盘工具"]');
    if (!(target instanceof HTMLElement)) return;
    restoreSaveFocus.current = false;
    if (!draftFailure) {
      planSaveField.current = null;
    }
    target.focus({ preventScroll: true });
  }, [changesOpen, conflict, dirty, draftFailure, failedPlanField, saving]);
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
  const changesDialogRef = useModalFocus(() => setChangesOpen(false), changesOpen && !confirmation);
  const exportDialogRef = useModalFocus(() => setExportOpen(false), exportOpen);
  // The workspace stays inert when the reveal confirmation hands off to export.
  // In browsers the dialog can therefore capture body as its return target.
  useEffect(() => {
    if (!exportOpen) return;
    const workspace = workspaceElementRef.current;
    return () => {
      if (workspace && workspace.ownerDocument.activeElement === workspace.ownerDocument.body) {
        workspace.querySelector<HTMLButtonElement>('[aria-label="复盘工具"]')?.focus({ preventScroll: true });
      }
    };
  }, [exportOpen]);
  const recallPanelContentWidth = useCallback(() => {
    const chartAndPlan = workspaceElementRef.current?.querySelector<HTMLElement>(".recall-chart-and-plan");
    return chartAndPlan?.getBoundingClientRect().width ?? Number.POSITIVE_INFINITY;
  }, []);
  const updateRecallPanelState = useCallback((action: RecallPanelAction) => {
    setPanelState(current => transitionRecallPanelState(current, action));
  }, []);
  const toggleNavigation = (keyboard = false) => {
    focusLedger.current = !navOpen && keyboard;
    if (navOpen) workspaceElementRef.current?.querySelector<HTMLButtonElement>(".recall-trades")?.focus({ preventScroll: true });
    updateRecallPanelState({ type: "toggle-ledger", contentWidth: recallPanelContentWidth() });
  };
  useLayoutEffect(() => {
    if (navOpen && focusLedger.current) {
      focusLedger.current = false;
      workspaceElementRef.current?.querySelector<HTMLButtonElement>("#recall-ledger .ledger-title button")?.focus({ preventScroll: true });
    }
  }, [navOpen]);
  const openPlanAndCloseMore = useCallback(() => {
    updateRecallPanelState({ type: "open-plan", closeMore: true, contentWidth: recallPanelContentWidth() });
  }, [updateRecallPanelState, recallPanelContentWidth]);
  if (panelState.episodeId !== episode.id) {
    setPlaying(false);
    setSelectedRevisionPlanId(undefined);
    setPlanEdits({});
    setRevisionDragError(null);
    setPanelState(transitionRecallPanelState(panelState, { type: "episode-change", episodeId: episode.id }));
  }
  const dragScope = JSON.stringify([phase, editingSnapshotId, selectedDecisionId, selectedRevisionPlanId]);
  const [previousDragScope, setPreviousDragScope] = useState(dragScope);
  if (previousDragScope !== dragScope) {
    setPreviousDragScope(dragScope);
    setRevisionDragError(null);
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
    const field = workspaceElementRef.current?.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
    if (!field) return;

    // A folded revision still has mounted inputs. Reveal it before measuring.
    const details = field.closest("details");
    if (details && !details.open) details.open = true;
    field.focus({ preventScroll: true });
    const panel = field.closest(".recall-plan-sidebar");
    if (!panel) return;
    const bounds = panel.getBoundingClientRect();
    const box = field.getBoundingClientRect();
    const header = panel.querySelector(".recall-record-overview")?.getBoundingClientRect();
    const footer = panel.querySelector(".recall-record-save")?.getBoundingClientRect();
    const margin = 16;
    const top = Math.max(bounds.top, header?.bottom ?? bounds.top) + margin;
    const bottom = Math.min(bounds.bottom, footer?.top ?? bounds.bottom) - margin;
    if (box.top < top) panel.scrollTop += box.top - top;
    else if (box.bottom > bottom) panel.scrollTop += box.bottom - bottom;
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
    const syncDockWidth = () => {
      if (workspace?.clientWidth) {
        setWorkspaceWidth(workspace.clientWidth);
      }
      setPanelState(current => transitionRecallPanelState(current, {
        type: "resize",
        contentWidth: chartAndPlan.getBoundingClientRect().width,
      }));
    };
    syncDockWidth();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(syncDockWidth);
    observer?.observe(chartAndPlan);
    if (workspace) observer?.observe(workspace);
    window.addEventListener("resize", syncDockWidth);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", syncDockWidth);
    };
  }, [document?.episodeId, episode.id, loading]);
  const {
    viewedSnapshot, viewedBundle, missingCapture, displayEpisode, directionUncertain, entryVerb: knownEntryVerb,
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
  const entryVerb = chartExecutions.length ? knownEntryVerb : "入场";
  const preEntryLabel = `${entryVerb}前判断`;
  // Scoped and full reads can order evidence differently. Sort only the numbered picker options.
  const episodePickerOptions = useMemo(() => {
    if (tradeNature !== "live" || !episodeNumbers || episodes.some(item => !episodeNumbers.has(item.id))) return episodes;
    return [...episodes].sort((left, right) => episodeNumbers.get(right.id)! - episodeNumbers.get(left.id)!);
  }, [episodes, episodeNumbers, tradeNature]);
  const missing = document ? decisionsWithoutSnapshots(document.decisions, document.snapshots) : [];
  const hasFormalDraft = useMemo(() => {
    if (!document || document.status !== "completed") return false;
    const baseline = document.lastCompleted ?? formalBaseline;
    return baseline ? differsFromFormal(document, baseline) : false;
  }, [document, formalBaseline]);
  const reconciliationOrphans = useMemo(
    () => document?.decisions.filter((decision) => decision.executionIds.length === 0) ?? [],
    [document],
  );
  // A snapshot can overlay full history. Only the underlying work chart
  // shows every execution and offers a return to step replay.
  const showingFullHistory = historyMode && !editingSnapshotId;
  const revealedExecutionIds = new Set(chartExecutions.map(execution => execution.id));
  const blockedOwner = Boolean(!editingSnapshotId && phase === "holding" && currentDecision &&
    !currentDecision.executionIds.some(id => revealedExecutionIds.has(id)));
  const graphReadOnly = showingFullHistory || blockedOwner;
  const {
    visibleDrawings, manageableDrawings, canUndo, canRedo, allLocked,
    applyCommand, onUndo, onRedo, onClear, onToggleLock,
  } = useRecallDrawings({
    drawingHistory, drawingHistoryRef, setDrawingHistory, episodeStartedAt: episode.startedAt,
    replay, timeframe, phase, selectedDecisionId, snapshotEdit, document, editingSnapshotId,
    readOnly: graphReadOnly, globalWorkingContextRef, stageWorkingContextsRef, activeContextModeRef,
    setDocument, markDirty, setSnapshotEditDirty,
  });
  const handleDrawingCommand = useCallback((command: Parameters<typeof applyCommand>[0]) => {
    applyCommand(command);
    if (
      graphReadOnly ||
      command.type !== "add" ||
      !["price-label", "price-note", "ray"].includes(command.drawing.tool)
    ) return;
    setActiveTool("cursor");
    setSelectedDrawingId(command.drawing.id);
  }, [applyCommand, graphReadOnly, setActiveTool, setSelectedDrawingId]);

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
  }, [setPlaying, openConfirm, setSplitDrafts]);

  const markFullDataSeen = useRecallSession({
    onPendingSplitLeave: splitChanged ? promptSplit : undefined,
    episode, repository, episodeRef, revealEpisodeRef, revealLoadRef, loadEpisode, reviewStateSave,
    onLeaveGuardChange, onFullDataRevealHandlerChange, persistence, confirmRoomLeave, confirmationOpen: Boolean(confirmation), hasLocalEdits: Boolean(localEditIssue),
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
    confirmReveal: onConfirm => openConfirm({
      title: "查看这份记录的后续行情？",
      message: "这份记录的进度晚于当前回放。继续会显示当时的行情和成交，返回后会标明已看过后续行情。",
      confirmLabel: "继续查看记录",
      onConfirm,
    }),
  });
  const handleExecutionSelectAndOpen = useCallback((executionId: string) => {
    const fill = chartExecutions.find(item => item.id === executionId);
    if (!document || !fill || editingSnapshotId || !decisionForExecution(document, executionId)) return;
    handleExecutionSelect(executionId);
    setInspection({
      episodeId: episode.id, instrumentId: fill.instrument.id, executionId,
      requestId: `fill-${++locateSequence.current}`, allowTimeAnchor: true,
    });
    openPlanAndCloseMore();
  }, [chartExecutions, document, editingSnapshotId, episode.id, handleExecutionSelect, openPlanAndCloseMore]);
  const inspecting = !editingSnapshotId && !historyMode && phase === "holding" &&
    inspection?.episodeId === episode.id && inspection.executionId === replay?.executionCursor &&
    currentDecision?.executionIds.includes(inspection.executionId) && revealedExecutionIds.has(inspection.executionId);
  useLayoutEffect(() => {
    if (!inspecting || !planOpen) return;
    const editor = workspaceElementRef.current?.querySelector<HTMLTextAreaElement>(".recall-stage-note__input");
    editor?.closest(".recall-plan-sidebar")?.scrollTo?.({ top: 0 });
    editor?.focus({ preventScroll: true });
  }, [inspection, inspecting, planOpen]);
  const { switchPhase: applyPhase } = useRecallPhase({ ...workingOptions, episode, dirtyRef, loading: episodeUnavailable, takeWorkingGraph });
  const switchPhase = (next: RecallPhase) => {
    if (next !== "post-review" || phase === next) return applyPhase(next);
    setPlaying(false);
    openConfirm({
      title: "进入事后复盘？",
      message: "将显示这个回合的全部行情和成交。返回回放后，会标明你已看过后续行情。进入后仍可编辑，不会自动完成复盘。",
      confirmLabel: "进入事后复盘",
      onConfirm: () => applyPhase(next),
    });
  };
  const { nextDecision, nextBar, toggleHistory, changeTimeframe } = useRecallPlayback({
    ...workingOptions, episode, eventReplaySource, allCandles, frozenExecutionOrder, playing: playing && !episodeUnavailable,
    speed, onTimeframeChange,
    setWorking, setPhaseResolutionNotice, setSnapshotEditDirty,
  });

  function closeStats() {
    setStatsOpen(false);
    workspaceElementRef.current?.querySelector<HTMLButtonElement>('[aria-label="复盘工具"]')?.focus({ preventScroll: true });
  }

  function chooseDrawingTool(tool: DrawingTool) {
    if (graphReadOnly) return;
    setLayersOpen(false);
    setPlaying(false);
    if (tool !== "cursor") {
      setDrawingsHidden(false);
      setSelectedDrawingId(null);
    }
    setActiveTool(tool);
  }

  const { handleWorkspaceKeyDown, openShortcuts, closeShortcuts, shortcutsOpen, shortcutCloseRef } = useRecallShortcuts({
    pause: () => setPlaying(false),
    modalOpen: Boolean(confirmation || splitDrafts) || exportOpen || cutoffOpen || changesOpen,
    toggleLedger: () => toggleNavigation(true),
    selectLine: chooseDrawingTool,
    toggleRecord: () => updateRecallPanelState({ type: "toggle-plan", contentWidth: recallPanelContentWidth() }),
    closePanel: statsOpen ? closeStats : moreOpen ? () => updateRecallPanelState({ type: "toggle-more", contentWidth: recallPanelContentWidth() })
      : layersOpen ? () => setLayersOpen(false)
      : activeTool !== "cursor" ? () => setActiveTool("cursor")
      : selectedDrawingId && visibleDrawings.some(item => item.id === selectedDrawingId) ? () => setSelectedDrawingId(null)
      : navOpen && (!planOpen || panelState.lastDock === "ledger") ? () => toggleNavigation() : planOpen ? closePlan : undefined,
    replayReady: !episodeUnavailable && Boolean(replay),
    historyMode: showingFullHistory,
    navigationLocked: Boolean(editingSnapshotId) || phase === "post-review",
    canPlay: Boolean(replay && replay.revealedCandles.length < allCandles.length),
    changeDrawingHistory: redo => redo ? onRedo() : onUndo(),
    deleteDrawing: !graphReadOnly && !drawingsHidden && activeTool === "cursor" && selectedDrawingId &&
      visibleDrawings.some(item => item.id === selectedDrawingId && !item.locked && !item.hidden)
      ? () => {
          applyCommand({ type: "delete", id: selectedDrawingId });
          setSelectedDrawingId(null);
        }
      : undefined,
    selectText: () => chooseDrawingTool("text"),
    nextBar, nextDecision,
    previousBar: () => { if (replay) setWorking(eventReplaySource().rewindBar(replay)); },
    previousDecision: () => {
      if (!document || !replay || !chartExecutions.length) return;
      const previous = eventReplaySource().previousDecision(document.decisions, replay);
      const id = decisionForExecution(document, previous.executionCursor) ?? selectedDecisionId;
      setSelectedDecisionId(id);
      setWorking(previous, id);
    },
    togglePlaying: () => setPlaying(current => !current),
  });

  const { editSnapshot, leaveSnapshotEditNow: restoreWorkChart } = useRecallSnapshotEdit({
    chartHandleRef, drawingHistoryRef, snapshotEditBackupRef, pendingViewportRestoreRef,
    document, drawingHistory, replay, selectedDecisionId, timeframe, currentExecutions,
    snapshotEdit, editingSnapshotId, snapshotEditDirty, requestReveal, markDirty,
    setDocument, setError, setPlaying, setReplay, setEditingSnapshotId, setSnapshotEditDirty,
    setSnapshotCandles, setTimeframe, setSelectedDecisionId, setDrawingHistory,
  });

  const leaveSnapshotEditNow = useCallback(() => {
    setError(current => typeof current === "string" && /^(快照更新|快照版本冲突|当前快照已保存|截图文字可能被裁切)/.test(current) ? null : current);
    restoreWorkChart();
  }, [restoreWorkChart, setError]);

  const { capture, confirmCaptureWarnings, retain, updateSnapshot } = useRecallSnapshotCapture({
    persistence, chartHandleRef, drawingHistoryRef, episodeRef, setError, openConfirm,
    planHasError, structuredInputError, episode, replay, phase, timeframe, chartCandles,
    selectedDecisionId: blockedOwner ? null : selectedDecisionId, unmatchedDecisionIds, snapshotEdit, leaveSnapshotEditNow,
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
      const next = touchRecallDraft(mergeRecallDecisions(document, selectedDecisionIds));
      setDocument(next);
      // Update every cached phase graph, including the owner of the active drawing.
      restoreWorkingFromDocument(next, undefined, false);
      setSplitDrafts(null);
      setSelectedDecisionIds([]);
      markDirty();
      setError(null);
    } catch (mergeError) {
      setError(mergeError instanceof Error ? mergeError.message : "合并决策失败");
    }
  }, [setSelectedDecisionIds, setError, setDocument, document, markDirty, selectedDecisionIds, splitChanged, promptSplit, setSplitDrafts, restoreWorkingFromDocument]);

  function openSplit() {
    if (!document || !currentDecision || currentDecision.executionIds.length < 2 || splitDrafts) return;
    if (splitChanged) return promptSplit();
    beginSplit(document, currentDecision);
  }

  function applySplit() {
    if (!document || !currentDecision || !splitDrafts) return;
    try {
      const groups: RecallSplitGroup[] = splitDrafts.map((draft, index) => ({
        id: index === 0 ? currentDecision.id : draft.id.trim(),
        executionIds: draft.executionIds,
        snapshotIds: draft.snapshotIds,
      }));
      const next = touchRecallDraft(splitRecallDecision(document, currentDecision.id, groups));
      setDocument(next);
      restoreWorkingFromDocument(next, undefined, false);
      markDirty();
      setSplitDrafts(null);
      setError(null);
    } catch (splitError) {
      setError(splitError instanceof Error ? splitError.message : "拆分决策失败");
    }
  }

  const reassignReconciliationSnapshot = useCallback((snapshot: RecallSnapshot, decisionId: string) => {
    if (!document || !decisionId || !document.decisions.some((decision) => decision.id === decisionId && decision.executionIds.length > 0)) return;
    try {
      setDocument(touchRecallDraft(updateRecallSnapshot(document, { ...snapshot, decisionId })));
      markDirty();
      setError(null);
    } catch (reassignError) {
      setError(reassignError instanceof Error ? reassignError.message : "快照归属更新失败");
    }
  }, [setError, setDocument, document, markDirty]);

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
  }, [setError, setPhaseResolutionNotice, setDocument, document, markDirty, phase, restoreWorkingFromDocument]);

  const resolveReconciliation = useCallback(() => {
    if (!document?.reconciliation?.stale) return;
    try {
      planSaveField.current = null;
      setRetryAnchor(null);
      restoreSaveFocus.current = true;
      const resolved = resolveRecallReconciliation(document, {
        addedExecutionIds: document.reconciliation.addedExecutionIds,
        removedExecutionIds: document.reconciliation.removedExecutionIds,
        decisionIdsToRemove: reconciliationOrphans.map((decision) => decision.id),
      });
      setChangesOpen(false);
      // Removing empty decisions can renumber the destination in the previous notice.
      setPhaseResolutionNotice(null);
      const nextDocument = touchRecallDraft(resolved);
      setDocument(nextDocument);
      restoreWorkingFromDocument(nextDocument);
      markDirty();
      setError(null);
    } catch (resolveError) {
      restoreSaveFocus.current = false;
      setError(resolveError instanceof Error ? resolveError.message : "行情变更尚未处理完成");
    }
  }, [setRetryAnchor, setError, setChangesOpen, setPhaseResolutionNotice, setDocument, document, markDirty, reconciliationOrphans, restoreWorkingFromDocument]);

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
      <div className="recall-load-actions">
        <button type="button" className="recall-secondary-action" onClick={reloadEpisode}>重试读取复盘草稿</button>
        {returnAction}
      </div>
    </section>;
  }

  const reviewFailure = !reviewStateSave?.pending && reviewStateSave?.error;
  const saveStatus = conflict ? "版本冲突"
    : completionStatus === "checking" ? "核对中…"
    : completionStatus === "unconfirmed" || completionStatus === "retryable" ? "完成待核对"
    : draftFailure || reviewFailure ? "保存失败"
    : localEditIssue ? "未提交"
    : saving || dirty || reviewStateSave?.pending ? "保存中…" : document.revision > 0 ? "已保存" : "尚未保存";
  const canSeeSnapshot = (snapshot: RecallSnapshot) => {
    if (showingFullHistory || (!editingSnapshotId && phase === "post-review")) return true;
    if (Date.parse(snapshot.cursor) > Date.parse(replay.cursor)) return false;
    if (snapshot.executionCursor === NO_REVEALED_EXECUTIONS || revealedExecutionIds.has(snapshot.executionCursor)) return true;
    // Legacy timestamps include *all* fills at that instant, including ties.
    const time = Date.parse(snapshot.executionCursor);
    return Number.isFinite(time) && time <= Date.parse(replay.cursor) && currentExecutions.every(fill =>
      Date.parse(recallExecutionKnowledgeAt(fill)) > time || revealedExecutionIds.has(fill.id));
  };
  const visibleSnapshots = document.snapshots.filter(canSeeSnapshot);
  const ownerId = viewedSnapshot?.decisionId ?? selectedDecisionId ?? "global";
  // A precise execution can precede the aligned bar close. A close-time
  // comment is visible only once that market information has been revealed.
  const boundary = {
    cursor: viewedSnapshot || phase !== "holding" ? replay.cursor : marketRevealCursor(replay) ?? replay.cursor,
    executionCursor: replay.executionCursor,
  };
  const noteOwner = {
    phase: sidebarPhase,
    scope: ownerId === "global" ? "global" as const : "decision" as const,
    decisionId: ownerId,
  };
  const stageNotes = blockedOwner ? [] : selectRecallStageNotes(
    viewedSnapshot ? viewedSnapshot.notes?.map(note => ({ ...note, ...noteOwner })) : document.working.notes, {
      ...noteOwner, boundary,
      isExecutionVisible: ({ knowledgeCutoff: { executionCursor: cursor } }) => cursor === NO_REVEALED_EXECUTIONS || revealedExecutionIds.has(cursor) ||
        cursor === boundary.executionCursor,
    });
  // A merged decision can contain several executions on the same bar.
  // Never prefill the editor from another fill when inspecting a trade.
  const stageNote = inspecting
    ? stageNotes.find(note => note.knowledgeCutoff.executionCursor === boundary.executionCursor)
    : stageNotes[0];
  const writeNote = (text: string) => {
    if (graphReadOnly || editingSnapshotId || !selectedDecisionId || ownerId === "unassigned") return;
    setPlaying(false);
    const hasSeenFuture = document.working.hasSeenFuture === true;
    const source = hasSeenFuture ? "supplement" : "original";
    const sameContext = stageNote?.source === source && stageNote.knowledgeCutoff.cursor === boundary.cursor &&
      stageNote.knowledgeCutoff.executionCursor === boundary.executionCursor;
    const note = sameContext ? { ...stageNote, text, updatedAt: new Date().toISOString() }
      : createRecallStageNote({ ...noteOwner, knowledgeCutoff: boundary, text, hasSeenFuture, source });
    setDocument(current => current ? touchRecallDraft({ ...current, working: {
      ...current.working, notes: upsertRecallStageNote(current.working.notes, note),
    } }) : current);
    markDirty();
  };
  const unresolvedNotes = document.working.notes?.filter(note => note.decisionId === "unassigned" ||
    reconciliationOrphans.some(decision => decision.id === note.decisionId)) ?? [];
  const noteRepair = unresolvedNotes.map(note => <label key={note.id}>
    <span>笔记「{note.text.slice(0, 18)}」需要重新关联</span>
    <select aria-label={`重新关联笔记 ${note.text.slice(0, 18)}`} value="" onChange={event => {
      const decisionId = event.target.value;
      if (!decisionId) return;
      setDocument(touchRecallDraft({ ...document, working: { ...document.working,
        notes: upsertRecallStageNote(document.working.notes, { ...note, decisionId, scope: decisionId === "global" ? "global" : "decision" }),
      } }));
      markDirty();
    }}>
      <option value="">选择笔记归属</option><option value="global">全局总结</option>
      {document.decisions.map((decision, index) => decision.executionIds.length > 0 &&
        <option key={decision.id} value={decision.id}>决策 {index + 1}</option>)}
    </select>
  </label>);
  const decisionSnapshots = visibleSnapshots.filter(snapshot => snapshot.decisionId !== "global");
  const globalSnapshot = visibleSnapshots.find(snapshot => snapshot.decisionId === "global");
  const canReviewChanges = !showingFullHistory && !editingSnapshotId &&
    currentExecutions.every(fill => revealedExecutionIds.has(fill.id));
  const isListed = (decision: RecallDecision) =>
    showingFullHistory || decision.executionIds.some(id => revealedExecutionIds.has(id));
  const missingNotice = missingSnapshotNotice(document.decisions, missing, isListed, navOpen ? null : desktopPanels ? "展开交易列表" : "展开复盘导航");
  const missingDecision = document.decisions.find(item => missing.includes(item.id) && item.executionIds.length &&
    item.executionIds.every(id => revealedExecutionIds.has(id)));
  const completionIssue = editingSnapshotId ? "请先返回工作图，再捕获全局总结。"
    : conflict ? "版本冲突，请先重新载入。"
    : draftFailure || reviewFailure ? "请先重试保存。"
    : localEditIssue || (document.reconciliation?.stale ? "请在状态行打开「成交变更待核对」，处理后再完成。"
      : phase === "post-review" && episode.status !== "closed" ? "交易回合尚未清仓，暂不能保存并完成。"
      : missingNotice);
  const alertMessage = error === missingSnapshots
    ? showingFullHistory
      ? "请先返回回放，再补齐决策快照。"
      : missingNotice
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
  const lastBar = chartCandles.at(-1);
  const marketCutoff = lastBar ? candleKnowledgeAt(lastBar) : undefined;
  const alignedMarketCutoff = marketCutoff ? formatMarketCursor(marketCutoff, instrument.market) : "尚未揭示";

  const visibleExecution = chartExecutions.at(-1);
  const marketDetail = dataDetails.find(detail => (detail.nativeInterval === "1D") === daily);
  // Retention checks the whole decision, but a merged decision may include
  // later fills. Only explain gaps the user has already reached.
  const visibleGaps = unmatchedDecisionIds.size ? new Set(document.decisions
    .filter(decision => unmatchedDecisionIds.has(decision.id) && decision.executionIds.some(id =>
      revealedExecutionIds.has(id) && executionCandleIndex.get(id) === -1))
    .map(decision => decision.id)) : unmatchedDecisionIds;
  const snapshotBlockReason = selectedDecisionId && selectedDecisionId !== "global" && unmatchedDecisionIds.has(selectedDecisionId)
    ? visibleGaps.has(selectedDecisionId) ? unmatchedSnapshotReason : "暂不能保存这项决策的快照，仍可编辑草稿。"
    : undefined;
  const showGapDetails = !editingSnapshotId && !marketIssue && allCandles.length > 0 && visibleGaps.size > 0;
  const marketNotice = !editingSnapshotId && (marketIssue || !allCandles.length || visibleGaps.size > 0) && (
    <MarketReadNotice
      key={JSON.stringify([episode.id, timeframe])}
      timeframe={timeframe}
      provider={marketDetail?.providerLabel}
      issue={marketIssue}
      empty={!allCandles.length}
      unmatched={visibleGaps.size > 0}
      retry={onRetryMarketRead && (period => { setPlaying(false); return onRetryMarketRead(period); })}
    />
  );
  // A known fill can precede the close of the very first bar.
  const waitingForFirstBar = phase === "holding" && !historyMode && !editingSnapshotId &&
    !chartCandles.length && allCandles.length > 0;
  const fillBeforeFirstClose = waitingForFirstBar && visibleExecution &&
    executionCandleIndex.get(visibleExecution.id) === 0;
  const pendingClose = visibleExecution && !editingSnapshotId && phase === "holding" && !historyMode &&
    (executionCandleIndex.get(visibleExecution.id) ?? -1) >= chartCandles.length;
  const visibleExecutionCutoff = visibleExecution ? recallExecutionKnowledgeAt(visibleExecution) : undefined;
  const dateOnlyExecution = visibleExecution && !executionHasExactTime(visibleExecution);
  const executionCutoff = visibleExecutionCutoff ? dateOnlyExecution ? `${visibleExecutionCutoff.slice(0, 10)}（仅日期）` : formatMarketCursor(visibleExecutionCutoff, instrument.market) : "目前未显示成交";
  const crossesYear = marketCutoff && visibleExecutionCutoff && alignedMarketCutoff.slice(0, 4) !== executionCutoff.slice(0, 4);
  const alignedMarketCutoffShort = alignedMarketCutoff.slice(crossesYear ? 0 : 5, 16);
  const executionCutoffShort = visibleExecutionCutoff && !dateOnlyExecution ? executionCutoff.slice(crossesYear ? 0 : 5, 16) : executionCutoff;
  const replayCursorLabel = formatReplayCursor(replay.cursor);
  const replayZoneLabel = replayClientZoneLabel();
  const phaseLabel = sidebarPhase === "pre-entry" ? preEntryLabel : sidebarPhase === "holding" ? "持仓过程" : "事后复盘";
  const orphanSource = document.reconciliation?.stale && currentDecision && !currentDecision.executionIds.length
    ? JSON.stringify([episode.id, phase, currentDecision.id, document.reconciliation.removedExecutionIds]) : null;
  const phaseNotice = orphanSource && orphanSource !== dismissedPhaseSource
    ? `已从「${phaseLabel}」草稿恢复观察位置。原决策已无成交，图文仍保留，请在「成交变更待核对」中重新关联。`
    : phaseResolutionNotice;
  const returnToWorkspace = () => workspaceElementRef.current?.focus({ preventScroll: true });
  const selectedDecisionVisible = Boolean(currentDecision && isListed(currentDecision));
  // A selected decision can remain in local working state after rewinding. Do
  // not let its ordinal leak through the compact footer while its fill is
  // outside the current knowledge boundary.
  const recordLabel = selectedDecisionId === "global"
    ? "全局总结"
    : selectedDecisionVisible
      ? `决策 ${decisionNumber}`
      : currentDecision
        ? phaseLabel
        : "未选择";
  const fillSummary = visibleExecution
    ? `${visibleExecution.side === "buy" ? "买入" : "卖出"} ${visibleExecution.quantity} 股 × ${visibleExecution.price}`
    : undefined;
  const zoneLabel = marketZoneLabel(instrument.market);
  const observation = editingSnapshotId ? "正在编辑快照"
    : showingFullHistory ? "正在查看完整历史 · 只读"
    : phase === "post-review" ? "事后复盘"
    : !visibleExecution ? "入场前"
    : directionUncertain || !quantityAvailable ? "持仓待核对"
    : Number(position.quantity) !== 0 ? "持仓中"
    : displayEpisode.status === "closed" && chartExecutions.length === currentExecutions.length ? "已平仓" : "持仓待核对";
  const toggleHistoryView = () => {
    if (moreOpen) updateRecallPanelState({ type: "toggle-more", contentWidth: recallPanelContentWidth() });
    toggleHistory();
    window.requestAnimationFrame(() => {
      const selector = showingFullHistory ? ".recall-replay-more__summary" : ".recall-replay-cutoff button";
      workspaceElementRef.current?.querySelector<HTMLButtonElement>(selector)?.focus({ preventScroll: true });
    });
  };
  const replayCutoff = (
    <small className="recall-replay-cutoff" aria-label={showingFullHistory ? "完整历史" : `行情时间 ${alignedMarketCutoff}；${executionCutoff}`} aria-describedby={showingFullHistory ? undefined : "recall-replay-clock-details"}>
      {showingFullHistory ? <><History size={15} /><span className="recall-history-copy">本回合成交已全部显示</span><button type="button" onClick={toggleHistoryView}>返回回放</button></> : <><button
        type="button"
        ref={cutoffButton}
        title={alignedMarketCutoff}
        aria-haspopup="dialog"
        aria-expanded={cutoffOpen}
        onClick={() => { setPlaying(false); setCutoffOpen(open => !open); }}
      >{marketCutoff ? `最后可见 K 线 ${alignedMarketCutoffShort} ${zoneLabel}` : "暂无已收盘行情"}</button>
        <span id="recall-replay-clock-details" className="sr-only">{`最后可见 K 线 ${alignedMarketCutoff}；回放游标 ${replayCursorLabel}（${replayZoneLabel}）`}</span>
        <span title={executionCutoff}>{visibleExecutionCutoff ? `成交至 ${executionCutoffShort}` : executionCutoff}</span>
        {visibleExecution && <strong title={fillSummary} data-side={visibleExecution.side}>{fillSummary}</strong>}
        {pendingClose && <span>本周期尚未收盘</span>}
        {visibleExecution && !editingSnapshotId && phase !== "post-review" && <button type="button" aria-label="查看该笔记录" onClick={() => {
          handleExecutionSelectAndOpen(visibleExecution.id);
        }}>查看该笔记录</button>}</>}
    </small>
  );

  return (
    <>
    <section id="recall-room" ref={workspaceElementRef} className="recall-workspace trade-review-workspace--recall-frame" data-layout={focusMode ? "focus" : "standard"} aria-label="导入交易回忆复盘工作区" tabIndex={-1} onKeyDown={handleWorkspaceKeyDown}
      onPointerDownCapture={cancelSaveFocus} onKeyDownCapture={cancelSaveFocus}
      onClickCapture={event => {
        const control = (event.target as Element).closest("button, summary, [role=button]");
        if (playing && control && !control.matches(".recall-play, .recall-trades, .recall-plan-toggle, [aria-controls=recall-plan], .ledger-title button, .ledger-tabs button, .recall-speed button")) setPlaying(false);
      }}
      onFocusCapture={event => {
        const target = event.target;
        // Tabbing to Retry crosses other fields. Keep the edit target while the failure is visible.
        if (!draftFailure && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
          planSaveField.current = target instanceof HTMLInputElement
            && ["计划入场", "初始止损", "止盈目标"].includes(target.getAttribute("aria-label") ?? "") ? target : null;
          const label = planSaveField.current?.getAttribute("aria-label");
          setRetryAnchor(label ? { episodeId: episode.id, planOpen, label } : null);
        }
        if ((target as HTMLElement).matches("input, textarea, select:not([aria-label='回放速度']), [contenteditable=true]")) setPlaying(false);
      }}>
      <div className="recall-workspace-content" inert={Boolean(confirmation || exportOpen)}>
      <RecallHeader
        returnAction={returnAction}
        density={density}
        showMA={showMA}
        onToggleMA={() => setShowMA(current => !current)}
        onDensity={next => { setDensity(next); setDensityRequest(n => n + 1); }}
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
          onPausePlayback: () => setPlaying(false),
          onSelectInstrument: onInstrumentChange, layersOpen,
          layersDisabledReason: manageableDrawings.length === 0 ? "当前没有可管理绘图" : undefined,
          onToggleLayers: () => setLayersOpen(open => !open),
          onOpenShortcuts: () => openShortcuts(workspaceElementRef.current?.querySelector<HTMLButtonElement>('[aria-label="快捷键说明"]')), fullscreen, settings: displaySettings,
          onSettingsChange: next => {
            if (next.showVolume === showVolume) {
              onSettingsChange({ ...next, showVolume: settings.showVolume });
              return;
            }
            setShowVolume(next.showVolume);
            try {
              localStorage.setItem("recall.showVolume", String(next.showVolume));
              setVolumeError(null);
            } catch {
              setVolumeError("未能保存本机成交量偏好，刷新后可能恢复原设置。");
            }
          },
        }}
        evidenceSummary={evidenceSummary}
        evidencePublicationAvailable={Boolean(evidencePublication)}
        editingSnapshot={Boolean(editingSnapshotId)}
        blindEpisodeSelection={blindEpisodeSelection}
        conflict={conflict}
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
          saveRetryFocusTarget.current = "header";
          restoreSaveFocus.current = true;
          saveBlockedRef.current = false;
          setDraftFailure(null);
          void saveNow();
        }}
        onRetryReview={reviewStateSave?.retry}
        onEpisodeChange={onEpisodeChange}
        onToggleNavigation={() => onFocusedChange?.(!focusMode)}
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
        shortcutCloseRef={shortcutCloseRef}
        headerActions={headerActions && <RevealedExecutionIds.Provider value={revealedExecutionIds}>{headerActions}</RevealedExecutionIds.Provider>}
      />

      {tradeNature === "simulation" && (
        <div className="tradingview-replay-notice" data-testid="tradingview-replay-notice">
          <strong>模拟盘回放</strong>
          {simulationRunId && (
            <details className="tradingview-run-provenance">
              <summary>运行标识</summary>
              <code>{simulationRunId}</code>
            </details>
          )}
          {!visibleSourceReport && <span>沿用 TradingView 成交原日期，仅显示回放时点已知的行情和成交。</span>}
          {visibleSourceReport && (
            <div className="tradingview-source-report" data-testid="tradingview-source-report">
              <div>
                <span>TradingView 报告净盈亏</span>
                <strong className={Number(visibleSourceReport.netPnl) >= 0 ? "positive" : "negative"}>
                  {money(visibleSourceReport.netPnl, visibleSourceReport.currency ?? instrument.currency)}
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
              <small>仅供对照，不计入本地盈亏</small>
            </div>
          )}
        </div>
      )}

      {(alertMessage || phaseNotice || revisionDragError) && <div className="recall-notices">
        {alertMessage && <div className="recall-alert" role="alert"><CircleAlert size={16} /><span>{alertMessage}</span><button type="button" aria-label="关闭提示" onClick={() => { setError(null); returnToWorkspace(); }}><X size={14} /></button></div>}
        {phaseNotice && <div className="recall-alert" role="status"><span>{phaseNotice}</span>
          <button type="button" aria-label="关闭阶段提示" onClick={() => {
            setDismissedPhaseSource(orphanSource);
            setPhaseResolutionNotice(null);
            returnToWorkspace();
          }}><X size={14} /></button>
        </div>}
        {revisionDragError && <div className="recall-alert" role="alert"><span>{revisionDragError.replace(/。$/, "")}。计划线已恢复。</span>
          <button type="button" aria-label="关闭计划线提示" onClick={() => setRevisionDragError(null)}><X size={14} /></button>
        </div>}
      </div>}
      {changesOpen && document.reconciliation?.stale && (
        <div className="recall-confirm-backdrop" role="presentation">
        <section ref={changesDialogRef} className="recall-reconciliation" aria-label="行情变更处理" role="dialog" aria-modal="true">
          <div className="recall-reconciliation-heading">
            <strong>导入行情已有变更</strong>
            <button type="button" aria-label="关闭行情变更处理" onClick={() => setChangesOpen(false)}><X size={16} /></button>
          </div>
          {!canReviewChanges ? <span>请返回回放并揭示本回合全部成交后核对变更。核对前无法完成复盘。</span> : <>
          <span>请核对新增与移除的成交，处理失去关联的快照和草稿后再确认。</span>
          {noteRepair}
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
          <button type="button" className="recall-reconciliation-confirm" disabled={unresolvedNotes.length > 0 || reconciliationOrphans.some((decision) => document.snapshots.some((snapshot) => snapshot.decisionId === decision.id) || Object.values(document.working.phaseContexts ?? {}).some(context => context?.decisionId === decision.id))} onClick={resolveReconciliation}>确认已处理行情变更</button>
          </>}
        </section>
        </div>
      )}

      <div className={`recall-layout${navOpen ? "" : " nav-collapsed"}`}>
        <div className="recall-main">

          <div className="recall-phase-provenance recall-observation" role="status">
            <label className="recall-phase-label">{observation}
              {!showingFullHistory && !editingSnapshotId && <select aria-label="复盘阶段" value={phase}
                onChange={event => void switchPhase(event.target.value as RecallPhase)}>
                <option value="pre-entry">{preEntryLabel}</option>
                <option value="holding">持仓过程</option>
                <option value="post-review">事后复盘</option>
              </select>}
            </label>
            {document.reconciliation?.stale && (
              <button type="button" className="recall-changes-open" aria-haspopup="dialog"
                onClick={() => { setPlaying(false); setChangesOpen(true); }}>成交变更待核对</button>
            )}
            {replayCutoff}
            {showGapDetails && <MarketGapDetails>{marketNotice}</MarketGapDetails>}
            {!showingFullHistory && !editingSnapshotId && document.working.hasSeenFuture && <span>已看过后续行情</span>}
            {!showingFullHistory && blockedOwner && <span>{orphanSource ? "原决策待重新关联" : "所选记录晚于当前进度"}</span>}
            {geometry && !editingSnapshotId && <span className="recall-density-readout">{chartCandles.length ? geometry.count : 0} 根 · {geometry.spacing.toFixed(2)} px/根</span>}
          </div>
          {!document.reconciliation?.stale && canReviewChanges && unresolvedNotes.length > 0 &&
            <div className="recall-reconciliation-orphans">{noteRepair}</div>}
          {(chartSettingsError || volumeError) && <div className="recall-chart-settings-error" role="alert">
            <CircleAlert size={14} aria-hidden="true" /><span>{chartSettingsError}{volumeError}</span>
          </div>}

          <div className={`recall-chart-and-plan${planOpen ? " plan-open" : ""}`}><div className="recall-chart-shell">
            <DrawingToolbar
              layersOpen={layersOpen}
              onToggleLayers={() => setLayersOpen(open => !open)}
              readOnly={graphReadOnly}
              compact
              onFitPlanPrices={chartActionReady && planPriceLines.some(line => Number.isFinite(line.price) && line.price > 0)
                ? () => chartHandleRef.current?.fitPlanPrices?.() : undefined}
              activeTool={graphReadOnly ? "cursor" : activeTool}
              canUndo={canUndo}
              canRedo={canRedo}
              allLocked={allLocked}
              drawingsHidden={drawingsHidden}
              onToggleDrawings={() => {
                setActiveTool("cursor");
                setSelectedDrawingId(null);
                setDrawingsHidden(hidden => !hidden);
              }}
              onToolChange={chooseDrawingTool}
              onUndo={onUndo}
              onRedo={onRedo}
              onClear={onClear}
              onToggleLock={onToggleLock}
            />
            <RecallLedger key={episode.id} open={navOpen}
              episode={episode} episodes={episodePickerOptions} roundNumber={roundNumber}
              onEpisodeChange={onEpisodeChange} market={instrument.market} fills={chartExecutions}
              quantity={quantityAvailable ? String(position.quantity) : undefined}
              onClose={() => toggleNavigation()} onSelect={editingSnapshotId ? undefined : handleExecutionSelectAndOpen}
              selectedId={replay.executionCursor}
              onFirst={hasNextDecision && !editingSnapshotId && !historyMode && phase !== "post-review" ? nextDecision : undefined}>
              <RecallDecisionSidebar
                mobileRecordsOpen={mobileRecordsOpen}
                setMobileRecordsOpen={setMobileRecordsOpen}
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
                unmatchedDecisionIds={visibleGaps}
                isListed={isListed}
                selectedDecisionId={selectedDecisionId}
                replayExecutionCursor={replay.executionCursor}
                selectedDecisionIds={selectedDecisionIds}
                setSelectedDecisionIds={setSelectedDecisionIds}
                selectDecision={(id, options) => options?.boundaryExecutionId && revealedExecutionIds.has(options.boundaryExecutionId)
                  ? handleExecutionSelectAndOpen(options.boundaryExecutionId) : selectDecision(id, options)}
                merge={() => {
                  setPlaying(false);
                  openConfirm({
                    title: `合并这 ${selectedDecisionIds.length} 项决策？`,
                    message: `成交、快照、绘图和笔记将合并到最先勾选的决策 ${document.decisions.findIndex(item => item.id === selectedDecisionIds[0]) + 1}。原始成交不变。合并后请核对计划和退出评价。`,
                    confirmLabel: "确认合并",
                    onConfirm: merge,
                  });
                }}
                currentDecision={currentDecision}
                openSplit={openSplit}
                splitDrafts={splitDrafts}
                setSplitDrafts={setSplitDrafts}
                applySplit={applySplit}
              />
            </RecallLedger>
            <div className="recall-chart-column">
              <MarketDataPopover
                open={cutoffOpen}
                cutoffLabel={alignedMarketCutoff}
                replayCursorLabel={replayCursorLabel}
                details={dataDetails}
                onRefresh={onRefreshMarketData}
                refreshDisabledReason={undefined}
                triggerRef={cutoffButton}
                onClose={() => setCutoffOpen(false)}
              />
              <ReplayChartWithHandle
                fullHistory={showingFullHistory}
                onInspectExecution={() => setPlaying(false)}
                avoidMarkerCandleOverlap
                quoteMarket={instrument.market}
                density={editingSnapshotId ? undefined : density}
                densityRequest={densityRequest}
                showMA={showMA}
                onGeometryChange={setGeometry}
                phaseKey={phase}
                episodeId={episode.id}
                timeframe={timeframe}
                viewportKey={JSON.stringify([episode.id, editingSnapshotId, timeframe, chartCandles[0]?.time, chartCandles.at(-1)?.time])}
                candles={chartCandles}
                executions={markerExecutions}
                positionEvents={markerExecutions.flatMap(fill => fill.source.positionEvents?.filter(event =>
                  event.accountId === fill.accountId && event.kind === "ipo" && Number(event.quantity) > 0
                ) ?? [])}
                focusRange={{ start: displayEpisode.startedAt, end: editingSnapshotId ? replay.cursor : episode.endedAt ?? replay.cursor }}
                cursor={replay.cursor}
                revealRequest={revealRequest}
                locateRequest={inspecting ? inspection : undefined}
                averageCost={pnlAvailable ? Number(position.averageCost) : 0}
                drawingsHidden={drawingsHidden}
                drawingsReadOnly={graphReadOnly}
                drawings={visibleDrawings}
                activeTool={graphReadOnly ? "cursor" : activeTool}
                settings={pnlAvailable ? displaySettings : { ...displaySettings, showAverageCost: false }}
                selectedDrawingId={selectedDrawingId}
                planPriceLines={planPriceLines}
                hidePlanPriceAction
                planLinesEditable={!graphReadOnly && chartPlanEditable}
                onPlanPriceChange={changePlanPrice}
                onPlanPriceSelect={selectPlanPrice}
                onPlanInteractionStart={() => setPlaying(false)}
                onExecutionSelect={handleExecutionSelectAndOpen}
                plannedRiskAmount={undefined}
                currency={instrument.currency}
                onSelectDrawing={id => {
                  if (id) setPlaying(false);
                  setSelectedDrawingId(id);
                }}
                onCommand={handleDrawingCommand}
                onReady={handleChartReadyWithGlobal}
              />
              {marketNotice && !showGapDetails && marketNotice}
              {fillBeforeFirstClose && !visibleDrawings.length && <p className="recall-chart-empty">已有成交，尚无完整 K 线</p>}
              {waitingForFirstBar && !visibleDrawings.length && !marketCutoff && replay.executionCursor === NO_REVEALED_EXECUTIONS && (
                <p className="recall-chart-empty">尚未揭示 K 线，点击「下一根 K 线」后可添加标注</p>
              )}
              {layersOpen && (
                <div className="recall-drawing-layers" role="region" aria-label="绘图图层面板">
                  <div className="recall-drawing-layers__heading">
                    <strong>绘图图层 · {manageableDrawings.length}</strong>
                    <button type="button" aria-label="关闭绘图图层" onClick={() => setLayersOpen(false)}>
                      <X size={16} aria-hidden="true" />
                    </button>
                  </div>
                  <DrawingLayersPanel onClose={() => setLayersOpen(false)} readOnly={graphReadOnly} drawings={manageableDrawings} onCommand={applyCommand} onSelectDrawing={setSelectedDrawingId} selectedDrawingId={selectedDrawingId} />
                </div>
              )}
            </div>
          </div>

          <RecallStagePanels
            onOpenLedger={() => {
              if (!navOpen) toggleNavigation(true);
              workspaceElementRef.current?.querySelector<HTMLButtonElement>(".ledger-tabs button")?.click();
            }}
            revealedCount={chartExecutions.length}
            noteBoundary={boundary}
            stageNote={stageNote}
            commentSide={inspecting ? visibleExecution?.side : undefined}
            onChangeStageNote={graphReadOnly || editingSnapshotId || !selectedDecisionId ? undefined : writeNote}
            recordLabel={inspecting && visibleExecution ? `${visibleExecution.side === "buy" ? "买入" : "卖出"} · ${dateOnlyExecution
              ? visibleExecution.executedAt.slice(0, 10) : formatMarketCursor(visibleExecution.executedAt, instrument.market).slice(5, 19)}` : recordLabel}
            onInspectFill={!editingSnapshotId && !showingFullHistory && phase === "holding" ? handleExecutionSelectAndOpen : undefined}
            latestExecution={visibleExecution}
            recordTitle={`${instrument.symbol}  /  ${inspecting && visibleExecution
              ? pendingClose ? "本周期尚未收盘" : executionCandleIndex.get(visibleExecution.id) === -1 ? "未匹配 K 线" :
                dateOnlyExecution ? visibleExecution.executedAt.slice(0, 10) : formatMarketCursor(visibleExecution.executedAt, instrument.market).slice(0, 10)
              : marketCutoff ? alignedMarketCutoff.slice(0, 10) : "尚无行情"}  /  ${timeframe}`}
            saveStatus={saveStatus}
            onAddText={graphReadOnly ? undefined : () => {
              chooseDrawingTool("text");
              if (!desktopPanels) closePlan();
            }}
            plan={{
              entryVerb, input: planInput, readOnly: graphReadOnly || planReadOnly, error: planEdit?.error,
              missingReason: snapshotPlanAmbiguous ? "此快照包含多个原计划，尚未明确所展示的计划；请按原决策查看对应留存。" : undefined,
              retained: Boolean(editingSnapshotId ? snapshotPlan : frozenPlan),
              onChange: editPlan, onClose: closePlan,
              knownQuantity: quantityAvailable ? position.quantity : undefined,
              failedPlanField: draftFailure ? failedPlanField : null,
              onRetryPlanSave: () => {
                saveRetryFocusTarget.current = "inline";
                restoreSaveFocus.current = true;
                saveBlockedRef.current = false;
                setDraftFailure(null);
                void saveNow();
              },
            }}
            phase={sidebarPhase}
            historyMode={showingFullHistory}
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
              nextBar, nextDecision, toggleHistory: showingFullHistory ? toggleHistoryView : () => openConfirm({
                title: "查看完整历史？",
                message: "将显示整个回合的行情与成交。返回回放后，会标明你已看过后续行情。",
                confirmLabel: "查看完整历史",
                onConfirm: toggleHistoryView,
              }), returnToPreEntry: () => void switchPhase("pre-entry"),
              enterPostReview: () => void switchPhase("post-review"),
            }}
            panels={{
              desktopPanels, planOpen, moreOpen, statsOpen, planToggleRef, replayCutoff, recordLabel,
              navOpen, toggleNavigation, speed, setSpeed,
              togglePlan: () => updateRecallPanelState({ type: "toggle-plan", contentWidth: recallPanelContentWidth() }),
              toggleMore: () => updateRecallPanelState({ type: "toggle-more", contentWidth: recallPanelContentWidth() }),
              closeStats,
            }}
            observation={{
              episodeId: episode.id, instrument, displayEpisode, chartExecutions,
              executionCount: currentExecutions.length, revealedExecutionIds, currentDecision,
              selectedDecisionId: blockedOwner ? null : selectedDecisionId, planInput, position, positionProjection, missingCapture,
              directionUncertain, quantityAvailable, pnlAvailable, latestCandle,
            }}
            records={{
              document, visibleSnapshots, canSeeSnapshot, saveStatus, deletedNotice, editingSnapshotId, snapshotEditDirty, snapshotBlockReason,
              decisionSnapshotCount: decisionSnapshots.length, hasGlobalSnapshot: Boolean(globalSnapshot),
              storyboardDisabled: saving || conflict || Boolean(draftFailure) || Boolean(editingSnapshotId),
              completionDisabled: document.status === "completed" && !dirty && !hasFormalDraft,
              completionStatus, completionIssue,
              locateMissing: missingDecision && missingNotice && completionIssue === missingNotice ? () => {
                updateRecallPanelState({ type: "toggle-more", contentWidth: recallPanelContentWidth() });
                selectDecision(missingDecision.id);
              } : undefined,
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
      settings={pnlAvailable ? displaySettings : { ...displaySettings, showAverageCost: false }}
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
