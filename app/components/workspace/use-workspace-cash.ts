"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { createCashClient } from "../../lib/cash/cash-client";
import {
  cashBaselineKey,
  type CashBaselineState,
  type CashNature,
  type CashSummary,
} from "../../lib/cash/cash-model";
import {
  emptyCashBaselineStorageState,
  type CashBaselineMutation,
  type CashBaselineStorageState,
} from "../../lib/cash/cash-baseline-contracts";
import { isCanonicalTradingViewSharedScope, type SharedScope } from "../../lib/reviews/shared-scope";
import { roomTodayKey, type RoomFxSnapshot, type TradingRoomMetadataInput } from "../../lib/reviews/trading-room-scope";
import type { TradeExecution } from "../../lib/trades/types";
import type { WorkspaceView } from "./workspace-bootstrap";
import {
  CASH_SUMMARY_REFRESH_NOTICE,
  fetchCashData,
  type CashDataRequest,
  type CashSavedFact,
  type CashSummaryRefreshError,
} from "./cash-data";

type CashAccountOption = { id: string; label: string };

type WorkspaceCashInput = {
  activeView: WorkspaceView;
  settingsOpened: boolean;
  showDemo: boolean;
  sharedScope: SharedScope;
  sharedAccountOptions: readonly CashAccountOption[];
  instrumentMetadata: TradingRoomMetadataInput;
  fxSnapshot: RoomFxSnapshot | undefined;
  importedExecutions: readonly TradeExecution[];
};

export function useWorkspaceCash({
  activeView,
  settingsOpened,
  showDemo,
  sharedScope,
  sharedAccountOptions,
  instrumentMetadata,
  fxSnapshot,
  importedExecutions,
}: WorkspaceCashInput) {
  const cashClient = useMemo(() => createCashClient(), []);
  const cashNature: CashNature | null = sharedScope.nature === "simulation"
    ? "simulation"
    : sharedScope.nature === "live" ? "live" : null;
  const cashSimulationRunId = cashNature === "simulation" ? sharedScope.simulationRunId : null;
  const cashTargetCurrency = sharedScope.reportCurrency === "HKD" ? "HKD" as const : "CNY" as const;
  const [cashTodayKey, setCashTodayKey] = useState(() => roomTodayKey());

  useEffect(() => {
    const refreshTodayKey = () => {
      const next = roomTodayKey();
      setCashTodayKey(current => current === next ? current : next);
    };
    refreshTodayKey();
    const interval = window.setInterval(refreshTodayKey, 60_000);
    document.addEventListener("visibilitychange", refreshTodayKey);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshTodayKey);
    };
  }, []);

  const cashMetadataRevision = useMemo(
    () => JSON.stringify((instrumentMetadata instanceof Map
      ? [...instrumentMetadata.entries()]
      : Object.entries(instrumentMetadata ?? {})).sort(([left], [right]) => left.localeCompare(right))),
    [instrumentMetadata],
  );
  const cashFxRevision = useMemo(() => JSON.stringify({
    status: fxSnapshot?.status,
    asOf: fxSnapshot?.asOf,
    rates: fxSnapshot?.rates,
  }), [fxSnapshot]);
  const cashScopeReady = !showDemo && Boolean(cashNature) && (
    cashNature === "live" ||
    Boolean(cashSimulationRunId) ||
    isCanonicalTradingViewSharedScope(sharedScope)
  );
  const cashScopeParameters = JSON.stringify({
    nature: cashNature,
    simulationRunId: cashSimulationRunId,
    accountIds: [...sharedScope.accountIds].sort(),
    targetCurrency: cashTargetCurrency,
    today: cashTodayKey,
    metadataRevision: cashMetadataRevision,
    fxRevision: cashFxRevision,
  });
  // These dependencies identify when the opaque cash scope must be invalidated.
  // The factory does not read their values; changing either creates a new identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- dependencies intentionally define invalidation identity
  const cashScopeKey = useMemo(() => Symbol("cash scope"), [cashScopeParameters, importedExecutions]);
  const needsCashData = activeView === "dashboard" || settingsOpened;
  // Restoring a room snapshot creates a fresh array for the same accounts.
  // A navigation-only refresh would discard a pending read-only cash retry.
  const cashAccountIds = JSON.stringify(sharedScope.accountIds);
  const cashDataRequest = useMemo<CashDataRequest | null>(() => {
    if (!cashScopeReady || !cashNature || !needsCashData) return null;
    return {
      nature: cashNature,
      simulationRunId: cashSimulationRunId,
      targetCurrency: cashTargetCurrency,
      today: cashTodayKey,
      accountIds: JSON.parse(cashAccountIds) as string[],
    };
  }, [cashNature, cashScopeReady, cashSimulationRunId, cashTargetCurrency, cashTodayKey, cashAccountIds, needsCashData]);

  const [cashBaselineState, setCashBaselineState] = useState<CashBaselineState | CashBaselineStorageState>(() => emptyCashBaselineStorageState());
  const [cashBaselineScopeKey, setCashBaselineScopeKey] = useState<symbol | null>(null);
  const [cashSummary, setCashSummary] = useState<CashSummary | null>(null);
  const [cashSummaryScopeKey, setCashSummaryScopeKey] = useState<symbol | null>(null);
  const [cashLoading, setCashLoading] = useState(false);
  const [cashSavingScopeKey, setCashSavingScopeKey] = useState<symbol | null>(null);
  const cashSaving = cashSavingScopeKey === cashScopeKey;
  const [cashError, setCashError] = useState<string | null>(null);
  const [cashSavedFact, setCashSavedFact] = useState<CashSavedFact | null>(null);
  const [cashSummaryRefreshError, setCashSummaryRefreshError] = useState<CashSummaryRefreshError | null>(null);
  const cashRequestSequence = useRef(0);
  const cashWriteSequence = useRef(0);
  const cashScopeKeyRef = useRef(cashScopeKey);
  // Keep reload state out of the effect's synchronous body: a repeated scope key
  // must remain pending until the new request's own sequence settles.
  const [settledCashRequest, setSettledCashRequest] = useState<CashDataRequest | null>(null);

  useEffect(() => {
    if (cashScopeKeyRef.current !== cashScopeKey) {
      cashWriteSequence.current += 1;
    }
    cashScopeKeyRef.current = cashScopeKey;
    const requestId = ++cashRequestSequence.current;
    if (!cashDataRequest) {
      return () => {
        if (requestId === cashRequestSequence.current) cashRequestSequence.current += 1;
      };
    }
    void fetchCashData(cashClient, cashDataRequest).then(({ baselineState, summary }) => {
      if (requestId !== cashRequestSequence.current) return;
      setSettledCashRequest(cashDataRequest);
      setCashBaselineState(baselineState);
      setCashBaselineScopeKey(cashScopeKey);
      setCashSummary(summary);
      setCashSummaryScopeKey(cashScopeKey);
      setCashError(null);
      setCashSavedFact(null);
      setCashSummaryRefreshError(null);
      setCashLoading(false);
    }).catch(error => {
      if (requestId !== cashRequestSequence.current) return;
      setSettledCashRequest(cashDataRequest);
      setCashSummaryScopeKey(cashScopeKey);
      setCashError(error instanceof Error ? error.message : "现金数据暂时不可用");
      setCashSummary(null);
      setCashLoading(false);
    });
    return () => {
      if (requestId === cashRequestSequence.current) cashRequestSequence.current += 1;
    };
  }, [cashClient, cashDataRequest, cashScopeKey]);

  const refreshCashData = useCallback(async (): Promise<boolean> => {
    const requestId = ++cashRequestSequence.current;
    if (!cashDataRequest) return false;
    setCashLoading(true);
    setCashError(null);
    setCashSummary(null);
    setCashSummaryScopeKey(null);
    try {
      const { baselineState, summary } = await fetchCashData(cashClient, cashDataRequest);
      if (requestId !== cashRequestSequence.current || cashScopeKey !== cashScopeKeyRef.current) return false;
      setSettledCashRequest(cashDataRequest);
      setCashBaselineState(baselineState);
      setCashBaselineScopeKey(cashScopeKey);
      setCashSummary(summary);
      setCashSummaryScopeKey(cashScopeKey);
      setCashError(null);
      setCashSavedFact(null);
      setCashSummaryRefreshError(null);
      return true;
    } catch (error) {
      if (requestId !== cashRequestSequence.current || cashScopeKey !== cashScopeKeyRef.current) return false;
      setSettledCashRequest(cashDataRequest);
      setCashSummaryScopeKey(cashScopeKey);
      const message = error instanceof Error ? error.message : "现金数据暂时不可用";
      setCashError(message);
      setCashSummaryRefreshError({ scopeKey: cashScopeKey, message });
      setCashSummary(null);
      return false;
    } finally {
      if (requestId === cashRequestSequence.current) setCashLoading(false);
    }
  }, [cashClient, cashDataRequest, cashScopeKey]);

  const saveCashBaseline = useCallback(async (draft: CashBaselineMutation): Promise<CashBaselineState | CashBaselineStorageState> => {
    const requestId = ++cashWriteSequence.current;
    const scopeAtWrite = cashScopeKey;
    setCashSavingScopeKey(scopeAtWrite);
    setCashError(null);
    try {
      const nextState = await cashClient.saveBaseline(draft);
      if (requestId !== cashWriteSequence.current || scopeAtWrite !== cashScopeKeyRef.current) return nextState;
      setCashBaselineState(nextState);
      setCashBaselineScopeKey(scopeAtWrite);
      setCashSavedFact({ scopeKey: scopeAtWrite });
      // The baseline changes both the editor state and the calculated total;
      // re-read the summary through the same scope after the write succeeds.
      const refreshed = await refreshCashData();
      if (!refreshed && requestId === cashWriteSequence.current && scopeAtWrite === cashScopeKeyRef.current) {
        setCashError(`${CASH_SUMMARY_REFRESH_NOTICE}；请重试读取`);
      }
      return nextState;
    } catch (error) {
      if (requestId === cashWriteSequence.current && scopeAtWrite === cashScopeKeyRef.current) setCashError(error instanceof Error ? error.message : "现金基准保存失败");
      throw error;
    } finally {
      if (requestId === cashWriteSequence.current) setCashSavingScopeKey(null);
    }
  }, [cashClient, cashScopeKey, refreshCashData]);

  const cashRequestSettledForScope = cashScopeReady &&
    cashDataRequest !== null && settledCashRequest === cashDataRequest &&
    cashSummaryScopeKey === cashScopeKey;
  const cashSavedFactForScope = cashSavedFact?.scopeKey === cashScopeKey ? cashSavedFact : null;
  const cashSummaryRefreshErrorForScope = cashSummaryRefreshError?.scopeKey === cashScopeKey ? cashSummaryRefreshError : null;
  const cashBaselineForScope = cashBaselineScopeKey === cashScopeKey &&
    (cashRequestSettledForScope || cashSavedFactForScope !== null)
    ? cashBaselineState
    : emptyCashBaselineStorageState();
  const cashSummaryForScope = cashRequestSettledForScope ? cashSummary : null;
  const cashLoadingForScope = cashScopeReady && (cashLoading || !cashRequestSettledForScope);
  const cashErrorForScope = cashRequestSettledForScope ? cashError : null;
  const cashBaselineDetailsForScope = useMemo(() => {
    if (!cashRequestSettledForScope || cashBaselineScopeKey !== cashScopeKey) return [];
    const summaryByKey = cashSummary?.byScope ?? {};
    return cashBaselineState.records
      .filter(record => record.scope.nature === cashNature && record.scope.simulationRunId === cashSimulationRunId)
      .filter(record => sharedScope.accountIds.length === 0 || sharedScope.accountIds.includes(record.accountId))
      .map(record => {
        const coverage = summaryByKey[cashBaselineKey(record)]?.status ?? cashSummary?.cashTotalStatus ?? "unavailable";
        return {
          accountId: record.accountId,
          accountLabel: sharedAccountOptions.find(account => account.id === record.accountId)?.label,
          currency: record.currency,
          balance: record.balance,
          asOf: record.asOf ?? null,
          source: record.source ?? "legacy",
          revision: record.revision ?? 0,
          coverage,
        };
      });
  }, [cashBaselineScopeKey, cashBaselineState.records, cashNature, cashRequestSettledForScope, cashScopeKey, cashSimulationRunId, cashSummary, sharedAccountOptions, sharedScope.accountIds]);

  return {
    cashNature,
    cashSimulationRunId,
    cashScopeReady,
    cashBaselineForScope,
    cashBaselineDetailsForScope,
    cashSummaryForScope,
    cashLoadingForScope,
    cashErrorForScope,
    cashSaving,
    saveCashBaseline,
    cashSavedFactForScope,
    cashSummaryRefreshErrorForScope,
    refreshCashData,
  };
}
