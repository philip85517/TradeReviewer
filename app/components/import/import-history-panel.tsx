"use client";

import { useRef, type ReactNode } from "react";
import { formatBeijingDate, formatBeijingDateTime } from "../../lib/replay/format-time";
import type { ImportHistoryEntry } from "../../lib/storage/import-history";
import { ImportActions, type ImportActionsProps } from "./import-actions";
import { auditCount, maskSensitive, natureLabel, useImportHistory } from "./use-import-history";
import styles from "./import-history-panel.module.css";

function date(value?: string) {
  return value ? formatBeijingDate(value).replace(/[年月]/g, "-").replace("日", "") : "—";
}

function period(entry: ImportHistoryEntry) {
  const start = date(entry.firstTradeAt), end = date(entry.lastTradeAt);
  if (start === end) return start === "—" ? start : start + " 当日";
  return start + " 至 " + (start.slice(0, 5) === end.slice(0, 5) ? end.slice(5) : end);
}

function verdict(entry: ImportHistoryEntry) {
  return entry.unresolvedInstrumentCount > 0 ? "待处理" : entry.duplicateTradeCount > 0 ? "跳过重复" : "成功";
}

function BatchEvidence({ entry }: { entry: ImportHistoryEntry }) {
  return <>
    <h3>{entry.sourceLabel}</h3>
    <p>{formatBeijingDateTime(entry.importedAt)} · {natureLabel(entry)} · {
      entry.sourceKind === "screenshot" ? "截图恢复" : entry.sourceKind === "tradingview" ? "TradingView" : "文件导入"
    }</p>
    <strong>{verdict(entry)} · {auditCount(entry.tradeCount)} 笔成交，{auditCount(entry.instrumentCount)} 个标的</strong>
    <p className={entry.excludedRecordCount > 0 ? styles.exclusion : undefined}>
      排除 {auditCount(entry.excludedRecordCount)} 笔记录，涉及 {auditCount(entry.excludedInstrumentCount)} 个标的
    </p>
    <p>重复 {auditCount(entry.duplicateTradeCount)} 笔　未识别 {auditCount(entry.unresolvedInstrumentCount)} 个标的</p>
    {entry.sourceKind === "screenshot" && <p>{auditCount(entry.captureCount)} 张截图　已处理 {auditCount(entry.conflictTradeCount)} 笔冲突</p>}
    <p>成交区间　{period(entry)}</p>
    <p>{maskSensitive(entry.fileName)}</p>
    <details><summary>查看原文件名（仅本地）</summary>{entry.fileName}</details>
    {entry.monthly && <details>
      <summary>{entry.monthly.month} 月结单证据</summary>
      <p>{entry.monthly.templateIds.join(" / ")}</p>
      <p>{entry.monthly.timePolicy}</p>
      <p>持仓快照 {entry.monthly.positions.length} · 辅助流水 {entry.monthly.events.length}</p>
      <ul>{entry.monthly.events.map(event => <li key={event.id}>
        {event.date} {event.symbol} {event.description}（第 {event.source.map(s => s.page).join(", ")} 页）
      </li>)}</ul>
    </details>}
  </>;
}

type Props = {
  entries: readonly ImportHistoryEntry[];
  actions: ImportActionsProps;
  status?: ReactNode;
};

export function ImportHistoryPanel({ entries, actions, status }: Props) {
  const { query, setQuery, filtered, sort, descending, changeSort, selected, setSelectedId } = useImportHistory(entries);
  const list = useRef<HTMLDivElement>(null);
  const evidence = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  function filter(value: string) {
    setQuery(value);
    setSelectedId(null);
    if (list.current) list.current.scrollTop = 0;
  }
  function sortable(field: typeof sort, label: string) {
    return <th aria-sort={field === sort ? descending ? "descending" : "ascending" : undefined}>
      <button type="button" onClick={() => {
        changeSort(field);
        setSelectedId(null);
        if (list.current) list.current.scrollTop = 0;
      }}>{label}{field === sort && (descending ? " ↓" : " ↑")}</button>
    </th>;
  }
  return <section aria-label="导入交易数据" className={styles.history}>
    <header className={styles.toolbar}>
      <h2>导入记录</h2><span>{query.trim() ? filtered.length + " / " : ""}{entries.length} 批</span>
      {status}
      <input type="search" ref={search} aria-label="筛选导入记录" placeholder="文件名、来源或交易性质"
        value={query} onChange={event => filter(event.target.value)} />
      <ImportActions {...actions} compact menuLabel="导入新文件或截图" />
    </header>
    {entries.length === 0 ? <p className={styles.empty}>还没有导入记录。可导入 PDF、Excel、成交截图或 TradingView 模拟交易。</p>
      : !selected ? <div className={styles.empty}>没有匹配的导入记录。
        <button type="button" onClick={() => { filter(""); search.current?.focus(); }}>清除筛选</button></div>
      : <div className={styles.split}>
        <div className={styles.list} ref={list}>
          <table aria-label="导入批次历史">
            <thead><tr>{sortable("importedAt", "导入日期")}<th>来源</th><th>覆盖区间</th>{sortable("tradeCount", "成交")}<th>重复</th><th>排除</th><th>状态</th></tr></thead>
            <tbody>{filtered.map((entry, index) => <tr key={entry.id} aria-selected={selected.id === entry.id}
              tabIndex={selected.id === entry.id ? 0 : -1}
              onClick={() => setSelectedId(entry.id)}
              onKeyDown={event => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setSelectedId(entry.id);
                  if (event.key === "Enter") evidence.current?.focus();
                  return;
                }
                const target = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: filtered.length - 1 }[event.key];
                if (target === undefined) return;
                event.preventDefault();
                if (!filtered[target]) return;
                setSelectedId(filtered[target].id);
                const row = event.currentTarget.parentElement?.children[target] as HTMLElement;
                row.focus({ preventScroll: true });
                row.scrollIntoView?.({ block: "nearest" });
              }}>
              <td><time dateTime={entry.importedAt}>{date(entry.importedAt)}</time></td><td>{entry.sourceLabel}</td><td>{period(entry)}</td>
              <td>{auditCount(entry.tradeCount)}</td><td>{auditCount(entry.duplicateTradeCount)}</td>
              <td>{auditCount(entry.excludedRecordCount)}</td><td>{verdict(entry)}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <aside ref={evidence} tabIndex={-1} aria-label="选中批次证据" key={selected.id}
          onKeyDown={event => {
            if (event.key === "Escape") list.current?.querySelector<HTMLElement>('tr[aria-selected="true"]')?.focus();
          }}><BatchEvidence entry={selected} /></aside>
      </div>}
  </section>;
}
