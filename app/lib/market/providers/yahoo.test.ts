import { afterEach, describe, expect, it, vi } from "vitest";

import { YahooProvider } from "./yahoo";

function unixSeconds(value: string) {
  return Date.parse(value) / 1000;
}

describe("Yahoo provider", () => {
  afterEach(() => vi.useRealTimers());
  it("filters only positive HK daily OHLC relation outliers and preserves a warning", async () => {
    const result = await new YahooProvider().fetchDaily(
      {
        instrumentId: "HK:2677",
        symbol: "2677",
        market: "HK",
        startDate: "2026-01-02",
        endDate: "2026-01-05",
      },
      async () => Response.json({
        chart: {
          result: [{
            meta: { symbol: "2677.HK", dataGranularity: "1d" },
            timestamp: [unixSeconds("2026-01-02T00:00:00.000Z"), unixSeconds("2026-01-05T00:00:00.000Z")],
            indicators: { quote: [{
              open: [10, 10], high: [11, 9], low: [9, 8], close: [10, 10], volume: [100, 100],
            }] },
          }],
          error: null,
        },
      }),
    );
    expect(result.candles).toHaveLength(1);
    expect(result.candles[0]?.tradingDate).toBe("2026-01-02");
    expect(result.warnings[0]).toContain("2026-01-05");
  });

  it("rejects an HK daily response when every positive OHLC row is inconsistent", async () => {
    await expect(
      new YahooProvider().fetchDaily(
        {
          instrumentId: "HK:2677",
          symbol: "2677",
          market: "HK",
          startDate: "2026-01-02",
          endDate: "2026-01-02",
        },
        async () => Response.json({
          chart: {
            result: [{
              meta: { symbol: "2677.HK" },
              timestamp: [unixSeconds("2026-01-02T00:00:00.000Z")],
              indicators: { quote: [{ open: [10], high: [9], low: [8], close: [10], volume: [100] }] },
            }],
            error: null,
          },
        }),
      ),
    ).rejects.toMatchObject({ code: "invalid-response" });
  });

  it("rejects a Yahoo response with the wrong native granularity", async () => {
    await expect(
      new YahooProvider().fetchIntraday(
        {
          instrumentId: "HK:0700",
          symbol: "0700",
          market: "HK",
          interval: "1h",
          startTime: "2026-12-20T01:30:00.000Z",
          endTime: "2026-12-20T02:30:00.000Z",
        },
        async () => Response.json({
          chart: {
            result: [{ meta: { symbol: "0700.HK", dataGranularity: "15m" }, timestamp: [], indicators: { quote: [{}] } }],
            error: null,
          },
        }),
      ),
    ).rejects.toMatchObject({ code: "invalid-response" });
  });

  it("drops an all-null US hourly tail without dropping valid candles", async () => {
    const result = await new YahooProvider().fetchIntraday(
      {
        instrumentId: "US:USO",
        symbol: "USO",
        market: "US",
        interval: "1h",
        startTime: "2025-06-23T14:30:00.000Z",
        endTime: "2025-06-23T19:00:00.000Z",
      },
      async () => Response.json({
        chart: {
          result: [{
            meta: { symbol: "USO", dataGranularity: "1h" },
            timestamp: [unixSeconds("2025-06-23T14:30:00.000Z"), unixSeconds("2025-06-23T18:30:00.000Z")],
            indicators: { quote: [{
              open: [10, null], high: [11, null], low: [9, null], close: [10.5, null], volume: [100, null],
            }] },
          }],
          error: null,
        },
      }),
    );
    expect(result.candles).toHaveLength(1);
    expect(result.candles[0]?.close).toBe("10.5");
  });

  it("falls back to query2 after a network TypeError without retrying query1", async () => {
    const hosts: string[] = [];
    const result = await new YahooProvider().fetchDaily(
      {
        instrumentId: "US:AAPL",
        symbol: "AAPL",
        market: "US",
        startDate: "2024-11-19",
        endDate: "2024-11-19",
      },
      async (input) => {
        const host = new URL(String(input)).host;
        hosts.push(host);
        if (host === "query1.finance.yahoo.com") throw new TypeError("fetch failed");
        return Response.json({
          chart: {
            result: [{
              meta: { symbol: "AAPL" },
              timestamp: [unixSeconds("2024-11-19T00:00:00.000Z")],
              indicators: { quote: [{ open: [1], high: [2], low: [1], close: [2], volume: [3] }] },
            }],
            error: null,
          },
        });
      },
    );

    expect(hosts).toEqual(["query1.finance.yahoo.com", "query2.finance.yahoo.com"]);
    expect(result.candles).toHaveLength(1);
  });

  it("builds HK hourly candles from complete Yahoo 30m bars and keeps the 11:30 half-hour", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2024-11-20T00:00:00.000Z"));
    const rows = [
      ["2024-11-19T01:30:00.000Z", 1],
      ["2024-11-19T02:00:00.000Z", 2],
      ["2024-11-19T02:30:00.000Z", 3],
      ["2024-11-19T03:00:00.000Z", 4],
      ["2024-11-19T03:30:00.000Z", 5],
      ["2024-11-19T04:00:00.000Z", null],
      ["2024-11-19T05:00:00.000Z", 6],
      ["2024-11-19T05:30:00.000Z", 7],
    ] as const;
    const response = {
      chart: {
        result: [{
          meta: { symbol: "0700.HK" },
          timestamp: rows.map(([timestamp]) => unixSeconds(timestamp)),
          indicators: { quote: [{
            open: rows.map(([, value]) => value),
            high: rows.map(([, value]) => value === null ? null : value + 0.5),
            low: rows.map(([, value]) => value),
            close: rows.map(([, value]) => value),
            volume: rows.map(([, value]) => value === null ? null : value * 10),
          }] },
        }],
        error: null,
      },
    };

    const result = await new YahooProvider().fetchIntraday(
      {
        instrumentId: "HK:0700",
        symbol: "0700",
        market: "HK",
        interval: "1h",
        startTime: "2024-11-19T00:00:00.000Z",
        endTime: "2024-11-19T23:59:59.999Z",
      },
      async (input) => {
        expect(new URL(String(input)).searchParams.get("interval")).toBe("30m");
        return Response.json(response);
      },
    );

    expect(result.candles.map(({ timestamp }) => timestamp)).toEqual([
      "2024-11-19T01:30:00.000Z",
      "2024-11-19T02:30:00.000Z",
      "2024-11-19T03:30:00.000Z",
      "2024-11-19T05:00:00.000Z",
    ]);
    expect(result.candles[0]).toMatchObject({ open: "1", high: "2.5", low: "1", close: "2", volume: "30" });
    expect(result.candles[2]).toMatchObject({ open: "5", high: "5.5", low: "5", close: "5", volume: "50" });
  });

  it("keeps in-range 518880.SS hourly bars from a response with an extra quote", async () => {
    let requestedUrl: URL | undefined;
    const response = {
      chart: {
        result: [
          {
            meta: { symbol: "518880.SS" },
            timestamp: [
              unixSeconds("2024-11-19T01:30:00.000Z"),
              unixSeconds("2024-11-19T02:30:00.000Z"),
              unixSeconds("2024-11-19T03:30:00.000Z"),
              unixSeconds("2024-11-19T04:30:00.000Z"),
              unixSeconds("2024-11-19T05:30:00.000Z"),
              unixSeconds("2024-11-19T06:30:00.000Z"),
              unixSeconds("2026-09-15T07:00:00.000Z"),
            ],
            indicators: {
              quote: [
                {
                  open: [
                    5.8119997978,
                    5.8350000381,
                    5.8480000496,
                    5.8460001945,
                    5.8470001221,
                    5.8429999351,
                    9.1,
                  ],
                  high: [
                    5.8390002251,
                    5.8499999046,
                    5.8480000496,
                    5.8480000496,
                    5.8480000496,
                    5.8600001335,
                    9.2,
                  ],
                  low: [
                    5.8090000153,
                    5.8319997787,
                    5.8480000496,
                    5.8400001526,
                    5.8410000801,
                    5.8410000801,
                    9,
                  ],
                  close: [
                    5.8359999657,
                    5.8480000496,
                    5.8480000496,
                    5.8480000496,
                    5.8420000076,
                    5.8590002060,
                    9.15,
                  ],
                  volume: [0, 108111100, 2200, 29149100, 67821600, 55938300, 1],
                },
              ],
            },
          },
        ],
        error: null,
      },
    };

    const result = await new YahooProvider().fetchIntraday(
      {
        instrumentId: "CN-SH:518880",
        symbol: "518880",
        market: "CN-SH",
        interval: "1h",
        startTime: "2024-11-18T16:00:00.000Z",
        endTime: "2024-11-19T16:00:00.000Z",
      },
      async (input) => {
        requestedUrl = new URL(String(input));
        return Response.json(response);
      },
    );

    expect(requestedUrl?.host).toBe("query1.finance.yahoo.com");
    expect(requestedUrl?.pathname).toContain("518880.SS");
    expect(requestedUrl?.searchParams.get("interval")).toBe("1h");
    // The legacy response is already hourly but contains lunch-break labels;
    // retain only aligned China-session starts.
    expect(result.candles).toHaveLength(2);
    expect(result.candles[0]).toMatchObject({
      timestamp: "2024-11-19T01:30:00.000Z",
      open: "5.8119997978",
      high: "5.8390002251",
      low: "5.8090000153",
      close: "5.8359999657",
      volume: "0",
    });
    expect(result.candles.at(-1)).toMatchObject({
      timestamp: "2024-11-19T02:30:00.000Z",
      close: "5.8480000496",
    });
  });

  it("classifies Yahoo's explicit 730-day hourly limit as provider-history-limit", async () => {
    const hosts: string[] = [];
    const description =
      "1h data not available for startTime=1687219200 and endTime=1687305600. The requested range must be within the last 730 days.";

    await expect(
      new YahooProvider().fetchIntraday(
        {
          instrumentId: "CN-SZ:000519",
          symbol: "000519",
          market: "CN-SZ",
          interval: "1h",
          startTime: "2023-06-19T16:00:00.000Z",
          endTime: "2023-06-20T16:00:00.000Z",
        },
        async (input) => {
          hosts.push(new URL(String(input)).host);
          return Response.json(
            {
              chart: {
                result: null,
                error: { code: "Unprocessable Entity", description },
              },
            },
            { status: 422 },
          );
        },
      ),
    ).rejects.toMatchObject({
      code: "provider-history-limit",
      status: 422,
      message: expect.stringContaining("730 days"),
    });

    expect(hosts).toEqual(["query1.finance.yahoo.com"]);
  });
});

describe("Yahoo historical gap quality", () => {
  afterEach(() => vi.useRealTimers());
  it("keeps a traded flat day and rejects repeated zero-volume closes", async () => {
    const request = {
      instrumentId: "HK:1357", market: "HK", symbol: "1357",
      startDate: "2026-03-26", endDate: "2026-03-27",
    } as const;
    const quote = (volume: number[]) => Response.json({ chart: { result: [{
      timestamp: ["26", "27"].map((day) => unixSeconds(`2026-03-${day}T01:30:00Z`)),
      indicators: { quote: [{ open: [2,2], high: [2,2], low: [2,2], close: [2,2], volume }] },
    }] } });
    const provider = new YahooProvider();
    const result = await provider.fetchDaily(request, async () => quote([0, 10]));
    expect(result.candles.map((row) => row.tradingDate)).toEqual(["2026-03-27"]);
    expect(result.warnings[0]).toContain("零成交");
    await expect(provider.fetchDaily(request, async () => quote([0,0]))).rejects.toMatchObject({code:"no-data"});
  });

  it("only accepts the actual 30m closing bar on a verified US half-day", async () => {
    vi.useFakeTimers().setSystemTime(new Date("2026-12-27T02:00:00Z"));
    const result = await new YahooProvider().fetchIntraday({
      market: "US", symbol: "SNDK", instrumentId: "US:SNDK", interval: "1h",
      startTime: "2026-11-27T16:30:00.001Z", endTime: "2026-11-27T17:59:59.999Z",
    }, async (input) => {
      expect(String(input)).toContain("interval=30m");
      return Response.json({ chart: { result: [{
        meta: { symbol: "SNDK", dataGranularity: "30m" },
        timestamp: ["17:00","17:30","18:00"].map((t) => unixSeconds(`2026-11-27T${t}:00Z`)),
        indicators: { quote: [{ open: [2,3,3], high: [2,3,3], low: [2,3,3], close: [2,3,3], volume: [5,6,0] }] },
      }] } });
    });
    expect(result.candles).toMatchObject([{
      timestamp: "2026-11-27T17:30:00.000Z", knowledgeAt: "2026-11-27T18:00:00.000Z", volume: "6",
    }]);
  });
});

it("refetches pre-split US hours before the event day without guessing a factor", async () => {
  const before = "2026-11-19T20:30:00Z";
  const after = "2026-11-20T14:30:00Z";
  const payload = (prices: number[], times: string[], split: boolean) => Response.json({
    chart: { result: [{
      meta: { symbol: "SNDK", dataGranularity: "1h" },
      timestamp: times.map(unixSeconds),
      events: split ? { splits: { split: { date: unixSeconds(after) } } } : {},
      indicators: { quote: [{
        open: prices, high: prices, low: prices, close: prices, volume: prices,
      }] },
    }] },
  });
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(payload([94, 96], [before, after], true))
    .mockResolvedValueOnce(payload([755, 96], [before, after], false));
  const result = await new YahooProvider().fetchIntraday({
    market: "US", symbol: "SNDK", instrumentId: "US:SNDK", interval: "1h",
    startTime: "2026-11-19T20:30:00.000Z", endTime: "2026-11-20T14:30:00.000Z",
  }, fetcher);
  expect(String(fetcher.mock.calls[1]?.[0])).toContain("period2=" + unixSeconds("2026-11-19T23:59:59Z"));
  expect(result.candles.map((bar) => bar.close)).toEqual(["755", "96"]);
});
