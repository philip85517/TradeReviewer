import { DatabaseSync } from "node:sqlite";

import {
  canonicalMigrationPlanDigest,
} from "./tradingview-account-migration-plan";
import type {
  TradingViewMigrationAlias,
  TradingViewMigrationRollbackPreviewBlocker,
} from "./tradingview-account-migration-contracts";
import { rowContainsIdentity } from "./tradingview-account-migration-identity";
import { REFERENCE_SPECS } from "./tradingview-account-migration-references";
import { identifier, rowString, tradingViewMigrationReferenceRowKey } from "./tradingview-account-migration-row";

type DbRow = Record<string, unknown>;

export type TradingViewMigrationDependencyRow = {
  tableName: string;
  rowKey: string;
  rowDigest: string;
};

function digest(value: unknown): string {
  return canonicalMigrationPlanDigest(value);
}

function identitiesFor(aliases: readonly TradingViewMigrationAlias[]): string[] {
  return [...new Set(aliases.map((alias) => alias.newId))];
}

/** Scan all whitelisted reference rows that point at any migrated identity. */
export function scanTradingViewMigrationDependencies(
  database: DatabaseSync,
  identities: readonly string[],
): TradingViewMigrationDependencyRow[] {
  if (identities.length === 0) return [];
  const dependencies: TradingViewMigrationDependencyRow[] = [];
  for (const [table, spec] of Object.entries(REFERENCE_SPECS)) {
    const rows = database.prepare(`select * from ${identifier(table)}`).all() as DbRow[];
    for (const row of rows) {
      if (!rowContainsIdentity(row, identities)) continue;
      dependencies.push({
        tableName: table,
        rowKey: tradingViewMigrationReferenceRowKey(table, spec, row),
        rowDigest: digest(row),
      });
    }
  }
  return dependencies.sort((left, right) => `${left.tableName}\u0000${left.rowKey}`.localeCompare(`${right.tableName}\u0000${right.rowKey}`));
}

/** Persist the dependency snapshot in the same transaction as the migration. */
export function writeTradingViewMigrationDependencyGuard(
  database: DatabaseSync,
  operationId: string,
  aliases: readonly TradingViewMigrationAlias[],
): TradingViewMigrationDependencyRow[] {
  const dependencies = scanTradingViewMigrationDependencies(database, identitiesFor(aliases));
  const statement = database.prepare("insert into tradingview_account_migration_dependencies (operation_id, table_name, row_key, row_digest) values (?, ?, ?, ?)");
  for (const dependency of dependencies) statement.run(operationId, dependency.tableName, dependency.rowKey, dependency.rowDigest);
  return dependencies;
}

export function readTradingViewMigrationDependencyGuard(
  database: DatabaseSync,
  operationId: string,
): TradingViewMigrationDependencyRow[] {
  const rows = database.prepare("select table_name, row_key, row_digest from tradingview_account_migration_dependencies where operation_id = ? order by table_name, row_key").all(operationId) as DbRow[];
  return rows.map((row) => ({
    tableName: rowString(row, "table_name"),
    rowKey: rowString(row, "row_key"),
    rowDigest: rowString(row, "row_digest"),
  }));
}

/** Return rollback blockers for references added or changed after the commit. */
export function tradingViewMigrationDependencyGuardBlockers(
  database: DatabaseSync,
  operationId: string,
  aliases: readonly TradingViewMigrationAlias[],
): TradingViewMigrationRollbackPreviewBlocker[] {
  const expected = readTradingViewMigrationDependencyGuard(database, operationId);
  const expectedByKey = new Map(expected.map((row) => [`${row.tableName}\u0000${row.rowKey}`, row.rowDigest]));
  const current = scanTradingViewMigrationDependencies(database, identitiesFor(aliases));
  return current.flatMap((row) => {
    const key = `${row.tableName}\u0000${row.rowKey}`;
    const expectedDigest = expectedByKey.get(key);
    if (expectedDigest === row.rowDigest) return [];
    return [{
      code: "migration-rollback-stale" as const,
      message: expectedDigest === undefined
        ? `A new ${row.tableName} reference points at an identity created by the migration.`
        : `A ${row.tableName} reference changed after the migration.`,
      table: row.tableName,
      primaryKey: row.rowKey,
    }];
  });
}
