"use client";

import { lazy, Suspense, type ReactNode, useRef } from "react";

import type { ImportActionsProps } from "../import/import-actions";
import { belongsToMonthlyDocument } from "../../lib/import/statement-identity";
import { reconcileExecutions } from "../../lib/import/execution-reconciliation";
import type { TradeExecution } from "../../lib/trades/types";
import type { useImportOrchestrator } from "./use-import-orchestrator";

const LazyMonthlyStatementReview = lazy(() => import("../import/monthly-statement-review").then(module => ({ default: module.MonthlyStatementReview })));
const LazyTradingViewContextDialog = lazy(() => import("../import/tradingview-context-dialog").then(module => ({ default: module.TradingViewContextDialog })));
const LazyImportConfirmDialog = lazy(() => import("../import/import-confirm-dialog").then(module => ({ default: module.ImportConfirmDialog })));
const LazyImportHistoryDialog = lazy(() => import("../import/import-history-dialog").then(module => ({ default: module.ImportHistoryDialog })));
const LazyScreenshotReviewDialog = lazy(() => import("../import/screenshot-review-dialog").then(module => ({ default: module.ScreenshotReviewDialog })));

type ImportSession = ReturnType<typeof useImportOrchestrator>;

export function useWorkspaceImportInputs(state: ImportSession, prepareImportPage: () => boolean) {
  const refs = {
    tradingView: useRef<HTMLInputElement>(null),
    file: useRef<HTMLInputElement>(null),
    screenshot: useRef<HTMLInputElement>(null),
  };
  function open(kind: keyof typeof refs) {
    if (prepareImportPage()) return;
    state.clearSupplement();
    refs[kind].current?.click();
  }
  const actions: Omit<ImportActionsProps, "compact"> = {
    disabled: state.importing,
    onTradingView: () => open("tradingView"),
    onFile: () => open("file"),
    onScreenshot: () => open("screenshot"),
  };
  return { refs, actions };
}

type WorkspaceImportInputsProps = {
  state: ImportSession;
  refs: ReturnType<typeof useWorkspaceImportInputs>["refs"];
};

export function WorkspaceImportInputs({ state, refs: { file, tradingView, screenshot } }: WorkspaceImportInputsProps) {
  return <>
    <input hidden ref={file} aria-label="导入交易记录" type="file" accept=".xlsx,.xls,.pdf" multiple={!state.supplementScope} disabled={state.importing} onChange={(event) => {
      const files = Array.from(event.target.files ?? []);
      if (files.length) state.startStatementBatch(files);
      event.currentTarget.value = "";
    }} />
    <input hidden ref={tradingView} aria-label="导入 TradingView 模拟交易" type="file" accept=".csv,text/csv" disabled={state.importing} onChange={event => {
      const file = event.target.files?.[0];
      if (file) state.startTradingViewImport(file);
      event.currentTarget.value = "";
    }} />
    <input hidden ref={screenshot} aria-label="从截图恢复交易" type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" multiple disabled={state.importing} onChange={(event) => {
      const files = Array.from(event.target.files ?? []);
      if (files.length) state.startScreenshotImport(files);
      event.currentTarget.value = "";
    }} />
  </>;
}

type WorkspaceImportDialogsProps = {
  fallback: ReactNode;
  state: ImportSession;
  importedExecutions: TradeExecution[];
  importError: string | null;
  setImportError: (message: string | null) => void;
};

export function WorkspaceImportDialogs({
  fallback,
  state,
  importedExecutions,
  importError,
  setImportError,
}: WorkspaceImportDialogsProps) {
  const { monthlyReview, pendingImport, pendingTradingViewFile, screenshotImport, supplementScope } = state;
  const monthly = pendingImport?.monthly;

  return <>
    {supplementScope && <div role="status" className="supplement-scope-notice">补充导入范围：{supplementScope.instrumentId} · {supplementScope.accountLabel}。截图成交将归入此账户；其他股票与文件中的其他账户已排除（{state.supplementExcluded} 笔）。{!pendingImport && !screenshotImport.open && !state.importing && <button onClick={state.clearSupplement}>取消补充导入</button>}</div>}
    {monthlyReview && (
      <Suspense fallback={fallback}><LazyMonthlyStatementReview
        fileName={monthlyReview.file.name}
        parsed={monthlyReview.parsed}
        busy={state.importing}
        onReparse={options => void state.parseImport(monthlyReview.file, options)}
        onContinue={() => void state.continueMonthlyReview()}
        onCancel={state.cancelMonthlyReview}
      /></Suspense>
    )}
    {pendingImport && (
      <Suspense fallback={fallback}><LazyImportConfirmDialog
        preview={pendingImport}
        conflicts={monthly ? reconcileExecutions(
          importedExecutions.filter(row => !belongsToMonthlyDocument(row, monthly)),
          pendingImport.records,
        ).conflicts : []}
        conflictDecisions={state.monthlyConflictDecisions}
        onConflictDecision={(id, decision) => state.setMonthlyConflictDecisions(current => new Map(current).set(id, decision))}
        scopeNotice={supplementScope ? `仅补充 ${supplementScope.instrumentId} / ${supplementScope.accountLabel}；范围外排除 ${state.supplementExcluded} 笔。截图成交归入此账户。` : undefined}
        saveError={importError}
        saving={state.savingImport || state.savingSupplement}
        onCancel={state.cancelImport}
        onConfirm={state.confirmImport}
        onRetryUnresolved={(instrumentIds) => void state.retryUnresolved(instrumentIds)}
        retryingUnresolved={state.retryingUnresolved}
      /></Suspense>
    )}
    {pendingTradingViewFile && (
      <Suspense fallback={fallback}><LazyTradingViewContextDialog
        fileName={pendingTradingViewFile.name}
        onCancel={() => state.setPendingTradingViewFile(null)}
        onConfirm={(context) => {
          state.setPendingTradingViewFile(null);
          void state.parseImport(pendingTradingViewFile, {}, context);
        }}
      /></Suspense>
    )}
    {screenshotImport.open && !screenshotImport.completing && screenshotImport.state && (
      <Suspense fallback={fallback}><LazyScreenshotReviewDialog
        scopeNotice={supplementScope ? `仅补充 ${supplementScope.instrumentId} / ${supplementScope.accountLabel}。本股截图成交将归入该账户，其他股票会在确认前排除。` : undefined}
        state={screenshotImport.state}
        images={screenshotImport.images}
        reconciliation={screenshotImport.reconciliation}
        decisions={screenshotImport.decisions}
        onAction={screenshotImport.dispatch}
        onDecision={screenshotImport.decide}
        onRetryImage={(imageId) => void screenshotImport.retryImage(imageId)}
        onRemoveImage={screenshotImport.removeImage}
        onCancel={state.cancelScreenshotImport}
        onCompleteReview={() => {
          void screenshotImport.completeReview().catch((error) => {
            setImportError(error instanceof Error ? error.message : "截图导入准备失败");
          });
        }}
      /></Suspense>
    )}
    {state.showImportHistory && (
      <Suspense fallback={fallback}><LazyImportHistoryDialog
        entries={state.importHistory}
        onClose={() => state.setShowImportHistory(false)}
      /></Suspense>
    )}
  </>;
}
