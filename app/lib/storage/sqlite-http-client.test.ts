import { describe, expect, it, vi } from "vitest";

import { DEFAULT_CHART_SETTINGS } from "./chart-settings-contract";
import type { BrowserStatePayload } from "./sqlite-contracts";
import type { MarketDataJob } from "./market-data-jobs";
import {
  createSqliteHttpClient,
  StorageHttpError,
} from "./sqlite-http-client";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("createSqliteHttpClient", () => {
  it("shares three settings reads, but never reuses a pre-save or manually refreshed request", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json(DEFAULT_CHART_SETTINGS));
    const client = createSqliteHttpClient(fetcher);
    const initial = [client.getSettings(), client.getSettings(), client.getSettings()];
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(1);
    const saving = client.putSettings(DEFAULT_CHART_SETTINGS);
    const next = client.getSettings();
    const forced = client.getSettings({ force: true });
    await Promise.all([...initial, saving, next, forced]);
    expect(fetcher.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual(["GET", "PUT", "GET", "GET"]);
  });

  it("uses same-origin no-store GET requests and parses storage status", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      json({ schemaVersion: 7, migration: null, counts: { executions: 2 } }),
    );
    const client = createSqliteHttpClient(fetcher);

    await expect(client.getStatus()).resolves.toEqual({
      schemaVersion: 7,
      migration: null,
      counts: { executions: 2 },
    });
    expect(fetcher).toHaveBeenCalledWith("/api/storage/status", {
      cache: "no-store",
    });
  });

  it("serializes migration and market-data writes to their API contracts", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        json({
          sourceFingerprint: "fingerprint",
          inserted: 1,
          duplicate: 0,
          conflict: 0,
          failed: 0,
          validationDigest: "digest",
        }),
      )
      .mockResolvedValueOnce(json({ ok: true }));
    const client = createSqliteHttpClient(fetcher);
    const payload = {
      version: 1,
      sourceClientId: "browser-1",
      sourceFingerprint: "fingerprint",
      executions: [],
      importHistory: [],
      instruments: [],
      reviews: [],
      reviewStates: [],
      tagSuggestions: [],
      marketDataJobs: [],
      settings: {},
      dailyCandles: [],
      marketCandles: [],
      coverage: [],
      intervalCoverage: [],
      providerSymbols: [],
    } satisfies BrowserStatePayload;
    const marketData = {
      kind: "daily" as const,
      result: {
        instrumentId: "HK:700",
        candles: [],
        coverage: [],
        providerSymbol: { provider: "tencent" as const, symbol: "700" },
      },
    };

    await client.migrate(payload);
    await client.putMarketData(marketData);

    expect(fetcher).toHaveBeenNthCalledWith(1, "/api/storage/migrate", {
      method: "POST",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    expect(fetcher).toHaveBeenNthCalledWith(2, "/api/storage/market-data", {
      method: "PUT",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(marketData),
    });
  });

  it("encodes market-data query parameters without caching the response", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      json({ candles: [], intervalCoverage: [], coverage: [] }),
    );

    await createSqliteHttpClient(fetcher).getMarketData({
      instrumentId: "HK:700 & A",
      interval: "1D",
      start: "2025-01-01T00:00:00.000Z",
      end: "2025-01-31T23:59:59.999Z",
    });

    expect(fetcher).toHaveBeenCalledWith(
      "/api/storage/market-data?instrumentId=HK%3A700+%26+A&interval=1D&start=2025-01-01T00%3A00%3A00.000Z&end=2025-01-31T23%3A59%3A59.999Z",
      { cache: "no-store" },
    );
  });

  it("requests daily-only candles and persisted provider symbols through explicit queries", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json({ candles: [], dailyCandles: [], intervalCoverage: [] }))
      .mockResolvedValueOnce(json({ providerSymbol: "hk00700" }));
    const client = createSqliteHttpClient(fetcher);

    await client.getMarketData({
      instrumentId: "HK:700",
      interval: "1D",
      start: "2025-01-01T00:00:00.000Z",
      end: "2025-01-31T23:59:59.999Z",
      dailyOnly: true,
    });
    await expect(client.getProviderSymbol("HK:700", "tencent")).resolves.toBe("hk00700");

    expect(fetcher).toHaveBeenNthCalledWith(1,
      "/api/storage/market-data?instrumentId=HK%3A700&interval=1D&start=2025-01-01T00%3A00%3A00.000Z&end=2025-01-31T23%3A59%3A59.999Z&dailyOnly=true",
      { cache: "no-store" },
    );
    expect(fetcher).toHaveBeenNthCalledWith(2,
      "/api/storage/market-data?instrumentId=HK%3A700&provider=tencent",
      { cache: "no-store" },
    );
  });

  it("does not let an aborted page cancel the next page's concurrent bootstrap", async () => {
    const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      init?.signal?.throwIfAborted();
      return json({ ready: true });
    });
    const client = createSqliteHttpClient(fetcher);
    const previous = new AbortController();
    const next = new AbortController();
    const stale = client.getBootstrap(previous.signal);
    previous.abort();
    const current = client.getBootstrap(next.signal);
    const repeated = client.getBootstrap(next.signal);
    await expect(stale).rejects.toMatchObject({ name: "AbortError" });
    await expect(Promise.all([current, repeated])).resolves.toEqual([{ ready: true }, { ready: true }]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("passes an abort signal through market-data reads", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      json({ dailyCandles: [], intervalCoverage: [], coverage: [] }),
    );
    const controller = new AbortController();

    await createSqliteHttpClient(fetcher).getMarketData({
      instrumentId: "HK:700",
      interval: "1D",
      dailyOnly: true,
    }, controller.signal);

    expect(fetcher).toHaveBeenCalledWith(
      "/api/storage/market-data?instrumentId=HK%3A700&interval=1D&dailyOnly=true",
      { cache: "no-store", signal: controller.signal },
    );
  });

  it("exposes structured non-success responses as StorageHttpError", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      json(
        { error: { code: "storage-unavailable", message: "try later" } },
        503,
      ),
    );

    await expect(createSqliteHttpClient(fetcher).getBootstrap()).rejects.toEqual(
      new StorageHttpError(503, "storage-unavailable", "try later"),
    );
  });

  it("reads only requested instrument metadata and forwards cancellation", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      json({ instruments: [] }),
    );
    const controller = new AbortController();

    await expect(
      createSqliteHttpClient(fetcher).getInstrumentMetadata(
        ["US:AAPL", "HK:700", "US:AAPL"],
        controller.signal,
      ),
    ).resolves.toEqual({ instruments: [] });

    expect(fetcher).toHaveBeenCalledWith(
      "/api/storage/instruments/metadata?id=US%3AAAPL&id=HK%3A700",
      { cache: "no-store", signal: controller.signal },
    );
  });

  it("writes metadata through the narrow instrument endpoint", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({ ok: true }));
    const metadata = {
      market: "US" as const,
      symbol: "AAPL",
      name: "Apple Inc.",
      assetType: "stock" as const,
      source: "nasdaq" as const,
      confidence: "official" as const,
      resolvedAt: "2026-09-29T00:00:00.000Z",
    };

    await expect(
      createSqliteHttpClient(fetcher).putInstrumentMetadata(metadata),
    ).resolves.toEqual({ ok: true });

    expect(fetcher).toHaveBeenCalledWith(
      "/api/storage/instruments/metadata",
      {
        method: "PUT",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(metadata),
      },
    );
  });

  it("marks only oversized market-data jobs for the bounded large-job route", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({ ok: true }));
    const job: MarketDataJob = {
      instrumentId: "US:AAPL",
      symbol: "AAPL",
      market: "US",
      requestedAt: "2027-01-01T00:00:00.000Z",
      status: "error",
      message: "x".repeat(300 * 1024),
      intervals: [],
    };

    await createSqliteHttpClient(fetcher).putMarketDataJob(job);

    expect(fetcher).toHaveBeenCalledWith(
      "/api/storage/market-data?kind=job",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ kind: "job", job }),
      }),
    );
  });

  it("keeps small market-data jobs on the default route", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({ ok: true }));
    const job: MarketDataJob = {
      instrumentId: "US:AAPL",
      symbol: "AAPL",
      market: "US",
      requestedAt: "2027-01-01T00:00:00.000Z",
      status: "complete",
      intervals: [],
    };

    await createSqliteHttpClient(fetcher).putMarketDataJob(job);

    expect(fetcher).toHaveBeenCalledWith(
      "/api/storage/market-data",
      expect.objectContaining({ method: "PUT" }),
    );
  });
});

it('reads an explicit library scope, forwards abort and rejects mismatched response scope',async()=>{
 const scope={accountId:'account:a',instrumentId:'US:EDZ'},signal=new AbortController().signal;
 const fetcher=vi.fn<typeof fetch>().mockResolvedValue(json({scope,revision:'r',bootstrap:{},accountDirectory:[],accountAliases:[],recallSummaries:[]}));
 await createSqliteHttpClient(fetcher).getLibraryScope(scope,signal);
 expect(fetcher).toHaveBeenCalledWith('/api/storage/library-scope?accountId=account%3Aa&instrumentId=US%3AEDZ',{cache:'no-store',signal});
 fetcher.mockResolvedValue(json({scope:{...scope,accountId:'different'}}));
 await expect(createSqliteHttpClient(fetcher).getLibraryScope(scope)).rejects.toThrow();
});

it("reads a daily market batch and omits missing response items", async () => {
  const controller = new AbortController();
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({ items: [
    { id: "HK:700", startDate: "2025-01-01", endDate: "2025-01-31", candles: [{ tradingDate: "2025-01-02" }], coverage: [] },
  ] }));
  const items = [
    { id: "US:AAPL", startDate: "2025-01-01", endDate: "2025-01-31" },
    { id: "HK:700", startDate: "2025-01-01", endDate: "2025-01-31" },
  ];
  const result = await createSqliteHttpClient(fetcher).getDailyMarketBatch!(items, controller.signal);
  expect(result).toEqual(new Map([["HK:700", { candles: [{ tradingDate: "2025-01-02" }], coverage: [] }]]));
  expect(fetcher).toHaveBeenCalledWith("/api/storage/market-data", {
    method: "POST", cache: "no-store", headers: { "content-type": "application/json" },
    body: JSON.stringify({ items: [items[1], items[0]] }), signal: controller.signal,
  });
});

it("rejects a daily batch item whose id or range does not match the request", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({ items: [
    { id: "HK:700", startDate: "2025-02-01", endDate: "2025-02-28", candles: [], coverage: [] },
  ] }));
  await expect(createSqliteHttpClient(fetcher).getDailyMarketBatch!([
    { id: "HK:700", startDate: "2025-01-01", endDate: "2025-01-31" },
  ])).rejects.toEqual(new StorageHttpError(200, "invalid-response", "Mismatched daily market batch item"));
});
