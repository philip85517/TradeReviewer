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

/** Cash calculations need settlement and timing facts, not the statement
 * fragments, positions, screenshots, or pair reports carried by evidence. The
 * parser still validates the source once, but this boundary deliberately drops
 * those deep objects before a connection-level read snapshot can retain it. */
function cashExecution(execution: TradeExecution): TradeExecution {
  const source = execution.source;
  const projectedSource: TradeExecution["source"] = {
    platform: source.platform,
    row: source.row,
    ...(source.sourceOrder !== undefined ? { sourceOrder: source.sourceOrder } : {}),
    ...(source.tradingNature !== undefined ? { tradingNature: source.tradingNature } : {}),
    ...(source.tradeNature !== undefined ? { tradeNature: source.tradeNature } : {}),
    ...(source.simulationRunId !== undefined ? { simulationRunId: source.simulationRunId } : {}),
    ...(source.timePrecision !== undefined ? { timePrecision: source.timePrecision } : {}),
    ...(source.sourceTimeKind !== undefined ? { sourceTimeKind: source.sourceTimeKind } : {}),
    ...(source.tradingDate !== undefined ? { tradingDate: source.tradingDate } : {}),
    ...(source.marketCalendarDate !== undefined ? { marketCalendarDate: source.marketCalendarDate } : {}),
    ...(source.sourceTimestampText !== undefined ? { sourceTimestampText: source.sourceTimestampText } : {}),
    ...(source.grossAmount !== undefined ? { grossAmount: source.grossAmount } : {}),
    ...(source.cashChange !== undefined ? { cashChange: source.cashChange } : {}),
    ...(source.feeStatus !== undefined ? { feeStatus: source.feeStatus } : {}),
    ...(source.settlement ? {
      settlement: {
        currency: source.settlement.currency,
        quantity: source.settlement.quantity,
        grossAmount: source.settlement.grossAmount,
        netAmount: source.settlement.netAmount,
        fees: { ...source.settlement.fees },
      },
    } : {}),
  };
  return { ...execution, source: projectedSource };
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
  const executions = Array.from(rows, (row) => readExecutionRow(row, undefined, instrumentMap));
  // Sorting must see the full source order evidence. Project only after the
  // canonical reconciliation order has been established.
  return sortExecutions(executions).map(cashExecution);
}
