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
  if (location.pathname !== "/trades" || location.hash) return false;
  if (!location.search || location.search === "?mode=stocks") return true;
  const params = new URLSearchParams(location.search);
  const allowed = new Set(["tab", "fillOrder", "fillFrom", "fillTo", "fillPage"]);
  if ([...params.keys()].some(key => !allowed.has(key))) return false;
  if (params.has("tab") && (params.getAll("tab").length !== 1 || params.get("tab") !== "fills")) return false;
  if (!params.has("tab") && !["fillOrder", "fillFrom", "fillTo", "fillPage"].some(key => params.has(key))) return false;
  if (params.getAll("fillOrder").length > 1 || (params.has("fillOrder") && params.get("fillOrder") !== "desc")) return false;
  if (params.getAll("fillPage").length > 1 || (params.has("fillPage") && !/^[1-9]\d{0,5}$/.test(params.get("fillPage")!))) return false;
  const from = params.get("fillFrom");
  const to = params.get("fillTo");
  if (params.getAll("fillFrom").length > 1 || params.getAll("fillTo").length > 1) return false;
  if ((from === null) !== (to === null)) return false;
  if (from !== null && to !== null) {
    const day = (value: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const date = new Date(`${value}T00:00:00.000Z`);
      return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
    };
    if (!day(from) || !day(to) || from > to) return false;
  }
  return true;
}
