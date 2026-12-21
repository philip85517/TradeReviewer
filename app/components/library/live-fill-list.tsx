"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { reviewState, type ReviewQueueItem } from "../../lib/reviews/review-queue";
import type { LiveDirectoryModel } from "../../lib/trades/live-directory-client";
import { buildLiveFills, liveFillPage, type LiveFillPage } from "../../lib/trades/live-fills";
import type { TradeLibraryBrowseState } from "./library-browse-state";
import { LiveFillTable } from "./live-fill-table";

type Props = {
  browse: TradeLibraryBrowseState;
  update: (patch: Partial<TradeLibraryBrowseState>) => void;
  directory?: LiveDirectoryModel;
  revision?: string;
  rows: ReviewQueueItem[];
  activity?: { from: string | null; to: string | null } | null;
  children: ReactNode;
};

type ExpandedFillScope = NonNullable<TradeLibraryBrowseState["expandedFill"]> & {
  accountId?: string;
  episodeIds?: readonly string[];
};

// A directory page is scoped to one publication. Never combine a late or
// stale page response with another account, review revision or filter.
function useIndexedPage(first: LiveFillPage | undefined, revision: string | undefined, page: number) {
  const [read, setRead] = useState<{revision: string; page: number; result?: LiveFillPage}>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!revision || !first || page === 1) return;
    const request = new AbortController();
    const params = new URLSearchParams({ fillPage: String(page), revision });
    void fetch(`/api/storage/live-directory?${params}`, { signal: request.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw Error("目录已变化");
        const result: LiveFillPage = await response.json();
        if (result.page !== page || result.total !== first.total || !Array.isArray(result.rows)) throw Error("页码已变化");
        if (!request.signal.aborted) setRead({revision, page, result});
      }).catch(() => {
        if (!request.signal.aborted) setRead({revision, page});
      });
    return () => request.abort();
  }, [first, revision, page, attempt]);
  const current = read && read.revision === revision && read.page === page ? read : undefined;
  return {
    result: page === 1 ? first : current?.result,
    error: current && !current.result,
    retry: () => { setRead(undefined); setAttempt(n => n + 1); },
  };
}

export function LiveFillList({ browse, update, directory, revision, rows, activity, children }: Props) {
  const { fillPage = 1, fillRange, fillDescending = false, expandedFill } = browse;
  const indexed = useIndexedPage(directory?.fillPage, revision, fillPage);
  const from = activity?.from ?? "";
  const to = activity?.to ?? "";
  const fills = useMemo(() => directory ? undefined : buildLiveFills(rows).filter(({ tradingDate: day }) =>
    (!from || day >= from) && (!to || day <= to) &&
    (!fillRange || (day >= fillRange.from && day <= fillRange.to))), [directory, rows, from, to, fillRange]);
  const page = fills ? liveFillPage(fills, fillPage, fillDescending) : indexed.result;
  const instruments = useMemo(() => new Map(directory
    ? directory.instruments.map(({ instrument }) => [instrument.id, instrument] as const)
    : rows.map(({ entry }) => [entry.instrument.id, entry.instrument] as const)), [directory, rows]);
  const statuses = useMemo(() => new Map(directory
    ? directory.ordered.map(row => [row.episodeId, row.state] as const)
    : rows.map(({ item }) => [item.episode.id, reviewState(item)] as const)), [directory, rows]);
  function changePage(next: number) {
    update({ fillPage: next, expandedFill: undefined });
  }
  useEffect(() => {
    if (page && page.page !== fillPage) update({ fillPage: page.page, expandedFill: undefined });
  }, [page, fillPage, update]);
  if (!page) return indexed.error ? (
    <div className="library-empty" role="alert">成交页读取失败或目录已变化，请重试或刷新交易库。
      <button type="button" onClick={indexed.retry}>重试读取</button>
      <button type="button" onClick={() => changePage(1)}>返回第一页</button>
    </div>
  ) : <p className="library-empty" role="status">正在读取第 {fillPage} 页成交…</p>;
  return (
    <LiveFillTable
      page={page} busy={false} instrument={fill => instruments.get(fill.instrumentId)!}
      state={fill => {
        const states = fill.episodeIds.map(id => statuses.get(id) ?? "pending");
        return states.includes("pending") ? "pending" : states.includes("deferred") ? "deferred" : "completed";
      }}
      from={fillRange?.from ?? ""} to={fillRange?.to ?? ""}
      onDates={(start, end) => update({ fillRange: start && end ? {from: start, to: end} : undefined })}
      descending={fillDescending} onSort={() => update({ fillDescending: !fillDescending })}
      expandedId={expandedFill?.id}
      onToggle={(fill) => {
        const current = expandedFill as ExpandedFillScope | undefined;
        const next: ExpandedFillScope | undefined = current?.id === fill.id
          ? undefined
          : {
            id: fill.id,
            instrumentId: fill.instrumentId,
            accountId: fill.accountId,
            episodeIds: fill.episodeIds,
          };
        // The browse state is shared with the stock-round view. Keep the
        // fill's exact episode/account scope on that existing selection so the
        // adjacent stock view cannot broaden it to every round for the symbol.
        update({ expandedFill: next as TradeLibraryBrowseState["expandedFill"] });
      }}
      onPage={changePage}
    >
      {children}
    </LiveFillTable>
  );
}
