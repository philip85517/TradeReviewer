import "server-only";

import Decimal from "decimal.js";
import { DatabaseSync } from "node:sqlite";

import {
  buildTradingViewAccountMigrationPlan,
  canonicalMigrationPlanDigest,
  type TradingViewAccountMigrationPlan,
  type TradingViewReferenceMigrationPlanRow,
  type TradingViewExecutionMigrationPlanRow,
} from "./tradingview-account-migration-plan";
import {
  buildTradingViewAccountMigrationSnapshot,
  type ReadonlySqliteRow,
  type ReadonlySqliteRows,
  type TradingViewSnapshotAdapterResult,
} from "./tradingview-account-migration-snapshot";
import {
  TradingViewMigrationTransactionError,
  type TradingViewAccountMigrationTransactionOptions,
  type TradingViewMigrationAlias,
  type TradingViewMigrationCommitRequest,
  type TradingViewMigrationCommitResult,
  type TradingViewMigrationEvaluation,
  type TradingViewMigrationExpectedAffectedRow,
  type TradingViewMigrationPreview,
  type TradingViewMigrationPreviewRequest,
  type TradingViewMigrationRollbackPreview,
  type TradingViewMigrationRollbackPreviewBlocker,
  type TradingViewMigrationRollbackPreviewRequest,
  type TradingViewMigrationRollbackRequest,
  type TradingViewMigrationRollbackResult,
} from "./tradingview-account-migration-contracts";
import {
  TRADINGVIEW_CANONICAL_ACCOUNT_ID,
} from "../trades/tradingview-account-identity";
import type { TradeExecution } from "../trades/types";
import { getCommittedAliases as readCommittedAliases } from "./tradingview-account-migration-aliases";
import {
  tradingViewMigrationDependencyGuardBlockers,
  writeTradingViewMigrationDependencyGuard,
} from "./tradingview-account-migration-dependency-guard";
import {
  EXECUTION_COLUMNS,
  PRINCIPAL_SPEC,
  REFERENCE_SPECS,
  type ReferenceSpec,
} from "./tradingview-account-migration-references";
import {
  normalizedCommitRequest,
  normalizedRollbackRequest,
  requestDigest,
} from "./tradingview-account-migration-request";
import {
  ledgerRows,
  markOperationRolledBack,
  parseResult,
  readOperation,
  readOperationByIdempotencyKey,
  writeLedger,
  writeOperation,
  writeResult,
  type TradingViewMigrationLedgerRow,
} from "./tradingview-account-migration-ledger";
import {
  cloneRow,
  cloneValue,
  identifier,
  jsonValue,
  parseJson,
  primaryValues,
  referenceFields,
  rowString,
  samePrimaryKey,
  type DbRow,
} from "./tradingview-account-migration-row";

type JsonRecord = Record<string, unknown>;
type SqlInput = string | number | bigint | Uint8Array | null;

type LedgerRow = TradingViewMigrationLedgerRow;

function digest(value: unknown): string {
  return canonicalMigrationPlanDigest(value);
}

function sqlInput(value: unknown): SqlInput {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") return value;
  if (value instanceof Uint8Array) return value;
  throw new Error("Unsupported SQLite value in migration transaction");
}

function decimalString(value: string): string {
  const decimal = new Decimal(value);
  if (!decimal.isFinite()) throw new Error("Invalid migration decimal");
  return decimal.toFixed();
}

function normalizeExecution(execution: TradeExecution): Readonly<Record<string, unknown>> {
  try {
    return {
      id: execution.id,
      accountId: execution.accountId,
      accountLabel: execution.accountLabel,
      instrument: execution.instrument,
      side: execution.side,
      executedAt: execution.executedAt,
      quantity: decimalString(execution.quantity),
      price: decimalString(execution.price),
      fee: decimalString(execution.fee),
      source: execution.source,
    };
  } catch {
    return {
      id: execution.id,
      accountId: execution.accountId,
      accountLabel: execution.accountLabel,
      instrument: execution.instrument,
      side: execution.side,
      executedAt: execution.executedAt,
      quantity: execution.quantity,
      price: execution.price,
      fee: execution.fee,
      source: execution.source,
    };
  }
}

function executionFromRow(row: DbRow): TradeExecution {
  const evidence = row.evidence_json === null || row.evidence_json === undefined
    ? {}
    : parseJson(row.evidence_json);
  const evidenceRecord = evidence && typeof evidence === "object" && !Array.isArray(evidence)
    ? evidence as JsonRecord
    : {};
  const sourceValue = evidenceRecord.source;
  const source = sourceValue && typeof sourceValue === "object" && !Array.isArray(sourceValue)
    ? cloneValue(sourceValue) as TradeExecution["source"]
    : { platform: "unknown", row: 0 };
  if (typeof row.trade_nature === "string" && source.tradeNature === undefined) source.tradeNature = row.trade_nature as TradeExecution["source"]["tradeNature"];
  if (typeof row.simulation_run_id === "string" && source.simulationRunId === undefined) source.simulationRunId = row.simulation_run_id;
  return {
    id: rowString(row, "id"),
    source,
    accountId: typeof row.account === "string" ? row.account : "",
    accountLabel: typeof evidenceRecord.accountLabel === "string" ? evidenceRecord.accountLabel : "",
    instrument: {
      id: rowString(row, "instrument_id"),
      symbol: rowString(row, "symbol"),
      name: rowString(row, "name"),
      market: rowString(row, "market"),
      currency: rowString(row, "currency"),
    },
    side: rowString(row, "side") as TradeExecution["side"],
    executedAt: rowString(row, "executed_at"),
    quantity: rowString(row, "quantity"),
    price: rowString(row, "price"),
    fee: typeof row.fee === "string" ? row.fee : "",
  };
}

function sqlColumn(field: string, spec: ReferenceSpec): string {
  const candidate = spec.jsonColumns.includes(`${field}_json`) ? `${field}_json` : field;
  if (!spec.columns.includes(candidate)) throw new TradingViewMigrationTransactionError("migration-unsupported-reference", `Reference field ${field} is not whitelisted.`);
  return candidate;
}

function readRow(database: DatabaseSync, table: string, spec: ReferenceSpec, fields: Readonly<Record<string, unknown>>): DbRow | null {
  const where = spec.primaryKeys.map((key) => `${identifier(key)} = ?`).join(" and ");
  const row = database.prepare(`select * from ${identifier(table)} where ${where}`).get(...primaryValues(fields, spec).map(sqlInput)) as DbRow | undefined;
  return cloneRow(row);
}

function updateRawRow(
  database: DatabaseSync,
  table: string,
  spec: ReferenceSpec,
  current: DbRow,
  next: Readonly<Record<string, unknown>>,
): DbRow {
  const nextRaw: DbRow = { ...current };
  for (const [field, value] of Object.entries(next)) {
    const column = sqlColumn(field, spec);
    nextRaw[column] = spec.jsonColumns.includes(column) ? jsonValue(value) : cloneValue(value);
  }
  const columns = Object.keys(nextRaw).filter((column) => spec.columns.includes(column));
  if (columns.length === 0) throw new TradingViewMigrationTransactionError("migration-unsupported-reference", `No whitelisted columns exist for ${table}.`);
  const assignments = columns.map((column) => `${identifier(column)} = ?`).join(", ");
  const where = spec.primaryKeys.map((key) => `${identifier(key)} = ?`).join(" and ");
  const currentFields = referenceFields(current, spec);
  const result = database.prepare(`update ${identifier(table)} set ${assignments} where ${where}`).run(
    ...columns.map((column) => sqlInput(nextRaw[column])),
    ...primaryValues(currentFields, spec).map(sqlInput),
  );
  if (Number(result.changes) !== 1) throw new TradingViewMigrationTransactionError("migration-stale", `Expected one ${table} row while applying migration.`);
  const updated = readRow(database, table, spec, referenceFields(nextRaw, spec));
  if (!updated) throw new TradingViewMigrationTransactionError("migration-stale", `Updated ${table} row could not be read back.`);
  return updated;
}

function replaceReferenceRawRow(
  database: DatabaseSync,
  table: string,
  spec: ReferenceSpec,
  current: DbRow,
  replacement: DbRow,
): void {
  const columns = Object.keys(replacement).filter((column) => spec.columns.includes(column));
  if (columns.length === 0) throw new TradingViewMigrationTransactionError("migration-unsupported-reference", `No whitelisted columns exist for ${table}.`);
  const assignments = columns.map((column) => `${identifier(column)} = ?`).join(", ");
  const where = spec.primaryKeys.map((key) => `${identifier(key)} = ?`).join(" and ");
  const currentFields = referenceFields(current, spec);
  const result = database.prepare(`update ${identifier(table)} set ${assignments} where ${where}`).run(
    ...columns.map((column) => sqlInput(replacement[column])),
    ...primaryValues(currentFields, spec).map(sqlInput),
  );
  if (Number(result.changes) !== 1) throw new TradingViewMigrationTransactionError("migration-rollback-stale", `Expected one ${table} row while restoring rollback state.`);
}

function deleteRawRow(database: DatabaseSync, table: string, spec: ReferenceSpec, row: DbRow): void {
  const fields = referenceFields(row, spec);
  const where = spec.primaryKeys.map((key) => `${identifier(key)} = ?`).join(" and ");
  const result = database.prepare(`delete from ${identifier(table)} where ${where}`).run(...primaryValues(fields, spec).map(sqlInput));
  if (Number(result.changes) !== 1) throw new TradingViewMigrationTransactionError("migration-rollback-stale", `Expected one ${table} row while deleting rollback state.`);
}

function insertRawRow(database: DatabaseSync, table: string, spec: ReferenceSpec, row: DbRow): DbRow {
  const columns = Object.keys(row).filter((column) => spec.columns.includes(column));
  if (columns.length === 0) throw new TradingViewMigrationTransactionError("migration-unsupported-reference", `No whitelisted columns exist for ${table}.`);
  const placeholders = columns.map(() => "?").join(", ");
  database.prepare(`insert into ${identifier(table)} (${columns.map(identifier).join(", ")}) values (${placeholders})`).run(...columns.map((column) => sqlInput(row[column])));
  const fields = referenceFields(row, spec);
  const inserted = readRow(database, table, spec, fields);
  if (!inserted) throw new TradingViewMigrationTransactionError("migration-stale", `Inserted ${table} row could not be read back.`);
  return inserted;
}

function readReferenceRow(database: DatabaseSync, table: string, fields: Readonly<Record<string, unknown>>): DbRow | null {
  const spec = REFERENCE_SPECS[table];
  if (!spec) throw new TradingViewMigrationTransactionError("migration-unsupported-reference", `Reference table ${table} is not whitelisted.`);
  return readRow(database, table, spec, fields);
}

function readAliases(database: DatabaseSync, operationId: string): TradingViewMigrationAlias[] {
  const rows = database.prepare("select operation_id, alias_kind, old_id, new_id from tradingview_account_migration_aliases where operation_id = ? order by alias_kind, old_id").all(operationId) as DbRow[];
  return rows.map((row) => ({
    operationId: rowString(row, "operation_id"),
    kind: rowString(row, "alias_kind") as TradingViewMigrationAlias["kind"],
    oldId: rowString(row, "old_id"),
    newId: rowString(row, "new_id"),
  }));
}

function updateReferenceRow(database: DatabaseSync, row: TradingViewReferenceMigrationPlanRow): LedgerRow | null {
  if (row.beforeDigest === row.afterDigest || row.status === "preserved") return null;
  const spec = REFERENCE_SPECS[row.table];
  if (!spec) throw new TradingViewMigrationTransactionError("migration-unsupported-reference", `Reference table ${row.table} is not whitelisted.`);
  const current = readReferenceRow(database, row.table, row.before);
  if (!current) throw new TradingViewMigrationTransactionError("migration-stale", `Reference ${row.table}/${row.primaryKey} no longer exists.`);
  const currentFields = referenceFields(current, spec);
  const comparableFields = Object.fromEntries(Object.keys(row.before).map((key) => [key, currentFields[key]]));
  if (Object.keys(comparableFields).some((key) => !(key in currentFields)) || digest(comparableFields) !== row.beforeDigest) {
    throw new TradingViewMigrationTransactionError("migration-stale", `Reference ${row.table}/${row.primaryKey} changed after preview.`);
  }
  if (!samePrimaryKey(row.before, row.after, spec) && readReferenceRow(database, row.table, row.after)) {
    throw new TradingViewMigrationTransactionError("migration-primary-key-conflict", `Reference ${row.table}/${row.primaryKey} maps onto an existing primary key.`);
  }
  const updated = updateRawRow(database, row.table, spec, current, row.after);
  const updatedFields = referenceFields(updated, spec);
  const comparableAfter = Object.fromEntries(Object.keys(row.after).map((key) => [key, updatedFields[key]]));
  if (digest(comparableAfter) !== row.afterDigest) {
    throw new TradingViewMigrationTransactionError("migration-stale", `Reference ${row.table}/${row.primaryKey} did not preserve its planned after image.`);
  }
  return {
    tableName: row.table,
    primaryKey: row.primaryKey,
    before: current,
    after: updated,
    beforeDigest: digest(current),
    afterDigest: digest(updated),
  };
}

function readExecutionRaw(database: DatabaseSync, executionId: string): DbRow | null {
  return cloneRow(database.prepare("select * from executions where id = ?").get(executionId) as DbRow | undefined);
}

function readExecutionForDigest(database: DatabaseSync, executionId: string): TradeExecution {
  const row = database.prepare(`
    select e.*, i.symbol, i.name, i.market, i.currency
    from executions e join instruments i on i.id = e.instrument_id
    where e.id = ?
  `).get(executionId) as DbRow | undefined;
  if (!row) throw new TradingViewMigrationTransactionError("migration-stale", `Execution ${executionId} no longer exists.`);
  return executionFromRow(row);
}

const EXECUTION_IMMUTABLE_COLUMNS = [
  "id", "import_batch_id", "instrument_id", "side", "executed_at", "quantity", "price", "fee", "currency", "trade_nature", "simulation_run_id",
] as const;

function assertExecutionImmutable(before: DbRow, after: DbRow, executionId: string): void {
  for (const column of EXECUTION_IMMUTABLE_COLUMNS) {
    if (before[column] !== after[column]) {
      throw new TradingViewMigrationTransactionError("migration-stale", `Execution ${executionId} changed immutable financial or source column ${column} during migration.`);
    }
  }
}

function currentExecutionLedgerRow(database: DatabaseSync, row: TradingViewExecutionMigrationPlanRow, operationId: string): LedgerRow {
  const current = readExecutionRaw(database, row.executionId);
  if (!current) throw new TradingViewMigrationTransactionError("migration-stale", `Execution ${row.executionId} no longer exists.`);
  const currentExecution = readExecutionForDigest(database, row.executionId);
  if (digest(normalizeExecution(currentExecution)) !== row.beforeDigest) {
    throw new TradingViewMigrationTransactionError("migration-stale", `Execution ${row.executionId} changed after preview.`);
  }
  if (row.beforeAccountId === row.afterAccountId) return {
    tableName: "executions",
    primaryKey: row.executionId,
    before: current,
    after: current,
    beforeDigest: digest(current),
    afterDigest: digest(current),
  };
  const evidenceValue = parseJson(current.evidence_json);
  if (!evidenceValue || typeof evidenceValue !== "object" || Array.isArray(evidenceValue)) {
    throw new TradingViewMigrationTransactionError("migration-stale", `Execution ${row.executionId} has no auditable evidence JSON.`);
  }
  const evidence = evidenceValue as JsonRecord;
  const source = evidence.source;
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new TradingViewMigrationTransactionError("migration-stale", `Execution ${row.executionId} has no auditable source evidence.`);
  }
  const correction = {
    originalAccountId: row.beforeAccountId,
    canonicalAccountId: row.afterAccountId,
    originalAccountLabel: row.beforeAccountLabel,
    reason: "tradingview-account-migration",
    operationId,
  };
  const nextEvidence = {
    ...evidence,
    accountLabel: row.afterAccountLabel,
    accountCorrection: correction,
  };
  database.prepare("update executions set account = ?, evidence_json = ?, updated_at = current_timestamp where id = ?")
    .run(row.afterAccountId, jsonValue(nextEvidence), row.executionId);
  const after = readExecutionRaw(database, row.executionId);
  if (!after) throw new TradingViewMigrationTransactionError("migration-stale", `Execution ${row.executionId} could not be read after update.`);
  assertExecutionImmutable(current, after, row.executionId);
  const afterExecution = readExecutionForDigest(database, row.executionId);
  if (digest(normalizeExecution(afterExecution)) !== row.afterDigest) {
    throw new TradingViewMigrationTransactionError("migration-stale", `Execution ${row.executionId} changed an immutable financial or source field during migration.`);
  }
  return {
    tableName: "executions",
    primaryKey: row.executionId,
    before: current,
    after,
    beforeDigest: digest(current),
    afterDigest: digest(after),
  };
}

function principalMatches(row: DbRow, amount: string, currency: string, asOf: string | null, status: string, source: string): boolean {
  try {
    return row.account_id === TRADINGVIEW_CANONICAL_ACCOUNT_ID
      && String(row.currency).toUpperCase() === currency.toUpperCase()
      && decimalString(String(row.amount)) === decimalString(amount)
      && (row.as_of ?? null) === asOf
      && row.status === status
      && row.source === source;
  } catch {
    return false;
  }
}

function readPrincipal(database: DatabaseSync): DbRow | null {
  return cloneRow(database.prepare("select * from account_principal_provisionals where account_id = ?").get(TRADINGVIEW_CANONICAL_ACCOUNT_ID) as DbRow | undefined);
}

function applyPrincipal(
  database: DatabaseSync,
  plan: TradingViewAccountMigrationPlan,
  now: string,
): { ledger: LedgerRow | null; revision?: number } {
  const action = plan.provisionalPrincipal.action;
  const current = readPrincipal(database);
  if (action === "conflict") throw new TradingViewMigrationTransactionError("migration-blocked", "The provisional principal plan is conflicting.");
  if (action === "no-op") {
    if (!current || !principalMatches(current, "100000", "CNY", null, "provisional", "user-default")) {
      throw new TradingViewMigrationTransactionError("migration-stale", "The expected provisional principal is no longer present.");
    }
    if (plan.provisionalPrincipal.revision !== undefined && Number(current.revision) !== plan.provisionalPrincipal.revision) {
      throw new TradingViewMigrationTransactionError("migration-stale", "The provisional principal revision changed after preview.");
    }
    return { ledger: null, revision: Number(current.revision) };
  }
  if (current) {
    if (!principalMatches(current, "100000", "CNY", null, "provisional", "user-default")) {
      throw new TradingViewMigrationTransactionError("canonical-account-conflict", "The canonical account already has a different principal.");
    }
    return { ledger: null, revision: Number(current.revision) };
  }
  const next = {
    account_id: TRADINGVIEW_CANONICAL_ACCOUNT_ID,
    currency: "CNY",
    amount: "100000",
    as_of: null,
    status: "provisional",
    source: "user-default",
    revision: 0,
    updated_at: now,
  };
  database.prepare("insert into account_principal_provisionals (account_id, currency, amount, as_of, status, source, revision, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(next.account_id, next.currency, next.amount, next.as_of, next.status, next.source, next.revision, next.updated_at);
  return {
    ledger: {
      tableName: "account_principal_provisionals",
      primaryKey: TRADINGVIEW_CANONICAL_ACCOUNT_ID,
      before: null,
      after: next,
      beforeDigest: digest(null),
      afterDigest: digest(next),
    },
    revision: 0,
  };
}

function begin(database: DatabaseSync, mode: "read" | "write"): void {
  database.exec(mode === "write" ? "begin immediate" : "begin");
}

function rollback(database: DatabaseSync): void {
  try { database.exec("rollback"); } catch { /* preserve the original failure */ }
}

function runTransaction<T>(database: DatabaseSync, mode: "read" | "write", work: () => T): T {
  begin(database, mode);
  try {
    const result = work();
    database.exec("commit");
    return result;
  } catch (error) {
    rollback(database);
    throw error;
  }
}

function readerFor(database: DatabaseSync): ReadonlySqliteRows {
  return {
    all<T extends ReadonlySqliteRow>(sql: string, params: readonly unknown[] = []): readonly T[] {
      return database.prepare(sql).all(...params.map(sqlInput)) as unknown as readonly T[];
    },
  };
}

function digestAffectedRows(rows: readonly LedgerRow[]): string {
  return digest(rows
    .map((row) => ({ tableName: row.tableName, primaryKey: row.primaryKey, afterDigest: row.afterDigest }))
    .sort((left, right) => `${left.tableName}\u0000${left.primaryKey}`.localeCompare(`${right.tableName}\u0000${right.primaryKey}`)));
}

function affectedPlanRows(plan: TradingViewAccountMigrationPlan): TradingViewMigrationExpectedAffectedRow[] {
  return [
    ...plan.executionPlan.map((row) => ({ table: "executions", key: row.executionId, beforeDigest: row.beforeDigest })),
    ...plan.referencePlan.map((row) => ({ table: row.table, key: row.primaryKey, beforeDigest: row.beforeDigest })),
  ];
}

function validateExpectedRows(plan: TradingViewAccountMigrationPlan, expected: readonly TradingViewMigrationExpectedAffectedRow[] | undefined): void {
  if (!expected) return;
  const expectedMap = new Map(expected.map((row) => [`${row.table}\u0000${row.key}`, row.beforeDigest]));
  const planRows = affectedPlanRows(plan);
  if (expectedMap.size !== expected.length || expectedMap.size !== planRows.length) {
    throw new TradingViewMigrationTransactionError("migration-stale", "The affected-row expectation does not match the current plan.");
  }
  for (const row of planRows) {
    if (expectedMap.get(`${row.table}\u0000${row.key}`) !== row.beforeDigest) {
      throw new TradingViewMigrationTransactionError("migration-stale", `The affected-row expectation for ${row.table}/${row.key} changed.`);
    }
  }
}

function migrationAliases(operationId: string, plan: TradingViewAccountMigrationPlan): TradingViewMigrationAlias[] {
  const aliases: TradingViewMigrationAlias[] = [];
  const accountIds = [...new Set(plan.executionPlan.map((row) => row.beforeAccountId).filter((id) => id !== TRADINGVIEW_CANONICAL_ACCOUNT_ID))];
  for (const oldId of accountIds) aliases.push({ operationId, kind: "account", oldId, newId: TRADINGVIEW_CANONICAL_ACCOUNT_ID });
  for (const row of plan.episodeMap) aliases.push({ operationId, kind: "episode", oldId: row.oldEpisodeId, newId: row.newEpisodeId });
  return aliases;
}

function writeAliases(database: DatabaseSync, aliases: readonly TradingViewMigrationAlias[]): void {
  const statement = database.prepare("insert into tradingview_account_migration_aliases (operation_id, alias_kind, old_id, new_id) values (?, ?, ?, ?)");
  for (const alias of aliases) statement.run(alias.operationId, alias.kind, alias.oldId, alias.newId);
}

function verifyExecutionConservation(database: DatabaseSync, plan: TradingViewAccountMigrationPlan, appliedRows: readonly LedgerRow[]): void {
  const beforeByExecutionId = new Map(
    appliedRows
      .filter((row) => row.tableName === "executions" && row.before)
      .map((row) => [row.primaryKey, row.before as DbRow]),
  );
  for (const row of plan.executionPlan) {
    const currentRaw = readExecutionRaw(database, row.executionId);
    if (!currentRaw) throw new TradingViewMigrationTransactionError("migration-stale", `Execution ${row.executionId} disappeared during migration.`);
    const beforeRaw = beforeByExecutionId.get(row.executionId);
    if (beforeRaw) assertExecutionImmutable(beforeRaw, currentRaw, row.executionId);
    if (currentRaw.account !== row.afterAccountId) {
      throw new TradingViewMigrationTransactionError("migration-stale", `Execution ${row.executionId} did not retain the planned canonical account.`);
    }
    const currentExecution = readExecutionForDigest(database, row.executionId);
    if (digest(normalizeExecution(currentExecution)) !== row.afterDigest) {
      throw new TradingViewMigrationTransactionError("migration-stale", `Execution ${row.executionId} did not preserve quantity, fee, source, or other financial fields after migration.`);
    }
  }
}

function verifyReferenceConservation(database: DatabaseSync, plan: TradingViewAccountMigrationPlan): void {
  for (const row of plan.referencePlan) {
    if (row.status === "preserved" || row.beforeDigest === row.afterDigest) continue;
    const spec = REFERENCE_SPECS[row.table];
    if (!spec) throw new TradingViewMigrationTransactionError("migration-unsupported-reference", `Reference table ${row.table} is not whitelisted.`);
    const current = readReferenceRow(database, row.table, row.after);
    if (!current) throw new TradingViewMigrationTransactionError("migration-stale", `Reference ${row.table}/${row.primaryKey} disappeared during migration.`);
    const currentFields = referenceFields(current, spec);
    const comparable = Object.fromEntries(Object.keys(row.after).map((key) => [key, currentFields[key]]));
    if (digest(comparable) !== row.afterDigest) {
      throw new TradingViewMigrationTransactionError("migration-stale", `Reference ${row.table}/${row.primaryKey} changed after its migration write.`);
    }
  }
}

function executePlan(database: DatabaseSync, operationId: string, plan: TradingViewAccountMigrationPlan, now: string): { rows: LedgerRow[]; principalRevision?: number } {
  database.exec("pragma defer_foreign_keys = on");
  const rows: LedgerRow[] = [];
  const executionIds = new Set<string>();
  for (const row of plan.executionPlan) {
    if (executionIds.has(row.executionId)) throw new TradingViewMigrationTransactionError("migration-stale", `Execution ${row.executionId} occurs more than once in the plan.`);
    executionIds.add(row.executionId);
    const ledger = currentExecutionLedgerRow(database, row, operationId);
    if (ledger.beforeDigest !== ledger.afterDigest || row.beforeAccountId !== row.afterAccountId) rows.push(ledger);
  }
  const referenceRows = [...plan.referencePlan].sort((left, right) => left.table.localeCompare(right.table) || left.primaryKey.localeCompare(right.primaryKey));
  for (const row of referenceRows) {
    const ledger = updateReferenceRow(database, row);
    if (ledger) rows.push(ledger);
  }
  const principal = applyPrincipal(database, plan, now);
  if (principal.ledger) rows.push(principal.ledger);
  if (principal.ledger?.after) {
    const currentPrincipal = readPrincipal(database);
    if (!currentPrincipal || digest(currentPrincipal) !== digest(principal.ledger.after)) {
      throw new TradingViewMigrationTransactionError("migration-stale", "The provisional principal changed during migration.");
    }
  }
  verifyExecutionConservation(database, plan, rows);
  verifyReferenceConservation(database, plan);
  return { rows, principalRevision: principal.revision };
}

function currentRawRow(database: DatabaseSync, table: string, raw: DbRow): DbRow | null {
  if (table === "executions") return readExecutionRaw(database, rowString(raw, "id"));
  if (table === "account_principal_provisionals") return readPrincipal(database);
  const spec = REFERENCE_SPECS[table];
  if (!spec) throw new TradingViewMigrationTransactionError("migration-unsupported-reference", `Reference table ${table} is not whitelisted.`);
  return readReferenceRow(database, table, referenceFields(raw, spec));
}

function restoreRawRow(database: DatabaseSync, table: string, before: DbRow | null, after: DbRow | null): void {
  if (!after && before) {
    if (table === "executions") {
      if (currentRawRow(database, table, before)) throw new TradingViewMigrationTransactionError("migration-rollback-stale", `Execution ${rowString(before, "id")} already exists during rollback.`);
      const columns = Object.keys(before).filter((column) => EXECUTION_COLUMNS.has(column));
      database.prepare(`insert into executions (${columns.map(identifier).join(", ")}) values (${columns.map(() => "?").join(", ")})`).run(...columns.map((column) => sqlInput(before[column])));
      return;
    }
    if (table === "account_principal_provisionals") {
      insertRawRow(database, table, PRINCIPAL_SPEC, before);
      return;
    }
    const spec = REFERENCE_SPECS[table];
    if (!spec) throw new TradingViewMigrationTransactionError("migration-unsupported-reference", `Reference table ${table} is not whitelisted.`);
    insertRawRow(database, table, spec, before);
    return;
  }
  if (after && !before) {
    if (table === "executions") {
      const result = database.prepare("delete from executions where id = ?").run(rowString(after, "id"));
      if (Number(result.changes) !== 1) throw new TradingViewMigrationTransactionError("migration-rollback-stale", `Expected one execution ${rowString(after, "id")} while deleting rollback state.`);
      return;
    }
    if (table === "account_principal_provisionals") {
      const result = database.prepare("delete from account_principal_provisionals where account_id = ?").run(rowString(after, "account_id"));
      if (Number(result.changes) !== 1) throw new TradingViewMigrationTransactionError("migration-rollback-stale", "Expected one provisional principal while deleting rollback state.");
      return;
    }
    const spec = REFERENCE_SPECS[table];
    if (!spec) throw new TradingViewMigrationTransactionError("migration-unsupported-reference", `Reference table ${table} is not whitelisted.`);
    deleteRawRow(database, table, spec, after);
    return;
  }
  if (!after || !before) return;
  if (table === "executions") {
    const current = readExecutionRaw(database, rowString(after, "id"));
    if (!current) throw new TradingViewMigrationTransactionError("migration-rollback-stale", `Execution ${rowString(after, "id")} disappeared during rollback.`);
    const columns = Object.keys(before).filter((column) => EXECUTION_COLUMNS.has(column));
    const assignments = columns.map((column) => `${identifier(column)} = ?`).join(", ");
    const result = database.prepare(`update executions set ${assignments} where id = ?`).run(...columns.map((column) => sqlInput(before[column])), rowString(after, "id"));
    if (Number(result.changes) !== 1) throw new TradingViewMigrationTransactionError("migration-rollback-stale", `Expected one execution ${rowString(after, "id")} while restoring rollback state.`);
    return;
  }
  if (table === "account_principal_provisionals") {
    const current = readPrincipal(database);
    if (!current) throw new TradingViewMigrationTransactionError("migration-rollback-stale", "The provisional principal disappeared during rollback.");
    const columns = PRINCIPAL_SPEC.columns;
    const assignments = columns.map((column) => `${identifier(column)} = ?`).join(", ");
    const result = database.prepare(`update account_principal_provisionals set ${assignments} where account_id = ?`).run(...columns.map((column) => sqlInput(before[column])), rowString(after, "account_id"));
    if (Number(result.changes) !== 1) throw new TradingViewMigrationTransactionError("migration-rollback-stale", "Expected one provisional principal while restoring rollback state.");
    return;
  }
  const spec = REFERENCE_SPECS[table];
  if (!spec) throw new TradingViewMigrationTransactionError("migration-unsupported-reference", `Reference table ${table} is not whitelisted.`);
  const current = readReferenceRow(database, table, referenceFields(after, spec));
  if (!current) throw new TradingViewMigrationTransactionError("migration-rollback-stale", `Reference ${table} disappeared during rollback.`);
  if (!samePrimaryKey(referenceFields(after, spec), referenceFields(before, spec), spec) && readReferenceRow(database, table, referenceFields(before, spec))) {
    throw new TradingViewMigrationTransactionError("migration-rollback-stale", `Reference ${table} target is occupied during rollback.`);
  }
  replaceReferenceRawRow(database, table, spec, current, before);
}

/**
 * Verify every inverse write from the database after all restores have run.
 * The expected before image is only a guard; the rollback audit must be built
 * from the rows that were actually read back. Any trigger or other write-side
 * effect therefore aborts the enclosing transaction before a success record
 * can be written.
 */
function verifyRollbackRestoration(database: DatabaseSync, rows: readonly LedgerRow[]): LedgerRow[] {
  return rows.map((row) => {
    const restored = row.before
      ? currentRawRow(database, row.tableName, row.before)
      : row.after
        ? currentRawRow(database, row.tableName, row.after)
        : null;
    if (row.before) {
      if (!restored) {
        throw new TradingViewMigrationTransactionError("migration-rollback-stale", `Rollback ${row.tableName}/${row.primaryKey} did not restore its target row.`);
      }
      if (digest(restored) !== row.beforeDigest) {
        throw new TradingViewMigrationTransactionError("migration-rollback-stale", `Rollback ${row.tableName}/${row.primaryKey} did not preserve its before image.`);
      }
    } else if (restored) {
      throw new TradingViewMigrationTransactionError("migration-rollback-stale", `Rollback ${row.tableName}/${row.primaryKey} did not delete its target row.`);
    }

    return {
      tableName: row.tableName,
      primaryKey: row.primaryKey,
      before: row.after,
      after: restored,
      beforeDigest: digest(row.after),
      afterDigest: digest(restored),
    };
  });
}

type RollbackValidation = {
  original: DbRow;
  rows: LedgerRow[];
  aliases: TradingViewMigrationAlias[];
  blockers: TradingViewMigrationRollbackPreviewBlocker[];
  expectedAfterSnapshotDigest: string;
};

function rollbackValidation(
  database: DatabaseSync,
  operationId: string,
  expectedAfterSnapshotDigest: string | undefined,
): RollbackValidation {
  const original = readOperation(database, operationId);
  if (!original) {
    return {
      original: {},
      rows: [],
      aliases: [],
      blockers: [{ code: "migration-operation-not-found", message: "The migration operation does not exist." }],
      expectedAfterSnapshotDigest: expectedAfterSnapshotDigest ?? "",
    };
  }

  const rows = ledgerRows(database, operationId);
  const aliases = readAliases(database, operationId);
  const expected = typeof original.after_snapshot_digest === "string" ? original.after_snapshot_digest : "";
  const blockers: TradingViewMigrationRollbackPreviewBlocker[] = [];
  if (original.operation_kind !== "commit" || original.status !== "committed") {
    blockers.push({ code: "migration-rollback-conflict", message: "The migration operation is not rollbackable." });
  }
  if (expectedAfterSnapshotDigest !== undefined && expected !== expectedAfterSnapshotDigest) {
    blockers.push({ code: "migration-rollback-stale", message: "The migration after-state digest is stale." });
  }
  for (const row of rows) {
    const current = row.after ? currentRawRow(database, row.tableName, row.after) : null;
    if (row.after && (!current || digest(current) !== row.afterDigest)) {
      blockers.push({
        code: "migration-rollback-stale",
        message: `The affected ${row.tableName}/${row.primaryKey} row changed after migration.`,
        table: row.tableName,
        primaryKey: row.primaryKey,
      });
    }
    if (!row.after && current) {
      blockers.push({
        code: "migration-rollback-stale",
        message: `The deleted ${row.tableName}/${row.primaryKey} row was recreated after migration.`,
        table: row.tableName,
        primaryKey: row.primaryKey,
      });
    }
  }
  blockers.push(...tradingViewMigrationDependencyGuardBlockers(database, operationId, aliases));
  return {
    original,
    rows,
    aliases,
    blockers,
    expectedAfterSnapshotDigest: expected,
  };
}

function throwRollbackBlocker(blocker: TradingViewMigrationRollbackPreviewBlocker): never {
  throw new TradingViewMigrationTransactionError(blocker.code, blocker.message, {
    ...(blocker.table ? { table: blocker.table } : {}),
    ...(blocker.primaryKey ? { primaryKey: blocker.primaryKey } : {}),
  });
}

function evaluate(
  database: DatabaseSync,
  options: TradingViewAccountMigrationTransactionOptions,
): TradingViewMigrationEvaluation & { adapter: TradingViewSnapshotAdapterResult } {
  const adapter = (options.snapshotBuilder ?? buildTradingViewAccountMigrationSnapshot)(readerFor(database));
  const plan = (options.planBuilder ?? buildTradingViewAccountMigrationPlan)(adapter.snapshot);
  return { snapshot: adapter, plan, adapter };
}

export class TradingViewAccountMigrationStore {
  private readonly options: TradingViewAccountMigrationTransactionOptions;

  constructor(
    private readonly database: DatabaseSync,
    options: TradingViewAccountMigrationTransactionOptions = {},
  ) {
    this.options = options;
  }

  preview(request: TradingViewMigrationPreviewRequest = {}): TradingViewMigrationPreview {
    return runTransaction(this.database, "read", () => {
      const evaluated = evaluate(this.database, this.options);
      return {
        operationId: request.operationId ?? crypto.randomUUID(),
        snapshotDigest: evaluated.adapter.snapshotDigest,
        adapterBlockers: evaluated.adapter.blockers,
        ...evaluated.plan,
        status: evaluated.adapter.blockers.length > 0 || evaluated.plan.blockers.length > 0 ? "blocked" : evaluated.plan.status,
        blockers: evaluated.plan.blockers,
      };
    });
  }

  commit(request: TradingViewMigrationCommitRequest): TradingViewMigrationCommitResult {
    const requestSummary = normalizedCommitRequest(request);
    return runTransaction(this.database, "write", () => {
      const existing = readOperation(this.database, request.operationId);
      if (existing) {
        const sameRequest = existing.operation_kind === "commit"
          && requestDigest(parseJson(existing.request_json)) === requestDigest(requestSummary);
        if (sameRequest && existing.status === "committed") {
          const result = parseResult<TradingViewMigrationCommitResult>(existing);
          return { ...result, idempotent: true };
        }
        throw new TradingViewMigrationTransactionError("migration-idempotency-conflict", "The migration operation was already used with different parameters.");
      }
      const reusedKey = readOperationByIdempotencyKey(this.database, request.idempotencyKey);
      if (reusedKey) throw new TradingViewMigrationTransactionError("migration-idempotency-conflict", "The idempotency key belongs to another migration operation.");

      const evaluated = evaluate(this.database, this.options);
      const plan = evaluated.plan;
      if (evaluated.adapter.blockers.length > 0 || plan.blockers.length > 0 || plan.status !== "ready") {
        throw new TradingViewMigrationTransactionError("migration-blocked", "The migration cannot commit while adapter or planner blockers remain.", {
          adapterBlockers: evaluated.adapter.blockers,
          blockers: plan.blockers,
        });
      }
      if (plan.baseSnapshotDigest !== request.baseSnapshotDigest || plan.planDigest !== request.planDigest) {
        throw new TradingViewMigrationTransactionError("migration-stale", "The migration plan changed after preview.");
      }
      if (request.episodeMapDigest && digest(plan.episodeMap) !== request.episodeMapDigest) {
        throw new TradingViewMigrationTransactionError("migration-stale", "The episode mapping changed after preview.");
      }
      validateExpectedRows(plan, request.expectedAffectedRows);
      if (request.provisionalPrincipalAction && request.provisionalPrincipalAction !== plan.provisionalPrincipal.action) {
        throw new TradingViewMigrationTransactionError("migration-stale", "The provisional principal action changed after preview.");
      }

      const now = this.options.now?.() ?? new Date().toISOString();
      writeOperation(this.database, request.operationId, "commit", null, request.idempotencyKey, request.planDigest, request.baseSnapshotDigest, now, requestSummary);
      const applied = executePlan(this.database, request.operationId, plan, now);
      const afterSnapshotDigest = digestAffectedRows(applied.rows);
      const result: TradingViewMigrationCommitResult = {
        operationId: request.operationId,
        status: "committed",
        idempotent: false,
        afterSnapshotDigest,
        affectedRows: applied.rows.length,
        executionCount: plan.executionPlan.length,
        quantity: plan.counts.quantity,
        fee: plan.counts.fee,
        episodeMap: plan.episodeMap,
        ...(applied.principalRevision === undefined ? {} : { provisionalPrincipalRevision: applied.principalRevision }),
      };
      writeLedger(this.database, request.operationId, applied.rows);
      const aliases = migrationAliases(request.operationId, plan);
      writeAliases(this.database, aliases);
      writeTradingViewMigrationDependencyGuard(this.database, request.operationId, aliases);
      writeResult(this.database, request.operationId, result, afterSnapshotDigest, now);
      return result;
    });
  }

  rollbackPreview(request: TradingViewMigrationRollbackPreviewRequest): TradingViewMigrationRollbackPreview {
    return runTransaction(this.database, "read", () => {
      const validation = rollbackValidation(this.database, request.operationId, request.expectedAfterSnapshotDigest);
      return {
        operationId: request.operationId,
        status: validation.blockers.length === 0 ? "ready" : "blocked",
        expectedAfterSnapshotDigest: validation.expectedAfterSnapshotDigest,
        affectedRows: validation.rows.length,
        aliases: validation.aliases,
        blockers: validation.blockers,
      };
    });
  }

  rollback(request: TradingViewMigrationRollbackRequest): TradingViewMigrationRollbackResult {
    const requestSummary = normalizedRollbackRequest(request);
    return runTransaction(this.database, "write", () => {
      const existingRollback = readOperation(this.database, request.rollbackOperationId);
      if (existingRollback) {
        const sameRequest = existingRollback.operation_kind === "rollback"
          && existingRollback.parent_operation_id === request.operationId
          && requestDigest(parseJson(existingRollback.request_json)) === requestDigest(requestSummary);
        if (!sameRequest) {
          throw new TradingViewMigrationTransactionError("migration-rollback-conflict", "The rollback operation was already used with different parameters.");
        }
        const result = parseResult<TradingViewMigrationRollbackResult>(existingRollback);
        return { ...result, idempotent: true };
      }
      const validation = rollbackValidation(this.database, request.operationId, request.expectedAfterSnapshotDigest);
      const blocker = validation.blockers[0];
      if (blocker) throwRollbackBlocker(blocker);
      const original = validation.original;
      const rows = validation.rows;
      const now = this.options.now?.() ?? new Date().toISOString();
      const rollbackIdempotencyKey = `rollback:${request.rollbackOperationId}`;
      writeOperation(this.database, request.rollbackOperationId, "rollback", request.operationId, rollbackIdempotencyKey, rowString(original, "plan_digest"), request.expectedAfterSnapshotDigest, now, requestSummary);
      databaseDeferForeignKeys(this.database);
      const rollbackRows: LedgerRow[] = [];
      for (const row of [...rows].reverse()) {
        const before = row.before;
        const after = row.after;
        restoreRawRow(this.database, row.tableName, before, after);
      }
      rollbackRows.push(...verifyRollbackRestoration(this.database, rows));
      const afterSnapshotDigest = digestAffectedRows(rollbackRows);
      const result: TradingViewMigrationRollbackResult = {
        operationId: request.operationId,
        rollbackOperationId: request.rollbackOperationId,
        status: "rolled-back",
        idempotent: false,
        afterSnapshotDigest,
        affectedRows: rollbackRows.length,
      };
      writeLedger(this.database, request.rollbackOperationId, rollbackRows);
      writeResult(this.database, request.rollbackOperationId, result, afterSnapshotDigest, now);
      markOperationRolledBack(this.database, request.operationId, now);
      return result;
    });
  }

  getCommittedAliases(operationId?: string): TradingViewMigrationAlias[] {
    return readCommittedAliases(this.database, operationId);
  }
}

function databaseDeferForeignKeys(database: DatabaseSync): void {
  database.exec("pragma defer_foreign_keys = on");
}

export class TradingViewAccountMigrationTransactionStore extends TradingViewAccountMigrationStore {}

export function previewTradingViewAccountMigration(database: DatabaseSync, request: TradingViewMigrationPreviewRequest = {}, options: TradingViewAccountMigrationTransactionOptions = {}): TradingViewMigrationPreview {
  return new TradingViewAccountMigrationStore(database, options).preview(request);
}

export function commitTradingViewAccountMigration(database: DatabaseSync, request: TradingViewMigrationCommitRequest, options: TradingViewAccountMigrationTransactionOptions = {}): TradingViewMigrationCommitResult {
  return new TradingViewAccountMigrationStore(database, options).commit(request);
}

export function rollbackTradingViewAccountMigration(database: DatabaseSync, request: TradingViewMigrationRollbackRequest, options: TradingViewAccountMigrationTransactionOptions = {}): TradingViewMigrationRollbackResult {
  return new TradingViewAccountMigrationStore(database, options).rollback(request);
}

export function rollbackPreviewTradingViewAccountMigration(database: DatabaseSync, request: TradingViewMigrationRollbackPreviewRequest, options: TradingViewAccountMigrationTransactionOptions = {}): TradingViewMigrationRollbackPreview {
  return new TradingViewAccountMigrationStore(database, options).rollbackPreview(request);
}

export const previewRollbackTradingViewAccountMigration = rollbackPreviewTradingViewAccountMigration;
