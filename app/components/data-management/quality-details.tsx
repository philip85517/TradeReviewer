"use client";

import { useLayoutEffect, useMemo, useRef, useState, type Ref, type ReactNode } from "react";

import { sharedScopeMatchesEntry, type SharedScope } from "../../lib/reviews/shared-scope";
import { buildTradingRoomRows, createDefaultRoomScope, type RoomScope, type TradingRoomMetadataInput } from "../../lib/reviews/trading-room-scope";
import { buildTradingRoomQuality, type TradingRoomQualityBuildOptions, type TradingRoomQualityModel } from "../../lib/reviews/trading-room-quality";
import { buildCurrentPortfolio } from "../../lib/reviews/trading-room-portfolio";
import type { TradingRoomQuote } from "../../lib/reviews/trading-room-holdings";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import styles from "./quality-details.module.css";
import { QualityPendingRows } from "./quality-pending-rows";

type QualityDimensionId = "transaction" | "holdings" | "historical" | "fx";

type QualityProgressEntry = { instrument: { id: string } };

export function qualityReadProgress(
  selected: readonly QualityProgressEntry[],
  hydratedIds: ReadonlySet<string>,
  marketStates: Readonly<Record<string, { dailyReadFailed?: boolean } | undefined>>,
): string | undefined {
  if (!selected.length) return undefined;
  const checked = selected.filter(entry => hydratedIds.has(entry.instrument.id));
  const failed = checked.filter(entry => marketStates[entry.instrument.id]?.dailyReadFailed).length;
  return `已检查 ${checked.length} / ${selected.length} 个标的${failed ? `（其中 ${failed} 个读取失败）` : ""}`;
}

export type QualityDetailsProps = {
  accountLabelsByEpisode?: ReadonlyMap<string, string>;
  model: TradingRoomQualityModel;
  headingRef?: Ref<HTMLHeadingElement>;
  description?: string;
  heldInstrumentCount?: number;
  excludedSymbols?: string[];
  ratePublicationDate?: string;
  onOpenDataManagement?: (model: TradingRoomQualityModel) => void;
  onRetryDataQuality?: (dimension: QualityDimensionId, ids: readonly string[]) => void | Promise<void>;
  onOpenDataCheck?: (
    dimension: QualityDimensionId,
    ids: readonly string[],
    episodeId?: string,
  ) => void;
};

type ScopedQualityProps = Pick<QualityDetailsProps, "accountLabelsByEpisode" | "onOpenDataManagement" | "onOpenDataCheck" | "onRetryDataQuality"> & {
  entries: readonly TradeLibraryEntry[];
  sharedScope: SharedScope;
  asOf: string;
  instrumentMetadata: TradingRoomMetadataInput;
  quotes: Readonly<Record<string, TradingRoomQuote | undefined>>;
  input: Omit<TradingRoomQualityBuildOptions, "rows" | "scope" | "holdings">;
  hydratedIds: ReadonlySet<string>;
  marketStates: Readonly<Record<string, { dailyReadFailed?: boolean } | undefined>>;
  accountState: "loading" | "error" | "ready";
  fxLoading: boolean;
  fxError: string | null;
  onReadAgain: (ids: string[]) => void;
};

// The container and heading are focus targets only for the duration of a
// retry. Ordinary clicks on their contents must not move focus to them.
function focusForRetry(element: HTMLDivElement | HTMLHeadingElement | null) {
  if (!element) return;
  element.tabIndex = -1;
  element.addEventListener("blur", () => element.removeAttribute("tabindex"), { once: true });
  element.focus({ preventScroll: true });
}

// Formal entry points don't mount the legacy dashboard. Use the shared scope
// directly, without inheriting a drill-down date or the last visited account.
export function ScopedQualityDetails({
  entries, sharedScope, asOf, instrumentMetadata, quotes, input, hydratedIds, marketStates,
  accountState, fxLoading, fxError, onReadAgain, ...actions
}: ScopedQualityProps) {
  const regionRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const selected = useMemo(() => entries.filter(entry => sharedScopeMatchesEntry(entry, sharedScope)), [entries, sharedScope]);
  const ready = selected.every(entry => hydratedIds.has(entry.instrument.id));
  const failed = selected.filter(entry => marketStates[entry.instrument.id]?.dailyReadFailed);
  const pending = accountState !== "ready" || !ready || fxLoading;
  const report = useMemo(() => {
    if (pending || !selected.length || sharedScope.nature === "unknown") return null;
    const scope: RoomScope = {
      ...createDefaultRoomScope(asOf),
      nature: sharedScope.nature, accountIds: sharedScope.accountIds, simulationRunId: sharedScope.simulationRunId,
      period: { preset: "all", startDate: "1900-01-01", endDate: asOf },
    };
    const fxSnapshot = input.fxSnapshot?.status === "complete" && sharedScope.reportCurrency !== "original" ? input.fxSnapshot : undefined;
    const targetCurrency = sharedScope.reportCurrency === "original" ? undefined : sharedScope.reportCurrency;
    const rows = buildTradingRoomRows(selected, { scope, instrumentMetadata });
    if (!rows.length) return null;
    const { holdings } = buildCurrentPortfolio(selected, {
      ...input, scope: { ...scope, period: { preset: "custom", startDate: asOf, endDate: asOf } },
      instrumentMetadata, quotesByInstrument: quotes, candlesByInstrument: input.marketDataCandles,
      asOf, staleAfterDays: 3, fxSnapshot, targetCurrency,
    });
    const fxState = fxError && input.fxState ? { ...input.fxState, error: fxError } : input.fxState;
    // The coverage denominators require both a known category and a known type.
    const excluded = rows.filter(row => row.assetCategory === "unknown" || row.assetType === "unknown");
    const excludedSymbols = new Map(excluded.map(({ row }) => {
      const { id, symbol } = row.item.episode.instrument;
      return [id, symbol];
    }));
    const quality = buildTradingRoomQuality({ ...input, scope, rows, holdings, fxState });
    return {
      heldInstrumentCount: new Set(holdings.rows.map(row => row.instrumentId)).size,
      excludedSymbols: [...excludedSymbols.values()],
      model: {
        ...quality,
        unknownAssetCount: excludedSymbols.size,
        unknownAssetEpisodeCount: excluded.length,
        ...(excluded.length && quality.status === "available" ? {
          status: "limited" as const, summary: "资产类型待核实",
        } : {}),
      },
    };
  }, [pending, selected, sharedScope, asOf, instrumentMetadata, input, quotes, fxError]);

  // Both render branches keep the same outer div. If the user has moved
  // elsewhere while waiting, leave the new focus and scroll position alone.
  useLayoutEffect(() => {
    if (pending || document.activeElement !== regionRef.current) return;
    if (retryRef.current) retryRef.current.focus({ preventScroll: true });
    else focusForRetry(headingRef.current);
  }, [pending]);

  const progress = qualityReadProgress(selected, hydratedIds, marketStates);
  const notice = accountState === "error" ? "账户范围恢复失败，请在页顶重试。"
    : accountState === "loading" ? "正在恢复账户范围…"
    : sharedScope.nature === "unknown" ? "交易性质尚未核实，请先核对账本性质。"
    : !selected.length ? "当前范围没有交易回合，请检查账户或切换账本。"
    : pending ? `正在读取当前范围的行情和汇率…${progress ? ` ${progress}` : ""}`
    : "截至 " + asOf + "，当前范围没有可检查的交易回合。";
  const reading = pending && accountState !== "error" && sharedScope.nature !== "unknown" && (accountState === "loading" || selected.length > 0);
  const reserveSpace = sharedScope.nature === "live"
    ? (report && failed.length ? styles.liveReportUnavailable : styles.liveReport)
    : undefined;
  if (!report) return <div ref={regionRef} className={[styles.panel, styles.waiting, reading && reserveSpace].filter(Boolean).join(" ")}>
    <h2>数据质量明细</h2>
    <p role={accountState === "error" ? "alert" : "status"}>{notice}</p>
    {reading && <QualityPendingRows />}
  </div>;
  const { model, heldInstrumentCount, excludedSymbols } = report;
  const unavailable = failed.length ? new Set(failed.map(entry => entry.instrument.id)) : null;
  return <div ref={regionRef} className={reserveSpace}>
    {unavailable && <div className={styles.readError} role="alert">
      <span>{unavailable.size} 个标的的本地行情读取失败，持仓与复盘覆盖暂未确认。</span>
      <button ref={retryRef} className={styles.action} onClick={event => {
        if (document.activeElement === event.currentTarget) focusForRetry(regionRef.current);
        onReadAgain([...unavailable]);
      }}>重新读取本地行情</button>
    </div>}
    {fxError && model.dimensions.some(d => d.id === "fx" && d.totalCount > 0) &&
      <p role="alert">汇率读取失败，以下仅展示已有数据。</p>}
    <QualityDetails {...actions} key={model.scopeKey} headingRef={headingRef}
      ratePublicationDate={(input.fxState?.publishedAt ?? input.fxSnapshot?.asOf)?.slice(0, 10)}
      heldInstrumentCount={heldInstrumentCount} excludedSymbols={excludedSymbols}
      description={"当前账本和账户 · 全部历史至 " + asOf + " · 仅统计已识别资产"}
      model={unavailable ? { ...model, summary: "部分结果不可用", status: "limited",
        dimensions: model.dimensions.filter(d => d.id !== "holdings" && d.id !== "historical") } : model}
    />
  </div>;
}

const statusLabel = {
  available: "可用",
  limited: "部分可用",
  "needs-check": "需检查",
} as const;

const asOfFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

function formatAsOf(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return value;
  return asOfFormatter.format(new Date(parsed));
}

function idsForIssue(dimension: QualityDetailsProps["model"]["dimensions"][number], issue: QualityDetailsProps["model"]["dimensions"][number]["issues"][number]): string[] {
  if (issue.instrumentId) return [issue.instrumentId];
  if (issue.episodeId) return [issue.episodeId];
  return [...dimension.affectedInstrumentIds];
}

function issueAccountLabel(
  issue: QualityDetailsProps["model"]["dimensions"][number]["issues"][number],
  accountLabelsByEpisode?: ReadonlyMap<string, string>,
): string | undefined {
  const canonical = issue.episodeId && accountLabelsByEpisode?.get(issue.episodeId);
  if (canonical) return canonical;
  return issue.accountSuffix ? `账户尾号${issue.accountSuffix}` : undefined;
}

function issueScopeLabel(
  issue: QualityDetailsProps["model"]["dimensions"][number]["issues"][number],
  accountLabel?: string,
): string | undefined {
  if (!accountLabel || !issue.instrumentId) return undefined;
  return `${issue.instrumentId} · ${accountLabel}`;
}

function issueActionName(
  dimension: QualityDetailsProps["model"]["dimensions"][number],
  issue: QualityDetailsProps["model"]["dimensions"][number]["issues"][number],
  scope?: string,
): string {
  let action: string;
  if (issue.action === "retry") action = `重试${dimension.label}`;
  else if (issue.action === "source-unsupported") action = "查看数据源";
  else if (issue.action === "supplement") action = dimension.id === "transaction" ? "补充交易数据" : `补充${dimension.label}`;
  else if (issue.action === "open-data-management") action = "打开数据管理";
  else action = `查看数据 ${issue.instrumentId ?? issue.label}`;
  const scopeSuffix = scope && issue.action === "open-data-check" && issue.instrumentId
    ? scope.replace(`${issue.instrumentId} · `, "")
    : scope;
  return scopeSuffix ? `${action} · ${scopeSuffix}` : action;
}

function hasIssueAction(
  dimension: QualityDetailsProps["model"]["dimensions"][number],
  action: string,
): boolean {
  return dimension.issues.some(issue => issue.action === action);
}

function denominatorUnit(dimension: QualityDetailsProps["model"]["dimensions"][number]): string {
  if (dimension.id === "transaction") return "已平仓回合";
  if (dimension.id === "holdings") return "未平仓回合";
  if (dimension.id === "fx") return "外币回合";
  return "标的";
}

function issueUnit(dimension: QualityDetailsProps["model"]["dimensions"][number]): string {
  return dimension.id === "historical" ? "标的" : "回合";
}

type IssueRange = { first: number; last: number };

/**
 * Return rows that are completely readable in the list's intersection with
 * the viewport.  A partially visible row is intentionally left out of the
 * label, so the next/previous controls will include it in the next group.
 */
function visibleIssueRange(node: HTMLUListElement): IssueRange | null {
  const rows = Array.from(node.children);
  if (!rows.length) return null;
  const listRect = node.getBoundingClientRect();
  const viewportHeight = typeof window === "undefined" ? Number.POSITIVE_INFINITY : window.innerHeight;
  const clipTop = Math.max(listRect.top, 0);
  const clipBottom = Math.min(listRect.bottom, viewportHeight);
  const full = rows.map((row, index) => {
    const rect = row.getBoundingClientRect();
    const hasSize = rect.height > 0 || row.getClientRects().length > 0;
    return hasSize && rect.top >= clipTop - 0.5 && rect.bottom <= clipBottom + 0.5 ? index : -1;
  }).filter(index => index >= 0);
  if (full.length) return { first: full[0], last: full[full.length - 1] };

  // A zero-sized DOM (for example during a test render) has no meaningful
  // viewport range.  Keep the indicator useful without pretending all rows
  // are visible; the native scrollport still owns actual Home/End behavior.
  const intersecting = rows.map((row, index) => {
    const rect = row.getBoundingClientRect();
    return rect.height > 0 && rect.bottom > clipTop && rect.top < clipBottom ? index : -1;
  }).filter(index => index >= 0);
  return intersecting.length ? { first: intersecting[0], last: intersecting[intersecting.length - 1] } : null;
}

function scrollIssueRow(node: HTMLUListElement, row: Element, align: "start" | "end") {
  const listRect = node.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  const viewportHeight = node.clientHeight || listRect.height;
  if (rowRect.height > 0 && viewportHeight > 0) {
    const rowTop = node.scrollTop + rowRect.top - listRect.top - node.clientTop;
    const target = align === "end"
      ? rowTop - Math.max(0, viewportHeight - rowRect.height)
      : rowTop;
    node.scrollTop = Math.max(0, target);
    return;
  }
  // Keep the fallback for test DOMs and browsers with an unusual layout
  // implementation.  `nearest` avoids moving the outer workspace more than
  // needed when the list itself is partially clipped.
  (row as HTMLElement).scrollIntoView?.({ block: align === "end" ? "end" : "start", inline: "nearest" });
}

function IssueList({ dimension, children }: { dimension: Dimension; children: ReactNode }) {
  const list = useRef<HTMLUListElement>(null);
  const previousButton = useRef<HTMLButtonElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const pendingBoundaryFocus = useRef<"previous" | "next" | null>(null);
  const total = dimension.issues.length;
  const [range, setRange] = useState<IssueRange | null>(null);
  useLayoutEffect(() => {
    const node = list.current;
    const detail = node?.closest("details");
    if (!node || !detail) return;
    let stopTracking: (() => void) | undefined;
    const stop = (resetRange = true) => {
      stopTracking?.();
      stopTracking = undefined;
      if (resetRange) setRange(null);
    };
    const start = () => {
      if (stopTracking || !detail.open) return;
      const syncRange = () => setRange(visibleIssueRange(node));
      syncRange();
      const rows = Array.from(node.children);
      const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(syncRange, {
        threshold: [0, 0.001, 1],
      });
      rows.forEach(row => observer?.observe(row));
      node.addEventListener("scroll", syncRange, { passive: true });
      window.addEventListener("scroll", syncRange, { passive: true });
      window.addEventListener("resize", syncRange);
      stopTracking = () => {
        observer?.disconnect();
        node.removeEventListener("scroll", syncRange);
        window.removeEventListener("scroll", syncRange);
        window.removeEventListener("resize", syncRange);
      };
    };
    const onToggle = () => {
      if (detail.open) start();
      else stop();
    };
    detail.addEventListener("toggle", onToggle);
    if (detail.open) start();
    return () => {
      detail.removeEventListener("toggle", onToggle);
      stop(false);
    };
  }, [dimension.issues]);

  // A native button which becomes disabled can lose focus. Only navigation
  // initiated by a button schedules recovery; ordinary range/scroll updates
  // never move focus.
  useLayoutEffect(() => {
    const target = pendingBoundaryFocus.current;
    if (!target) return;
    pendingBoundaryFocus.current = null;
    const button = target === "previous" ? previousButton.current : nextButton.current;
    if (!button || button.disabled) return;
    button.focus({ preventScroll: true });
  }, [range]);

  const count = `${total} 个${issueUnit(dimension)}`;
  const rangeLabel = range ? `当前所见 ${range.first + 1}–${range.last + 1} / ${count}` : `当前所见 — / ${count}`;
  const moveGroup = (direction: -1 | 1) => {
    const node = list.current;
    if (!node || !total) return;
    const current = visibleIssueRange(node) ?? range;
    if (!current) return;
    const targetIndex = direction > 0 ? current.last + 1 : current.first - 1;
    if (targetIndex < 0 || targetIndex >= total) return;
    const target = node.children[targetIndex];
    if (!target) return;
    node.scrollIntoView?.({ block: "nearest" });
    scrollIssueRow(node, target, direction > 0 ? "start" : "end");
    const nextRange = visibleIssueRange(node) ?? { first: targetIndex, last: targetIndex };
    if ((direction > 0 && nextRange.last >= total - 1) || (direction < 0 && nextRange.first === 0)) {
      pendingBoundaryFocus.current = direction > 0 ? "previous" : "next";
    }
    setRange(nextRange);
  };
  return (
    <>
      <div className={styles.issueHeading}>
        <span>待处理明细</span>
        <div className={styles.issueNavigation} aria-label={`${dimension.label}明细浏览`}>
          <span data-quality-range aria-live="polite">{rangeLabel}</span>
          <button ref={previousButton} type="button" className={styles.issueNavButton} aria-label={`上一组，${dimension.label}明细`}
            aria-controls={`quality-issues-${dimension.id}`} disabled={!range || range.first === 0} onClick={() => moveGroup(-1)}>上一组</button>
          <button ref={nextButton} type="button" className={styles.issueNavButton} aria-label={`下一组，${dimension.label}明细`}
            aria-controls={`quality-issues-${dimension.id}`} disabled={!range || range.last >= total - 1} onClick={() => moveGroup(1)}>下一组</button>
        </div>
      </div>
      <div className={styles.issueListHeader} aria-hidden="true">
        <span>对象</span><span>账户</span><span>原因 · 数据时点</span><span>操作</span>
      </div>
      <ul ref={list} id={`quality-issues-${dimension.id}`} className={styles.issues} data-quality-issue-list
        data-quality-dimension={dimension.id} tabIndex={0} aria-label={`待处理明细，${count}`}>
        {children}
      </ul>
    </>
  );
}

function countSummary(dimension: Dimension, stale: boolean): string {
  if (stale) return `已核实 ${dimension.availableCount} / ${dimension.totalCount} 个外币回合；全部沿用上次汇率估算`;
  return `已核实 ${dimension.availableCount} / ${dimension.totalCount} 个${denominatorUnit(dimension)}；待核实 ${dimension.affectedCount} 个`;
}

type Dimension = TradingRoomQualityModel["dimensions"][number];

function usesPreviousRates(dimension: Dimension): boolean {
  return dimension.id === "fx" && dimension.status === "limited" && dimension.totalCount > 0
    && dimension.availableCount === dimension.totalCount;
}

function impactLabel(dimension: Dimension, heldInstrumentCount?: number): string {
  if (!dimension.totalCount) return dimension.reason;
  if (dimension.id === "holdings" && heldInstrumentCount !== undefined) {
    return "涉及 " + heldInstrumentCount + " 个持仓标的。" +
      (dimension.affectedCount ? "暂不显示受影响回合的浮盈亏。" : "持仓浮盈亏可用。");
  }
  if (dimension.id === "transaction" && dimension.affectedCount) {
    return dimension.affectedCount + " 个已平仓回合的盈亏待核实。";
  }
  if (dimension.id === "historical" && dimension.affectedCount) {
    return "影响历史 K 线复盘，不影响已确认的交易盈亏。";
  }
  return dimension.impact;
}

function coverageLabel(dimension: Dimension): string {
  if (usesPreviousRates(dimension)) return "沿用旧汇率";
  const { status } = dimension;
  return status === "available" ? "成功覆盖" : status === "limited" ? "部分覆盖" : "待处理";
}

type RetryState = "running" | "failed";

function retryStatusMessage(state: RetryState): string {
  return state === "running" ? "重试进行中…" : "重试失败，请稍后再试";
}

export function QualityDetails({
  headingRef,
  model,
  accountLabelsByEpisode,
  heldInstrumentCount, excludedSymbols, ratePublicationDate,
  description = "按当前交易室范围说明统计与复盘受到的影响。",
  onOpenDataManagement,
  onRetryDataQuality,
  onOpenDataCheck,
}: QualityDetailsProps) {
  const [retryStates, setRetryStates] = useState<Record<string, RetryState>>({});

  const runRetry = async (key: string, dimension: QualityDimensionId, ids: readonly string[]) => {
    if (retryStates[key] === "running") return;
    setRetryStates(current => ({ ...current, [key]: "running" }));
    try {
      await onRetryDataQuality?.(dimension, ids);
      setRetryStates(current => {
        const next = { ...current };
        delete next[key];
        return next;
      });
    } catch {
      setRetryStates(current => ({ ...current, [key]: "failed" }));
    }
  };

  return (
    <section className={styles.panel} aria-label="数据质量明细" data-quality-panel>
      <header className={styles.heading}>
        <div>
          <h2 ref={headingRef}>数据质量明细</h2>
          <p>{description}</p>
          {model.unknownAssetCount > 0 && <p>{model.unknownAssetCount} 个标的的资产类型待核实，{model.unknownAssetEpisodeCount} 个回合未纳入统计。
            {excludedSymbols?.length ? "（" + excludedSymbols.slice(0, 4).join("、") + (excludedSymbols.length > 4 ? "等" : "") + "）" : null}</p>}
        </div>
        <span className={`${styles.status} ${styles[`status-${model.status}`]}`}>
          {model.summary}
        </span>
      </header>

      <div className={styles.dimensions}>
        <div className={styles.tableWrap}>
          <table className={styles.coverageTable}><caption className={styles.srOnly}>数据覆盖摘要</caption><thead><tr><th>检查项</th><th>覆盖</th><th>业务影响</th><th>数据时点</th><th>明细</th></tr></thead><tbody>
            {model.dimensions.map(dimension => {
              const stale = usesPreviousRates(dimension);
              const status = stale ? "沿用旧汇率" : statusLabel[dimension.status];
              const dimensionAction = dimension.action;
              const renderDimensionAction = dimensionAction !== "none" && !hasIssueAction(dimension, dimensionAction);
              return (
                <tr key={dimension.id} className={styles.dimensionRow} data-quality-dimension={dimension.id}>
                  <td colSpan={5} className={styles.dimensionCell}>
                    <details className={styles.inlineDetail} data-quality-detail={dimension.id} onToggle={event => {
                      const detail = event.currentTarget;
                      if (detail.open) detail.querySelector<HTMLElement>("[data-quality-issue-list]")?.scrollIntoView?.({ block: "nearest" });
                    }}>
                      <summary className={styles.dimensionSummary} aria-label={dimension.label + "详情，查看原因与受影响对象"}>
                        <span className={styles.summaryLabel}>{dimension.label}</span>
                        <span className={styles.summaryCoverage}>{dimension.totalCount ? <>
                          <span className={`${styles.status} ${styles[`status-${dimension.status}`]}`}>{coverageLabel(dimension)}</span>
                          <small>{dimension.availableCount} / {dimension.totalCount} 个{denominatorUnit(dimension)}</small>
                        </> : "不适用"}</span>
                        <span className={styles.summaryImpact}>{impactLabel(dimension, heldInstrumentCount)}</span>
                        <span className={styles.summaryAsOf}>{dimension.totalCount && dimension.asOf ? formatAsOf(dimension.asOf) : "—"}</span>
                        <span className={styles.summaryAction}>
                          <span className={styles.closedAction}>{dimension.totalCount ? "查看原因 ›" : "查看说明 ›"}</span>
                          <span className={styles.openAction}>收起 ↑</span>
                        </span>
                      </summary>
                      <div className={styles.detailContent}>
                        <div className={styles.dimensionHeading}>
                          <div>
                            <h3>{dimension.label}明细</h3>
                            <span className={`${styles.status} ${styles[`status-${dimension.status}`]}`}>{status}</span>
                          </div>
                          <strong>{countSummary(dimension, stale)}</strong>
                        </div>
                        {dimension.issues.length === 0 && <dl className={styles.meta}>
                          <div><dt>原因</dt><dd>{stale && ratePublicationDate ? "本次更新失败，沿用 " + ratePublicationDate + " 汇率" : dimension.reason}</dd></div>
                          {dimension.asOf && <div><dt>数据时点</dt><dd>{formatAsOf(dimension.asOf) ?? dimension.asOf}</dd></div>}
                        </dl>}

                        {renderDimensionAction && dimensionAction === "retry" && (
                          <div className={styles.retryControl}>
                            {(() => {
                              const retryState = retryStates[`dimension:${dimension.id}`];
                              return (
                                <>
                                  <button
                                    type="button"
                                    className={styles.action}
                                    disabled={retryState === "running"}
                                    onClick={() => { void runRetry(`dimension:${dimension.id}`, dimension.id as QualityDimensionId, dimension.retryableInstrumentIds); }}
                                  >
                                    {retryState === "running" ? `重试${dimension.label}（进行中）` : `重试${dimension.label}`}
                                  </button>
                                  {retryState && <span className={styles.retryFeedback} role={retryState === "failed" ? "alert" : "status"}>{retryStatusMessage(retryState)}</span>}
                                </>
                              );
                            })()}
                          </div>
                        )}
                        {renderDimensionAction && (dimensionAction === "open-data-management" || dimensionAction === "supplement" || dimensionAction === "source-unsupported") && (
                          <button type="button" className={styles.action} onClick={() => onOpenDataManagement?.(model)}>
                            {dimensionAction === "open-data-management" ? "打开数据管理" : dimensionAction === "supplement" ? dimension.id === "transaction" ? "补充交易数据" : `补充${dimension.label}` : "查看数据源"}
                          </button>
                        )}
                        {renderDimensionAction && dimensionAction === "open-data-check" && (
                          <button type="button" className={styles.action} onClick={() => onOpenDataCheck?.(dimension.id as QualityDimensionId, dimension.affectedInstrumentIds)}>
                            查看数据
                          </button>
                        )}

                        {dimension.issues.length > 0 && (
                          <IssueList dimension={dimension}>
                            {dimension.issues.map(issue => {
                              const issueIds = idsForIssue(dimension, issue);
                              const accountLabel = issueAccountLabel(issue, accountLabelsByEpisode);
                              const scopeLabel = issueScopeLabel(issue, accountLabel);
                              return (
                                <li key={issue.id} data-quality-row-key={issue.id}>
                                  <div className={styles.issueObject}>
                                    <strong>{issue.label}</strong>
                                    {issue.instrumentId && <span>{issue.instrumentId}</span>}
                                  </div>
                                  <div className={styles.issueAccount}>{accountLabel ? `账户 · ${accountLabel}` : "账户未标识"}</div>
                                  <div className={styles.issueEvidence}>
                                    <span>{issue.reason}</span>
                                    <small>{issue.at ? (formatAsOf(issue.at) ?? issue.at) : "未提供时点"}</small>
                                  </div>
                                  <div className={styles.issueActionCell}>
                                    {issue.action === "retry" && (
                                      <div className={styles.retryControl}>
                                        {(() => {
                                          const retryState = retryStates[`issue:${issue.id}`];
                                          const actionName = issueActionName(dimension, issue, scopeLabel);
                                          return (
                                            <>
                                              <button
                                                type="button"
                                                className={styles.issueAction}
                                                aria-label={retryState === "running" ? `${actionName}（进行中）` : actionName}
                                                disabled={retryState === "running"}
                                                onClick={() => { void runRetry(`issue:${issue.id}`, dimension.id as QualityDimensionId, issueIds); }}
                                              >
                                                {issueActionName(dimension, issue)}
                                              </button>
                                              {retryState && <span className={styles.retryFeedback} role={retryState === "failed" ? "alert" : "status"}>{retryStatusMessage(retryState)}</span>}
                                            </>
                                          );
                                        })()}
                                      </div>
                                    )}
                                    {(issue.action === "source-unsupported" || issue.action === "open-data-management" || issue.action === "supplement") && (
                                      <button type="button" className={styles.issueAction} aria-label={issueActionName(dimension, issue, scopeLabel)} onClick={() => {
                                        if (issue.instrumentId && onOpenDataCheck) onOpenDataCheck(dimension.id as QualityDimensionId, issueIds, issue.episodeId);
                                        else onOpenDataManagement?.(model);
                                      }}>
                                        {issueActionName(dimension, issue)}
                                      </button>
                                    )}
                                    {issue.action === "open-data-check" && (
                                      <button type="button" className={styles.issueAction} aria-label={issueActionName(dimension, issue, scopeLabel)} onClick={() => onOpenDataCheck?.(dimension.id as QualityDimensionId, issueIds, issue.episodeId)}>
                                        查看数据
                                      </button>
                                    )}
                                  </div>
                                </li>
                              );
                            })}
                          </IssueList>
                        )}
                      </div>
                    </details>
                  </td>
                </tr>
              );
            })}
            {model.unknownAssetEpisodeCount > 0 && (
              <tr className={styles.dimensionRow} data-quality-dimension="unknown-assets">
                <td colSpan={5} className={styles.dimensionCell}>
                  <details className={styles.inlineDetail} data-quality-detail="unknown-assets">
                    <summary className={styles.dimensionSummary} aria-label="未纳入统计详情，查看原因与受影响对象">
                      <span className={styles.summaryLabel}>未纳入统计</span>
                      <span className={styles.summaryCoverage}><span className={`${styles.status} ${styles["status-needs-check"]}`}>待核实</span><small>{model.unknownAssetEpisodeCount} 个回合</small></span>
                      <span className={styles.summaryImpact}>{model.unknownAssetCount} 个标的的资产类型待核实，不计入上述覆盖率。</span>
                      <span className={styles.summaryAsOf}>—</span>
                      <span className={styles.summaryAction}><span className={styles.closedAction}>查看说明 ›</span><span className={styles.openAction}>收起 ↑</span></span>
                    </summary>
                    <div className={styles.detailContent}>
                      <div className={styles.dimensionHeading}><div><h3>未纳入统计明细</h3><span className={`${styles.status} ${styles["status-needs-check"]}`}>待核实</span></div><strong>{model.unknownAssetEpisodeCount} 个交易回合未纳入四项覆盖率</strong></div>
                      <p className={styles.detailNote}>资产类型尚未核实，暂不判断交易盈亏、持仓估值、历史 K 线或汇率。{excludedSymbols?.length ? `涉及：${excludedSymbols.join("、")}` : ""}</p>
                    </div>
                  </details>
                </td>
              </tr>
            )}
          </tbody></table>
        </div>
      </div>
    </section>
  );
}
