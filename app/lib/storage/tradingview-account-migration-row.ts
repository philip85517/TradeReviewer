import { canonicalMigrationPlanDigest } from "./tradingview-account-migration-plan";
import { TradingViewMigrationTransactionError } from "./tradingview-account-migration-contracts";
import type { ReferenceSpec } from "./tradingview-account-migration-references";

export type DbRow = Record<string, unknown>;
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function identifier(value: string): string {
  if (!IDENTIFIER.test(value)) throw new Error(`Unsafe SQLite identifier: ${value}`);
  return `"${value}"`;
}

export function rowString(row: DbRow, key: string): string {
  const value = row[key];
  if (typeof value !== "string") throw new Error(`Invalid ${key} in migration row`);
  return value;
}

export function cloneValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, child]) => [key, cloneValue(child)]));
  return value;
}

export function cloneRow(row: Readonly<DbRow> | null | undefined): DbRow | null {
  if (!row) return null;
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, cloneValue(value)]));
}

export function jsonValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const serialized = JSON.stringify(value);
  if (serialized === undefined) throw new Error("Migration transaction cannot serialize JSON");
  return serialized;
}

export function parseJson(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return cloneValue(value);
  return JSON.parse(value) as unknown;
}

function fieldName(sqlColumn: string, spec: ReferenceSpec): string {
  return spec.jsonColumns.includes(sqlColumn) && sqlColumn.endsWith("_json")
    ? sqlColumn.slice(0, -"_json".length)
    : sqlColumn;
}

export function referenceFields(row: DbRow, spec: ReferenceSpec): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [column, value] of Object.entries(row)) {
    if (!spec.columns.includes(column)) throw new TradingViewMigrationTransactionError("migration-unsupported-reference", `Reference column ${column} is not whitelisted.`);
    fields[fieldName(column, spec)] = spec.jsonColumns.includes(column) ? parseJson(value) : cloneValue(value);
  }
  return fields;
}

export function primaryValues(fields: Readonly<Record<string, unknown>>, spec: ReferenceSpec): unknown[] {
  return spec.primaryKeys.map((key) => {
    const value = fields[key];
    if (value === undefined || value === null) throw new TradingViewMigrationTransactionError("migration-unsupported-reference", `Reference primary key ${key} is missing.`);
    return value;
  });
}

export function samePrimaryKey(left: Readonly<Record<string, unknown>>, right: Readonly<Record<string, unknown>>, spec: ReferenceSpec): boolean {
  return spec.primaryKeys.every((key) => left[key] === right[key]);
}

/** Stable key for a reference row, matching the migration store's row-key digest. */
export function tradingViewMigrationReferenceRowKey(table: string, spec: ReferenceSpec, row: DbRow): string {
  try {
    return canonicalMigrationPlanDigest({ table, primaryKey: primaryValues(referenceFields(row, spec), spec) });
  } catch {
    return canonicalMigrationPlanDigest({ table, row });
  }
}
