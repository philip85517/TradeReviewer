import { createElement, StrictMode, useEffect, useRef, useState } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { InstrumentLookup, ResolvedInstrument } from "../instruments/metadata-contracts";
import type { InstrumentMetadataRepository } from "../storage/instrument-metadata-repository";
import type { StoredInstrument } from "../storage/sqlite-contracts";
import {
  chunkLocalizedMetadataLookups,
  LocalizedMetadataHydrationQueue,
  mergeLocalizedMetadata,
  mergeLocalizedMetadataFailures,
  type LocalizedMetadataHydrationOutcome,
  missingLocalizedMetadataLookups,
} from "./localized-metadata-hydration";

const localizedName = {
  name: "闪迪",
  locale: "zh-CN" as const,
  source: "tencent",
  resolvedAt: "2026-09-12T00:00:00.000Z",
};

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
async function waitFor(assertion: () => void) {
  for (let i = 0; i < 150; i += 1) {
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    try { assertion(); return; } catch { /* Advance virtual time until settled. */ }
  }
  assertion();
}

function instrument(
  overrides: Partial<StoredInstrument> = {},
): StoredInstrument {
  return {
    id: "US:SNDK",
    market: "US",
    symbol: "SNDK",
    name: "SanDisk Corporation",
    currency: "USD",
    ...overrides,
  };
}

describe("localized metadata hydration selection", () => {
  it("requeues an actual resolver batch after cancellation without publishing", async () => {
    const rows = Array.from({ length: 4 }, (_, i) => instrument({ id: `US:A${i}`, symbol: `A${i}` }));
    const attempted = new Set<string>();
    const queue = new LocalizedMetadataHydrationQueue(attempted);
    const controller = new AbortController();
    const progress = vi.fn();
    const settled = vi.fn();
    const fetcher: typeof fetch = async (_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
    });
    queue.enqueue(rows);
    const run = queue.run({ repository: {} as never, fetcher, signal: controller.signal,
      reload: async () => rows, onProgress: progress, onSettled: settled });
    controller.abort();
    await run;
    expect(progress).not.toHaveBeenCalled();
    expect(settled).not.toHaveBeenCalled();
    expect(queue.pendingCount).toBe(4);
    expect(attempted.size).toBe(0);
    const reloaded: string[][] = [];
    const requests: string[] = [];
    const resumed = queue.run({ repository: {} as never, signal: new AbortController().signal,
      fetcher: async input => { requests.push(new URL(String(input), "http://localhost").searchParams.get("symbol")!); return new Response('{}', { status: 404 }); },
      reload: async ids => { reloaded.push(ids); return rows.filter(row => ids.includes(row.id)); }, onProgress: progress });
    await vi.advanceTimersByTimeAsync(30_000);
    await resumed;
    expect(requests).toEqual(["A0", "A1", "A2", "A3"]);
    expect(reloaded).toEqual([["US:A0"], ["US:A1"], ["US:A2"], ["US:A3"]]);
    expect(progress.mock.calls.map(([published]) => published.map((row: StoredInstrument) => row.id))).toEqual([["US:A0"], ["US:A1"], ["US:A2"], ["US:A3"]]);
    expect([...attempted]).toEqual(rows.map(row => row.id));
    expect(queue.pendingCount).toBe(0);
  });
  it("serializes actual resolver requests while completing the canonical batch", async () => {
    const rows = Array.from({ length: 4 }, (_, i) => instrument({ id: `US:Q${i}`, symbol: `Q${i}` }));
    const attempted = new Set<string>();
    const queue = new LocalizedMetadataHydrationQueue(attempted);
    const calls: string[] = [];
    let active = 0;
    let peak = 0;
    const fetcher: typeof fetch = async (input) => {
      active += 1;
      peak = Math.max(peak, active);
      calls.push(new URL(String(input), "http://localhost").searchParams.get("symbol")!);
      await new Promise(resolve => setTimeout(resolve, 10));
      active -= 1;
      return new Response(JSON.stringify({ error: { code: "no-data", message: "none" } }), { status: 404 });
    };
    const reloaded: string[][] = [];
    queue.enqueue(rows);
    const run = queue.run({ repository: {} as never, fetcher, signal: new AbortController().signal,
      reload: async ids => { reloaded.push(ids); return rows.filter(row => ids.includes(row.id)); }, onProgress: () => undefined });
    await vi.advanceTimersByTimeAsync(100);
    await run;
    expect(peak).toBe(1);
    expect(calls).toEqual(rows.map(row => row.symbol));
    expect(reloaded).toEqual([["US:Q0"], ["US:Q1"], ["US:Q2"], ["US:Q3"]]);
    expect([...attempted]).toEqual(rows.map(row => row.id));
    expect(queue.pendingCount).toBe(0);
  });
  it("selects legacy US/HK rows, skips Chinese names and cached overlays, and deduplicates IDs", () => {
    expect(missingLocalizedMetadataLookups([
      instrument(),
      instrument({ name: "腾讯控股", symbol: "0700", id: "HK:0700", market: "HK", currency: "HKD" }),
      instrument({ symbol: "AAPL", id: "US:AAPL", name: "Apple Inc." }),
      instrument({ symbol: "MSFT", id: "US:MSFT", name: "Microsoft", localizedName }),
      instrument({ symbol: "NVDA", id: "US:NVDA", name: "NVIDIA", metadata: {
        market: "US",
        symbol: "NVDA",
        name: "NVIDIA Corporation",
        localizedName,
        assetType: "stock",
        source: "nasdaq",
        confidence: "official",
        resolvedAt: "2026-09-12T00:00:00.000Z",
      } }),
      instrument(),
    ])).toEqual([
      { market: "US", symbol: "SNDK" },
      { market: "US", symbol: "AAPL" },
    ]);
  });

  it("honors fresh failed attempts only for the matching provider", () => {
    vi.setSystemTime(Date.parse("2026-11-30T12:00:00Z"));
    const base = instrument({ metadata: { market: "US", symbol: "SNDK", name: "SanDisk", assetType: "stock", source: "nasdaq", confidence: "official", resolvedAt: "2026-11-29T00:00:00Z", localizedNameLookup: { source: "nasdaq", checkedAt: "2026-11-30T11:00:00Z" } } });
    expect(missingLocalizedMetadataLookups([base])).toEqual([]);
    expect(missingLocalizedMetadataLookups([{ ...base, metadata: { ...base.metadata!, source: "tencent" } }])).toHaveLength(1);
    expect(missingLocalizedMetadataLookups([{ ...base, metadata: { ...base.metadata!, localizedNameLookup: { source: "nasdaq", checkedAt: "2026-11-28T11:00:00Z" } } }])).toHaveLength(1);
  });

  it("merges failed lookup provider and TTL without replacing current rows", () => {
    vi.setSystemTime(Date.parse("2026-11-30T12:00:00Z"));
    const old = instrument({ name: "Current Original", metadata: { market: "US", symbol: "SNDK", name: "Original metadata", assetType: "stock", source: "nasdaq", confidence: "official", resolvedAt: "2026-01-01T00:00:00Z" } });
    const unrelated = instrument({ id: "US:NEW", symbol: "NEW", name: "New inventory" });
    const incoming = instrument({ name: "Stale Original", currency: "HKD", metadata: { ...old.metadata!, source: "tencent", localizedNameLookup: { source: "tencent", checkedAt: "2026-11-30T11:00:00Z" } } });
    const result = mergeLocalizedMetadata([old, unrelated], [incoming, instrument({ id: "US:FOREIGN" })]);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ name: "Current Original", currency: "USD", metadata: { name: "Original metadata", source: "nasdaq", confidence: "official", resolvedAt: "2026-01-01T00:00:00Z", localizedNameLookup: { source: "tencent", checkedAt: "2026-11-30T11:00:00Z" } } });
    expect(result[1]).toBe(unrelated);
    expect(missingLocalizedMetadataLookups([result[0]])).toHaveLength(1);
    const matching = { ...incoming, metadata: { ...incoming.metadata!, localizedNameLookup: { ...incoming.metadata!.localizedNameLookup!, source: "nasdaq" as const } } };
    const matched = mergeLocalizedMetadata([old], [matching])[0];
    expect(matched.metadata?.source).toBe("nasdaq");
    expect(missingLocalizedMetadataLookups([matched])).toEqual([]);
    expect(mergeLocalizedMetadata([old], [{ ...incoming, market: "HK" }])[0]).toBe(old);
    const success = { ...incoming, localizedName, metadata: { ...incoming.metadata!, localizedName } };
    const merged = mergeLocalizedMetadata([old], [success])[0];
    expect(merged.localizedName).toEqual(localizedName);
    expect(merged.metadata?.localizedNameLookup).toEqual(incoming.metadata!.localizedNameLookup);
    const newerName = { ...localizedName, name: "更新名称", resolvedAt: "2026-11-30T11:30:00Z" };
    expect(mergeLocalizedMetadata([{ ...old, localizedName: newerName }], [success])[0].localizedName).toEqual(newerName);
  });

  it("chunks hydration so a large legacy set is progressively refreshable", () => {
    const lookups = Array.from({ length: 25 }, (_, index) => ({
      market: "US" as const,
      symbol: `T${index}`,
    }));
    expect(chunkLocalizedMetadataLookups(lookups, 12).map((chunk) => chunk.length)).toEqual([12, 12, 1]);
  });

  it("dispatches every legacy row and reloads only completed canonical batches", async () => {
    const instruments = Array.from({ length: 25 }, (_, index) => instrument({
      id: `US:T${index}`,
      symbol: `T${index}`,
      name: `Ticker ${index}`,
    }));
    const attempted = new Set<string>();
    const queue = new LocalizedMetadataHydrationQueue(attempted);
    const calls: string[][] = [];
    const reloadIds: string[][] = [];
    const resolver = vi.fn(async (batch: InstrumentLookup[]) => {
      calls.push(batch.map(({ symbol }) => symbol));
      return {
        resolved: new Map(),
        unresolved: new Map(),
        cacheHits: 0,
        backgroundRefresh: Promise.resolve(),
      };
    });

    function EffectHarness() {
      const [current, setCurrent] = useState(instruments);
      const queueRef = useRef(queue);
      useEffect(() => {
        queueRef.current.enqueue(current);
      }, [current]);
      useEffect(() => {
        const controller = new AbortController();
        void queueRef.current.run({
          repository: {} as never,
          signal: controller.signal,
          reload: async (ids) => {
            reloadIds.push(ids);
            return instruments;
          },
          onProgress: setCurrent,
          resolver,
        });
        return () => controller.abort();
      }, []);
      return null;
    }

    render(createElement(EffectHarness));
    await waitFor(() => expect(resolver).toHaveBeenCalledTimes(3));
    expect(calls.map((batch) => batch.length)).toEqual([12, 12, 1]);
    expect(calls.flat()).toHaveLength(25);
    expect(new Set(calls.flat()).size).toBe(25);
    expect(queue.pendingCount).toBe(0);
    await waitFor(() => expect(reloadIds).toHaveLength(3));
    expect(reloadIds).toEqual([instruments.slice(0, 12).map(i => i.id), instruments.slice(12, 24).map(i => i.id), instruments.slice(24).map(i => i.id)]);

    queue.enqueue(instruments);
    await queue.run({
      repository: {} as never,
      signal: new AbortController().signal,
      reload: async () => instruments,
      onProgress: () => undefined,
      resolver,
    });
    expect(resolver).toHaveBeenCalledTimes(3);
  });

  it("does not retry a thrown lookup batch", async () => {
    const rows = Array.from({ length: 13 }, (_, index) => instrument({ id: `US:F${index}`, symbol: `F${index}` }));
    const attempted = new Set<string>();
    const queue = new LocalizedMetadataHydrationQueue(attempted);
    const resolver = vi.fn(async (batch: InstrumentLookup[]) => {
      if (batch[0].symbol === "F0") throw new Error("lookup failed");
      return { resolved: new Map(), unresolved: new Map(), cacheHits: 0, backgroundRefresh: Promise.resolve() };
    });
    queue.enqueue(rows);
    const options = { repository: {} as never, signal: new AbortController().signal, reload: async () => rows, onProgress: () => undefined, resolver };
    const run = queue.run(options);
    await waitFor(() => expect(resolver).toHaveBeenCalledTimes(2));
    await run;
    expect(queue.enqueue(rows)).toBe(0);
    expect(attempted.size).toBe(13);
  });

  it("does not publish a reload that finishes after cancellation", async () => {
    const queue = new LocalizedMetadataHydrationQueue(new Set());
    const controller = new AbortController();
    let release!: (rows: StoredInstrument[]) => void;
    const reload = vi.fn(() => new Promise<StoredInstrument[]>(resolve => { release = resolve; }));
    const onProgress = vi.fn();
    queue.enqueue([instrument()]);
    const operation = queue.run({ repository: {} as never, signal: controller.signal, reload, onProgress,
      resolver: async () => ({ resolved: new Map(), unresolved: new Map(), cacheHits: 0, backgroundRefresh: Promise.resolve() }) });
    await waitFor(() => expect(reload).toHaveBeenCalledWith(["US:SNDK"]));
    controller.abort();
    release([instrument({ localizedName })]);
    await operation;
    expect(onProgress).not.toHaveBeenCalled();
    expect(queue.pendingCount).toBe(1);
  });

  it("requeues an aborted in-flight batch so unmount cancellation does not lose work", async () => {
    const instruments = Array.from({ length: 25 }, (_, index) => instrument({
      id: `US:U${index}`,
      symbol: `U${index}`,
      name: `Unfinished ${index}`,
    }));
    const attempted = new Set<string>();
    const queue = new LocalizedMetadataHydrationQueue(attempted);
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const firstResolver = vi.fn(async () => {
      await blocked;
      return {
        resolved: new Map(),
        unresolved: new Map(),
        cacheHits: 0,
        backgroundRefresh: Promise.resolve(),
      };
    });
    function EffectHarness() {
      const [current] = useState(instruments);
      useEffect(() => {
        queue.enqueue(current);
        const controller = new AbortController();
        void queue.run({
          repository: {} as never,
          signal: controller.signal,
          reload: async () => current,
          onProgress: () => undefined,
          resolver: firstResolver,
        });
        return () => controller.abort();
      }, [current]);
      return null;
    }
    const view = render(createElement(EffectHarness));
    await waitFor(() => expect(firstResolver).toHaveBeenCalledOnce());
    view.unmount();
    release();
    await waitFor(() => expect(queue.pendingCount).toBe(25));
    expect(attempted.size).toBe(0);

    const resumedCalls: string[][] = [];
    const resumed = queue.run({
      repository: {} as never,
      signal: new AbortController().signal,
      reload: async () => instruments,
      onProgress: () => undefined,
      resolver: async (batch) => {
        resumedCalls.push(batch.map(({ symbol }) => symbol));
        return {
          resolved: new Map(),
          unresolved: new Map(),
          cacheHits: 0,
          backgroundRefresh: Promise.resolve(),
        };
      },
    });
    await vi.advanceTimersByTimeAsync(120_000);
    await resumed;
    expect(resumedCalls.map((batch) => batch.length)).toEqual([12, 12, 1]);
    expect(queue.pendingCount).toBe(0);
  });

  it("wakes an idle runner when a later effect enqueues a new legacy row", async () => {
    const initial = Array.from({ length: 12 }, (_, index) => instrument({
      id: `US:I${index}`,
      symbol: `I${index}`,
      name: `Initial ${index}`,
    }));
    const extra = instrument({ id: "US:I12", symbol: "I12", name: "Added later" });
    const queue = new LocalizedMetadataHydrationQueue(new Set());
    const calls: string[][] = [];
    const starts: number[] = [];
    const resolver = vi.fn(async (batch: InstrumentLookup[]) => {
      starts.push(Date.now());
      calls.push(batch.map(({ symbol }) => symbol));
      return {
        resolved: new Map(),
        unresolved: new Map(),
        cacheHits: 0,
        backgroundRefresh: Promise.resolve(),
      };
    });
    let persisted = initial;
    let addExtra!: () => void;
    function EffectHarness() {
      const [current, setCurrent] = useState(initial);
      addExtra = () => {
        persisted = [...initial, extra];
        setCurrent(persisted);
      };
      useEffect(() => {
        queue.enqueue(current);
      }, [current]);
      useEffect(() => {
        const controller = new AbortController();
        void queue.run({
          repository: {} as never,
          signal: controller.signal,
          reload: async () => persisted,
          onProgress: setCurrent,
          resolver,
        });
        return () => controller.abort();
      }, []);
      return null;
    }

    render(createElement(EffectHarness));
    await waitFor(() => expect(resolver).toHaveBeenCalledOnce());
    expect(queue.pendingCount).toBe(0);
    act(() => addExtra());
    expect(resolver).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(resolver).toHaveBeenCalledTimes(2));
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(30_000);
    expect(calls).toEqual([initial.map(({ symbol }) => symbol), ["I12"]]);
    expect(queue.pendingCount).toBe(0);
  });

  it("does not lose work enqueued between an empty run and its finally", async () => {
    const row = instrument({ id: "US:EMPTY", symbol: "EMPTY", name: "Queued after empty run" });
    const queue = new LocalizedMetadataHydrationQueue(new Set());
    const resolver = vi.fn(async () => ({
      resolved: new Map(),
      unresolved: new Map(),
      cacheHits: 0,
      backgroundRefresh: Promise.resolve(),
    }));
    const options = {
      repository: {} as never,
      signal: new AbortController().signal,
      reload: async () => [row],
      onProgress: () => undefined,
      resolver,
    };

    const emptyRun = queue.run(options);
    queue.enqueue([row]);
    await emptyRun;
    await waitFor(() => expect(resolver).toHaveBeenCalledOnce());
    expect(queue.pendingCount).toBe(0);
  });

  it("starts a distinct follow-up run when StrictMode cleanup aborts an in-flight run", async () => {
    const instruments = Array.from({ length: 25 }, (_, index) => instrument({
      id: `US:R${index}`,
      symbol: `R${index}`,
      name: `Restart ${index}`,
    }));
    const queue = new LocalizedMetadataHydrationQueue(new Set());
    const calls: string[][] = [];
    const starts: number[] = [];
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const resolver = vi.fn(async (batch: InstrumentLookup[]) => {
      starts.push(Date.now());
      calls.push(batch.map(({ symbol }) => symbol));
      await blocked;
      return {
        resolved: new Map(),
        unresolved: new Map(),
        cacheHits: 0,
        backgroundRefresh: Promise.resolve(),
      };
    });
    function EffectHarness() {
      useEffect(() => {
        queue.enqueue(instruments);
        const controller = new AbortController();
        void queue.run({
          repository: {} as never,
          signal: controller.signal,
          reload: async () => instruments,
          onProgress: () => undefined,
          resolver,
        });
        return () => controller.abort();
      }, []);
      return null;
    }

    render(createElement(StrictMode, null, createElement(EffectHarness)));
    await waitFor(() => expect(resolver).toHaveBeenCalledOnce());
    release();
    await waitFor(() => expect(resolver).toHaveBeenCalledTimes(4));
    expect(calls.map((batch) => batch.length)).toEqual([12, 12, 12, 1]);
    for (let i = 1; i < starts.length; i += 1) {
      expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(30_000);
    }
    expect(queue.pendingCount).toBe(0);
  });

  it("paces more than 30 jobs within a rolling 60-second budget", async () => {
    const queue = new LocalizedMetadataHydrationQueue(new Set());
    queue.enqueue(Array.from({ length: 37 }, (_, i) => instrument({ id: `US:B${i}`, symbol: `B${i}` })));
    const starts: { time: number; count: number }[] = [];
    const running = queue.run({
      repository: {} as never, signal: new AbortController().signal,
      reload: async () => [], onProgress: () => undefined,
      resolver: async batch => {
        starts.push({ time: Date.now(), count: batch.length });
        return { resolved: new Map(), unresolved: new Map(), cacheHits: 0, backgroundRefresh: Promise.resolve() };
      },
    });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(starts).toEqual([{ time: 0, count: 12 }]);
    await vi.advanceTimersByTimeAsync(60_001);
    await running;
    expect(starts.map(s => s.time)).toEqual([0, 30_000, 60_000, 90_000]);
    expect(starts.reduce((n, s) => n + s.count, 0)).toBe(37);
    for (const start of starts) {
      expect(starts.filter(s => s.time >= start.time && s.time < start.time + 60_000)
        .reduce((n, s) => n + s.count, 0)).toBeLessThanOrEqual(24);
    }
  });

  it("cancels a waiting batch without losing jobs or resetting restart pacing", async () => {
    const attempted = new Set<string>();
    const queue = new LocalizedMetadataHydrationQueue(attempted);
    queue.enqueue(Array.from({ length: 13 }, (_, i) => instrument({ id: `US:C${i}`, symbol: `C${i}` })));
    const resolver = vi.fn(async () => ({ resolved: new Map(), unresolved: new Map(), cacheHits: 0, backgroundRefresh: Promise.resolve() }));
    const controller = new AbortController();
    const options = { repository: {} as never, signal: controller.signal, reload: async () => [], onProgress: () => undefined, resolver };
    const first = queue.run(options);
    await vi.advanceTimersByTimeAsync(1_000);
    controller.abort();
    await first;
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(attempted.size).toBe(12);
    expect(queue.pendingCount).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    const resumed = queue.run({ ...options, signal: new AbortController().signal });
    await vi.advanceTimersByTimeAsync(28_999);
    expect(resolver).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await resumed;
    expect(resolver).toHaveBeenCalledTimes(2);
  });

  it("defers only rate-limited rows once and never retries permanent failures", async () => {
    const attempted = new Set<string>();
    const queue = new LocalizedMetadataHydrationQueue(attempted);
    const rows = [instrument(), instrument({ id: "US:BAD", symbol: "BAD" })];
    queue.enqueue(rows);
    const batches: string[][] = [];
    const options = {
      repository: {} as never, signal: new AbortController().signal,
      reload: async () => rows, onProgress: () => undefined,
      resolver: async (batch: InstrumentLookup[]) => {
        batches.push(batch.map(row => row.symbol));
        return {
          resolved: new Map(), cacheHits: 0, backgroundRefresh: Promise.resolve(),
          unresolved: new Map(batch.map(lookup => [`US:${lookup.symbol}`, {
            ...lookup, attempts: [{ source: "nasdaq" as const,
              code: lookup.symbol === "SNDK" ? "rate-limited" : "no-data", message: "unavailable" }],
          }])),
        };
      },
    };
    const running = queue.run(options);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(batches).toEqual([["SNDK", "BAD"]]);
    await vi.advanceTimersByTimeAsync(1);
    await running;
    expect(batches).toEqual([["SNDK", "BAD"], ["SNDK"]]);
    queue.enqueue(rows);
    await queue.run(options);
    await vi.advanceTimersByTimeAsync(180_000);
    expect(batches).toHaveLength(2);
    expect(queue.pendingCount).toBe(0);
    expect(attempted.size).toBe(2);
  });
});

it('uses persisted successful Chinese lookup timestamps across opens, retries expiry and new sources', () => {
  vi.setSystemTime(new Date('2026-11-21T12:00:00Z'));
  const metadata = {
    market: 'US' as const, symbol: 'SNDK', name: 'SanDisk Corporation', assetType: 'stock' as const,
    source: 'tencent' as const, confidence: 'portal' as const, resolvedAt: '2026-11-21T10:00:00Z',
    localizedNameLookup: { checkedAt: '2026-11-21T10:00:00Z', source: 'tencent' as const },
  };
  const persisted = JSON.parse(JSON.stringify(instrument({ metadata })));
  expect(missingLocalizedMetadataLookups([persisted])).toEqual([]);
  expect(missingLocalizedMetadataLookups([JSON.parse(JSON.stringify(persisted))])).toEqual([]);
  expect(missingLocalizedMetadataLookups([instrument({ metadata: { ...metadata, localizedNameLookup: undefined } })])).toHaveLength(1);
  expect(missingLocalizedMetadataLookups([instrument({ metadata: { ...metadata, source: 'nasdaq' } })])).toHaveLength(1);
  vi.setSystemTime(new Date('2026-11-22T10:00:01Z'));
  expect(missingLocalizedMetadataLookups([persisted])).toHaveLength(1);
});


describe("localized metadata failure feedback", () => {
  const row = instrument({ id: "HK:2148", symbol: "02148", name: "02148", market: "HK", currency: "HKD" });
  const failure = { error: { code: "invalid-response", message: "证券元数据暂时无法解析" } };
  const resolved: ResolvedInstrument = {
    market: "HK", symbol: "2148", name: "测试证券", assetType: "stock",
    source: "hkex", confidence: "official", resolvedAt: "1970-01-01T00:00:00.000Z",
    localizedName: { name: "测试证券", locale: "zh-CN", source: "hkex", resolvedAt: "1970-01-01T00:00:00.000Z" },
  };
  const repository: InstrumentMetadataRepository = {
    get: async () => undefined,
    getMany: async () => new Map(),
    put: async () => undefined,
  };

  it.each(["502", "not-found", "empty-body", "network-error"] as const)(
    "publishes %s through the actual resolver once without an unbounded retry",
    async kind => {
      const queue = new LocalizedMetadataHydrationQueue(new Set());
      const fetcher = vi.fn<typeof fetch>(async () => {
        if (kind === "network-error") throw new Error("fixture network error");
        return new Response(JSON.stringify(kind === "empty-body" ? {} : failure), {
          status: kind === "502" ? 502 : kind === "not-found" ? 404 : 200,
        });
      });
      let failures: ReadonlySet<string> = new Set();
      queue.enqueue([row]);
      await queue.run({ repository, fetcher, signal: new AbortController().signal,
        reload: async () => [row], onProgress: () => undefined,
        onSettled: outcomes => { failures = mergeLocalizedMetadataFailures(failures, outcomes); },
      });
      expect([...failures]).toEqual(["HK:2148"]);
      expect(String(fetcher.mock.calls[0]?.[0])).toContain("market=HK&symbol=2148");
      expect(queue.enqueue([row])).toBe(0);
      await vi.advanceTimersByTimeAsync(180_000);
      expect(fetcher).toHaveBeenCalledOnce();
    },
  );

  it("clears old feedback after the existing one-time rate-limit retry resolves and reloads", async () => {
    const queue = new LocalizedMetadataHydrationQueue(new Set());
    const stored = new Map<string, ResolvedInstrument>();
    const memoryRepository: InstrumentMetadataRepository = {
      ...repository,
      put: async record => { stored.set(`HK:${record.symbol}`, record); },
    };
    const onProgress = vi.fn();
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: "rate-limited", message: "retry later" } }), { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(resolved), { status: 200 }));
    let failures: ReadonlySet<string> = new Set();
    const observations: string[][] = [];
    queue.enqueue([row]);
    const running = queue.run({ repository: memoryRepository, fetcher, signal: new AbortController().signal,
      reload: async () => [{ ...row, metadata: stored.get(row.id), localizedName: stored.get(row.id)?.localizedName }],
      onProgress,
      onSettled: outcomes => {
        failures = mergeLocalizedMetadataFailures(failures, outcomes);
        observations.push([...failures]);
      },
    });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(observations).toEqual([["HK:2148"]]);
    expect(fetcher).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    await running;
    expect(observations).toEqual([["HK:2148"], []]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(onProgress.mock.calls.at(-1)?.[0][0].localizedName.name).toBe("测试证券");
  });

  it.each(["english-result", "old-row"] as const)("does not clear feedback for successful HTTP with %s", async kind => {
    const queue = new LocalizedMetadataHydrationQueue(new Set());
    const stored = new Map<string, ResolvedInstrument>();
    const memoryRepository: InstrumentMetadataRepository = {
      ...repository,
      put: async record => { stored.set(`HK:${record.symbol}`, record); },
    };
    const response = kind === "english-result"
      ? { ...resolved, name: "Example Company", localizedName: undefined }
      : resolved;
    let failures: ReadonlySet<string> = new Set([row.id]);
    let presented: StoredInstrument[] = [];
    queue.enqueue([row]);
    await queue.run({ repository: memoryRepository, signal: new AbortController().signal,
      fetcher: async () => new Response(JSON.stringify(response), { status: 200 }),
      reload: async () => kind === "old-row" ? [row] : [{ ...row, metadata: stored.get(row.id) }],
      onProgress: rows => { presented = mergeLocalizedMetadata([row], rows); },
      onSettled: outcomes => { failures = mergeLocalizedMetadataFailures(failures, outcomes); },
    });
    expect(stored.get(row.id)?.name).toBe(response.name);
    expect([...failures]).toEqual(["HK:2148"]);
    expect(presented[0]?.localizedName).toBeUndefined();
    expect(queue.pendingCount).toBe(0);
  });

  it.each(["empty", "throws"] as const)("keeps fallback feedback when the metadata reload %s", async kind => {
    const queue = new LocalizedMetadataHydrationQueue(new Set());
    const onSettled = vi.fn<(outcomes: ReadonlyMap<string, LocalizedMetadataHydrationOutcome>) => void>();
    queue.enqueue([row]);
    await queue.run({ repository, signal: new AbortController().signal,
      fetcher: async () => new Response(JSON.stringify(resolved), { status: 200 }),
      reload: async () => { if (kind === "throws") throw new Error("fixture reload failure"); return []; },
      onProgress: () => undefined, onSettled,
    });
    expect([...onSettled.mock.calls[0]![0]]).toEqual([["HK:2148", "unresolved"]]);
    expect(queue.pendingCount).toBe(0);
  });

  it("does not publish stale feedback when an old reload settles after effect cleanup", async () => {
    const queue = new LocalizedMetadataHydrationQueue(new Set());
    const controller = new AbortController();
    let release!: (rows: StoredInstrument[]) => void;
    let notify!: () => void;
    const reloadStarted = new Promise<void>(resolve => { notify = resolve; });
    const onSettled = vi.fn();
    queue.enqueue([row]);
    const running = queue.run({ repository, signal: controller.signal,
      fetcher: async () => new Response(JSON.stringify(failure), { status: 502 }),
      reload: async () => { notify(); return new Promise<StoredInstrument[]>(resolve => { release = resolve; }); },
      onProgress: () => undefined, onSettled,
    });
    await reloadStarted;
    controller.abort();
    release([row]);
    await running;
    expect(onSettled).not.toHaveBeenCalled();
    expect(queue.pendingCount).toBe(1);
  });
});
