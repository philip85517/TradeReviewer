import type { DatabaseSync } from "node:sqlite";

import type { TradeExecution } from "../trades/types";
import type { StoredInstrument } from "../storage/sqlite-contracts";
import { readExecutionRow } from "../storage/sqlite/row-mappers";
import { sortExecutions } from "../import/execution-reconciliation";
import type { Row } from "../storage/sqlite/values";

/**
 * Cash only needs the execution ledger and the instrument identity used by it.
 * Keep the stored metadata out of each execution row: it is read once below and
 * shared by readExecutionRow, while the old store reader remains available for
 * callers that need the complete import projection.
 */
function executionInstrumentMap(
  instruments: readonly StoredInstrument[],
): Map<string, TradeExecution["instrument"]> {
  return new Map(instruments.map((instrument) => [
    instrument.id,
    {
      id: instrument.id,
      symbol: instrument.symbol,
      name: instrument.name,
      market: instrument.market,
      currency: instrument.currency,
      ...(instrument.localizedName ? { localizedName: instrument.localizedName } : {}),
    },
  ]));
}

/** Read only the columns needed to calculate cash from an already committed DB snapshot. */
export function readCashExecutions(
  database: DatabaseSync,
  instruments: readonly StoredInstrument[],
): TradeExecution[] {
  const instrumentMap = executionInstrumentMap(instruments);
  const rows = database.prepare(`
    select id, account, instrument_id, side, executed_at, quantity, price, fee,
           evidence_json, trade_nature, simulation_run_id
    from executions
  `).iterate() as Iterable<Row>;
  return sortExecutions(Array.from(rows, (row) => readExecutionRow(row, undefined, instrumentMap)));
}
