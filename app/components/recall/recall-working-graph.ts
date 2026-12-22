import { candleKnowledgeAt, type Candle, type Timeframe } from "../../lib/market/types";
import type { TimeframeAvailability } from "../../lib/market/availability";
import type {
  RecallDocument,
  RecallPhase,
  RecallWorkingContext,
} from "../../lib/recall/types";
import {
  executionBoundaryForCursor,
  executionsThroughCursor,
  mapRecallExecutionToCandle,
  orderedRecallExecutions,
  recallCursorBeforeFirstBar,
  recallExecutionKnowledgeAt,
  recallMarketCursorForExecution,
  revealRecallDecision,
  revealableCandlesThroughCursor,
  NO_REVEALED_EXECUTIONS,
  visibleRecallExecutions,
  type RecallReplayCursor,
} from "../../lib/replay/recall-replay";
import type { TradeExecution } from "../../lib/trades/types";

import { cloneDrawings, type ChartViewport } from "./recall-snapshot";
import type { NormalizedDrawing } from "../../lib/chart/drawings";

export type WorkingGraph = {
  otherTimeframeViews?: RecallWorkingContext["otherTimeframeViews"];
  drawings: NormalizedDrawing[];
  replay: RecallReplayCursor;
  timeframe: Timeframe;
  viewport?: ChartViewport;
};

/** Select a saved holding graph before React state has committed a replay transition. */
export function selectHoldingDrawings({
  phase,
  nextReplay,
  owner,
  phaseContexts,
}: {
  phase: RecallPhase;
  nextReplay: RecallReplayCursor;
  owner: string;
  phaseContexts?: Partial<Record<RecallPhase, RecallWorkingContext>>;
}): NormalizedDrawing[] | undefined {
  if (phase !== "pre-entry" || nextReplay.revealedExecutions.length === 0) return undefined;
  const saved = phaseContexts?.holding;
  return saved?.mode === (owner === "global" ? "global" : "decision") && saved.decisionId === owner
    ? saved.drawings
    : undefined;
}

export function matchingTimeframeViews(
  context: RecallWorkingContext | undefined,
  decisionId: string | null,
  timeframe: Timeframe,
  replay: RecallReplayCursor,
) {
  return context?.decisionId === (decisionId ?? "global")
    && context.timeframe === timeframe
    && context.cursor === replay.cursor
    && context.executionCursor === replay.executionCursor
    && context.revealedCandleCursor === (replayMarketCursor(replay) ?? null)
    ? context.otherTimeframeViews : undefined;
}

export function persistedEditingContext(
  mode: RecallWorkingContext["mode"],
  decisionId: RecallWorkingContext["decisionId"],
  graph: WorkingGraph,
): RecallWorkingContext {
  return {
    mode,
    decisionId: mode === "global" ? "global" : decisionId,
    drawings: cloneDrawings(graph.drawings),
    timeframe: graph.timeframe,
    cursor: graph.replay.cursor,
    executionCursor: graph.replay.executionCursor,
    revealedCandleCursor: replayMarketCursor(graph.replay) ?? null,
    ...(graph.viewport ? { viewport: graph.viewport } : {}),
    ...(graph.otherTimeframeViews ? { otherTimeframeViews: graph.otherTimeframeViews } : {}),
  };
}

const timeframes: Timeframe[] = ["15m", "1h", "4h", "1D", "1W"];

export function firstEnabledTimeframe(
  availability: TimeframeAvailability,
  candlesByTimeframe: Partial<Record<Timeframe, Candle[]>>,
): Timeframe {
  if (availability["1D"].enabled && (candlesByTimeframe["1D"]?.length ?? 0) > 0) return "1D";
  return timeframes.find((timeframe) => availability[timeframe].enabled && (candlesByTimeframe[timeframe]?.length ?? 0) > 0)
    ?? timeframes.find((timeframe) => availability[timeframe].enabled)
    ?? "1D";
}

export function timeframeCandles(
  timeframe: Timeframe,
  props: {
    importedTimelineCandles: Candle[];
    candlesByTimeframe?: Partial<Record<Timeframe, Candle[]>>;
  },
) {
  return props.candlesByTimeframe?.[timeframe] ?? props.importedTimelineCandles;
}

function executionIdsForDecision(document: RecallDocument, decisionId: string | "global" | null) {
  if (!decisionId || decisionId === "global") return [];
  return document.decisions.find((decision) => decision.id === decisionId)?.executionIds ?? [];
}

export function decisionForExecution(document: RecallDocument, executionId: string) {
  return document.decisions.find((decision) => decision.executionIds.includes(executionId))?.id;
}

export function currentDecisionExecution(
  document: RecallDocument,
  executions: TradeExecution[],
  selectedDecisionId: string | "global" | null,
) {
  const ids = new Set(executionIdsForDecision(document, selectedDecisionId));
  return executions.find((execution) => ids.has(execution.id));
}

export function replayStateIsLater(
  next: RecallReplayCursor,
  current: RecallReplayCursor,
  executions: TradeExecution[],
) {
  const currentExecutionBoundary = executionBoundaryForCursor(executions, current.executionCursor);
  const nextExecutionBoundary = executionBoundaryForCursor(executions, next.executionCursor);
  if (nextExecutionBoundary !== currentExecutionBoundary) {
    return nextExecutionBoundary > currentExecutionBoundary;
  }
  const currentTime = Date.parse(current.cursor);
  const nextTime = Date.parse(next.cursor);
  return Number.isFinite(nextTime) && (!Number.isFinite(currentTime) || nextTime > currentTime);
}

export function executionRankMap(executions: TradeExecution[]) {
  return new Map(orderedRecallExecutions(executions).map((execution, index) => [execution.id, index]));
}

export function firstDecisionInExecutionOrder(
  document: RecallDocument,
  executions: TradeExecution[],
  cachedOrder?: Map<string, number>,
) {
  const order = cachedOrder ?? executionRankMap(executions);
  return document.decisions
    .map((decision, decisionIndex) => ({
      decision,
      decisionIndex,
      firstIndex: Math.min(...decision.executionIds.map((id) => order.get(id) ?? Number.POSITIVE_INFINITY)),
    }))
    .filter((item) => Number.isFinite(item.firstIndex))
    .sort((left, right) => left.firstIndex - right.firstIndex || left.decisionIndex - right.decisionIndex)
    .at(0)?.decision;
}

/** The market cutoff is the last completed candle; execution knowledge stays separate. */
export function replayMarketCursor(replay: RecallReplayCursor): string | undefined {
  // New replay states carry this independently from the execution knowledge
  // cursor. An explicit null means that no market candle is known; only old
  // states without the field may infer it from their revealed candle list.
  if (replay.revealedCandleCursor !== undefined) return replay.revealedCandleCursor ?? undefined;
  const lastRevealed = replay.revealedCandles.at(-1);
  return lastRevealed ? candleKnowledgeAt(lastRevealed) : undefined;
}

export function marketRevealCursor(replay: RecallReplayCursor): string | undefined {
  return replay.mode === "history"
    ? replay.cursor
    : replayMarketCursor(replay) ?? replay.cursor;
}

function marketCursorForPersistedContext(
  context: RecallWorkingContext,
  executions: TradeExecution[],
  candles: Candle[],
) {
  if (context.revealedCandleCursor !== undefined) return context.revealedCandleCursor ?? undefined;
  if (context.executionCursor === NO_REVEALED_EXECUTIONS) return context.cursor;
  const boundaryExecution = executionsThroughCursor(executions, context.executionCursor).at(-1);
  if (!boundaryExecution) return context.cursor;
  return recallMarketCursorForExecution(
    boundaryExecution,
    mapRecallExecutionToCandle(boundaryExecution, candles),
  ) ?? context.cursor;
}

export function mapCursorToTimeframe(
  replay: RecallReplayCursor,
  executions: TradeExecution[],
  candles: Candle[],
) {
  const sorted = [...candles].sort((left, right) => Date.parse(left.time) - Date.parse(right.time));
  if (replay.mode === "history") {
    return {
      ...replay,
      revealedCandleCursor: sorted.at(-1) ? candleKnowledgeAt(sorted.at(-1)!) : null,
      revealedCandles: sorted,
      revealedExecutions: orderedRecallExecutions(executions),
      currentCandle: sorted.at(-1),
    };
  }
  // Keep the legacy fallback local to this projection: Astra's persisted
  // extraction exercises this mapper without the surrounding workspace.
  const marketCursor = replay.revealedCandleCursor !== undefined
    ? replay.revealedCandleCursor ?? undefined
    : replay.revealedCandles.at(-1)
      ? candleKnowledgeAt(replay.revealedCandles.at(-1)!)
      : undefined;
  const revealedCandles = marketCursor ? revealableCandlesThroughCursor(sorted, marketCursor) : [];
  const revealedExecutions = visibleRecallExecutions(executions, replay.executionCursor, replay.cursor);
  const lastExecution = revealedExecutions.at(-1);
  const mapped = lastExecution ? mapRecallExecutionToCandle(lastExecution, sorted) : undefined;
  const current = mapped && revealedCandles.some((candle) => candle.time === mapped.time)
    ? mapped
    : lastExecution
      ? undefined
      : revealedCandles.at(-1);
  return {
    ...replay,
    // Timeframe changes remap market data only. Keep both replay cursors at
    // their persisted boundary; an incomplete target bar must not promote
    // the knowledge cursor to its future provider cutoff.
    cursor: replay.cursor,
    revealedCandleCursor: marketCursor ?? null,
    revealedCandles,
    revealedExecutions,
    currentCandle: current,
  };
}

export function revealRecallExecutionBoundary(
  execution: TradeExecution,
  executions: TradeExecution[],
  candles: Candle[],
): RecallReplayCursor {
  const currentCandle = mapRecallExecutionToCandle(execution, candles);
  const knowledgeCursor = [
    recallExecutionKnowledgeAt(execution),
    currentCandle ? candleKnowledgeAt(currentCandle) : undefined,
  ].filter((value): value is string => Boolean(value)).sort((left, right) => Date.parse(left) - Date.parse(right)).at(-1)!;
  const marketCursor = recallMarketCursorForExecution(execution, currentCandle);
  return {
    cursor: knowledgeCursor,
    executionCursor: execution.id,
    mode: "replay",
    revealedCandleCursor: marketCursor ?? null,
    revealedCandles: marketCursor ? revealableCandlesThroughCursor(candles, marketCursor) : [],
    revealedExecutions: visibleRecallExecutions(executions, execution.id, knowledgeCursor),
    currentCandle: currentCandle && marketCursor && Date.parse(candleKnowledgeAt(currentCandle)) <= Date.parse(marketCursor)
      ? currentCandle
      : undefined,
  };
}

export function restorePersistedWorkingGraph(
  context: RecallWorkingContext,
  decisions: RecallDocument["decisions"],
  executions: TradeExecution[],
  candles: Candle[],
): WorkingGraph {
  const liveDecision = decisions.find(decision =>
    (context.decisionId === "global" || decision.id === context.decisionId)
    && decision.executionIds.some(id => executions.some(execution => execution.id === id)));
  const marketCursor = marketCursorForPersistedContext(context, executions, candles);
  const knownCandles = marketCursor ? revealableCandlesThroughCursor(candles, marketCursor) : [];
  // Removed decisions retain their drawings and owner until explicitly
  // reassigned. They must not reveal an unrelated decision's executions.
  const base: RecallReplayCursor = liveDecision ? revealRecallDecision({
    candles,
    executions,
    decisions,
    decisionId: liveDecision.id,
  }) : {
    cursor: context.cursor, executionCursor: NO_REVEALED_EXECUTIONS, mode: "replay",
    revealedCandleCursor: marketCursor ?? null,
    revealedCandles: knownCandles, revealedExecutions: [], currentCandle: knownCandles.at(-1),
  };
  const boundary = executionBoundaryForCursor(executions, context.executionCursor);
  const beforeFirst = context.executionCursor === NO_REVEALED_EXECUTIONS;
  // Older rewinds cleared the market and fills but left the drawing clock
  // at a completed bar. Preserve legitimate pre-entry and intrabar clocks.
  const clock = Date.parse(context.cursor);
  const first = beforeFirst && context.revealedCandleCursor === null && candles.length &&
    executions.some(execution => Date.parse(recallExecutionKnowledgeAt(execution)) <= clock)
    ? candles.reduce((a, b) => Date.parse(a.time) <= Date.parse(b.time) ? a : b)
    : undefined;
  const replay: RecallReplayCursor = {
    ...base,
    cursor: first && clock >= Date.parse(candleKnowledgeAt(first))
      ? recallCursorBeforeFirstBar(first, context.cursor)
      : context.cursor || base.cursor,
    executionCursor: boundary >= 0 || beforeFirst ? context.executionCursor : base.executionCursor,
    revealedCandleCursor: marketCursor ?? null,
    revealedExecutions: boundary >= 0
      ? visibleRecallExecutions(executions, context.executionCursor, context.cursor)
      : beforeFirst
        ? []
        : base.revealedExecutions,
    revealedCandles: knownCandles,
  };
  return {
    drawings: cloneDrawings(context.drawings),
    replay: mapCursorToTimeframe(replay, executions, candles),
    timeframe: context.timeframe,
    viewport: context.viewport,
    otherTimeframeViews: matchingTimeframeViews(context, context.decisionId, context.timeframe, replay),
  };
}
