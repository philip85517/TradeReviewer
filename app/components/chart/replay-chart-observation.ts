import { useState } from "react";
import type { StatementEvent } from "../../lib/import/monthly-statement";
import type { Candle, Timeframe } from "../../lib/market/types";
import type { ChartSettings } from "../../lib/storage/chart-settings";
import type { TradeExecution } from "../../lib/trades/types";
import { markerTimelineTimes } from "../../lib/chart/marker-geometry";
import { chartTime, isTimeAnchoredExecution } from "./replay-chart-time";
import {
  buildPreparedReplayChartMarkers as buildPreparedReplayChartMarkersFromFacts,
  type ChartTimelineData,
  type ReplayChartMarker,
} from "./replay-execution-markers";
import { mapExecutionsToCandles } from "../../lib/replay/execution-markers";

export type ChartCandleData = {
  time: import("lightweight-charts").Time;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export function validCandles(candles: readonly Candle[]): Candle[] {
  return candles
    .filter((candle) => {
      const time = chartTime(candle.time);
      return (
        time !== null && [candle.open, candle.high, candle.low, candle.close, candle.volume].every(Number.isFinite)
      );
    })
    .sort((left, right) => Number(chartTime(left.time)) - Number(chartTime(right.time)))
    .filter((candle, index, sorted) => index === 0 || chartTime(candle.time) !== chartTime(sorted[index - 1].time));
}

export function chartCandleData(
  candles: readonly Candle[],
  preparedValid = validCandles(candles),
): ChartCandleData[] {
  return preparedValid.flatMap((candle) => {
    const time = chartTime(candle.time);
    if (time === null) return [];
    return [
      { time, open: candle.open, high: candle.high, low: candle.low, close: candle.close, volume: candle.volume },
    ];
  });
}

type ReplayChartColors = {
  up: string;
  down: string;
  volumeUp: string;
  volumeDown: string;
};

export function replayChartColors(colorScheme: ChartSettings["colorScheme"]): ReplayChartColors {
  if (colorScheme === "green-red")
    return {
      up: "#22c55e",
      down: "#ef4444",
      volumeUp: "rgba(34, 197, 94, 0.34)",
      volumeDown: "rgba(239, 68, 68, 0.32)",
    };
  if (colorScheme === "blue-orange")
    return {
      up: "#3b82f6",
      down: "#f97316",
      volumeUp: "rgba(59, 130, 246, 0.34)",
      volumeDown: "rgba(249, 115, 22, 0.32)",
    };
  if (colorScheme === "red-green")
    return {
      up: "#ef5350",
      down: "#26a69a",
      volumeUp: "rgba(239, 83, 80, 0.34)",
      volumeDown: "rgba(38, 166, 154, 0.32)",
    };
  return {
    up: "#26a69a",
    down: "#ef5350",
    volumeUp: "rgba(38, 166, 154, 0.34)",
    volumeDown: "rgba(239, 83, 80, 0.32)",
  };
}

export function replayVolumeData(candles: readonly ChartCandleData[], colors: ReplayChartColors) {
  return candles.map((candle) => ({
    time: candle.time,
    value: candle.volume,
    color: candle.close >= candle.open ? colors.volumeUp : colors.volumeDown,
  }));
}

export function candleDataSignature(candles: readonly Candle[], data = chartCandleData(candles)) {
  return data
    .map((candle) => [candle.time, candle.open, candle.high, candle.low, candle.close, candle.volume].join(","))
    .join("|");
}

export function candleMappingSignature(candles: readonly Candle[]) {
  return candles
    .map((candle) => [candle.time, candle.knowledgeAt ?? "", candle.tradingDates?.join(",") ?? ""].join(","))
    .join("|");
}

export type ChartObservation = ReturnType<typeof prepareChartObservation>;

export function prepareChartObservation(candles: readonly Candle[], executions: readonly TradeExecution[]) {
  let valid: Candle[] | undefined;
  let data: ChartCandleData[] | undefined;
  let mapped: ReturnType<typeof mapExecutionsToCandles> | undefined;
  return {
    valid: () => (valid ??= validCandles(candles)),
    data: () => (data ??= chartCandleData(candles, (valid ??= validCandles(candles)))),
    mapped: () => (mapped ??= mapExecutionsToCandles(candles, executions)),
  };
}

export function chartTimelineData(
  candles: readonly Candle[],
  executions: readonly TradeExecution[],
  observation = prepareChartObservation(candles, executions),
): ChartTimelineData[] {
  const candleData = observation.data();
  const validCandleTimes = new Set(observation.valid().map((candle) => candle.time));
  const mappedExecutionIds = new Set(
    observation
      .mapped()
      .filter((marker) => validCandleTimes.has(marker.candleTime))
      .map((marker) => marker.executionId),
  );
  const timeline = new Map<number, ChartTimelineData>(candleData.map((candle) => [Number(candle.time), candle]));
  for (const execution of executions) {
    if (mappedExecutionIds.has(execution.id) || !isTimeAnchoredExecution(execution)) continue;
    const time = chartTime(execution.executedAt);
    if (time === null) continue;
    const seconds = Number(time);
    if (!timeline.has(seconds)) timeline.set(seconds, { time });
  }
  const candleTimes = new Set(candleData.map((candle) => Number(candle.time)));
  const axisTimes = markerTimelineTimes(
    candleData.map((candle) => Number(candle.time)),
    [...timeline.keys()].filter((time) => !candleTimes.has(time)),
  );
  return axisTimes.flatMap((time) => {
    const point = timeline.get(time);
    return point ? [point] : [];
  });
}

type ObservationRow = { ref: object; values: unknown[]; frozen?: boolean };
type ChartGeneration = {
  snapshot: { candles: ObservationRow[]; executions: ObservationRow[] } | null;
  result: {
    observation: ChartObservation;
    timeline: ChartTimelineData[];
    valueToken: object;
    candleSignature: string;
    mappingSignature: string;
  };
};

function deriveChartGeneration(
  candles: readonly Candle[],
  executions: readonly TradeExecution[],
  previous?: ChartGeneration,
): ChartGeneration {
  const sameValues = (left: ObservationRow[], right: ObservationRow[]) =>
    left.length === right.length &&
    left.every(
      (row, i) =>
        row.values.length === right[i].values.length &&
        row.values.every((value, j) => Object.is(value, right[i].values[j])),
    );
  const sameRefs = (left: ObservationRow[], right: ObservationRow[]) =>
    left.every((row, i) => row.ref === right[i].ref);
  const ordinary = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
  const candleRows: ObservationRow[] = [];
  const executionRows: ObservationRow[] = [];
  let eligible =
    Array.isArray(candles) &&
    Object.getPrototypeOf(candles) === Array.prototype &&
    Array.isArray(executions) &&
    Object.getPrototypeOf(executions) === Array.prototype &&
    ![Symbol.iterator, "map", "filter", "sort", "flatMap"].some(
      (key) => Object.hasOwn(candles, key) || Object.hasOwn(executions, key),
    );
  if (eligible) {
    for (let i = 0; i < candles.length; i++) {
      if (!Object.hasOwn(candles, i)) {
        eligible = false;
        break;
      }
      const candle = candles[i];
      if (!ordinary(candle)) {
        eligible = false;
        break;
      }
      const dates = candle.tradingDates;
      if (
        dates !== undefined &&
        (!Array.isArray(dates) ||
          Object.getPrototypeOf(dates) !== Array.prototype ||
          Object.hasOwn(dates, Symbol.iterator) ||
          dates.some((date) => typeof date !== "string") ||
          Object.keys(dates).length !== dates.length)
      ) {
        eligible = false;
        break;
      }
      candleRows.push({
        ref: candle,
        values: [
          candle.time,
          candle.knowledgeAt,
          candle.open,
          candle.high,
          candle.low,
          candle.close,
          candle.volume,
          dates === undefined ? undefined : dates.length,
          ...(dates ?? []),
        ],
      });
    }
  }
  if (eligible) {
    for (let i = 0; i < executions.length; i++) {
      if (!Object.hasOwn(executions, i)) {
        eligible = false;
        break;
      }
      const execution = executions[i];
      if (!ordinary(execution) || !ordinary(execution.source) || !ordinary(execution.instrument)) {
        eligible = false;
        break;
      }
      const old = previous?.snapshot?.executions[i];
      if (old?.frozen && old.ref === execution) {
        executionRows.push(old);
        continue;
      }
      const source = execution.source;
      const instrument = execution.instrument;
      executionRows.push({
        ref: execution,
        frozen: Object.isFrozen(execution) && Object.isFrozen(source) && Object.isFrozen(instrument),
        values: [
          execution.id,
          execution.side,
          execution.executedAt,
          execution.quantity,
          execution.price,
          execution.accountId,
          source.tradeNature,
          source.tradingNature,
          source.simulationRunId,
          source.marketCalendarDate,
          source.tradingDate,
          source.sourceTimestampText,
          source.timePrecision,
          source.sourceTimeKind,
          source.positionEffect,
          source.tradingSession,
          instrument.id,
          instrument.market,
        ],
      });
    }
  }
  const snapshot = { candles: candleRows, executions: executionRows };
  let valueToken = {};
  if (
    eligible &&
    previous?.snapshot &&
    sameValues(previous.snapshot.candles, candleRows) &&
    sameValues(previous.snapshot.executions, executionRows)
  ) {
    if (sameRefs(previous.snapshot.candles, candleRows) && sameRefs(previous.snapshot.executions, executionRows))
      return previous;
    valueToken = previous.result.valueToken;
  }
  const observation = prepareChartObservation(candles, executions);
  const timeline = chartTimelineData(candles, executions, observation);
  return {
    snapshot: eligible ? snapshot : null,
    result: {
      observation,
      timeline,
      valueToken,
      candleSignature: candleDataSignature(candles, observation.data()),
      mappingSignature: candleMappingSignature(candles),
    },
  };
}

export function createChartObservationSlot() {
  let previous: ChartGeneration | undefined;
  return {
    clear() {
      previous = undefined;
    },
    observe(candles: readonly Candle[], executions: readonly TradeExecution[]) {
      previous = deriveChartGeneration(candles, executions, previous);
      return previous.result;
    },
  };
}

export function useChartGeneration(
  episodeId: string,
  timeframe: Timeframe,
  candles: Candle[],
  executions: TradeExecution[],
) {
  const [owner, setOwner] = useState<{ episodeId: string; timeframe: Timeframe; generation: ChartGeneration }>();
  const previous = owner?.episodeId === episodeId && owner.timeframe === timeframe ? owner.generation : undefined;
  const next = deriveChartGeneration(candles, executions, previous);
  if (next.snapshot && next !== previous) setOwner({ episodeId, timeframe, generation: next });
  else if (!next.snapshot && owner) setOwner(undefined);
  return next.result;
}

export function useValueSnapshot<T>(values: unknown[], capture: () => T) {
  const [previous, setPrevious] = useState(() => ({ values, data: capture() }));
  if (previous.values.length === values.length && values.every((value, i) => Object.is(value, previous.values[i])))
    return previous;
  const next = { values, data: capture() };
  setPrevious(next);
  return next;
}

export function buildPreparedReplayChartMarkers(
  executions: readonly TradeExecution[],
  positionEvents: readonly StatementEvent[],
  highlightedExecutionId: string | undefined,
  observation: ChartObservation,
): ReplayChartMarker[] {
  return buildPreparedReplayChartMarkersFromFacts(executions, positionEvents, highlightedExecutionId, observation);
}

export function buildReplayChartMarkers(
  candles: readonly Candle[],
  executions: readonly TradeExecution[],
  positionEvents: readonly StatementEvent[] = [],
  highlightedExecutionId?: string,
): ReplayChartMarker[] {
  return buildPreparedReplayChartMarkers(
    executions,
    positionEvents,
    highlightedExecutionId,
    prepareChartObservation(candles, executions),
  );
}
