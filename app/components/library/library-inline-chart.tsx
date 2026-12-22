"use client";

import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";

import type { ReplayChart } from "../chart/replay-chart";
import {
  createReplayChartLoad,
} from "./library-inline-chart-loader";

export type LibraryInlineChartProps = ComponentProps<typeof ReplayChart>;

type ChartLoadFallbackProps = {
  state: "loading" | "error";
  onRetry?: () => void;
};

function ChartLoadFallback({ state, onRetry }: ChartLoadFallbackProps) {
  return (
    <div
      className="library-chart-stage-fallback"
      role="status"
      aria-live={state === "error" ? "assertive" : "polite"}
      style={{
        boxSizing: "border-box",
        height: "calc(100% - 38px)",
        display: "grid",
        placeContent: "center",
        justifyItems: "center",
        gap: 8,
        color: "#adbbcf",
        fontSize: 12,
      }}
    >
      <span>{state === "loading" ? "正在加载图表…" : "图表加载失败"}</span>
      {state === "error" && onRetry && (
        <button type="button" className="secondary-action" onClick={onRetry}>
          重试
        </button>
      )}
    </div>
  );
}

type ChartLoadBoundaryProps = {
  children: ReactNode;
  onRetry: () => void;
};

type ChartLoadBoundaryState = {
  error: Error | null;
};

class ChartLoadBoundary extends Component<ChartLoadBoundaryProps, ChartLoadBoundaryState> {
  state: ChartLoadBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ChartLoadBoundaryState {
    return { error };
  }

  render() {
    return this.state.error
      ? <ChartLoadFallback state="error" onRetry={this.props.onRetry} />
      : this.props.children;
  }
}

function createLazyReplayChart() {
  return lazy(() => createReplayChartLoad().then(chartModule => ({ default: chartModule.ReplayChart })));
}

/**
 * The library's inline chart is the only chart branch that is optional on a
 * cold library visit. Keep the chart prop contract and mount point unchanged,
 * while moving the chart implementation out of the library route chunk.
 */
export function LibraryInlineChart(props: LibraryInlineChartProps) {
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [LazyReplayChart, setLazyReplayChart] = useState(createLazyReplayChart);
  const retry = useCallback(() => {
    setLoadAttempt(attempt => attempt + 1);
    setLazyReplayChart(createLazyReplayChart());
  }, []);

  return (
    <ChartLoadBoundary key={loadAttempt} onRetry={retry}>
      <Suspense fallback={<ChartLoadFallback state="loading" />}>
        <LazyReplayChart {...props} />
      </Suspense>
    </ChartLoadBoundary>
  );
}
