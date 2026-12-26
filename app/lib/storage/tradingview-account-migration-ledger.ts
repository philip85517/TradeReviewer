import type { DatabaseSync } from "node:sqlite";

import {
  cloneRow,
  jsonValue,
  parseJson,
  rowString,
  type DbRow,
} from "./tradingview-account-migration-row";

export type TradingViewMigrationLedgerRow = {
  tableName: string;
  primaryKey: string;
  before: DbRow | null;
  after: DbRow | null;
  beforeDigest: string;
  afterDigest: string;
};

export type TradingViewMigrationOperationKind = "commit" | "rollback";

export type TradingViewMigrationOperationRow = DbRow;

export function readOperation(database: DatabaseSync, operationId: string): TradingViewMigrationOperationRow | null {
  return cloneRow(database.prepare("select * from tradingview_account_migration_operations where operation_id = ?").get(operationId) as DbRow | undefined);
}

export function readOperationByIdempotencyKey(database: DatabaseSync, idempotencyKey: string): TradingViewMigrationOperationRow | null {
  return cloneRow(database.prepare("select operation_id from tradingview_account_migration_operations where idempotency_key = ?").get(idempotencyKey) as DbRow | undefined);
}

export function parseResult<T>(row: TradingViewMigrationOperationRow): T {
  const value = parseJson(row.result_json);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid migration operation result");
  return value as T;
}

export function writeOperation(
  database: DatabaseSync,
  operationId: string,
  kind: TradingViewMigrationOperationKind,
  parentOperationId: string | null,
  idempotencyKey: string,
  planDigest: string,
  baseSnapshotDigest: string,
  now: string,
  request: unknown,
): void {
  const status = kind === "rollback" ? "rolled-back" : "committed";
  database.prepare(`
    insert into tradingview_account_migration_operations
      (operation_id, operation_kind, parent_operation_id, idempotency_key, plan_digest, base_snapshot_digest, status, request_json, result_json, created_at, updated_at)
    values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(operationId, kind, parentOperationId, idempotencyKey, planDigest, baseSnapshotDigest, status, jsonValue(request), "{}", now, now);
}

export function writeLedger(database: DatabaseSync, operationId: string, rows: readonly TradingViewMigrationLedgerRow[]): void {
  const statement = database.prepare(`
    insert into tradingview_account_migration_rows
      (operation_id, table_name, primary_key, before_json, after_json, before_digest, after_digest)
    values (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const row of rows) {
    statement.run(operationId, row.tableName, row.primaryKey, jsonValue(row.before), jsonValue(row.after), row.beforeDigest, row.afterDigest);
  }
}

export function ledgerRows(database: DatabaseSync, operationId: string): TradingViewMigrationLedgerRow[] {
  const rows = database.prepare("select table_name, primary_key, before_json, after_json, before_digest, after_digest from tradingview_account_migration_rows where operation_id = ? order by rowid").all(operationId) as DbRow[];
  return rows.map((row) => ({
    tableName: rowString(row, "table_name"),
    primaryKey: rowString(row, "primary_key"),
    before: parseJson(row.before_json) as DbRow | null,
    after: parseJson(row.after_json) as DbRow | null,
    beforeDigest: rowString(row, "before_digest"),
    afterDigest: rowString(row, "after_digest"),
  }));
}

export function writeResult(
  database: DatabaseSync,
  operationId: string,
  result: Readonly<Record<string, unknown>>,
  afterSnapshotDigest: string,
  now: string,
): void {
  database.prepare("update tradingview_account_migration_operations set after_snapshot_digest = ?, result_json = ?, updated_at = ? where operation_id = ?")
    .run(afterSnapshotDigest, jsonValue(result), now, operationId);
}

export function markOperationRolledBack(database: DatabaseSync, operationId: string, now: string): void {
  database.prepare("update tradingview_account_migration_operations set status = 'rolled-back', updated_at = ? where operation_id = ?").run(now, operationId);
}
