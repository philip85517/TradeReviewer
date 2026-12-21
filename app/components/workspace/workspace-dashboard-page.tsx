"use client";

import {
  Suspense,
  type ComponentType,
  type ReactNode,
} from "react";

import type { ReviewDashboardProps } from "./workspace-dashboard-contract";
import { marketDataStatusLabel } from "../../lib/market/sync-status";
import type { useWorkspaceCash } from "./use-workspace-cash";
import type { useLibraryMarketView } from "./use-library-market-view";
import type { createWorkspaceLibraryEntry } from "./workspace-library-entry";
import type { InstrumentTradeSummary } from "../../lib/trades/instruments";

type DashboardProps = Omit<
  ReviewDashboardProps,
  | "workspace"
  | "visible"
  | "onOpenInReview"
  | "onViewAllPending"
  | "onViewHistoryLibrary"
  | "cashSummary"
  | "cashBaselineDetails"
  | "cashLoading"
  | "cashError"
  | "holdingsStaleAfterDays"
>;

type WorkspaceDashboardFooterProps = {
  marketDataStatuses: ReturnType<typeof useLibraryMarketView>["marketDataStatuses"];
  importedInstruments: readonly InstrumentTradeSummary[];
  fxSnapshot: ReviewDashboardProps["fxSnapshot"];
};

export function WorkspaceDashboardFooter({
  marketDataStatuses, importedInstruments, fxSnapshot,
}: WorkspaceDashboardFooterProps) {
  const marketStatusValues = Object.values(marketDataStatuses);
  const marketStatus = marketStatusValues.length === 0
    ? "not-requested" as const
    : marketStatusValues.every(status => status === "complete" || status === "ready")
      ? "complete" as const
      : marketStatusValues.some(status => status === "syncing")
        ? "syncing" as const
        : "partial" as const;
  const coveredMarkets = [...new Set(importedInstruments.map(({ instrument }) => instrument.market).filter(Boolean))].sort();
  const fxFooterStatus = !fxSnapshot
    ? "未接入"
    : fxSnapshot.status === "complete"
      ? `已更新 · ${fxSnapshot.asOf.slice(0, 10)}`
      : fxSnapshot.status === "partial" ? "部分可用" : "待补齐";
  return (
    <footer className="app-status-bar" aria-label="行情与数据状态">
      <div className="app-status-group">
        <span
          className={`app-status-dot ${marketStatus === "complete" ? "is-ok" : marketStatus === "syncing" ? "is-loading" : "is-warning"}`}
          aria-hidden="true"
        />
        <span>行情数据：{marketDataStatusLabel(marketStatus)}</span>
        <span>覆盖市场：{coveredMarkets.length > 0 ? coveredMarkets.join(" · ") : "暂无"}</span>
      </div>
      <div className="app-status-group">
        <span>汇率：{fxFooterStatus}</span>
        <span>数据仅供参考，不构成投资建议</span>
      </div>
    </footer>
  );
}

export type WorkspaceDashboardPageProps = {
  /** The injected dashboard implementation supplied by the host. */
  Dashboard: ComponentType<ReviewDashboardProps>;
  /** Controls visibility without unmounting the dashboard on another workspace route. */
  visible: boolean;
  dashboard: DashboardProps;
  importedInstruments: readonly InstrumentTradeSummary[];
  selectImportedSummary: (summary: InstrumentTradeSummary, episodeId: string) => boolean;
  setNavigationNotice: (notice: string | null) => void;
  setReviewQueueIds: (queueIds: string[] | undefined) => void;
  setHistoryMode: (mode: "history") => void;
  setActivePanelTab: (tab: "notes") => void;
  setReviewReturnView: (view: "dashboard") => void;
  setLibraryTarget: (target: undefined) => void;
  setActiveView: (view: "review") => void;
  withCurrentTrades: (action: () => void) => void;
  openLibraryQueue: ReturnType<typeof createWorkspaceLibraryEntry>["openLibraryQueue"];
  cash: ReturnType<typeof useWorkspaceCash>;
  fallback: ReactNode;
};

export function WorkspaceDashboardPage({
  Dashboard,
  visible,
  dashboard,
  fallback,
  importedInstruments,
  selectImportedSummary,
  setNavigationNotice,
  setReviewQueueIds,
  setHistoryMode,
  setActivePanelTab,
  setReviewReturnView,
  setLibraryTarget,
  setActiveView,
  withCurrentTrades,
  openLibraryQueue,
  cash,
}: WorkspaceDashboardPageProps) {
  const dashboardProps: ReviewDashboardProps = {
    ...dashboard,
    holdingsStaleAfterDays: 3,
    onViewAllPending: request => withCurrentTrades(() => openLibraryQueue(request)),
    onViewHistoryLibrary: request => withCurrentTrades(() => openLibraryQueue(request)),
    cashSummary: cash.cashSummaryForScope,
    cashBaselineDetails: cash.cashBaselineDetailsForScope,
    cashLoading: cash.cashLoadingForScope,
    cashError: cash.cashErrorForScope,
    onOpenInReview: (instrumentId, episodeId, queueIds) => {
      const summary = importedInstruments.find(item => item.instrument.id === instrumentId);
      if (!summary || !selectImportedSummary(summary, episodeId)) {
        setNavigationNotice("该交易回合已变化，请返回我的交易室重新选择。");
        return;
      }
      setNavigationNotice(null);
      setReviewQueueIds(queueIds);
      setHistoryMode("history");
      setActivePanelTab("notes");
      setReviewReturnView("dashboard");
      setLibraryTarget(undefined);
      setActiveView("review");
    },
  };
  return (
    <Suspense fallback={visible ? fallback : null}>
      <Dashboard {...dashboardProps} workspace visible={visible} />
    </Suspense>
  );
}
