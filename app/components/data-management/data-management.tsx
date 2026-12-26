"use client";

import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import type { StoredInstrument } from "../../lib/storage/sqlite-contracts";
import {
  GlobalMarketRefresh,
  type GlobalMarketRefreshTransientState,
  type GlobalMarketRefreshProps,
} from "../global-market-refresh";
import {
  ImportActions,
  type ImportActionsProps,
} from "../import/import-actions";
import { UnifiedPageHeader } from "../workspace/unified-page-header";
import { LiveIndexCard, type LiveIndexCardProps } from "./live-index-card";

export type DataManagementProps = {
  activeTab?: "import" | "quality";
  onTabChange?: (tab: "import" | "quality") => void;
  importActions: Omit<ImportActionsProps, "compact">;
  importStatus?: ReactNode;
  marketRefresh: GlobalMarketRefreshProps;
  liveIndex?: LiveIndexCardProps;
  /** Instruments retained in storage without a matching imported execution. */
  retainedInstruments?: StoredInstrument[];
  activeInstrumentIds?: readonly string[] | ReadonlySet<string>;
  onOpenDataCheck?: (instrumentId: string) => void;
  importHistoryCount?: number;
  onOpenImportHistory?: () => void;
  importError?: string | null;
  navigationNotice?: string | null;
  onDismissNotice?: () => void;
  /** Quality details for the active workspace scope. */
  qualitySlot?: ReactNode;
  /** Use the workspace's shared page header when embedded in the main shell. */
  unifiedHeader?: boolean;
  scopeControls?: ReactNode;
  globalTools?: ReactNode;
  scopeTools?: ReactNode;
  /** Stable identity for the current account/data-source scope. */
  resumeScopeKey?: string;
};

type QualityTransientState = {
  openDetails: string[];
  issueLists: Array<{ dimension: string; scrollTop: number; anchorKey?: string; anchorOffset?: number }>;
};

function marketQueueKey({ state }: GlobalMarketRefreshProps) {
  return JSON.stringify([
    state?.failureDetails?.map(item => item.instrumentId),
    state?.unfinishedDetails?.map(item => item.instrumentId),
  ]);
}

function captureQueueState(root: HTMLElement, queue: "retry" | "unfinished") {
  const details = root.querySelector<HTMLDetailsElement>(`details[data-queue="${queue}"]`);
  if (!details) return undefined;
  const list = details.querySelector<HTMLElement>("ul[data-queue-prefix]");
  const selected = list?.querySelector<HTMLElement>("[aria-selected=\"true\"]");
  const active = list?.querySelector<HTMLElement>("[data-active=\"true\"]");
  const query = details.querySelector<HTMLInputElement>("input[type=search]")?.value;
  const selectedId = selected?.id?.replace(`${queue}-detail-`, "");
  return {
    query,
    selectedInstrumentId: selectedId || undefined,
    rawOpen: root.querySelector<HTMLDetailsElement>(`details[data-raw-queue="${queue}"]`)?.open,
    activeIndex: active ? Number(active.dataset.queueIndex) : undefined,
    scrollTop: list?.scrollTop,
    open: details.open,
  };
}

function captureQualityState(root: HTMLElement, lastRow: HTMLElement | null): QualityTransientState | undefined {
  const panel = root.querySelector<HTMLElement>("[data-quality-panel]");
  if (!panel) return undefined;
  const openDetails = [...panel.querySelectorAll<HTMLDetailsElement>("details[data-quality-detail][open]")]
    .map(details => details.dataset.qualityDetail ?? "")
    .filter(Boolean);
  const issueLists = [...panel.querySelectorAll<HTMLElement>("[data-quality-issue-list]")].map(list => {
    const listRect = list.getBoundingClientRect();
    const focusedRect = lastRow && list.contains(lastRow) ? lastRow.getBoundingClientRect() : null;
    const keepFocused = focusedRect && focusedRect.bottom > listRect.top && focusedRect.top < listRect.bottom;
    const anchor = keepFocused ? lastRow : [...list.querySelectorAll<HTMLElement>("[data-quality-row-key]")]
      .find(row => row.getBoundingClientRect().bottom > listRect.top);
    const anchorRect = anchor?.getBoundingClientRect();
    const measurable = Boolean(anchor && anchorRect && (anchorRect.height > 0 || listRect.height > 0));
    return {
      dimension: list.dataset.qualityDimension ?? "",
      scrollTop: list.scrollTop,
      anchorKey: measurable ? anchor?.dataset.qualityRowKey : undefined,
      anchorOffset: measurable && anchorRect ? anchorRect.top - listRect.top : undefined,
    };
  });
  return { openDetails, issueLists };
}

function restoreQualityState(root: HTMLElement, state: QualityTransientState | undefined) {
  if (!state) return;
  const panel = root.querySelector<HTMLElement>("[data-quality-panel]");
  if (!panel) return;
  const openDetails = new Set(state.openDetails);
  panel.querySelectorAll<HTMLDetailsElement>("details[data-quality-detail]").forEach(details => {
    details.open = openDetails.has(details.dataset.qualityDetail ?? "");
  });
  state.issueLists.forEach(saved => {
    const list = [...panel.querySelectorAll<HTMLElement>("[data-quality-issue-list]")]
      .find(candidate => candidate.dataset.qualityDimension === saved.dimension);
    if (!list) return;
    if (!saved.anchorKey) {
      list.scrollTop = Math.max(0, saved.scrollTop);
      return;
    }
    const anchor = [...list.querySelectorAll<HTMLElement>("[data-quality-row-key]")]
      .find(row => row.dataset.qualityRowKey === saved.anchorKey);
    if (!anchor) return;
    const listRect = list.getBoundingClientRect();
    const anchorRect = anchor.getBoundingClientRect();
    // Returning via a tab can scroll the outer workspace back to the top.
    // Keep the viewed row inside the visible slice without moving tab focus.
    const available = Math.min(listRect.bottom, window.innerHeight) - listRect.top;
    const offset = Math.min(saved.anchorOffset ?? 0, Math.max(0, available - anchorRect.height - 2));
    list.scrollTop = Math.max(0, list.scrollTop + (anchorRect.top - listRect.top) - offset);
  });
}

function hasInstrument(ids: DataManagementProps["activeInstrumentIds"], id: string) {
  if (!ids) return false;
  if ("has" in ids) return ids.has(id);
  return ids.includes(id);
}

export function DataManagement({
  activeTab: controlledActiveTab,
  onTabChange,
  importActions,
  importStatus,
  marketRefresh,
  liveIndex,
  retainedInstruments = [],
  activeInstrumentIds,
  onOpenDataCheck,
  importHistoryCount = 0,
  onOpenImportHistory,
  importError,
  navigationNotice,
  onDismissNotice,
  qualitySlot,
  unifiedHeader = false,
  scopeControls,
  globalTools,
  scopeTools,
  resumeScopeKey,
}: DataManagementProps) {
  const [uncontrolledActiveTab, setUncontrolledActiveTab] = useState<
    "import" | "quality"
  >("import");
  const activeTab = controlledActiveTab ?? uncontrolledActiveTab;
  const rootRef = useRef<HTMLElement>(null);
  const [market, setMarket] = useState<{
    scope?: string;
    queues: string;
    snapshot: GlobalMarketRefreshTransientState;
  }>();
  // Invalidate the capture before a replacement queue can mount. In particular,
  // cancelling a retry must never reapply a filter the user has since cleared.
  if (market && (market.scope !== resumeScopeKey || marketRefresh.state?.running ||
      market.queues !== marketQueueKey(marketRefresh))) {
    setMarket(undefined);
  }

  const quality = useRef<QualityTransientState | undefined>(undefined);
  const lastQualityRow = useRef<HTMLElement | null>(null);
  // A quality action can also switch tabs directly, without a tab click.
  // Capture before the panel detaches, including that path, but never drafts.
  const qualityPanel = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    restoreQualityState(node, quality.current);
    return () => {
      quality.current = captureQualityState(node, lastQualityRow.current);
      lastQualityRow.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    quality.current = undefined;
    lastQualityRow.current = null;
    rootRef.current?.querySelectorAll<HTMLDetailsElement>("[data-quality-detail]").forEach(item => {
      item.open = false;
    });
  }, [resumeScopeKey]);

  function changeTab(tab: "import" | "quality") {
    if (tab === activeTab) return;
    if (activeTab === "import" && rootRef.current) {
      const root = rootRef.current;
      setMarket({
        scope: resumeScopeKey,
        queues: marketQueueKey(marketRefresh),
        snapshot: {
          retry: captureQueueState(root, "retry"),
          unfinished: captureQueueState(root, "unfinished"),
        },
      });
    }
    if (controlledActiveTab === undefined) setUncontrolledActiveTab(tab);
    onTabChange?.(tab);
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const currentIndex = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (currentIndex < 0) return;
    const nextIndex = event.key === "Home"
      ? 0
      : event.key === "End"
        ? tabs.length - 1
        : (currentIndex + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    event.preventDefault();
    const nextTab = tabs[nextIndex];
    nextTab.focus();
    changeTab(nextTab.dataset.tab as "import" | "quality");
  }

  const retained = retainedInstruments.filter(
    (instrument) => !hasInstrument(activeInstrumentIds, instrument.id),
  );

  const tabs = (
    <div className="module-tabs" role="tablist" aria-label="数据管理分组" onKeyDown={handleTabKeyDown}>
      {([
        ["import", "导入记录"],
        ["quality", "数据健康"],
      ] as const).map(([tab, label]) => (
        <button type="button" key={tab} role="tab" id={`data-management-tab-${tab}`} data-tab={tab} aria-selected={activeTab === tab} aria-controls={activeTab === tab ? `data-management-panel-${tab}` : undefined} tabIndex={activeTab === tab ? 0 : -1} onClick={() => changeTab(tab)}>{label}</button>
      ))}
    </div>
  );

  return (
    <section ref={rootRef} className={`data-management${unifiedHeader ? " unified-data-management" : ""}`} aria-label="数据管理">
      {unifiedHeader ? <UnifiedPageHeader layout="room" className="data-management-unified-header" title="数据" description="导入与数据健康" status={<strong>{marketRefresh.instrumentCount} 个已导入标的</strong>} scopeControls={scopeControls ?? null} globalTools={globalTools} scopeTools={scopeTools} tabs={tabs} /> : <>
        <header className="data-management-header" aria-label="数据页面头部"><div><h1>数据</h1><p>导入与数据健康</p></div><span className="data-management-scope">{marketRefresh.instrumentCount} 个已导入标的</span></header>
        {tabs}
      </>}

      <div className="data-management-content">
      {(importError || navigationNotice) && (
        <section className="data-management-notice" role="alert" aria-label="数据管理提示">
          <span>{importError ?? navigationNotice}</span>
          {onDismissNotice && (
            <button type="button" onClick={onDismissNotice}>
              关闭提示
            </button>
          )}
        </section>
      )}

      {activeTab === "import" && <div
        className="data-management-grid"
        role="tabpanel"
        id="data-management-panel-import"
        aria-labelledby="data-management-tab-import"
        aria-label="导入记录"
      >
        <section className="data-management-card" aria-label="导入交易数据">
          <div className="data-management-card-heading">
            <div>
              <h2>导入交易数据</h2>
            </div>
            <span>全量导入与审计，不受共享范围筛选</span>
          </div>
          <p>支持 PDF、Excel、TradingView 模拟交易和已适配的成交截图。</p>
          <div className="data-management-import-row">
            <ImportActions {...importActions} compact />
            {importStatus}
          </div>
          {onOpenImportHistory && (
            <button
              type="button"
              className="data-management-history-button"
              onClick={onOpenImportHistory}
            >
              查看导入记录{importHistoryCount > 0 ? `（${importHistoryCount}）` : ""}
            </button>
          )}
        </section>

        <section className="data-management-card" aria-label="行情数据更新">
          <div className="data-management-card-heading">
            <div>
              <h2>行情数据更新</h2>
            </div>
            <span>行情更新不受共享范围筛选</span>
          </div>
          <p>更新会保留本地缓存；取消、失败和未完成任务可在这里继续处理。</p>
          <GlobalMarketRefresh
            key={resumeScopeKey ?? "default-data-scope"}
            {...marketRefresh}
            transientState={market?.snapshot}
          />
        </section>
        {liveIndex && (
          <LiveIndexCard {...liveIndex} active={liveIndex.active && activeTab === "import"} />
        )}
      </div>}

      {activeTab === "quality" && <div
        ref={qualityPanel}
        onFocusCapture={event => {
          lastQualityRow.current = event.target.closest<HTMLElement>("[data-quality-row-key]");
        }}
        className="data-management-grid"
        role="tabpanel"
        id="data-management-panel-quality"
        aria-labelledby="data-management-tab-quality"
        aria-label="数据健康"
      >
        <section className="data-management-card" aria-label="数据健康明细">
          {!qualitySlot && <h2>数据质量明细</h2>}
          {qualitySlot ?? <p className="data-management-empty">暂无数据健康明细。</p>}
        </section>

        <section className="data-management-card data-management-issues" aria-label="待检查问题">
          <div className="data-management-card-heading">
            <div>
              <h2>待检查问题</h2>
            </div>
            <span>全部账本 · {retained.length} 个保留记录</span>
          </div>
          {retained.length === 0 ? (
            <p className="data-management-empty">暂无需要单独检查的保留记录。</p>
          ) : (
            <>
              <p>这些标的仍保留行情和复盘证据，但当前没有对应成交记录。</p>
              <details>
                <summary>查看已无成交股票的保留记录</summary>
                <div className="data-management-retained-list">
                  {retained.map((instrument) => (
                    <button
                      type="button"
                      key={instrument.id}
                      onClick={() => onOpenDataCheck?.(instrument.id)}
                    >
                      {instrument.name}（{instrument.symbol}）数据记录
                    </button>
                  ))}
                </div>
              </details>
            </>
          )}
        </section>
      </div>}
      </div>
    </section>
  );
}
