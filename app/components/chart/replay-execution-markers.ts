import type { Time } from "lightweight-charts";

import type { Candle } from "../../lib/market/types";
import type { StatementEvent } from "../../lib/import/monthly-statement";
import { isExecutionBackedIpoAllocation } from "../../lib/import/statement-evidence";
import type { ExecutionCandleMarker } from "../../lib/replay/execution-markers";
import type { TradeExecution } from "../../lib/trades/types";
import { tradeScopeKey } from "../../lib/trades/types";
import { formatBeijingDateTime } from "../../lib/replay/format-time";
import type { CanonicalChartMarker } from "./canonical-chart-capture";
import { chartTime, isTimeAnchoredExecution } from "./replay-chart-time";

/** The marker shape consumed by both live and canonical chart renderers. */
export type ReplayChartMarker = CanonicalChartMarker & {
  /** Source fills represented by this visual marker. */
  executionIds?: string[];
  fillCount?: number;
  side?: TradeExecution["side"];
};

export type ChartTimelineData = {
  time: Time;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  volume?: number;
};

/** Only the observation facts needed to derive markers. Kept structural so the
 * chart generation cache can remain in replay-chart without a runtime cycle. */
export type ReplayMarkerObservation = {
  valid: () => readonly Candle[];
  mapped: () => readonly ExecutionCandleMarker[];
};

function markerQuantity(execution: TradeExecution) {
  const quantity = Number(execution.quantity);
  return Number.isFinite(quantity) && quantity > 0 ? quantity : null;
}

type MarkerPositionState = {
  long: number;
  short: number;
  unknown: boolean;
  directionUnknown: boolean;
};

/** Convert a fill into a position delta without changing the source fact. */
function markerDelta(execution: TradeExecution) {
  const quantity = markerQuantity(execution);
  if (quantity === null) return null;
  switch (execution.source.positionEffect) {
    case "open-long": return { long: quantity, short: 0, directionKnown: true };
    case "close-long": return { long: -quantity, short: 0, directionKnown: true };
    case "open-short": return { long: 0, short: quantity, directionKnown: true };
    case "close-short": return { long: 0, short: -quantity, directionKnown: true };
    default: return execution.side === "buy"
      ? { long: quantity, short: 0, directionKnown: false }
      : { long: -quantity, short: 0, directionKnown: false };
  }
}

/** Label a fill from the account/scope state immediately before and after it. */
function actionLabelForExecution(
  execution: TradeExecution,
  before: MarkerPositionState,
  after: MarkerPositionState,
) {
  const inventoryKnown = !before.unknown && !after.unknown && !before.directionUnknown && !after.directionUnknown;
  switch (execution.source.positionEffect) {
    case "open-long": return before.long > 0 && !before.unknown && !before.directionUnknown ? "加仓" : "买入";
    case "close-long": return inventoryKnown && after.long <= 0 && before.long > 0 ? "清仓" : "减仓";
    case "open-short": return before.short > 0 && !before.unknown && !before.directionUnknown ? "加空" : "卖出开仓";
    case "close-short": return inventoryKnown && after.short <= 0 && before.short > 0 ? "买入平仓" : "减空";
    default:
      if (execution.side === "buy") return before.long > 0 && !before.unknown && !before.directionUnknown ? "加仓" : "买入";
      if (before.long > 0 && !before.unknown && !before.directionUnknown) return inventoryKnown && after.long <= 0 ? "清仓" : "减仓";
      return "卖出";
  }
}

/**
 * Build the execution facts in authoritative time/input order. This is the
 * single place that joins a fill to its revealed candle; rendering remains a
 * separate concern in replay-marker-primitive.
 */
type MarkerExecutionFact = {
  execution: TradeExecution;
  inputIndex: number;
  candleTime?: string;
  time: Time;
  candle?: Candle;
};

function executionMarkerFacts(
  executions: readonly TradeExecution[],
  observation: ReplayMarkerObservation,
) {
  const candleByTime = new Map(observation.valid().map((candle) => [candle.time, candle]));
  const mapped = new Map(
    observation.mapped()
      .filter((marker) => candleByTime.has(marker.candleTime))
      .map((marker) => [marker.executionId, marker.candleTime]),
  );
  return executions
    .map((execution, inputIndex): MarkerExecutionFact | null => {
      const candleTime = mapped.get(execution.id);
      const time = chartTime(candleTime ?? (isTimeAnchoredExecution(execution) ? execution.executedAt : ""));
      if (time === null) return null;
      return { execution, inputIndex, candleTime, time, candle: candleTime ? candleByTime.get(candleTime) : undefined };
    })
    .filter((fact): fact is MarkerExecutionFact => fact !== null)
    .sort((left, right) => {
      const leftTime = Date.parse(left.execution.executedAt);
      const rightTime = Date.parse(right.execution.executedAt);
      const leftOrder = Number.isFinite(leftTime) ? leftTime : Number.POSITIVE_INFINITY;
      const rightOrder = Number.isFinite(rightTime) ? rightTime : Number.POSITIVE_INFINITY;
      return leftOrder - rightOrder || left.inputIndex - right.inputIndex;
    });
}

export function buildPreparedReplayChartMarkers(
  executions: readonly TradeExecution[],
  positionEvents: readonly StatementEvent[],
  highlightedExecutionId: string | undefined,
  observation: ReplayMarkerObservation,
): ReplayChartMarker[] {
  const validChartCandles = observation.valid();
  const validChartTimes = new Set(validChartCandles.flatMap((candle) => {
    const time = chartTime(candle.time);
    return time === null ? [] : [time];
  }));
  const executionFacts = executionMarkerFacts(executions, observation);

  // Same-column fills retain one selectable marker each. Horizontal lanes are
  // derived from the authoritative fill order, while the account/scope state
  // below keeps labels and liquidation semantics isolated per account.
  const markerOffsetByExecutionId = new Map<string, number>();
  const markerOffsetYByExecutionId = new Map<string, number>();
  const sameTimeFacts = new Map<number, MarkerExecutionFact[]>();
  for (const fact of executionFacts) {
    const key = Number(fact.time);
    const group = sameTimeFacts.get(key) ?? [];
    group.push(fact);
    sameTimeFacts.set(key, group);
  }
  for (const facts of sameTimeFacts.values()) {
    const sideLanes = new Map<TradeExecution["side"], number>();
    facts.forEach((fact, index) => {
      const lane = sideLanes.get(fact.execution.side) ?? 0;
      sideLanes.set(fact.execution.side, lane + 1);
      markerOffsetByExecutionId.set(fact.execution.id, (index - (facts.length - 1) / 2) * 18);
      markerOffsetYByExecutionId.set(
        fact.execution.id,
        fact.execution.side === "buy" ? lane * 22 : lane === 0 ? 0 : -lane * 22,
      );
    });
  }

  const allocations = [...new Map(positionEvents.map(event => [event.id, event])).values()]
    .filter(event => event.kind === "ipo" && event.displayTimePolicy === "session-open" && Number(event.quantity) > 0);
  const allocated = new Set<string>();
  const covered = new Set<string>();
  for (const event of allocations) {
    const matches = executions.filter(fill => isExecutionBackedIpoAllocation(event, [fill]));
    if (matches.length === 1) {
      allocated.add(matches[0].id);
      covered.add(event.id);
    }
  }
  const stateByScope = new Map<string, MarkerPositionState>();
  const executionMarkers = executionFacts.flatMap((fact): ReplayChartMarker[] => {
    const { execution } = fact;
    const stateKey = `${execution.accountId}:${tradeScopeKey(execution)}`;
    const before = stateByScope.get(stateKey) ?? { long: 0, short: 0, unknown: false, directionUnknown: false };
    const after = { ...before };
    const delta = markerDelta(execution);
    if (!delta) {
      after.unknown = true;
      if (!execution.source.positionEffect) after.directionUnknown = true;
    } else {
      if (!delta.directionKnown) after.directionUnknown = true;
      if (execution.source.positionEffect === "open-short" || execution.source.positionEffect === "close-short") {
        after.short = Math.max(0, after.short + delta.short);
      } else {
        after.long = Math.max(0, after.long + delta.long);
      }
    }
    const actionLabel = allocated.has(execution.id) ? "配售" : actionLabelForExecution(execution, before, after);
    stateByScope.set(stateKey, after);
    const price = fact.candle
      ? execution.side === "buy" ? fact.candle.low : fact.candle.high
      : Number(execution.price);
    if (!Number.isFinite(price)) return [];
    const highlighted = highlightedExecutionId === execution.id;
    return [{
      time: fact.time,
      price,
      position: execution.side === "buy" ? "belowBar" : "aboveBar",
      color: highlighted ? "#f3ba2f" : execution.side === "buy" ? "#26a69a" : "#ef5350",
      shape: "diamond",
      actionLabel,
      text: `${highlighted ? "★ " : ""}${actionLabel}`,
      executionIds: [execution.id],
      fillCount: 1,
      offsetX: markerOffsetByExecutionId.get(execution.id) ?? 0,
      offsetY: markerOffsetYByExecutionId.get(execution.id) ?? 0,
      side: execution.side,
    }];
  });

  const markers = [
    ...executionMarkers,
    ...allocations.filter(event => !covered.has(event.id))
      .map((event): ReplayChartMarker | null => {
        // Do not move a missing IPO date to a different session in the same month.
        const candleTime = validChartCandles.find(candle => {
          const dates = candle.tradingDates?.length ? candle.tradingDates : [candle.time.slice(0, 10)];
          return dates.some(date => date === event.date || (event.date.length === 7 && date.startsWith(event.date)));
        })?.time;
        const time = candleTime ? chartTime(candleTime) : null;
        if (time === null || !validChartTimes.has(time)) return null;
        const candle = validChartCandles.find((candidate) => candidate.time === candleTime);
        return {
          time,
          price: candle?.low ?? 0,
          position: "belowBar",
          color: "#a78bfa",
          shape: "diamond",
          actionLabel: "配售",
          text: `配售 ${event.quantity}`,
        };
      }),
  ];
  return markers
    .filter((marker): marker is ReplayChartMarker => marker !== null)
    .sort((left, right) => Number(left.time) - Number(right.time));
}

export function executionDisplayTime(execution: TradeExecution) {
  const source = execution.source.sourceTimestampText ?? execution.executedAt;
  const date = /^(\d{4})[-/]?(\d{2})[-/]?(\d{2})/.exec(source) ?? /^(\d{4})-(\d{2})-(\d{2})/.exec(execution.executedAt);
  if (execution.source.timePrecision === "date-only" || execution.executedAt.length === 10) {
    return date ? `${date[1]}-${date[2]}-${date[3]}（仅日期）` : "日期未知（仅日期）";
  }
  return formatBeijingDateTime(execution.executedAt);
}
