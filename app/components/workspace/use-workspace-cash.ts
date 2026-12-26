"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { CashClientError, createCashClient } from "../../lib/cash/cash-client";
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
type PendingCashSave = { requestId: number; mutation: CashBaselineMutation };

function cashMutationMatchesRequest(mutation: CashBaselineMutation, request: CashDataRequest): boolean {
  if (mutation.scope.nature !== request.nature) return false;
  if (request.nature === "simulation" && mutation.scope.simulationRunId !== request.simulationRunId) return false;
  return request.accountIds.length === 0 || request.accountIds.includes(mutation.accountId);
}

type WorkspaceCashInput = {
  activeView: WorkspaceView;
  settingsOpened: boolean;
  /** Delay the first read until the shell's persisted inputs have settled. */
  initialCashReady: boolean;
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
  initialCashReady,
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
  // Bootstrap publishes metadata and executions separately. Wait for the
  // committed scope, keeping later FX and evidence revisions as invalidations.
  const needsCashData = initialCashReady && (activeView === "dashboard" || settingsOpened);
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
  const [cashSavingMutations, setCashSavingMutations] = useState<readonly PendingCashSave[]>([]);
  const [cashError, setCashError] = useState<string | null>(null);
  const [cashReadErrorScopeKey, setCashReadErrorScopeKey] = useState<symbol | null>(null);
  const [cashSavedFact, setCashSavedFact] = useState<CashSavedFact | null>(null);
  const [cashSummaryRefreshError, setCashSummaryRefreshError] = useState<CashSummaryRefreshError | null>(null);
  const cashRequestSequence = useRef(0);
  const cashWriteSequence = useRef(0);
  const cashScopeKeyRef = useRef(cashScopeKey);
  const cashDataRequestRef = useRef(cashDataRequest);
  const cashSaving = cashDataRequest !== null && cashSavingMutations.some(({ mutation }) => cashMutationMatchesRequest(mutation, cashDataRequest));
  // Keep reload state out of the effect's synchronous body: a repeated scope key
  // must remain pending until the new request's own sequence settles.
  const [settledCashRequest, setSettledCashRequest] = useState<CashDataRequest | null>(null);

  useEffect(() => {
    if (cashScopeKeyRef.current !== cashScopeKey) {
      cashWriteSequence.current += 1;
    }
    cashScopeKeyRef.current = cashScopeKey;
    cashDataRequestRef.current = cashDataRequest;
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
      setCashReadErrorScopeKey(null);
      setCashSavedFact(null);
      setCashSummaryRefreshError(null);
      setCashLoading(false);
    }).catch(error => {
      if (requestId !== cashRequestSequence.current) return;
      setSettledCashRequest(cashDataRequest);
      setCashSummaryScopeKey(cashScopeKey);
      setCashError(error instanceof Error ? error.message : "现金数据暂时不可用");
      setCashReadErrorScopeKey(cashScopeKey);
      setCashSummary(null);
      setCashLoading(false);
    });
    return () => {
      if (requestId === cashRequestSequence.current) cashRequestSequence.current += 1;
    };
  }, [cashClient, cashDataRequest, cashScopeKey]);

  const refreshCashData = useCallback(async (): Promise<boolean> => {
    const request = cashDataRequestRef.current;
    const scopeKey = cashScopeKeyRef.current;
    const requestId = ++cashRequestSequence.current;
    if (!request) return false;
    setCashLoading(true);
    setCashError(null);
    setCashSummary(null);
    setCashSummaryScopeKey(null);
    try {
      const { baselineState, summary } = await fetchCashData(cashClient, request);
      if (requestId !== cashRequestSequence.current || scopeKey !== cashScopeKeyRef.current) return false;
      setSettledCashRequest(request);
      setCashBaselineState(baselineState);
      setCashBaselineScopeKey(scopeKey);
      setCashSummary(summary);
      setCashSummaryScopeKey(scopeKey);
      setCashError(null);
      setCashReadErrorScopeKey(null);
      setCashSavedFact(null);
      setCashSummaryRefreshError(null);
      return true;
    } catch (error) {
      if (requestId !== cashRequestSequence.current || scopeKey !== cashScopeKeyRef.current) return false;
      setSettledCashRequest(request);
      setCashSummaryScopeKey(scopeKey);
      const message = error instanceof Error ? error.message : "现金数据暂时不可用";
      setCashError(message);
      setCashReadErrorScopeKey(scopeKey);
      setCashSummaryRefreshError({ scopeKey, message });
      setCashSummary(null);
      return false;
    } finally {
      if (requestId === cashRequestSequence.current) setCashLoading(false);
    }
  }, [cashClient]);

  const saveCashBaseline = useCallback(async (draft: CashBaselineMutation): Promise<CashBaselineState | CashBaselineStorageState> => {
    const requestId = ++cashWriteSequence.current;
    const scopeAtWrite = cashScopeKey;
    const pendingSave = { requestId, mutation: draft } satisfies PendingCashSave;
    setCashSavingMutations(current => [...current, pendingSave]);
    setCashError(null);
    try {
      const nextState = await cashClient.saveBaseline(draft);
      const currentRequest = cashDataRequestRef.current;
      const currentScopeKey = cashScopeKeyRef.current;
      const requestIsCurrent = requestId === cashWriteSequence.current && scopeAtWrite === currentScopeKey;
      if (requestIsCurrent) {
        setCashBaselineState(nextState);
        setCashBaselineScopeKey(currentScopeKey);
        setCashSavedFact({ scopeKey: currentScopeKey });
      }
      // A write may resolve after A → B → A. Do not apply its old response;
      // re-read the latest relevant scope so the accepted row and summary are
      // both current, while unrelated scopes avoid an extra refresh.
      if (currentRequest && cashMutationMatchesRequest(draft, currentRequest)) {
        const refreshed = await refreshCashData();
        if (!refreshed && requestIsCurrent && requestId === cashWriteSequence.current && currentScopeKey === cashScopeKeyRef.current) {
          setCashError(`${CASH_SUMMARY_REFRESH_NOTICE}；请重试读取`);
        }
      }
      return nextState;
    } catch (error) {
      // A CAS conflict belongs to the panel's edit session. Do not mirror the
      // same warning into the workspace-level read-error slot, where it would
      // survive an explicit conflict reload and render twice.
      if (requestId === cashWriteSequence.current && scopeAtWrite === cashScopeKeyRef.current &&
        !(error instanceof CashClientError && error.status === 409)) {
        setCashError(error instanceof Error ? error.message : "现金基准保存失败");
      }
      throw error;
    } finally {
      setCashSavingMutations(current => current.filter(item => item.requestId !== requestId));
    }
  }, [cashClient, cashScopeKey, refreshCashData]);

  const cashRequestSettledForScope = cashScopeReady &&
    cashDataRequest !== null && settledCashRequest === cashDataRequest &&
    cashSummaryScopeKey === cashScopeKey;
  const cashSavedFactForScope = cashSavedFact?.scopeKey === cashScopeKey ? cashSavedFact : null;
  const cashSummaryRefreshErrorForScope = cashSummaryRefreshError?.scopeKey === cashScopeKey ? cashSummaryRefreshError : null;
  const cashSummaryForScope = cashRequestSettledForScope ? cashSummary : null;
  const cashErrorForScope = cashRequestSettledForScope ? cashError : null;
  const cashReadErrorForScope = cashReadErrorScopeKey === cashScopeKey;
  const cashBaselineForScope = cashBaselineScopeKey === cashScopeKey &&
    ((cashRequestSettledForScope && !cashReadErrorForScope) || cashSavedFactForScope !== null)
    ? cashBaselineState
    : emptyCashBaselineStorageState();
  const cashLoadingForScope = cashScopeReady && (cashLoading || !cashRequestSettledForScope);
  const cashBaselineDetailsForScope = useMemo(() => {
    if (!cashRequestSettledForScope || cashBaselineScopeKey !== cashScopeKey ||
      (cashReadErrorForScope && cashSavedFactForScope === null)) return [];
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
  }, [cashBaselineScopeKey, cashBaselineState.records, cashNature, cashReadErrorForScope, cashRequestSettledForScope, cashSavedFactForScope, cashScopeKey, cashSimulationRunId, cashSummary, sharedAccountOptions, sharedScope.accountIds]);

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
