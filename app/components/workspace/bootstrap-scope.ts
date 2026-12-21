import {
  normalizeSharedScope,
  sharedScopeStorageKey,
  sharedScopeV2StorageKey,
  type SharedScope,
} from "../../lib/reviews/shared-scope";
import { tradingViewSourceRun } from "../../lib/trades/tradingview-account-identity";
import { displayTradeNature } from "../../lib/trades/trading-nature";
import type { TradeExecution } from "../../lib/trades/types";

export function storageRecoveryMessage(error: unknown) {
  if (error instanceof Error && "status" in error && typeof error.status === "number") {
    if (error.status === 401 || error.status === 403) return "无权读取交易数据，请确认访问权限后重试。";
    return `交易数据读取失败（HTTP ${error.status}），请稍后重试。`;
  }
  return error instanceof Error && /[一-龥]/.test(error.message)
    ? error.message : "暂时无法连接交易数据服务，请检查连接后重试。";
}

export function accountRecoveryMessage(error: unknown): string {
  if (error instanceof Error && "status" in error) {
    if ("code" in error && error.code === "invalid-response") return "账户映射数据格式有误，请重新读取。";
    if (error.status === 403) return "无权读取账户映射，请确认访问权限后重试。";
    return `暂时无法读取账户映射（HTTP ${error.status}），请稍后重试。`;
  }
  return error instanceof Error && !(error instanceof TypeError) && error.message
    ? error.message : "无法连接账户映射服务，请检查连接后重试。";
}

// A successful (possibly empty) alias response does not establish that a
// retired account still exists. Check the same snapshot the page will use.
export function hasSavedSelection(scope: SharedScope, executions: readonly TradeExecution[]): boolean {
  const { accountIds, nature, simulationRunId } = scope;
  const missing = new Set(accountIds);
  let foundRun = !simulationRunId;
  for (const fill of executions) {
    if (!missing.size && foundRun) return true;
    if (displayTradeNature(fill) !== nature) continue;
    missing.delete(fill.accountId);
    if (!foundRun && (!accountIds.length || accountIds.includes(fill.accountId)) &&
        tradingViewSourceRun(fill) === simulationRunId) foundRun = true;
  }
  return !missing.size && foundRun;
}

export function readPersistedSharedScope(): SharedScope | null {
  if (typeof window === "undefined") return null;
  try {
    const storage = window.localStorage;
    const serializedValues = [
      storage.getItem(sharedScopeV2StorageKey()),
      storage.getItem(sharedScopeStorageKey()),
    ];
    for (const serialized of serializedValues) {
      if (!serialized) continue;
      try {
        return normalizeSharedScope(JSON.parse(serialized));
      } catch {
        // A malformed v2 value must not hide a readable legacy preference.
      }
    }
  } catch {
    // Disabled or private browser storage must not block SQLite hydration.
  }
  return null;
}

// Only the list presentation differs. The explicit stocks link still takes
// precedence over a saved scope, so preference restoration stays bare-route only.
export function isDefaultDirectoryLocation() {
  return location.pathname === "/trades" && !location.hash &&
    (!location.search || location.search === "?mode=stocks");
}
