"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { reviewState, type ReviewQueueItem } from "../../lib/reviews/review-queue";
import type { LiveDirectoryModel } from "../../lib/trades/live-directory-client";
import { buildLiveFills, liveFillPage, LIVE_FILL_PAGE_SIZE, type LiveFillPage } from "../../lib/trades/live-fills";
import type { TradeLibraryBrowseState } from "./library-browse-state";
import { LiveFillTable } from "./live-fill-table";

type Props = {
  browse: TradeLibraryBrowseState;
  update: (patch: Partial<TradeLibraryBrowseState>) => void;
  directory?: LiveDirectoryModel;
  revision?: string;
  rows: ReviewQueueItem[];
  activity?: { from: string | null; to: string | null } | null;
  onFilteredEpisodeIds?: (episodeIds: string[] | undefined) => void;
  children: ReactNode;
};

type ExpandedFillScope = NonNullable<TradeLibraryBrowseState["expandedFill"]> & {
  accountId?: string;
  episodeIds?: readonly string[];
};

// A directory page is scoped to one publication. Never combine a late or
// stale page response with another account, review revision or filter.
function useIndexedPage(
  first: LiveFillPage | undefined,
  revision: string | undefined,
  page: number,
  options: { descending: boolean; from?: string; to?: string },
) {
  const [read, setRead] = useState<{key: string; result?: LiveFillPage}>();
  const [attempt, setAttempt] = useState(0);
  const key = `${revision ?? ""}|${page}|${options.descending ? "1" : "0"}|${options.from ?? ""}|${options.to ?? ""}`;
  useEffect(() => {
    if (!revision || !first || (!options.descending && !options.from && !options.to && page === 1)) return;
    const request = new AbortController();
    const params = new URLSearchParams({ fillPage: String(page), revision });
    if (options.descending) params.set("descending", "1");
    if (options.from) params.set("from", options.from);
    if (options.to) params.set("to", options.to);
    void fetch(`/api/storage/live-directory?${params}`, { signal: request.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw Error("目录已变化");
        const result: LiveFillPage = await response.json();
        const lastPage = Math.max(1, Math.ceil(result.total / LIVE_FILL_PAGE_SIZE));
        const expectedPage = Math.min(page, lastPage);
        if (result.page !== expectedPage || !Number.isSafeInteger(result.total) || result.total < 0 || !Array.isArray(result.rows)) throw Error("页码已变化");
        if (!request.signal.aborted) setRead({key, result});
      }).catch(() => {
        if (!request.signal.aborted) setRead({key});
      });
    return () => request.abort();
  }, [first, revision, page, key, options.descending, options.from, options.to, attempt]);
  const current = read?.key === key ? read : undefined;
  const sameRevision = read?.key.startsWith(`${revision ?? ""}|`) ?? false;
  return {
    result: !options.descending && !options.from && !options.to && page === 1 ? first : current?.result,
    fallback: sameRevision ? read?.result ?? first : first,
    error: current && !current.result,
    retry: () => { setRead(undefined); setAttempt(n => n + 1); },
  };
}

export function LiveFillList({ browse, update, directory, revision, rows, activity, onFilteredEpisodeIds, children }: Props) {
  const { fillPage = 1, fillRange, fillDescending = false, expandedFill } = browse;
  const indexed = useIndexedPage(directory?.fillPage, revision, fillPage, {
    descending: fillDescending,
    from: fillRange?.from,
    to: fillRange?.to,
  });
  const from = activity?.from ?? "";
  const to = activity?.to ?? "";
  const fills = useMemo(() => directory ? undefined : buildLiveFills(rows).filter(({ tradingDate: day }) =>
    (!from || day >= from) && (!to || day <= to) &&
    (!fillRange || (day >= fillRange.from && day <= fillRange.to))), [directory, rows, from, to, fillRange]);
  const page = fills ? liveFillPage(fills, fillPage, fillDescending) : indexed.result;
  useEffect(() => {
    onFilteredEpisodeIds?.(directory && fillRange ? page?.episodeIds : undefined);
  }, [directory, fillRange, onFilteredEpisodeIds, page]);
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
  const tablePage = page ?? indexed.fallback ?? liveFillPage([], 1);
  useEffect(() => {
    // A restored fill is provisional until the exact page for the current
    // range is available. Do not let an old history entry expand a different
    // fill or a partial episode set.
    if (!page || !expandedFill) return;
    const fill = page.rows.find(row => row.id === expandedFill.id);
    const expected = [...((expandedFill as ExpandedFillScope).episodeIds ?? [])].sort();
    const actual = [...(fill?.episodeIds ?? [])].sort();
    if (!fill || fill.instrumentId !== expandedFill.instrumentId || fill.accountId !== (expandedFill as ExpandedFillScope).accountId ||
        expected.length !== actual.length ||
        expected.some((id, index) => id !== actual[index])) {
      update({ expandedFill: undefined });
    }
  }, [expandedFill, page, update]);
  const errorMessage = !page && indexed.error ? (
    <>成交页读取失败或目录已变化，请重试或刷新交易库。
      <button type="button" data-live-fill-retry onClick={indexed.retry}>重试读取</button>
      <button type="button" data-live-fill-first onClick={() => changePage(1)}>返回第一页</button>
    </>
  ) : undefined;
  return (
    <LiveFillTable
      page={tablePage} busy={!page} instrument={fill => instruments.get(fill.instrumentId)!}
      status={errorMessage}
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
