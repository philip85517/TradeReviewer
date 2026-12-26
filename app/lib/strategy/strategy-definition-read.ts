import "server-only";

import type { DatabaseSync } from "node:sqlite";
import type {
  StrategyDefinition,
  StrategyInputSource,
  StrategyRules,
} from "../contracts/strategy";
import { DEMO_RULES, DEMO_SOURCE } from "./strategy-sample";
import { readJson } from "./strategy-read";

export type StrategyDefinitionRow = Record<string, unknown>;
export type StrategyVersionRow = Record<string, unknown>;

const text = (value: unknown) => String(value ?? "");

/** Read active definitions in the stable list order; versions remain N+1 below. */
export function readStrategyDefinitionRows(
  db: DatabaseSync,
): StrategyDefinitionRow[] {
  return db
    .prepare("SELECT * FROM strategy_definitions WHERE archived=0 ORDER BY updated_at DESC,id")
    .all() as StrategyDefinitionRow[];
}

/** Read one active definition row without applying API error semantics. */
export function readStrategyDefinitionRow(
  db: DatabaseSync,
  id: string,
): StrategyDefinitionRow | undefined {
  return db
    .prepare("SELECT * FROM strategy_definitions WHERE id=? AND archived=0")
    .get(id) as StrategyDefinitionRow | undefined;
}

/** Read the definition's selected immutable version in the caller's query order. */
export function readCurrentStrategyVersion(
  db: DatabaseSync,
  id: string,
  version: number,
): StrategyVersionRow | undefined {
  return db
    .prepare(
      "SELECT * FROM strategy_versions WHERE strategy_id=? AND version=?",
    )
    .get(id, version) as StrategyVersionRow | undefined;
}

/** Map the definition row and its selected version to the stable public shape. */
export function mapStrategyDefinition(
  row: StrategyDefinitionRow,
  version: StrategyVersionRow,
): StrategyDefinition {
  return {
    id: text(row.id),
    name: text(row.name),
    market: text(row.market),
    currency: text(row.currency),
    kind: text(row.kind) as StrategyDefinition["kind"],
    description: text(row.description),
    rules: readJson<StrategyRules>(version.rules_json, DEMO_RULES),
    input: readJson<StrategyInputSource>(version.input_json, DEMO_SOURCE),
    version: Number(version.version),
    versionId: text(version.id),
    archived: Number(row.archived) === 1,
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  };
}
