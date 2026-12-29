import { useId } from "react";
import { instrumentPresentation } from "../../lib/instruments/instrument-presentation";
import type { Instrument } from "../../lib/trades/types";
import type { KeyboardEvent, MutableRefObject, ReactNode, RefObject } from "react";
import { X } from "lucide-react";

import type { FxSnapshot } from "../../lib/fx/contracts";
import type { SharedScope } from "../../lib/reviews/shared-scope";
import { REVIEW_QUEUE_SORT_OPTIONS, type ReviewQueueSort } from "../../lib/reviews/review-queue";
import { reviewTagLabel } from "../../lib/reviews/review-tags";
import type { LibraryPerformanceSummary } from "../../lib/reviews/library-performance";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import type { RoomTargetCurrency } from "../../lib/reviews/trading-room-scope";
import { buildLibraryFilterOptions, formatBrokerLabel } from "./library-filter-options";
import { LibraryFilterDrawer } from "./library-filter-drawer";
import { FxRatesControl } from "./fx-rates-control";
import { LibraryPerformanceSummaryView } from "./library-performance-summary";
import { isLibraryPerformanceSort } from "./library-browse-model";
import type { TradeLibraryBrowseState } from "./library-browse-state";
import type { AdvancedFilterKind } from "./library-filter-actions";

type BrowseTab = TradeLibraryBrowseState["mode"] | "statistics" | "fills";
type FilterOption = { value: string; label: string };
type AdvancedOptions = ReturnType<typeof buildLibraryFilterOptions>;

type AppliedFilterChip = {
  key: string;
  label: string;
  kind: AdvancedFilterKind;
  value?: string;
};

function inheritedRoomFilterLabel(filters: NonNullable<TradeLibraryBrowseState["roomFilters"]>) {
  const parts: string[] = [];
  if (filters.assetCategory !== "all") {
    parts.push(
      {
        "a-share-stock": "A股",
        "us-stock": "美股",
        "hk-stock": "港股",
        etf: "ETF",
        unknown: "未知资产",
      }[filters.assetCategory] ?? filters.assetCategory,
    );
  }
  if (filters.assetType !== "all") parts.push(filters.assetType === "stock" ? "股票" : "ETF");
  if (filters.query) parts.push(`搜索 ${filters.query}`);
  if (filters.instrumentIds.length > 0) parts.push(`${filters.instrumentIds.length} 个标的`);
  if (filters.markets.length > 0) parts.push(`${filters.markets.join("、")} 市场`);
  if (filters.currencies.length > 0) parts.push(`${filters.currencies.join("、")} 币种`);
  if (filters.reviewStatuses.length > 0) {
    const labels = filters.reviewStatuses.map(
      (status) => ({ pending: "待复盘", completed: "已复盘", deferred: "暂不复盘" })[status],
    );
    parts.push(`复盘 ${labels.join("、")}`);
  }
  return `首页范围：${parts.join(" · ") || "交易室附加筛选"}`;
}

function AppliedFilterChips({
  chips,
  onRemove,
}: {
  chips: AppliedFilterChip[];
  onRemove: (kind: AdvancedFilterKind, value?: string) => void;
}) {
  if (chips.length === 0) return null;
  return (
    <div className="library-active-filter-chips" aria-label="已应用筛选">
      {chips.map(({ key, label, kind, value }) => (
        <span className="library-filter-chip" key={key}>
          {label}
          <button type="button" aria-label={`移除${label}`} onClick={() => onRemove(kind, value)}>
            ×
          </button>
        </span>
      ))}
    </div>
  );
}

export type LibraryHeaderData = {
  activeTab: BrowseTab;
  hasFillTab: boolean;
  liveToolbar: boolean;
  stockCount: number;
  roundCount: number;
  reviewedCount: number;
  allStatusRoundCount: number;
  performanceGroupLabels: Record<string, string>;
  performanceSummary: LibraryPerformanceSummary;
  performanceSortAvailability: { allowed: boolean; reason?: string | null };
  effectiveSort: ReviewQueueSort;
  requestedCurrency: "original" | RoomTargetCurrency;
  reportCurrency: "original" | RoomTargetCurrency;
  missingConversion: boolean;
  roomFxSnapshot?: { source: string; asOf: string; status: string } | null;
  roomFxUpdating?: boolean;
  roomFxUpdateFailed?: boolean;
  fxSnapshot: FxSnapshot | null;
  queueNotice: string;
  showingFills: boolean;
  statistics: boolean;
  pendingCount: number;
  firstPending?: Instrument;
  hasImportedEntries: boolean;
  directoryMounted: boolean;
  scopeNotice?: ReactNode;
  sharedScope?: SharedScope;
  sharedScopeControl: ReactNode;
  sourceBar?: ReactNode;
  globalTools?: ReactNode;
  globalSearch?: ReactNode;
};

export type LibraryHeaderState = {
  browseState: TradeLibraryBrowseState;
  draftQuery: string | null;
  filterDrawerOpen: boolean | null;
  mobileFiltersOpen: boolean;
  effectiveAccount: string;
  effectiveAccounts: readonly string[];
  effectiveTradeNature: TradeLibraryBrowseState["tradeNature"];
  advancedOptions: AdvancedOptions;
  entries: TradeLibraryEntry[];
  sharedAccountOptions?: readonly { id: string; label: string }[];
  marketOptions: readonly FilterOption[];
};

export type LibraryHeaderActions = {
  advancedFilterTriggerRef: RefObject<HTMLButtonElement | null>;
  searchInput: RefObject<HTMLInputElement | null>;
  browseTabFocusMode: MutableRefObject<BrowseTab | null>;
  onUpdateBrowseState: (patch: Partial<TradeLibraryBrowseState>) => void;
  onUpdateSort: (sort: ReviewQueueSort) => void;
  onResetFilters: () => void;
  onApplyAdvancedFilters: (patch: Partial<TradeLibraryBrowseState>) => void;
  onRemoveAdvancedFilter: (kind: AdvancedFilterKind, value?: string) => void;
  onSetFilterDrawerOpen: (open: boolean | null) => void;
  onSetMobileFiltersOpen: (open: boolean) => void;
  onSetDraftQuery: (query: string | null) => void;
  onRequireFullData?: () => Promise<void>;
  onRunAfterDirectory: (action: () => void) => void;
  onSetQueueNotice: (notice: string) => void;
  onStartReview: () => void;
  onUpdateMode: (mode: BrowseTab) => void;
  onFxSnapshotChange: (snapshot: FxSnapshot | null) => void;
};

export type LibraryHeaderProps = {
  data: LibraryHeaderData;
  state: LibraryHeaderState;
  actions: LibraryHeaderActions;
};

export function LibraryHeader({ data, state, actions }: LibraryHeaderProps) {
  const previewId = useId();
  const order = data.effectiveSort === "newest" ? "最近成交在前"
    : data.effectiveSort === "oldest" ? "最早成交在前"
    : REVIEW_QUEUE_SORT_OPTIONS.find(option => option.value === data.effectiveSort)?.label;
  const { browseState, draftQuery, filterDrawerOpen, mobileFiltersOpen } = state;
  const { advancedFilterTriggerRef, searchInput, browseTabFocusMode: browseTabFocusModeRef } = actions;
  const {
    market,
    query,
    reviewStatus,
    sort,
    brokers,
    year,
    positionStatus,
    dataStatus,
    tag,
    closeDateFrom,
    closeDateTo,
    roomFilters,
  } = browseState;
  const accountLabels = new Map([
    ...state.advancedOptions.accounts.map((option) => [option.id, option.label] as const),
    ...(state.sharedAccountOptions ?? []).map((option) => [option.id, option.label] as const),
  ]);
  const allSharedAccountsSelected = Boolean(
    data.sharedScope &&
      state.sharedAccountOptions?.length &&
      state.effectiveAccounts.length === state.sharedAccountOptions.length &&
      state.sharedAccountOptions.every((option) => state.effectiveAccounts.includes(option.id)),
  );
  const displayedAccounts = allSharedAccountsSelected ? [] : state.effectiveAccounts;
  const advancedFilterCount = [
    ...brokers,
    ...displayedAccounts,
    year !== "all" ? year : "",
    positionStatus !== "all" ? positionStatus : "",
    dataStatus !== "all" ? dataStatus : "",
    tag !== "all" ? tag : "",
    closeDateFrom || closeDateTo || "",
    roomFilters ? "roomFilters" : "",
  ].filter(Boolean).length;
  const removeAdvancedFilter = (kind: AdvancedFilterKind, value?: string) =>
    actions.onRemoveAdvancedFilter(kind, value);
  const appliedFilterChips: AppliedFilterChip[] = [
    ...brokers.map((id) => ({
      key: `broker:${id}`,
      label: `来源平台：${state.advancedOptions.brokers.find((option) => option.id === id)?.label ?? formatBrokerLabel(id)}`,
      kind: "broker" as const,
      value: id,
    })),
    ...displayedAccounts.map((id) => ({
      key: `account:${id}`,
      label: `账户：${accountLabels.get(id) ?? id}`,
      kind: "account" as const,
      value: id,
    })),
    ...(year !== "all" ? [{ key: "year", label: `年份：${year}`, kind: "year" as const }] : []),
    ...(positionStatus !== "all"
      ? [
          {
            key: "positionStatus",
            label: `持仓状态：${positionStatus === "open" ? "持仓中" : "已平仓"}`,
            kind: "positionStatus" as const,
          },
        ]
      : []),
    ...(dataStatus !== "all"
      ? [
          {
            key: "dataStatus",
            label: `行情：${dataStatus === "complete" ? "完整" : "待补齐"}`,
            kind: "dataStatus" as const,
          },
        ]
      : []),
    ...(tag !== "all"
      ? [{ key: "tag", label: `标签：${reviewTagLabel(tag)}`, kind: "tag" as const, value: tag }]
      : []),
    ...(closeDateFrom || closeDateTo
      ? [
          {
            key: "closeDateRange",
            label: `平仓日期：${closeDateFrom ?? "不限"} 至 ${closeDateTo ?? "不限"}`,
            kind: "closeDateRange" as const,
          },
        ]
      : []),
    ...(roomFilters
      ? [{ key: "roomScope", label: inheritedRoomFilterLabel(roomFilters), kind: "roomScope" as const }]
      : []),
  ];
  const mobileFilterSummary = [
    market !== "all" ? (state.marketOptions.find((option) => option.value === market)?.label ?? market) : "",
    query.trim() ? `搜索：${query.trim()}` : "",
    reviewStatus !== "all" ? (reviewStatus === "pending" ? "待复盘" : "已复盘") : "",
  ].filter(Boolean);
  const mobileFilterCount = advancedFilterCount + mobileFilterSummary.length;
  const updateSearch = (value: string) => {
    const keepsDraftDuringUpgrade = Boolean(data.directoryMounted || actions.onRequireFullData);
    actions.onSetDraftQuery(keepsDraftDuringUpgrade ? value : null);
    actions.onUpdateBrowseState({ query: value });
  };
  const handleTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const currentIndex = tabs.indexOf(event.target as HTMLButtonElement);
    if (currentIndex < 0) return;
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? tabs.length - 1
          : (currentIndex + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    const nextMode = tabs[nextIndex]?.dataset.mode as BrowseTab | undefined;
    if (!nextMode) return;
    event.preventDefault();
    browseTabFocusModeRef.current = nextMode;
    actions.onUpdateMode(nextMode);
  };
  const advancedLabel = advancedFilterCount > 0 ? `高级筛选（${advancedFilterCount}）` : "高级筛选";
  const filterDrawer = filterDrawerOpen !== null && (
    <LibraryFilterDrawer
      value={{
        ...browseState,
        account: state.effectiveAccount,
        accounts: [...state.effectiveAccounts],
        tradeNature: state.effectiveTradeNature,
      }}
      entries={state.entries}
      options={state.advancedOptions}
      open={filterDrawerOpen}
      triggerRef={advancedFilterTriggerRef}
      onApply={actions.onApplyAdvancedFilters}
      onClose={() => actions.onSetFilterDrawerOpen(false)}
    />
  );
  const sharedBrowseControls = (
    <>
      <div
        className={`library-shared-browse-controls${mobileFiltersOpen ? " mobile-filters-open" : ""}`}
        aria-label="交易库常用筛选"
      >
        <button
          type="button"
          data-library-focus="mobile-filter"
          className="library-mobile-filter-toggle"
          aria-expanded={mobileFiltersOpen}
          onClick={() => actions.onSetMobileFiltersOpen(!mobileFiltersOpen)}
        >
          筛选{mobileFilterCount > 0 ? `（${mobileFilterCount}）` : ""}
        </button>
        {mobileFilterSummary.length > 0 && (
          <span className="library-mobile-filter-summary">{mobileFilterSummary.join(" · ")}</span>
        )}
        <label>
          <span>市场</span>
          <select
            aria-label="按市场筛选"
            value={market}
            onChange={(event) => actions.onUpdateBrowseState({ market: event.target.value })}
          >
            {state.marketOptions.map((option) => (
              <option value={option.value} key={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <div className="library-shared-search">
          <label>
            <span aria-live="polite">
              {draftQuery !== null && draftQuery !== query ? "搜索中 · 列表待更新" : "搜索"}
            </span>
            <input
              ref={searchInput}
              type="search"
              aria-label={state.browseState.mode === "stocks" ? "搜索股票" : "搜索复盘回合"}
              placeholder="名称或代码"
              value={draftQuery ?? query}
              onChange={(event) => updateSearch(event.target.value)}
            />
          </label>
          {(draftQuery ?? query) && (
            <button
              type="button"
              aria-label="清除交易库搜索"
              onClick={() => {
                updateSearch("");
                searchInput.current?.focus();
              }}
            >
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        <label>
          <span>复盘状态</span>
          <select
            aria-label="按复盘状态筛选"
            value={reviewStatus}
            onChange={(event) =>
              actions.onUpdateBrowseState({
                reviewStatus: event.target.value as TradeLibraryBrowseState["reviewStatus"],
              })
            }
          >
            <option value="all">全部回合</option>
            <option value="pending">待复盘</option>
            <option value="completed">已复盘</option>
          </select>
        </label>
        {!data.showingFills && (
          <label className="library-sort-control">
            <span>排序</span>
            <select
              aria-label="交易库排序"
              value={data.effectiveSort}
              onChange={(event) => actions.onUpdateSort(event.target.value as ReviewQueueSort)}
            >
              {REVIEW_QUEUE_SORT_OPTIONS.map((option) => (
                <option value={option.value} key={option.value}>
                  {option.value === "newest"
                    ? "最近成交在前"
                    : option.value === "oldest"
                      ? "最早成交在前"
                      : option.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          ref={advancedFilterTriggerRef}
          data-library-focus="advanced"
          className="secondary-action"
          aria-haspopup="dialog"
          aria-label={advancedLabel}
          aria-describedby={data.sharedScope?.nature === "live" ? "library-close-range" : undefined}
          aria-expanded={!!filterDrawerOpen}
          onClick={() => {
            if (filterDrawerOpen) {
              actions.onSetFilterDrawerOpen(false);
              return;
            }
            advancedFilterTriggerRef.current?.focus({ preventScroll: true });
            const show = () => {
              if (document.activeElement === advancedFilterTriggerRef.current) actions.onSetFilterDrawerOpen(true);
            };
            if (data.directoryMounted) actions.onRunAfterDirectory(show);
            else if (actions.onRequireFullData)
              void actions
                .onRequireFullData()
                .then(show)
                .catch(() => actions.onSetQueueNotice("读取完整交易失败，请重试。"));
            else actions.onSetFilterDrawerOpen(true);
          }}
        >
          {advancedLabel}
          {data.sharedScope?.nature === "live" && (
            <span id="library-close-range" className="library-close-range">
              {closeDateFrom || closeDateTo ? "平仓日期已筛选" : "平仓日期不限"}
            </span>
          )}
        </button>
        <button
          type="button"
          data-library-focus="reset"
          className="secondary-action"
          onClick={actions.onResetFilters}
        >
          重置筛选
        </button>
        {!data.statistics && (
          <button
            type="button"
            data-library-focus="start-review"
            aria-describedby={previewId}
            className="primary-action"
            onClick={actions.onStartReview}
            disabled={!data.pendingCount}
          >
            开始复盘{data.pendingCount > 0 ? `（${data.pendingCount}）` : ""}
          </button>
        )}
      </div>
      {!data.statistics && (
        <div className="library-start-review-preview" id={previewId} role="status">
          {data.firstPending
            ? <>待复盘 {data.pendingCount} 个回合 · 复盘队列 · {order} · 从 {instrumentPresentation(data.firstPending).primaryName}（{data.firstPending.symbol}）开始</>
            : "当前筛选没有待复盘回合"}
          {browseState.mode === "queue" && !data.showingFills && " · 只复盘勾选项，请点「加入本次复盘队列」"}
        </div>
      )}
      {filterDrawer}
      {allSharedAccountsSelected && (
        <p className="library-all-accounts-summary">
          全部
          {data.sharedScope?.nature === "live" ? "实盘" : data.sharedScope?.nature === "simulation" ? "模拟盘" : ""}
          账户
        </p>
      )}
      <AppliedFilterChips chips={appliedFilterChips} onRemove={removeAdvancedFilter} />
      {isLibraryPerformanceSort(sort) && !data.performanceSortAvailability.allowed && (
        <p role="status" className="review-queue-notice">
          绩效排序不可用：{data.performanceSortAvailability.reason ?? "请缩小范围"}。
        </p>
      )}
      {data.queueNotice && (
        <p role="status" className="review-queue-notice">
          {data.queueNotice}
        </p>
      )}
    </>
  );
  const fxSnapshotLabel =
    data.roomFxSnapshot === undefined
      ? data.fxSnapshot
        ? `ECB 快照 · ${data.fxSnapshot.rateDate}${data.fxSnapshot.cacheStatus === "cached" ? " · 缓存" : ""}`
        : "独立 ECB 快照不可用；原币金额仍可查看"
      : data.roomFxSnapshot
        ? `共享 ${data.roomFxSnapshot.source} 快照 · ${data.roomFxSnapshot.asOf}${data.roomFxSnapshot.status === "complete" ? "" : " · 不完整"}`
        : "共享汇率快照不可用；原币金额仍可查看";
  const fxSnapshotDescription =
    data.roomFxSnapshot === undefined
      ? "此处使用 ECB 参考汇率统一展示，不代表各成交日的历史绩效汇率。数据页的中行汇率用于当前估值参考，两者独立更新。"
      : "此处沿用交易室共享汇率快照统一展示；来源与时间来自中行数据页，不代表各成交日的历史绩效汇率。";
  const fxRatesStrip = (
    <div
      className="library-fx-strip"
      aria-label={`交易库${data.reportCurrency === "original" ? "原币金额" : `${data.reportCurrency}折算`}`}
    >
      <div>
        <strong>{data.reportCurrency === "original" ? "原币金额" : `统计参考折算 · ${data.reportCurrency}`}</strong>
        <span>
          {data.roomFxUpdating
            ? "正在更新共享汇率"
            : data.reportCurrency === "original"
              ? `当前范围按原币显示，不合并不同币种${data.roomFxSnapshot === undefined ? "" : ` · ${fxSnapshotLabel}`}`
              : fxSnapshotLabel}
        </span>
        {data.roomFxUpdateFailed && <span>更新失败{data.roomFxSnapshot ? "，沿用上次有效汇率" : ""}</span>}
        {data.missingConversion && !data.roomFxUpdating && <span>汇率未齐，暂按原币分组显示</span>}
      </div>
      <details>
        <summary>折算用途与快照</summary>
        <p>{fxSnapshotDescription}</p>
        {data.roomFxSnapshot === undefined && <FxRatesControl onSnapshotChange={actions.onFxSnapshotChange} />}
      </details>
    </div>
  );
  const summaryCurrency = data.missingConversion && !data.roomFxUpdating ? "original" : data.requestedCurrency;
  const performanceSummaryView = (
    <LibraryPerformanceSummaryView
      summary={data.performanceSummary}
      stockCount={data.stockCount}
      roundCount={data.roundCount}
      reviewedCount={data.reviewedCount}
      progressTotal={data.allStatusRoundCount}
      groupLabels={data.performanceGroupLabels}
      reportCurrency={summaryCurrency}
      pendingConversion={data.roomFxUpdating && data.missingConversion}
    />
  );
  const tabs = (
    <div className="module-tabs" role="tablist" aria-label="交易库浏览视图" onKeyDown={handleTabKeyDown}>
      {data.hasFillTab && (
        <button
          type="button"
          role="tab"
          data-mode="fills"
          aria-selected={data.activeTab === "fills"}
          onClick={() => actions.onUpdateMode("fills")}
        >
          列表
        </button>
      )}
      <button
        type="button"
        role="tab"
        data-mode="stocks"
        aria-selected={data.activeTab === "stocks"}
        onClick={() => actions.onUpdateMode("stocks")}
      >
        按标的浏览
      </button>
      <button
        type="button"
        role="tab"
        data-mode="queue"
        aria-selected={data.activeTab === "queue"}
        onClick={() => actions.onUpdateMode("queue")}
      >
        按回合浏览
      </button>
      {data.sharedScope?.nature === "live" && (
        <button
          type="button"
          role="tab"
          data-mode="statistics"
          aria-selected={data.activeTab === "statistics"}
          onClick={() => actions.onUpdateMode("statistics")}
        >
          统计
        </button>
      )}
    </div>
  );
  const scopeFields = (
    <div role="group" aria-label="共享范围">
      {data.sharedScopeControl}
    </div>
  );
  const header = (
    <div key="library-header" className="library-route-header" data-live-toolbar={data.liveToolbar || undefined}>
      <header role="banner" aria-label="交易库页面头部" className="library-route-title">
        <h1 tabIndex={-1}>交易库</h1>
      </header>
      <div
        className={data.liveToolbar ? "library-route-tabs room-control-bar" : "library-route-tabs"}
        data-content-rail
      >
        {data.liveToolbar && scopeFields}
        {tabs}
        {data.liveToolbar && data.globalSearch && <div className="room-search">{data.globalSearch}</div>}
        {data.liveToolbar && data.globalTools}
      </div>
      <div className="library-route-tools">
        {data.liveToolbar ? (
          data.sourceBar
        ) : (
          <div className="library-route-context">
            {data.sourceBar}
            <div className="library-route-status">
              <span>浏览已导入交易并开始复盘</span>
              <strong>
                {data.stockCount} 个标的 · {data.roundCount} 个回合
              </strong>
              {data.globalTools}
            </div>
          </div>
        )}
        {!data.liveToolbar && (
          <div className="library-route-scope">
            {scopeFields}
            {data.globalSearch}
          </div>
        )}
        {data.hasImportedEntries && sharedBrowseControls}
      </div>
    </div>
  );
  const showFxStrip = data.statistics || (data.hasImportedEntries && !data.showingFills);
  const showPerformanceSummary = data.hasImportedEntries && !data.statistics && !data.showingFills;
  return (
    <>
      {header}
      {data.scopeNotice}
      {showFxStrip && fxRatesStrip}
      {showPerformanceSummary && performanceSummaryView}
    </>
  );
}
