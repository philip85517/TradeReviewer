import { applyMonthlyHistoryEvidence, selectMonthlyEvidenceHistory } from "../import/statement-evidence";
import type { ImportHistoryEntry } from "./import-history";
import type { TradeExecution } from "../trades/types";
import type { TradeRevisionDeltaResult } from "./trade-revisions";

export function prepareTradeRevisionDelta(before: TradeExecution[], rawApplied: TradeExecution[], result: TradeRevisionDeltaResult, history: ImportHistoryEntry[]) {
  const monthly = selectMonthlyEvidenceHistory(history);
  const after = applyMonthlyHistoryEvidence(rawApplied, monthly);
  const previous = new Map(before.map(row => [row.id, row]));
  const nextIds = new Set(after.map(row => row.id));
  return { after, delta: { ...result, upserts: after.filter(row => JSON.stringify(previous.get(row.id)) !== JSON.stringify(row)), removedIds: before.filter(row => !nextIds.has(row.id)).map(row => row.id) } };
}
