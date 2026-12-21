import { useCallback, useMemo } from "react";
import type { Timeframe } from "../../lib/market/types";
import type { RecallDocument, RecallPhase } from "../../lib/recall/types";
import { createRecallReplaySourceSlot } from "../../lib/replay/recall-replay";
import type { TradeEpisode } from "../../lib/trades/types";
import { executionRankMap, timeframeCandles } from "./recall-working-graph";

type ReplaySourceOptions = Parameters<typeof timeframeCandles>[1] & {
  episode: TradeEpisode;
  timeframe: Timeframe;
  document: RecallDocument | null;
  phase: RecallPhase;
};

export function useRecallReplaySource({
  episode, timeframe, document, phase, ...market
}: ReplaySourceOptions) {
  const allCandles = timeframeCandles(timeframe, market);
  const currentExecutions = episode.executions;
  const { slot } = useMemo(() => ({
    episodeId: episode.id, timeframe, slot: createRecallReplaySourceSlot(),
  }), [episode.id, timeframe]);
  // Re-observe at event time because candle arrays can change between renders.
  const eventReplaySource = useCallback(
    () => slot.observe(allCandles, currentExecutions),
    [slot, allCandles, currentExecutions],
  );

  const replaySource = eventReplaySource();
  const executionsAreFrozen = useMemo(() => Object.isFrozen(currentExecutions) && currentExecutions.every(execution =>
    Object.isFrozen(execution) && Object.isFrozen(execution.source)), [currentExecutions]);
  const hasDocument = Boolean(document);
  const frozenExecutionOrder = useMemo(() => phase === "pre-entry" && hasDocument && executionsAreFrozen
    ? executionRankMap(currentExecutions) : undefined, [currentExecutions, hasDocument, executionsAreFrozen, phase]);
  const executionCandleIndex = replaySource.executionCandleIndex();
  const unmatchedDecisionIds = useMemo(() => {
    if (!document) return new Set<string>();
    return new Set(
      document.decisions
        .filter((decision) => decision.executionIds.some((id) => executionCandleIndex.get(id) === -1))
        .map((decision) => decision.id),
    );
  }, [document, executionCandleIndex]);

  return {
    allCandles, currentExecutions, replaySource, eventReplaySource,
    frozenExecutionOrder, executionCandleIndex, unmatchedDecisionIds,
  };
}
