import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  StrategyCheckpoint,
  StrategyDecision,
  StrategyFill,
} from "../contracts/strategy";

const json = (value: unknown) => JSON.stringify(value);

export interface StrategyStepPersistenceInput {
  runId: string;
  decision: StrategyDecision;
  checkpoint: StrategyCheckpoint;
}

/** Persist one completed trading day in the caller's transaction. */
export function persistStrategyStep(
  db: DatabaseSync,
  input: StrategyStepPersistenceInput,
): void {
  if (!db.isTransaction) throw new Error("Strategy step persistence requires an active transaction");
  const { runId, decision, checkpoint } = input;
  const { date, status, selectedInstrumentId, reason, orders } = decision;

  db.prepare(
    "INSERT INTO strategy_decisions(run_id,date,status,selected_instrument_id,reason,decision_json) VALUES(?,?,?,?,?,?)",
  ).run(
    runId,
    date,
    status,
    selectedInstrumentId ?? null,
    reason,
    json({ date, status, selectedInstrumentId, reason, orders }),
  );
  for (const order of orders) {
    db.prepare(
      "INSERT INTO strategy_orders(id,run_id,date,instrument_id,side,quantity,price,status,order_json) VALUES(?,?,?,?,?,?,?,?,?)",
    ).run(
      order.id,
      runId,
      date,
      order.instrumentId,
      order.side,
      order.quantity,
      order.price,
      "filled",
      json(order),
    );
    const fill: StrategyFill = { ...order, orderId: order.id, filledAt: date };
    db.prepare(
      "INSERT INTO strategy_fills(id,order_id,run_id,date,instrument_id,quantity,price,fill_json) VALUES(?,?,?,?,?,?,?,?)",
    ).run(
      randomUUID(),
      order.id,
      runId,
      date,
      order.instrumentId,
      order.quantity,
      order.price,
      json(fill),
    );
  }
  for (const holding of checkpoint.holdings) {
    db.prepare(
      "INSERT INTO strategy_holdings(run_id,date,instrument_id,quantity,average_price,market_price,market_value,holding_json) VALUES(?,?,?,?,?,?,?,?)",
    ).run(
      runId,
      date,
      holding.instrumentId,
      holding.quantity,
      holding.averagePrice,
      holding.marketPrice,
      holding.marketValue,
      json(holding),
    );
  }
  db.prepare(
    "INSERT INTO strategy_checkpoints(run_id,date,cash,market_value,net_asset,cumulative_return,max_drawdown,checkpoint_json) VALUES(?,?,?,?,?,?,?,?)",
  ).run(
    runId,
    date,
    checkpoint.cash,
    checkpoint.marketValue,
    checkpoint.netAsset,
    checkpoint.cumulativeReturn,
    checkpoint.maxDrawdown,
    json(checkpoint),
  );
  db.prepare("INSERT INTO strategy_rebalance_snapshots(run_id,date,snapshot_json) VALUES(?,?,?)").run(
    runId,
    date,
    json({ selectedInstrumentId: selectedInstrumentId ?? null, orders }),
  );
}
