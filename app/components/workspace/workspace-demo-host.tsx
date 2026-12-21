"use client";

import { lazy, Suspense, useState, type ComponentProps, type ReactNode } from "react";
import type { DrawingTool } from "../../lib/chart/drawings";
import type { DemoReplayFrame } from "../../lib/demo/replay-frame";
import { createWorkspaceChartActions } from "./workspace-chart-actions";
import { REVIEW_ID } from "./demo-session";
import type { ReviewLayout } from "./use-review-layout";
import type { useWorkspacePlayback } from "./use-workspace-playback";

const LazyReviewChartWorkspace = lazy(() =>
  import("../review/review-chart-workspace").then(module => ({ default: module.ReviewChartWorkspace })),
);

export function useDemoChartTools() {
  const [activeTool, setActiveTool] = useState<DrawingTool>("cursor");
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [layersOpen, setLayersOpen] = useState(false);
  return { activeTool, selectedDrawingId, layersOpen, setActiveTool, setSelectedDrawingId, setLayersOpen };
}

type ChartProps = ComponentProps<typeof LazyReviewChartWorkspace>;
type DemoHostProps = {
  fallback: ReactNode;
  initialFrame: DemoReplayFrame;
  chartTools: ReturnType<typeof useDemoChartTools>;
  layout: Pick<ReviewLayout, "drawerOpen" | "setDrawerOpen">;
  playback: Pick<ReturnType<typeof useWorkspacePlayback>, "requestFrame" | "setPlaying"> & {
    setHistoryMode: NonNullable<ChartProps["onHistoryModeChange"]>;
  };
  actions: Omit<Parameters<typeof createWorkspaceChartActions>[0], keyof ReturnType<typeof useDemoChartTools>>;
  onClearLocation: () => void;
  chart: Pick<ChartProps,
    "model" | "revealRequest" | "playing" | "speed" | "drawingHistory" | "settings" |
    "instruments" | "review" | "visiblePlan" | "activePanelTab" | "locateRequest" |
    "onLocateResult" | "onEpisodeChange" | "onTimeframeChange" | "onSelectInstrument" |
    "onSpeedChange" | "onActivePanelTabChange" | "onSaveReview" | "reviewExtras"
  >;
};

export function WorkspaceDemoHost({
  fallback, chart, initialFrame, chartTools, layout, playback, actions, onClearLocation,
}: DemoHostProps) {
  const { model, settings, locateRequest } = chart;
  const { activeTool, selectedDrawingId, layersOpen, ...toolActions } = chartTools;
  const { requestFrame, setPlaying, setHistoryMode } = playback;
  function step(mode: "next" | "previous" | "next-execution") {
    setPlaying(false);
    void requestFrame(mode);
  }

  return (
    <Suspense fallback={fallback}>
      <LazyReviewChartWorkspace
        {...chart}
        episodeOptions={[{
          id: REVIEW_ID,
          label: "演示交易",
          startedAt: initialFrame.candles15m[0]?.time ?? initialFrame.cursor,
          status: model.executions.length && Number(model.position.quantity) === 0 ? "closed" : "open",
          contextLabel: model.executions.length ? undefined : "未成交",
        }]}
        activeTool={activeTool}
        selectedDrawingId={selectedDrawingId}
        layersOpen={layersOpen}
        drawerOpen={layout.drawerOpen}
        onDrawerOpenChange={layout.setDrawerOpen}
        {...createWorkspaceChartActions({
          ...actions,
          ...toolActions,
          setSettings: next => {
            if (typeof next !== "function" && !next.showExecutions) onClearLocation();
            actions.setSettings(next);
          },
        })}
        onRefreshMarketData={() => void requestFrame("restore")}
        onPrevious={() => step("previous")}
        onNext={() => step("next")}
        onNextExecution={() => step("next-execution")}
        onTogglePlay={() => setPlaying(value => !value)}
        onHistoryModeChange={mode => { setPlaying(false); setHistoryMode(mode); }}
        locateRequest={settings.showExecutions && model.executions.some(item => item.id === locateRequest?.executionId)
          ? locateRequest : undefined}
        onLocateTimeframeChange={chart.onTimeframeChange}
      />
    </Suspense>
  );
}
