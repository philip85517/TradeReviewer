"use client";

import type { ReactNode } from "react";
import { useCashBaselinePanel, type CashBaselinePanelProps } from "../data-management/cash-baseline-panel";
import { SettingsPage } from "../data-management/settings-page";
import { useTradingRoomPrincipalSlot, type TradingRoomPrincipalSlotProps } from "../data-management/trading-room-principal-slot";
import { useMigrationPanel } from "../data-management/tradingview-account-migration-panel";
import type { TradingViewAccountMigrationAlias } from "../../lib/storage/tradingview-account-migration-client";
import { CASH_SUMMARY_REFRESH_NOTICE } from "./cash-data";

type SettingsSessionProps = {
  active: boolean;
  demo: boolean;
  instrumentCount: number;
  scopeControls: ReactNode;
  globalTools: ReactNode;
  scopeTools: ReactNode;
  fxSlot?: ReactNode;
  onCommitted: () => Promise<void>;
  principal: TradingRoomPrincipalSlotProps | null;
  cash: CashBaselinePanelProps | null;
  requiresRun: boolean;
  cashSaved: boolean;
  retrySummary?: () => Promise<boolean>;
  activeAliases?: readonly TradingViewAccountMigrationAlias[] | null;
};

// The workspace owns one edit session from the first visit. Controllers keep
// receiving scope changes and save responses even while the page is absent.
export function SettingsSession(props: SettingsSessionProps) {
  const { active, cash, demo, onCommitted, principal, requiresRun, cashSaved, retrySummary, activeAliases } = props;
  const { instrumentCount, scopeControls, globalTools, scopeTools, fxSlot } = props;
  const editor = useTradingRoomPrincipalSlot(principal, active);
  const cashEditor = useCashBaselinePanel(cash && { ...cash, embedded: true }, active);
  const migration = useMigrationPanel({ onCommitted, activeAliases }, active, !demo);

  if (!active) return null;
  const cashSlot = demo ? undefined : cash ? (
    <>
      {cashEditor}
      {cashSaved && cash.error !== `${CASH_SUMMARY_REFRESH_NOTICE}；请重试读取` && (
        <p role="status">{CASH_SUMMARY_REFRESH_NOTICE}</p>
      )}
      {cashSaved && retrySummary && (
        <button type="button" onClick={() => void retrySummary()} disabled={cash.loading || cash.saving}>
          重试读取现金摘要
        </button>
      )}
    </>
  ) : (
    <p role="status">{requiresRun ? "请先选择模拟运行后编辑现金基准。" : "当前交易性质尚未核实，现金基准暂不可用。"}</p>
  );

  const principalSlot = demo ? undefined : editor ?? (
    <p role="status">交易性质尚未核实，参考分配资本不可用。请先核对账本性质。</p>
  );
  return (
    <div className="data-management-page">
      <SettingsPage
        instrumentCount={instrumentCount}
        scopeControls={scopeControls}
        globalTools={globalTools}
        scopeTools={scopeTools}
        principalSlot={principalSlot}
        fxSlot={fxSlot}
        cashSlot={cashSlot}
        accountMigrationSlot={migration}
      />
    </div>
  );
}
