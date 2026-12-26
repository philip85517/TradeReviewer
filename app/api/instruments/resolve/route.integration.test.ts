import { afterEach, describe, expect, it, vi } from "vitest";

import { GET } from "./route";
import { TENCENT_HK_700 } from "../../../lib/instruments/providers/__fixtures__/provider-responses";

const NASDAQ_LISTED = [
  "Symbol|Security Name|Market Category|Test Issue|Financial Status|Round Lot Size|ETF",
  "AAPL|Apple Inc. - Common Stock|Q|N|N|100|N",
  "File Creation Time: 20260912",
].join("\n");

const OTHER_LISTED = [
  "ACT Symbol|Security Name|Exchange|CQS Symbol|ETF|Round Lot Size|Test Issue",
  "QQQ|Invesco QQQ Trust|Q|QQQ|Y|100|N",
  "File Creation Time: 20260912",
].join("\n");

describe("GET /api/instruments/resolve integration", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("aborts the active Tencent transport when the client cancels", async () => {
    vi.useFakeTimers();
    const client = new AbortController();
    let release: (() => void) | undefined;
    let started!: (signal: AbortSignal) => void;
    const transportStarted = new Promise<AbortSignal>((resolve) => { started = resolve; });
    const fetcher = vi.fn<typeof fetch>((input, init) => {
      if (!String(input).includes("qt.gtimg.cn")) throw new Error(`Unexpected subsequent source: ${input}`);
      const signal = init?.signal;
      if (!signal) throw new Error("Tencent transport did not receive a signal");
      return new Promise<Response>((resolve, reject) => {
        release = () => resolve(new Response("", { status: 200 }));
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
        started(signal);
      });
    });
    vi.stubGlobal("fetch", fetcher);
    const response = GET(new Request("http://localhost/api/instruments/resolve?market=CN-SH&symbol=600330", { signal: client.signal, headers: { "x-forwarded-for": "198.51.100.99" } }));
    try {
      const transportSignal = await transportStarted;
      client.abort();
      await Promise.resolve();
      expect(transportSignal.aborted).toBe(true);
      const result = await response;
      expect(result.status).toBe(499);
      expect(result.headers.get("cache-control")).toBeNull();
      expect(await result.json()).toEqual({ error: { code: "aborted", message: "证券元数据请求已取消" } });
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally {
      release?.();
      await vi.runAllTimersAsync();
      await response;
    }
  });

  it("does not start a provider for a pre-cancelled request", async () => {
    const client = new AbortController();
    client.abort();
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetcher);
    const result = await GET(new Request("http://localhost/api/instruments/resolve?market=CN-SH&symbol=600330", { signal: client.signal }));
    expect(result.status).toBe(499);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("finishes cancellation even when transport ignores abort and responds late", async () => {
    vi.useFakeTimers();
    const client = new AbortController();
    let release!: (response: Response) => void;
    let started!: () => void;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    const fetcher = vi.fn<typeof fetch>(() => new Promise<Response>((resolve) => { release = resolve; started(); }));
    vi.stubGlobal("fetch", fetcher);
    const request = new Request("http://localhost/api/instruments/resolve?market=CN-SH&symbol=600330", { signal: client.signal });
    const remove = vi.spyOn(request.signal, "removeEventListener");
    const pending = GET(request);
    try {
      await ready;
      client.abort();
      await vi.advanceTimersByTimeAsync(0);
      const result = await Promise.race([pending, Promise.resolve(null)]);
      expect(result?.status).toBe(499);
      expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
      expect(vi.getTimerCount()).toBe(0);
      release(new Response(""));
      await Promise.resolve();
      await Promise.resolve();
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally {
      release?.(new Response(""));
      await vi.runAllTimersAsync();
      await pending;
    }
  });

  it("returns a late valid primary before the outer deadline while cancelling hanging Chinese lookup", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-12T05:00:00.000Z"));
    let chineseStarted = false;
    let chineseAborted = false;
    const fetcher = vi.fn<typeof fetch>((input, init) => {
      const url = String(input);
      if (url.includes("nasdaqlisted.txt")) {
        return new Promise<Response>((resolve, reject) => {
          const timer = setTimeout(
            () => resolve(new Response(NASDAQ_LISTED)),
            11_200,
          );
          init?.signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError"));
          }, { once: true });
        });
      }
      if (url.includes("otherlisted.txt")) {
        return Promise.resolve(new Response(OTHER_LISTED));
      }
      if (url.includes("qt.gtimg.cn")) {
        chineseStarted = true;
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => {
            chineseAborted = true;
            reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError"));
          }, { once: true });
        });
      }
      throw new Error(`Unexpected metadata URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetcher);

    const responsePromise = GET(
      new Request(
        "http://localhost/api/instruments/resolve?market=US&symbol=AAPL",
        { headers: { "x-forwarded-for": "198.51.100.50" } },
      ),
    );
    await vi.advanceTimersByTimeAsync(11_200);
    await vi.advanceTimersByTimeAsync(900);

    const response = await responsePromise;
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      market: "US",
      symbol: "AAPL",
      name: "Apple Inc. - Common Stock",
    });
    expect(chineseStarted).toBe(true);
    expect(chineseAborted).toBe(true);
  });

  it("normalizes a padded Hong Kong symbol and falls back after an HKEX 504", async () => {
    const fetcher = vi.fn<typeof fetch>((input) => {
      const url = String(input);
      if (url.includes("hkex.com.hk")) {
        return Promise.resolve(new Response("upstream timeout", { status: 504 }));
      }
      if (url.includes("qt.gtimg.cn")) {
        return Promise.resolve(
          new Response(TENCENT_HK_700, {
            headers: { "content-type": "text/plain; charset=utf-8" },
          }),
        );
      }
      throw new Error(`Unexpected metadata URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetcher);

    const response = await GET(
      new Request(
        "http://localhost/api/instruments/resolve?market=HK&symbol=00700",
        { headers: { "x-forwarded-for": "198.51.100.252" } },
      ),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      market: "HK",
      symbol: "700",
      name: "腾讯控股",
      source: "tencent",
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
