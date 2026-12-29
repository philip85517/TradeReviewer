import "server-only";

import type { StrategyOrderSide } from "../contracts/strategy";
import { computeStrategySignal } from "./strategy-rebalance";
import {
  DEMO_BARS,
  DEMO_EXECUTION,
  DEMO_INSTRUMENTS,
  DEMO_START_DATE,
} from "./strategy-sample";

/**
 * The small, serializable contract sent to the client before a run exists.
 * It intentionally contains no market bars (and therefore cannot leak a
 * future close into the setup/confirm state).
 */
export interface StrategyDemoPreviewOrder {
  side: StrategyOrderSide;
  instrumentId: string;
  quantity: number;
  timing: string;
}

export interface StrategyDemoPreview {
  asOf: string;
  nextDate: string;
  initialCapital: string;
  cash: string;
  holdings: string;
  comparison: string;
  orders: StrategyDemoPreviewOrder[];
}

export function buildStrategyDemoPreview(): StrategyDemoPreview {
  const signalBars = DEMO_BARS
    .filter(bar => bar.date <= DEMO_START_DATE)
    .map(({ date, instrumentId, close }) => ({ date, instrumentId, close }));
  const signal = computeStrategySignal(signalBars, DEMO_INSTRUMENTS);
  const nextDate = DEMO_BARS.find(bar => bar.date > DEMO_START_DATE)?.date ?? "";

  return {
    asOf: DEMO_START_DATE,
    nextDate,
    initialCapital: Number(DEMO_EXECUTION.initialCapital).toFixed(2),
    cash: Number(DEMO_EXECUTION.initialCapital).toFixed(2),
    holdings: "无持仓",
    comparison: signal.comparison,
    orders: signal.selectedInstrumentId ? [{
      side: "buy",
      instrumentId: signal.selectedInstrumentId,
      quantity: DEMO_EXECUTION.quantity,
      timing: `${nextDate} 开盘`,
    }] : [],
  };
}
