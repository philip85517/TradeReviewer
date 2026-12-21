import { useCallback, useRef, useState } from "react";
import type { Timeframe } from "../../lib/market/types";
import type { RecallPhase, RecallWorkingContext } from "../../lib/recall/types";
import type { RecallReplayCursor } from "../../lib/replay/recall-replay";
import type { ReplayChartRevealRequest } from "../chart/replay-chart";
import type { ChartViewport } from "./recall-snapshot";
import type { WorkingGraph } from "./recall-working-graph";
import type { RecallChartHandle } from "./recall-workspace-types";

export type ViewportRestoreRequest = {
  viewport: ChartViewport;
  restoreWorking: boolean;
};

export type PhaseViewportRestoreRequest = ViewportRestoreRequest & {
  generation: number;
  phase: RecallPhase;
  timeframe: Timeframe;
  cursor: string;
};

export function canRestoreWorkingViewport(phase: RecallPhase, replay: RecallReplayCursor) {
  return (phase === "pre-entry" || phase === "holding")
    && replay.mode === "replay" && replay.revealedCandles.length > 0;
}

export function applyViewportRestore(handle: RecallChartHandle, request: ViewportRestoreRequest) {
  if (request.restoreWorking && handle.restoreWorkingViewport) {
    handle.restoreWorkingViewport(request.viewport);
  } else {
    handle.restoreViewport(request.viewport);
  }
}

export function useRecallViewport() {
  const chartHandleRef = useRef<RecallChartHandle | null>(null);
  const [chartActionReady, setChartActionReady] = useState(false);
  const pendingViewportGraphRef = useRef<WorkingGraph | null>(null);
  const revealRequestIdRef = useRef(0);
  const timeframeViewsRef = useRef<{ scope: string; windows: Partial<Record<Timeframe, ChartViewport>> } | null>(null);
  const historyWindowsRef = useRef<Partial<Record<Timeframe, ChartViewport>>>({});
  const pendingViewportRestoreRef = useRef<ChartViewport | null>(null);
  const queuedViewportRestoreRef = useRef<ViewportRestoreRequest | null>(null);
  const phaseViewportRestoreRef = useRef<PhaseViewportRestoreRequest | null>(null);
  const phaseViewportRestoreGenerationRef = useRef(0);
  const phaseViewportContextTransitionRef = useRef<Pick<PhaseViewportRestoreRequest, "phase" | "timeframe" | "cursor"> | null>(null);
  const globalWorkingContextRef = useRef<WorkingGraph | null>(null);
  const stageWorkingContextsRef = useRef(new Map<string, WorkingGraph>());
  const activeContextModeRef = useRef<RecallWorkingContext["mode"]>("global");
  const [revealRequest, setRevealRequest] = useState<ReplayChartRevealRequest>();
  const [phaseViewportRestoreToken, setPhaseViewportRestoreToken] = useState(0);

  // Before onReady, the requested window is more current than the handle.
  const readWorkingViewport = useCallback(() =>
    queuedViewportRestoreRef.current?.viewport ?? phaseViewportRestoreRef.current?.viewport
    ?? chartHandleRef.current?.getViewport(), []);

  const cancelPhaseViewportRestore = useCallback(() => {
    const hadPendingRestore = phaseViewportRestoreRef.current !== null;
    phaseViewportRestoreRef.current = null;
    phaseViewportContextTransitionRef.current = null;
    ++phaseViewportRestoreGenerationRef.current;
    if (hadPendingRestore) setPhaseViewportRestoreToken(token => token + 1);
  }, []);

  const requestReveal = useCallback((time: string | undefined, timeframeViewport?: ChartViewport | null) => {
    pendingViewportGraphRef.current = null;
    if (timeframeViewport === undefined) timeframeViewsRef.current = null;
    if (!time) return;
    // A queued restore belongs to the document that requested the reveal. A
    // later user reveal supersedes it before the chart is ready.
    queuedViewportRestoreRef.current = null;
    cancelPhaseViewportRestore();
    const id = revealRequestIdRef.current + 1;
    revealRequestIdRef.current = id;
    setRevealRequest(timeframeViewport === undefined ? { id, time } : { id, time, timeframeViewport });
  }, [cancelPhaseViewportRestore]);

  const restoreQueuedViewport = useCallback(() => {
    const request = queuedViewportRestoreRef.current;
    const handle = chartHandleRef.current;
    if (!request || !handle) return;
    // ReplayChart creates its lightweight-charts handle after an async SDK
    // import. Wait one paint after onReady so the chart's initial data/reveal
    // effects have committed before applying the persisted window.
    window.requestAnimationFrame(() => {
      if (queuedViewportRestoreRef.current !== request || chartHandleRef.current !== handle) return;
      queuedViewportRestoreRef.current = null;
      applyViewportRestore(handle, request);
    });
  }, []);

  const handleChartReady = useCallback((handle: RecallChartHandle | null) => {
    chartHandleRef.current = handle;
    setChartActionReady(Boolean(handle?.fitPlanPrices));
    if (!handle) return;
    if (activeContextModeRef.current === "global" && globalWorkingContextRef.current && !globalWorkingContextRef.current.viewport) {
      globalWorkingContextRef.current = { ...globalWorkingContextRef.current, viewport: handle.getViewport() };
    }
    restoreQueuedViewport();
    // The phase effect owns validity checks (phase, cursor, timeframe and
    // generation). A late chart handle only needs to wake that effect; it
    // must not apply a stale phase request directly from onReady.
    if (phaseViewportRestoreRef.current) setPhaseViewportRestoreToken(token => token + 1);
  }, [restoreQueuedViewport, setPhaseViewportRestoreToken]);

  return {
    readWorkingViewport, historyWindowsRef, chartHandleRef, chartActionReady, handleChartReady, requestReveal, revealRequest,
    restoreQueuedViewport, queuedViewportRestoreRef, pendingViewportRestoreRef, timeframeViewsRef,
    pendingViewportGraphRef, globalWorkingContextRef, stageWorkingContextsRef, activeContextModeRef,
    phaseViewportRestoreRef, phaseViewportRestoreGenerationRef, phaseViewportContextTransitionRef,
    phaseViewportRestoreToken, setPhaseViewportRestoreToken,
  };
}

export type RecallViewport = ReturnType<typeof useRecallViewport>;
