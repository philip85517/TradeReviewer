"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  summarizeStrategyAttribution,
  type StrategyAttributionResponse,
} from "../../lib/insights/strategy-attribution";
import type { PatternInsightsStrategyReturn } from "./pattern-insights";
import styles from "./pattern-insights.module.css";

type Outcome = NonNullable<PatternInsightsStrategyReturn["current"]>["outcomeView"];
const rate = (value: string | null) => value === null ? "未知" : Number(value).toLocaleString("zh-CN", { maximumFractionDigits: 1 }) + "%";
const money = (value: string | null, currency: string | null) => {
  if (value === null || value.trim() === "" || !Number.isFinite(Number(value))) return `${currency || "币种未知"}：数据不足`;
  const amount = Number(value);
  const sign = amount > 0 ? "+" : "";
  return `${currency || "币种未知"} ${sign}${amount.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
};
const versionLabel = (name: string | null, version: number | null) => name ? name + " · v" + version : "未关联策略";

function isScrollable(node: HTMLElement) {
  const overflowY = getComputedStyle(node).overflowY;
  return /(auto|scroll|overlay)/.test(overflowY) && node.scrollHeight > node.clientHeight + 1;
}

function scrollContainer(node: HTMLElement): HTMLElement | null {
  let parent = node.parentElement;
  while (parent) {
    if (isScrollable(parent)) return parent;
    parent = parent.parentElement;
  }
  return null;
}

function isVisibleInScrollContainer(target: HTMLElement, container: HTMLElement) {
  const targetRect = target.getBoundingClientRect();
  const containerRect = container.getBoundingClientRect();
  return targetRect.top >= containerRect.top && targetRect.bottom <= containerRect.bottom;
}

export function StrategyAttributionPanel({ ids, position: positionRef, open, outcome, restore }: {
  ids: ReadonlySet<string>;
  position: PatternInsightsStrategyReturn;
  open: (instrument: string, episode: string) => void;
  outcome: Outcome;
  restore: (view: Outcome) => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const [data, setData] = useState<StrategyAttributionResponse>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [filter, setFilter] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/strategy/attribution", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const report: StrategyAttributionResponse = await response.json();
        if (controller.signal.aborted) return;
        if (!Array.isArray(report?.episodes)) throw new Error("Invalid strategy attribution response");
        if (positionRef.current) {
          setFilter(positionRef.current.filter);
          restore(positionRef.current.outcomeView);
        }
        setData(report);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [attempt, positionRef, restore]);

  const available = useMemo(() => data?.episodes.filter(row => ids.has(row.episodeId)) ?? [], [ids, data]);
  const options = new Map(available.map(row => [row.strategyVersionId ?? "unbound", versionLabel(row.strategyName, row.strategyVersion)]));
  const rows = available.filter(row => !filter || (row.strategyVersionId ?? "unbound") === filter);
  const groups = summarizeStrategyAttribution(rows);
  useLayoutEffect(() => {
    const source = positionRef.current;
    const node = panel.current;
    if (!node || !source || !data) return;
    const target = Array.from(node.querySelectorAll("button")).find(button => button.dataset.episode === source.episodeId);
    const container = scrollContainer(node);
    if (container) container.scrollTop = source.top;
    const focusTarget = target ?? node.querySelector("select");
    focusTarget?.focus({ preventScroll: true });
    if (target && container && !isVisibleInScrollContainer(target, container)) {
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    positionRef.current = null;
  }, [positionRef, data]);
  return <section data-element-id="INSIGHTS-STRATEGY-FILTER" className={styles.attribution} ref={panel} tabIndex={-1} aria-label="策略执行归因">
    <header><h2>策略执行归因</h2>
      <label>按关联策略<select aria-label="按关联策略" value={filter} disabled={!data} onChange={event => setFilter(event.target.value)}>
        <option value="">全部策略及未关联回合</option>
        {filter && !options.has(filter) && <option value={filter}>当前范围无此版本</option>}
        {[...options].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
    </header>
    {failed ? <p role="alert">无法读取策略归因。<button type="button" onClick={() => {
      panel.current?.focus({ preventScroll: true });
      setFailed(false);
      retry(n => n + 1);
    }}>重试</button></p>
      : !data ? <p role="status">正在读取正式复盘…</p>
      : !rows.length ? <p role="status">当前范围没有匹配的已完成实盘复盘。</p> : <>
        <p>逐次统计退出决策。遵循率只计已判定的退出，同一类别有净额缺失时，胜率和净额标为未知。各币种分开统计。</p>
        {groups.map(group => {
          const judged = group.asPlannedCount + group.deviatedCount;
          const currency = group.currency?.trim().toUpperCase() || null;
          return <div className={styles.attributionGroup} key={JSON.stringify([group.strategyVersionId, group.currency])}>
            <strong>{versionLabel(group.strategyName, group.strategyVersion)} · {currency || "币种未知"}</strong>
            <span>遵循率 {rate(judged ? String(group.asPlannedCount / judged * 100) : null)} · {group.episodeCount} 回合 · {group.exitCount} 次退出</span>
            <span>严格遵循 {group.asPlannedCount} 次　胜率 {rate(group.asPlannedWinRate)}　净额 {money(group.asPlannedNetPnl, currency)}</span>
            <span>计划外偏离 {group.deviatedCount} 次　胜率 {rate(group.deviatedWinRate)}　净额 {money(group.deviatedNetPnl, currency)}</span>
            <small>未评价 {group.unratedCount} · 无原计划 {group.noPlanCount} · 净额未知 {group.unknownCount}</small>
          </div>;
        })}
        {rows.map(row => <div className={styles.attributionRow} key={row.episodeId}>
          <span>{row.instrumentName} · {row.instrumentSymbol}　{row.startedAt?.slice(0, 10)} — {row.endedAt?.slice(0, 10)}　{versionLabel(row.strategyName, row.strategyVersion)}
            {row.netPnlReason === "position-gap" && " · 持仓记录不完整"}</span>
          <button data-episode={row.episodeId} aria-label={`查看复盘 ${row.instrumentName} ${row.startedAt?.slice(0, 10)}`}
            onClick={event => {
              const container = scrollContainer(event.currentTarget);
              positionRef.current = { filter, episodeId: row.episodeId, outcomeView: outcome,
                top: container?.scrollTop ?? 0 };
              open(row.instrumentId, row.episodeId);
            }}>查看复盘</button>
        </div>)}
      </>}
  </section>;
}
