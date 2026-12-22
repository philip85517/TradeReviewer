"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { StrategyDefinition } from "../../lib/contracts/strategy";
import type { StrategyAttributionEpisode, StrategyAttributionResponse } from "../../lib/insights/strategy-attribution";

const returnKey = "strategy:review-return";
type Position = { strategy: string; version: string; episode: string; scroll: number };

export function readReviewPosition(): Position | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(returnKey) ?? "null");
    if (!value || (history.state?.strategyReview !== value.episode &&
      new URLSearchParams(location.search).get("reviewReturn") !== value.episode)) return;
    return value;
  } catch { return; }
}

export function LinkedReviews({ definition, position, close }: {
  definition: StrategyDefinition;
  position?: Position;
  close: () => void;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<StrategyAttributionEpisode[]>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ strategyId: definition.id });
    void fetch("/api/strategy/attribution?" + params, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const data: StrategyAttributionResponse = await response.json();
        if (!controller.signal.aborted) setRows(data.episodes.filter(row => row.strategyId === definition.id));
      }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [definition.id, attempt]);

  const target = rows?.findIndex(row => row.episodeId === position?.episode && row.strategyVersionId === position.version);
  useLayoutEffect(() => {
    if (!position || target === undefined || !list.current) return;
    list.current.scrollTop = position.scroll;
    const button = list.current.querySelectorAll("button")[target];
    (button ?? dialog.current?.querySelector("button"))?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "nearest" });
  }, [position, target]);

  function open(row: StrategyAttributionEpisode) {
    if (!row.strategyVersionId) return;
    const saved: Position = { strategy: definition.id, version: row.strategyVersionId,
      episode: row.episodeId, scroll: list.current?.scrollTop ?? 0 };
    try {
      sessionStorage.setItem(returnKey, JSON.stringify(saved));
      history.replaceState({ ...history.state, strategyReview: saved.episode }, "");
    } catch { /* Navigation is still possible with storage disabled. */ }
    const params = new URLSearchParams({ strategyReview: row.episodeId, strategyVersion: row.strategyVersionId,
      instrument: row.instrumentId, accounts: JSON.stringify([row.accountId]) });
    router.push("/trades?" + params);
  }

  return <dialog data-element-id="STRATEGY-RECALL-RETURN" className="st-linked" ref={dialog} aria-labelledby="st-linked-title" onCancel={close}>
    <header><h2 id="st-linked-title">关联实盘复盘</h2><button onClick={close}>关闭</button></header>
    <p>{definition.name} · 所有版本的已完成回合</p>
    {error ? <p role="alert">无法读取关联回合。<button onClick={() => { setError(false); setAttempt(v => v + 1); }}>重试</button></p>
      : !rows ? <p role="status">正在读取关联回合…</p>
      : position && target === -1 ? <p role="status">原回合已不在当前列表中。</p>
      : !rows.length && <p role="status">尚无关联的实盘复盘。可在买入前判断中选择此策略，完成复盘后在这里查看。</p>}
    <div className="st-linked-list" ref={list}>
      {rows?.map(row => <div key={row.episodeId}>
        <span>{row.instrumentName} · {row.instrumentSymbol}<small>{row.startedAt?.slice(0, 10) ?? "日期未知"} · {row.currency ?? "币种未知"} · v{row.strategyVersion}</small></span>
        <button onClick={() => open(row)} aria-label={`查看复盘 ${row.instrumentName} ${row.startedAt?.slice(0, 10) ?? ""} v${row.strategyVersion}`}>查看复盘</button>
      </div>)}
    </div>
  </dialog>;
}
