import { afterEach, describe, expect, it, vi } from "vitest";

import { createFxRatesClient } from "./client";

const snapshot = {
  version: 1 as const,
  baseCurrency: "CNY" as const,
  rates: { CNY: 1, HKD: 0.91, USD: 0.14 },
  source: {
    id: "frankfurter-ecb" as const,
    label: "ECB",
    url: "https://example.test/fx",
    attributionUrl: "https://example.test/attribution",
  },
  rateDate: "2026-09-19",
  fetchedAt: "2026-09-19T03:00:00.000Z",
  lastAttemptedAt: "2026-09-19T03:00:00.000Z",
  cacheStatus: "fresh" as const,
};

afterEach(() => vi.restoreAllMocks());

describe("createFxRatesClient", () => {
  it("deduplicates three concurrent GETs after decoding the response", async () => {
    let resolveGet!: (response: Response) => void;
    const fetcher = vi.fn(() => new Promise<Response>(resolve => { resolveGet = resolve; }));
    const client = createFxRatesClient(fetcher);

    const reads = [client.getSnapshot(), client.getSnapshot(), client.getSnapshot()];
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledOnce();
    resolveGet(Response.json({ snapshot }));

    const results = await Promise.all(reads);
    expect(results).toHaveLength(3);
    expect(results.every(result => result.snapshot?.rateDate === snapshot.rateDate)).toBe(true);
  });

  it("invalidates an in-flight GET before and after manual refresh", async () => {
    let resolveOldGet!: (response: Response) => void;
    const fetcher = vi.fn((input: string, init?: RequestInit) => {
      if (init?.method === "POST") return Promise.resolve(Response.json({ snapshot }));
      if (fetcher.mock.calls.filter(([, request]) => request?.method !== "POST").length === 1) {
        return new Promise<Response>(resolve => { resolveOldGet = resolve; });
      }
      return Promise.resolve(Response.json({ snapshot: { ...snapshot, rateDate: "2026-09-20" } }));
    });
    const client = createFxRatesClient(fetcher);

    const oldRead = client.getSnapshot();
    await Promise.resolve();
    await client.refresh();
    const newRead = await client.getSnapshot();
    resolveOldGet(Response.json({ snapshot }));
    await oldRead;

    expect(newRead.snapshot?.rateDate).toBe("2026-09-20");
    expect(fetcher.mock.calls.map(([, init]) => init?.method ?? "GET"))
      .toEqual(["GET", "POST", "GET"]);
  });
});
