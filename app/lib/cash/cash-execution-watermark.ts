import type { DatabaseSync } from "node:sqlite";
import { HOME_SOURCE_CHANGE_V2 } from "../../../db/home-schema";

// This is only an optimization for the application's SQLite schema. An old
// database or a missing/replaced trigger must retain the full read path.
function hasAutoincrementSequence(tableSql: unknown): boolean {
  return typeof tableSql === "string" &&
    /^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?home_source_change\s*\(\s*seq\s+INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\s*,/i.test(tableSql);
}

function hasLedgerTriggers(db: DatabaseSync): boolean {
  const schema = db.prepare(`SELECT type, name, sql FROM main.sqlite_schema
    WHERE (type='table' AND name='home_source_change')
       OR (type='trigger' AND name IN ('home_executions_insert','home_executions_update','home_executions_delete',
                                      'home_instruments_insert','home_instruments_update','home_instruments_delete'))`).all();
  const table = schema.find(({ type, name }) => type === "table" && name === "home_source_change");
  if (!table || !hasAutoincrementSequence(table.sql)) return false;
  const triggers = schema.filter(({ type }) => type === "trigger");
  return triggers.length === 6 && triggers.every(({ sql }) =>
    typeof sql === "string" && HOME_SOURCE_CHANGE_V2.includes(`\n${sql};`));
}

export function cashExecutionWatermark(db: DatabaseSync): number | undefined {
  if (!hasLedgerTriggers(db)) return undefined;
  // Home publication may compact the event table, including its last row.
  const seq = db.prepare("SELECT seq FROM main.sqlite_sequence WHERE name='home_source_change'").get()?.seq;
  return typeof seq === "number" && Number.isSafeInteger(seq) && seq >= 0 ? seq : undefined;
}
