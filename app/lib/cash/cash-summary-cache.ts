import { cashExecutionWatermark } from "./cash-execution-watermark";
import type { CashExecutionReuse } from "./cash-read-store";
import type { DatabaseSync } from "node:sqlite";
import type { BuildCashSummaryInput, CashSummary } from "./cash-model";

export type CashReadInput = Readonly<Pick<
  BuildCashSummaryInput,
  "executions" | "baselines" | "fxSnapshot" | "instrumentMetadata"
>>;

type Snapshot = {
  schema: number;
  watermark?: number;
  stamp: string;
  input: CashReadInput;
  key: string;
  summary: CashSummary;
};

function stamp(db: DatabaseSync) {
  const row = db.prepare(`SELECT total_changes() AS local, data_version AS external,
    schema_version AS schema FROM pragma_data_version, pragma_schema_version`).get()!;
  return { version: `${row.local}/${row.external}`, schema: Number(row.schema) };
}

/** One committed input and its last selection, private to the handler. Local
 * writes and external commits always re-read settings and instruments.
 * Reuse only the ledger when the change journal proves it is unchanged.
 * The handler only serializes results and never exposes the retained objects. */
export function createCashSummaryCache(db: DatabaseSync) {
  let snapshot: Snapshot | undefined;
  return (
    key: string,
    readInput: (reuse?: CashExecutionReuse) => CashReadInput,
    calculate: (input: CashReadInput) => CashSummary,
  ): CashSummary => {
    if (db.isTransaction) return calculate(readInput());
    db.exec("BEGIN");
    try {
      const { version, schema } = stamp(db);
      const compatible = snapshot?.schema === schema ? snapshot : undefined;
      const previous = compatible?.stamp === version ? compatible : undefined;
      const watermark = previous ? previous.watermark : cashExecutionWatermark(db);
      const input = previous?.input ?? readInput(compatible ? {
        executions: compatible.input.executions,
        previousWatermark: compatible.watermark,
        currentWatermark: watermark,
      } : undefined);
      const summary = previous?.key === key ? previous.summary : calculate(input);
      db.exec("COMMIT");
      snapshot = { stamp: version, schema, watermark, input, key, summary };
      return summary;
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  };
}
