import "server-only";

import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { withSqliteTransaction } from "../../../db/sqlite";
import {
  ApiBadRequestError,
  ApiConflictError,
  ApiNotFoundError,
} from "../http";
import type {
  StrategyAdvanceInput,
  StrategyCheckpoint,
  StrategyDecision,
  StrategyDefinition,
  StrategyDefinitionInput,
  StrategyExecutionModel,
  StrategyFill,
  StrategyInputSource,
  StrategyMarketBarInput,
  StrategyOrder,
  StrategyRun,
  StrategyRunInput,
  StrategyRules,
  StrategyViewInput,
} from "../contracts/strategy";
import {
  DEMO_BARS,
  DEMO_EXECUTION,
  DEMO_RULES,
  DEMO_SOURCE,
  DEMO_START_DATE,
  DEMO_STRATEGY_KIND,
} from "./strategy-sample";

type Row = Record<string, unknown>;
type StrategySignalBar = Pick<StrategyMarketBarInput, "date" | "instrumentId" | "close">;
const now = () => new Date().toISOString();
const json = (value: unknown) => JSON.stringify(value);
const text = (value: unknown) => String(value ?? "");
const money = (value: number) => value.toFixed(2);
const ratio = (value: number) => value.toFixed(8);
const validDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const record = (value: unknown): Record<string, unknown> | undefined => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const readJson = <T>(value: unknown, fallback: T): T => {
  if (typeof value !== "string") return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
};

function requireId(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > 160) throw new ApiBadRequestError(`${label} is invalid`);
  return value.trim();
}

function normalizeRules(value: unknown, kind: StrategyDefinition["kind"]): StrategyRules {
  if (value === undefined && kind === DEMO_STRATEGY_KIND) return DEMO_RULES;
  const input = record(value);
  if (!input || !["entry", "risk", "exit"].every(group => Array.isArray(input[group]))) throw new ApiBadRequestError("entry, risk and exit rules are required");
  const output = {} as StrategyRules;
  for (const group of ["entry", "risk", "exit"] as const) {
    output[group] = (input[group] as unknown[]).map((item, index) => {
      const rule = record(item);
      if (!rule || typeof rule.id !== "string" || !rule.id.trim() || typeof rule.label !== "string" || !rule.label.trim()) throw new ApiBadRequestError(`invalid ${group} rule at ${index}`);
      return {
        id: rule.id.trim(), label: rule.label.trim(), enabled: rule.enabled !== false,
        ...(typeof rule.description === "string" ? { description: rule.description } : {}),
        ...(record(rule.parameters) ? { parameters: rule.parameters as Record<string, string | number | boolean | null> } : {}),
      };
    });
  }
  return output;
}

function normalizeSource(value: unknown, currency: string, kind: StrategyDefinition["kind"]): StrategyInputSource {
  const source = record(value);
  if (kind === DEMO_STRATEGY_KIND) {
    return { ...DEMO_SOURCE, currency, ...(source?.provider === undefined ? {} : { provider: requireId(source.provider, "source provider") }) };
  }
  if (!source || source.kind !== "market-database" || typeof source.provider !== "string" || typeof source.version !== "string" || typeof source.calendar !== "string" || !Array.isArray(source.universe)) throw new ApiBadRequestError("strategy input source is incomplete");
  const explicitFixture = source.explicitFixture === true ? true : false;
  return { kind: "market-database", provider: requireId(source.provider, "source provider"), version: requireId(source.version, "source version"), calendar: requireId(source.calendar, "calendar"), universe: source.universe.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map(item => item.trim()), currency, explicitFixture };
}

function definitionFromRow(row: Row, version: Row): StrategyDefinition {
  return {
    id: text(row.id), name: text(row.name), market: text(row.market), currency: text(row.currency), kind: text(row.kind) as StrategyDefinition["kind"], description: text(row.description),
    rules: readJson<StrategyRules>(version.rules_json, DEMO_RULES), input: readJson<StrategyInputSource>(version.input_json, DEMO_SOURCE), version: Number(version.version), versionId: text(version.id), archived: Number(row.archived) === 1, createdAt: text(row.created_at), updatedAt: text(row.updated_at),
  };
}

function findDefinitionRow(db: DatabaseSync, id: string): { row: Row; version: Row } {
  const row = db.prepare("SELECT * FROM strategy_definitions WHERE id=? AND archived=0").get(id) as Row | undefined;
  if (!row) throw new ApiNotFoundError("Strategy not found");
  const version = db.prepare("SELECT * FROM strategy_versions WHERE strategy_id=? AND version=?").get(id, Number(row.current_version)) as Row | undefined;
  if (!version) throw new Error("Strategy version is missing");
  return { row, version };
}

export function listStrategies(db: DatabaseSync): StrategyDefinition[] {
  return (db.prepare("SELECT * FROM strategy_definitions WHERE archived=0 ORDER BY updated_at DESC,id").all() as Row[]).map(row => {
    const version = db.prepare("SELECT * FROM strategy_versions WHERE strategy_id=? AND version=?").get(text(row.id), Number(row.current_version)) as Row;
    return definitionFromRow(row, version);
  });
}

export function getStrategy(db: DatabaseSync, id: string): StrategyDefinition {
  const found = findDefinitionRow(db, requireId(id, "strategy id"));
  return definitionFromRow(found.row, found.version);
}

export function createStrategy(db: DatabaseSync, input: StrategyDefinitionInput): StrategyDefinition {
  return withSqliteTransaction(db, () => {
    const name = requireId(input?.name, "strategy name");
    const market = requireId(input?.market, "market");
    const currency = requireId(input?.currency, "currency").toUpperCase();
    if (name.length > 160 || currency.length !== 3) throw new ApiBadRequestError("strategy identity is invalid");
    const kind = (input?.kind ?? DEMO_STRATEGY_KIND) as StrategyDefinition["kind"];
    if (![DEMO_STRATEGY_KIND, "ema20", "custom"].includes(kind)) throw new ApiBadRequestError("strategy kind is invalid");
    const rules = normalizeRules(input?.rules, kind); const source = normalizeSource(input?.input, currency, kind);
    const id = randomUUID(); const versionId = randomUUID(); const stamp = now();
    db.prepare("INSERT INTO strategy_definitions(id,name,market,currency,kind,description,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(id, name, market, currency, kind, typeof input.description === "string" ? input.description.trim() : "", stamp, stamp);
    db.prepare("INSERT INTO strategy_versions(id,strategy_id,version,rules_json,input_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run(versionId, id, 1, json(rules), json(source), stamp, stamp);
    return getStrategy(db, id);
  });
}

export function updateStrategy(db: DatabaseSync, id: string, input: StrategyDefinitionInput, expectedVersion?: number): StrategyDefinition {
  return withSqliteTransaction(db, () => {
    const strategyId = requireId(id, "strategy id"); const current = findDefinitionRow(db, strategyId);
    if (expectedVersion !== undefined && expectedVersion !== Number(current.version.version)) throw new ApiConflictError("Strategy version is stale");
    const name = requireId(input?.name, "strategy name"); const market = requireId(input?.market, "market"); const currency = requireId(input?.currency, "currency").toUpperCase();
    if (name.length > 160 || currency.length !== 3) throw new ApiBadRequestError("strategy identity is invalid");
    const kind = (input?.kind ?? text(current.row.kind)) as StrategyDefinition["kind"]; const rules = normalizeRules(input?.rules, kind); const source = normalizeSource(input?.input, currency, kind);
    const nextVersion = Number(current.version.version) + 1; const versionId = randomUUID(); const stamp = now();
    db.prepare("INSERT INTO strategy_versions(id,strategy_id,version,rules_json,input_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run(versionId, strategyId, nextVersion, json(rules), json(source), stamp, stamp);
    db.prepare("UPDATE strategy_definitions SET name=?,market=?,currency=?,kind=?,description=?,current_version=?,updated_at=? WHERE id=? AND current_version=?").run(name, market, currency, kind, typeof input.description === "string" ? input.description.trim() : text(current.row.description), nextVersion, stamp, strategyId, Number(current.row.current_version));
    if (Number((db.prepare("SELECT changes() AS count").get() as Row).count) !== 1) throw new ApiConflictError("Strategy was changed by another request");
    return getStrategy(db, strategyId);
  });
}

export function deleteStrategy(db: DatabaseSync, id: string): void {
  withSqliteTransaction(db, () => {
    const strategyId = requireId(id, "strategy id");
    if (!db.prepare("SELECT id FROM strategy_definitions WHERE id=? AND archived=0").get(strategyId)) throw new ApiNotFoundError("Strategy not found");
    db.prepare("UPDATE strategy_definitions SET archived=1,updated_at=? WHERE id=? AND archived=0").run(now(), strategyId);
  });
}

function defaultExecution(value: unknown): StrategyExecutionModel {
  const input = record(value); const initialCapital = input?.initialCapital === undefined ? DEMO_EXECUTION.initialCapital : requireId(input.initialCapital, "initial capital");
  if (!/^\d+(\.\d{1,2})?$/.test(initialCapital) || Number(initialCapital) <= 0) throw new ApiBadRequestError("initial capital is invalid");
  return { ...DEMO_EXECUTION, ...(input as Partial<StrategyExecutionModel>), initialCapital, quantity: DEMO_EXECUTION.quantity, timing: "next-open", fees: "0", slippage: "0", currency: "CNY" };
}

function insertBars(db: DatabaseSync, runId: string, bars: readonly StrategyMarketBarInput[], source: StrategyInputSource): void {
  const insert = db.prepare("INSERT INTO strategy_market_bars(run_id,instrument_id,date,currency,open,high,low,close,source_json) VALUES(?,?,?,?,?,?,?,?,?)");
  for (const bar of bars) {
    if (!validDate(bar.date) || !bar.instrumentId || [bar.open, bar.high, bar.low, bar.close].some(value => !/^\d+(\.\d+)?$/.test(value))) throw new ApiBadRequestError("strategy market bar is invalid");
    insert.run(runId, requireId(bar.instrumentId, "instrument id"), bar.date, source.currency, bar.open, bar.high, bar.low, bar.close, json(source));
  }
}

export function createRun(db: DatabaseSync, strategyId: string, input: StrategyRunInput = {}): StrategyRun {
  return withSqliteTransaction(db, () => {
    const found = findDefinitionRow(db, requireId(strategyId, "strategy id"));
    if (text(found.row.kind) !== DEMO_STRATEGY_KIND) throw new ApiBadRequestError("Only the isolated demo strategy is runnable in this slice");
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length > 0) throw new ApiBadRequestError("Run input is fixed; send an empty object");
    const execution = defaultExecution(input.execution); const startDate = input.startDate === undefined ? DEMO_START_DATE : input.startDate;
    if (!validDate(startDate) || startDate < DEMO_START_DATE) throw new ApiBadRequestError("start date is invalid");
    const source = { ...DEMO_SOURCE, currency: execution.currency }; const id = randomUUID(); const stamp = now();
    db.prepare("INSERT INTO strategy_runs(id,strategy_version_id,status,source_json,execution_json,start_date,view_date,latest_date,last_complete_date,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(id, text(found.version.id), "running", json(source), json(execution), startDate, startDate, startDate, startDate, 0, stamp, stamp);
    insertBars(db, id, DEMO_BARS, source);
    const initial = { date: startDate, cash: execution.initialCapital, marketValue: "0.00", netAsset: execution.initialCapital, cumulativeReturn: "0.00000000", maxDrawdown: "0.00000000", holdings: [] } satisfies StrategyCheckpoint;
    db.prepare("INSERT INTO strategy_checkpoints(run_id,date,cash,market_value,net_asset,cumulative_return,max_drawdown,checkpoint_json) VALUES(?,?,?,?,?,?,?,?)").run(id, startDate, initial.cash, initial.marketValue, initial.netAsset, initial.cumulativeReturn, initial.maxDrawdown, json(initial));
    return getRunProjection(db, id);
  });
}

function readBars(rows: Row[]): StrategyMarketBarInput[] {
  return rows.map(row => ({ date: text(row.date), instrumentId: text(row.instrument_id), open: text(row.open), high: text(row.high), low: text(row.low), close: text(row.close), currency: text(row.currency) }));
}

function readSignalBars(rows: Row[]): StrategySignalBar[] {
  return rows.map(row => ({ date: text(row.date), instrumentId: text(row.instrument_id), close: text(row.close) }));
}

function barsThrough(db: DatabaseSync, runId: string, date: string): StrategyMarketBarInput[] {
  return readBars(db.prepare("SELECT date,instrument_id,open,high,low,close,currency FROM strategy_market_bars WHERE run_id=? AND date<=? ORDER BY date,instrument_id").all(runId, date) as Row[]);
}

function barsForSignal(db: DatabaseSync, runId: string, nextDate: string): StrategySignalBar[] {
  return readSignalBars(db.prepare("SELECT date,instrument_id,close FROM strategy_market_bars WHERE run_id=? AND date IN (SELECT date FROM strategy_market_bars WHERE run_id=? AND date<? GROUP BY date ORDER BY date DESC LIMIT 2) ORDER BY date,instrument_id").all(runId, runId, nextDate) as Row[]);
}

function nextBarDate(db: DatabaseSync, runId: string, afterDate: string): string | undefined {
  const row = db.prepare("SELECT date FROM strategy_market_bars WHERE run_id=? AND date>? ORDER BY date LIMIT 1").get(runId, afterDate) as Row | undefined;
  return row ? text(row.date) : undefined;
}

function checkpoint(db: DatabaseSync, runId: string, date: string): StrategyCheckpoint {
  const row = db.prepare("SELECT * FROM strategy_checkpoints WHERE run_id=? AND date=?").get(runId, date) as Row | undefined;
  if (!row) throw new Error("strategy checkpoint is missing");
  const holdings = (db.prepare("SELECT * FROM strategy_holdings WHERE run_id=? AND date=? ORDER BY instrument_id").all(runId, date) as Row[]).map(holding => ({ date, instrumentId: text(holding.instrument_id), quantity: text(holding.quantity), averagePrice: text(holding.average_price), marketPrice: text(holding.market_price), marketValue: text(holding.market_value) }));
  return { date, cash: text(row.cash), marketValue: text(row.market_value), netAsset: text(row.net_asset), cumulativeReturn: text(row.cumulative_return), maxDrawdown: text(row.max_drawdown), holdings };
}

function rowsToDecisions(db: DatabaseSync, runId: string, viewDate: string): StrategyDecision[] {
  return (db.prepare("SELECT * FROM strategy_decisions WHERE run_id=? AND date<=? ORDER BY date").all(runId, viewDate) as Row[]).map(row => {
    const decision = readJson<StrategyDecision>(row.decision_json, { date: text(row.date), status: text(row.status) as StrategyDecision["status"], reason: text(row.reason), orders: [] });
    const orders = (db.prepare("SELECT id,date,instrument_id,side,quantity,price,status FROM strategy_orders WHERE run_id=? AND date=? ORDER BY rowid").all(runId, text(row.date)) as Row[]).map(order => ({ id: text(order.id), date: text(order.date), instrumentId: text(order.instrument_id), side: text(order.side) as StrategyOrder["side"], quantity: text(order.quantity), price: text(order.price), status: "filled" as const }));
    return { ...decision, date: text(row.date), orders };
  });
}

export function getRunProjection(db: DatabaseSync, runId: string, requestedViewDate?: string): StrategyRun {
  const row = db.prepare("SELECT r.*,v.strategy_id FROM strategy_runs r JOIN strategy_versions v ON v.id=r.strategy_version_id WHERE r.id=?").get(requireId(runId, "run id")) as Row | undefined;
  if (!row) throw new ApiNotFoundError("Strategy run not found");
  const latest = text(row.last_complete_date); const viewDate = requestedViewDate ?? text(row.view_date);
  if (!validDate(viewDate) || viewDate < text(row.start_date) || viewDate > latest) throw new ApiBadRequestError("view date is outside the completed run");
  if (!db.prepare("SELECT 1 FROM strategy_checkpoints WHERE run_id=? AND date=?").get(runId, viewDate)) throw new ApiBadRequestError("view date must be a completed trading day");
  const visibleBars = barsThrough(db, runId, viewDate);
  const checkpoints = (db.prepare("SELECT date FROM strategy_checkpoints WHERE run_id=? AND date<=? ORDER BY date").all(runId, viewDate) as Row[]).map(item => checkpoint(db, runId, text(item.date)));
  return { id: text(row.id), strategyId: text(row.strategy_id), strategyVersionId: text(row.strategy_version_id), status: text(row.status) as StrategyRun["status"], source: readJson<StrategyInputSource>(row.source_json, DEMO_SOURCE), execution: readJson<StrategyExecutionModel>(row.execution_json, DEMO_EXECUTION), startDate: text(row.start_date), viewDate, latestDate: latest, revision: Number(row.revision), bars: visibleBars, checkpoints, checkpoint: checkpoints.at(-1), decisions: rowsToDecisions(db, runId, viewDate), createdAt: text(row.created_at), updatedAt: text(row.updated_at) };
}

export function listRuns(db: DatabaseSync, strategyId: string): StrategyRun[] {
  const id = requireId(strategyId, "strategy id"); if (!db.prepare("SELECT 1 FROM strategy_definitions WHERE id=?").get(id)) throw new ApiNotFoundError("Strategy not found");
  return (db.prepare("SELECT r.id FROM strategy_runs r JOIN strategy_versions v ON v.id=r.strategy_version_id WHERE v.strategy_id=? ORDER BY r.created_at DESC").all(id) as Row[]).map(row => getRunProjection(db, text(row.id)));
}

function barMap(db: DatabaseSync, runId: string, date: string): Map<string, StrategyMarketBarInput> {
  return new Map(readBars(db.prepare("SELECT date,instrument_id,open,high,low,close,currency FROM strategy_market_bars WHERE run_id=? AND date=? ORDER BY instrument_id").all(runId, date) as Row[]).map(bar => [bar.instrumentId, bar]));
}

function selectLeader(signalBars: readonly StrategySignalBar[], instruments: readonly string[]) {
  const priorDates = [...new Set(signalBars.map(bar => bar.date))].sort();
  const latest = priorDates.at(-1);
  const previous = priorDates.at(-2);
  if (!latest || !previous) throw new ApiConflictError("Insufficient signal history");
  const latestBars = new Map(signalBars.filter(bar => bar.date === latest).map(bar => [bar.instrumentId, bar]));
  const previousBars = new Map(signalBars.filter(bar => bar.date === previous).map(bar => [bar.instrumentId, bar]));
  const candidates = [...new Set(instruments)].sort().map(instrumentId => {
    const current = latestBars.get(instrumentId);
    const prior = previousBars.get(instrumentId);
    if (!current || !prior) throw new ApiConflictError("Incomplete signal history");
    return { instrumentId, gain: Number(current.close) / Number(prior.close) - 1 };
  });
  const observed = candidates.map(({instrumentId, gain}) =>
    `${instrumentId} ${(gain * 100).toFixed(2)}%`).join("、");
  const leader = candidates.sort((a, b) => b.gain - a.gain || a.instrumentId.localeCompare(b.instrumentId))[0];
  return {
    selected: leader?.gain > 0 ? leader.instrumentId : undefined,
    comparison: `截至 ${latest} 收盘，${observed}。选涨幅最高且 > 0% 的标的。`,
  };
}

export function advanceRun(db: DatabaseSync, runId: string, input: StrategyAdvanceInput = {}): StrategyRun {
  return withSqliteTransaction(db, () => {
    const id = requireId(runId, "run id"); const run = db.prepare("SELECT r.*,v.strategy_id FROM strategy_runs r JOIN strategy_versions v ON v.id=r.strategy_version_id WHERE r.id=?").get(id) as Row | undefined;
    if (!run) throw new ApiNotFoundError("Strategy run not found");
    if (input.idempotencyKey && input.idempotencyKey === run.last_idempotency_key) return getRunProjection(db, id);
    if (input.expectedRevision !== undefined && input.expectedRevision !== Number(run.revision)) throw new ApiConflictError("Strategy run is stale");
    if (text(run.view_date) !== text(run.last_complete_date)) throw new ApiConflictError("Return to the latest completed day before advancing");
    if (text(run.status) === "complete") return getRunProjection(db, id);
    const nextDate = nextBarDate(db, id, text(run.last_complete_date));
    if (!nextDate) { db.prepare("UPDATE strategy_runs SET status='complete',updated_at=? WHERE id=?").run(now(), id); return getRunProjection(db, id); }
    const previous = checkpoint(db, id, text(run.last_complete_date)); const source = readJson<StrategyInputSource>(run.source_json, DEMO_SOURCE); const { selected, comparison } = selectLeader(barsForSignal(db, id, nextDate), source.universe); const currentBars = barMap(db, id, nextDate);
    const holdings = new Map(previous.holdings.map(holding => [holding.instrumentId, { ...holding }])); let cash = Number(previous.cash); const orders: StrategyOrder[] = [];
    for (const holding of [...holdings.values()]) if (holding.instrumentId !== selected) {
      const price = Number(currentBars.get(holding.instrumentId)?.open ?? holding.marketPrice); cash += Number(holding.quantity) * price;
      const order: StrategyOrder = { id: randomUUID(), date: nextDate, instrumentId: holding.instrumentId, side: "sell", quantity: holding.quantity, price: money(price), status: "filled" }; orders.push(order); holdings.delete(holding.instrumentId);
    }
    if (selected && !holdings.has(selected)) {
      const price = Number(currentBars.get(selected)?.open); if (!Number.isFinite(price)) throw new ApiBadRequestError("strategy market bar is incomplete");
      const quantity = DEMO_EXECUTION.quantity; cash -= quantity * price; const order: StrategyOrder = { id: randomUUID(), date: nextDate, instrumentId: selected, side: "buy", quantity: String(quantity), price: money(price), status: "filled" }; orders.push(order);
      holdings.set(selected, { date: nextDate, instrumentId: selected, quantity: String(quantity), averagePrice: money(price), marketPrice: money(price), marketValue: "0.00" });
    }
    for (const holding of holdings.values()) { const close = Number(currentBars.get(holding.instrumentId)?.close ?? holding.marketPrice); holding.date = nextDate; holding.marketPrice = money(close); holding.marketValue = money(Number(holding.quantity) * close); }
    const marketValue = [...holdings.values()].reduce((sum, holding) => sum + Number(holding.marketValue), 0); const netAsset = cash + marketValue; const execution = readJson<StrategyExecutionModel>(run.execution_json, DEMO_EXECUTION); const initialCapital = Number(execution.initialCapital); const cumulative = netAsset / initialCapital - 1; const historical = (db.prepare("SELECT net_asset FROM strategy_checkpoints WHERE run_id=? ORDER BY date").all(id) as Row[]).map(row => Number(row.net_asset)); const peak = Math.max(...historical, initialCapital); const maxDrawdown = Math.min(Number(previous.maxDrawdown), netAsset / peak - 1);
    const status = selected ? "signal" : "no-signal"; const reason = comparison + (selected
      ? `目标持仓 ${selected} 100 股。`
      : previous.holdings.length > 0 ? "卖出持仓并转为空仓。" : "保持空仓。");
    db.prepare("INSERT INTO strategy_decisions(run_id,date,status,selected_instrument_id,reason,decision_json) VALUES(?,?,?,?,?,?)").run(id, nextDate, status, selected ?? null, reason, json({ date: nextDate, status, selectedInstrumentId: selected, reason, orders }));
    for (const order of orders) { db.prepare("INSERT INTO strategy_orders(id,run_id,date,instrument_id,side,quantity,price,status,order_json) VALUES(?,?,?,?,?,?,?,?,?)").run(order.id, id, nextDate, order.instrumentId, order.side, order.quantity, order.price, "filled", json(order)); const fill: StrategyFill = { ...order, orderId: order.id, filledAt: nextDate }; db.prepare("INSERT INTO strategy_fills(id,order_id,run_id,date,instrument_id,quantity,price,fill_json) VALUES(?,?,?,?,?,?,?,?)").run(randomUUID(), order.id, id, nextDate, order.instrumentId, order.quantity, order.price, json(fill)); }
    for (const holding of holdings.values()) db.prepare("INSERT INTO strategy_holdings(run_id,date,instrument_id,quantity,average_price,market_price,market_value,holding_json) VALUES(?,?,?,?,?,?,?,?)").run(id, nextDate, holding.instrumentId, holding.quantity, holding.averagePrice, holding.marketPrice, holding.marketValue, json(holding));
    const result: StrategyCheckpoint = { date: nextDate, cash: money(cash), marketValue: money(marketValue), netAsset: money(netAsset), cumulativeReturn: ratio(cumulative), maxDrawdown: ratio(maxDrawdown), holdings: [...holdings.values()] };
    db.prepare("INSERT INTO strategy_checkpoints(run_id,date,cash,market_value,net_asset,cumulative_return,max_drawdown,checkpoint_json) VALUES(?,?,?,?,?,?,?,?)").run(id, nextDate, result.cash, result.marketValue, result.netAsset, result.cumulativeReturn, result.maxDrawdown, json(result));
    db.prepare("INSERT INTO strategy_rebalance_snapshots(run_id,date,snapshot_json) VALUES(?,?,?)").run(id, nextDate, json({ selectedInstrumentId: selected ?? null, orders }));
    const revision = Number(run.revision) + 1; const complete = !nextBarDate(db, id, nextDate); db.prepare("UPDATE strategy_runs SET status=?,view_date=?,latest_date=?,last_complete_date=?,revision=?,last_idempotency_key=?,updated_at=? WHERE id=? AND revision=?").run(complete ? "complete" : "running", nextDate, nextDate, nextDate, revision, input.idempotencyKey ?? null, now(), id, Number(run.revision));
    if (Number((db.prepare("SELECT changes() AS count").get() as Row).count) !== 1) throw new ApiConflictError("Strategy run was changed by another request");
    return getRunProjection(db, id);
  });
}

export function setRunView(db: DatabaseSync, runId: string, input: StrategyViewInput): StrategyRun {
  return withSqliteTransaction(db, () => {
    const id = requireId(runId, "run id"); const row = db.prepare("SELECT last_complete_date FROM strategy_runs WHERE id=?").get(id) as Row | undefined;
    if (!row) throw new ApiNotFoundError("Strategy run not found");
    if (!validDate(input?.viewDate) || input.viewDate > text(row.last_complete_date)) throw new ApiBadRequestError("view date is outside the completed run");
    if (!db.prepare("SELECT 1 FROM strategy_checkpoints WHERE run_id=? AND date=?").get(id, input.viewDate)) throw new ApiBadRequestError("view date must be a completed trading day");
    db.prepare("UPDATE strategy_runs SET view_date=?,updated_at=? WHERE id=?").run(input.viewDate, now(), id); return getRunProjection(db, id);
  });
}
