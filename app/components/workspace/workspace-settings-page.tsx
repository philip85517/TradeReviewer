"use client";

import { lazy, Suspense, type ComponentProps, type ReactNode } from "react";

import type { CashBaselinePanelProps } from "../data-management/cash-baseline-panel";
import type { SharedScope } from "../../lib/reviews/shared-scope";
import type { useWorkspaceCash } from "./use-workspace-cash";
import type { SettingsSession } from "./settings-session";

const LazySettingsSession = lazy(() => import("./settings-session").then(module => ({ default: module.SettingsSession })));

type SettingsSessionProps = ComponentProps<typeof SettingsSession>;
type SettingsSessionBaseProps = Omit<SettingsSessionProps, "cash" | "requiresRun" | "cashSaved" | "retrySummary" | "principal">;
type SettingsPrincipalProps = NonNullable<SettingsSessionProps["principal"]>;

export type WorkspaceSettingsPageProps = SettingsSessionBaseProps & {
  cash: ReturnType<typeof useWorkspaceCash>;
  accountOptions: CashBaselinePanelProps["accounts"];
  entries: SettingsPrincipalProps["entries"];
  sharedScope: SharedScope;
  fallback: ReactNode;
};

export function WorkspaceSettingsPage({ cash: workspaceCash, accountOptions, entries, sharedScope, fallback, ...settingsProps }: WorkspaceSettingsPageProps) {
  const principal = settingsProps.demo || sharedScope.nature === "unknown" ? null : {
    entries,
    sharedScope: { ...sharedScope, nature: sharedScope.nature },
  };
  const cash = workspaceCash.cashScopeReady && workspaceCash.cashNature ? {
    state: workspaceCash.cashBaselineForScope,
    accounts: accountOptions,
    scopeAccountIds: sharedScope.accountIds,
    nature: workspaceCash.cashNature,
    simulationRunId: workspaceCash.cashSimulationRunId,
    loading: workspaceCash.cashLoadingForScope,
    saving: workspaceCash.cashSaving,
    error: workspaceCash.cashErrorForScope,
    onSave: workspaceCash.saveCashBaseline,
  } : null;

  return (
    <Suspense fallback={settingsProps.active ? fallback : null}>
      <LazySettingsSession
        {...settingsProps}
        principal={principal}
        cash={cash}
        requiresRun={workspaceCash.cashNature === "simulation" && !workspaceCash.cashSimulationRunId}
        cashSaved={Boolean(workspaceCash.cashSavedFactForScope)}
        retrySummary={workspaceCash.cashSummaryRefreshErrorForScope ? workspaceCash.refreshCashData : undefined}
      />
    </Suspense>
  );
}
