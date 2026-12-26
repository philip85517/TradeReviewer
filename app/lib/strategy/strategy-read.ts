import "server-only";

import type { DatabaseSync } from "node:sqlite";
import type {
  StrategyCheckpoint,
  StrategyDecision,
  StrategyOrder,
} from "../contracts/strategy";

type Row = Record<string, unknown>;

const text = (value: unknown) => String(value ?? "");

export function readJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string") return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/** Read the checkpoint used as the previous state by one transactional step. */
export function readRunCheckpoint(
  db: DatabaseSync,
  runId: string,
  date: string,
): StrategyCheckpoint {
  const row = db
    .prepare("SELECT * FROM strategy_checkpoints WHERE run_id=? AND date=?")
    .get(runId, date) as Row | undefined;
  if (!row) throw new Error("strategy checkpoint is missing");
  const holdings = (
    db
      .prepare(
        "SELECT * FROM strategy_holdings WHERE run_id=? AND date=? ORDER BY instrument_id",
      )
      .all(runId, date) as Row[]
  ).map((holding) => ({
    date,
    instrumentId: text(holding.instrument_id),
    quantity: text(holding.quantity),
    averagePrice: text(holding.average_price),
    marketPrice: text(holding.market_price),
    marketValue: text(holding.market_value),
  }));
  return {
    date,
    cash: text(row.cash),
    marketValue: text(row.market_value),
    netAsset: text(row.net_asset),
    cumulativeReturn: text(row.cumulative_return),
    maxDrawdown: text(row.max_drawdown),
    holdings,
  };
}

/** Read every checkpoint and its holdings for a projection in bounded queries. */
export function readRunCheckpoints(
  db: DatabaseSync,
  runId: string,
  viewDate: string,
): StrategyCheckpoint[] {
  const checkpointRows = db.prepare(
    "SELECT date,cash,market_value,net_asset,cumulative_return,max_drawdown FROM strategy_checkpoints WHERE run_id=? AND date<=? ORDER BY date",
  ).all(runId, viewDate) as Row[];
  const holdingRows = db.prepare(
    "SELECT date,instrument_id,quantity,average_price,market_price,market_value FROM strategy_holdings WHERE run_id=? AND date<=? ORDER BY date,instrument_id",
  ).all(runId, viewDate) as Row[];
  const holdingsByDate = new Map<string, StrategyCheckpoint["holdings"]>();
  for (const row of holdingRows) {
    const date = text(row.date);
    const holdings = holdingsByDate.get(date) ?? [];
    holdings.push({
      date,
      instrumentId: text(row.instrument_id),
      quantity: text(row.quantity),
      averagePrice: text(row.average_price),
      marketPrice: text(row.market_price),
      marketValue: text(row.market_value),
    });
    holdingsByDate.set(date, holdings);
  }
  return checkpointRows.map(row => {
    const date = text(row.date);
    return {
      date,
      cash: text(row.cash),
      marketValue: text(row.market_value),
      netAsset: text(row.net_asset),
      cumulativeReturn: text(row.cumulative_return),
      maxDrawdown: text(row.max_drawdown),
      holdings: holdingsByDate.get(date) ?? [],
    };
  });
}

/** Read decisions and preserve each decision's insertion order for its orders. */
export function readRunDecisions(
  db: DatabaseSync,
  runId: string,
  viewDate: string,
): StrategyDecision[] {
  const decisionRows = db.prepare(
    "SELECT * FROM strategy_decisions WHERE run_id=? AND date<=? ORDER BY date",
  ).all(runId, viewDate) as Row[];
  const orderRows = db.prepare(
    "SELECT id,date,instrument_id,side,quantity,price,status FROM strategy_orders WHERE run_id=? AND date<=? ORDER BY date,rowid",
  ).all(runId, viewDate) as Row[];
  const ordersByDate = new Map<string, StrategyOrder[]>();
  for (const row of orderRows) {
    const date = text(row.date);
    const orders = ordersByDate.get(date) ?? [];
    orders.push({
      id: text(row.id),
      date,
      instrumentId: text(row.instrument_id),
      side: text(row.side) as StrategyOrder["side"],
      quantity: text(row.quantity),
      price: text(row.price),
      // The legacy reader intentionally exposes the stable wire status.
      status: "filled",
    });
    ordersByDate.set(date, orders);
  }
  return decisionRows.map(row => {
    const date = text(row.date);
    const decision = readJson<StrategyDecision>(row.decision_json, {
      date,
      status: text(row.status) as StrategyDecision["status"],
      reason: text(row.reason),
      orders: [],
    });
    return { ...decision, date, orders: ordersByDate.get(date) ?? [] };
  });
}
