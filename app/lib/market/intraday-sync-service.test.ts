import "fake-indexeddb/auto";

import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  IntervalCoverageSegment,
  MarketCandleRecord,
} from "./contracts";
import {
  splitIntradayRequestRange,
  syncIntradayMarketData,
  syncIntradayMarketDataForRanges,
} from "./intraday-sync-service";
import { resolveTimeframeAvailability } from "./availability";
import { IndexedDbMarketDataRepository } from "../storage/legacy-indexeddb/indexeddb-market-data-repository";

const databases: string[] = [];

function repository() {
  const name = `trade-reviewer-intraday-sync-${crypto.randomUUID()}`;
  databases.push(name);
  return new IndexedDbMarketDataRepository(name);
}

const candle: MarketCandleRecord = {
  instrumentId: "HK:1810",
  interval: "15m",
  timestamp: "2025-01-02T02:30:00.000Z",
  open: "34.1",
  high: "35",
  low: "33.8",
  close: "34.5",
  volume: "1200",
  currency: "HKD",
  provider: "tencent",
  providerSymbol: "hk01810",
  adjustmentMode: "raw",
  fetchedAt: "2025-02-01T00:00:00.000Z",
};

const completeCoverage: IntervalCoverageSegment = {
  interval: "15m",
  requestedStart: "2025-01-01T00:00:00.000Z",
  requestedEnd: "2025-01-31T23:59:59.999Z",
  actualStart: candle.timestamp,
  actualEnd: candle.timestamp,
  status: "complete",
  provider: "tencent",
  fetchedAt: "2025-02-01T00:00:00.000Z",
};

function intradayResponse(candles = [candle]) {
  return Response.json({
    provider: "tencent",
    providerSymbol: "hk01810",
    fetchedAt: "2025-02-01T00:00:00.000Z",
    interval: "15m",
    adjustmentMode: "raw",
    warnings: [],
    request: {
      instrumentId: "HK:1810",
      symbol: "1810",
      market: "HK",
      interval: "15m",
      startTime: "2025-01-02T02:00:00.000Z",
      endTime: "2025-01-02T03:00:00.000Z",
    },
    candles: candles.map((record) => ({
      timestamp: record.timestamp,
      open: record.open,
      high: record.high,
      low: record.low,
      close: record.close,
      volume: record.volume,
    })),
  });
}

function syncOptions(repo: IndexedDbMarketDataRepository, fetcher: typeof fetch, signal?: AbortSignal) {
  return {
    instrumentId: "HK:1810",
    symbol: "1810",
    market: "HK" as const,
    currency: "HKD",
    required: {
      startTime: "2025-01-02T02:00:00.000Z",
      endTime: "2025-01-02T03:00:00.000Z",
    },
    repository: repo,
    fetcher,
    signal,
  };
}

afterEach(async () => {
  await Promise.all(
    databases.splice(0).map(
      (name) =>
        new Promise<void>((resolve, reject) => {
          const request = indexedDB.deleteDatabase(name);
          request.onsuccess = () => resolve();
          request.onerror = () => reject(request.error);
        }),
    ),
  );
});

describe("splitIntradayRequestRange", () => {
  it("splits inclusive intraday requests into provider-safe sub-500-bar chunks", () => {
    const chunks = splitIntradayRequestRange({
        startTime: "2025-01-01T00:00:00.000Z",
        endTime: "2025-05-01T00:00:00.000Z",
      });

    expect(chunks).toHaveLength(9);
    expect(chunks[0]).toEqual({
      startTime: "2025-01-01T00:00:00.000Z",
      endTime: "2025-01-14T23:59:59.999Z",
    });
    expect(chunks.at(-1)).toEqual({
      startTime: "2025-04-23T00:00:00.000Z",
      endTime: "2025-05-01T00:00:00.000Z",
    });
  });
});

describe("syncIntradayMarketData cache policy", () => {
  it("bypasses the browser HTTP cache for an explicit refresh", async () => {
    const repo = repository();
    const fetcher = vi.fn<typeof fetch>(async (_input, init) => {
      expect(init).toMatchObject({ cache: "no-store" });
      return intradayResponse();
    });

    await syncIntradayMarketData({
      ...syncOptions(repo, fetcher),
      forceRefresh: true,
    });
  });

  it("retries an unverified partial gap during an explicit refresh", async () => {
    const repo = repository();
    await repo.commitIntervalSyncResult({
      instrumentId: "US:F",
      interval: "1h",
      candles: [],
      coverage: [{
        interval: "1h",
        requestedStart: "2025-01-02T14:30:00.000Z",
        requestedEnd: "2025-01-02T15:30:00.000Z",
        status: "partial",
        reason: "未取得通过核验的历史小时线",
        fetchedAt: "2025-02-01T00:00:00.000Z",
      }],
    });
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      expect(init).toMatchObject({ cache: "no-store" });
      const url = new URL(String(input), "http://localhost");
      return Response.json({
        provider: "yahoo",
        providerSymbol: "F",
        fetchedAt: "2025-02-01T00:00:00.000Z",
        interval: "1h",
        adjustmentMode: "raw",
        warnings: [],
        request: {
          instrumentId: "US:F",
          symbol: "F",
          market: "US",
          interval: "1h",
          startTime: url.searchParams.get("start"),
          endTime: url.searchParams.get("end"),
        },
        candles: [
          "2025-01-02T14:30:00.000Z",
          "2025-01-02T15:30:00.000Z",
        ].map((timestamp) => ({
          timestamp,
          open: "10",
          high: "11",
          low: "9",
          close: "10.5",
          volume: "100",
        })),
      });
    });

    const result = await syncIntradayMarketData({
      instrumentId: "US:F",
      symbol: "F",
      market: "US",
      currency: "USD",
      required: {
        startTime: "2025-01-02T14:30:00.000Z",
        endTime: "2025-01-02T15:30:00.000Z",
      },
      interval: "1h",
      repository: repo,
      fetcher,
      forceRefresh: true,
    });

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ source: "network", status: "complete" });
    expect(result.requestedRanges).toEqual([{
      startTime: "2025-01-02T14:30:00.000Z",
      endTime: "2025-01-02T15:30:00.000Z",
    }]);
  });

  it("reconciles a force-refreshed hourly window from every stored legal bar", async () => {
    const repo = repository();
    const candles: MarketCandleRecord[] = [
      "2025-01-02T14:30:00.000Z",
      "2025-01-02T15:30:00.000Z",
    ].map((timestamp) => ({
      instrumentId: "US:F",
      interval: "1h",
      timestamp,
      open: "10",
      high: "11",
      low: "9",
      close: "10.5",
      volume: "100",
      currency: "USD",
      provider: "yahoo",
      providerSymbol: "F",
      adjustmentMode: "raw",
      fetchedAt: "2025-02-01T00:00:00.000Z",
    }));
    await repo.commitIntervalSyncResult({
      instrumentId: "US:F",
      interval: "1h",
      candles,
      coverage: [{
        interval: "1h",
        requestedStart: "2025-01-02T14:00:00.000Z",
        requestedEnd: "2025-01-02T16:00:00.000Z",
        status: "partial",
        reason: "source-unavailable",
        fetchedAt: "2025-02-01T00:00:00.000Z",
      }],
    });
    const fetcher = vi.fn<typeof fetch>();

    const result = await syncIntradayMarketData({
      instrumentId: "US:F",
      symbol: "F",
      market: "US",
      currency: "USD",
      required: {
        startTime: "2025-01-02T14:30:00.000Z",
        endTime: "2025-01-02T15:30:00.000Z",
      },
      interval: "1h",
      repository: repo,
      fetcher,
      forceRefresh: true,
    });

    expect(fetcher).not.toHaveBeenCalled();
    expect(result).toMatchObject({ source: "cache", status: "complete" });
    expect(result.coverage).toEqual(expect.arrayContaining([
      expect.objectContaining({
        requestedStart: "2025-01-02T14:30:00.000Z",
        requestedEnd: "2025-01-02T15:30:00.000Z",
        status: "complete",
      }),
    ]));
    expect(result.coverage).toEqual(expect.arrayContaining([
      expect.objectContaining({
        requestedStart: "2025-01-02T14:00:00.000Z",
        requestedEnd: "2025-01-02T14:29:59.999Z",
        status: "partial",
      }),
      expect.objectContaining({
        requestedStart: "2025-01-02T15:30:00.001Z",
        requestedEnd: "2025-01-02T16:00:00.000Z",
        status: "partial",
      }),
    ]));
  });

  it("uses the verified Hong Kong half-day close when reconciling hourly bars", async () => {
    const repo = repository();
    const candles: MarketCandleRecord[] = [
      "2026-02-16T01:30:00.000Z",
      "2026-02-16T02:30:00.000Z",
      "2026-02-16T03:30:00.000Z",
    ].map((timestamp) => ({
      instrumentId: "HK:1810",
      interval: "1h",
      timestamp,
      open: "10",
      high: "11",
      low: "9",
      close: "10.5",
      volume: "100",
      currency: "HKD",
      provider: "tencent",
      providerSymbol: "hk01810",
      adjustmentMode: "raw",
      fetchedAt: "2026-03-01T00:00:00.000Z",
    }));
    await repo.commitIntervalSyncResult({
      instrumentId: "HK:1810",
      interval: "1h",
      candles,
      coverage: [{
        interval: "1h",
        requestedStart: "2026-02-16T01:30:00.000Z",
        requestedEnd: "2026-02-16T08:00:00.000Z",
        status: "partial",
        reason: "source-unavailable",
      }],
    });

    const result = await syncIntradayMarketData({
      instrumentId: "HK:1810",
      symbol: "1810",
      market: "HK",
      currency: "HKD",
      required: {
        startTime: "2026-02-16T01:30:00.000Z",
        endTime: "2026-02-16T08:00:00.000Z",
      },
      interval: "1h",
      repository: repo,
      fetcher: vi.fn<typeof fetch>(),
      forceRefresh: true,
    });

    expect(result).toMatchObject({ source: "cache", status: "complete" });
  });

  it("does not request a known calendar range with no expected bar start", async () => {
    const repo = repository();
    const fetcher = vi.fn<typeof fetch>();

    const result = await syncIntradayMarketData({
      instrumentId: "US:ZM",
      symbol: "ZM",
      market: "US",
      currency: "USD",
      required: {
        startTime: "2024-11-27T16:07:00.000Z",
        endTime: "2024-11-27T16:29:59.999Z",
      },
      interval: "1h",
      repository: repo,
      fetcher,
    });

    expect(fetcher).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      source: "cache",
      status: "not-requested",
      requestedRanges: [],
    });
    expect(result.coverage).toEqual([]);
  });

  it("clears an old failure for a known empty range but keeps a real intraday gap retryable", async () => {
    const repo = repository();
    await repo.commitIntervalSyncResult({
      instrumentId: "US:ZM",
      interval: "1h",
      candles: [],
      coverage: [{
        interval: "1h",
        requestedStart: "2024-11-27T16:07:00.000Z",
        requestedEnd: "2024-11-27T16:29:59.999Z",
        status: "partial",
        reason: "source-unavailable",
        fetchedAt: "2024-11-28T00:00:00.000Z",
      }],
    });
    const fetcher = vi.fn<typeof fetch>();

    const empty = await syncIntradayMarketData({
      instrumentId: "US:ZM",
      symbol: "ZM",
      market: "US",
      currency: "USD",
      required: {
        startTime: "2024-11-27T16:07:00.000Z",
        endTime: "2024-11-27T16:29:59.999Z",
      },
      interval: "1h",
      repository: repo,
      fetcher,
    });

    expect(fetcher).not.toHaveBeenCalled();
    expect(empty.coverage).toEqual([
      expect.objectContaining({ status: "complete" }),
    ]);

    const realGapFetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input), "http://localhost");
      return Response.json({
        provider: "baidu",
        providerSymbol: "ZM",
        fetchedAt: "2024-11-28T00:00:00.000Z",
        interval: "1h",
        adjustmentMode: "raw",
        warnings: [],
        request: {
          instrumentId: "US:ZM",
          symbol: "ZM",
          market: "US",
          interval: "1h",
          startTime: url.searchParams.get("start"),
          endTime: url.searchParams.get("end"),
        },
        candles: [],
      });
    });
    const realGap = await syncIntradayMarketData({
      instrumentId: "US:ZM",
      symbol: "ZM",
      market: "US",
      currency: "USD",
      required: {
        startTime: "2024-11-27T16:30:00.000Z",
        endTime: "2024-11-27T16:59:59.999Z",
      },
      interval: "1h",
      repository: repo,
      fetcher: realGapFetcher,
    });

    expect(realGapFetcher).toHaveBeenCalledTimes(1);
    expect(realGap.requestedRanges).toEqual([{
      startTime: "2024-11-27T16:30:00.000Z",
      endTime: "2024-11-27T16:59:59.999Z",
    }]);
  });

  it("does not invent US hourly bars after the verified 2024-11-29 early close", async () => {
    const repo = repository();
    const fetcher = vi.fn<typeof fetch>();

    const result = await syncIntradayMarketData({
      instrumentId: "US:ZM",
      symbol: "ZM",
      market: "US",
      currency: "USD",
      required: {
        startTime: "2024-11-29T18:00:00.000Z",
        endTime: "2024-12-02T14:29:59.999Z",
      },
      interval: "1h",
      repository: repo,
      fetcher,
    });

    expect(fetcher).not.toHaveBeenCalled();
    expect(result.requestedRanges).toEqual([]);
  });
});

describe("archived intraday coverage", () => {
  it("skips an exact archived hour during a force refresh", async () => {
    const repo = repository();
    const archived: IntervalCoverageSegment = {
      interval: "1h",
      requestedStart: "2025-01-02T02:30:00.000Z",
      requestedEnd: "2025-01-02T02:30:00.000Z",
      status: "partial",
      reason: "no-data",
      archive: {
        category: "intraday-unavailable",
        reason: "分时接口未返回可核对的历史价格",
        reviewedAt: "2027-01-02T00:00:00.000Z",
        keys: ["2025-01-02T02:30:00.000Z"],
      },
    };
    await repo.commitIntervalSyncResult({
      instrumentId: "HK:1810",
      interval: "1h",
      candles: [],
      coverage: [archived],
    });
    const fetcher = vi.fn<typeof fetch>();

    const result = await syncIntradayMarketData({
      ...syncOptions(repo, fetcher),
      required: {
        startTime: "2025-01-02T02:30:00.000Z",
        endTime: "2025-01-02T02:30:00.000Z",
      },
      interval: "1h",
      forceRefresh: true,
    });

    expect(fetcher).not.toHaveBeenCalled();
    expect(result).toMatchObject({ source: "cache", status: "partial", requestedRanges: [] });
    expect(await repo.getIntervalCoverage("HK:1810", "1h")).toEqual([archived]);
  });
});

describe("syncIntradayMarketData", () => {
  it("continues after an unavailable historical gap and retains both outcomes", async () => {
    const repo = repository();
    await repo.commitIntervalSyncResult({
      instrumentId: "CN-SZ:000519",
      interval: "1h",
      candles: [],
      coverage: [{
        interval: "1h",
        requestedStart: "2023-03-08T00:00:00.000Z",
        requestedEnd: "2026-09-09T23:59:59.999Z",
        status: "complete",
        provider: "tencent",
        fetchedAt: "2026-09-15T00:00:00.000Z",
      }],
    });
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input), "http://localhost");
      if (fetcher.mock.calls.length === 1) {
        return Response.json(
          { error: { code: "source-unavailable", message: "历史区间不可用" } },
          { status: 502 },
        );
      }
      return Response.json({
        provider: "tencent",
        providerSymbol: "sz000519",
        fetchedAt: "2026-09-15T00:00:00.000Z",
        interval: "1h",
        adjustmentMode: "raw",
        warnings: [],
        request: {
          instrumentId: "CN-SZ:000519",
          symbol: "000519",
          market: "CN-SZ",
          interval: "1h",
          startTime: url.searchParams.get("start"),
          endTime: url.searchParams.get("end"),
        },
        candles: [
          {
            timestamp: "2026-09-10T01:30:00.000Z",
            open: "10",
            high: "11",
            low: "9",
            close: "10.5",
            volume: "1000",
          },
          {
            timestamp: "2026-09-10T02:30:00.000Z",
            open: "10.5",
            high: "11.5",
            low: "10",
            close: "11",
            volume: "1100",
          },
        ],
      });
    });

    const result = await syncIntradayMarketData({
      instrumentId: "CN-SZ:000519",
      symbol: "000519",
      market: "CN-SZ",
      currency: "CNY",
      required: {
        startTime: "2023-03-07T01:00:00.000Z",
        endTime: "2026-09-10T03:00:00.000Z",
      },
      interval: "1h",
      repository: repo,
      fetcher,
    });

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(String(fetcher.mock.calls[0]?.[0])).toContain(
      "start=2023-03-07T01%3A00%3A00.000Z",
    );
    expect(String(fetcher.mock.calls[1]?.[0])).toContain(
      "start=2026-09-10T00%3A00%3A00.000Z",
    );
    expect(result).toMatchObject({
      source: "network",
      status: "partial",
      error: {
        code: "source-unavailable",
        failedCount: 1,
        failedRanges: [{
          start: "2023-03-07T01:00:00.000Z",
          end: "2023-03-07T23:59:59.999Z",
          code: "source-unavailable",
        }],
      },
      candles: [
        expect.objectContaining({
          instrumentId: "CN-SZ:000519",
          timestamp: "2026-09-10T01:30:00.000Z",
        }),
        expect.objectContaining({
          instrumentId: "CN-SZ:000519",
          timestamp: "2026-09-10T02:30:00.000Z",
        }),
      ],
    });
    expect(result.coverage).toEqual(expect.arrayContaining([
      expect.objectContaining({
        requestedStart: "2023-03-07T01:00:00.000Z",
        status: "partial",
        reason: "source-unavailable",
      }),
      expect.objectContaining({
        requestedStart: "2026-09-10T00:00:00.000Z",
        status: "complete",
      }),
    ]));
    expect(await repo.getCandles(
      "CN-SZ:000519",
      "1h",
      "2026-09-10T00:00:00.000Z",
      "2026-09-10T03:00:00.000Z",
    )).toEqual(expect.arrayContaining([
      expect.objectContaining({ timestamp: "2026-09-10T01:30:00.000Z" }),
      expect.objectContaining({ timestamp: "2026-09-10T02:30:00.000Z" }),
    ]));

    const retryFetcher = vi.fn<typeof fetch>(async (input, init) => {
      expect(init).toMatchObject({ cache: "no-store" });
      const url = new URL(String(input), "http://localhost");
      expect(url.searchParams.get("start")).toBe(
        "2023-03-07T01:00:00.000Z",
      );
      expect(url.searchParams.get("end")).toBe(
        "2023-03-07T23:59:59.999Z",
      );
      return Response.json({
        provider: "tencent",
        providerSymbol: "sz000519",
        fetchedAt: "2026-09-15T00:01:00.000Z",
        interval: "1h",
        adjustmentMode: "raw",
        warnings: [],
        request: {
          instrumentId: "CN-SZ:000519",
          symbol: "000519",
          market: "CN-SZ",
          interval: "1h",
          startTime: url.searchParams.get("start"),
          endTime: url.searchParams.get("end"),
        },
        candles: [
          "2023-03-07T01:30:00.000Z",
          "2023-03-07T02:30:00.000Z",
          "2023-03-07T03:30:00.000Z",
          "2023-03-07T05:00:00.000Z",
          "2023-03-07T06:00:00.000Z",
        ].map((timestamp) => ({
          timestamp,
          open: "10",
          high: "11",
          low: "9",
          close: "10.5",
          volume: "1000",
        })),
      });
    });

    const retried = await syncIntradayMarketData({
      instrumentId: "CN-SZ:000519",
      symbol: "000519",
      market: "CN-SZ",
      currency: "CNY",
      required: {
        startTime: "2023-03-07T01:00:00.000Z",
        endTime: "2026-09-10T03:00:00.000Z",
      },
      interval: "1h",
      repository: repo,
      fetcher: retryFetcher,
      forceRefresh: true,
    });

    expect(retryFetcher).toHaveBeenCalledTimes(1);
    expect(retried).toMatchObject({
      source: "network",
      status: "complete",
      requestedRanges: [{
        startTime: "2023-03-07T01:00:00.000Z",
        endTime: "2023-03-07T23:59:59.999Z",
      }],
    });
    expect(retried.error).toBeUndefined();
    expect(retried.failedRanges).toBeUndefined();
    expect(retried.coverage).toEqual(expect.arrayContaining([
      expect.objectContaining({
        requestedStart: "2023-03-07T01:00:00.000Z",
        requestedEnd: "2023-03-07T23:59:59.999Z",
        status: "complete",
      }),
      expect.objectContaining({
        requestedStart: "2026-09-10T00:00:00.000Z",
        status: "complete",
      }),
    ]));
  });

  it("syncs every requested range and returns their combined candles", async () => {
    const repo = repository();
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input), "http://localhost");
      const timestamp = url.searchParams.get("start")!;
      return Response.json({
        provider: "yahoo",
        providerSymbol: "01810.HK",
        fetchedAt: "2025-02-01T00:00:00.000Z",
        interval: "1h",
        adjustmentMode: "raw",
        warnings: [],
        request: {
          instrumentId: "HK:1810",
          symbol: "1810",
          market: "HK",
          interval: "1h",
          startTime: timestamp,
          endTime: url.searchParams.get("end"),
        },
        candles: [{
          timestamp,
          open: "34.1",
          high: "35",
          low: "33.8",
          close: "34.5",
          volume: "1200",
        }],
      });
    });

    const result = await syncIntradayMarketDataForRanges({
      instrumentId: "HK:1810",
      symbol: "1810",
      market: "HK",
      currency: "HKD",
      requiredRanges: [
        {
          startTime: "2025-01-02T01:30:00.000Z",
          endTime: "2025-01-02T01:30:00.000Z",
        },
        {
          startTime: "2025-01-03T01:30:00.000Z",
          endTime: "2025-01-03T01:30:00.000Z",
        },
      ],
      repository: repo,
      fetcher,
      interval: "1h",
    });

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result.status).toBe("complete");
    expect(result.candles.map((item) => item.timestamp)).toEqual([
      "2025-01-02T01:30:00.000Z",
      "2025-01-03T01:30:00.000Z",
    ]);
  });

  it("syncs native hourly candles and persists an hourly knowledge boundary", async () => {
    const repo = repository();
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input), "http://localhost");
      return Response.json({
        provider: "yahoo",
        providerSymbol: "01810.HK",
        fetchedAt: "2025-02-01T00:00:00.000Z",
        interval: "1h",
        adjustmentMode: "raw",
        warnings: [],
        request: {
          instrumentId: "HK:1810",
          symbol: "1810",
          market: "HK",
          interval: "1h",
          startTime: url.searchParams.get("start"),
          endTime: url.searchParams.get("end"),
        },
        candles: [
          {
            timestamp: "2025-01-02T02:30:00.000Z",
            open: "34.1",
            high: "35",
            low: "33.8",
            close: "34.5",
            volume: "1200",
          },
        ],
      });
    });
    const options = {
      ...syncOptions(repo, fetcher),
      interval: "1h" as never,
    };

    const result = await syncIntradayMarketData(options);

    expect(fetcher.mock.calls[0]?.[0]).toContain("interval=1h");
    expect(result).toMatchObject({
      source: "network",
      status: "complete",
      candles: [
        expect.objectContaining({
          interval: "1h",
          knowledgeAt: "2025-01-02T03:30:00.000Z",
        }),
      ],
    });
    expect(
      await repo.getCandles(
        "HK:1810",
        "1h" as never,
        "2025-01-02T02:00:00.000Z",
        "2025-01-02T04:00:00.000Z",
      ),
    ).toHaveLength(1);
  });

  it("accepts and persists the Sina US hourly provider identity", async () => {
    const repo = repository();
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input), "http://localhost");
      return Response.json({
        provider: "sina",
        providerSymbol: "MSFT",
        fetchedAt: "2026-08-31T00:00:00.000Z",
        interval: "1h",
        adjustmentMode: "raw",
        warnings: [],
        request: {
          instrumentId: "US:MSFT",
          symbol: "MSFT",
          market: "US",
          interval: "1h",
          startTime: url.searchParams.get("start"),
          endTime: url.searchParams.get("end"),
        },
        candles: [{
          timestamp: "2026-02-20T14:30:00.000Z",
          open: "397.00",
          high: "398.50",
          low: "396.50",
          close: "398.00",
          volume: "1200",
        }],
      });
    });

    const result = await syncIntradayMarketData({
      instrumentId: "US:MSFT",
      symbol: "MSFT",
      market: "US",
      currency: "USD",
      required: {
        startTime: "2026-02-20T14:30:00.000Z",
        endTime: "2026-02-20T14:30:00.000Z",
      },
      interval: "1h",
      repository: repo,
      fetcher,
    });

    expect(result).toMatchObject({
      source: "network",
      status: "complete",
      candles: [expect.objectContaining({ provider: "sina", close: "398.00" })],
    });
    expect(await repo.getProviderSymbol("US:MSFT", "sina")).toBe("MSFT");
  });

  it("does not request the network for complete cached 15m coverage", async () => {
    const repo = repository();
    await repo.commitIntervalSyncResult({
      instrumentId: "HK:1810",
      interval: "15m",
      candles: [candle],
      coverage: [completeCoverage],
      providerSymbol: { provider: "tencent", symbol: "hk01810" },
    });
    const fetcher = vi.fn<typeof fetch>();

    const result = await syncIntradayMarketData({
      instrumentId: "HK:1810",
      symbol: "1810",
      market: "HK",
      currency: "HKD",
      required: {
        startTime: "2025-01-01T00:00:00.000Z",
        endTime: "2025-01-31T23:59:59.999Z",
      },
      repository: repo,
      fetcher,
    });

    expect(result.source).toBe("cache");
    expect(result.candles).toEqual([candle]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("returns existing candles when the provider is unavailable", async () => {
    const repo = repository();
    await repo.commitIntervalSyncResult({
      instrumentId: "HK:1810",
      interval: "15m",
      candles: [candle],
      coverage: [],
      providerSymbol: { provider: "tencent", symbol: "hk01810" },
    });
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json(
        { error: { code: "source-unavailable", message: "temporary outage" } },
        { status: 502 },
      ),
    );

    const result = await syncIntradayMarketData(syncOptions(repo, fetcher));

    expect(result).toMatchObject({
      source: "network",
      status: "partial",
      candles: [candle],
    });
    expect(result.coverage).toEqual([
      expect.objectContaining({
        status: "partial",
        reason: "source-unavailable",
      }),
    ]);
  });

  it("returns the provider error detail with retained candles", async () => {
    const repo = repository();
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json(
        {
          error: {
            code: "source-unavailable",
            message: "百度行情源未返回该股票数据",
          },
        },
        { status: 502 },
      ),
    );

    const result = await syncIntradayMarketData(syncOptions(repo, fetcher));

    expect(result).toMatchObject({
      status: "source-unavailable",
      error: {
        code: "source-unavailable",
        message: expect.stringContaining("百度行情源未返回该股票数据"),
      },
    });
  });

  it.each([
    {
      label: "invalid response",
      expected: "invalid-response",
      response: () => Response.json({ changed: "shape" }),
    },
    {
      label: "rate limit",
      expected: "source-rate-limited",
      response: () =>
        Response.json(
          { error: { code: "source-rate-limited" } },
          { status: 429 },
        ),
    },
    {
      label: "access refusal",
      expected: "source-forbidden",
      response: () =>
        Response.json(
          { error: { code: "source-forbidden" } },
          { status: 403 },
        ),
    },
  ] as const)(
    "preserves $label identity at the synchronization boundary",
    async ({ expected, response }) => {
      const repo = repository();
      const result = await syncIntradayMarketData(
        syncOptions(repo, vi.fn<typeof fetch>(async () => response())),
      );

      expect(result.status).toBe(expected);
    },
  );

  it("does not commit a response after its signal is aborted", async () => {
    const repo = repository();
    const controller = new AbortController();
    const fetcher = vi.fn<typeof fetch>(async () => {
      controller.abort();
      return intradayResponse();
    });

    await expect(
      syncIntradayMarketData(syncOptions(repo, fetcher, controller.signal)),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(
      await repo.getCandles(
        "HK:1810",
        "15m",
        "2025-01-02T02:00:00.000Z",
        "2025-01-02T03:00:00.000Z",
      ),
    ).toEqual([]);
    expect(await repo.getIntervalCoverage("HK:1810", "15m")).toEqual([]);
  });

  it("fails fast when parsing raises AbortError without an aborted signal", async () => {
    const repo = repository();
    const response = new Response();
    vi.spyOn(response, "json").mockRejectedValue(
      new DOMException("route body aborted", "AbortError"),
    );
    const fetcher = vi.fn<typeof fetch>(async () => response);

    await expect(
      syncIntradayMarketData(syncOptions(repo, fetcher)),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(await repo.getIntervalCoverage("HK:1810", "15m")).toEqual([]);
  });

  it("records a provider history limit as stable partial coverage", async () => {
    const repo = repository();
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json(
        {
          error: {
            code: "provider-history-limit",
            message: "provider does not retain this range",
          },
        },
        { status: 502 },
      ),
    );

    const result = await syncIntradayMarketData(syncOptions(repo, fetcher));

    expect(result.status).toBe("partial");
    expect(result.coverage).toEqual([
      expect.objectContaining({
        status: "partial",
        reason: "provider-history-limit",
      }),
    ]);
    expect(
      await repo.getProviderSymbol("HK:1810", "tencent"),
    ).toBeUndefined();
    expect(
      resolveTimeframeAvailability({
        intradayCandles: result.candles,
        dailyCandles: [],
        intradayCoverage: result.coverage,
      })["15m"],
    ).toEqual({
      enabled: false,
      reason: "公开行情源未覆盖该交易日期的 15 分钟行情",
    });
  });

  it("preserves complete coverage when a history-limit refresh overlaps it", async () => {
    const repo = repository();
    const confirmedCoverage: IntervalCoverageSegment = {
      ...completeCoverage,
      requestedStart: "2025-01-01T00:00:00.000Z",
      requestedEnd: "2025-03-31T23:59:59.999Z",
    };
    await repo.commitIntervalSyncResult({
      instrumentId: "HK:1810",
      interval: "15m",
      candles: [candle],
      coverage: [confirmedCoverage],
      providerSymbol: { provider: "tencent", symbol: "hk01810" },
    });
    const historyLimitFetcher = vi.fn<typeof fetch>(async () =>
      Response.json(
        { error: { code: "provider-history-limit" } },
        { status: 502 },
      ),
    );

    const refreshed = await syncIntradayMarketData({
      instrumentId: "HK:1810",
      symbol: "1810",
      market: "HK",
      currency: "HKD",
      required: {
        startTime: "2025-02-01T00:00:00.000Z",
        endTime: "2025-04-30T23:59:59.999Z",
      },
      repository: repo,
      fetcher: historyLimitFetcher,
    });

    expect(refreshed.requestedRanges).toEqual([
      {
        startTime: "2025-04-01T00:00:00.000Z",
        endTime: "2025-04-14T23:59:59.999Z",
      },
      {
        startTime: "2025-04-15T00:00:00.000Z",
        endTime: "2025-04-28T23:59:59.999Z",
      },
      {
        startTime: "2025-04-29T00:00:00.000Z",
        endTime: "2025-04-30T23:59:59.999Z",
      },
    ]);
    expect(refreshed.coverage).toEqual(
      expect.arrayContaining([
        confirmedCoverage,
        expect.objectContaining({
          status: "partial",
          requestedStart: "2025-04-01T00:00:00.000Z",
          requestedEnd: "2025-04-14T23:59:59.999Z",
          reason: "provider-history-limit",
        }),
      ]),
    );
    expect(
      refreshed.coverage.filter((segment) => segment.status === "partial"),
    ).toHaveLength(3);

    const cacheOnlyFetcher = vi.fn<typeof fetch>();
    const cached = await syncIntradayMarketData({
      instrumentId: "HK:1810",
      symbol: "1810",
      market: "HK",
      currency: "HKD",
      required: {
        startTime: "2025-02-01T00:00:00.000Z",
        endTime: "2025-03-31T23:59:59.999Z",
      },
      repository: repo,
      fetcher: cacheOnlyFetcher,
    });

    expect(cached).toMatchObject({ source: "cache", status: "complete" });
    expect(cacheOnlyFetcher).not.toHaveBeenCalled();
  });

  it("keeps a sparse session response partial and retries only its missing ranges", async () => {
    const repo = repository();
    const fetcher = vi.fn<typeof fetch>(async () => intradayResponse());
    const first = await syncIntradayMarketData(syncOptions(repo, fetcher));
    const missingFetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input), "http://localhost");
      return Response.json({
        provider: "tencent",
        providerSymbol: "hk01810",
        fetchedAt: "2025-02-01T00:00:00.000Z",
        interval: "15m",
        adjustmentMode: "raw",
        warnings: [],
        request: {
          instrumentId: "HK:1810",
          symbol: "1810",
          market: "HK",
          interval: "15m",
          startTime: url.searchParams.get("start"),
          endTime: url.searchParams.get("end"),
        },
        candles: [],
      });
    });
    const second = await syncIntradayMarketData(
      syncOptions(repo, missingFetcher),
    );
    const cachedFetcher = vi.fn<typeof fetch>();
    const third = await syncIntradayMarketData(
      syncOptions(repo, cachedFetcher),
    );

    expect(first).toMatchObject({ source: "network", status: "partial" });
    expect(first.coverage).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          requestedStart: candle.timestamp,
          requestedEnd: candle.timestamp,
          status: "complete",
        }),
        expect.objectContaining({
          requestedStart: "2025-01-02T02:00:00.000Z",
          requestedEnd: "2025-01-02T03:00:00.000Z",
          status: "partial",
          reason: "missing-candles",
        }),
      ]),
    );
    expect(second.requestedRanges).toEqual([
      {
        startTime: "2025-01-02T02:00:00.000Z",
        endTime: "2025-01-02T02:29:59.999Z",
      },
      {
        startTime: "2025-01-02T02:30:00.001Z",
        endTime: "2025-01-02T03:00:00.000Z",
      },
    ]);
    expect(third).toMatchObject({
      source: "cache",
      status: "partial",
      candles: [
        expect.objectContaining({
          timestamp: candle.timestamp,
        }),
      ],
    });
    expect(third.coverage).toEqual(
      expect.arrayContaining([
      expect.objectContaining({
          requestedStart: "2025-01-02T02:00:00.000Z",
          requestedEnd: "2025-01-02T02:29:59.999Z",
          status: "partial",
        }),
        expect.objectContaining({
          requestedStart: "2025-01-02T02:30:00.001Z",
          requestedEnd: "2025-01-02T03:00:00.000Z",
          status: "partial",
        }),
      ]),
    );
    expect(missingFetcher).toHaveBeenCalledTimes(2);
    expect(cachedFetcher).not.toHaveBeenCalled();
  });

  it("rejects a response for a different instrument before persistence", async () => {
    const repo = repository();
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({
        ...((await intradayResponse().json()) as object),
        request: {
          instrumentId: "HK:9999",
          symbol: "9999",
          market: "HK",
          interval: "15m",
          startTime: "2025-01-02T02:00:00.000Z",
          endTime: "2025-01-02T03:00:00.000Z",
        },
      }),
    );

    await expect(
      syncIntradayMarketData(syncOptions(repo, fetcher)),
    ).rejects.toThrow("行情接口响应标的不匹配");
    expect(
      await repo.getCandles(
        "HK:1810",
        "15m",
        "2025-01-02T02:00:00.000Z",
        "2025-01-02T03:00:00.000Z",
      ),
    ).toEqual([]);
  });

  it("accepts a provider response keyed by a historical market-data symbol", async () => {
    const repo = repository();
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({
        provider: "baidu",
        providerSymbol: "META",
        fetchedAt: "2025-02-01T00:00:00.000Z",
        interval: "1h",
        adjustmentMode: "raw",
        warnings: [],
        request: {
          instrumentId: "US:META",
          symbol: "META",
          market: "US",
          interval: "1h",
          startTime: "2025-01-02T14:30:00.000Z",
          endTime: "2025-01-02T15:30:00.000Z",
        },
        candles: [{
          timestamp: "2025-01-02T14:30:00.000Z",
          open: "10",
          high: "11",
          low: "9",
          close: "10.5",
          volume: "1000",
        }],
      }),
    );

    const result = await syncIntradayMarketData({
      instrumentId: "US:FB",
      symbol: "META",
      market: "US",
      currency: "USD",
      required: {
        startTime: "2025-01-02T14:30:00.000Z",
        endTime: "2025-01-02T15:30:00.000Z",
      },
      repository: repo,
      fetcher,
      interval: "1h",
    });

    expect(result.candles).toHaveLength(1);
    expect(result.candles[0]).toMatchObject({
      instrumentId: "US:FB",
      providerSymbol: "META",
    });
  });

  it("retries only the missing sides of capped actual coverage and then stabilizes no-data gaps", async () => {
    const repo = repository();
    const cappedCoverage: IntervalCoverageSegment = {
      interval: "15m",
      requestedStart: "2025-01-02T02:00:00.000Z",
      requestedEnd: "2025-01-02T03:00:00.000Z",
      actualStart: "2025-01-02T02:15:00.000Z",
      actualEnd: "2025-01-02T02:30:00.000Z",
      status: "partial",
      provider: "tencent",
      reason: "provider-history-limit",
      fetchedAt: "2025-02-01T00:00:00.000Z",
    };
    await repo.commitIntervalSyncResult({
      instrumentId: "HK:1810",
      interval: "15m",
      candles: [candle],
      coverage: [cappedCoverage],
      providerSymbol: { provider: "tencent", symbol: "hk01810" },
    });
    const historyLimitFetcher = vi.fn<typeof fetch>(async () =>
      Response.json(
        { error: { code: "provider-history-limit" } },
        { status: 502 },
      ),
    );

    const first = await syncIntradayMarketData(
      syncOptions(repo, historyLimitFetcher),
    );

    expect(first.requestedRanges).toEqual([
      {
        startTime: "2025-01-02T02:00:00.000Z",
        endTime: "2025-01-02T02:14:59.999Z",
      },
      {
        startTime: "2025-01-02T02:30:00.001Z",
        endTime: "2025-01-02T03:00:00.000Z",
      },
    ]);
    expect(first.coverage).toEqual(
      expect.arrayContaining([
        cappedCoverage,
        expect.objectContaining({
          requestedStart: "2025-01-02T02:00:00.000Z",
          requestedEnd: "2025-01-02T02:14:59.999Z",
          status: "partial",
        }),
        expect.objectContaining({
          requestedStart: "2025-01-02T02:30:00.001Z",
          requestedEnd: "2025-01-02T03:00:00.000Z",
          status: "partial",
        }),
      ]),
    );

    const noLoopFetcher = vi.fn<typeof fetch>();
    const second = await syncIntradayMarketData(
      syncOptions(repo, noLoopFetcher),
    );
    expect(second.source).toBe("cache");
    expect(second.status).toBe("partial");
    expect(noLoopFetcher).not.toHaveBeenCalled();
  });

  it("persists a no-data error as a stable partial coverage segment", async () => {
    const repo = repository();
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json(
        { error: { code: "no-data", message: "该日期没有公开行情" } },
        { status: 502 },
      ),
    );

    const first = await syncIntradayMarketData(
      syncOptions(repo, fetcher),
    );

    expect(first.status).toBe("partial");
    expect(first.coverage).toEqual([
      expect.objectContaining({
        interval: "15m",
        status: "partial",
        reason: "no-data",
      }),
    ]);

    const secondFetcher = vi.fn<typeof fetch>();
    const second = await syncIntradayMarketData(
      syncOptions(repo, secondFetcher),
    );
    expect(second.source).toBe("cache");
    expect(second.status).toBe("partial");
    expect(secondFetcher).not.toHaveBeenCalled();
  });

  it("rejects an intraday route response without echoed request identity", async () => {
    const repo = repository();
    const fetcher = vi.fn<typeof fetch>(async () => {
      const body = (await intradayResponse().json()) as Record<string, unknown>;
      delete body.request;
      return Response.json(body);
    });

    await expect(
      syncIntradayMarketData(syncOptions(repo, fetcher)),
    ).rejects.toThrow("行情接口响应标的不匹配");
  });
});
