import { setImmediate } from "node:timers";
import { describe, expect, it } from "vitest";

import { canonicalInstrumentId } from "./display-name";
import type { ResolvedInstrument } from "./metadata-contracts";
import { resolveInstrumentMetadataBatch } from "./resolve-service";
import type { InstrumentMetadataRepository } from "../storage/instrument-metadata-repository";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}

async function bounded<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("boundary fixture exceeded 500ms")), 500);
    })]);
  } finally { clearTimeout(timer); }
}

function metadata(symbol: string, name: string): ResolvedInstrument {
  return {
    market: "HK", symbol, name, assetType: "stock",
    source: "hkex", confidence: "official", resolvedAt: "2026-12-03T00:00:00.000Z",
    localizedName: { name: "独立中文名称", locale: "zh-CN", source: "hkex", resolvedAt: "2026-12-03T00:00:00.000Z" },
  };
}

function repository(seed: ResolvedInstrument[] = []) {
  const records = new Map(seed.map(row => [canonicalInstrumentId(row.symbol, row.market), row]));
  const writes: string[] = [];
  const value: InstrumentMetadataRepository = {
    get: async id => records.get(id),
    getMany: async ids => new Map(ids.flatMap(id => {
      const row = records.get(id);
      return row ? [[id, row] as const] : [];
    })),
    put: async row => {
      const id = canonicalInstrumentId(row.symbol, row.market);
      writes.push(id); records.set(id, row);
    },
  };
  return { value, records, writes };
}

function failureResponse() {
  return Response.json({ error: { attempts: [
    { source: "hkex", code: "no-data", message: "independent provider fixture: no data" },
  ] } }, { status: 502 });
}

function requestId(input: Parameters<typeof fetch>[0]) {
  const url = new URL(String(input), "http://fixture.invalid");
  expect(url.pathname).toBe("/api/instruments/resolve");
  expect(url.searchParams.get("market")).toBe("HK");
  return canonicalInstrumentId(url.searchParams.get("symbol")!, "HK");
}

describe("resolver notification boundaries", () => {
  it("receives observer AggregateError separately from provider maps and completes the next item without unhandled rejection", async () => {
    const store = repository();
    const accepted = metadata("2148", "Provider English Name");
    const observerError = new Error("independent UI observer rejected");
    const requests: string[] = [];
    const notifications: string[] = [];
    const unhandled: unknown[] = [];
    const recordUnhandled = (reason: unknown) => { unhandled.push(reason); };
    let active = 0;
    let peak = 0;
    process.on("unhandledRejection", recordUnhandled);
    // Real resolver, repository contract and Response parsing; only the HTTP
    // boundary is in memory. No global fetch, DB, server or service is used.
    const fetcher: typeof fetch = async input => {
      active += 1; peak = Math.max(peak, active);
      try {
        const id = requestId(input); requests.push(id);
        await Promise.resolve();
        if (id === "HK:2148") return Response.json(accepted);
        expect(id).toBe("HK:700");
        return failureResponse();
      } finally { active -= 1; }
    };
    // Attach to backgroundRefresh as soon as the public blocking result arrives.
    // The captured rejection is asserted below; it is never silently swallowed.
    const operation = resolveInstrumentMetadataBatch([
      { market: "HK", symbol: "2148" }, { market: "HK", symbol: "700" },
    ], {
      repository: store.value, fetcher, concurrency: 1, forceRefresh: true,
      onItemSettled: async id => {
        notifications.push(id);
        if (id === "HK:2148") throw observerError;
      },
    }).then(result => ({
      result,
      received: result.backgroundRefresh.then(
        () => ({ status: "fulfilled" as const }),
        error => ({ status: "rejected" as const, error }),
      ),
    }));
    void operation.catch(() => undefined);
    try {
      const { result, received } = await bounded(operation);
      const settlement = await bounded(received);
      expect(settlement.status).toBe("rejected");
      if (settlement.status !== "rejected") throw new Error("observer failure was not reported");
      expect(settlement.error).toBeInstanceOf(AggregateError);
      expect(settlement.error.errors).toEqual([observerError]);
      expect(settlement.error.message).toBe("Instrument metadata settlement notification failed");
      expect([...result.resolved]).toEqual([["HK:2148", accepted]]);
      expect([...result.unresolved]).toEqual([["HK:700", {
        market: "HK", symbol: "700", attempts: [
          { source: "hkex", code: "no-data", message: "independent provider fixture: no data" },
        ],
      }]]);
      expect(store.writes).toEqual(["HK:2148"]);
      expect(result.cacheHits).toBe(0);
      expect(requests).toEqual(["HK:2148", "HK:700"]);
      expect(notifications).toEqual(["HK:2148", "HK:700"]);
      expect(peak).toBe(1); expect(active).toBe(0);
      await bounded(new Promise<void>(resolve => { setImmediate(resolve); }));
      expect(unhandled).toEqual([]);
      console.info("OBSERVER_BOUNDARY_EVIDENCE", JSON.stringify({
        requests, notifications, resolved: [...result.resolved], unresolved: [...result.unresolved],
        observerErrorCount: settlement.error.errors.length, aggregateReceived: true, unhandled, peak,
      }));
    } finally {
      try { await bounded(operation.then(async ({ received }) => { await received; }, () => undefined)); }
      finally { process.off("unhandledRejection", recordUnhandled); }
    }
  });

  it.each(["success", "failure"] as const)("keeps no-hook fresh cache, missing blocking and stale background behavior on refresh %s", async outcome => {
    const stale: ResolvedInstrument = {
      ...metadata("700", "Cached Portal Name"), source: "tencent", confidence: "portal",
      resolvedAt: "2026-10-01T00:00:00.000Z",
    };
    const fresh = metadata("9988", "Fresh Cached Name");
    const missing = metadata("2148", "New Blocking Name");
    const refreshed = metadata("700", "New Background Name");
    const store = repository([stale, fresh]);
    const requests: string[] = [];
    const missingStarted = deferred<void>();
    const staleStarted = deferred<void>();
    const missingResponse = deferred<Response>();
    const staleResponse = deferred<Response>();
    let returned = false;
    let backgroundFinished = false;
    const fetcher: typeof fetch = async input => {
      const id = requestId(input); requests.push(id);
      if (id === "HK:2148") { missingStarted.resolve(); return missingResponse.promise; }
      expect(id).toBe("HK:700");
      staleStarted.resolve(); return staleResponse.promise;
    };
    const operation = resolveInstrumentMetadataBatch([
      // Deliberately place stale first: the real resolver must prioritize the
      // missing blocking lookup and never request the fresh cached member.
      { market: "HK", symbol: "00700" }, { market: "HK", symbol: "9988" }, { market: "HK", symbol: "2148" },
    ], {
      repository: store.value, fetcher, concurrency: 1,
      clock: () => Date.parse("2026-12-03T00:00:00.000Z"),
      // Intentionally no onItemSettled: this is the legacy public contract.
    }).then(result => {
      returned = true;
      const background = result.backgroundRefresh.then(() => { backgroundFinished = true; });
      // Preserve rejection for the awaited assertion/finally without unhandled.
      void background.catch(() => undefined);
      return { result, background };
    });
    void operation.catch(() => undefined);
    try {
      await bounded(missingStarted.promise);
      for (let n = 0; n < 16; n += 1) await Promise.resolve();
      expect(returned, "an uncached job must still block the initial result").toBe(false);
      expect(requests).toEqual(["HK:2148"]);
      missingResponse.resolve(Response.json(missing));
      await bounded(staleStarted.promise);
      const { result, background } = await bounded(operation);
      expect(backgroundFinished, "stale refresh remains background work").toBe(false);
      expect(result.cacheHits).toBe(2);
      expect(result.resolved.get("HK:2148")).toEqual(missing);
      expect(result.resolved.get("HK:700")).toEqual(stale);
      expect(result.resolved.get("HK:9988")).toEqual(fresh);
      expect(result.unresolved.size).toBe(0);
      expect(store.writes).toEqual(["HK:2148"]);
      staleResponse.resolve(outcome === "success" ? Response.json(refreshed) : failureResponse());
      await bounded(background);
      expect(backgroundFinished).toBe(true);
      expect(result.resolved.get("HK:700")).toEqual(outcome === "success" ? refreshed : stale);
      expect(result.resolved.get("HK:2148")).toEqual(missing);
      expect(result.resolved.get("HK:9988")).toEqual(fresh);
      expect(result.unresolved.size).toBe(0);
      expect(store.writes).toEqual(outcome === "success" ? ["HK:2148", "HK:700"] : ["HK:2148"]);
      expect(requests).toEqual(["HK:2148", "HK:700"]);
      console.info("NO_HOOK_CACHE_EVIDENCE", JSON.stringify({
        outcome, requests, cacheHits: result.cacheHits, writes: store.writes,
        resolved: [...result.resolved], unresolved: [...result.unresolved], backgroundFinished,
      }));
    } finally {
      missingResponse.resolve(Response.json(missing)); staleResponse.resolve(Response.json(refreshed));
      await bounded(operation.then(async ({ background }) => { await background; }, () => undefined));
    }
  });
});
