import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";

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
function readCashExecution(row: Row, instrumentMap: Map<string, TradeExecution["instrument"]>): TradeExecution {
  // The mapper creates a fresh execution. Reuse that object and replace only
  // its source, leaving shared instruments and any previous snapshot alone.
  const execution = readExecutionRow(row, undefined, instrumentMap);
  const source = execution.source;
  const projected: TradeExecution["source"] = { platform: source.platform, row: source.row };
  if (source.sourceOrder !== undefined) projected.sourceOrder = source.sourceOrder;
  if (source.tradingNature !== undefined) projected.tradingNature = source.tradingNature;
  if (source.tradeNature !== undefined) projected.tradeNature = source.tradeNature;
  if (source.simulationRunId !== undefined) projected.simulationRunId = source.simulationRunId;
  if (source.timePrecision !== undefined) projected.timePrecision = source.timePrecision;
  if (source.sourceTimeKind !== undefined) projected.sourceTimeKind = source.sourceTimeKind;
  if (source.tradingDate !== undefined) projected.tradingDate = source.tradingDate;
  if (source.marketCalendarDate !== undefined) projected.marketCalendarDate = source.marketCalendarDate;
  if (source.sourceTimestampText !== undefined) projected.sourceTimestampText = source.sourceTimestampText;
  if (source.grossAmount !== undefined) projected.grossAmount = source.grossAmount;
  if (source.cashChange !== undefined) projected.cashChange = source.cashChange;
  if (source.feeStatus !== undefined) projected.feeStatus = source.feeStatus;
  if (source.settlement) {
    const { currency, quantity, grossAmount, netAmount, fees } = source.settlement;
    projected.settlement = { currency, quantity, grossAmount, netAmount, fees: { ...fees } };
  }
  execution.source = projected;
  executionEvidenceLengths.set(execution, typeof row.evidence_json === "string" ? row.evidence_json.length : 0);
  return execution;
}

const executionColumns = `
  id, account, instrument_id, side, executed_at, quantity, price, fee,
  evidence_json, trade_nature, simulation_run_id
`;
const pageSize = 256;
const maxIncrementalUpdates = 16;

export type CashExecutionReuse = {
  executions: readonly TradeExecution[];
  previousWatermark?: number;
  currentWatermark?: number;
};

const executionEvidenceLengths = new WeakMap<TradeExecution, number>();
// A sorted snapshot keeps the rowid order from the same transaction that
// produced it.  The order is only an optimization witness, so do not retain
// snapshots (or their input vectors) beyond the caller's snapshot lifetime.
const ledgerOrder = new WeakMap<readonly TradeExecution[], readonly string[]>();

/** Page only inside the caller's snapshot. A standalone read must still see
 * a single SQLite statement, even if another connection writes concurrently. */
function readAllCashExecutions(
  database: DatabaseSync,
  instruments: readonly StoredInstrument[],
): TradeExecution[] {
  const instrumentMap = executionInstrumentMap(instruments);
  const executions: TradeExecution[] = [];
  // Keep row and sourceOrder for reconciliation, releasing deep statement
  // evidence before sorting the entire ledger.
  function append(row: Row) {
    executions.push(readCashExecution(row, instrumentMap));
  }

  if (!database.isTransaction) {
    const rows = database.prepare(`SELECT ${executionColumns} FROM executions`);
    for (const row of rows.iterate()) append(row);
  } else {
    const select = `SELECT rowid, ${executionColumns} FROM executions`;
    function preparePage(condition: string) {
      const query = database.prepare(`${select} ${condition} ORDER BY rowid LIMIT ?`);
      // Array transport avoids creating a SQLite result object per execution.
      // Keep the cursor exact even outside the safe JS integer range.
      query.setReturnArrays(true);
      query.setReadBigInts(true);
      return query;
    }
    const next = preparePage("WHERE rowid > ?");
    let page = preparePage("").all(pageSize);
    while (page.length) {
      for (const values of page) {
        append({
          id: values[1], account: values[2], instrument_id: values[3],
          side: values[4], executed_at: values[5], quantity: values[6],
          price: values[7], fee: values[8], evidence_json: values[9],
          trade_nature: values[10], simulation_run_id: values[11],
        });
      }
      if (page.length < pageSize) break;
      page = next.all(page[page.length - 1][0], pageSize);
    }
  }
  const sorted = sortExecutions(executions);
  if (database.isTransaction) ledgerOrder.set(sorted, executions.map(({ id }) => id));
  return sorted;
}

type SourceChangeSelector = {
  sourceTable?: unknown;
  sourceKey?: unknown;
};

function sameExecutionSelector(value: unknown, id: string): value is SourceChangeSelector {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const selector = value as SourceChangeSelector;
  return selector.sourceTable === "executions" && selector.sourceKey === id;
}

function projectionChanged(previous: TradeExecution, current: TradeExecution): boolean {
  const previousLength = executionEvidenceLengths.get(previous);
  const currentLength = executionEvidenceLengths.get(current);
  if (previousLength === undefined || currentLength === undefined) return false;
  // A changed JSON length proves the stored row changed. Equal lengths do not
  // prove anything, so compare every projected field deeply. Keep only the
  // instrument identity: metadata object identity is deliberately excluded.
  if (previousLength !== currentLength) return true;
  const comparable = (execution: TradeExecution) => {
    const { instrument, ...rest } = execution;
    return { ...rest, instrument: { id: instrument.id } };
  };
  return !isDeepStrictEqual(comparable(previous), comparable(current));
}

/**
 * Try only ledger deltas that can be proved without retaining raw JSON:
 * one to sixteen committed V2 execution UPDATEs, on the same connection
 * snapshot, with a stable member set read in current rowid order. Any
 * uncertainty falls back to the ordinary full read.
 */
function readCashExecutionsAfterUpdates(
  database: DatabaseSync,
  instruments: readonly StoredInstrument[],
  previous: readonly TradeExecution[],
  previousWatermark: number | undefined,
  currentWatermark: number | undefined,
): TradeExecution[] | undefined {
  if (previousWatermark === undefined || currentWatermark === undefined) return undefined;
  const watermarkDelta = currentWatermark - previousWatermark;
  if (!Number.isSafeInteger(watermarkDelta) || watermarkDelta < 1 || watermarkDelta > maxIncrementalUpdates) return undefined;

  const events = database.prepare(`
    SELECT seq, entity_kind, entity_key, change_json
    FROM main.home_source_change
    WHERE seq > ?
    ORDER BY seq
    LIMIT ?
  `).all(previousWatermark, watermarkDelta + 1);
  if (events.length !== watermarkDelta) return undefined;

  // Each distinct changed row must account for one event in the entire gap.
  const targets = new Map<string, number>();
  for (const [index, event] of events.entries()) {
    if (Number(event.seq) !== previousWatermark + index + 1 ||
        event.entity_kind !== "executions" || typeof event.entity_key !== "string" ||
        typeof event.change_json !== "string" || targets.has(event.entity_key)) return undefined;

    let change: unknown;
    try { change = JSON.parse(event.change_json); } catch { return undefined; }
    if (!change || typeof change !== "object" || Array.isArray(change)) return undefined;
    const record = change as {
      schemaVersion?: unknown;
      action?: unknown;
      before?: unknown;
      after?: unknown;
    };
    const id = event.entity_key;
    if (record.schemaVersion !== 2 || record.action !== "UPDATE" ||
        !sameExecutionSelector(record.before, id) || !sameExecutionSelector(record.after, id)) return undefined;
    const previousIndex = previous.findIndex((execution) => execution.id === id);
    if (previousIndex < 0) return undefined;
    targets.set(id, previousIndex);
  }

  // Only a snapshot produced by this reader has a rowid-order vector. Check
  // the full sequence, since a rowid move can change the stable sort input.
  const originalOrder = ledgerOrder.get(previous);
  if (!originalOrder || originalOrder.length !== previous.length) return undefined;
  const rowsQuery = database.prepare("SELECT id FROM main.executions ORDER BY rowid");
  rowsQuery.setReturnArrays(true);
  const ids = rowsQuery.all();
  if (ids.length !== originalOrder.length || ids.some((row, index) => row[0] !== originalOrder[index])) {
    return undefined;
  }
  const rowQuery = database.prepare(`SELECT ${executionColumns} FROM main.executions WHERE id = ?`);
  const instrumentMap = executionInstrumentMap(instruments);
  let result = previous.slice();
  let stable = true;
  for (const [id, index] of targets) {
    const rows = rowQuery.all(id);
    if (rows.length !== 1) return undefined;
    const current = readCashExecution(rows[0], instrumentMap);
    const prior = previous[index];
    if (current.id !== id || !projectionChanged(prior, current)) return undefined;
    result[index] = current;
    // IDs are unchanged. Keep the other keys aligned with compareExecutionEntries.
    if (current.executedAt !== prior.executedAt ||
        (current.source.sourceOrder ?? current.source.row) !== (prior.source.sourceOrder ?? prior.source.row)) {
      stable = false;
    }
  }

  if (!stable) {
    // Key changes must use the official comparator, with the original rowid
    // input order preserved for equal/invalid keys and any future tie rules.
    const byId = new Map(result.map((execution) => [execution.id, execution] as const));
    const originalInput: TradeExecution[] = [];
    for (const executionId of originalOrder) {
      const execution = byId.get(executionId);
      if (!execution) return undefined;
      byId.delete(executionId);
      originalInput.push(execution);
    }
    result = sortExecutions(originalInput);
  }
  ledgerOrder.set(result, originalOrder);
  return result;
}

export function readCashExecutions(
  database: DatabaseSync,
  instruments: readonly StoredInstrument[],
): TradeExecution[];
export function readCashExecutions(
  database: DatabaseSync,
  instruments: readonly StoredInstrument[],
  reuse: CashExecutionReuse | undefined,
): readonly TradeExecution[];
export function readCashExecutions(
  database: DatabaseSync,
  instruments: readonly StoredInstrument[],
  reuse?: CashExecutionReuse,
): readonly TradeExecution[] {
  if (!database.isTransaction || !reuse) return readAllCashExecutions(database, instruments);
  if (reuse.currentWatermark !== undefined && reuse.currentWatermark === reuse.previousWatermark) {
    return reuse.executions;
  }
  return readCashExecutionsAfterUpdates(
    database,
    instruments,
    reuse.executions,
    reuse.previousWatermark,
    reuse.currentWatermark,
  ) ?? readAllCashExecutions(database, instruments);
}
