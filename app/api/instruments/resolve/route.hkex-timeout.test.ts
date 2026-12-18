import { afterEach, expect, it, vi } from "vitest";
import { TENCENT_HK_700 } from "../../../lib/instruments/providers/__fixtures__/provider-responses";
import { HkexDirectoryProvider } from "../../../lib/instruments/providers/hkex-directory";
import { InstrumentMetadataProviderError } from "../../../lib/instruments/providers/metadata-errors";
import { createMetadataRouter } from "../../../lib/instruments/providers/metadata-router";
import { GET } from "./route";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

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
