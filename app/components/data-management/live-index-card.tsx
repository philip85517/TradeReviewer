"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { LiveIndexStatus } from "../../lib/storage/live-index-contract";
import styles from "./live-index-card.module.css";

export type LiveIndexCardProps = {
  active: boolean;
  compact?: boolean;
  onManage?: () => void;
  onOpenLibrary?: () => void;
  executions: readonly unknown[];
  history: readonly unknown[];
};

const endpoint = "/api/storage/live-index";

async function requestStatus(options: RequestInit): Promise<LiveIndexStatus> {
  const response = await fetch(endpoint, { cache: "no-store", ...options });
  if (!response.ok) throw new Error("无法读取索引状态");
  const status: LiveIndexStatus = await response.json();
  if (!["empty", "missing", "dirty", "running", "ready", "stale", "failed"].includes(status?.state)) {
    throw new Error("无效的索引状态");
  }
  return status;
}

function describe(result: LiveIndexStatus | null | undefined) {
  if (result === undefined) return "正在读取索引状态…";
  if (result === null) return "暂时无法确认索引状态，请重试读取。";
  const { state, phase, counts } = result;
  if (result.marketBadgesOnly) {
    if (state === "dirty") return "行情状态摘要待更新。";
    if (state === "running") return "正在更新行情状态摘要…";
    if (state === "failed") return "行情状态摘要更新未完成，请检查行情任务记录后重试。";
  }
  switch (state) {
    case "empty": return "暂无实盘成交";
    case "missing": return "尚未生成索引，建议更新以加快下次打开。";
    case "dirty": return "当前索引需要更新。更新后可加快下次打开。";
    case "running": return phase === "validating" ? "正在校验结果…"
      : phase === "calculating" ? "正在计算交易回合…" : "正在更新交易库索引…";
    case "ready": return counts
      ? `已是最新 · ${counts.instrumentCount} 个标的 · ${counts.episodeCount} 个回合 · ${counts.holdingCount} 个持仓标的`
      : "已是最新";
    case "stale": return "上次更新未生效，请再次更新索引。";
    case "failed": return "更新未完成，交易记录已保留，仍可正常查看。";
  }
}

function successTime(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit",
  });
}

export function LiveIndexCard({ active, executions, history, compact, onManage, onOpenLibrary }: LiveIndexCardProps) {
  const statusId = useId();
  // A return to the tab and a statement-only import both need a fresh server read.
  const scope = useMemo(() => ({ active, executions, history }), [active, executions, history]);
  const [snapshot, setSnapshot] = useState<{ scope: LiveIndexCardProps; result: LiveIndexStatus | null }>();
  const [previousSuccess, setPreviousSuccess] = useState<string>();
  const result = snapshot?.scope === scope ? snapshot.result : undefined;
  // A transport error says nothing about the timestamp of the last successful job.
  const timestamp = result?.state === "empty" || result?.state === "missing" ? undefined : result?.updatedAt ?? previousSuccess;
  if (previousSuccess !== timestamp) setPreviousSuccess(timestamp);
  const [submitting, setSubmitting] = useState(false);
  const pending = useRef(false);

  useEffect(() => {
    if (!active || submitting || (result !== undefined && result?.state !== "running")) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      const next = await requestStatus({ method: "GET", signal }).catch(() => null);
      if (!signal.aborted) setSnapshot({ scope, result: next });
    }
    const timer = result ? window.setTimeout(read, 800) : undefined;
    if (!result) void read();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [active, scope, result, submitting]);

  if (!active) return null;
  const state = result?.state;
  const running = submitting || state === "running";
  const disabled = result === undefined || running || state === "empty" || state === "ready";
  const lastSuccess = successTime(timestamp);
  const action = running ? "更新中" : result === null ? "重试读取"
    : state === "failed" ? "重试" : state === "stale" ? "再次更新" : "更新交易库索引";

  async function update() {
    if (disabled || pending.current) return;
    document.getElementById(statusId)?.focus({ preventScroll: true });
    if (result === null) {
      setSnapshot(undefined);
      return;
    }
    // Leaving the tab stops observation only. The server owns the submitted job.
    pending.current = true;
    setSubmitting(true);
    const next = await requestStatus({
      method: "POST", body: "{}", headers: { "Content-Type": "application/json" }, keepalive: true,
    }).catch(() => null);
    setSnapshot({ scope, result: next });
    pending.current = false;
    setSubmitting(false);
  }

  const message = submitting ? "正在提交更新…" : describe(result);
  const attention = result === null || state === "failed" || state === "dirty" || state === "stale";
  const summaryTone = result === null || state === "failed"
    ? styles.summaryFailure
    : attention ? styles.summaryAttention : undefined;
  const title = <h2>交易库索引</h2>;
  const time = lastSuccess && <time dateTime={timestamp}>交易索引上次成功更新于 {lastSuccess}</time>;
  if (compact) return (
    <section className={styles.summary} aria-label="交易库索引">
      <span className={styles.summaryTitle}>{title}</span>
      <span role="status" className={`${styles.summaryStatus} ${summaryTone ?? ""}`}>
        {state === "dirty" && !result?.marketBadgesOnly && !submitting ? "需要更新" : message}
      </span>
      <span className={styles.summaryScope}>实盘 · 全部账户</span>
      {time && <span className={styles.summaryTime}>{time}</span>}
      <button type="button" onClick={onManage}>管理索引 ›</button>
    </section>
  );

  return (
    <section className={styles.card} aria-label="交易库索引">
      <div className={styles.heading}>{title}<span>实盘 · 全部账户</span></div>
      <div className={styles.body}>
        <div id={statusId} tabIndex={-1} className={styles.status} role="status" aria-atomic="true">
          <strong className={result === null || state === "failed" ? styles.failure : attention ? styles.attention : undefined}>{message}</strong>
          <p>仅整理已导入交易，不下载行情，不修改成交。</p>
          {time}
        </div>
        {state === "ready" && onOpenLibrary
          ? <button type="button" className={styles.action} onClick={onOpenLibrary}>返回交易库 ›</button>
          : <button type="button" disabled={disabled} aria-describedby={statusId}
            className={styles.action} onClick={update}>{action}</button>}
      </div>
    </section>
  );
}
