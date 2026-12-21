"use client";

import { useMemo } from "react";

import type { PrincipalScope } from "../../lib/principal/principal-model";
import { usePrincipalSettings } from "../../lib/principal/use-principal-settings";
import { createDefaultRoomScope, type RoomFxSnapshot, type TradingRoomMetadataInput } from "../../lib/reviews/trading-room-scope";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import { sharedScopeMatchesEntry, type SharedReportCurrency, type SharedScope } from "../../lib/reviews/shared-scope";
import { TRADINGVIEW_CANONICAL_ACCOUNT_ID } from "../../lib/trades/tradingview-account-identity";
import { stableAccountDisplayLabels } from "../../lib/reviews/review-queue";
import { ReferenceCapitalPanelView, useReferenceCapitalPanelEditor } from "./reference-capital-panel";
import { useAccountPrincipalProvisionalPanel } from "./account-principal-provisional-panel";
import { useReferenceCapital } from "../../lib/principal/use-reference-capital";

export type TradingRoomPrincipalSlotProps = {
  entries: readonly TradeLibraryEntry[];
  instrumentMetadata?: TradingRoomMetadataInput;
  fxSnapshot?: RoomFxSnapshot;
  enabled?: boolean;
  sharedScope?: { nature: "live" | "simulation"; simulationRunId: string | null; accountIds?: readonly string[]; reportCurrency?: SharedReportCurrency };
};

export function useTradingRoomPrincipalSlot(props: TradingRoomPrincipalSlotProps | null, active: boolean) {
  const scopeAvailable = props !== null;
  const readEnabled = scopeAvailable && props?.enabled !== false;
  const sharedScope = props?.sharedScope;
  const scope = useMemo(() => ({ ...createDefaultRoomScope(), ...(sharedScope ?? {}) }), [sharedScope]);
  const sharedAccountIds = useMemo(() => sharedScope?.accountIds ?? [], [sharedScope?.accountIds]);
  const principalAccountId = sharedAccountIds.length === 1 ? sharedAccountIds[0] : undefined;
  const principalScope = useMemo<PrincipalScope>(
    () => ({
      nature: scope.nature,
      simulationRunId: scope.simulationRunId,
      ...(principalAccountId !== undefined ? { accountId: principalAccountId } : {}),
    }),
    [principalAccountId, scope.nature, scope.simulationRunId],
  );
  const settings = usePrincipalSettings({ scope: principalScope, enabled: readEnabled });
  const referenceCapital = useReferenceCapital({ enabled: readEnabled });
  const entries = props?.entries;
  const accounts = useMemo(() => {
    if (scope.nature === "unknown" || !scopeAvailable) return [];
    const filterScope: SharedScope = {
      nature: scope.nature,
      accountIds: sharedAccountIds,
      reportCurrency: sharedScope?.reportCurrency ?? "original",
      simulationRunId: scope.simulationRunId,
    };
    return [...new Map(
      (entries ?? [])
        .filter(entry => sharedScopeMatchesEntry(entry, filterScope))
        .flatMap(entry => entry.executions
          .filter(execution => !sharedAccountIds.length || sharedAccountIds.includes(execution.accountId))
          .map(execution => [execution.accountId, { id: execution.accountId, label: execution.accountLabel }] as const)),
    ).values()];
  }, [entries, scope.nature, scope.simulationRunId, scopeAvailable, sharedAccountIds, sharedScope?.reportCurrency]);
  const displayLabels = useMemo(() => stableAccountDisplayLabels(accounts), [accounts]);
  const displayAccounts = accounts.map(account => ({ ...account, label: displayLabels.get(account.id) ?? account.label }));
  const showCanonicalProvisional = scope.nature === "simulation" && scope.simulationRunId === null && accounts.some(account => account.id === TRADINGVIEW_CANONICAL_ACCOUNT_ID);
  const selection = JSON.stringify([scopeAvailable, [...sharedAccountIds].sort()]);
  const provisional = useAccountPrincipalProvisionalPanel(
    showCanonicalProvisional && readEnabled ? { accountId: TRADINGVIEW_CANONICAL_ACCOUNT_ID } : null,
    active,
    selection,
  );
  const referenceProps = {
    legacyConfig: settings.config,
    state: referenceCapital.state,
    accounts: displayAccounts,
    nature: scope.nature === "simulation" ? "simulation" as const : "live" as const,
    simulationRunId: scope.simulationRunId,
    loading: referenceCapital.loading,
    saving: referenceCapital.saving,
    error: referenceCapital.error,
    onSave: referenceCapital.save,
    onRemove: referenceCapital.remove,
  };
  const referenceEditor = useReferenceCapitalPanelEditor(referenceProps, selection);
  if (!active || !props || scope.nature === "unknown") return null;
  return <>
    {provisional}
    <ReferenceCapitalPanelView key={selection} {...referenceProps} editor={referenceEditor} />
  </>;
}

export function TradingRoomPrincipalSlot(props: TradingRoomPrincipalSlotProps) {
  return useTradingRoomPrincipalSlot(props, true);
}
