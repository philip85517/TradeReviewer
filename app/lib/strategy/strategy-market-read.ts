import type { DatabaseSync } from "node:sqlite";

import type { StrategyMarketBarInput } from "../contracts/strategy";
import type {
  StrategyCloseBar,
  StrategyOpenBar,
  StrategySignalBar,
} from "./strategy-rebalance";

type Row = Record<string, unknown>;

const text = (value: unknown) => String(value ?? "");

/** The two-day close-only input used by the strategy signal. */
export function barsForSignal(
  db: DatabaseSync,
  runId: string,
  nextDate: string,
): StrategySignalBar[] {
  const rows = db
    .prepare(
      "SELECT date,instrument_id,close FROM strategy_market_bars WHERE run_id=? AND date IN (SELECT date FROM strategy_market_bars WHERE run_id=? AND date<? GROUP BY date ORDER BY date DESC LIMIT 2) ORDER BY date,instrument_id",
    )
    .all(runId, runId, nextDate) as Row[];
  return rows.map((row) => ({
    date: text(row.date),
    instrumentId: text(row.instrument_id),
    close: text(row.close),
  }));
}

/** Locate the first market date strictly after the completed date. */
export function nextBarDate(
  db: DatabaseSync,
  runId: string,
  afterDate: string,
): string | undefined {
  const row = db
    .prepare(
      "SELECT date FROM strategy_market_bars WHERE run_id=? AND date>? ORDER BY date LIMIT 1",
    )
    .get(runId, afterDate) as Row | undefined;
  return row ? text(row.date) : undefined;
}

export interface StrategyCurrentBarInputs {
  opening: StrategyOpenBar[];
  closing: StrategyCloseBar[];
}

/** Read only the current day's open and close inputs for execution and valuation. */
export function currentBarInputs(
  db: DatabaseSync,
  runId: string,
  date: string,
): StrategyCurrentBarInputs {
  const rows = db
    .prepare(
      "SELECT instrument_id,open,close FROM strategy_market_bars WHERE run_id=? AND date=? ORDER BY instrument_id",
    )
    .all(runId, date) as Row[];
  return {
    opening: rows.map((row) => ({
      instrumentId: text(row.instrument_id),
      open: text(row.open),
    })),
    closing: rows.map((row) => ({
      instrumentId: text(row.instrument_id),
      close: text(row.close),
    })),
  };
}

/** Read historical bars only through the requested viewing/valuation date. */
export function barsThrough(
  db: DatabaseSync,
  runId: string,
  date: string,
): StrategyMarketBarInput[] {
  const rows = db
    .prepare(
      "SELECT date,instrument_id,open,high,low,close,currency FROM strategy_market_bars WHERE run_id=? AND date<=? ORDER BY date,instrument_id",
    )
    .all(runId, date) as Row[];
  return rows.map((row) => ({
    date: text(row.date),
    instrumentId: text(row.instrument_id),
    open: text(row.open),
    high: text(row.high),
    low: text(row.low),
    close: text(row.close),
    currency: text(row.currency),
  }));
}
