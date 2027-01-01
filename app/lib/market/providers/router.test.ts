import { describe, expect, it, vi } from "vitest";
import type {
  IntradayCandleRequest,
  IntradayProviderResult,
  MarketDataProvider,
} from "../contracts";
import { createProviderRouter, fetchWithProviderFallback } from "./router";

const request: IntradayCandleRequest = {
  instrumentId: "CN-SZ:000001",
  symbol: "000001",
  market: "CN-SZ",
  interval: "1h",
  startTime: "2026-12-14T01:30:00.000Z",
  endTime: "2026-12-14T07:30:00.000Z",
};

function baostockResult(signalSeen: (signal?: AbortSignal) => void): MarketDataProvider {
  return {
    id: "baostock",
    supports: (market) => market === "CN-SZ" || market === "CN-SH",
    fetchDaily: vi.fn(),
    fetchIntraday: vi.fn(async (_request, _fetcher, signal): Promise<IntradayProviderResult> => {
      signalSeen(signal);
      return {
        provider: "baostock",
        providerSymbol: "sz.000001",
        fetchedAt: "2026-12-27T00:00:00.000Z",
        interval: "1h",
        warnings: [],
        candles: [{
          timestamp: "2026-12-14T01:30:00.000Z",
          open: "10",
          high: "11",
          low: "9",
          close: "10.5",
          volume: "100",
        }],
      };
    }),
  };
}

describe("intraday provider router", () => {
  it("bounds a stalled source and reaches BaoStock without losing its result", async () => {
    vi.useFakeTimers();
    try {
      let seenSignal: AbortSignal | undefined;
      const router = createProviderRouter(
        vi.fn(async () => new Promise<Response>(() => {})),
        { baostockProvider: baostockResult((signal) => { seenSignal = signal; }) },
      );
      const pending = router.fetchIntraday(request);
      await vi.advanceTimersByTimeAsync(6_000);
      const result = await pending;
      expect(result.provider).toBe("baostock");
      expect(seenSignal).toBeInstanceOf(AbortSignal);
    } finally {
      vi.useRealTimers();
    }
  });

  it("propagates caller cancellation instead of reporting a source timeout", async () => {
    const controller = new AbortController();
    let fetchSignal: AbortSignal | undefined;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      fetchSignal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    });
    const router = createProviderRouter(fetcher, { signal: controller.signal });
    const pending = router.fetchIntraday(request);
    controller.abort(new DOMException("cancelled", "AbortError"));
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchSignal?.aborted).toBe(true);
  });

  it("blocks a provider retry after caller cancellation reaches its fetch", async () => {
    const controller = new AbortController();
    let fetchCalls = 0;
    const provider: MarketDataProvider = {
      id: "tencent",
      supports: () => true,
      fetchDaily: vi.fn(),
      fetchIntraday: vi.fn(async (_request, boundedFetch) => {
        try {
          await boundedFetch!("https://example.test/candle");
        } catch {
          await boundedFetch!("https://example.test/candle");
        }
        throw new Error("unreachable");
      }),
    };
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls += 1;
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      });
    });
    const pending = fetchWithProviderFallback(
      [provider], request, fetcher, (candidate, nextRequest, boundedFetch) =>
        candidate.fetchIntraday(nextRequest, boundedFetch), controller.signal,
    );
    controller.abort(new DOMException("cancelled", "AbortError"));
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await Promise.resolve();
    expect(fetchCalls).toBe(1);
  });

  it("continues after an empty result from any provider, not only Tiger", async () => {
    const empty: MarketDataProvider = {
      id: "yahoo",
      supports: () => true,
      fetchDaily: vi.fn(),
      fetchIntraday: vi.fn(),
    };
    const full: IntradayProviderResult = {
      provider: "baidu",
      providerSymbol: "TEST",
      fetchedAt: "2026-12-27T00:00:00.000Z",
      interval: "1h",
      warnings: [],
      candles: [{
        timestamp: "2026-12-14T01:30:00.000Z",
        open: "10", high: "11", low: "9", close: "10.5", volume: "100",
      }],
    };
    const next: MarketDataProvider = { ...empty, id: "baidu" };

    const result = await fetchWithProviderFallback(
      [empty, next],
      request,
      fetch,
      async (provider) => provider.id === "yahoo" ? {
        provider: "yahoo", providerSymbol: "TEST", fetchedAt: "", interval: "1h", warnings: [], candles: [],
      } : full,
    );

    expect(result.provider).toBe("baidu");
  });

  it("keeps a fuller partial result when the final source is poorer", async () => {
    const provider = (id: MarketDataProvider["id"]): MarketDataProvider => ({
      id,
      supports: () => true,
      fetchDaily: vi.fn(),
      fetchIntraday: vi.fn(),
    });
    const partial: IntradayProviderResult = {
      provider: "baidu", providerSymbol: "TEST", fetchedAt: "", interval: "1h",
      warnings: ["provider-history-limit"],
      candles: [
        { timestamp: "2026-12-14T01:30:00.000Z", open: "1", high: "2", low: "1", close: "2", volume: "1" },
        { timestamp: "2026-12-14T02:30:00.000Z", open: "2", high: "3", low: "2", close: "3", volume: "1" },
      ],
    };
    const poorer: IntradayProviderResult = {
      ...partial,
      provider: "yahoo",
      warnings: [],
      candles: [partial.candles[0]!],
    };

    const result = await fetchWithProviderFallback(
      [provider("baidu"), provider("yahoo")],
      request,
      fetch,
      async (candidate) => candidate.id === "baidu" ? partial : poorer,
      undefined,
      (value) => value.warnings.includes("provider-history-limit"),
    );

    expect(result.provider).toBe("baidu");
    expect(result.candles).toHaveLength(2);
  });

  it.each([
    {
      label: "winter",
      startTime: "2026-12-29T04:30:00.000Z",
      endTime: "2026-12-29T14:30:00.000Z",
      eastmoneyLocal: "2026-12-28 23:30:00",
      sinaEnd: "2026-12-29 10:30:00",
      expectedTimestamp: "2026-12-29T14:30:00.000Z",
    },
    {
      label: "summer",
      startTime: "2026-06-29T04:30:00.000Z",
      endTime: "2026-06-29T13:30:00.000Z",
      eastmoneyLocal: "2026-06-29 00:30:00",
      sinaEnd: "2026-06-29 10:30:00",
      expectedTimestamp: "2026-06-29T13:30:00.000Z",
    },
  ])("rejects out-of-session Eastmoney US 1h data in $label", async ({
    startTime,
    endTime,
    eastmoneyLocal,
    sinaEnd,
    expectedTimestamp,
  }) => {
    const hosts: string[] = [];
    const result = await createProviderRouter(async (input) => {
      const url = new URL(String(input));
      hosts.push(url.host);
      if (url.host === "ifzq.gtimg.cn") {
        throw new Error("Tencent unavailable");
      }
      if (url.host.includes("eastmoney.com")) {
        return Response.json({
          data: {
            code: "SNDK",
            klines: [`${eastmoneyLocal},100,101,102,99,100`],
          },
        });
      }
      if (url.host === "stock.finance.sina.com.cn") {
        return Response.json([{
          d: sinaEnd,
          o: "100",
          h: "101",
          l: "99",
          c: "100.5",
          v: "100",
        }]);
      }
      throw new Error("later providers should not be requested");
    }).fetchIntraday({
      instrumentId: "US:SNDK",
      symbol: "SNDK",
      market: "US",
      interval: "1h",
      startTime,
      endTime,
    });

    expect(hosts).toEqual([
      "ifzq.gtimg.cn",
      "63.push2his.eastmoney.com",
      "stock.finance.sina.com.cn",
    ]);
    expect(result).toMatchObject({
      provider: "sina",
      interval: "1h",
      candles: [expect.objectContaining({ timestamp: expectedTimestamp })],
    });
  });
});
