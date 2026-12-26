import "server-only";

import type { DatabaseSync } from "node:sqlite";
import type {
  StrategyCheckpoint,
  StrategyExecutionModel,
  StrategyInputSource,
  StrategyMarketBarInput,
} from "../contracts/strategy";

const json = (value: unknown) => JSON.stringify(value);

export interface StrategyRunInitializationInput {
  runId: string;
  strategyVersionId: string;
  source: StrategyInputSource;
  execution: StrategyExecutionModel;
  startDate: string;
  createdAt: string;
  bars: Iterable<StrategyMarketBarInput>;
  checkpoint: StrategyCheckpoint;
}

/** Persist the initial run state in the caller's transaction. */
export function persistStrategyRunInitialization(
  db: DatabaseSync,
  input: StrategyRunInitializationInput,
): void {
  if (!db.isTransaction)
    throw new Error("Strategy run initialization requires an active transaction");

  const {
    runId,
    strategyVersionId,
    source,
    execution,
    startDate,
    createdAt,
    bars,
    checkpoint,
  } = input;

  db.prepare(
    "INSERT INTO strategy_runs(id,strategy_version_id,status,source_json,execution_json,start_date,view_date,latest_date,last_complete_date,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
  ).run(
    runId,
    strategyVersionId,
    "running",
    json(source),
    json(execution),
    startDate,
    startDate,
    startDate,
    startDate,
    0,
    createdAt,
    createdAt,
  );

  const insert = db.prepare(
    "INSERT INTO strategy_market_bars(run_id,instrument_id,date,currency,open,high,low,close,source_json) VALUES(?,?,?,?,?,?,?,?,?)",
  );
  for (const bar of bars) {
    insert.run(
      runId,
      bar.instrumentId,
      bar.date,
      source.currency,
      bar.open,
      bar.high,
      bar.low,
      bar.close,
      json(source),
    );
  }

  db.prepare(
    "INSERT INTO strategy_checkpoints(run_id,date,cash,market_value,net_asset,cumulative_return,max_drawdown,checkpoint_json) VALUES(?,?,?,?,?,?,?,?)",
  ).run(
    runId,
    checkpoint.date,
    checkpoint.cash,
    checkpoint.marketValue,
    checkpoint.netAsset,
    checkpoint.cumulativeReturn,
    checkpoint.maxDrawdown,
    json(checkpoint),
  );
}
