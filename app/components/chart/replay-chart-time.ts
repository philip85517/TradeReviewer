import type { Logical, Time } from "lightweight-charts";

import type { TradeExecution } from "../../lib/trades/types";

export function chartTime(time: string): Time | null {
  const milliseconds = Date.parse(time);
  return Number.isFinite(milliseconds)
    ? Math.floor(milliseconds / 1000) as Time
    : null;
}

export function isTimeAnchoredExecution(execution: TradeExecution) {
  return execution.executedAt.length !== 10 && execution.source.tradingSession !== "grey-market" &&
    execution.source.timePrecision !== "date-only" &&
    execution.source.sourceTimeKind !== "date" &&
    execution.source.sourceTimeKind !== "order" &&
    chartTime(execution.executedAt) !== null &&
    Number.isFinite(Number(execution.price));
}

// Lightweight Charts returns x=0 for a non-integer logical index.
// Project neighboring bars first, including on the export canvas.
export function projectLogicalX(
  scale: { logicalToCoordinate: (index: Logical) => number | null },
  index: number,
): number | null {
  const left = Math.floor(index);
  const x = scale.logicalToCoordinate(left as Logical);
  if (x === null || index === left) return x;
  const right = scale.logicalToCoordinate((left + 1) as Logical);
  return right === null ? null : x + (index - left) * (right - x);
}
