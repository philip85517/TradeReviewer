"use client";

import { useMemo, useState } from "react";
import { executionFeeCurrency, type TradeExecution } from "../../lib/trades/types";
import { executionIdentity, sourceForEpisodeExecution } from "../../lib/trades/episode-sources";
import { tradeExecutionTradingDate } from "../../lib/trades/library";
import type { ReviewQueueItem } from "../../lib/reviews/review-queue";
import { formatBrokerLabel } from "./library-filter-options";
import { episodePositionLabel } from "./episode-position";
import styles from "./stock-execution-ledger.module.css";

const MAX_VISIBLE_EXECUTIONS = 200;

type LedgerExecution = {
  execution: TradeExecution;
  status: "open" | "closed";
  directionKnown?: false;
  tradingDate: string;
};

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function formatTradingDate(value: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.replaceAll("-", "/") : value;
}

function executionFee(execution: TradeExecution): string {
  const fee = clean(execution.fee);
  if (execution.source.feeStatus === "unknown" || !fee) return "费用待核对";
  return `${fee} ${executionFeeCurrency(execution)}`;
}

function sideLabel(side: TradeExecution["side"]): string {
  return side === "buy" ? "买入" : "卖出";
}

function sourceLabel(execution: TradeExecution): string {
  const source = execution.source;
  const platform = formatBrokerLabel(clean(source.platform));
  const row = Number.isFinite(source.row) && source.row > 0 ? ` · 第 ${source.row} 行` : "";
  return `${platform}${row}`;
}

const emptyLedger = { records: [] as LedgerExecution[], incomplete: false };

function collectExecutions(rows: readonly ReviewQueueItem[]) {
  const first = rows[0];
  if (!first) return emptyLedger;
  const instrumentId = clean(first.entry.instrument.id);
  if (!instrumentId) return emptyLedger;

  const sourceByIdentity = new Map<string, TradeExecution>();
  const indexedEntries = new Set<ReviewQueueItem["entry"]>();
  for (const row of rows) {
    if (indexedEntries.has(row.entry) || clean(row.entry.instrument.id) !== instrumentId) continue;
    indexedEntries.add(row.entry);
    for (const execution of row.entry.executions) {
      if (clean(execution.instrument.id) !== instrumentId) continue;
      const key = executionIdentity(execution);
      if (!sourceByIdentity.has(key)) sourceByIdentity.set(key, execution);
    }
  }

  const deduped = new Map<string, LedgerExecution>();
  let incomplete = false;
  for (const row of rows) {
    if (clean(row.entry.instrument.id) !== instrumentId || clean(row.item.episode.instrument.id) !== instrumentId) continue;
    const episode = row.item.episode;
    for (const splitExecution of episode.executions) {
      if (clean(splitExecution.instrument.id) !== instrumentId) continue;
      const sourceExecution = sourceForEpisodeExecution(splitExecution, sourceByIdentity);
      if (!sourceExecution) {
        incomplete = true;
        continue;
      }
      const tradingDate = tradeExecutionTradingDate(sourceExecution);
      const key = executionIdentity(sourceExecution);
      const next: LedgerExecution = {
        // The episode split establishes membership/status only. Display the
        // complete, source-backed record so split projections cannot invent a
        // different quantity, price, or fee.
        execution: sourceExecution,
        status: episode.status,
        directionKnown: episode.directionKnown,
        tradingDate,
      };
      const current = deduped.get(key);
      // If a source row appears in both an open and closed split, retain the
      // open status so the holding is never visually hidden.
      if (!current || (next.status === "open" && (current.status === "closed" || next.directionKnown === false))) {
        deduped.set(key, next);
      }
    }
  }
  const records = [...deduped.values()].sort((left, right) =>
    right.tradingDate.localeCompare(left.tradingDate) ||
    right.execution.executedAt.localeCompare(left.execution.executedAt) ||
    executionIdentity(left.execution).localeCompare(executionIdentity(right.execution)),
  );
  return { records, incomplete };
}

export type StockExecutionLedgerProps = { rows: readonly ReviewQueueItem[] };

export function StockExecutionLedger({ rows }: StockExecutionLedgerProps) {
  const [expanded, setExpanded] = useState(false);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(MAX_VISIBLE_EXECUTIONS);
  const { records: executions, incomplete } = useMemo(() => expanded ? collectExecutions(rows) : emptyLedger, [expanded, rows]);
  const filteredExecutions = useMemo(() => executions.filter(({ tradingDate }) =>
    (!fromDate || tradingDate >= fromDate) && (!toDate || tradingDate <= toDate),
  ), [executions, fromDate, toDate]);
  const visibleExecutions = filteredExecutions.slice(0, visibleLimit);
  const instrument = rows[0]?.entry.instrument;
  const invalidRange = Boolean(fromDate && toDate && fromDate > toDate);
  const hasMore = filteredExecutions.length > visibleExecutions.length;

  function resetDates() {
    setFromDate("");
    setToDate("");
    setVisibleLimit(MAX_VISIBLE_EXECUTIONS);
  }

  return (
    <section className={styles.ledger} aria-label="逐笔成交核对">
      <div className={styles.heading}>
        <button className={styles.toggle} type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
          <span>
            <strong>逐笔成交</strong>
            <small>仅显示当前标的匹配回合的原始成交，不影响统计。</small>
          </span>
          <span className={styles.toggleAction}>{expanded ? "收起" : "展开核对"}</span>
        </button>
        {expanded && <span className={styles.count}>{filteredExecutions.length} 笔</span>}
      </div>

      {expanded && <div className={styles.scope}>
        <span>当前回合范围</span>
        <label>
          <span>成交日期起</span>
          <input aria-label="成交日期起" type="date" value={fromDate} onChange={(event) => {
            setFromDate(event.target.value);
            setVisibleLimit(MAX_VISIBLE_EXECUTIONS);
          }} />
        </label>
        <span aria-hidden="true">至</span>
        <label>
          <span>成交日期止</span>
          <input aria-label="成交日期止" type="date" value={toDate} onChange={(event) => {
            setToDate(event.target.value);
            setVisibleLimit(MAX_VISIBLE_EXECUTIONS);
          }} />
        </label>
        <button type="button" onClick={resetDates} disabled={!fromDate && !toDate}>重置成交日期</button>
        <small>原币核对 · {instrument?.currency ?? "—"}</small>
      </div>}

      {expanded && incomplete && executions.length > 0 && (
        <p className={styles.limitNotice} role="status">部分成交无法匹配原始记录，仅列出可核对的成交。</p>
      )}
      {expanded && (invalidRange ? (
        <p className={styles.empty} role="status">开始日期晚于结束日期，请调整日期范围。</p>
      ) : visibleExecutions.length === 0 ? (
        <p className={styles.empty} role="status">
          {executions.length === 0 ? "当前回合暂无可核对的源成交记录。" : "当前日期范围没有成交。重置成交日期可查看全部匹配记录。"}
        </p>
      ) : (
        <>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <caption className="sr-only">{instrument?.name ?? instrument?.symbol ?? "当前标的"}逐笔成交</caption>
              <thead>
                <tr>
                  <th scope="col">成交日期</th>
                  <th scope="col">账户</th>
                  <th scope="col">所属回合</th>
                  <th scope="col">方向</th>
                  <th scope="col" className={styles.numeric}>数量</th>
                  <th scope="col" className={styles.numeric}>价格</th>
                  <th scope="col" className={styles.numeric}>费用</th>
                </tr>
              </thead>
              <tbody>
                {visibleExecutions.map(({ execution, directionKnown, status, tradingDate }) => (
                  <tr key={executionIdentity(execution)}>
                    <td>{formatTradingDate(tradingDate)}</td>
                    <td>
                      <span>{clean(execution.accountLabel) || clean(execution.accountId) || "账户未知"}</span>
                      <small title={`来源：${sourceLabel(execution)}`}>来源：{sourceLabel(execution)}</small>
                    </td>
                    <td><b className={status === "open" ? styles.open : styles.closed}>{episodePositionLabel({ status, directionKnown })}</b></td>
                    <td>{sideLabel(execution.side)}</td>
                    <td className={styles.numeric}>{execution.quantity}</td>
                    <td className={styles.numeric}>{execution.price} {execution.instrument.currency}</td>
                    <td className={styles.numeric}>{executionFee(execution)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {hasMore && <button className={styles.more} type="button" onClick={() => setVisibleLimit(value => value + MAX_VISIBLE_EXECUTIONS)}>
            显示更多（还剩 {filteredExecutions.length - visibleExecutions.length} 笔）
          </button>}
        </>
      ))}
    </section>
  );
}
