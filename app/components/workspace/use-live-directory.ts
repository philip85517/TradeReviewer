"use client";

import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { overlayStoredInstrumentMetadata } from "../../lib/reviews/instrument-display-overlay";
import { DEFAULT_SHARED_SCOPE, filterEntriesBySharedScope } from "../../lib/reviews/shared-scope";
import type { LiveDirectoryBootstrap } from "../../lib/storage/sqlite-contracts";
import type { InstrumentTradeSummary } from "../../lib/trades/instruments";
import { compareTradeLibraryEntries, type TradeLibraryEntry } from "../../lib/trades/library";
import type { LiveDetail } from "../../lib/trades/live-directory";
import { decodeLiveDetail, projectLiveDetail, projectLiveDirectory, revalueLiveDirectory, type LiveDirectoryModel } from "../../lib/trades/live-directory-client";

export class DirectoryExpired extends Error {}

type Detail = ReturnType<typeof decodeLiveDetail>;
type Snapshot = { details: Detail[]; error?: string };
type DirectoryResult = {
  model: LiveDirectoryModel | undefined;
  entries: TradeLibraryEntry[];
  requireStock: (id: string) => Promise<void>;
  summaries: InstrumentTradeSummary[];
  error?: string;
};

// One cache per bootstrap publication. Keep decoded facts, never an already
// consumed wire response or the prices/reviews at the time of the request.
function detailCache(page: LiveDirectoryBootstrap | undefined) {
  const requests = new Map<string, Promise<void>>();
  const listeners = new Set<() => void>();
  let snapshot: Snapshot = { details: [] };
  let controller = new AbortController();
  let latestId: string | undefined;

  function publish(next: Snapshot) {
    snapshot = next;
    listeners.forEach(listener => listener());
  }

  async function load(id: string, signal: AbortSignal) {
    const directory = page?.liveDirectory;
    const stock = directory?.stocks.find(item => directory.instruments[item.instrument].instrument.id === id);
    if (!page || !directory || !stock) throw Error("当前目录中找不到该标的。");
    const target = directory.instruments[stock.instrument].instrument;
    const params = new URLSearchParams({ instrumentId: id, revision: page.liveDirectoryRevision });
    const response = await fetch(`/api/storage/live-directory?${params}`, { signal, cache: "no-store" });
    if (response.status === 409) throw new DirectoryExpired("交易目录已变化，请刷新页面后重试。");
    if (!response.ok) throw Error("交易明细读取失败，请重试。");
    let detail: Detail;
    try {
      const wire = await response.json() as LiveDetail;
      signal.throwIfAborted();
      detail = decodeLiveDetail(wire, target);
      const episodes = new Set(detail.facts.flatMap(fact => fact.episodes.map(item => item.episode.id)));
      if (stock.rows.some(index => !episodes.has(directory.rows[index].episodeId))) throw Error("Missing episode");
    } catch {
      throw Error("交易明细与当前目录不符，请刷新页面后重试。");
    }
    publish({ ...snapshot, details: [...snapshot.details, detail] });
  }

  // The first read validates the directory and detail in one transaction.
  // Every later explicit open (including one joining a slow first read) has
  // its own freshness check. Never re-decode the same fills on a cache hit.
  async function confirmExisting(request: Promise<void>, signal: AbortSignal) {
    await request;
    signal.throwIfAborted();
    // A saved review can change the directory without changing the fills.
    if (!page) throw new DirectoryExpired("交易目录已变化");
    const params = new URLSearchParams({ checkRevision: page.liveDirectoryRevision });
    const response = await fetch(`/api/storage/live-directory?${params}`, { signal, cache: "no-store" });
    signal.throwIfAborted();
    if (response.status === 409) throw new DirectoryExpired("交易目录已变化");
    if (response.status !== 204) throw Error("无法校验交易目录，请重试。");
  }

  function requireStock(id: string): Promise<void> {
    const { signal } = controller;
    if (signal.aborted) return Promise.reject(signal.reason);
    latestId = id;
    if (snapshot.error) publish({ details: snapshot.details });
    const existing = requests.get(id);
    if (existing) return confirmExisting(existing, signal);
    const pending = load(id, signal).catch(error => {
      signal.throwIfAborted();
      requests.delete(id);
      if (latestId === id) publish({ details: snapshot.details, error: error.message });
      throw error;
    });
    requests.set(id, pending);
    return pending;
  }

  return {
    requireStock,
    read: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    attach() {
      if (controller.signal.aborted) controller = new AbortController();
      return () => {
        controller.abort();
        requests.clear();
        snapshot = { details: [] };
      };
    },
  };
}

type DirectoryInputs = Parameters<typeof projectLiveDirectory>[1];

function directorySelector(page: LiveDirectoryBootstrap, base: Omit<DirectoryInputs, "projections" | "candles" | "statuses">) {
  let committed: LiveDirectoryModel | undefined;
  return {
    select(projections: DirectoryInputs["projections"], candles: DirectoryInputs["candles"]) {
      const input = { ...base, projections, candles };
      return committed
        ? revalueLiveDirectory(page.liveDirectory, committed, input)
        : projectLiveDirectory(page.liveDirectory, input);
    },
    commit(model: LiveDirectoryModel) {
      committed = model;
    },
  };
}

export function useLiveDirectory(
  page: LiveDirectoryBootstrap | undefined,
  { metadata, reviews, recalls, fx, projections, candles, statuses }: DirectoryInputs,
): DirectoryResult {
  const cache = useMemo(() => detailCache(page), [page]);
  useLayoutEffect(() => cache.attach(), [cache]);
  const { details, error } = useSyncExternalStore(cache.subscribe, cache.read, cache.read);
  const selector = useMemo(() => page && directorySelector(page, { metadata, reviews, recalls, fx }),
    [page, metadata, reviews, recalls, fx]);
  const model = useMemo(() => selector?.select(projections, candles), [selector, projections, candles]);
  useLayoutEffect(() => {
    if (model) selector?.commit(model);
  }, [selector, model]);
  const summaries = useMemo(() => overlayStoredInstrumentMetadata(details.map(detail => detail.summary), metadata),
    [details, metadata]);
  const entries = useMemo(() => {
    const projected = details.flatMap(({ facts }, i) => projectLiveDetail(facts, summaries[i].instrument,
      { metadata, reviews, recalls, projections, candles, statuses }));
    return filterEntriesBySharedScope(projected.sort(compareTradeLibraryEntries), DEFAULT_SHARED_SCOPE);
  }, [details, summaries, metadata, reviews, recalls, projections, candles, statuses]);
  return { model, entries, summaries, requireStock: cache.requireStock, error };
}
