import { useMemo } from "react";
import type { StatementEvent } from "../../lib/import/monthly-statement";
import type { Timeframe } from "../../lib/market/types";
import type { DemoReplayFrame } from "../../lib/demo/replay-frame";
import type { ReplaySnapshot } from "../../lib/replay/replay-engine";
import { calculatePositionPathMetrics } from "../../lib/replay/position-path-metrics";
import type { EpisodePlan } from "../../lib/reviews/types";
import type { TradeEpisode } from "../../lib/trades/types";
import type { ReviewChartViewModel } from "../review/review-chart-workspace";
import { ALL_TIMEFRAMES } from "./episode-timeline";
import { DEMO_INSTRUMENT, REVIEW_ID } from "./demo-session";

type DemoChartData = {
  snapshot: ReplaySnapshot;
  positionEvents: StatementEvent[];
};

type UseDemoChartModelParams = {
  legacyChartData: DemoChartData | null;
  frame: DemoReplayFrame;
  activeCursor: string;
  selectedEpisode?: TradeEpisode;
  activePlan?: EpisodePlan;
  timeframe: Timeframe;
  stepping: boolean;
  restoring: boolean;
  replayError: string | null;
};

export function useDemoChartModel({
  legacyChartData,
  frame,
  activeCursor,
  selectedEpisode,
  activePlan,
  timeframe,
  stepping,
  restoring,
  replayError,
}: UseDemoChartModelParams): ReviewChartViewModel | null {
  const activeMetrics = useMemo(
    () => {
      if (!legacyChartData) return null;

      // Demo snapshots are the progressively revealed ledger.  Derive the
      // holding bounds from that ledger rather than the chart's historical
      // start (or the complete episode, which can disclose future facts).
      const revealedExecutions = legacyChartData.snapshot.executions;
      const firstExecution = revealedExecutions[0];
      const holdingEndedAt = Number(legacyChartData.snapshot.position.quantity) === 0
        ? revealedExecutions.at(-1)?.executedAt
        : undefined;

      return calculatePositionPathMetrics({
        candles: frame.candles15m,
        executions: revealedExecutions,
        cursor: activeCursor,
        episodeStartedAt: firstExecution?.executedAt ?? activeCursor,
        episodeEndedAt: holdingEndedAt,
        plannedRiskAmount: activePlan?.plannedRiskAmount,
      });
    },
    [
      legacyChartData,
      frame.candles15m,
      activeCursor,
      activePlan?.plannedRiskAmount,
    ],
  );

  if (!legacyChartData || !activeMetrics) return null;

  return {
    source: "demo",
    episodeId: REVIEW_ID,
    instrument: DEMO_INSTRUMENT,
    timeframe,
    timeframeAvailability: ALL_TIMEFRAMES,
    cursor: activeCursor,
    focusedExecutions: selectedEpisode?.executions,
    candles: legacyChartData.snapshot.candles,
    executions: legacyChartData.snapshot.executions,
    positionEvents: legacyChartData.positionEvents,
    // Before the first post-fill close, both panels use the last fill price.
    // A previous session's close is chart history, not a mark for the new position.
    position: activeMetrics.current,
    pathMetrics: activeMetrics,
    canGoBack: frame.canGoBack && !stepping && !restoring,
    canGoForward: frame.canGoForward && !stepping && !restoring,
    canGoToNextExecution: frame.canGoForward && !stepping && !restoring,
    replayError,
    replayNotice: null,
    dataDetails: [
      {
        providerLabel: "内置演示数据",
        nativeInterval: "15m",
        coverageStart: frame.candles15m[0]?.time,
        coverageEnd: frame.candles15m.at(-1)?.time,
        status: "complete",
        availableTimeframes: ["15m", "1h", "4h", "1D", "1W"],
      },
    ],
    refreshDisabledReason:
      stepping || restoring ? "正在读取演示回放数据" : undefined,
  };
}
