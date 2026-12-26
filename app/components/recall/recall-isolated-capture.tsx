"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
} from "react";

import type { ChartSettings } from "../../lib/storage/chart-settings";
import type { EpisodeViewport } from "../../lib/reviews/episode-viewport";
import type { ChartCapture, ChartHandle } from "../chart/replay-chart";
import { ReplayChart } from "../chart/replay-chart";
import type { PlanPriceLine } from "../chart/replay-chart-plan-lines";
import type { WorkingGraph } from "./recall-working-graph";

export type RecallIsolatedCaptureHandle = {
  capture: (graph: WorkingGraph) => Promise<ChartCapture>;
};

export type RecallIsolatedCaptureProps = {
  episodeId: string;
  settings: ChartSettings;
  currency: string;
  averageCost: number;
  planPriceLines?: PlanPriceLine[];
  focusRange?: EpisodeViewport;
  /** Read the visible chart's current physical size at capture time. */
  getVisibleChartSize?: () => { width: number; height: number } | undefined;
};

type PendingCapture = {
  id: number;
  graph: WorkingGraph;
  resolve: (capture: ChartCapture) => void;
  reject: (error: unknown) => void;
  timeoutId: number;
};

/**
 * A production ReplayChart kept outside the visible workspace. It only ever
 * receives facts from the supplied WorkingGraph, so a completion capture can
 * render the final graph without first revealing it in the user's chart.
 */
export const RecallIsolatedCapture = forwardRef<RecallIsolatedCaptureHandle, RecallIsolatedCaptureProps>(
  function RecallIsolatedCapture({ episodeId, settings, currency, averageCost, planPriceLines = [], focusRange, getVisibleChartSize }, ref) {
    const [graph, setGraph] = useState<WorkingGraph | null>(null);
    const [requestId, setRequestId] = useState(0);
    const [requestSize, setRequestSize] = useState<{ width: number; height: number }>();
    const [chartReady, setChartReady] = useState(false);
    const chartHandleRef = useRef<ChartHandle | null>(null);
    const pendingRef = useRef<PendingCapture | null>(null);
    const requestCounterRef = useRef(0);
    const processingRef = useRef(false);

    const onReady = useCallback((handle: ChartHandle | null) => {
      chartHandleRef.current = handle;
      setChartReady(Boolean(handle));
    }, []);

    const capture = useCallback((nextGraph: WorkingGraph) => {
      if (!nextGraph.replay.revealedCandles.length) {
        return Promise.reject(new Error("图表行情尚未就绪，无法生成独立截图"));
      }
      if (pendingRef.current) {
        return Promise.reject(new Error("独立图表截图正在进行"));
      }
      const id = requestCounterRef.current + 1;
      requestCounterRef.current = id;
      const captureSize = nextGraph.viewport ? undefined : getVisibleChartSize?.();
      const promise = new Promise<ChartCapture>((resolve, reject) => {
        const timeoutId = window.setTimeout(() => {
          const pending = pendingRef.current;
          if (!pending || pending.id !== id) return;
          pendingRef.current = null;
          // Release the processing gate as well as the chart handle. The
          // capture promise may be stuck in browser/canvas code; a later
          // request must still be able to retry with a fresh isolated chart.
          processingRef.current = false;
          chartHandleRef.current = null;
          setChartReady(false);
          setRequestSize(undefined);
          setGraph(null);
          reject(new Error("独立图表未在时限内就绪，截图未完成"));
        }, 8_000);
        pendingRef.current = { id, graph: nextGraph, resolve, reject, timeoutId };
      });
      setRequestSize(captureSize);
      setGraph(nextGraph);
      setRequestId(id);
      return promise;
    }, [getVisibleChartSize]);

    useImperativeHandle(ref, () => ({ capture }), [capture]);

    useEffect(() => {
      const pending = pendingRef.current;
      const handle = chartHandleRef.current;
      if (!pending || pending.id !== requestId || !graph || graph !== pending.graph || !chartReady || !handle || processingRef.current) return;
      processingRef.current = true;
      void (async () => {
        try {
          // ReplayChart's flush consumes pending lightweight-charts invalidations
          // synchronously. Restore only the isolated chart's saved viewport.
          await handle.flush();
          if (graph.viewport) handle.restoreViewport(graph.viewport);
          else handle.fitAll();
          await handle.flush();
          const result = await handle.capture();
          if (pendingRef.current?.id === pending.id) {
            window.clearTimeout(pending.timeoutId);
            pendingRef.current = null;
            chartHandleRef.current = null;
            setChartReady(false);
            setRequestSize(undefined);
            setGraph(null);
            pending.resolve(result);
          }
        } catch (error) {
          if (pendingRef.current?.id === pending.id) {
            window.clearTimeout(pending.timeoutId);
            pendingRef.current = null;
            chartHandleRef.current = null;
            setChartReady(false);
            setRequestSize(undefined);
            setGraph(null);
            pending.reject(error);
          }
        } finally {
          processingRef.current = false;
        }
      })();
    }, [chartReady, graph, requestId]);

    useEffect(() => () => {
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (pending) window.clearTimeout(pending.timeoutId);
      pending?.reject(new Error("独立图表已卸载，截图未完成"));
    }, []);

    if (!graph) return null;
    const width = Math.max(400, Math.round(graph.viewport?.width ?? requestSize?.width ?? 1280));
    const height = Math.max(180, Math.round(graph.viewport?.height ?? requestSize?.height ?? 520));
    const style: CSSProperties = {
      position: "fixed",
      left: "-100000px",
      top: 0,
      width,
      height,
      opacity: 0,
      pointerEvents: "none",
      overflow: "hidden",
      zIndex: -1,
      display: "flex",
      flexDirection: "column",
    };

    return (
      <div aria-hidden="true" inert data-recall-isolated-capture="true" style={style}>
        <ReplayChart
          episodeId={episodeId}
          timeframe={graph.timeframe}
          viewportKey={`isolated:${episodeId}:${graph.replay.cursor}:${graph.timeframe}`}
          candles={graph.replay.revealedCandles}
          executions={graph.replay.revealedExecutions}
          cursor={graph.replay.cursor}
          averageCost={averageCost}
          drawings={graph.drawings}
          activeTool="cursor"
          settings={settings}
          selectedDrawingId={null}
          plannedRiskAmount={undefined}
          currency={currency}
          planPriceLines={planPriceLines}
          hidePlanPriceAction
          planLinesEditable={false}
          focusRange={focusRange}
          onReady={onReady}
          onSelectDrawing={() => undefined}
          onCommand={() => undefined}
        />
      </div>
    );
  },
);
