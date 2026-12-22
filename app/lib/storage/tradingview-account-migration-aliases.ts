import type { DatabaseSync } from "node:sqlite";

import type { TradingViewMigrationAlias } from "./tradingview-account-migration-contracts";

type DbRow = Record<string, unknown>;

function rowString(row: DbRow, key: string): string {
  const value = row[key];
  if (typeof value !== "string") throw new Error(`Invalid ${key} in migration row`);
  return value;
}

/** Read the committed migration alias projection without loading the transaction store. */
export function getCommittedAliases(database: DatabaseSync, operationId?: string): TradingViewMigrationAlias[] {
  const rows = operationId
    ? database.prepare(`
        select a.operation_id, a.alias_kind, a.old_id, a.new_id
        from tradingview_account_migration_aliases a
        join tradingview_account_migration_operations o on o.operation_id = a.operation_id
        where a.operation_id = ? and o.operation_kind = 'commit' and o.status = 'committed'
        order by a.alias_kind, a.old_id
      `).all(operationId)
    : database.prepare(`
        select a.operation_id, a.alias_kind, a.old_id, a.new_id
        from tradingview_account_migration_aliases a
        join tradingview_account_migration_operations o on o.operation_id = a.operation_id
        where o.operation_kind = 'commit' and o.status = 'committed'
        order by a.operation_id, a.alias_kind, a.old_id
      `).all();
  return (rows as DbRow[]).map((row) => ({
    operationId: rowString(row, "operation_id"),
    kind: rowString(row, "alias_kind") as TradingViewMigrationAlias["kind"],
    oldId: rowString(row, "old_id"),
    newId: rowString(row, "new_id"),
  }));
}
