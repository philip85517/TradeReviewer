"use client";

import { lazy, Suspense, type ComponentProps, type ReactNode } from "react";
import type { DataManagementProps } from "../data-management/data-management";
import { QualityPendingRows } from "../data-management/quality-pending-rows";
import qualityStyles from "../data-management/quality-details.module.css";
import type { useMarketRefreshController } from "./use-market-refresh-controller";
import type { useWorkspaceMarketSession } from "./use-workspace-market-session";

const ScopedQualityDetails = lazy(() => import("../data-management/quality-details").then(module => ({ default: module.ScopedQualityDetails })));
const LazyDataManagement = lazy(() => import("../data-management/data-management").then(module => ({ default: module.DataManagement })));

type MarketSession = ReturnType<typeof useWorkspaceMarketSession>;
type IndexProps = NonNullable<DataManagementProps["liveIndex"]>;
type QualityProps = ComponentProps<typeof ScopedQualityDetails>;

function QualityLoadingFallback({ live }: { live: boolean }) {
  return (
    <div
      className={[qualityStyles.panel, live ? qualityStyles.liveReport : undefined].filter(Boolean).join(" ")}
      aria-busy="true"
    >
      <h2>数据质量明细</h2>
      <p role="status">正在加载数据健康明细…</p>
      <QualityPendingRows includeDetails={live} />
    </div>
  );
}

type WorkspaceDataPageProps = {
  fallback: ReactNode;
  data: Pick<DataManagementProps,
    | "scopeControls" | "globalTools" | "scopeTools" | "importActions" | "importStatus"
    | "retainedInstruments" | "onOpenDataCheck" | "onOpenImportHistory" | "navigationNotice"
  > & {
    activeTab: NonNullable<DataManagementProps["activeTab"]>;
    onTabChange: NonNullable<DataManagementProps["onTabChange"]>;
    showDemo: boolean;
    ownsDecodedBootstrap: boolean;
    importedExecutions: IndexProps["executions"];
    importHistory: IndexProps["history"];
    activeInstrumentIds: readonly string[];
    importError: string | null;
    pendingImport: boolean;
    setImportError: (value: null) => void;
    setNavigationNotice: (value: null) => void;
  };
  market: Pick<MarketSession, "marketDataRefresh" | "failedMarketDataIds" | "setMarketReadAttempt"> & {
    controller: ReturnType<typeof useMarketRefreshController>;
    marketHydrationKeys: MarketSession["bootstrapQuotes"]["marketHydrationKeys"];
    setHydratedMarketIds: MarketSession["bootstrapMarket"]["setHydratedMarketIds"];
  };
  quality: Omit<QualityProps, "onReadAgain" | "onOpenDataManagement">;
};

export function WorkspaceDataPage({ data, quality, market, fallback }: WorkspaceDataPageProps) {
  const { controller } = market;
  const resumeScopeKey = JSON.stringify({
    nature: quality.sharedScope.nature,
    simulationRunId: quality.sharedScope.simulationRunId,
    accountIds: [...quality.sharedScope.accountIds].sort(),
    instrumentIds: [...data.activeInstrumentIds].sort(),
  });
  const qualitySlot = !data.showDemo && data.activeTab === "quality" && (
    <Suspense fallback={<QualityLoadingFallback live={quality.sharedScope.nature === "live"} />}>
      <ScopedQualityDetails
        {...quality}
        onReadAgain={ids => {
          const retry = new Set(ids);
          for (const id of retry) market.marketHydrationKeys.current.delete(id);
          market.setHydratedMarketIds(current => new Set([...current].filter(id => !retry.has(id))));
          market.setMarketReadAttempt(attempt => attempt + 1);
        }}
        onOpenDataManagement={() => data.onTabChange("import")}
      />
    </Suspense>
  );

  const marketRefresh: DataManagementProps["marketRefresh"] = {
    instrumentCount: data.activeInstrumentIds.length,
    state: market.marketDataRefresh,
    onRefresh: () => void controller.startMarketDataUpdate(undefined, { refreshMetadata: true, batch: true }),
    onCancel: controller.cancelMarketDataUpdate,
    onRetryFailed: () => void controller.startMarketDataUpdate(market.failedMarketDataIds, { refreshMetadata: true, batch: true }),
    onRecoverUnfinished: () => void controller.recoverUnfinishedMarketData(),
  };

  return (
    <div className="data-management-page">
      <Suspense fallback={fallback}>
        <LazyDataManagement
          liveIndex={!data.showDemo && data.ownsDecodedBootstrap ? {
            active: true,
            executions: data.importedExecutions,
            history: data.importHistory,
          } : undefined}
          unifiedHeader
          scopeControls={data.scopeControls}
          globalTools={data.globalTools}
          scopeTools={data.scopeTools}
          activeTab={data.activeTab}
          onTabChange={data.onTabChange}
          importActions={data.importActions}
          importStatus={data.importStatus}
          marketRefresh={marketRefresh}
          retainedInstruments={data.retainedInstruments}
          activeInstrumentIds={data.activeInstrumentIds}
          onOpenDataCheck={data.onOpenDataCheck}
          importHistoryCount={data.importHistory.length}
          onOpenImportHistory={data.onOpenImportHistory}
          importError={data.pendingImport ? null : data.importError}
          navigationNotice={data.navigationNotice}
          resumeScopeKey={resumeScopeKey}
          onDismissNotice={() => {
            if (data.importError && !data.pendingImport) data.setImportError(null);
            else data.setNavigationNotice(null);
          }}
          qualitySlot={qualitySlot}
        />
      </Suspense>
    </div>
  );
}
