"use client";

import { useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";

import { sharedScopeMatchesEntry, type SharedScope } from "../../lib/reviews/shared-scope";
import { buildTradingRoomModel, createDefaultRoomScope, type RoomScope, type TradingRoomMetadataInput } from "../../lib/reviews/trading-room-scope";
import { buildTradingRoomQuality, type TradingRoomQualityBuildOptions, type TradingRoomQualityModel } from "../../lib/reviews/trading-room-quality";
import { buildCurrentPortfolio } from "../../lib/reviews/trading-room-portfolio";
import type { TradingRoomQuote } from "../../lib/reviews/trading-room-holdings";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import styles from "./quality-details.module.css";
import { QualityPendingRows } from "./quality-pending-rows";

type QualityDimensionId = "transaction" | "holdings" | "historical" | "fx";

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
    const { rows } = buildTradingRoomModel(selected, { scope, instrumentMetadata, fxSnapshot, targetCurrency });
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

  const notice = accountState === "error" ? "账户范围恢复失败，请在页顶重试。"
    : accountState === "loading" ? "正在恢复账户范围…"
    : sharedScope.nature === "unknown" ? "交易性质尚未核实，请先核对账本性质。"
    : !selected.length ? "当前范围没有交易回合，请检查账户或切换账本。"
    : pending ? "正在读取当前范围的行情和汇率…"
    : "截至 " + asOf + "，当前范围没有可检查的交易回合。";
  const reading = pending && accountState !== "error" && sharedScope.nature !== "unknown" && (accountState === "loading" || selected.length > 0);
  const reserveSpace = sharedScope.nature === "live"
    ? (report && failed.length ? styles.liveReportUnavailable : styles.liveReport)
    : undefined;
  if (!report) return <div ref={regionRef} className={[styles.panel, styles.waiting, reading && reserveSpace].filter(Boolean).join(" ")}>
    <h2>数据质量明细</h2>
    <p role={accountState === "error" ? "alert" : "status"}>{notice}</p>
    {reading && <QualityPendingRows includeDetails={sharedScope.nature === "live"} />}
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

function formatAsOf(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(parsed));
}

function idsForIssue(dimension: QualityDetailsProps["model"]["dimensions"][number], issue: QualityDetailsProps["model"]["dimensions"][number]["issues"][number]): string[] {
  if (issue.instrumentId) return [issue.instrumentId];
  if (issue.episodeId) return [issue.episodeId];
  return [...dimension.affectedInstrumentIds];
}

function issueActionName(
  dimension: QualityDetailsProps["model"]["dimensions"][number],
  issue: QualityDetailsProps["model"]["dimensions"][number]["issues"][number],
): string {
  if (issue.action === "retry") return `重试${dimension.label}`;
  if (issue.action === "source-unsupported") return "查看数据源";
  if (issue.action === "supplement") return dimension.id === "transaction" ? "补充交易数据" : `补充${dimension.label}`;
  if (issue.action === "open-data-management") return "打开数据管理";
  const target = issue.instrumentId ?? issue.label;
  return `查看数据 ${target}`;
}

function hasIssueAction(
  dimension: QualityDetailsProps["model"]["dimensions"][number],
  action: string,
): boolean {
  return dimension.issues.some(issue => issue.action === action);
}

function denominatorUnit(dimension: QualityDetailsProps["model"]["dimensions"][number]): string {
  if (dimension.id === "holdings") return "未平仓回合";
  return dimension.id === "historical" ? "标的" : "回合";
}

type Dimension = TradingRoomQualityModel["dimensions"][number];

function usesPreviousRates(dimension: Dimension): boolean {
  return dimension.id === "fx" && dimension.status === "limited" && dimension.totalCount > 0
    && dimension.availableCount === dimension.totalCount;
}

function impactLabel(dimension: Dimension, heldInstrumentCount?: number): string {
  if (!dimension.totalCount) return dimension.reason;
  if (dimension.id === "holdings" && heldInstrumentCount !== undefined) {
    return dimension.totalCount + " 个未平仓回合涉及 " + heldInstrumentCount + " 个标的。" +
      (dimension.affectedCount ? "暂不显示受影响回合的浮盈亏。" : "持仓浮盈亏可用。");
  }
  if (dimension.id === "transaction" && dimension.affectedCount) {
    return dimension.affectedCount + " 个已平仓回合的盈亏待核实。缺少历史 K 线不影响其余回合的已确认盈亏。";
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
          <table className={styles.coverageTable}><caption className={styles.srOnly}>数据覆盖摘要</caption><thead><tr><th>检查项</th><th>覆盖</th><th>业务影响</th><th>数据时点</th><th>展开明细后操作</th></tr></thead><tbody>
            {model.dimensions.map(dimension => <tr key={dimension.id}>
              <th scope="row">{dimension.label}（摘要）</th>
              <td>{dimension.totalCount ? <>
                <span className={`${styles.status} ${styles[`status-${dimension.status}`]}`}>{coverageLabel(dimension)}</span>
                <small>{dimension.availableCount}/{dimension.totalCount} {denominatorUnit(dimension)}</small>
              </> : "不适用"}</td>
              <td>{impactLabel(dimension, heldInstrumentCount)}</td>
              <td>{dimension.totalCount && dimension.asOf ? formatAsOf(dimension.asOf) : "—"}</td>
              <td>{dimension.actionLabel || "无需处理"}</td>
            </tr>)}
          </tbody></table>
        </div>
        {model.dimensions.filter(dimension => dimension.totalCount > 0).map(dimension => {
          const stale = usesPreviousRates(dimension);
          const status = stale ? "沿用旧汇率" : statusLabel[dimension.status];
          const dimensionAction = dimension.action;
          const renderDimensionAction = dimensionAction !== "none" && !hasIssueAction(dimension, dimensionAction);
          return (
            <article className={styles.dimension} key={dimension.id} aria-label={dimension.label} data-quality-dimension={dimension.id}>
              <div className={styles.dimensionHeading}>
                <div>
                  <h3>{dimension.label}</h3>
                  <span className={`${styles.status} ${styles[`status-${dimension.status}`]}`}>{status}</span>
                </div>
                <strong>{stale ? dimension.totalCount + " 个外币回合使用上次汇率估算" :
                  <>已用 {dimension.availableCount} / {dimension.totalCount} 个{denominatorUnit(dimension)}；受影响 {dimension.affectedCount} 个</>}</strong>
              </div>
              <details className={styles.technical} data-quality-detail={dimension.id}><summary aria-label={dimension.label + "详情，查看原因与受影响对象"}>查看原因与受影响对象</summary>
              <dl className={styles.meta}>
                <div><dt>原因</dt><dd>{stale && ratePublicationDate ? "本次更新失败，沿用 " + ratePublicationDate + " 汇率" : dimension.reason}</dd></div>
                {dimension.asOf && <div><dt>数据时点</dt><dd>{formatAsOf(dimension.asOf) ?? dimension.asOf}</dd></div>}
              </dl>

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
                <ul className={styles.issues} data-quality-issue-list data-quality-dimension={dimension.id}>
                  {dimension.issues.map(issue => {
                    const issueIds = idsForIssue(dimension, issue);
                    const accountLabel = issue.episodeId && accountLabelsByEpisode?.get(issue.episodeId);
                    return (
                      <li key={issue.id} data-quality-row-key={issue.id}>
                        <div>
                          <strong>{issue.label}</strong>
                          {accountLabel && <span>账户 · {accountLabel}</span>}
                          <small>{issue.reason}{issue.at ? ` · ${formatAsOf(issue.at) ?? issue.at}` : ""}</small>
                        </div>
                        {issue.action === "retry" && (
                          <div className={styles.retryControl}>
                            {(() => {
                              const retryState = retryStates[`issue:${issue.id}`];
                              const actionName = issueActionName(dimension, issue);
                              return (
                                <>
                                  <button
                                    type="button"
                                    className={styles.issueAction}
                                    disabled={retryState === "running"}
                                    onClick={() => { void runRetry(`issue:${issue.id}`, dimension.id as QualityDimensionId, issueIds); }}
                                  >
                                    {retryState === "running" ? `${actionName}（进行中）` : actionName}
                                  </button>
                                  {retryState && <span className={styles.retryFeedback} role={retryState === "failed" ? "alert" : "status"}>{retryStatusMessage(retryState)}</span>}
                                </>
                              );
                            })()}
                          </div>
                        )}
                        {(issue.action === "source-unsupported" || issue.action === "open-data-management" || issue.action === "supplement") && (
                          <button type="button" className={styles.issueAction} onClick={() => {
                            if (issue.instrumentId && onOpenDataCheck) onOpenDataCheck(dimension.id as QualityDimensionId, issueIds, issue.episodeId);
                            else onOpenDataManagement?.(model);
                          }}>
                            {issueActionName(dimension, issue)}
                          </button>
                        )}
                        {issue.action === "open-data-check" && (
                          <button type="button" className={styles.issueAction} onClick={() => onOpenDataCheck?.(dimension.id as QualityDimensionId, issueIds, issue.episodeId)}>
                            {issueActionName(dimension, issue)}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}</details>
            </article>
          );
        })}
      </div>
    </section>
  );
}
