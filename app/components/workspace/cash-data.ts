import type { CashClient } from "../../lib/cash/cash-client";
import type {
  CashBaselineState,
  CashNature,
  CashScope,
  CashSummary,
} from "../../lib/cash/cash-model";
import type { CashBaselineStorageState } from "../../lib/cash/cash-baseline-contracts";

export type CashDataRequest = {
  nature: CashNature;
  simulationRunId: string | null;
  targetCurrency: "CNY" | "HKD";
  today: string;
  accountIds: readonly string[];
};

type CashDataResponse = {
  baselineState: CashBaselineState | CashBaselineStorageState;
  summary: CashSummary;
};

export const CASH_SUMMARY_REFRESH_NOTICE = "已保存现金基准，摘要暂未刷新";

export type CashSavedFact = { scopeKey: symbol };
export type CashSummaryRefreshError = { scopeKey: symbol; message: string };

export async function fetchCashData(client: CashClient, request: CashDataRequest): Promise<CashDataResponse> {
  const scope: CashScope = {
    nature: request.nature,
    simulationRunId: request.simulationRunId,
  };
  const accountId = request.accountIds.length === 1 ? request.accountIds[0] : undefined;
  const baselineFilter = {
    nature: request.nature,
    simulationRunId: request.simulationRunId,
    ...(accountId ? { accountId } : {}),
  } as const;
  const [baselineState, summary] = await Promise.all([
    client.readBaselines(baselineFilter),
    client.readSummary(scope, {
      accountIds: request.accountIds,
      targetCurrency: request.targetCurrency,
      today: request.today,
    }),
  ]);
  return { baselineState, summary };
}
