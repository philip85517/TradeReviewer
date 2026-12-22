import type { Time } from "lightweight-charts";

import type { TradeExecution } from "../../lib/trades/types";

export function chartTime(time: string): Time | null {
  const milliseconds = Date.parse(time);
  return Number.isFinite(milliseconds)
    ? Math.floor(milliseconds / 1000) as Time
    : null;
}

export function isTimeAnchoredExecution(execution: TradeExecution) {
  return execution.source.tradingSession !== "grey-market" &&
    execution.source.timePrecision !== "date-only" &&
    execution.source.sourceTimeKind !== "date" &&
    execution.source.sourceTimeKind !== "order" &&
    chartTime(execution.executedAt) !== null &&
    Number.isFinite(Number(execution.price));
}
