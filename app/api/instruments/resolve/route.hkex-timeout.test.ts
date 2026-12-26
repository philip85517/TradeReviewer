import { afterEach, expect, it, vi } from "vitest";
import { TENCENT_HK_700 } from "../../../lib/instruments/providers/__fixtures__/provider-responses";
import * as workbookWorker from "../../../lib/instruments/providers/hkex-workbook-worker";
import { HkexDirectoryProvider } from "../../../lib/instruments/providers/hkex-directory";
import { InstrumentMetadataProviderError } from "../../../lib/instruments/providers/metadata-errors";
import type { CatalogCache } from "../../../lib/instruments/providers/nasdaq-directory";
import { createMetadataRouter } from "../../../lib/instruments/providers/metadata-router";
import { GET } from "./route";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

class MemoryCatalogCache implements CatalogCache {
  readonly entries = new Map<string, Response>();
  async match(key: string) { return this.entries.get(key)?.clone(); }
  async put(key: string, response: Response) { this.entries.set(key, response.clone()); }
}

function rowsForHkexHeaders(headers: readonly string[]) {
  return headers.includes("Name of ETP")
    ? [{ "Stock Code": "7226", "Name of ETP": "CSOP Hang Seng TECH Index Daily (2x) Leveraged Product" }]
    : [{ "Stock Code": "700", "Name of Securities": "TENCENT HOLDINGS", Category: "Equity", "Sub-Category": "Equity Securities (Main Board)" }];
}

it("hedges a slow HKEX body with a validated ready ETP and keeps the four-second budget", async () => {
  vi.useFakeTimers();
  const cache = new MemoryCatalogCache();
  const parse = vi.spyOn(workbookWorker, "workbookRows").mockImplementation(async (_bytes, headers) => rowsForHkexHeaders(headers));
  const pendingBody = new ReadableStream<Uint8Array>();
  const urls: string[] = [];
  const fetcher = vi.fn<typeof fetch>(async (input) => {
    const url = String(input); urls.push(url);
    return url.endsWith("ListOfSecurities.xlsx")
      ? new Response(pendingBody)
      : new Response("Stock Code ,Name of ETP\n7226,CSOP Hang Seng TECH Index Daily (2x) Leveraged Product\n");
  });
  const provider = new HkexDirectoryProvider({ cache, fetcher, now: Date.now });
  const router = createMetadataRouter(fetcher, Date.now, { HK: [provider] });
  const pending = router.resolve({ market: "HK", symbol: "7226" });

  await vi.advanceTimersByTimeAsync(350);
  await Promise.resolve();
  expect(urls.filter((url) => url.endsWith(".csv"))).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(3_650);

  await expect(pending).resolves.toMatchObject({ symbol: "7226", assetType: "etf", source: "hkex" });
  expect(vi.getTimerCount()).toBe(0);
  parse.mockRestore();
});

it("keeps primary directory priority when a prefetched ETP matches first", async () => {
  vi.useFakeTimers();
  const cache = new MemoryCatalogCache();
  vi.spyOn(workbookWorker, "workbookRows").mockImplementation(async (_bytes, headers) =>
    headers.includes("Name of ETP")
      ? [{ "Stock Code": "700", "Name of ETP": "Secondary name" }]
      : rowsForHkexHeaders(headers),
  );
  const fetcher = vi.fn<typeof fetch>(async (input) => {
    if (String(input).endsWith(".csv")) return new Response("ETP");
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        setTimeout(() => {
          controller.enqueue(new Uint8Array([1]));
          controller.close();
        }, 600);
      },
    }));
  });
  const provider = new HkexDirectoryProvider({ cache, fetcher, now: Date.now });
  const router = createMetadataRouter(fetcher, Date.now, { HK: [provider] });
  const lookup = { market: "HK", symbol: "700" } as const;
  const pending = router.resolve(lookup);
  await vi.advanceTimersByTimeAsync(400);
  expect(provider.getReadyEtp(lookup)?.name).toBe("Secondary name");
  await vi.advanceTimersByTimeAsync(200);
  await expect(pending).resolves.toMatchObject({ name: "TENCENT HOLDINGS", assetType: "stock" });
  expect(vi.getTimerCount()).toBe(0);
});

it("does not hedge before headers or after caller cancellation", async () => {
  vi.useFakeTimers();
  const cache = new MemoryCatalogCache();
  const urls: string[] = [];
  const fallback = vi.fn(async () => { throw new InstrumentMetadataProviderError("no-data", "fallback"); });
  const fetcher = vi.fn<typeof fetch>((input) => {
    urls.push(String(input));
    return new Promise<Response>(() => {});
  });
  const provider = new HkexDirectoryProvider({ cache, fetcher, now: Date.now });
  const router = createMetadataRouter(fetcher, Date.now, { HK: [provider, { id: "tencent", supports: () => true, resolve: fallback }] });
  const stalled = router.resolve({ market: "HK", symbol: "7226" });
  const stalledResult = expect(stalled).rejects.toMatchObject({ code: "source-timeout" });
  await vi.advanceTimersByTimeAsync(4_001);
  await stalledResult;
  expect(urls.some((url) => url.endsWith(".csv"))).toBe(false);
  fallback.mockClear();

  urls.length = 0;
  const controller = new AbortController();
  const pendingBody = new ReadableStream<Uint8Array>();
  fetcher.mockImplementationOnce(async (input) => {
    urls.push(String(input));
    return new Response(pendingBody);
  });
  const canceledProvider = new HkexDirectoryProvider({ cache: new MemoryCatalogCache(), fetcher, now: Date.now });
  const canceledRouter = createMetadataRouter(fetcher, Date.now, { HK: [canceledProvider, { id: "tencent", supports: () => true, resolve: fallback }] });
  const canceled = canceledRouter.resolve({ market: "HK", symbol: "7226" }, controller.signal);
  await vi.advanceTimersByTimeAsync(100);
  expect(urls).toHaveLength(1);
  controller.abort();
  await expect(canceled).rejects.toBe(controller.signal.reason);
  await vi.advanceTimersByTimeAsync(500);
  expect(urls.some((url) => url.endsWith(".csv"))).toBe(false);
  expect(fallback).not.toHaveBeenCalled();
});

it("keeps a negative ready ETP from becoming a speculative timeout fallback", async () => {
  vi.useFakeTimers();
  const cache = new MemoryCatalogCache();
  const parse = vi.spyOn(workbookWorker, "workbookRows").mockImplementation(async (_bytes, headers) =>
    headers.includes("Name of ETP") ? [{ "Stock Code": "7552", "Name of ETP": "Other product" }] : [],
  );
  const pendingBody = new ReadableStream<Uint8Array>();
  const fallback = vi.fn(async () => { throw new InstrumentMetadataProviderError("no-data", "fallback"); });
  const fetcher = vi.fn<typeof fetch>(async (input) => String(input).endsWith("ListOfSecurities.xlsx")
    ? new Response(pendingBody)
    : new Response("Stock Code ,Name of ETP\n7552,Other product\n"));
  const provider = new HkexDirectoryProvider({ cache, fetcher, now: Date.now });
  const router = createMetadataRouter(fetcher, Date.now, { HK: [provider, { id: "tencent", supports: () => true, resolve: fallback }] });
  const pending = router.resolve({ market: "HK", symbol: "7226" });
  const pendingResult = expect(pending).rejects.toMatchObject({ code: "source-timeout" });
  await vi.advanceTimersByTimeAsync(4_001);
  await pendingResult;
  expect(fallback).toHaveBeenCalledOnce();
  parse.mockRestore();
});

it("GET falls back to Tencent after aborting the stalled HKEX fetch at four seconds", async () => {
  vi.useFakeTimers();
  let hkexSignal: AbortSignal | undefined;
  const urls: string[] = [];
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); urls.push(url);
    if (url.includes("hkex.com.hk")) {
      hkexSignal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    }
    return Promise.resolve(new Response(TENCENT_HK_700, { headers: { "content-type": "text/plain; charset=utf-8" } }));
  }));
  let done = false;
  const result = GET(new Request("http://localhost/api/instruments/resolve?market=HK&symbol=700", {headers: {"x-forwarded-for": "198.51.100.241"}})).then(r => { done = true; return r; });
  await vi.advanceTimersByTimeAsync(4001);
  expect(hkexSignal?.aborted).toBe(true);
  expect(done).toBe(true);
  const response = await result;
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ market: "HK", symbol: "700", name: "腾讯控股", source: "tencent" });
  expect(urls).toHaveLength(2);
  expect(urls[1]).toContain("qt.gtimg.cn");
});

it.each(["no-data", "source-timeout"])(
  "GET preserves HK attempts before the route deadline when Tencent returns %s",
  async (outcome) => {
    vi.useFakeTimers();
    // Isolate this request from the shared HKEX catalog's in-flight state.
    vi.spyOn(HkexDirectoryProvider.prototype, "resolve")
      .mockImplementationOnce(() => new Promise<never>(() => {}));
    const signals = new Map<string, AbortSignal>();
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const host = new URL(String(input)).hostname;
      signals.set(host, init!.signal!);
      if (outcome === "no-data") {
        if (host === "qt.gtimg.cn") {
          await new Promise((resolve) => setTimeout(resolve, 3_800));
          return new Response('v_pv_none_match="1";');
        }
        if (host === "hq.sinajs.cn") return new Response('var hq_str_rt_hk02148="";');
      }
      return new Promise<Response>(() => {});
    });
    const start = Date.now();
    const pending = GET(new Request("http://localhost/api/instruments/resolve?market=HK&symbol=2148"))
      .then(response => ({ response, elapsed: Date.now() - start }));
    await vi.advanceTimersByTimeAsync(12_000);
    const { response, elapsed } = await pending;
    expect(response.status).toBe(504);
    expect(await response.json()).toMatchObject({
      error: {
        code: "source-timeout",
        attempts: [
          { source: "hkex", code: "source-timeout" },
          { source: "tencent", code: outcome },
          { source: "eastmoney", code: "source-timeout" },
          { source: "sina", code: outcome },
        ],
      },
    });
    expect(elapsed).toBeLessThan(12_000);
    expect([...signals.keys()]).toEqual(["qt.gtimg.cn", "push2.eastmoney.com", "hq.sinajs.cn"]);
    expect(signals.get("push2.eastmoney.com")?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  },
);

it("does not start or report an unattempted fallback after the clock crosses the deadline", async () => {
  let now = 0;
  const next = vi.fn();
  const router = createMetadataRouter(fetch, () => now, { HK: [
    { id: "hkex", supports: () => true, resolve: async () => {
      now = 12_000;
      throw new InstrumentMetadataProviderError("no-data", "none");
    } },
    { id: "tencent", supports: () => true, resolve: next },
  ] });
  await expect(router.resolve({ market: "HK", symbol: "2148" })).rejects.toMatchObject({
    code: "source-timeout",
    failure: { attempts: [{ source: "hkex", code: "no-data" }] },
  });
  expect(next).not.toHaveBeenCalled();
});

it.each(["hkex", "tencent"] as const)("cancellation immediately stops %s even when transport ignores abort", async (id) => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const remove = vi.spyOn(controller.signal, "removeEventListener");
  const next = vi.fn();
  let innerSignal: AbortSignal | undefined;
  const router = createMetadataRouter((_input, init) => {
    innerSignal = init?.signal ?? undefined;
    return new Promise<Response>(() => {});
  }, Date.now, { HK: [
    { id, supports: () => true, resolve: async (_lookup, fetcher) => { await fetcher!("https://fixture.invalid"); throw new Error("unexpected"); } },
    { id: "eastmoney", supports: () => true, resolve: next },
  ] });
  const pending = router.resolve({ market: "HK", symbol: "700" }, controller.signal);
  controller.abort();
  await expect(pending).rejects.toBe(controller.signal.reason);
  expect(innerSignal?.aborted).toBe(true);
  expect(next).not.toHaveBeenCalled();
  expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
  expect(vi.getTimerCount()).toBe(0);
});

it("records timeout instead of no-data and ignores a late rejection", async () => {
  vi.useFakeTimers();
  let rejectLate!: (reason: Error) => void;
  const router = createMetadataRouter(fetch, Date.now, { HK: [
    { id: "hkex", supports: () => true, resolve: () => new Promise((_resolve, reject) => { rejectLate = reject; }) },
    { id: "tencent", supports: () => true, resolve: async () => { throw new InstrumentMetadataProviderError("no-data", "none"); } },
  ] });
  const pending = router.resolve({ market: "HK", symbol: "700" });
  const assertion = expect(pending).rejects.toMatchObject({ code: "source-timeout", failure: { attempts: [{ source: "hkex", code: "source-timeout" }, { source: "tencent", code: "no-data" }] } });
  await vi.advanceTimersByTimeAsync(4000);
  await assertion;
  rejectLate(new Error("late"));
  await Promise.resolve();
  expect(vi.getTimerCount()).toBe(0);
});
