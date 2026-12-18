import { candleKnowledgeAt, type Candle } from "../market/types";
import { replayCursorAt, replayExecutionAt } from "../import/statement-evidence";
import type { RecallDecision } from "../recall/types";
import type { TradeExecution } from "../trades/types";
import { mapExecutionsToCandles } from "./execution-markers";

export type RecallReplayMode = "replay" | "history";

/** Persisted marker for a valid replay state before the first fill. */
export const NO_REVEALED_EXECUTIONS = "__recall_before_first_execution__";

/**
 * `executionCursor` is a stable execution id whenever the cursor has been
 * advanced by Recall. Older drafts may contain a timestamp; those values are
 * still accepted and include every fill at or before that timestamp.
 */
export type RecallReplayCursor = {
  cursor: string;
  executionCursor: string;
  mode: RecallReplayMode;
  /** Last completed market candle knowledge boundary, independent of execution knowledge. */
  revealedCandleCursor?: string | null;
  revealedCandles: Candle[];
  revealedExecutions: TradeExecution[];
  currentCandle?: Candle;
};

export type RecallReplayInput = {
  candles: Candle[];
  executions: TradeExecution[];
  decisions: RecallDecision[];
};

function byTime(left: { time?: string; executedAt?: string }, right: { time?: string; executedAt?: string }) {
  return Date.parse(left.time ?? left.executedAt ?? "") - Date.parse(right.time ?? right.executedAt ?? "");
}

function sortedCandles(candles: Candle[]) {
  return [...candles].sort(byTime);
}

function replayCursorTime(cursor: string) {
  try {
    const parsed = Date.parse(replayCursorAt(cursor));
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  } catch {
    return Number.NaN;
  }
}

function executionKnowledgeTime(execution: TradeExecution) {
  return Date.parse(replayExecutionAt(execution));
}

/** Canonical knowledge boundary used by every Recall consumer. */
export function recallExecutionKnowledgeAt(execution: TradeExecution) {
  return replayExecutionAt(execution);
}

/** Canonical Recall order: knowledge time first, episode/source order on ties. */
export function orderedRecallExecutions(executions: readonly TradeExecution[]) {
  if (executions.length < 2) return [...executions];
  return executions
    .map((execution, index) => ({ execution, index, knowledgeTime: executionKnowledgeTime(execution) }))
    .sort((left, right) => {
      const leftTime = left.knowledgeTime;
      const rightTime = right.knowledgeTime;
      if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) {
        return leftTime - rightTime;
      }
      if (Number.isFinite(leftTime) !== Number.isFinite(rightTime)) {
        return Number.isFinite(leftTime) ? -1 : 1;
      }
      return left.index - right.index;
    })
    .map(({ execution }) => execution);
}

export function executionBoundaryForCursor(
  executions: readonly TradeExecution[],
  cursor: string,
): number {
  if (cursor === NO_REVEALED_EXECUTIONS) return -1;
  const ordered = orderedRecallExecutions(executions);
  const byId = ordered.findIndex((execution) => execution.id === cursor);
  if (byId >= 0) return byId;
  const cursorTime = replayCursorTime(cursor);
  if (!Number.isFinite(cursorTime)) return -1;
  return ordered.reduce(
    (last, execution, index) =>
      executionKnowledgeTime(execution) <= cursorTime ? index : last,
    -1,
  );
}

/**
 * Persisted drafts can retain an execution id that is beyond their knowledge
 * cursor. Navigation must use the visible prefix as its current boundary;
 * otherwise “next decision” treats a hidden target as already revealed.
 */
function visibleExecutionBoundaryForCursor(
  executions: readonly TradeExecution[],
  executionCursor: string,
  knowledgeCursor: string,
): number {
  const ordered = orderedRecallExecutions(executions);
  const boundary = executionBoundaryForCursor(ordered, executionCursor);
  if (boundary < 0) return -1;
  const cutoff = replayCursorTime(knowledgeCursor);
  if (!Number.isFinite(cutoff)) return -1;
  return ordered
    .slice(0, boundary + 1)
    .findLastIndex((execution) => executionKnowledgeTime(execution) <= cutoff);
}

export function executionsThroughCursor(
  executions: readonly TradeExecution[],
  cursor: string,
): TradeExecution[] {
  const ordered = orderedRecallExecutions(executions);
  const boundary = executionBoundaryForCursor(ordered, cursor);
  return boundary < 0 ? [] : ordered.slice(0, boundary + 1);
}

/**
 * Apply both Recall cutoffs. The execution cursor selects a stable prefix;
 * the knowledge cursor prevents an old draft or a same-bar decision from
 * making a later date-only fill visible early.
 */
export function visibleRecallExecutions(
  executions: readonly TradeExecution[],
  executionCursor: string,
  knowledgeCursor: string,
): TradeExecution[] {
  const ordered = orderedRecallExecutions(executions);
  const boundary = executionBoundaryForCursor(ordered, executionCursor);
  if (boundary < 0) return [];
  const cutoff = replayCursorTime(knowledgeCursor);
  if (!Number.isFinite(cutoff)) return [];
  return ordered
    .slice(0, boundary + 1)
    .filter((execution) => executionKnowledgeTime(execution) <= cutoff);
}

function latestCursor(...cursors: Array<string | undefined>) {
  let latest: string | undefined;
  let latestTime = Number.NEGATIVE_INFINITY;
  for (const cursor of cursors) {
    if (!cursor) continue;
    const time = Date.parse(cursor);
    if (!Number.isFinite(time)) continue;
    if (latest === undefined || time > latestTime) {
      latest = cursor;
      latestTime = time;
    }
  }
  return latest ?? cursors.find((cursor): cursor is string => Boolean(cursor)) ?? "";
}

export function recallMarketCursorForExecution(execution: TradeExecution, candle: Candle | undefined) {
  if (execution.source.timePrecision === "date-only") {
    // A normalized ISO anchor may describe the exchange close; a bare date has
    // no usable instant, so the mapped candle supplies only the market cutoff.
    return execution.executedAt.length === 10
      ? candle ? candleKnowledgeAt(candle) : undefined
      : execution.executedAt;
  }
  return execution.executedAt;
}

function completedCandleAtCursor(candle: Candle | undefined, cursor: string | undefined) {
  if (!candle || !cursor) return undefined;
  const cursorTime = Date.parse(cursor);
  const knowledgeTime = Date.parse(candleKnowledgeAt(candle));
  return Number.isFinite(cursorTime) && Number.isFinite(knowledgeTime) && knowledgeTime <= cursorTime
    ? candle
    : undefined;
}

function mappedCandleMap(candles: Candle[], executions: TradeExecution[]) {
  return new Map(
    mapExecutionsToCandles(candles, executions).map((mapping) => [mapping.executionId, mapping.candleTime]),
  );
}

/** Return the full candle containing an execution, when market data maps it. */
export function mapRecallExecutionToCandle(
  execution: TradeExecution,
  candles: Candle[],
): Candle | undefined {
  const mapped = mappedCandleMap(candles, [execution]).get(execution.id);
  if (mapped) return candles.find((candle) => candle.time === mapped);

  // A date-only source can be placed on a daily candle carrying its trading
  // date, but it cannot be assigned to an intraday candle from the normalized
  // `executedAt` anchor. Returning a fallback intraday mapping would recreate
  // the session-close leak this module is responsible for preventing.
  if (
    execution.source.timePrecision === "date-only" ||
    execution.source.sourceTimeKind === "date" ||
    execution.source.sourceTimeKind === "order" ||
    /^\d{4}-\d{2}-\d{2}$/.test(execution.executedAt)
  ) return undefined;

  // Daily data can still be useful when the provider omitted a knowledge
  // boundary. `mapExecutionsToCandles` already handles tradingDates; this
  // fallback only covers a candle whose range is expressed by its timestamps.
  const executionTime = Date.parse(execution.executedAt);
  if (!Number.isFinite(executionTime)) return undefined;
  return sortedCandles(candles).find((candle, index, ordered) => {
    const start = Date.parse(candle.time);
    const next = ordered[index + 1];
    const end = next ? Date.parse(next.time) : Date.parse(candleKnowledgeAt(candle));
    return Number.isFinite(start) && start <= executionTime && executionTime <= end;
  });
}

function firstExecution(decision: RecallDecision, executions: TradeExecution[]) {
  const order = orderedRecallExecutions(executions).map((execution, index) => ({ execution, index }));
  const ids = new Set(decision.executionIds);
  return order.find(({ execution }) => ids.has(execution.id));
}

function firstExecutionsById(ordered: Array<{ execution: TradeExecution; index: number }>) {
  const first = new Map<string, { execution: TradeExecution; index: number }>();
  for (const item of ordered) if (!first.has(item.execution.id)) first.set(item.execution.id, item);
  return first;
}

function firstDecisionExecution(decision: RecallDecision, firstById: Map<string, { execution: TradeExecution; index: number }>) {
  let first: { execution: TradeExecution; index: number } | undefined;
  for (const id of decision.executionIds) {
    const candidate = firstById.get(id);
    if (candidate && (!first || candidate.index < first.index)) first = candidate;
  }
  return first;
}

/**
 * Project market data onto what was knowable at a replay cursor. A persisted
 * cursor can fall inside a bar (for example after an imported execution), so
 * the bar remains useful for time alignment while its future OHLCV fields are
 * withheld until the provider's knowledge boundary.
 */
export function revealableCandlesThroughCursor(candles: Candle[], cursor: string): Candle[] {
  const cursorTime = Date.parse(cursor);
  if (!Number.isFinite(cursorTime)) return [];
  return sortedCandles(candles).filter((candle) => {
    const knowledgeTime = Date.parse(candleKnowledgeAt(candle));
    return Date.parse(candle.time) <= cursorTime && Number.isFinite(knowledgeTime) && knowledgeTime <= cursorTime;
  });
}

function result(
  candles: Candle[],
  executions: TradeExecution[],
  cursor: string,
  executionCursor: string,
  mode: RecallReplayMode = "replay",
  currentCandle?: Candle,
  marketCursor?: string,
): RecallReplayCursor {
  const revealedCandles = mode === "history"
    ? sortedCandles(candles)
    : marketCursor
      ? revealableCandlesThroughCursor(candles, marketCursor)
      : [];
  return {
    cursor,
    executionCursor,
    mode,
    revealedCandleCursor: mode === "history"
      ? revealedCandles.at(-1)
        ? candleKnowledgeAt(revealedCandles.at(-1)!)
        : null
      : marketCursor ?? null,
    currentCandle: mode === "history" ? currentCandle : completedCandleAtCursor(currentCandle, marketCursor),
    revealedCandles,
    revealedExecutions: mode === "history"
      ? orderedRecallExecutions(executions)
      : visibleRecallExecutions(executions, executionCursor, cursor),
  };
}

export function revealRecallDecision({
  candles,
  executions,
  decisions,
  decisionId,
}: RecallReplayInput & { decisionId: string }): RecallReplayCursor {
  const decision = decisions.find((candidate) => candidate.id === decisionId);
  if (!decision) throw new Error(`未知复盘决策 ${decisionId}`);
  const first = firstExecution(decision, executions);
  if (!first) throw new Error(`决策 ${decisionId} 没有对应成交`);
  const currentCandle = mapRecallExecutionToCandle(first.execution, candles);
  const marketCursor = recallMarketCursorForExecution(first.execution, currentCandle);
  return result(
    candles,
    executions,
    latestCursor(currentCandle ? candleKnowledgeAt(currentCandle) : undefined, replayExecutionAt(first.execution)),
    first.execution.id,
    "replay",
    currentCandle,
    marketCursor,
  );
}

export function nextRecallDecisionState({
  candles,
  executions,
  decisions,
  current,
}: RecallReplayInput & { current: RecallReplayCursor }): RecallReplayCursor {
  const ordered = orderedRecallExecutions(executions).map((execution, index) => ({ execution, index }));
  const firstById = firstExecutionsById(ordered);
  const currentIndex = visibleExecutionBoundaryForCursor(executions, current.executionCursor, current.cursor);
  const nextDecision = decisions
    .map((decision) => ({ decision, first: firstDecisionExecution(decision, firstById) }))
    .filter((item): item is { decision: RecallDecision; first: { execution: TradeExecution; index: number } } => Boolean(item.first))
    .filter((item) => item.first.index > currentIndex)
    .sort((left, right) => left.first.index - right.first.index)
    .at(0);
  if (!nextDecision) return current;
  const currentCandle = mapRecallExecutionToCandle(nextDecision.first.execution, candles);
  const marketCursor = recallMarketCursorForExecution(nextDecision.first.execution, currentCandle);
  return result(
    candles,
    executions,
    latestCursor(currentCandle ? candleKnowledgeAt(currentCandle) : undefined, replayExecutionAt(nextDecision.first.execution)),
    nextDecision.first.execution.id,
    "replay",
    currentCandle,
    marketCursor,
  );
}

export function previousRecallDecisionState({
  candles,
  executions,
  decisions,
  current,
}: RecallReplayInput & { current: RecallReplayCursor }): RecallReplayCursor {
  const ordered = orderedRecallExecutions(executions).map((execution, index) => ({ execution, index }));
  const firstById = firstExecutionsById(ordered);
  const visibleBoundary = visibleExecutionBoundaryForCursor(executions, current.executionCursor, current.cursor);
  const persistedBoundary = executionBoundaryForCursor(
    ordered.map(({ execution }) => execution),
    current.executionCursor,
  );
  const currentIndex = current.executionCursor === NO_REVEALED_EXECUTIONS
    ? ordered.length
    : visibleBoundary < 0
      ? persistedBoundary
      : visibleBoundary;
  const previousDecision = decisions
    .map((decision) => ({ decision, first: firstDecisionExecution(decision, firstById) }))
    .filter((item): item is { decision: RecallDecision; first: { execution: TradeExecution; index: number } } => Boolean(item.first))
    .filter((item) => item.first.index < currentIndex)
    .sort((left, right) => right.first.index - left.first.index)
    .at(0);
  if (!previousDecision) return current;
  const currentCandle = mapRecallExecutionToCandle(previousDecision.first.execution, candles);
  const marketCursor = recallMarketCursorForExecution(previousDecision.first.execution, currentCandle);
  return result(
    candles,
    executions,
    latestCursor(currentCandle ? candleKnowledgeAt(currentCandle) : undefined, replayExecutionAt(previousDecision.first.execution)),
    previousDecision.first.execution.id,
    "replay",
    currentCandle,
    marketCursor,
  );
}

function firstExecutionRanks(executions: TradeExecution[]): Map<string, number> {
  const ranks = new Map<string, number>();
  executions.forEach((execution, index) => {
    if (!ranks.has(execution.id)) ranks.set(execution.id, index);
  });
  return ranks;
}

/** Drawings follow the chart cursor even when no bars or fills are visible. */
export function recallCursorBeforeFirstBar(first: Candle, cursor: string): string {
  const before = new Date(Date.parse(first.time) - 1);
  // An invalid or out-of-range time cannot establish a safe earlier instant.
  return before.getTime() < Date.parse(cursor) ? before.toISOString() : cursor;
}

function rewindBeforeFirstBar(current: RecallReplayCursor): RecallReplayCursor {
  const cursor = recallCursorBeforeFirstBar(current.revealedCandles[0], current.cursor);
  return result([], [], cursor, NO_REVEALED_EXECUTIONS);
}

// Reopen state may carry an execution-aligned currentCandle; the chart's
// actual rewind target is the second-last revealed bar in the current source.
function rewindTarget(
  current: RecallReplayCursor,
  ordered: Candle[],
  ordinals?: ReadonlyMap<string, number>,
) {
  const savedTarget = current.revealedCandles.at(-2);
  if (!savedTarget || current.revealedCandleCursor === null) return undefined;
  const index = ordinals
    ? ordinals.get(savedTarget.time)
    : ordered.findIndex((bar) => bar.time === savedTarget.time);
  if (index === undefined || index < 0) return undefined;
  const candle = ordered[index];
  const knowledge = candleKnowledgeAt(candle);
  const knowledgeTime = Date.parse(knowledge);
  const cursorTime = Date.parse(current.cursor);
  const marketTime = current.revealedCandleCursor === undefined ? cursorTime : Date.parse(current.revealedCandleCursor);
  if (!(knowledgeTime <= cursorTime && knowledgeTime <= marketTime)) return undefined;
  return { candle, index, knowledge };
}

export function revealRecallBar({
  candles,
  executions,
  current,
}: Pick<RecallReplayInput, "candles" | "executions"> & { current: RecallReplayCursor }): RecallReplayCursor {
  const ordered = sortedCandles(candles);
  // A decision may align its chart cursor with a bar's close while its OHLCV
  // remains withheld. Advance from the last actually revealed candle, not
  // that alignment cursor, otherwise the first bar is skipped entirely.
  const lastRevealed = current.revealedCandles.at(-1);
  const currentIndex = lastRevealed
    ? ordered.findIndex((candle) => candle.time === lastRevealed.time)
    : -1;
  const nextCandle = ordered[currentIndex + 1];
  if (!nextCandle) return current;

  const orderedExecutionsList = orderedRecallExecutions(executions);
  const mappings = mappedCandleMap(candles, executions);
  const nextIndex = ordered.findIndex((candle) => candle.time === nextCandle.time);
  const nextKnowledge = candleKnowledgeAt(nextCandle);
  const throughBar = visibleRecallExecutions(executions, nextKnowledge, nextKnowledge);
  const throughMappedBar = orderedExecutionsList.filter((execution) => {
    const mapped = mappings.get(execution.id);
    const mappedIndex = mapped ? ordered.findIndex((candle) => candle.time === mapped) : -1;
    const mappedCandle = mappedIndex >= 0 ? ordered[mappedIndex] : undefined;
    return mappedIndex >= 0 && mappedIndex <= nextIndex && mappedCandle !== undefined &&
      executionKnowledgeTime(execution) <= Date.parse(candleKnowledgeAt(mappedCandle));
  });
  const ranks = firstExecutionRanks(orderedExecutionsList);
  const revealed = [...new Map([...throughBar, ...throughMappedBar].map((execution) => [execution.id, execution])).values()]
    .sort((left, right) => {
      const l = ranks.get(left.id) ?? -1;
      const r = ranks.get(right.id) ?? -1;
      return l - r;
    });
  const last = revealed.at(-1);
  return result(
    candles,
    executions,
    nextKnowledge,
    last?.id ?? current.executionCursor,
    "replay",
    nextCandle,
    nextKnowledge,
  );
}

/**
 * Move one complete candle backward while applying the same execution cutoff
 * as forward replay. A market rewind must never leave fills, holdings, or P/L
 * from a later candle visible.
 */
export function rewindRecallBar({
  candles,
  executions,
  current,
}: Pick<RecallReplayInput, "candles" | "executions"> & { current: RecallReplayCursor }): RecallReplayCursor {
  const revealedCount = current.revealedCandles.length;
  if (revealedCount === 0) return current;
  if (revealedCount === 1) return rewindBeforeFirstBar(current);
  const ordered = sortedCandles(candles);
  const target = rewindTarget(current, ordered);
  if (!target) return current;
  const { candle: previousCandle, index: previousIndex, knowledge: previousKnowledge } = target;

  const orderedExecutionsList = orderedRecallExecutions(executions);
  const mappings = mappedCandleMap(candles, executions);
  const throughKnowledge = visibleRecallExecutions(executions, previousKnowledge, previousKnowledge);
  const throughMappedBar = orderedExecutionsList.filter((execution) => {
    const mapped = mappings.get(execution.id);
    const mappedIndex = mapped ? ordered.findIndex((candle) => candle.time === mapped) : -1;
    const mappedCandle = mappedIndex >= 0 ? ordered[mappedIndex] : undefined;
    return mappedIndex >= 0 && mappedIndex <= previousIndex && mappedCandle !== undefined &&
      executionKnowledgeTime(execution) <= Date.parse(candleKnowledgeAt(mappedCandle));
  });
  const throughKnowledgeBeforeNextBar = throughKnowledge.filter((execution) => {
    const mapped = mappings.get(execution.id);
    if (!mapped) return true;
    return ordered.findIndex((candle) => candle.time === mapped) <= previousIndex;
  });
  const ranks = firstExecutionRanks(orderedExecutionsList);
  const revealed = [...new Map([...throughKnowledgeBeforeNextBar, ...throughMappedBar].map((execution) => [execution.id, execution])).values()]
    .sort((left, right) => {
      const l = ranks.get(left.id) ?? -1;
      const r = ranks.get(right.id) ?? -1;
      return l - r;
    });

  return result(
    candles,
    executions,
    previousKnowledge,
    revealed.at(-1)?.id ?? NO_REVEALED_EXECUTIONS,
    "replay",
    previousCandle,
    previousKnowledge,
  );
}

export function revealRecallHistory(
  candles: Candle[],
  executions: TradeExecution[],
): RecallReplayCursor {
  const orderedCandles = sortedCandles(candles);
  const last = orderedCandles.at(-1);
  const orderedExecutionsList = orderedRecallExecutions(executions);
  return result(
    candles,
    executions,
    last ? candleKnowledgeAt(last) : orderedExecutionsList.at(-1) ? recallExecutionKnowledgeAt(orderedExecutionsList.at(-1)!) : "",
    orderedExecutionsList.at(-1)?.id ?? "",
    "history",
    last,
    undefined,
  );
}

export function recallExecutionCandleIndex(
  candles: Candle[],
  executions: TradeExecution[],
): Map<string, number> {
  const ordered = sortedCandles(candles);
  const map = mappedCandleMap(candles, executions);
  return new Map(
    executions.map((execution) => [
      execution.id,
      map.has(execution.id)
        ? ordered.findIndex((candle) => candle.time === map.get(execution.id))
        : -1,
    ]),
  );
}

/** Prepared for a single observation sequence over stable input records. */
export function prepareRecallReplaySource(candles: Candle[], executions: TradeExecution[]) {
  let candleState: { ordered: Candle[]; ordinals: Map<string, number> } | undefined;
  let executionState: { ordered: TradeExecution[]; first: Map<string, { execution: TradeExecution; index: number }>; ranks: Map<string, number> } | undefined;
  let mappingState: Map<string, string> | undefined;
  let mappedLastRanks: number[] | null | undefined;
  let indexedKnowledge: number[] | undefined;
  const getCandles = () => {
    if (!candleState) {
      const ordered = sortedCandles(candles);
      const ordinals = new Map<string, number>();
      ordered.forEach((candle, index) => { if (!ordinals.has(candle.time)) ordinals.set(candle.time, index); });
      candleState = { ordered, ordinals };
    }
    return candleState;
  };
  const getExecutions = () => {
    if (!executionState) {
      const ordered = orderedRecallExecutions(executions);
      executionState = { ordered, first: firstExecutionsById(ordered.map((execution, index) => ({ execution, index }))), ranks: firstExecutionRanks(ordered) };
    }
    return executionState;
  };
  const getMappings = () => mappingState ??= mappedCandleMap(candles, executions);
  const mappedIndex = (id: string) => {
    const mapped = getMappings().get(id);
    return mapped ? getCandles().ordinals.get(mapped) ?? -1 : -1;
  };
  const boundary = (cursor: string) => {
    if (cursor === NO_REVEALED_EXECUTIONS) return -1;
    const { ordered, first } = getExecutions();
    const byId = first.get(cursor);
    if (byId) return byId.index;
    const cutoff = replayCursorTime(cursor);
    if (!Number.isFinite(cutoff)) return -1;
    return ordered.reduce((last, execution, index) => executionKnowledgeTime(execution) <= cutoff ? index : last, -1);
  };
  const visible = (executionCursor: string, cursor: string) => {
    const { ordered } = getExecutions();
    const last = boundary(executionCursor);
    if (last < 0) return [];
    const cutoff = replayCursorTime(cursor);
    return !Number.isFinite(cutoff) ? [] : ordered.slice(0, last + 1).filter((execution) => executionKnowledgeTime(execution) <= cutoff);
  };
  const visibleForBar = (executionCursor: string, cursor: string) => {
    if (!indexedKnowledge) return visible(executionCursor, cursor);
    if (executionCursor === NO_REVEALED_EXECUTIONS) return [];
    const { ordered, first } = getExecutions();
    const lastAt = (cutoff: number) => {
      if (!Number.isFinite(cutoff)) return -1;
      let low = 0;
      let high = indexedKnowledge!.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        const time = indexedKnowledge![middle];
        if (Number.isFinite(time) && time <= cutoff) low = middle + 1;
        else high = middle;
      }
      return low - 1;
    };
    const byId = first.get(executionCursor);
    const boundaryIndex = byId ? byId.index : lastAt(replayCursorTime(executionCursor));
    if (boundaryIndex < 0) return [];
    const last = Math.min(boundaryIndex, lastAt(replayCursorTime(cursor)));
    return last < 0 ? [] : ordered.slice(0, last + 1);
  };
  const visibleBoundary = (current: RecallReplayCursor) => {
    const { ordered } = getExecutions();
    const last = boundary(current.executionCursor);
    if (last < 0) return -1;
    const cutoff = replayCursorTime(current.cursor);
    if (!Number.isFinite(cutoff)) return -1;
    return ordered.slice(0, last + 1).findLastIndex((execution) => executionKnowledgeTime(execution) <= cutoff);
  };
  const project = (cursor: string, executionCursor: string, currentCandle?: Candle, marketCursor?: string, barIndexReady = false): RecallReplayCursor => {
    const cutoff = marketCursor ? Date.parse(marketCursor) : NaN;
    const revealedCandles = Number.isFinite(cutoff) ? getCandles().ordered.filter((candle) => {
      const knowledge = Date.parse(candleKnowledgeAt(candle));
      return Date.parse(candle.time) <= cutoff && Number.isFinite(knowledge) && knowledge <= cutoff;
    }) : [];
    return { cursor, executionCursor, mode: "replay", revealedCandleCursor: marketCursor ?? null,
      currentCandle: completedCandleAtCursor(currentCandle, marketCursor), revealedCandles,
      revealedExecutions: barIndexReady ? visibleForBar(executionCursor, cursor) : visible(executionCursor, cursor) };
  };
  const decisionTarget = (decisions: RecallDecision[], current: RecallReplayCursor, direction: 1 | -1) => {
    const { ordered, first } = getExecutions();
    const visibleIndex = visibleBoundary(current);
    const persistedBoundary = direction === -1 ? boundary(current.executionCursor) : -1;
    const currentIndex = direction === 1 ? visibleIndex : current.executionCursor === NO_REVEALED_EXECUTIONS
      ? ordered.length : visibleIndex < 0 ? persistedBoundary : visibleIndex;
    let target: { execution: TradeExecution; index: number } | undefined;
    for (const decision of decisions) {
      const candidate = firstDecisionExecution(decision, first);
      if (!candidate || (direction === 1 ? candidate.index <= currentIndex : candidate.index >= currentIndex)) continue;
      if (!target || (direction === 1 ? candidate.index < target.index : candidate.index > target.index)) target = candidate;
    }
    return target;
  };
  const decisionState = (execution: TradeExecution) => {
    const currentCandle = mapRecallExecutionToCandle(execution, candles);
    return { currentCandle, marketCursor: recallMarketCursorForExecution(execution, currentCandle),
      cursor: latestCursor(currentCandle ? candleKnowledgeAt(currentCandle) : undefined, replayExecutionAt(execution)),
      executionCursor: execution.id };
  };
  const applyDecision = (execution: TradeExecution) => {
    const state = decisionState(execution);
    return project(state.cursor, state.executionCursor, state.currentCandle, state.marketCursor);
  };
  const stepDecision = (decisions: RecallDecision[], current: RecallReplayCursor, direction: 1 | -1) => {
    const target = decisionTarget(decisions, current, direction);
    return target ? applyDecision(target.execution) : current;
  };
  const union = (knowledge: TradeExecution[], barIndex: number) => {
    const { ordered: orderedExecutions, ranks } = getExecutions();
    const { ordered } = getCandles();
    const mapped = orderedExecutions.filter((execution) => {
      const i = mappedIndex(execution.id);
      return i >= 0 && i <= barIndex && executionKnowledgeTime(execution) <= Date.parse(candleKnowledgeAt(ordered[i]));
    });
    return [...new Map([...knowledge, ...mapped].map((execution) => [execution.id, execution])).values()]
      .sort((a, b) => (ranks.get(a.id) ?? -1) - (ranks.get(b.id) ?? -1));
  };
  // Only frozen ordinary execution records with ordinary candle time fields can
  // be evaluated ahead of their bar. Accessors and mutable executions retain the
  // original per-call evaluation order and exception timing.
  const mappedPrefix = () => {
    if (mappedLastRanks !== undefined) return mappedLastRanks;
    const { ordered: fills, ranks } = getExecutions();
    const { ordered: bars } = getCandles();
    const dataFields = (object: object, fields: string[]) =>
      Object.getPrototypeOf(object) === Object.prototype && fields.every((field) => {
        const descriptor = Object.getOwnPropertyDescriptor(object, field);
        return !descriptor || "value" in descriptor;
      });
    if (fills.length < 2 || !Object.isFrozen(executions) ||
      !fills.every((execution) => Object.isFrozen(execution) &&
        dataFields(execution, ["id", "executedAt", "source"]) &&
        typeof execution.id === "string" && typeof execution.executedAt === "string" &&
        execution.source && Object.isFrozen(execution.source) &&
        dataFields(execution.source, ["timePrecision", "displayTimePolicy", "positionEffect", "marketCalendarDate", "tradingDate", "sourceTimestampText", "sourceTimezone"]) &&
        [execution.source.timePrecision, execution.source.displayTimePolicy, execution.source.positionEffect,
          execution.source.marketCalendarDate, execution.source.tradingDate, execution.source.sourceTimestampText,
          execution.source.sourceTimezone].every((value) => value == null || typeof value === "string")) ||
      !bars.every((bar) => dataFields(bar, ["time", "knowledgeAt"]) && typeof bar.time === "string" &&
        (bar.knowledgeAt == null || typeof bar.knowledgeAt === "string"))) {
      mappedLastRanks = null;
      return null;
    }
    const prefix = Array<number>(bars.length).fill(-1);
    const knowledgeTimes: number[] = [];
    for (const execution of fills) {
      const time = executionKnowledgeTime(execution);
      knowledgeTimes.push(time);
      const i = mappedIndex(execution.id);
      if (i >= 0 && time <= Date.parse(candleKnowledgeAt(bars[i]))) {
        prefix[i] = Math.max(prefix[i], ranks.get(execution.id) ?? -1);
      }
    }
    for (let i = 1; i < prefix.length; i++) prefix[i] = Math.max(prefix[i], prefix[i - 1]);
    indexedKnowledge = knowledgeTimes;
    mappedLastRanks = prefix;
    return prefix;
  };
  return {
    revealBar(current: RecallReplayCursor) {
      const { ordered, ordinals: candleOrdinals } = getCandles();
      const last = current.revealedCandles.at(-1);
      const index = last ? candleOrdinals.get(last.time) ?? -1 : -1;
      const next = ordered[index + 1];
      if (!next) return current;
      getExecutions();
      getMappings();
      const knowledge = candleKnowledgeAt(next);
      const throughKnowledge = visibleForBar(knowledge, knowledge);
      const barIndex = candleOrdinals.get(next.time) ?? -1;
      const prefix = mappedPrefix();
      let lastId: string | undefined;
      if (prefix) {
        const { ordered: fills, ranks } = getExecutions();
        let lastRank = barIndex >= 0 ? prefix[barIndex] : -1;
        for (const execution of throughKnowledge) lastRank = Math.max(lastRank, ranks.get(execution.id) ?? -1);
        lastId = fills[lastRank]?.id;
      } else {
        lastId = union(throughKnowledge, barIndex).at(-1)?.id;
      }
      return project(knowledge, lastId ?? current.executionCursor, next, knowledge, true);
    },
    rewindBar(current: RecallReplayCursor) {
      const revealedCount = current.revealedCandles.length;
      if (revealedCount === 0) return current;
      if (revealedCount === 1) return rewindBeforeFirstBar(current);
      const { ordered, ordinals } = getCandles();
      const target = rewindTarget(current, ordered, ordinals);
      if (!target) return current;
      const { candle: previous, index, knowledge } = target;
      getExecutions();
      const mappings = getMappings();
      const through = visible(knowledge, knowledge).filter((execution) => !mappings.get(execution.id) || mappedIndex(execution.id) <= index);
      const last = union(through, index).at(-1);
      return project(knowledge, last?.id ?? NO_REVEALED_EXECUTIONS, previous, knowledge);
    },
    revealDecision(decisions: RecallDecision[], decisionId: string) {
      const decision = decisions.find((candidate) => candidate.id === decisionId);
      if (!decision) throw new Error(`未知复盘决策 ${decisionId}`);
      const target = firstDecisionExecution(decision, getExecutions().first);
      if (!target) throw new Error(`决策 ${decisionId} 没有对应成交`);
      return applyDecision(target.execution);
    },
    nextDecision: (decisions: RecallDecision[], current: RecallReplayCursor) => stepDecision(decisions, current, 1),
    previousDecision: (decisions: RecallDecision[], current: RecallReplayCursor) => stepDecision(decisions, current, -1),
    hasNextDecision(decisions: RecallDecision[], current: RecallReplayCursor) {
      const target = decisionTarget(decisions, current, 1);
      if (!target) return false;
      const state = decisionState(target.execution);
      return state.cursor !== current.cursor || state.executionCursor !== current.executionCursor;
    },
    executionCandleIndex() { getCandles(); getMappings(); return new Map(executions.map((execution) => [execution.id, mappedIndex(execution.id)])); },
  };
}

/** One owner retains only its current source; mutable records are observed on every use. */
export function createRecallReplaySourceSlot() {
  type Snapshot = { candle: Candle; values: unknown[]; dates: string[] | undefined };
  let executionIdentity: TradeExecution[] | undefined;
  let eligible = false;
  let candleIdentity: Candle[] | undefined;
  let snapshots: Snapshot[] = [];
  let source: ReturnType<typeof prepareRecallReplaySource> | undefined;
  const clear = () => { executionIdentity = undefined; eligible = false; candleIdentity = undefined; snapshots = []; source = undefined; };
  return {
    clear,
    observe(candles: Candle[], executions: TradeExecution[]) {
      if (executions !== executionIdentity) {
        executionIdentity = executions;
        eligible = Object.isFrozen(executions) && executions.every(execution =>
          Object.isFrozen(execution) && Object.isFrozen(execution.source) && Object.isFrozen(execution.instrument));
        source = undefined;
      }
      if (!eligible) { source = undefined; candleIdentity = undefined; snapshots = []; return prepareRecallReplaySource(candles, executions); }
      const values = (candle: Candle) => [candle.time, candle.knowledgeAt, candle.open, candle.high, candle.low, candle.close, candle.volume];
      const unchanged = source && candles === candleIdentity && candles.length === snapshots.length && candles.every((candle, index) => {
        const snapshot = snapshots[index];
        const current = values(candle);
        const dates = candle.tradingDates;
        return candle === snapshot.candle && current.every((value, i) => Object.is(value, snapshot.values[i])) &&
          (dates === undefined ? snapshot.dates === undefined : snapshot.dates !== undefined && dates.length === snapshot.dates.length && dates.every((date, i) => date === snapshot.dates![i]));
      });
      if (unchanged) return source!;
      candleIdentity = candles;
      snapshots = candles.map(candle => ({ candle, values: values(candle), dates: candle.tradingDates === undefined ? undefined : [...candle.tradingDates] }));
      source = prepareRecallReplaySource(candles, executions);
      return source;
    },
  };
}
