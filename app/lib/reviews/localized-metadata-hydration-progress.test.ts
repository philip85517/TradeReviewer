import { describe, expect, it, vi } from "vitest";

import { canonicalInstrumentId } from "../instruments/display-name";
import { instrumentPresentation } from "../instruments/instrument-presentation";
import type { ResolvedInstrument } from "../instruments/metadata-contracts";
import type { InstrumentMetadataRepository } from "../storage/instrument-metadata-repository";
import type { StoredInstrument } from "../storage/sqlite-contracts";
import {
  LocalizedMetadataHydrationQueue,
  mergeLocalizedMetadata,
  mergeLocalizedMetadataFailures,
  type LocalizedMetadataHydrationOutcome,
} from "./localized-metadata-hydration";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function bounded<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("fixture phase exceeded 500ms")), 500);
    })]);
  } finally { clearTimeout(timer); }
}

function successResponse(symbol = "700") {
  return Response.json({
    market: "HK", symbol, name: "Provider English Name",
    assetType: "stock", source: "hkex", confidence: "official",
    resolvedAt: "2026-12-03T00:00:00.000Z",
    localizedName: {
      name: "受控中文名称", locale: "zh-CN", source: "hkex",
      resolvedAt: "2026-12-03T00:00:00.000Z",
    },
  });
}

function fixture(options: { firstSuccess?: boolean; failFirstReload?: boolean; rateLimited?: boolean } = {}) {
  const initial: StoredInstrument[] = [
    { id: "HK:2148", market: "HK", symbol: "2148", name: "02148", currency: "HKD" },
    { id: "HK:700", market: "HK", symbol: "700", name: "00700", currency: "HKD" },
  ];
  let presented = initial;
  let failures: ReadonlySet<string> = new Set();
  const attempted = new Set<string>();
  const queue = new LocalizedMetadataHydrationQueue(attempted);
  const controller = new AbortController();
  const secondStarted = deferred<void>();
  const held = deferred<Response>();
  const records = new Map<string, ResolvedInstrument>();
  const requests: { market: string; symbol: string }[] = [];
  const putIds: string[] = [];
  const reloads: string[][] = [];
  const progress: string[][] = [];
  const settlements: [string, LocalizedMetadataHydrationOutcome][][] = [];
  const finalOutcomes = new Map<string, LocalizedMetadataHydrationOutcome>();
  const repository: InstrumentMetadataRepository = {
    get: async id => records.get(id),
    getMany: async ids => new Map(ids.flatMap(id => {
      const record = records.get(id);
      return record ? [[id, record] as const] : [];
    })),
    put: async record => {
      const id = canonicalInstrumentId(record.symbol, record.market);
      putIds.push(id); records.set(id, record);
    },
  };
  // This is the only I/O boundary. It never calls global fetch, a provider,
  // storage APIs, a DB, a browser, or a service; the real resolver is not mocked.
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input), "http://fixture.invalid");
    expect(url.pathname).toBe("/api/instruments/resolve");
    expect(init?.signal).toBe(controller.signal);
    expect(init?.cache).toBe("no-store");
    const market = url.searchParams.get("market")!;
    const symbol = url.searchParams.get("symbol")!;
    requests.push({ market, symbol });
    expect(market).toBe("HK");
    if (symbol === "2148" && options.firstSuccess) return successResponse("2148");
    if (symbol === "2148") return Response.json({ error: {
      code: options.rateLimited ? "rate-limited" : "invalid-response", message: "fixture failure",
      attempts: [{ source: "hkex", code: options.rateLimited ? "rate-limited" : "invalid-response", message: "fixture failure" }],
    } }, { status: options.rateLimited ? 429 : 502 });
    expect(symbol).toBe("700");
    expect(requests).toHaveLength(2);
    const signal = init?.signal;
    const abort = () => held.reject(new DOMException("fixture cancelled", "AbortError"));
    if (signal?.aborted) throw new DOMException("fixture cancelled", "AbortError");
    signal?.addEventListener("abort", abort, { once: true });
    secondStarted.resolve();
    try { return await held.promise; }
    finally { signal?.removeEventListener("abort", abort); }
  };
  expect(queue.enqueue(initial)).toBe(2);
  const operation = queue.run({
    repository, fetcher, signal: controller.signal,
    reload: async ids => {
      reloads.push([...ids]);
      if (options.failFirstReload && ids.includes("HK:2148")) throw new Error("fixture first reload failed");
      return ids.flatMap(id => {
        const row = initial.find(candidate => candidate.id === id);
        if (!row) return [];
        const metadata = records.get(id);
        return [{ ...row, metadata, localizedName: metadata?.localizedName }];
      });
    },
    onProgress: rows => {
      progress.push(rows.map(row => row.id));
      presented = mergeLocalizedMetadata(presented, rows);
    },
    onSettled: outcomes => {
      settlements.push([...outcomes]);
      for (const [id, outcome] of outcomes) finalOutcomes.set(id, outcome);
      failures = mergeLocalizedMetadataFailures(failures, outcomes);
    },
  });
  // Attach immediately so a fixture assertion cannot create an unhandled run.
  void operation.catch(() => undefined);
  const snapshot = () => ({
    requests: requests.map(row => ({ ...row })),
    reloads: reloads.map(ids => [...ids]),
    progress: progress.map(ids => [...ids]),
    settlements: settlements.map(entries => entries.map(([id, outcome]) => [id, outcome])),
    outcomes: [...finalOutcomes], failures: [...failures],
  });
  const cleanup = async () => {
    controller.abort(); held.resolve(successResponse());
    await bounded(operation);
  };
  return { initial, queue, attempted, controller, secondStarted, held, operation,
    requests, putIds, reloads, progress, settlements, finalOutcomes, snapshot,
    presented: () => presented, failures: () => failures, cleanup };
}

const identities = (rows: StoredInstrument[]) => rows.map(({ id, market, symbol, name, currency }) => ({ id, market, symbol, name, currency }));

describe("two-item actual hydration queue settlement", () => {
  it("publishes HK2148 failure while the second resolver item remains held", async () => {
    const f = fixture();
    try {
      await bounded(f.secondStarted.promise);
      // No wall-clock delay or 30-second timer advance. Give an already queued
      // per-item publication microtask chain a bounded chance to complete.
      for (let n = 0; n < 32; n += 1) await Promise.resolve();
      const early = f.snapshot();
      f.held.resolve(successResponse());
      await bounded(f.operation);
      const completed = f.snapshot();
      console.info("ITEM_SETTLEMENT_EVIDENCE", JSON.stringify({ early, completed }));

      expect(f.requests).toEqual([{ market: "HK", symbol: "2148" }, { market: "HK", symbol: "700" }]);
      expect(f.reloads.flat()).toEqual(["HK:2148", "HK:700"]);
      expect(f.putIds).toEqual(["HK:700"]);
      expect([...f.finalOutcomes]).toEqual([["HK:2148", "unresolved"], ["HK:700", "resolved"]]);
      expect([...f.failures()]).toEqual(["HK:2148"]);
      expect(identities(f.presented())).toEqual(identities(f.initial));
      expect(instrumentPresentation(f.presented()[0]!).primaryName).toBe("02148");
      expect(instrumentPresentation(f.presented()[0]!).hasChineseName).toBe(false);
      expect(instrumentPresentation(f.presented()[1]!).primaryName).toBe("受控中文名称");
      expect([...f.attempted]).toEqual(["HK:2148", "HK:700"]);
      expect(f.queue.pendingCount).toBe(0);

      // Intentionally last: preserve final identity/overlay evidence even when
      // the original implementation fails this timely-feedback contract.
      expect(early.outcomes, "the finished 502 must not wait for the held sibling").toEqual([["HK:2148", "unresolved"]]);
      expect(early.failures).toEqual(["HK:2148"]);
    } finally { await f.cleanup(); }
  });

  it("keeps cancellation unpublished and requeues both owned items", async () => {
    const f = fixture();
    try {
      await bounded(f.secondStarted.promise);
      for (let n = 0; n < 32; n += 1) await Promise.resolve();
      const beforeAbort = f.snapshot();
      f.controller.abort();
      // A late successful response is not permission to publish after abort.
      f.held.resolve(successResponse());
      await bounded(f.operation);
      expect(f.snapshot()).toEqual(beforeAbort);
      expect(f.putIds).toEqual([]);
      expect(f.failures().has("HK:700")).toBe(false);
      expect(identities(f.presented())).toEqual(identities(f.initial));
      expect(f.presented()[1]!.localizedName).toBeUndefined();
      expect(f.queue.pendingCount).toBe(2);
      expect([...f.attempted]).toEqual([]);
      console.info("ITEM_ABORT_EVIDENCE", JSON.stringify({ beforeAbort, afterAbort: f.snapshot(), pending: f.queue.pendingCount, attempted: [...f.attempted] }));
    } finally { await f.cleanup(); }
  });

  it("isolates a successful item reload failure without blocking the sibling or changing identity", async () => {
    const f = fixture({ firstSuccess: true, failFirstReload: true });
    try {
      await bounded(f.secondStarted.promise);
      expect([...f.finalOutcomes]).toEqual([["HK:2148", "unresolved"]]);
      f.held.resolve(successResponse());
      await bounded(f.operation);
      expect(f.requests).toEqual([{ market: "HK", symbol: "2148" }, { market: "HK", symbol: "700" }]);
      expect(f.putIds).toEqual(["HK:2148", "HK:700"]);
      expect(f.reloads).toEqual([["HK:2148"], ["HK:700"]]);
      expect([...f.finalOutcomes]).toEqual([["HK:2148", "unresolved"], ["HK:700", "resolved"]]);
      expect([...f.failures()]).toEqual(["HK:2148"]);
      expect(identities(f.presented())).toEqual(identities(f.initial));
      expect(instrumentPresentation(f.presented()[0]!).hasChineseName).toBe(false);
      expect(instrumentPresentation(f.presented()[1]!).primaryName).toBe("受控中文名称");
      expect(f.queue.pendingCount).toBe(0);
    } finally { await f.cleanup(); }
  });

  it("publishes 429 promptly but retains the 30-second delay and exactly one rate-limit retry", async () => {
    vi.useFakeTimers(); vi.setSystemTime(0);
    const f = fixture({ rateLimited: true });
    try {
      await bounded(f.secondStarted.promise);
      expect([...f.finalOutcomes]).toEqual([["HK:2148", "unresolved"]]);
      f.held.resolve(successResponse());
      await vi.advanceTimersByTimeAsync(0);
      expect(f.requests).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(29_999);
      expect(f.requests).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      await bounded(f.operation);
      expect(f.requests).toEqual([{ market: "HK", symbol: "2148" }, { market: "HK", symbol: "700" }, { market: "HK", symbol: "2148" }]);
      expect(f.reloads).toEqual([["HK:2148"], ["HK:700"], ["HK:2148"]]);
      expect([...f.failures()]).toEqual(["HK:2148"]);
      expect(f.queue.pendingCount).toBe(0);
      expect(f.queue.enqueue(f.initial)).toBe(0);
      await f.queue.run({ repository: { get: async () => undefined, getMany: async () => new Map(), put: async () => undefined }, signal: f.controller.signal, reload: async () => { throw new Error("unexpected retry reload"); }, onProgress: () => { throw new Error("unexpected retry progress"); }, fetcher: async () => { throw new Error("unexpected third retry"); } });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(f.requests).toHaveLength(3);
      expect(identities(f.presented())).toEqual(identities(f.initial));
    } finally { await f.cleanup(); vi.useRealTimers(); }
  });
});
