import { formatMarketCursor } from "../../lib/market/format-market-time";
import type { TradeExecution } from "../../lib/trades/types";
import { candleKnowledgeAt } from "../../lib/market/types";
import type { RecallDecision, RecallSnapshot } from "../../lib/recall/types";
import { formatLibraryMoney, formatUnsignedLibraryMoney } from "../library/library-money";

export function money(value: string, currency: string) {
  return formatLibraryMoney(value, currency, "always");
}

export function fee(value: string, currency: string) {
  return formatUnsignedLibraryMoney(value, currency);
}

export function executionLabel(execution: TradeExecution) {
  return `${execution.side === "buy" ? "买" : "卖"} ${execution.quantity} @ ${execution.price}`;
}

// A fill can belong to a bar whose close is still hidden. Only the frozen chart
// tells us which complete bar the user could actually see at capture time.
export function snapshotMarketTime(snapshot: Pick<RecallSnapshot, "candles">, market: string) {
  const bar = snapshot.candles.at(-1);
  return bar ? formatMarketCursor(candleKnowledgeAt(bar), market) : "暂无行情";
}

export function snapshotOwnerLabel(decisions: readonly RecallDecision[], decisionId: string): string {
  if (decisionId === "global") return "全局总结";
  const decisionIndex = decisions.findIndex((decision) => decision.id === decisionId);
  return decisionIndex >= 0 ? `决策 ${decisionIndex + 1}` : "未关联决策";
}

export { formatMarketCursor } from "../../lib/market/format-market-time";

export function formatMarketCursorShort(timestamp: string, market: string) {
  return formatMarketCursor(timestamp, market).slice(5, 16);
}

export const unmatchedSnapshotReason = "有成交找不到对应 K 线，相关决策可编辑草稿，暂不能留存快照。";
