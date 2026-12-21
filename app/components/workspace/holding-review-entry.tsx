"use client";

import { useEffect, useEffectEvent, useState } from "react";
import type { resolveHoldingReview } from "../../lib/home/holding-review";
import { resolvedEpisodeTradeNatureOf } from "../../lib/trades/nature-resolution";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import type { TradeReviewWorkspaceProps } from "../trade-review-workspace";
import { fullRead } from "../home/full-client";
import styles from "./account-recovery.module.css";

type Target = ReturnType<typeof resolveHoldingReview>;
type Entry = NonNullable<TradeReviewWorkspaceProps["homeLibraryEntry"]>;

export function HoldingReviewEntry({ entry, entries, onOpen, onHome }: {
  entry: Entry;
  entries: readonly TradeLibraryEntry[];
  onOpen: (target: Target) => boolean;
  onHome: () => void;
}) {
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const { holdingId, version } = entry.holdingReview!;
  const [accountId] = entry.accounts;
  const valid = Boolean(entry.returnTo === "/home" && !entry.notice && holdingId && version &&
    entry.accounts.length === 1 && entry.instrumentId && !entry.from && !entry.to);

  // Validate against the publication actually installed by the workspace. A
  // correction can land between the scoped bootstrap and the identity read.
  const open = useEffectEvent((target: Target) => {
    if (target.releaseId !== version || target.holdingId !== holdingId || target.accountId !== accountId ||
        target.instrumentId !== entry.instrumentId || target.market !== entry.market) return false;
    const candidates = entries.filter(row => row.instrument.id === target.instrumentId)
      .flatMap(row => row.episodes.map(({ episode }) => episode))
      .filter(episode => episode.accountId === accountId && episode.status === "open" &&
        resolvedEpisodeTradeNatureOf(episode) === "live" && episode.id === target.episodeId);
    const [episode] = candidates;
    const ids = new Set(target.executionIds);
    return candidates.length === 1 && ids.size > 0 && ids.size === episode.executions.length &&
      episode.executions.every(execution => ids.has(execution.id)) && onOpen(target);
  });

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    void fullRead<Target>("holding-review", { version, holdingId, accountId }, controller.signal)
      .then(target => {
        if (!controller.signal.aborted && !open(target)) setError("持仓与最新成交不一致，请返回首页重新选择。");
      }).catch(reason => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "持仓读取失败，请重试。");
      });
    return () => controller.abort();
  }, [accountId, holdingId, version, valid, attempt]);

  const message = valid ? error : "持仓入口信息不完整，请返回首页重新选择。";
  return <main className={styles.root} aria-labelledby="holding-review-heading">
    <section className={styles.card}>
      <h1 className={styles.title} id="holding-review-heading">持仓复盘</h1>
      {message ? <p role="alert" className={styles.alert}>{message}</p>
        : <p role="status" className={styles.status}>正在核对持仓与成交…</p>}
      <div className={styles.actions}>
        {valid && error && <button className={styles.action} onClick={() => { setError(""); setAttempt(n => n + 1); }}>重试</button>}
        <button className={styles.action} onClick={onHome}>返回我的交易室</button>
      </div>
    </section>
  </main>;
}
