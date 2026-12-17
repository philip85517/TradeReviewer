import { sortExecutions, createCachedExecutionSorter } from "../import/execution-reconciliation";
import type { TradeExecution } from "../trades/types";
import type { TradeRevisionDeltaResult } from "./trade-revisions";

export function applyTradeRevisionDelta(current: TradeExecution[], delta: TradeRevisionDeltaResult): TradeExecution[] {
  return applyWithSort(current, delta, sortExecutions);
}

function applyWithSort(current: TradeExecution[], delta: TradeRevisionDeltaResult, sort: typeof sortExecutions): TradeExecution[] {
  const rows = new Map(current.map((execution) => [execution.id, execution]));
  for (const id of delta.removedIds) rows.delete(id);
  for (const execution of delta.upserts) rows.set(execution.id, execution);
  return sort([...rows.values()]);
}

export function createTradeRevisionDeltaApplier() {
  const sorter = createCachedExecutionSorter();
  return { apply: (current: TradeExecution[], delta: TradeRevisionDeltaResult) => applyWithSort(current, delta, sorter.sort), clear: sorter.clear };
}
