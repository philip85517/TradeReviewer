"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { TradeLibraryEntry } from "../../lib/trades/library";
import { resolvedEpisodeTradeNatureOf } from "../../lib/trades/nature-resolution";
import type { TradeReviewWorkspaceProps } from "../trade-review-workspace";
import { HoldingReviewEntry } from "./holding-review-entry";

import type { StrategyAttributionResponse } from "../../lib/insights/strategy-attribution";
import styles from "./account-recovery.module.css";

export type StrategyReviewTarget = { episodeId: string; versionId: string };

function StrategyReviewEntry({ target, instrumentId, accounts, entries, onOpen, onReturn }: {
  target: StrategyReviewTarget;
  instrumentId?: string;
  accounts: string[];
  entries: readonly TradeLibraryEntry[];
  onOpen: (instrumentId: string, episodeId: string) => boolean;
  onReturn: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const opened = useRef(false);
  const open = useEffectEvent(() => {
    if (opened.current) return;
    const candidates = entries.filter(row => row.instrument.id === instrumentId)
      .flatMap(row => row.episodes.map(item => item.episode))
      .filter(episode => episode.id === target.episodeId && accounts.length === 1 &&
        episode.accountId === accounts[0] && resolvedEpisodeTradeNatureOf(episode) === "live");
    if (instrumentId && candidates.length === 1 && onOpen(instrumentId, target.episodeId)) {
      opened.current = true;
    } else setFailed(true);
  });
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ strategyVersionId: target.versionId });
    void fetch("/api/strategy/attribution?" + params, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const data: StrategyAttributionResponse = await response.json();
        if (controller.signal.aborted) return;
        if (data.episodes.some(row => row.episodeId === target.episodeId && row.strategyVersionId === target.versionId &&
          row.accountId === accounts[0] && row.instrumentId === instrumentId)) open();
        else setFailed(true);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [accounts, instrumentId, target.episodeId, target.versionId]);
  return <main className={styles.root}>
    <section className={styles.card}>
      <h1 className={styles.title}>关联实盘复盘</h1>
      {failed ? <p role="alert" className={styles.alert}>当前成交与所选回合不一致，请返回策略重新选择。</p>
        : <p role="status" className={styles.status}>正在打开复盘…</p>}
      <button className={styles.action} onClick={onReturn}>返回策略</button>
    </section>
  </main>;
}

export function DirectReviewEntry({ entry, entries, selectRoom, scopeRevision, openLibraryEpisode, opened }: {
  entry: NonNullable<TradeReviewWorkspaceProps["homeLibraryEntry"]>;
  entries: readonly TradeLibraryEntry[];
  selectRoom: (room: "home" | "strategy") => void;
  scopeRevision: () => string | undefined;
  openLibraryEpisode: (instrumentId: string, episodeId: string, scopeKey?: string, view?: "dashboard" | "library") => boolean;
  opened: (source: "home" | "strategy", episodeId: string) => void;
}) {
  function open(source: "home" | "strategy", instrumentId: string, episodeId: string) {
    if (!openLibraryEpisode(instrumentId, episodeId, undefined, source === "home" ? "dashboard" : "library")) return false;
    opened(source, episodeId);
    return true;
  }
  if (entry.strategyReview) return <StrategyReviewEntry target={entry.strategyReview} accounts={entry.accounts}
    entries={entries} instrumentId={entry.instrumentId} onReturn={() => selectRoom("strategy")}
    onOpen={(instrumentId, episodeId) => open("strategy", instrumentId, episodeId)} />;
  return <HoldingReviewEntry entry={entry} entries={entries} onHome={() => selectRoom("home")}
    onOpen={target => Boolean(target.scopeRevision && scopeRevision() === target.scopeRevision &&
      open("home", target.instrumentId, target.episodeId))} />;
}
