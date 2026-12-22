/** v41 strategy workbench tables. Strategy output never mutates executions. */
export const STRATEGY_SCHEMA_V41 = `
CREATE TABLE strategy_definitions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK(length(trim(name)) > 0 AND length(name) <= 160),
  market TEXT NOT NULL CHECK(length(trim(market)) > 0 AND length(market) <= 32),
  currency TEXT NOT NULL CHECK(length(currency) = 3),
  kind TEXT NOT NULL CHECK(kind IN ('daily-relative-strength-demo','ema20','custom')),
  description TEXT NOT NULL DEFAULT '',
  archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
  current_version INTEGER NOT NULL DEFAULT 1 CHECK(current_version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE strategy_versions (
  id TEXT PRIMARY KEY,
  strategy_id TEXT NOT NULL REFERENCES strategy_definitions(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK(version > 0),
  rules_json TEXT NOT NULL CHECK(json_valid(rules_json)),
  input_json TEXT NOT NULL CHECK(json_valid(input_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(strategy_id, version)
) STRICT;
CREATE INDEX strategy_versions_strategy_id ON strategy_versions(strategy_id, version);

CREATE TABLE strategy_runs (
  id TEXT PRIMARY KEY,
  strategy_version_id TEXT NOT NULL REFERENCES strategy_versions(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK(status IN ('not-started','running','complete','failed')),
  source_json TEXT NOT NULL CHECK(json_valid(source_json)),
  execution_json TEXT NOT NULL CHECK(json_valid(execution_json)),
  start_date TEXT NOT NULL CHECK(length(start_date)=10),
  view_date TEXT NOT NULL CHECK(length(view_date)=10),
  latest_date TEXT NOT NULL CHECK(length(latest_date)=10),
  last_complete_date TEXT NOT NULL CHECK(length(last_complete_date)=10),
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0),
  last_idempotency_key TEXT,
  error_json TEXT CHECK(error_json IS NULL OR json_valid(error_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX strategy_runs_version_id ON strategy_runs(strategy_version_id, created_at);

CREATE TABLE strategy_market_bars (
  run_id TEXT NOT NULL REFERENCES strategy_runs(id) ON DELETE CASCADE,
  instrument_id TEXT NOT NULL,
  date TEXT NOT NULL CHECK(length(date)=10),
  currency TEXT NOT NULL CHECK(length(currency)=3),
  open TEXT NOT NULL,
  high TEXT NOT NULL,
  low TEXT NOT NULL,
  close TEXT NOT NULL,
  source_json TEXT NOT NULL CHECK(json_valid(source_json)),
  PRIMARY KEY(run_id, instrument_id, date)
) STRICT;
CREATE INDEX strategy_market_bars_run_date ON strategy_market_bars(run_id, date, instrument_id);

CREATE TABLE strategy_decisions (
  run_id TEXT NOT NULL REFERENCES strategy_runs(id) ON DELETE CASCADE,
  date TEXT NOT NULL CHECK(length(date)=10),
  status TEXT NOT NULL CHECK(status IN ('signal','no-signal','complete','failed')),
  selected_instrument_id TEXT,
  reason TEXT NOT NULL,
  decision_json TEXT NOT NULL CHECK(json_valid(decision_json)),
  PRIMARY KEY(run_id, date)
) STRICT;

CREATE TABLE strategy_orders (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES strategy_runs(id) ON DELETE CASCADE,
  date TEXT NOT NULL CHECK(length(date)=10),
  instrument_id TEXT NOT NULL,
  side TEXT NOT NULL CHECK(side IN ('buy','sell')),
  quantity TEXT NOT NULL,
  price TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status='filled'),
  order_json TEXT NOT NULL CHECK(json_valid(order_json)),
  UNIQUE(run_id, date, instrument_id, side)
) STRICT;
CREATE INDEX strategy_orders_run_date ON strategy_orders(run_id, date);

CREATE TABLE strategy_fills (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES strategy_orders(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES strategy_runs(id) ON DELETE CASCADE,
  date TEXT NOT NULL CHECK(length(date)=10),
  instrument_id TEXT NOT NULL,
  quantity TEXT NOT NULL,
  price TEXT NOT NULL,
  fill_json TEXT NOT NULL CHECK(json_valid(fill_json))
) STRICT;

CREATE TABLE strategy_holdings (
  run_id TEXT NOT NULL REFERENCES strategy_runs(id) ON DELETE CASCADE,
  date TEXT NOT NULL CHECK(length(date)=10),
  instrument_id TEXT NOT NULL,
  quantity TEXT NOT NULL,
  average_price TEXT NOT NULL,
  market_price TEXT NOT NULL,
  market_value TEXT NOT NULL,
  holding_json TEXT NOT NULL CHECK(json_valid(holding_json)),
  PRIMARY KEY(run_id, date, instrument_id)
) STRICT;

CREATE TABLE strategy_checkpoints (
  run_id TEXT NOT NULL REFERENCES strategy_runs(id) ON DELETE CASCADE,
  date TEXT NOT NULL CHECK(length(date)=10),
  cash TEXT NOT NULL,
  market_value TEXT NOT NULL,
  net_asset TEXT NOT NULL,
  cumulative_return TEXT NOT NULL,
  max_drawdown TEXT NOT NULL,
  checkpoint_json TEXT NOT NULL CHECK(json_valid(checkpoint_json)),
  PRIMARY KEY(run_id, date)
) STRICT;
CREATE INDEX strategy_checkpoints_run_date ON strategy_checkpoints(run_id, date);

CREATE TABLE strategy_rebalance_snapshots (
  run_id TEXT NOT NULL REFERENCES strategy_runs(id) ON DELETE CASCADE,
  date TEXT NOT NULL CHECK(length(date)=10),
  snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
  PRIMARY KEY(run_id, date)
) STRICT;
`;
