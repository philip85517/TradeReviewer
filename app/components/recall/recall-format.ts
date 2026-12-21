import { marketTimeZone } from "../../lib/market/trading-date";
import type { TradeExecution } from "../../lib/trades/types";
import type { RecallDecision } from "../../lib/recall/types";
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

export function snapshotOwnerLabel(decisions: readonly RecallDecision[], decisionId: string): string {
  if (decisionId === "global") return "全局总结";
  const decisionIndex = decisions.findIndex((decision) => decision.id === decisionId);
  return decisionIndex >= 0 ? `决策 ${decisionIndex + 1}` : "未关联决策";
}

export function formatMarketCursor(timestamp: string, market: string) {
  const timeZone = marketTimeZone(market);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} · ${timeZone}`;
}

export function formatMarketCursorShort(timestamp: string, market: string) {
  const timeZone = marketTimeZone(market);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]),
  );
  return `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

export const unmatchedSnapshotReason = "有成交找不到对应 K 线，相关决策可编辑草稿，暂不能留存快照。";
