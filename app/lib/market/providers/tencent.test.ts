import { describe, expect, it } from "vitest";

import { TencentProvider } from "./tencent";

describe("Tencent mainland hourly requests", () => {
  it("uses an exclusive local upper bound that includes the final 15:00 bar", async () => {
    let requested: URL | undefined;
    const result = await new TencentProvider().fetchIntraday(
      {
        instrumentId: "CN-SZ:002602",
        symbol: "002602",
        market: "CN-SZ",
        interval: "1h",
        startTime: "2026-01-15T01:30:00.000Z",
        endTime: "2026-01-15T07:00:00.000Z",
      },
      async (input) => {
        requested = new URL(String(input));
        return Response.json({
          code: 0,
          data: {
            sz002602: {
              m60: [[
                "202601151030", "10", "10.5", "10.7", "9.9", "100",
              ], [
                "202601151130", "10", "10.5", "10.7", "9.9", "100",
              ], [
                "202601151400", "10", "10.5", "10.7", "9.9", "100",
              ], [
                "202601151500", "10", "10.5", "10.7", "9.9", "100",
              ]],
            },
          },
        });
      },
    );

    expect(requested?.searchParams.get("param")).toBe(
      "sz002602,m60,202601151601,320",
    );
    expect(result.candles).toHaveLength(4);
    expect(result.candles[0]).toMatchObject({
      timestamp: "2026-01-15T01:30:00.000Z",
      knowledgeAt: "2026-01-15T02:30:00.000Z",
      open: "10",
      close: "10.5",
    });
    expect(result.candles.at(-1)).toMatchObject({
      timestamp: "2026-01-15T06:00:00.000Z",
      knowledgeAt: "2026-01-15T07:00:00.000Z",
    });
  });
});

describe("Tencent daily endpoint fallback", () => {
  const request = {
    instrumentId: "HK:2677",
    symbol: "2677",
    market: "HK" as const,
    startDate: "2026-02-06",
    endDate: "2026-11-19",
  };

  function dailyResponse() {
    const rows = Array.from({ length: 24 }, (_, index) => {
      const day = new Date(Date.UTC(2026, 1, 6 + index)).toISOString().slice(0, 10);
      return [day, "23.240", "22.000", "23.240", "22.000", "100"];
    });
    return Response.json({ code: 0, msg: "", data: { hk02677: { day: rows } } });
  }

  it("uses the alternate host after the primary returns HTML 501", async () => {
    const requested: string[] = [];
    const result = await new TencentProvider().fetchDaily(request, async (input) => {
      requested.push(String(input));
      return requested.length === 1
        ? new Response("<html>blocked</html>", { status: 501 })
        : dailyResponse();
    });

    expect(requested[0]).toContain("https://web.ifzq.gtimg.cn/appstock/app/fqkline/get");
    expect(requested[1]).toContain("https://ifzq.gtimg.cn/appstock/app/fqkline/get");
    expect(result.candles).toHaveLength(24);
    expect(result.candles.every((candle) =>
      [candle.open, candle.high, candle.low, candle.close, candle.volume]
        .every((value) => value.length > 0),
    )).toBe(true);
  });

  it("does not retry a cancelled primary request", async () => {
    let calls = 0;
    await expect(new TencentProvider().fetchDaily(request, async () => {
      calls += 1;
      throw new DOMException("cancelled", "AbortError");
    })).rejects.toThrow("cancelled");
    expect(calls).toBe(1);
  });
});

describe("Tencent mainland hourly transport retry", () => {
  const request = {
    instrumentId: "CN-SZ:002602",
    symbol: "002602",
    market: "CN-SZ" as const,
    interval: "1h" as const,
    startTime: "2026-01-15T01:30:00.000Z",
    endTime: "2026-01-15T07:00:00.000Z",
  };

  it("retries the identical request once after a transport TypeError", async () => {
    const urls: string[] = [];
    const result = await new TencentProvider().fetchIntraday(request, async (input) => {
      urls.push(String(input));
      if (urls.length === 1) throw new TypeError("socket closed");
      return Response.json({ code: 0, data: { sz002602: { m60: [
        ["202601151030", "10", "10.5", "10.7", "9.9", "100"],
        ["202601151130", "10", "10.5", "10.7", "9.9", "100"],
        ["202601151400", "10", "10.5", "10.7", "9.9", "100"],
        ["202601151500", "10", "10.5", "10.7", "9.9", "100"],
      ] } } });
    });
    expect(urls).toHaveLength(2);
    expect(urls[0]).toBe(urls[1]);
    expect(result.candles).toHaveLength(4);
  });

  it("does not retry caller cancellation", async () => {
    let calls = 0;
    await expect(new TencentProvider().fetchIntraday(request, async () => {
      calls += 1;
      throw new DOMException("cancelled", "AbortError");
    })).rejects.toThrow("cancelled");
    expect(calls).toBe(1);
  });
});
