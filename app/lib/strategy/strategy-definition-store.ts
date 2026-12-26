import "server-only";

import type { DatabaseSync } from "node:sqlite";
import type {
  StrategyDefinition,
  StrategyInputSource,
  StrategyRules,
} from "../contracts/strategy";

const json = (value: unknown) => JSON.stringify(value);

interface StrategyDefinitionWrite {
  strategyId: string;
  versionId: string;
  name: string;
  market: string;
  currency: string;
  kind: StrategyDefinition["kind"];
  description: string;
  rules: StrategyRules;
  source: StrategyInputSource;
  updatedAt: string;
}

export interface StrategyDefinitionUpdateInput
  extends StrategyDefinitionWrite {
  version: number;
  previousVersion: number;
}

export interface StrategyDefinitionArchiveInput {
  strategyId: string;
  updatedAt: string;
}

function requireTransaction(db: DatabaseSync): void {
  if (!db.isTransaction)
    throw new Error("Strategy definition persistence requires an active transaction");
}

function insertVersion(db: DatabaseSync, input: StrategyDefinitionWrite, version: number): void {
  db.prepare(
    "INSERT INTO strategy_versions(id,strategy_id,version,rules_json,input_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
  ).run(
    input.versionId,
    input.strategyId,
    version,
    json(input.rules),
    json(input.source),
    input.updatedAt,
    input.updatedAt,
  );
}

export function persistStrategyDefinitionCreation(
  db: DatabaseSync,
  input: StrategyDefinitionWrite,
): void {
  requireTransaction(db);
  const { strategyId, name, market, currency, kind, description, updatedAt } = input;
  db.prepare(
    "INSERT INTO strategy_definitions(id,name,market,currency,kind,description,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
  ).run(strategyId, name, market, currency, kind, description, updatedAt, updatedAt);
  insertVersion(db, input, 1);
}

/** Persist a new immutable version and CAS the selected definition row in the caller's transaction. */
export function persistStrategyDefinitionUpdate(
  db: DatabaseSync,
  input: StrategyDefinitionUpdateInput,
): number {
  requireTransaction(db);
  const { strategyId, name, market, currency, kind, description, updatedAt, version, previousVersion } = input;
  insertVersion(db, input, version);
  db.prepare(
    "UPDATE strategy_definitions SET name=?,market=?,currency=?,kind=?,description=?,current_version=?,updated_at=? WHERE id=? AND current_version=?",
  ).run(
    name,
    market,
    currency,
    kind,
    description,
    version,
    updatedAt,
    strategyId,
    previousVersion,
  );
  return Number((db.prepare("SELECT changes() AS count").get() as { count: unknown }).count);
}

/** Archive an existing definition in the caller's transaction. */
export function persistStrategyDefinitionArchive(
  db: DatabaseSync,
  input: StrategyDefinitionArchiveInput,
): void {
  requireTransaction(db);
  db.prepare(
    "UPDATE strategy_definitions SET archived=1,updated_at=? WHERE id=? AND archived=0",
  ).run(input.updatedAt, input.strategyId);
}
