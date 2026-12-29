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
  StrategyDefinition,
  StrategyDefinitionInput,
  StrategyExecutionModel,
  StrategyInputSource,
  StrategyMarketBarInput,
  StrategyRun,
  StrategyRunInput,
  StrategyViewInput,
} from "../contracts/strategy";
import {
  DEMO_BARS,
  DEMO_EXECUTION,
  DEMO_SOURCE,
  DEMO_START_DATE,
  DEMO_STRATEGY_KIND,
} from "./strategy-sample";
import {
  defaultExecution,
  normalizeRules,
  normalizeSource,
  requireId,
} from "./strategy-input";
import { readJson, readRunCheckpoint } from "./strategy-read";
import {
  mapStrategyDefinition,
  readCurrentStrategyVersion,
  readStrategyDefinitionRow,
  readStrategyDefinitionRows,
} from "./strategy-definition-read";
import { readStrategyRunProjection } from "./strategy-run-projection";
import {
  barsForSignal,
  currentBarInputs,
  nextBarDate,
} from "./strategy-market-read";
import { persistStrategyRunInitialization } from "./strategy-run-init-store";
import { persistStrategyStep } from "./strategy-step-store";
import {
  persistStrategyDefinitionArchive,
  persistStrategyDefinitionCreation,
  persistStrategyDefinitionUpdate,
} from "./strategy-definition-store";
import {
  computeStrategySignal,
  executeStrategyAtOpen,
  StrategyRebalanceError,
  valueStrategyAtClose,
} from "./strategy-rebalance";

type Row = Record<string, unknown>;
const now = () => new Date().toISOString();
const text = (value: unknown) => String(value ?? "");
const validDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

function findDefinitionRow(db: DatabaseSync, id: string): { row: Row; version: Row } {
  const row = readStrategyDefinitionRow(db, id);
  if (!row) throw new ApiNotFoundError("Strategy not found");
  const version = readCurrentStrategyVersion(db, id, Number(row.current_version));
  if (!version) throw new Error("Strategy version is missing");
  return { row, version };
}

export function listStrategies(db: DatabaseSync): StrategyDefinition[] {
  return readStrategyDefinitionRows(db).map(row => {
    const version = readCurrentStrategyVersion(db, text(row.id), Number(row.current_version)) as Row;
    return mapStrategyDefinition(row, version);
  });
}

export function getStrategy(db: DatabaseSync, id: string): StrategyDefinition {
  const found = findDefinitionRow(db, requireId(id, "strategy id"));
  return mapStrategyDefinition(found.row, found.version);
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
    persistStrategyDefinitionCreation(db, {
      strategyId: id,
      versionId,
      name,
      market,
      currency,
      kind,
      description: typeof input.description === "string" ? input.description.trim() : "",
      rules,
      source,
      updatedAt: stamp,
    });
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
    const changed = persistStrategyDefinitionUpdate(db, {
      strategyId,
      versionId,
      name,
      market,
      currency,
      kind,
      description: typeof input.description === "string" ? input.description.trim() : text(current.row.description),
      rules,
      source,
      version: nextVersion,
      previousVersion: Number(current.row.current_version),
      updatedAt: stamp,
    });
    if (changed !== 1) throw new ApiConflictError("Strategy was changed by another request");
    return getStrategy(db, strategyId);
  });
}

export function deleteStrategy(db: DatabaseSync, id: string): void {
  withSqliteTransaction(db, () => {
    const strategyId = requireId(id, "strategy id");
    if (!db.prepare("SELECT id FROM strategy_definitions WHERE id=? AND archived=0").get(strategyId)) throw new ApiNotFoundError("Strategy not found");
    persistStrategyDefinitionArchive(db, { strategyId, updatedAt: now() });
  });
}

function* normalizeBars(
  bars: readonly StrategyMarketBarInput[],
): Iterable<StrategyMarketBarInput> {
  for (const bar of bars) {
    if (!validDate(bar.date) || !bar.instrumentId || [bar.open, bar.high, bar.low, bar.close].some(value => !/^\d+(\.\d+)?$/.test(value))) throw new ApiBadRequestError("strategy market bar is invalid");
    yield { ...bar, instrumentId: requireId(bar.instrumentId, "instrument id") };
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
    const initial = { date: startDate, cash: execution.initialCapital, marketValue: "0.00", netAsset: execution.initialCapital, cumulativeReturn: "0.00000000", maxDrawdown: "0.00000000", holdings: [] } satisfies StrategyCheckpoint;
    persistStrategyRunInitialization(db, {
      runId: id,
      strategyVersionId: text(found.version.id),
      source,
      execution,
      startDate,
      createdAt: stamp,
      bars: normalizeBars(DEMO_BARS),
      checkpoint: initial,
    });
    return getRunProjection(db, id);
  });
}

export function getRunProjection(db: DatabaseSync, runId: string, requestedViewDate?: string): StrategyRun {
  const result = readStrategyRunProjection(
    db,
    requireId(runId, "run id"),
    requestedViewDate,
  );
  if (result.kind === "not-found") throw new ApiNotFoundError("Strategy run not found");
  if (result.kind === "invalid-view-date") throw new ApiBadRequestError("view date is outside the completed run");
  if (result.kind === "incomplete-view-date") throw new ApiBadRequestError("view date must be a completed trading day");
  return result.run;
}

export function listRuns(db: DatabaseSync, strategyId: string): StrategyRun[] {
  const id = requireId(strategyId, "strategy id"); if (!db.prepare("SELECT 1 FROM strategy_definitions WHERE id=?").get(id)) throw new ApiNotFoundError("Strategy not found");
  return (db.prepare("SELECT r.id FROM strategy_runs r JOIN strategy_versions v ON v.id=r.strategy_version_id WHERE v.strategy_id=? ORDER BY r.created_at DESC").all(id) as Row[]).map(row => getRunProjection(db, text(row.id)));
}

function rebalanceStep<T>(step: () => T): T {
  try {
    return step();
  } catch (error) {
    if (!(error instanceof StrategyRebalanceError)) throw error;
    if (error.kind === "missing-history") throw new ApiConflictError(error.message);
    throw new ApiBadRequestError(error.message);
  }
}

export function advanceRun(db: DatabaseSync, runId: string, input: StrategyAdvanceInput = {}): StrategyRun {
  return withSqliteTransaction(db, () => {
    const id = requireId(runId, "run id");
    const run = db
      .prepare(
        "SELECT r.*,v.strategy_id FROM strategy_runs r JOIN strategy_versions v ON v.id=r.strategy_version_id WHERE r.id=?",
      )
      .get(id) as Row | undefined;
    if (!run) throw new ApiNotFoundError("Strategy run not found");
    if (input.idempotencyKey && input.idempotencyKey === run.last_idempotency_key) {
      if (input.expectedRevision !== undefined && input.expectedRevision !== Number(run.revision) - 1)
        throw new ApiConflictError("Strategy run idempotency key was used with a different expected revision");
      return getRunProjection(db, id);
    }
    if (input.expectedRevision !== undefined && input.expectedRevision !== Number(run.revision))
      throw new ApiConflictError("Strategy run is stale");
    if (text(run.view_date) !== text(run.last_complete_date))
      throw new ApiConflictError("Return to the latest completed day before advancing");
    if (text(run.status) === "complete") return getRunProjection(db, id);
    const nextDate = nextBarDate(db, id, text(run.last_complete_date));
    if (!nextDate) {
      db.prepare("UPDATE strategy_runs SET status='complete',updated_at=? WHERE id=?").run(now(), id);
      return getRunProjection(db, id);
    }
    const previous = readRunCheckpoint(db, id, text(run.last_complete_date));
    const source = readJson<StrategyInputSource>(run.source_json, DEMO_SOURCE);
    const signalBars = barsForSignal(db, id, nextDate);
    const { selectedInstrumentId: selected, comparison } = rebalanceStep(() =>
      computeStrategySignal(signalBars, source.universe),
    );

    const execution = readJson<StrategyExecutionModel>(run.execution_json, DEMO_EXECUTION);
    const currentBars = currentBarInputs(db, id, nextDate);
    const openExecution = rebalanceStep(() =>
      executeStrategyAtOpen({
        date: nextDate,
        selectedInstrumentId: selected,
        previousHoldings: previous.holdings,
        openingBars: currentBars.opening,
        cash: Number(previous.cash),
        quantity: execution.quantity,
        createOrderId: randomUUID,
      }),
    );

    const historical = (
      db.prepare("SELECT net_asset FROM strategy_checkpoints WHERE run_id=? ORDER BY date").all(id) as Row[]
    ).map(row => Number(row.net_asset));
    const result = valueStrategyAtClose({
      date: nextDate,
      cash: openExecution.cash,
      holdings: openExecution.holdings,
      closingBars: currentBars.closing,
      initialCapital: Number(execution.initialCapital),
      previousMaxDrawdown: Number(previous.maxDrawdown),
      historicalNetAssets: historical,
    });

    const { orders } = openExecution;
    const status = selected ? "signal" : "no-signal";
    const reason =
      comparison +
      (selected
        ? `目标持仓 ${selected} 100 股。`
        : previous.holdings.length > 0
          ? "卖出持仓并转为空仓。"
          : "保持空仓。");
    persistStrategyStep(db, {
      runId: id,
      decision: { date: nextDate, status, selectedInstrumentId: selected, reason, orders },
      checkpoint: result,
    });
    const revision = Number(run.revision) + 1;
    const complete = !nextBarDate(db, id, nextDate);
    db.prepare(
      "UPDATE strategy_runs SET status=?,view_date=?,latest_date=?,last_complete_date=?,revision=?,last_idempotency_key=?,updated_at=? WHERE id=? AND revision=?",
    ).run(
      complete ? "complete" : "running",
      nextDate,
      nextDate,
      nextDate,
      revision,
      input.idempotencyKey ?? null,
      now(),
      id,
      Number(run.revision),
    );
    if (Number((db.prepare("SELECT changes() AS count").get() as Row).count) !== 1)
      throw new ApiConflictError("Strategy run was changed by another request");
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
