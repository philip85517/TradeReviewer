"use client";

import { X } from "lucide-react";
import type { ComponentProps, ReactElement } from "react";

import { EpisodeSidebar } from "../review/episode-sidebar";
import type { ReviewLayout } from "./use-review-layout";
import type { useImportOrchestrator } from "./use-import-orchestrator";
import type { useMarketRefreshController } from "./use-market-refresh-controller";

type EpisodeSidebarProps = ComponentProps<typeof EpisodeSidebar>;
type ImportOrchestrator = ReturnType<typeof useImportOrchestrator>;
type StartMarketDataUpdate = ReturnType<typeof useMarketRefreshController>["startMarketDataUpdate"];

/** Values and actions owned by the workspace host; sidebar wiring lives here. */
export type WorkspaceEpisodeSidebarBindings = {
  reviewLayout: ReviewLayout;
  pendingReviewInstrumentIds: string[];
  reviewInstrumentIds?: ReadonlySet<string>;
  importedInstruments: EpisodeSidebarProps["importedInstruments"];
  showDemo: boolean;
  hideTradeSummary?: boolean;
  importError: string | null;
  revealedDemoExecutions: EpisodeSidebarProps["revealedDemoExecutions"];
  selectedInstrumentId: string;
  selectInstrument: EpisodeSidebarProps["onSelectInstrument"];
  marketDataStatuses: EpisodeSidebarProps["marketDataStatuses"];
  marketDataLabels?: EpisodeSidebarProps["marketDataLabels"];
  startMarketDataUpdate: StartMarketDataUpdate;
  failedMarketDataIds: string[];
  marketDataRefresh: NonNullable<EpisodeSidebarProps["marketDataRefresh"]>;
  importOrchestrator: ImportOrchestrator;
};

export type WorkspaceEpisodeSidebar = {
  stockDrawer: ReactElement;
  managementSidebar: ReactElement;
};

/**
 * Renders both original EpisodeSidebar mounts and owns the former
 * renderEpisodeSidebar callback bindings. The stock picker remains mounted
 * while closed so its modal ref/focus lifecycle is unchanged.
 */
export function createWorkspaceEpisodeSidebar({
  reviewLayout, pendingReviewInstrumentIds, importedInstruments, reviewInstrumentIds, showDemo, hideTradeSummary, importError, importOrchestrator,
  revealedDemoExecutions, selectedInstrumentId, selectInstrument, marketDataStatuses, marketDataLabels,
  startMarketDataUpdate, failedMarketDataIds, marketDataRefresh,
}: WorkspaceEpisodeSidebarBindings): WorkspaceEpisodeSidebar {
  const { stockDrawerOpen, setStockDrawerOpen, stockDrawerRef, setImportManagementOpen } = reviewLayout;
  const {
    setShowImportHistory, pendingImport,
    importing,
    importPhase,
    startStatementBatch,
    startScreenshotImport,
    startTradingViewImport,
  } = importOrchestrator;

  const renderEpisodeSidebar = (mode: "stocks" | "management") => {
    const picker = mode === "stocks";
    const props: EpisodeSidebarProps = {
      hideImportActions: picker,
      hideTradeSummary,
      visible: picker ? stockDrawerOpen : undefined,
      pendingReviewInstrumentIds,
      importedInstruments: picker && reviewInstrumentIds
        ? importedInstruments.filter(item => reviewInstrumentIds.has(item.instrument.id))
        : importedInstruments,
      showDemo: showDemo && !(picker && reviewInstrumentIds),
      importing,
      importPhase,
      importError: picker || pendingImport ? null : importError,
      onImport: (file) => startStatementBatch([file]),
      onImportFiles: startStatementBatch,
      onTradingViewImport: startTradingViewImport,
      onScreenshotImport: startScreenshotImport,
      onOpenHistory: () => setShowImportHistory(true),
      revealedDemoExecutions,
      selectedInstrumentId,
      onSelectInstrument: (id) => {
        selectInstrument(id);
        if (!picker) setImportManagementOpen(false);
        setStockDrawerOpen(false);
      },
      marketDataStatuses,
      marketDataLabels,
      onUpdateMarketData: (instrumentId) =>
        void startMarketDataUpdate([instrumentId], {
          refreshMetadata: true,
          priority: "interactive",
        }),
      onUpdateAllMarketData: () =>
        void startMarketDataUpdate(
          importedInstruments.map((item) => item.instrument.id),
          { refreshMetadata: true, batch: true },
        ),
      onRetryFailedMarketData: () =>
        void startMarketDataUpdate(failedMarketDataIds, {
          refreshMetadata: true,
          batch: true,
        }),
      marketDataRefresh,
    };
    return <EpisodeSidebar {...props} />;
  };

  const stockDrawer = (
    <>
      {stockDrawerOpen && (
        <button
          type="button"
          className="stock-drawer-backdrop"
          aria-label="关闭股票列表遮罩"
          tabIndex={-1}
          onClick={() => setStockDrawerOpen(false)}
        />
      )}
      <aside
        ref={stockDrawerRef}
        className={`stock-sidebar-shell stock-picker-shell ${stockDrawerOpen ? "drawer-open" : ""}`}
        role={stockDrawerOpen ? "dialog" : undefined}
        aria-modal={stockDrawerOpen || undefined}
        aria-label={stockDrawerOpen ? "选择复盘股票" : undefined}
      >
        {stockDrawerOpen && (
          <header className="stock-drawer-heading">
            <strong>选择复盘股票</strong>
            <button
              type="button"
              aria-label="关闭股票列表"
              onClick={() => setStockDrawerOpen(false)}
            >
              <X size={20} />
            </button>
          </header>
        )}
        {renderEpisodeSidebar("stocks")}
      </aside>
    </>
  );

  return { stockDrawer, managementSidebar: renderEpisodeSidebar("management") };
}
