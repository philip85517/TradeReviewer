"use client";

import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import type { StoredInstrument } from "../../lib/storage/sqlite-contracts";
import {
  GlobalMarketRefresh,
  type GlobalMarketRefreshProps,
} from "../global-market-refresh";
import type { ImportActionsProps } from "../import/import-actions";
import { ImportHistoryPanel } from "../import/import-history-panel";
import type { ImportHistoryEntry } from "../../lib/storage/import-history";
import type { WorkspaceDataTab } from "../workspace/use-workspace-rooms";
import styles from "./data-management.module.css";
import { UnifiedPageHeader } from "../workspace/unified-page-header";
import { LiveIndexCard, type LiveIndexCardProps } from "./live-index-card";

export type DataManagementProps = {
  activeTab?: WorkspaceDataTab;
  onTabChange?: (tab: WorkspaceDataTab) => void;
  importActions: Omit<ImportActionsProps, "compact">;
  importStatus?: ReactNode;
  marketRefresh: GlobalMarketRefreshProps;
  liveIndex?: LiveIndexCardProps;
  /** Instruments retained in storage without a matching imported execution. */
  retainedInstruments?: StoredInstrument[];
  activeInstrumentIds?: readonly string[] | ReadonlySet<string>;
  onOpenDataCheck?: (instrumentId: string) => void;
  importHistory?: readonly ImportHistoryEntry[];
  onOpenLibrary?: () => void;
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
  importHistory = [],
  onOpenLibrary,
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
  const [selectedTab, setSelectedTab] = useState<WorkspaceDataTab>();
  const activeTab = controlledActiveTab ?? selectedTab ?? (marketRefresh.instrumentCount ? "market" : "import");
  const rootRef = useRef<HTMLElement>(null);
  const marketScopeToggleRef = useRef<HTMLButtonElement>(null);
  const [marketScopeExpanded, setMarketScopeExpanded] = useState(false);
  const [historyVisited, setHistoryVisited] = useState(false);
  if (activeTab === "import" && !historyVisited) setHistoryVisited(true);

  if (activeTab !== "market" && marketScopeExpanded) setMarketScopeExpanded(false);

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

  function changeTab(tab: WorkspaceDataTab) {
    if (controlledActiveTab === undefined) setSelectedTab(tab);
    onTabChange?.(tab);
  }

  function handleMarketScopeKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || !marketScopeExpanded) return;
    event.preventDefault();
    event.stopPropagation();
    setMarketScopeExpanded(false);
    marketScopeToggleRef.current?.focus();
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
    changeTab(nextTab.dataset.tab as WorkspaceDataTab);
  }

  const retained = retainedInstruments.filter(
    (instrument) => !hasInstrument(activeInstrumentIds, instrument.id),
  );

  const tabs = (
    <div className={styles.tabs} role="tablist" aria-label="数据管理分组" onKeyDown={handleTabKeyDown}>
      {([
        ["market", "行情维护"],
        ["import", "导入与记录"],
        ["quality", "数据健康"],
        ["index", "交易库索引"],
      ] as const).map(([tab, label]) => (
        <button type="button" key={tab} role="tab" id={`data-management-tab-${tab}`} data-tab={tab} aria-selected={activeTab === tab} aria-controls={activeTab === tab ? `data-management-panel-${tab}` : undefined} tabIndex={activeTab === tab ? 0 : -1} onClick={() => changeTab(tab)}>{label}</button>
      ))}
    </div>
  );

  const headerScopeControls = activeTab === "market" && unifiedHeader && scopeControls ? (
    <div
      className={styles.marketScopeControls}
      data-expanded={marketScopeExpanded}
      onKeyDown={handleMarketScopeKeyDown}
    >
      <button
        ref={marketScopeToggleRef}
        type="button"
        className={styles.marketScopeToggle}
        aria-expanded={marketScopeExpanded}
        aria-controls="data-market-global-filters"
        onClick={() => setMarketScopeExpanded(value => !value)}
      >
        全局筛选
      </button>
      <div id="data-market-global-filters" className={styles.marketScopeFields}>
        {scopeControls}
      </div>
    </div>
  ) : scopeControls;

  return (
    <section ref={rootRef} className={`data-management${unifiedHeader ? " unified-data-management" : ""}`} aria-label="数据管理">
      {unifiedHeader ? <UnifiedPageHeader layout="room" className={`data-management-unified-header ${activeTab === "market" ? styles.marketHeader : ""}`} title="数据" description="行情、导入与数据健康" status={activeTab === "market" ? null : <strong>{marketRefresh.instrumentCount} 个已导入标的</strong>} scopeControls={headerScopeControls ?? null} globalTools={globalTools} scopeTools={scopeTools} /> : <>
        <header className="data-management-header" aria-label="数据页面头部"><div><h1>数据</h1><p>行情、导入与数据健康</p></div><span className="data-management-scope">{marketRefresh.instrumentCount} 个已导入标的</span></header>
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

      <div className={styles.workspace}>
        <div className={styles.bar}>
          {tabs}
          <span className={activeTab === "market" ? styles.marketScope : undefined}>{{
            market: "全部已导入标的 · 不受账户筛选影响",
            import: "全部导入批次 · 不受账户筛选影响",
            quality: "当前账本与账户范围",
            index: "实盘 · 全部账户 · 已导入交易",
          }[activeTab]}</span>
        </div>
        <div role="tabpanel" id={`data-management-panel-${activeTab}`}
          aria-labelledby={`data-management-tab-${activeTab}`}>
          <div hidden={activeTab !== "market"}>
            <GlobalMarketRefresh key={resumeScopeKey} {...marketRefresh} />
          </div>
          {historyVisited && <div hidden={activeTab !== "import"}>
            <ImportHistoryPanel entries={importHistory} actions={importActions} status={importStatus} />
          </div>}
          {liveIndex ? <LiveIndexCard {...liveIndex}
            active={liveIndex.active && (activeTab === "market" || activeTab === "index")}
            compact={activeTab === "market"} onOpenLibrary={onOpenLibrary}
            onManage={() => {
              changeTab("index");
              rootRef.current?.querySelector<HTMLButtonElement>("#data-management-tab-index")?.focus();
            }} /> : activeTab === "index" && <p className={styles.note}>当前工作区暂时无法读取实盘索引。</p>}

          {activeTab === "quality" && <div
            ref={qualityPanel}
            onFocusCapture={event => {
              lastQualityRow.current = event.target.closest<HTMLElement>("[data-quality-row-key]");
            }}
          >
            <section aria-label="数据健康明细">
              {!qualitySlot && <h2>数据质量明细</h2>}
              {qualitySlot ?? <p className="data-management-empty">暂无数据健康明细。</p>}
            </section>

            <section className={styles.retained} aria-label="待检查问题">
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
      </div>
      </div>
    </section>
  );
}
