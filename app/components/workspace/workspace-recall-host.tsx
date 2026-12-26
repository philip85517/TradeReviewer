"use client";

import { Database, Menu } from "lucide-react";
import {
  lazy,
  Suspense,
  useState,
  type ReactNode,
} from "react";

import { RecallDataCheckAction } from "../recall/recall-data-check-action";
import type { createWorkspaceDataChecks } from "./workspace-data-checks";
import type { ReviewReturnView } from "./workspace-review-routing";
import type { useMarketRefreshController } from "./use-market-refresh-controller";
import type { RecallWorkspaceProps } from "../recall/recall-workspace-types";
import type { ChartSettings } from "../../lib/storage/chart-settings-contract";
import type { MarketDataJob } from "../../lib/storage/market-data-jobs";
import type { SqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import type { TimeframeAvailability } from "../../lib/market/availability";
import type { Timeframe } from "../../lib/market/types";
import type { InstrumentMarketState } from "./market-read";
import { marketDataDetails } from "./episode-timeline";
import type { ReviewLayout } from "./use-review-layout";
import { persistChartSettings } from "../chart/chart-settings-sync";
import { getLoadedRecallWorkspace, loadRecallWorkspace } from "./workspace-recall-loader";

const LazyImportManagementDrawer = lazy(() =>
  import("../import/import-management-drawer").then(module => ({ default: module.ImportManagementDrawer })),
);
const LazyRecallWorkspace = lazy(() =>
  loadRecallWorkspace().then(RecallWorkspace => ({ default: RecallWorkspace })),
);

function RecallWorkspaceSlot(props: RecallWorkspaceProps) {
  const [Workspace] = useState(() => getLoadedRecallWorkspace() ?? LazyRecallWorkspace);
  return <Workspace {...props} />;
}

export type WorkspaceRecallHostProps = {
  workspace: Omit<
    RecallWorkspaceProps,
    "dataDetails" | "headerActions" | "focused" | "onFocusedChange" |
    "timeframeAvailability" | "marketReadIssues" | "onRetryMarketRead" |
    "onTimeframeChange" | "onSettingsChange" | "onRefreshMarketData"
  >;
  layout: ReviewLayout;
  fallback: ReactNode;
  episodeSidebar: ReactNode;
  storageClient: SqliteHttpClient;
  importedAvailability: TimeframeAvailability;
  selectedMarketState: InstrumentMarketState;
  retryMarketRead: NonNullable<RecallWorkspaceProps["onRetryMarketRead"]>;
  marketDataJobs: Record<string, MarketDataJob>;
  invalidatePendingImportedReplayRestore: () => void;
  setTimeframe: NonNullable<RecallWorkspaceProps["onTimeframeChange"]>;
  enqueueImportedTimeframeState: (timeframe: Timeframe) => void;
  setSettings: (settings: ChartSettings) => void;
  setImportError: (message: string) => void;
  setChartSettingsError?: (message: string | null) => void;
  startMarketDataUpdate: ReturnType<typeof useMarketRefreshController>["startMarketDataUpdate"];
  openDataCheck: ReturnType<typeof createWorkspaceDataChecks>["openDataCheck"];
  returnFromReview: () => void;
  reviewReturnView: ReviewReturnView | "strategy";
};

export function WorkspaceRecallHost({
  layout,
  fallback,
  episodeSidebar,
  storageClient,
  workspace,
  importedAvailability,
  selectedMarketState,
  retryMarketRead,
  marketDataJobs,
  invalidatePendingImportedReplayRestore,
  setTimeframe,
  enqueueImportedTimeframeState,
  setSettings,
  setImportError,
  setChartSettingsError,
  startMarketDataUpdate,
  openDataCheck,
  returnFromReview,
  reviewReturnView,
}: WorkspaceRecallHostProps) {
  const {
    focusedChart,
    changeFocus,
    stockDrawerOpen,
    setStockDrawerOpen,
    importManagementOpen,
    setImportManagementOpen,
    toggleFocus,
  } = layout;

  return (
    <div className="recall-review-host">
      <Suspense fallback={fallback}>
        <RecallWorkspaceSlot
          {...workspace}
          focused={focusedChart}
          onFocusedChange={changeFocus}
          timeframeAvailability={importedAvailability}
          marketReadIssues={{ daily: selectedMarketState.dailyReadIssue, intraday: selectedMarketState.intradayReadIssue }}
          onRetryMarketRead={retryMarketRead}
          dataDetails={marketDataDetails(selectedMarketState, importedAvailability, marketDataJobs[workspace.instrument.id])}
          onTimeframeChange={nextTimeframe => {
            invalidatePendingImportedReplayRestore();
            setTimeframe(nextTimeframe);
            enqueueImportedTimeframeState(nextTimeframe);
          }}
          onSettingsChange={next => {
            persistChartSettings({ next, setSettings, storageClient, setImportError, setChartSettingsError });
          }}
          onRefreshMarketData={() => {
            void startMarketDataUpdate([workspace.instrument.id], {
              refreshMetadata: true,
              priority: "interactive",
            });
          }}
          headerActions={(
            <div className="recall-header-actions">
              <button
                type="button"
                className="recall-header-action"
                aria-label="打开导入与数据管理"
                aria-haspopup="dialog"
                aria-controls="import-management-dialog"
                onClick={() => setImportManagementOpen(true)}
              >
                <Database size={15} aria-hidden="true" />数据
              </button>
              <button
                type="button"
                className="recall-header-action"
                aria-label="打开股票列表"
                aria-haspopup="dialog"
                aria-expanded={stockDrawerOpen}
                onClick={() => setStockDrawerOpen(true)}
              >
                <Menu size={16} aria-hidden="true" />股票
              </button>
              <button type="button" className="recall-header-action" onClick={returnFromReview}>
                返回{reviewReturnView === "strategy" ? "策略" : reviewReturnView === "dashboard" ? "我的交易室" : reviewReturnView === "insights" ? "分析" : reviewReturnView === "data" ? "数据" : reviewReturnView === "settings" ? "设置" : "交易库"}
              </button>
              <RecallDataCheckAction onInspect={ids => openDataCheck(workspace.instrument.id, workspace.episode.accountId, ids)} />
              <button type="button" className="recall-header-action" aria-pressed={focusedChart} onClick={toggleFocus}>
                {focusedChart ? "标准布局" : "专注图表"}
              </button>
            </div>
          )}
        />
      </Suspense>
      {importManagementOpen && (
        <Suspense fallback={fallback}>
          <LazyImportManagementDrawer onClose={() => setImportManagementOpen(false)}>
            {episodeSidebar}
          </LazyImportManagementDrawer>
        </Suspense>
      )}
    </div>
  );
}
