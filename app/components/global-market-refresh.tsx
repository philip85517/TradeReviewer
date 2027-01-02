"use client";

import { flushSync } from "react-dom";
import { useEffect, useLayoutEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  Check,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";

import {
  ARCHIVE_LABELS,
  isArchivedGap,
  type ArchivedGap,
} from "../lib/market/archived-gap";
import {
  summarizeGlobalMarketRefresh,
  type GlobalMarketRefreshFailureDetail,
  type GlobalMarketRefreshPartialDetail,
  type GlobalMarketRefreshUnfinishedDetail,
} from "../lib/market/refresh-summary";
import { formatBeijingDateTime } from "../lib/replay/format-time";
import type { MarketRecoveryActions } from "./workspace/market-refresh-recovery";
import { RecoveryPanel } from "./market-recovery-panel";
import styles from "./global-market-refresh.module.css";

export type GlobalMarketRefreshState = {
  duplicate?: boolean;
  recovering?: boolean;
  running: boolean;
  /** Recovery is reading durable state before a queue can start. */
  preparing?: boolean;
  total: number;
  /** Items whose refresh produced a usable result; partial results count. */
  completed: number;
  /** All queue items that have settled, including failures and cancellations. */
  processed?: number;
  partial: number;
  /** Items with no usable result, excluding partially usable instruments. */
  failed: number;
  /** Independent retryable item count; partial instruments may overlap it. */
  retryable?: number;
  /** Optional identity-level recovery set. Counts alone cannot establish overlap. */
  retryableInstrumentIds?: string[];
  /** Optional identity-level result set used to verify partial/retry overlap. */
  partialInstrumentIds?: string[];
  /** Per-interval evidence reconstructed from saved partially usable jobs. */
  partialDetails?: GlobalMarketRefreshPartialDetail[];
  /** Number of provider operations currently in flight. */
  active?: number;
  /** Number of items that were in the snapshot but did not start. */
  cancelled?: number;
  current?: string;
  /** New imports found while a snapshot was running. */
  newlyImported?: number;
  /** Per-instrument interval failures reconstructed from the durable jobs. */
  failureDetails?: GlobalMarketRefreshFailureDetail[];
  /** Inventory instruments whose saved job is missing or still unfinished. */
  unfinishedDetails?: GlobalMarketRefreshUnfinishedDetail[];
  unfinishedInstrumentIds?: string[];
  /** Indicates that the display was reconstructed from saved jobs after load. */
  restored?: boolean;
};

export const EMPTY_GLOBAL_MARKET_REFRESH: GlobalMarketRefreshState = {
  running: false,
  preparing: false,
  total: 0,
  completed: 0,
  processed: 0,
  partial: 0,
  failed: 0,
  active: 0,
  cancelled: 0,
  newlyImported: 0,
  failureDetails: [],
  partialDetails: [],
  unfinishedDetails: [],
  unfinishedInstrumentIds: [],
  restored: false,
};

export type GlobalMarketRefreshProps = {
  /** Count from the current inventory, while the state total is the snapshot. */
  instrumentCount: number;
  state?: GlobalMarketRefreshState;
  onRefresh: () => void;
  onCancel?: () => void;
  onRetryFailed?: () => void;
  onRecoverUnfinished?: () => void;
  disabled?: boolean;
  /** Transient, page-local queue state restored after switching data tabs. */
  transientState?: GlobalMarketRefreshTransientState;
  /**
   * Recovery actions supplied by the workspace controller.  The optional
   * shape is intentionally structural so the queue remains usable by older
   * embedding surfaces while the controller rolls out its recovery contract.
   */
  recovery?: MarketRecoveryActions;
};

export type GlobalMarketQueueTransientState = {
  query?: string;
  selectedInstrumentId?: string;
  rawOpen?: boolean;
  activeIndex?: number;
  scrollTop?: number;
  open?: boolean;
};

export type GlobalMarketRefreshTransientState = {
  retry?: GlobalMarketQueueTransientState;
  unfinished?: GlobalMarketQueueTransientState;
};

function progressLabel(
  state: GlobalMarketRefreshState,
  summary: ReturnType<typeof summarizeGlobalMarketRefresh>,
) {
  const processed = summary.processed;
  if (state.preparing) {
    return "正在读取已保存的行情更新任务状态…";
  }
  if (state.running) {
    if (state.current) return `正在更新：${state.current}`;
    return `正在更新 ${processed}/${state.total}`;
  }
  if (state.cancelled && state.cancelled > 0) {
    if (state.restored) {
      return `本次更新已取消（${state.cancelled} 个标的），已读取 ${processed}/${summary.total} 个标的`;
    }
    return `已取消，成功 ${state.completed}/${state.total}；已处理 ${processed}/${state.total}`;
  }
  if (state.restored) {
    return `已保存行情状态：已读取 ${processed}/${summary.total} 个标的`;
  }
  if (summary.total > 0 && summary.failed > 0) {
    return `已处理 ${processed}/${summary.total}，成功 ${summary.completed}/${summary.total}`;
  }
  if (summary.total > 0) {
    return `最近一次完成 ${summary.completed}/${summary.total}`;
  }
  return "尚未更新行情";
}

function intervalLabel(interval: GlobalMarketRefreshFailureDetail["intervals"][number]["interval"]) {
  if (interval === "overall") return "整体";
  if (interval === "1D") return "日线";
  if (interval === "1h") return "1 小时";
  return "15 分钟";
}

function requestedAtLabel(requestedAt: string) {
  if (!requestedAt || !Number.isFinite(Date.parse(requestedAt))) {
    return "时间未知";
  }
  return formatBeijingDateTime(requestedAt);
}

function coverageLabel(
  interval: GlobalMarketRefreshFailureDetail["intervals"][number],
) {
  if (!interval.coverageStart && !interval.coverageEnd) return undefined;
  return `${interval.coverageStart ?? "未知"} 至 ${interval.coverageEnd ?? "未知"}`;
}

const WIDE_RAW_THRESHOLD = 240;

function failureRawLength(detail: GlobalMarketRefreshFailureDetail) {
  return detail.intervals.reduce((length, interval) => (
    length + (coverageLabel(interval)?.length ?? 0) + interval.reason.length
  ), detail.instrumentId.length + detail.symbol.length);
}

function isWideFailureRaw(detail: GlobalMarketRefreshFailureDetail) {
  return failureRawLength(detail) >= WIDE_RAW_THRESHOLD;
}

function unfinishedRawLength(detail: GlobalMarketRefreshUnfinishedDetail) {
  return detail.instrumentId.length + detail.symbol.length + detail.reason.length;
}

function isWideUnfinishedRaw(detail: GlobalMarketRefreshUnfinishedDetail) {
  return unfinishedRawLength(detail) >= WIDE_RAW_THRESHOLD;
}

function statusLabel(status: GlobalMarketRefreshFailureDetail["intervals"][number]["status"]) {
  if (status === "source-rate-limited") return "行情源访问受限";
  if (status === "source-forbidden") return "行情源拒绝访问";
  if (status === "source-unavailable") return "行情源暂不可用";
  if (status === "invalid-response") return "行情格式异常";
  if (status === "storage-error") return "本地存储失败";
  if (status === "needs-provider") return "行情源待连接";
  if (status === "error") return "行情更新失败";
  if (status === "syncing") return "更新未完成";
  if (status === "latest-available") return "仅有最新行情";
  if (status === "stale") return "行情已过期";
  return "行情部分可用";
}

function uniqueInstrumentIds(ids: string[] | undefined) {
  if (!ids) return undefined;
  return [...new Set(ids)];
}

function completeInstrumentIds(ids: string[] | undefined, expected: number) {
  if (!ids) return expected === 0 ? [] : undefined;
  const unique = uniqueInstrumentIds(ids);
  if (!unique || unique.length !== ids.length || unique.length !== expected) return undefined;
  return unique;
}

function retryCoverageLabel(
  details: GlobalMarketRefreshFailureDetail[],
  retryable: number,
  retryableIds: string[] | undefined,
) {
  const detailIds = new Set(details.map(detail => detail.instrumentId));
  if (retryableIds) {
    const knownDetails = retryableIds.filter(id => detailIds.has(id)).length;
    const missing = retryableIds.length - knownDetails;
    if (missing > 0) {
      return `已收到 ${knownDetails}/${retryableIds.length} 条待重试明细；其余 ${missing} 条原文暂未提供。`;
    }
    return `已收到 ${knownDetails}/${retryableIds.length} 条待重试明细；待重试名单已按标的核对。`;
  }
  if (details.length === 0) {
    return `目前只有待重试数量（${retryable}），没有逐个标的名单；暂时无法确认两组有多少相同标的。`;
  }
  if (details.length < retryable) {
    return `已收到 ${detailIds.size}/${retryable} 条待重试明细；还有明细未提供，暂时无法确认两组有多少相同标的。`;
  }
  if (details.length > retryable) {
    return `明细（${detailIds.size}）多于待重试数量（${retryable}），暂不判断两组是否相同，请重新读取状态。`;
  }
  return `已收到 ${detailIds.size}/${retryable} 条待重试明细；没有完整名单，不能仅凭数量判断两组是否相同。`;
}

type InstrumentSetComparison = {
  overlap: number;
  retryOnly: string[];
  partialOnly: string[];
};

function compareInstrumentSets(
  retryableIds: string[] | undefined,
  partialIds: string[] | undefined,
): InstrumentSetComparison | undefined {
  if (!retryableIds || !partialIds) return undefined;
  const partialSet = new Set(partialIds);
  const retrySet = new Set(retryableIds);
  return {
    overlap: retryableIds.filter(id => partialSet.has(id)).length,
    retryOnly: retryableIds.filter(id => !partialSet.has(id)),
    partialOnly: partialIds.filter(id => !retrySet.has(id)),
  };
}

function overlapLabel(comparison: InstrumentSetComparison | undefined) {
  if (!comparison) {
    return "名单不全，暂时无法确认两组有多少相同标的。";
  }
  if (comparison.overlap === 0 && comparison.retryOnly.length === 0 && comparison.partialOnly.length === 0) {
    return "两组名单均为空，没有可比较的标的。";
  }
  if (comparison.retryOnly.length === 0 && comparison.partialOnly.length === 0) {
    return `两组中有 ${comparison.overlap} 个相同标的；没有各自独有标的。`;
  }
  return `两组中有 ${comparison.overlap} 个相同标的；待重试独有 ${comparison.retryOnly.length} 个，部分可用独有 ${comparison.partialOnly.length} 个。`;
}

function overlapDetails(
  comparison: InstrumentSetComparison | undefined,
  workspace: boolean,
  counts: {
    partial: number;
    retryable: number;
    partialDetails: GlobalMarketRefreshPartialDetail[];
  },
) {
  if (!comparison || (comparison.retryOnly.length === 0 && comparison.partialOnly.length === 0)) return null;
  const partialOnlyArchived = comparison.partialOnly.filter(instrumentId => isArchivedOnlyDetail(
    counts.partialDetails.find(item => item.instrumentId === instrumentId),
  ));
  const partialPeriods = [...new Set(comparison.partialOnly.flatMap(instrumentId => (
    counts.partialDetails.find(item => item.instrumentId === instrumentId)?.intervals.map(interval => intervalLabel(interval.interval)) ?? []
  )))].join("、") || "相关周期";
  const partialOnlyNote = partialOnlyArchived.length === comparison.partialOnly.length
    ? "这些缺口已归档，后续行情更新自动跳过，不进入重试队列。"
    : partialOnlyArchived.length > 0
      ? `其中已归档 ${partialOnlyArchived.length} 只，后续行情更新自动跳过，不进入重试队列。其余缺口可能不连续，待来源补齐后用“更新全部”重新检查。`
      : `这组的${partialPeriods}可能不连续，待来源补齐后用“更新全部”重新检查。`;
  return (
    <details className={styles.identityDetails}>
      <summary>{workspace ? "查看两组差异" : "查看各自独有标的（完整标识）"}</summary>
      <div className={styles.identityContent}>
        {comparison.retryOnly.length > 0 && (
          <div className={styles.identityGroup}>
            <strong>待重试独有（{comparison.retryOnly.length}）</strong>
            <ul className={styles.identityItems}>
              {comparison.retryOnly.map(instrumentId => (
                <li key={instrumentId}>
                  <strong>{instrumentId}</strong>
                  <span>只在待重试名单中；可执行重试，具体受影响周期与原因见待重试明细。</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {comparison.partialOnly.length > 0 && (
          <div className={styles.identityGroup}>
            <strong>部分可用独有（{comparison.partialOnly.length}）</strong>
            <p className={styles.identityNote}>
              共 {counts.partial} 只部分可用；本组 {comparison.partialOnly.length} 只不在待重试 {counts.retryable} 只范围。
              {partialOnlyNote}
            </p>
            <ul className={styles.identityItems}>
              {comparison.partialOnly.map(instrumentId => {
                const detail = counts.partialDetails.find(item => item.instrumentId === instrumentId);
                const evidence = detail?.intervals
                  .map(item => isArchivedGap(item.archive)
                    ? `${intervalLabel(item.interval)} · ${ARCHIVE_LABELS[item.archive.category]}（${item.archive.keys.length} 个缺口）`
                    : `${intervalLabel(item.interval)} · ${item.reason.replace(/^\s*[^：:]+[：:]\s*/, "")}`)
                  .join("；");
                return (
                  <li key={instrumentId}>
                    <strong>{instrumentId}</strong>
                    <span>
                      {evidence
                        ? evidence
                        : "周期缺口或原因未随保存状态返回"}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}

function failureSummary(detail: GlobalMarketRefreshFailureDetail) {
  const intervals = detail.intervals;
  if (intervals.length === 0) return "行情更新失败，原文可查";
  return (
    <>
      {intervals.length > 1 && <span className={styles.periodCount}>{intervals.length} 个周期受影响</span>}
      {intervals.map(item => (
        <span className={styles.periodStatus} key={item.interval}>
          {intervalLabel(item.interval)} · {statusLabel(item.status)}
        </span>
      ))}
    </>
  );
}

type ArchivedGapEntry = {
  instrumentId: string;
  symbol: string;
  market: string;
  interval: GlobalMarketRefreshPartialDetail["intervals"][number]["interval"];
  gap: ArchivedGap;
};

function archivedGapEntries(details: GlobalMarketRefreshPartialDetail[]): ArchivedGapEntry[] {
  return details.flatMap(({ instrumentId, symbol, market, intervals }) =>
    intervals.flatMap(({ interval, archive }) =>
      isArchivedGap(archive) ? [{ instrumentId, symbol, market, interval, gap: archive }] : [],
    ),
  );
}

function isArchivedOnlyDetail(detail: GlobalMarketRefreshPartialDetail | undefined) {
  return !!detail?.intervals.length && detail.intervals.every(item => isArchivedGap(item.archive));
}

function archivedKeySummary(gap: ArchivedGap, market: string) {
  const keys = [...gap.keys].sort();
  const first = keys[0];
  const last = keys[keys.length - 1];
  const daily = keys.every(key => /^\d{4}-\d{2}-\d{2}$/.test(key));
  if (daily) {
    const range = keys.length <= 5
      ? keys.join("、")
      : first === last ? first : `${first} 至 ${last}`;
    return `交易日 ${range}`;
  }
  const timeZone = market === "US" ? "America/New_York" : "UTC";
  const zoneLabel = market === "US" ? "美东时间" : "UTC";
  const display = (key: string) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(key));
    const value = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value ?? "";
    return `${value("year")}-${value("month")}-${value("day")} ${value("hour")}:${value("minute")} ${zoneLabel}`;
  };
  const range = first === last ? display(first) : `${display(first)} 至 ${display(last)}`;
  const dayFormatter = new Intl.DateTimeFormat("en-CA", { timeZone });
  const days = new Set(keys.map(key => dayFormatter.format(new Date(key)))).size;
  return `时段 ${range} · ${days} 天`;
}

function ArchivedGapDetails({ entries }: { entries: ArchivedGapEntry[] }) {
  if (entries.length === 0) return null;
  const symbols = new Set(entries.map(entry => entry.instrumentId));
  const keyCount = entries.reduce((count, entry) => count + entry.gap.keys.length, 0);
  const groups = Object.keys(ARCHIVE_LABELS).flatMap(category => {
    const group = entries.filter(entry => entry.gap.category === category);
    return group.length ? [{ category: category as keyof typeof ARCHIVE_LABELS, entries: group }] : [];
  });

  return (
    <details className={styles.archiveDetails} aria-label="已归档行情缺口">
      <summary>
        <span className={styles.taskName}>已归档 {symbols.size} 只 · {keyCount} 个缺口，更新时跳过</span>
        <span className={styles.entryAction}>
          <span className={styles.archiveOpenAction}>查看已归档缺口</span>
          <span className={styles.archiveCloseAction}>收起</span>
        </span>
      </summary>
      <p className={styles.archiveHint}>
        后续行情更新将跳过这些已归档缺口。同一标的出现的新缺口仍会正常检查。
      </p>
      <div className={styles.archiveGroups}>
        {groups.map(group => (
          <section key={group.category} className={styles.archiveGroup} aria-labelledby={`archive-${group.category}`}>
            <h4 id={`archive-${group.category}`}>{ARCHIVE_LABELS[group.category]} <small>（{group.entries.reduce((count, entry) => count + entry.gap.keys.length, 0)} 个缺口）</small></h4>
            <ul className={styles.archiveItems}>
              {group.entries.map(entry => (
                <li key={`${entry.instrumentId}:${entry.interval}:${entry.gap.reviewedAt}`}>
                  <div className={styles.archiveInstrument}>
                    <strong>{entry.symbol}</strong>
                    {entry.market && <span> · {entry.market}</span>}
                    {entry.instrumentId !== `${entry.market}:${entry.symbol}` && <small>{entry.instrumentId}</small>}
                  </div>
                  <div className={styles.archiveMeta}>
                    <span>{intervalLabel(entry.interval)}</span>
                    <span>{entry.gap.keys.length} 个缺口 · {archivedKeySummary(entry.gap, entry.market)}</span>
                  </div>
                  <p>{entry.gap.reason}</p>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </details>
  );
}

function AttemptTime({ value }: { value: string }) {
  const label = requestedAtLabel(value);
  const parts = /^(\d{4})年(\d{2})月(\d{2})日 (\d{2}:\d{2}:\d{2})$/.exec(label);
  if (!parts) return <>{label}</>;
  return (
    <time dateTime={value} title={`北京时间 ${label}`}>
      <span>{parts[1]}-{parts[2]}-{parts[3]}</span> <span>{parts[4]}</span>
    </time>
  );
}

// Only elide a year when both UTC endpoints share it. The verbatim
// alternative and clipboard always use the untouched response.
const utcPair = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z 至 \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z、?)/;

function FailureReason({ reason, compact }: { reason: string; compact: boolean }) {
  if (!compact) return <>{reason}</>;
  const chunks = reason.split(utcPair);
  return chunks.map((part, i) => {
    if (i % 2 === 0) return part;
    const [from, to] = part.split(" 至 ");
    const year = from.slice(0, 4);
    const shared = to.startsWith(year);
    const stamp = (value: string) => value.slice(shared ? 5 : 0, 23).replace("T", " ");
    const previous = chunks[i - 2];
    const showYear = shared && (!previous || !previous.startsWith(year) || !previous.split(" 至 ")[1].startsWith(year));
    return (
      <span key={i} className={styles.rangeGroup}>
        {showYear && <strong>{year} 年 · UTC</strong>}
        <span className={styles.utcPair} title={part}>
          <time dateTime={from}>{stamp(from)}</time> → <time dateTime={to.slice(0, 24)}>{stamp(to)}</time>
        </span>
      </span>
    );
  });
}

function CopyRaw({ text }: { text: string }) {
  const [message, setMessage] = useState("");
  return (
    <div className={styles.copyControl}>
      <button type="button" className={styles.copyRawButton} onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setMessage("已复制");
        } catch {
          setMessage("复制失败，请手动选择原文");
        }
      }}>复制完整原文</button>
      <span role="status">{message}</span>
    </div>
  );
}

function FailureRawDetails({
  detail,
  open,
}: {
  detail: GlobalMarketRefreshFailureDetail;
  open?: boolean;
}) {
  const [verbatim, setVerbatim] = useState(false);
  const region = useRef<HTMLDivElement>(null);
  const [hasMore, setHasMore] = useState(false);
  useLayoutEffect(() => {
    const node = region.current;
    if (!node) return;
    const update = () => setHasMore(node.scrollTop + node.clientHeight < node.scrollHeight - 1);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(node);
    node.addEventListener("scroll", update);
    update();
    return () => {
      node.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [verbatim, detail]);
  const canFormat = detail.intervals.some(interval => utcPair.test(interval.reason));
  const text = [
    `${detail.symbol} · ${detail.instrumentId}`,
    ...detail.intervals.map(interval => {
      const coverage = coverageLabel(interval);
      return `${intervalLabel(interval.interval)}${coverage ? ` · ${coverage}` : ""} · ${statusLabel(interval.status)}：${interval.reason}`;
    }),
  ].join("\n");
  return (
    <details
      className={styles.rawDetails}
      data-raw-queue="retry"
      data-wide={isWideFailureRaw(detail) ? "true" : undefined}
      open={open}
    >
      <summary>查看 {detail.symbol} 的完整原文{hasMore && <span className={styles.scrollHint}>下滚查看更多 ↓</span>}</summary>
      <div className={styles.evidenceTools}>
        <strong>{detail.instrumentId}</strong>
        {canFormat ? (
          <button type="button" className={styles.copyRawButton} onClick={() => setVerbatim(value => !value)}>
            {verbatim ? "按区间读" : "逐字原文"}
          </button>
        ) : detail.intervals.some(interval => /T[\d:.]+Z/.test(interval.reason)) && <span>原文时间 UTC</span>}
        <CopyRaw text={text} />
      </div>
      <div ref={region} key={String(verbatim)} className={styles.rawContent} tabIndex={0} role="region" aria-label={`${detail.instrumentId} 原文，可滚动`}>
        {detail.intervals.map(interval => (
          <section key={interval.interval} className={styles.intervalRecord}>
            <strong>{intervalLabel(interval.interval)} · {statusLabel(interval.status)}</strong>
            <div><FailureReason reason={interval.reason} compact={!verbatim && canFormat} /></div>
            {coverageLabel(interval) && (
              <div className={styles.coverage}>覆盖范围 {coverageLabel(interval)}</div>
            )}
          </section>
        ))}
      </div>
    </details>
  );
}

function unfinishedStatusLabel(detail: GlobalMarketRefreshUnfinishedDetail) {
  if (detail.attemptedWithoutSave && detail.dailySaved === true) {
    return "日线已保存，更新状态未确认";
  }
  if (detail.cancellationNotSaved) return "取消状态未保存";
  if (detail.attemptedWithoutSave) {
    return "更新结果未保存";
  }
  const status = detail.status;
  return status === "syncing" ? "上次未结束，可重新尝试" : "尚未开始";
}

function unfinishedPersistenceLabel(detail: GlobalMarketRefreshUnfinishedDetail) {
  if (!detail.attemptedWithoutSave || detail.dailySaved === true) return undefined;
  return "保存对象：更新状态未保存；日线明细未核实";
}

function unfinishedNextStepLabel(detail: GlobalMarketRefreshUnfinishedDetail) {
  if (detail.attemptedWithoutSave || detail.cancellationNotSaved) return "可恢复未完成";
  return "可恢复未完成行情";
}

function unfinishedAttemptLabel(detail: GlobalMarketRefreshUnfinishedDetail) {
  const label = detail.attemptedWithoutSave ? "最近尝试" : "历史尝试";
  return detail.requestedAt ? `${label}：${requestedAtLabel(detail.requestedAt)}` : `${label}：无记录`;
}

function UnfinishedRawDetails({
  detail,
  open,
}: {
  detail: GlobalMarketRefreshUnfinishedDetail;
  open?: boolean;
}) {
  const text = [
    `${detail.symbol} · ${detail.instrumentId}`,
    unfinishedStatusLabel(detail),
    unfinishedAttemptLabel(detail),
    detail.reason,
  ].join("\n");
  return (
    <details
      className={styles.rawDetails}
      data-raw-queue="unfinished"
      data-wide={isWideUnfinishedRaw(detail) ? "true" : undefined}
      open={open}
    >
      <summary>查看 {detail.symbol} 的完整原文</summary>
      <div className={styles.rawContent}>
        <section className={styles.rawInstrument}>
          <strong>{detail.symbol} · {detail.instrumentId}</strong>
          <CopyRaw text={text} />
          <p><span>{unfinishedStatusLabel(detail)}</span><span>{unfinishedAttemptLabel(detail)}</span></p>
          <p><span>原文</span><span>{detail.reason}</span></p>
        </section>
      </div>
    </details>
  );
}

function useQueueFilter<T extends { symbol: string; instrumentId: string }>(details: T[], initialQuery = "") {
  const [value, setQuery] = useState(initialQuery);
  const query = details.length > 2 ? value : "";
  const term = query.trim().toLowerCase();
  const visibleDetails = term
    ? details.filter(item => `${item.symbol} ${item.instrumentId}`.toLowerCase().includes(term))
    : details;
  // Preserve substring matches while making a full ID usable even when it prefixes another ID.
  const selectedDetail = !term ? [] : visibleDetails.length === 1
    ? visibleDetails
    : visibleDetails.filter(item => item.instrumentId.toLowerCase() === term);
  return { query, setQuery, visibleDetails, selectedDetail };
}

function useQueueListSelection<T extends { instrumentId: string }>(
  visibleDetails: T[],
  querySelected: T[],
  initialState?: GlobalMarketQueueTransientState,
) {
  const [selectedInstrumentId, setSelectedInstrumentId] = useState<string | null>(() => (
    initialState?.selectedInstrumentId && visibleDetails.some(item => item.instrumentId === initialState.selectedInstrumentId)
      ? initialState.selectedInstrumentId
      : null
  ));
  const [requestedIndex, setActiveIndex] = useState(() => {
    if (initialState?.activeIndex !== undefined) return Math.max(0, initialState.activeIndex);
    if (initialState?.selectedInstrumentId) {
      const index = visibleDetails.findIndex(item => item.instrumentId === initialState.selectedInstrumentId);
      if (index >= 0) return index;
    }
    return 0;
  });
  const activeIndex = Math.min(requestedIndex, Math.max(0, visibleDetails.length - 1));
  const [selectionVersion, setSelectionVersion] = useState(0);
  const [rawDismissed, setRawDismissed] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const selectedByRow = selectedInstrumentId
    ? visibleDetails.find(item => item.instrumentId === selectedInstrumentId)
    : undefined;
  const selected = selectedByRow ?? querySelected[0];

  const evidenceRequested = useRef(false);
  useLayoutEffect(() => {
    if (!evidenceRequested.current || !selected) return;
    evidenceRequested.current = false;
    const source = listRef.current?.closest("[data-queue]")?.querySelector<HTMLDetailsElement>("[data-raw-queue]");
    if (!source) return;
    source.open = true;
    source.scrollTop = 0;
    source.querySelector("summary")?.focus({ preventScroll: true });
    source.closest("[data-queue]")?.scrollIntoView?.({ block: "nearest" });
  }, [selectionVersion, selected]);

  const initialScroll = useRef(initialState?.scrollTop);
  useLayoutEffect(() => {
    if (initialScroll.current !== undefined && listRef.current) {
      listRef.current.scrollTop = initialScroll.current;
      initialScroll.current = undefined;
    }
  }, []);

  useEffect(() => {
    const item = visibleDetails[activeIndex];
    if (!item) return;
    const list = listRef.current;
    if (!list || document.activeElement !== list) return;
    const element = list.querySelector<HTMLElement>(`[data-queue-index="${activeIndex}"]`);
    if (!element) return;
    const top = element.offsetTop;
    const bottom = top + element.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [activeIndex, visibleDetails]);

  const selectDetail = (instrumentId: string) => {
    const nextIndex = visibleDetails.findIndex(item => item.instrumentId === instrumentId);
    if (nextIndex >= 0) setActiveIndex(nextIndex);
    setSelectedInstrumentId(instrumentId);
    setRawDismissed(false);
    setSelectionVersion(version => version + 1);
  };

  const clearSelection = () => {
    setSelectedInstrumentId(null);
    setActiveIndex(0);
  };

  const handleListKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (visibleDetails.length === 0) return;
    const page = Math.max(1, Math.floor((listRef.current?.clientHeight ?? 240) / 48));
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault();
      setActiveIndex(Math.min(activeIndex + 1, visibleDetails.length - 1));
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      setActiveIndex(Math.max(activeIndex - 1, 0));
    } else if (event.key === "PageDown") {
      event.preventDefault();
      setActiveIndex(Math.min(activeIndex + page, visibleDetails.length - 1));
    } else if (event.key === "PageUp") {
      event.preventDefault();
      setActiveIndex(Math.max(activeIndex - page, 0));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(visibleDetails.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      evidenceRequested.current = true;
      selectDetail(visibleDetails[activeIndex].instrumentId);
    } else if (event.key === "Escape") {
      event.preventDefault();
      // Esc closes only the evidence disclosure. Keep the selected row and
      // list focus so the next action returns to the exact same instrument.
      setRawDismissed(true);
      listRef.current?.focus({ preventScroll: true });
    }
  };

  return {
    listRef,
    activeIndex,
    selected,
    rawOpen: Boolean(selectedByRow) && !rawDismissed && (selectionVersion > 0 || initialState?.rawOpen !== false),
    selectionVersion,
    selectDetail,
    clearSelection,
    handleListKeyDown,
  };
}

function QueueFilter({
  queueLabel, detailCount, actionCount, visible, query, onQueryChange, readOnly,
}: {
  queueLabel: "待重试" | "未完成";
  readOnly?: boolean;
  detailCount: number;
  actionCount: number;
  visible: number;
  query: string;
  onQueryChange: (query: string) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  if (detailCount <= 2) return null;

  return (
    <div className={styles.queueFilter} data-filtered={!!query}>
      <label htmlFor={id}>按代码查找</label>
      <input
        id={id}
        ref={input}
        type="search"
        value={query}
        onChange={event => onQueryChange(event.target.value)}
        placeholder="输入股票代码"
        aria-label={`按代码查找${queueLabel}明细`}
        aria-describedby={`${id}-count`}
      />
      <button
        type="button"
        onClick={() => {
          onQueryChange("");
          input.current?.focus();
        }}
        disabled={!query}
        aria-label={`清空${queueLabel}明细筛选`}
      >
        清空
      </button>
      <small id={`${id}-count`} aria-live="polite">
        {query ? `显示 ${visible} 项。` : "仅筛选明细展示。"}{readOnly ? "仅供查阅，尚未启动重试。" : queueLabel === "待重试" ? `重试按钮范围仍为全部 ${actionCount} 个标的。` : "恢复范围以重新读取后核对的名单为准。"}
      </small>
    </div>
  );
}

function UnfinishedDetails({
  workspace,
  groupName,
  purpose,
  details,
  unfinished,
  transientState,
}: {
  workspace?: boolean;
  unfinished: number;
  groupName?: string;
  purpose?: string;
  details: GlobalMarketRefreshUnfinishedDetail[];
  transientState?: GlobalMarketQueueTransientState;
}) {
  const { query, setQuery, visibleDetails, selectedDetail } = useQueueFilter(details, transientState?.query);
  const {
    listRef, activeIndex, selected, rawOpen, selectionVersion, selectDetail, clearSelection, handleListKeyDown,
  } = useQueueListSelection(visibleDetails, selectedDetail, transientState);
  const [open, setOpen] = useState(transientState?.open ?? false);
  const changeQuery = (next: string) => {
    setQuery(next);
    clearSelection();
  };
  if (details.length === 0) return null;
  const dailySavedDetails = details.filter(item => item.attemptedWithoutSave && item.dailySaved === true);
  const attemptedWithoutDailyEvidence = details.filter(item => item.attemptedWithoutSave && item.dailySaved !== true);
  const dailySavedNotice = dailySavedDetails.length === 1
    ? `${dailySavedDetails[0].symbol} 日线已保存，更新状态未确认`
    : `${dailySavedDetails.length} 个标的日线已保存，更新状态未确认`;
  const attemptedWithoutDailyEvidenceNotice = attemptedWithoutDailyEvidence.length === 1
    ? `${attemptedWithoutDailyEvidence[0].symbol} 更新结果未保存`
    : `${attemptedWithoutDailyEvidence.length} 个标的更新结果未保存`;
  const notices = [
    dailySavedDetails.length > 0 && dailySavedNotice,
    details.some(item => item.cancellationNotSaved) && "取消状态未保存",
    attemptedWithoutDailyEvidence.length > 0 && attemptedWithoutDailyEvidenceNotice,
  ].filter(Boolean);
  const hasRecoveryAlert = notices.length > 0;
  return (
    <details
      onKeyDown={event => {
        if (event.key === "Escape" && (event.target as HTMLElement).closest("[data-raw-queue]")) {
          event.preventDefault();
          (event.target as HTMLElement).closest("details")?.removeAttribute("open");
          listRef.current?.focus();
        }
      }}
      name={groupName}
      data-queue="unfinished"
      className={styles.unfinishedDetails}
      aria-label="未完成行情明细"
      data-alert={hasRecoveryAlert ? "true" : undefined}
      open={open}
      onToggle={event => setOpen(event.currentTarget.open)}
    >
      <summary>
        {workspace ? <span className={styles.taskName}>未完成 <b>{unfinished}</b> 只</span> : <span>查看未完成明细（{unfinished} 个标的）</span>}
        {!notices.length && <span className={styles.queuePurpose}>{purpose ?? "查看上次尝试，恢复前需重新核对名单"}</span>}
        {notices.length > 0 && <strong> · {notices.join("；")}{!workspace && "；可恢复未完成"}</strong>}
        <span className={styles.entryAction}>{open ? "收起名单" : "查看记录"}</span>
      </summary>
      <QueueFilter
        queueLabel="未完成"
        detailCount={details.length}
        actionCount={unfinished}
        visible={visibleDetails.length}
        query={query}
        onQueryChange={changeQuery}
      />
      {details.length > 2 && visibleDetails.length > 0 && (
        <div className={styles.retryHeader}>
          <div><span>标的与市场</span><span>尝试时间（北京）</span><span>任务状态</span></div>
          <small>{selected ? `${visibleDetails.indexOf(selected) + 1}/${visibleDetails.length}　` : ""}↑↓ 选行　End 末行　Enter 原文　Esc 返回</small>
        </div>
      )}
      <div className={styles.queueResults}>
        <ul
          className={styles.unfinishedList}
          ref={listRef}
          data-queue-prefix="unfinished"
          role={details.length > 2 ? "listbox" : undefined}
          aria-label={details.length > 2 ? "未完成明细列表；用鼠标点选或方向键选择，再按 Enter 查看原文" : undefined}
          tabIndex={details.length > 2 ? 0 : undefined}
          aria-activedescendant={details.length > 2 && visibleDetails[activeIndex]
            ? `unfinished-detail-${visibleDetails[activeIndex].instrumentId}`
            : undefined}
          onKeyDown={details.length > 2 ? handleListKeyDown : undefined}
        >
          {visibleDetails.map((detail, index) => (
            <li
              key={detail.instrumentId}
              id={`unfinished-detail-${detail.instrumentId}`}
              data-queue-index={index}
              className={styles.unfinishedItem}
              role={details.length > 2 ? "option" : undefined}
              aria-selected={details.length > 2
                ? selected?.instrumentId === detail.instrumentId
                : undefined}
              data-active={details.length > 2 && visibleDetails[activeIndex]?.instrumentId === detail.instrumentId}
              title={details.length > 2 ? "点击查看该标的原文；也可聚焦列表后用方向键选择" : undefined}
              onClick={details.length > 2 ? () => selectDetail(detail.instrumentId) : undefined}
            >
              <span>
                <strong>{detail.symbol}</strong>
                {detail.market && <span className={styles.marketName}> · {detail.market}</span>}
              </span>
              <span>{unfinishedStatusLabel(detail)}</span>
              <small className={styles.attempt}>
                {details.length > 2 ? (
                  <>
                    <span className={styles.attemptLabel}>{detail.attemptedWithoutSave ? "最近尝试" : "历史尝试"} </span>
                    {detail.requestedAt ? <AttemptTime value={detail.requestedAt} /> : "无记录"}
                  </>
                ) : unfinishedAttemptLabel(detail)}
              </small>
              <small className={styles.instrumentId}>{detail.instrumentId}</small>
              {unfinishedPersistenceLabel(detail) && (
                <small className={styles.persistenceNote}>{unfinishedPersistenceLabel(detail)}</small>
              )}
              {(detail.attemptedWithoutSave || detail.cancellationNotSaved) && (
                <small className={styles.nextStepNote}>{unfinishedNextStepLabel(detail)}</small>
              )}
              {details.length <= 2 && <small>{detail.reason}</small>}
            </li>
          ))}
        </ul>
        {query && visibleDetails.length === 0 && (
          <p className={styles.queueEmpty}>没有匹配的未完成明细。清空筛选可查看全部。</p>
        )}
        {details.length > 2 && selected && (
          <UnfinishedRawDetails
            key={`${selected.instrumentId}:${selectionVersion}`}
            detail={selected}
            open={rawOpen || Boolean(query && selectedDetail.length === 1)}
          />
        )}
        {details.length > 2 && !selected && visibleDetails.length > 0 && (
            <p className={styles.rawHint}>
              选择一行查看尝试记录。重名时可搜索完整标识。
            </p>
        )}
      </div>
    </details>
  );
}

function RetryDetails({
  workspace,
  readOnly,
  onExpand,
  groupName,
  onFilter,
  purpose,
  details,
  retryable,
  retryableIds,
  transientState,
}: {
  workspace?: boolean;
  groupName?: string;
  details: GlobalMarketRefreshFailureDetail[];
  readOnly?: boolean;
  onExpand?: (expanded: boolean) => void;
  onFilter?: (filtered: boolean) => void;
  purpose?: string;
  retryable: number;
  retryableIds?: string[];
  transientState?: GlobalMarketQueueTransientState;
}) {
  const { query, setQuery, visibleDetails, selectedDetail } = useQueueFilter(details, transientState?.query);
  const {
    listRef, activeIndex, selected, rawOpen, selectionVersion, selectDetail, clearSelection, handleListKeyDown,
  } = useQueueListSelection(visibleDetails, selectedDetail, transientState);
  const [open, setOpen] = useState(transientState?.open ?? false);
  const changeQuery = (next: string) => {
    onFilter?.(Boolean(next.trim()));
    setQuery(next);
    clearSelection();
  };
  return (
    <details
      onKeyDown={event => {
        if (event.key === "Escape" && (event.target as HTMLElement).closest("[data-raw-queue]")) {
          event.preventDefault();
          (event.target as HTMLElement).closest("details")?.removeAttribute("open");
          listRef.current?.focus();
        }
      }}
      name={groupName}
      data-queue="retry"
      className={styles.retryDetails}
      aria-label="待重试行情明细"
      open={open}
      onToggle={event => {
        setOpen(event.currentTarget.open);
        onExpand?.(event.currentTarget.open);
      }}

    >
      <summary>
        {workspace ? <span className={styles.taskName}>待重试 <b>{retryable}</b> 只</span> : <span>查看待重试明细（{retryable} 个标的）</span>}
        <span className={styles.queuePurpose}>{purpose ?? "按标的查看受影响的周期和错误原文"}</span>
        <span className={styles.entryAction}>{open ? "收起名单" : "查看重试明细"}</span>
      </summary>
      {details.length === 0 ? (
        <p className={styles.retryHint}>同步状态写入后可查看待重试明细。</p>
      ) : (
        <>
          <QueueFilter
            queueLabel="待重试"
            readOnly={readOnly}
            detailCount={details.length}
            actionCount={retryable}
            visible={visibleDetails.length}
            query={query}
            onQueryChange={changeQuery}
          />
          {details.length > 2 && visibleDetails.length > 0 && (
            <div className={styles.retryHeader}>
              <div><span>标的与市场</span><span>最近尝试（北京）</span><span>周期与状态</span></div>
              <small>{selected ? `${visibleDetails.indexOf(selected) + 1}/${visibleDetails.length}　` : ""}↑↓ 选行　End 末行　Enter 原文　Esc 返回</small>
            </div>
          )}
          <div className={styles.queueResults}>
            <ul
              className={styles.failureList}
              ref={listRef}
              data-queue-prefix="retry"
              role={details.length > 2 ? "listbox" : undefined}
              aria-label={details.length > 2 ? "待重试明细列表；用鼠标点选或方向键选择，再按 Enter 查看原文" : undefined}
              tabIndex={details.length > 2 ? 0 : undefined}
              aria-activedescendant={details.length > 2 && visibleDetails[activeIndex]
                ? `retry-detail-${visibleDetails[activeIndex].instrumentId}`
                : undefined}
              onKeyDown={details.length > 2 ? handleListKeyDown : undefined}
            >
              {visibleDetails.map((detail, index) => (
                <li
                  key={detail.instrumentId}
                  id={`retry-detail-${detail.instrumentId}`}
                  data-queue-index={index}
                  className={styles.failureItem}
                  role={details.length > 2 ? "option" : undefined}
                  aria-selected={details.length > 2
                    ? selected?.instrumentId === detail.instrumentId
                    : undefined}
                  data-active={details.length > 2 && visibleDetails[activeIndex]?.instrumentId === detail.instrumentId}
                  title={details.length > 2 ? "点击查看该标的原文；也可聚焦列表后用方向键选择" : undefined}
                  onClick={details.length > 2 ? () => selectDetail(detail.instrumentId) : undefined}
                >
                  <div className={styles.failureInstrument}>
                    <strong>{detail.symbol}</strong>
                    <span>{detail.market}</span>
                    <small>{detail.instrumentId}</small>
                    <small className={styles.failureAttempt}>
                      <span className={styles.attemptLabel}>最近尝试（北京） </span><AttemptTime value={detail.requestedAt} />
                    </small>
                  </div>
                  {details.length <= 2 ? (
                    <ul className={styles.failureIntervals}>
                      {detail.intervals.map((interval) => (
                        <li key={`${detail.instrumentId}:${interval.interval}`}>
                          <span>{intervalLabel(interval.interval)}</span>
                          <span>
                            {coverageLabel(interval)
                              ? `${coverageLabel(interval)}；`
                              : ""}
                            {statusLabel(interval.status)}：{interval.reason}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <ul className={styles.failureIntervals}>
                      <li>
                        <span>摘要</span>
                        <span>{failureSummary(detail)}</span>
                      </li>
                    </ul>
                  )}
                </li>
              ))}
            </ul>
            {query && visibleDetails.length === 0 && (
              <p className={styles.queueEmpty}>没有匹配的待重试明细。清空筛选可查看全部。</p>
            )}
            {details.length > 2 && selected && (
                <FailureRawDetails
                  key={`${selected.instrumentId}:${selectionVersion}`}
                  detail={selected}
                  open={rawOpen || Boolean(query && selectedDetail.length === 1)}
                />
            )}
            {details.length > 2 && !selected && visibleDetails.length > 0 && (
                <p className={styles.rawHint}>
                  选择一行查看错误原文。重名时可搜索完整标识。
                </p>
            )}
          </div>
        </>
      )}
      <p className={styles.retryHint}>{retryCoverageLabel(details, retryable, retryableIds)}</p>
      <p className={styles.retryHint}>
        遇到限流或网络异常，可稍后重试。
      </p>
    </details>
  );
}

/**
 * Header-level update control shared by the dashboard, library, and review
 * views. It stays compact when idle and reserves a fixed status area while a
 * batch runs so progress updates do not move surrounding navigation controls.
 */
export function GlobalMarketRefresh({
  instrumentCount,
  state = EMPTY_GLOBAL_MARKET_REFRESH,
  onRefresh,
  onCancel,
  onRetryFailed,
  onRecoverUnfinished,
  disabled = false,
  transientState,
  recovery,
}: GlobalMarketRefreshProps) {
  const unfinishedCountId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const refreshButtonRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const retryButtonRef = useRef<HTMLButtonElement>(null);
  const recoverButtonRef = useRef<HTMLButtonElement>(null);
  const openQueues = useRef(new Map<string, number>());
  const previousRunningRef = useRef(state.running);
  const focusActionRef = useRef<"refresh" | "retry" | "recover" | "cancel" | null>(null);
  const runSourceRef = useRef<"refresh" | "retry" | "recover" | null>(null);
  const focusOriginRef = useRef<HTMLElement | null>(null);
  const [compare, setCompare] = useState(false);
  const [retryExpanded, setRetryExpanded] = useState(Boolean(transientState?.retry?.open));
  const [filtered, setFiltered] = useState(Boolean(transientState?.retry?.query));
  const dialog = useRef<HTMLDialogElement>(null);
  const fullDialog = useRef<HTMLDialogElement>(null);
  const resolving = recovery && !["idle", "cancelled"].includes(recovery.phase);
  const canRefresh = !resolving && instrumentCount > 0 && !disabled && !state.running && !state.preparing;
  const summary = summarizeGlobalMarketRefresh(state);
  // Numeric counts remain authoritative. Identity lists are accepted for
  // overlap only when they are complete, unique and agree with those counts.
  const retryableIds = completeInstrumentIds(state.retryableInstrumentIds, summary.retryable);
  const partialIds = completeInstrumentIds(state.partialInstrumentIds, summary.partial);
  const partialDetails = state.partialDetails ?? [];
  const archiveEntries = archivedGapEntries(partialDetails);
  const retryableCount = summary.retryable;
  const scopedRun = state.running && summary.total !== instrumentCount;
  const runningLabel = scopedRun ? "正在更新行情" : "正在更新全部行情";
  const showRetry = !state.running && retryableCount > 0 && onRetryFailed;
  const canRetry = showRetry && !state.preparing && !resolving;
  const showRecover = !recovery && !state.running && summary.unfinished > 0 && onRecoverUnfinished;
  const canRecover = showRecover && !state.preparing;
  const progress = summary.total > 0
    ? Math.min(100, Math.round((summary.processed / summary.total) * 100))
    : 0;
  const hasResult =
    summary.total > 0 ||
    summary.partial > 0 ||
    retryableCount > 0 ||
    (state.failureDetails?.length ?? 0) > 0;
  const failureDetails = state.failureDetails ?? [];
  const unfinishedDetails = state.unfinishedDetails ?? [];
  const hasRecoveryAlert = !state.running && unfinishedDetails.some(detail => (
    detail.attemptedWithoutSave || detail.cancellationNotSaved
  ));
  const identityComparison = compareInstrumentSets(retryableIds, partialIds);
  const hasPartialIdentity = summary.partial > 0 && Boolean(partialIds);
  const allPartialGapsArchived = Boolean(
    summary.retryable === 0 &&
    partialIds &&
    partialIds.length === summary.partial &&
    partialIds.length > 0 &&
    partialIds.every(instrumentId => isArchivedOnlyDetail(
      partialDetails.find(detail => detail.instrumentId === instrumentId),
    )),
  );
  const retryPurposeBase = identityComparison && summary.partial > 0
    ? identityComparison.overlap > 0
      ? `其中 ${identityComparison.overlap} 只行情部分可用，可查看受影响的周期与原因`
      : `待重试 ${retryableCount} 只与部分可用名单没有相同标的，可查看受影响的周期与原因`
    : identityComparison
      ? "待重试标的可查看受影响的周期与原因"
      : "名单未完整核对，可查看受影响的周期与原因";
  const retryPurpose = archiveEntries.length > 0
    ? `${retryPurposeBase}，已归档缺口不会重试`
    : retryPurposeBase;

  // A cancelled run can still be showing a local snapshot. Keep its filters
  // and selection mounted, but separate it from the authoritative recovery list.
  const stopped = Boolean(recovery && !state.running && state.cancelled);
  const ResultsContainer = stopped ? "details" : "div";
  const stopping = recovery?.phase === "cancelling";
  const recoveryPanel = (
    <RecoveryPanel
      state={state}
      summary={summary}
      recovery={recovery}
      legacyRecover={onRecoverUnfinished}
    />
  );

  const markAction = (
    action: "refresh" | "retry" | "recover" | "cancel",
    event: MouseEvent<HTMLButtonElement>,
  ) => {
    // Keep the following card in place when the queue controls collapse.
    const panel = panelRef.current;
    if (panel && action !== "cancel") {
      openQueues.current.clear();
      panel.querySelectorAll<HTMLDetailsElement>("details[data-queue][open]").forEach(group => {
        openQueues.current.set(group.dataset.queue!, group.querySelector("ul")?.scrollTop ?? 0);
      });
      panel.style.setProperty("--refresh-idle-height", `${panel.getBoundingClientRect().height}px`);
    }
    if (action !== "cancel") {
      setFiltered(false);
      setRetryExpanded(false);
      runSourceRef.current = action;
    }
    focusActionRef.current = action;
    focusOriginRef.current = event.currentTarget;
  };

  const focusIfUserHasNotMoved = (target: HTMLElement | null) => {
    if (!target) return;
    const active = document.activeElement;
    const origin = focusOriginRef.current;
    if (
      active !== origin &&
      active !== document.body &&
      active !== document.documentElement &&
      active &&
      document.contains(active)
    ) {
      return;
    }
    target.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    const wasRunning = previousRunningRef.current;
    previousRunningRef.current = state.running;
    if (wasRunning === state.running) return;

    if (state.running) {
      // The original action disappears while running. Keep a visible target
      // for both input methods unless the user already moved elsewhere.
      if (focusActionRef.current && focusOriginRef.current) {
        focusIfUserHasNotMoved(cancelButtonRef.current);
      }
      return;
    }

    // Both disclosures unmount while running. Restore both before applying
    // scroll offsets, as the open pair shares the available height.
    if (state.cancelled && openQueues.current.size) {
      const groups = panelRef.current?.querySelectorAll<HTMLDetailsElement>("details[data-queue]");
      groups?.forEach(group => { group.open = openQueues.current.has(group.dataset.queue!); });
      groups?.forEach(group => {
        const list = group.querySelector("ul");
        if (list && group.open) list.scrollTop = openQueues.current.get(group.dataset.queue!) ?? 0;
      });
    }
    openQueues.current.clear();

    const action = focusActionRef.current;
    if (!action) return;
    const source = runSourceRef.current;
    const target = recovery && state.cancelled
      ? panelRef.current?.querySelector<HTMLElement>("[data-recovery-panel] strong") ?? null
      : action === "cancel"
      ? source === "recover"
        ? recoverButtonRef.current ?? retryButtonRef.current ?? refreshButtonRef.current
        : retryButtonRef.current ?? recoverButtonRef.current ?? refreshButtonRef.current
      : action === "retry"
        ? retryButtonRef.current ?? refreshButtonRef.current
        : action === "recover"
          ? recoverButtonRef.current ?? refreshButtonRef.current
          : refreshButtonRef.current;
    focusIfUserHasNotMoved(target);
    focusActionRef.current = null;
    runSourceRef.current = null;
    focusOriginRef.current = null;
  }, [state.running, state.cancelled, recovery]);

  const recoveryPhase = recovery?.phase;
  useLayoutEffect(() => {
    if (!recoveryPhase) return;
    const root = panelRef.current;
    const title = root?.querySelector<HTMLElement>("[data-recovery-panel] strong");
    if (title) {
      title.tabIndex = -1;
      if (!root?.closest("[hidden]") && (document.activeElement === document.body || root?.contains(document.activeElement))) {
        title.focus({ preventScroll: true });
        title.scrollIntoView?.({ block: "nearest" });
      }
    } else if (recoveryPhase === "running" && document.activeElement === document.body) {
      cancelButtonRef.current?.focus();
    }
  }, [recoveryPhase, state.running, state.cancelled]);

  const hasTasks = !state.running && (retryableCount > 0 || summary.unfinished > 0);
  const taskView = Boolean(recovery && hasTasks && !stopped && !resolving && !state.preparing);
  const canCompare = retryableCount > 0 && unfinishedDetails.length > 0;
  const comparing = compare && canCompare;
  const toggleCompare = () => {
    const next = !comparing;
    // Remove the exclusive details name before opening both queues.
    flushSync(() => setCompare(next));
    panelRef.current?.querySelectorAll<HTMLDetailsElement>("details[data-queue]").forEach(group => {
      group.open = next || group.dataset.queue === "retry";
    });
  };

  const compareButton = canCompare && (
    <button type="button" onClick={toggleCompare} aria-pressed={comparing}>{comparing ? "退出并排" : "并排对照"}</button>
  );
  const recoveryButton = recovery && !state.cancelled && summary.unfinished > 0 && !resolving && (
    <button type="button" ref={recoverButtonRef} disabled={disabled || state.preparing} onClick={() => void recovery.start()}>核对恢复范围</button>
  );
  const inlineRecovery = taskView && !comparing && !retryExpanded && unfinishedDetails.length > 0;

  return (
    <section
      ref={panelRef}
      className={styles.root}
      data-workspace={Boolean(recovery)}
      data-task-view={taskView}
      data-running={state.running}
      data-preparing={state.preparing}
      data-cancelled={!state.running && (state.cancelled ?? 0) > 0 ? "true" : undefined}
      aria-label="全局行情更新"
    >
      <header className={styles.overviewHeader}>
        <div>
          <h2>{stopping ? "正在停止行情更新" : state.running ? "行情更新" : stopped ? "本次更新" : taskView ? (comparing ? "队列对照" : "行情任务") : state.cancelled ? "本次更新已停止" : "已保存的行情状态"}</h2>
          <p>{state.running ? `全部 ${instrumentCount} 只 · 本次${recovery?.phase === "running" || state.recovering ? "恢复" : scopedRun ? "重试" : "更新"} ${summary.total} 只`
            : state.cancelled ? `全部 ${instrumentCount} 只 · 本次取消 ${state.cancelled} 只`
            : taskView ? `${instrumentCount} 只已导入标的`
            : !summary.total ? `全部已导入 · ${instrumentCount} 只` : state.preparing && recovery ? progressLabel(state, summary) : `共 ${instrumentCount} 只 · 已读取 ${summary.processed} 只任务状态`}</p>
        </div>
        <div className={styles.actionRow}>
          {taskView && compareButton}
          <button
            type="button"
            className={styles.refreshButton}
            hidden={stopping}
            ref={refreshButtonRef}
            onClick={(event) => {
              if (recovery && state.cancelled) {
                fullDialog.current?.showModal();
                return;
              }
              markAction("refresh", event);
              onRefresh();
            }}
            disabled={!canRefresh}
            aria-label={state.running ? runningLabel : stopped ? undefined : "更新全部数据"}
          >
            <RefreshCw size={14} aria-hidden="true" className={state.running ? styles.spin : undefined} />
            <span className={styles.buttonText}>{state.running ? "更新中…" : stopped ? `另起全量更新（${instrumentCount} 只）` : `更新全部 ${instrumentCount} 只`}</span>
          </button>
          {state.running && onCancel && (
            <button
              type="button"
              aria-disabled={recovery?.phase === "cancelling"}
              className={styles.cancelButton}
              ref={cancelButtonRef}
              onClick={(event) => {
                if (recovery?.phase === "cancelling") return;
                markAction("cancel", event);
                onCancel();
              }}
              aria-label={scopedRun ? "取消本次行情更新" : "取消全部行情更新"}
            >
              <X size={13} aria-hidden="true" />
              {recovery?.phase === "cancelling" ? "正在停止，等待保存结果…" : "取消更新"}
            </button>
          )}
        </div>
      </header>
      {recovery && !!state.cancelled && <dialog ref={fullDialog} className={styles.confirmBatch} aria-label="确认全量更新">
        <h3>另起全量更新（{instrumentCount} 只）？</h3>
        <p>将对全部已导入标的发起新任务。如只想恢复未完成的任务，请返回并重新读取名单。</p>
        <button type="button" onClick={() => fullDialog.current?.close()}>返回</button>
        <button type="button" disabled={!canRefresh} onClick={event => {
          fullDialog.current?.close();
          markAction("refresh", event);
          onRefresh();
        }}>确认全量更新</button>
      </dialog>}
      {stopped && recoveryPanel}
      <ResultsContainer className={stopped ? styles.snapshot : styles.results}>
        {stopped && (
          <summary>
            查看停止时的明细
            <span>本次画面仅供查阅，不作为恢复依据</span>
          </summary>
        )}
        {!stopped && recoveryPanel}

        {hasTasks && (
          <div className={styles.queueBar} data-paired={taskView && comparing}>
            {!taskView && <h3>{stopped ? "停止时的队列" : "处理队列"}</h3>}
            {taskView && !comparing && retryExpanded && <span>待重试名单 · 搜索不改变重试范围</span>}
            {!taskView && (
              <>
                {retryableCount > 0 && (
                  <>
                    <span>待重试 {retryableCount} 个标的</span>
                    <span className={styles.retryPurpose}>{retryPurpose}</span>
                  </>
                )}
                {summary.unfinished > 0 && <span>未完成 {summary.unfinished} 只</span>}
              </>
            )}
            {!taskView && compareButton}
            {!inlineRecovery && !(taskView && comparing) && recoveryButton}
            {showRetry && (!recovery || (!resolving && !state.cancelled && (retryExpanded || failureDetails.length <= 2))) && (
              <button
                type="button"
                className={styles.retryButton}
                ref={retryButtonRef}
                aria-label={recovery ? undefined : `重试队列中的 ${retryableCount} 个标的`}
                onClick={(event) => {
                  if (filtered && failureDetails.length > 2) {
                    dialog.current?.showModal();
                    return;
                  }
                  markAction("retry", event);
                  onRetryFailed();
                }}
                disabled={!canRetry}
              >
                <RotateCcw size={13} aria-hidden="true" />
                重试全部 {retryableCount} 只
              </button>
            )}
            {taskView && comparing && <span>两侧独立查找　↑↓ 选行　End 末行　Enter 详情　Esc 返回</span>}
            {taskView && comparing && recoveryButton}
            {showRecover && (
              <button
                type="button"
                className={styles.recoverButton}
                ref={recoverButtonRef}
                data-alert={hasRecoveryAlert ? "true" : undefined}
                onClick={(event) => {
                  if (!canRecover) return;
                  markAction("recover", event);
                  onRecoverUnfinished();
                }}
                aria-disabled={!canRecover}
                aria-label="恢复未完成行情"
                aria-describedby={unfinishedCountId}
              >
                <RotateCcw size={13} aria-hidden="true" />
                恢复未完成 ({summary.unfinished})
              </button>
            )}
          </div>
        )}
        {showRetry && <dialog className={styles.confirmBatch} ref={dialog} aria-label="确认重试范围">
          <h3>重试全部 {retryableCount} 只？</h3>
          <p>搜索只筛选明细。此次会更新待重试名单中的全部标的。</p>
          <button type="button" onClick={() => dialog.current?.close()}>返回筛选</button>
          <button type="button" disabled={!canRetry} onClick={event => {
            dialog.current?.close();
            markAction("retry", event);
            onRetryFailed?.();
          }}>确认重试 {retryableCount} 只</button>
        </dialog>}
        {!state.running && (retryableCount > 0 || !!state.unfinishedDetails?.length) && (
          <div className={styles.queues} data-compare={comparing}>
            {retryableCount > 0 && (
              <RetryDetails
                workspace={Boolean(recovery)}
                groupName={recovery && !comparing ? unfinishedCountId : undefined}
                readOnly={Boolean(recovery && (resolving || state.cancelled))}
                onExpand={setRetryExpanded}
                onFilter={setFiltered}
                details={failureDetails}
                retryable={retryableCount}
                retryableIds={retryableIds}
                purpose={retryPurpose}
                transientState={transientState?.retry}
              />
            )}
            <UnfinishedDetails
              workspace={Boolean(recovery)}
              groupName={recovery && !comparing ? unfinishedCountId : undefined}
              purpose={taskView ? "恢复前将重新读取并核对名单" : undefined}
              unfinished={summary.unfinished}
              details={unfinishedDetails}
              transientState={transientState?.unfinished}
            />
            {inlineRecovery && recoveryButton}
          </div>
        )}
        {!state.running && summary.total > 0 && (
          <div className={styles.savedSummary} data-paired={taskView && comparing}>
            {taskView && (
              <div className={styles.savedHeading}>
                <h3>已保存的行情状态</h3>
                <span>共 {instrumentCount} 只 · 已读取 {summary.processed} 只任务状态</span>
              </div>
            )}
            <div className={styles.overviewStats} aria-label={state.restored ? "已保存行情更新任务状态汇总" : "行情更新结果"}>
              {([["更新完成", summary.completed], ["部分可用", summary.partial], ["更新失败", summary.failed], ["未完成", summary.unfinished]] as const).map(([label, count]) =>
                <span key={label} data-result={count ? label : undefined} id={label === "未完成" ? unfinishedCountId : undefined} aria-label={`${label} ${count} 个标的`}>
                  <small>{state.cancelled && label === "未完成" ? "画面未完成" : label}</small><strong>{count}</strong>
                </span>)}
            </div>
          </div>
        )}
        {!state.running && <ArchivedGapDetails entries={archiveEntries} />}
        <div
          className={`${styles.statusArea} ${!state.running ? styles.idleStatusArea : ""}`}
          aria-live="polite"
          data-terminal-failure={hasRecoveryAlert ? "true" : undefined}
        >
          {(state.running || state.preparing || hasResult) && (
            <>
              {(state.running || !recovery) && <div className={styles.statusLine}>
                {state.running && recovery && !stopping && (
                  <strong className={styles.processed}>已处理 {summary.processed} / {summary.total} 只</strong>
                )}
                {stopping ? (
                  <strong className={styles.saving}>正在核对保存结果，请稍候</strong>
                ) : (
                  <span>{progressLabel(state, summary)}</span>
                )}
                {state.running && state.duplicate && <span>已忽略重复请求</span>}
                {state.running && !stopping && state.active ? <span>{state.active} 个进行中</span> : null}
              </div>}
              {state.running && !stopping && (
                <div
                  className={styles.progressTrack}
                  role="progressbar"
                  aria-label={scopedRun ? "本次行情更新进度" : "全部行情更新进度"}
                  aria-valuemin={0}
                  aria-valuemax={state.total || 1}
                  aria-valuenow={Math.min(summary.processed, state.total || 0)}
                >
                  <span className={styles.progressValue} style={{ width: `${progress}%` }} />
                </div>
              )}
              {!state.running && (retryableCount > 0 || hasPartialIdentity || (state.restored && summary.completed < summary.total)) && (
                <>
                  <p className={styles.retryHint}>
                    {!recovery && state.restored && "读取任务状态不代表行情完整。"}
                    {(retryableCount > 0 || hasPartialIdentity) && (
                      <>{retryableCount > 0 && recovery && identityComparison ? (
                        <span className={styles.overlap}>
                          {identityComparison.partialOnly.length > 0
                            ? `部分可用 ${summary.partial} 只，${identityComparison.overlap} 只可重试，另 ${identityComparison.partialOnly.length} 只暂不能重试`
                            : identityComparison.retryOnly.length > 0
                              ? `待重试的 ${retryableCount} 只中，有 ${identityComparison.retryOnly.length} 只不属部分可用`
                              : "待重试与部分可用的名单相同"}
                        </span>
                      ) : retryableCount > 0 ? (
                        <>
                          部分可用指数据不全或非最新，待重试指可再试的标的。{overlapLabel(identityComparison)}
                          {identityComparison && identityComparison.partialOnly.length > 0
                            ? `其中部分可用 ${summary.partial} 只，${identityComparison.overlap} 只可重试，另 ${identityComparison.partialOnly.length} 只暂不能重试。`
                            : ""}
                        </>
                      ) : (
                        allPartialGapsArchived
                          ? <>当前待重试 0 只。</>
                          : <>部分可用 {summary.partial} 只，当前待重试名单为 0 只，以下名单仅说明已保存的部分可用状态。</>
                      )}</>
                    )}
                  </p>
                  {(retryableCount > 0 || hasPartialIdentity) && !allPartialGapsArchived && overlapDetails(identityComparison, Boolean(recovery), {
                    partial: summary.partial,
                    retryable: retryableCount,
                    partialDetails,
                  })}
                </>
              )}
            </>
          )}
          {!recovery && !state.running && !state.restored && (state.cancelled ?? 0) > 0 && (
            <span className={styles.muted}>本次取消了 {state.cancelled} 个标的的更新任务。</span>
          )}
          {!state.running && (state.newlyImported ?? 0) > 0 && (
            <span className={styles.muted}>
              <Check size={12} aria-hidden="true" />
              更新期间新增 {state.newlyImported} 只股票，下次更新时加入。
            </span>
          )}
        </div>

      </ResultsContainer>
    </section>
  );
}

export { GlobalMarketRefresh as GlobalMarketRefreshControl };
