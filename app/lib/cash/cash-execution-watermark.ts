import type { DatabaseSync } from "node:sqlite";
import { HOME_SOURCE_CHANGE_V2 } from "../../../db/home-schema";

// This is only an optimization for the application's SQLite schema. An old
// database or a missing/replaced trigger must retain the full read path.
function hasLedgerTriggers(db: DatabaseSync): boolean {
  const triggers = db.prepare(`SELECT sql FROM main.sqlite_schema WHERE type='trigger'
    AND EXISTS (SELECT 1 FROM main.sqlite_schema WHERE type='table' AND name='home_source_change')
    AND name IN ('home_executions_insert','home_executions_update','home_executions_delete',
                 'home_instruments_insert','home_instruments_update','home_instruments_delete')`).all();
  return triggers.length === 6 && triggers.every(({ sql }) =>
    typeof sql === "string" && HOME_SOURCE_CHANGE_V2.includes(`\n${sql};`));
}

export function cashExecutionWatermark(db: DatabaseSync): number | undefined {
  if (!hasLedgerTriggers(db)) return undefined;
  // Home publication may compact the event table, including its last row.
  const seq = db.prepare("SELECT seq FROM main.sqlite_sequence WHERE name='home_source_change'").get()?.seq ?? 0;
  return typeof seq === "number" && Number.isSafeInteger(seq) && seq >= 0 ? seq : undefined;
}
