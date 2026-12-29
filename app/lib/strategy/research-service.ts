import "server-only";
import type { Method } from "../contracts/strategy-catalog";
import { resolveMethod } from "./catalog-store";
import { evaluateMethod } from "./catalog-evaluate";
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { withSqliteTransaction } from "../../../db/sqlite";
import { ledgerSnapshot } from "./research-snapshot";
import {
  evaluateStrategy,
  getStrategyPlugin,
  type StrategyInput,
  type StrategyPlan,
} from "./strategy-registry";
import {
  executeResearchDay,
  initialBook,
  validateModel,
  type ExecutionModel,
  type ResearchBook,
} from "./research-execution";

type Group = { cash: string; model: ExecutionModel; strategy: string };
type Settings = { cash: string; model: ExecutionModel; strategies: string[] } | { groups: Group[] };
type Config = {
  method?: Method;
  strategy: string;
  cash: string;
  model: ExecutionModel;
  experiment: string;
  signature: string;
};
type Snapshot = ReturnType<typeof ledgerSnapshot>;
type State = {
  revision: number;
  date: string;
  at: string;
  executionThrough: string | null;
  book: ResearchBook;
  plan: StrategyPlan;
  pendingReason?: "end-of-window";
};

function stateAt(
  snapshot: Snapshot,
  config: Config,
  book: ResearchBook,
  revision: number,
  prior: Record<string, unknown>,
  signal?: AbortSignal,
): State {
  const session = revision
    ? snapshot.day(revision)
    : { date: snapshot.window.start, at: snapshot.request.t0 };
  const { date, at } = session;
  const plugin = config.method
    ? { warmup: { frequency: "daily", points: 2 } }
    : getStrategyPlugin(config.strategy);
  if (!plugin) throw new Error("Unavailable strategy version");
  const weekly = plugin.warmup.frequency === "weekly";
  if (weekly && !snapshot.request.requireFundamentals)
    throw new Error("Weekly strategy requires historical fundamentals preflight");
  const points = weekly ? snapshot.weeklyLength(date) : plugin.warmup.points;
  const visible = snapshot.view(at, points);
  const series: StrategyInput["series"] = {};
  for (const [id, row] of Object.entries(visible)) {
    if (!weekly && row.suspended && row.series.length + row.suspended === points) continue;
    if (row.series.length !== points) throw new Error("Incomplete decision history: " + id);
    if (weekly && row.series.filter((p) => p.weekEnd).length < plugin.warmup.points)
      throw new Error("Insufficient completed weeks");
    series[id] = row.series.map(({ date, weekEnd, signalClose, signalLow, turnover, totalCap }) => ({
      date,
      weekEnd,
      close: signalClose,
      low: signalLow,
      turnover,
      totalCap,
    }));
  }
  const holdings = Object.fromEntries(Object.entries(book.holdings).map(([id, h]) => [id, h.quantity]));
  const input: StrategyInput = {
    asOf: date,
    market: snapshot.market,
    currency: snapshot.currency,
    cash: book.cash,
    holdings,
    series,
    state: prior,
  };
  const plan = config.method
    ? evaluateMethod(
        config.method,
        input,
        Object.fromEntries(Object.entries(book.holdings).map(([id, h]) => [id, h.cost])),
        signal,
      )
    : evaluateStrategy(config.strategy, input, signal);
  const result: State = { revision, date, at, executionThrough: revision ? date : null, book, plan };
  if (
    revision === snapshot.window.dates.length &&
    plan.targets !== null &&
    (plan.targets.length || Object.keys(holdings).length)
  )
    result.pendingReason = "end-of-window";
  return result;
}

function append(db: DatabaseSync, id: string, key: string, state: State) {
  db.prepare(
    "insert into strategy_research_days(run_id,revision,trading_date,request_key,state_json) values (?,?,?,?,?)",
  ).run(id, state.revision, state.date, key, JSON.stringify(state));
}

export function previewMethod(snapshot: Snapshot, group: Group, method: Method) {
  return stateAt(
    snapshot,
    { ...group, method, experiment: "", signature: "" },
    initialBook(group.cash),
    0,
    {},
  );
}

// Creation is one transaction. Each group has a separate cash balance and a
// permanent identity bound to the complete original confirmation payload.
export function startResearch(
  db: DatabaseSync,
  experiment: string,
  snapshotId: string,
  settings: Settings,
  signal?: AbortSignal,
) {
  return withSqliteTransaction(db, () => initializeRuns(db, experiment, snapshotId, settings, signal));
}

export function initializeRuns(
  db: DatabaseSync,
  experiment: string,
  snapshotId: string,
  settings: Settings,
  signal?: AbortSignal,
) {
  if (!db.isTransaction) throw Error("Research initialization requires a transaction");
  const groups =
    "groups" in settings
      ? settings.groups
      : settings.strategies.map((strategy) => ({ strategy, cash: settings.cash, model: settings.model }));
  if (!experiment.trim() || !groups.length) throw new Error("Empty research request");
  const signature = createHash("sha256")
    .update(JSON.stringify([snapshotId, settings]))
    .digest("hex");
  const snapshot = ledgerSnapshot(db, snapshotId);
  return groups.map(({ strategy, model, cash }, i) => {
    validateModel(model);
    if (
      model.market !== snapshot.market ||
      model.currency !== snapshot.currency ||
      model.version !== snapshot.executionVersion
    )
      throw new Error("Execution model does not match snapshot");

    signal?.throwIfAborted();
    const id = JSON.stringify([experiment, i]);
    const config: Config = { strategy, cash, model, experiment, signature };

    const prior = db.prepare("select config_json from strategy_research_runs where id=?").get(id);
    if (prior) {
      const original = JSON.parse(String(prior.config_json)) as Config;
      // The stored snapshot is server output, not part of the confirmation request.
      delete original.method;
      if (JSON.stringify(original) !== JSON.stringify(config)) throw new Error("Confirmation conflict");
      return id;
    }
    if (strategy.startsWith("catalog:")) {
      if (model.version !== "sample-v1") throw new Error("Unsupported catalog execution version");
      config.method = resolveMethod(db, strategy);
    }
    const payload = JSON.stringify(config);
    const state = stateAt(snapshot, config, initialBook(cash), 0, {}, signal);
    db.prepare("insert into strategy_research_runs(id,snapshot_id,config_json) values (?,?,?)").run(
      id,
      snapshotId,
      payload,
    );
    append(db, id, "", state);
    return id;
  });
}

export function readResearch(db: DatabaseSync, id: string, revision?: number): State {
  if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 0))
    throw new Error("Invalid revision");
  const row = db
    .prepare(
      `select d.state_json from strategy_research_days d join strategy_research_runs r on r.id=d.run_id
    where r.id=? and d.revision=coalesce(?,r.revision) and d.revision<=r.revision`,
    )
    .get(id, revision ?? null);
  if (!row) throw new Error("Unknown or uncommitted research day");
  return JSON.parse(String(row.state_json));
}

export function stepResearch(
  db: DatabaseSync,
  id: string,
  expected: number,
  key: string,
  signal?: AbortSignal,
): State {
  if (!key.trim() || !Number.isSafeInteger(expected) || expected < 0) throw new Error("Invalid step request");
  return withSqliteTransaction(db, () => {
    const receipt = db
      .prepare("select revision,state_json from strategy_research_days where run_id=? and request_key=?")
      .get(id, key);
    if (receipt) {
      if (receipt.revision !== expected + 1) throw new Error("Request conflict");
      return JSON.parse(String(receipt.state_json));
    }
    const run = db.prepare("select * from strategy_research_runs where id=?").get(id);
    if (run?.revision !== expected) throw new Error("Revision conflict");
    signal?.throwIfAborted();
    const config = JSON.parse(String(run.config_json)) as Config;
    const snapshot = ledgerSnapshot(db, String(run.snapshot_id));
    const prior = readResearch(db, id, expected);
    const next = snapshot.day(expected + 1);
    const ids = new Set([
      ...Object.keys(prior.book.holdings),
      ...(prior.plan.targets ?? []).map((t) => t.instrumentId),
    ]);
    const quotes = next.quotes([...ids].sort());
    const book = executeResearchDay(prior.book, prior.plan.targets, quotes, config.model);
    const state = stateAt(snapshot, config, book, expected + 1, prior.plan.state, signal);
    signal?.throwIfAborted();
    append(db, id, key, state);
    db.prepare("update strategy_research_runs set revision=? where id=?").run(state.revision, id);
    return state;
  });
}
