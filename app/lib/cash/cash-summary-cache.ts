import type { DatabaseSync } from "node:sqlite";
import type { CashSummary } from "./cash-model";

type Snapshot = { key: string; stamp: string; summary: CashSummary };
const snapshots = new WeakMap<DatabaseSync, Snapshot>();

/** Keep only the last selection per connection. The two counters cover local
 * and external changes to executions, instruments, baselines and FX. Other
 * writes can cause a harmless miss. Never cache speculative transaction data. */
export function cachedCashSummary(db: DatabaseSync, key: string, calculate: () => CashSummary): CashSummary {
  if (db.isTransaction) return calculate();
  db.exec("BEGIN");
  try {
    const row = db.prepare(`SELECT total_changes() AS local, data_version AS external,
      schema_version AS schema FROM pragma_data_version, pragma_schema_version`).get()!;
    const stamp = `${row.local}/${row.external}/${row.schema}`;
    const previous = snapshots.get(db);
    const summary = previous?.key === key && previous.stamp === stamp ? previous.summary : calculate();
    db.exec("COMMIT");
    snapshots.set(db, { key, stamp, summary });
    return summary;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}
