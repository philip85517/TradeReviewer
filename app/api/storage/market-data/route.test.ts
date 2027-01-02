import { afterEach, describe, expect, it, vi } from "vitest";
const { getCandles, getDailyCandles, getInstrumentMetadata, getIntervalCoverage, getCoverageSegments, getProviderSymbol, putMarketData, putMarketDataJob, commitMarketData, openSqliteDatabase } = vi.hoisted(() => ({ getCandles: vi.fn(), getDailyCandles: vi.fn(), getInstrumentMetadata: vi.fn(), getIntervalCoverage: vi.fn(() => []), getCoverageSegments: vi.fn(() => []), getProviderSymbol: vi.fn(), putMarketData: vi.fn(), putMarketDataJob: vi.fn(), commitMarketData: vi.fn(), openSqliteDatabase: vi.fn() }));
vi.mock("../../../lib/storage/sqlite-store", () => ({ getSqliteStore: vi.fn(() => ({ getCandles, getDailyCandles, getInstrumentMetadata, getIntervalCoverage, getCoverageSegments, getProviderSymbol, putMarketData, putMarketDataJob, commitMarketData })) })); vi.mock("../../../../db/sqlite", () => ({ openSqliteDatabase }));
import { GET, PUT } from "./route";
const candle = { instrumentId: "HK:700", interval: "15m", timestamp: "2025-01-01T00:00:00Z", open: "1", high: "1", low: "1", close: "1", volume: "1", currency: "HKD", provider: "tencent", providerSymbol: "700", adjustmentMode: "raw", fetchedAt: "2025-01-01T00:00:00Z" };
afterEach(() => vi.clearAllMocks());
describe("storage market-data route", () => { it("keeps 1D and 15m query keys separate", async () => { openSqliteDatabase.mockReturnValue({}); getInstrumentMetadata.mockReturnValue([{ id: "HK:700" }]); getCandles.mockReturnValue([candle]); await GET(new Request("http://localhost/api/storage/market-data?instrumentId=HK%3A700&interval=15m")); expect(getCandles).toHaveBeenCalledWith("HK:700", "15m", "0000-01-01T00:00:00.000Z", "9999-12-31T23:59:59.999Z"); await GET(new Request("http://localhost/api/storage/market-data?instrumentId=HK%3A700&interval=1D")); expect(getCandles).toHaveBeenLastCalledWith("HK:700", "1D", "0000-01-01T00:00:00.000Z", "9999-12-31T23:59:59.999Z"); }); it("reads daily records and provider symbols from their dedicated storage paths", async () => { openSqliteDatabase.mockReturnValue({}); getInstrumentMetadata.mockReturnValue([{ id: "HK:700" }]); getDailyCandles.mockReturnValue([{ tradingDate: "2025-01-01" }]); getProviderSymbol.mockReturnValue("hk00700"); const daily = await GET(new Request("http://localhost/api/storage/market-data?instrumentId=HK%3A700&interval=1D&dailyOnly=true&start=2025-01-01T00:00:00.000Z&end=2025-01-01T23:59:59.999Z")); expect(await daily.json()).toMatchObject({ dailyCandles: [{ tradingDate: "2025-01-01" }] }); expect(getDailyCandles).toHaveBeenCalledWith("HK:700", "2025-01-01", "2025-01-01"); const provider = await GET(new Request("http://localhost/api/storage/market-data?instrumentId=HK%3A700&provider=tencent")); expect(await provider.json()).toEqual({ providerSymbol: "hk00700" }); expect(getProviderSymbol).toHaveBeenCalledWith("HK:700", "tencent"); }); it("writes existing daily commits and rejects malformed JSON", async () => { openSqliteDatabase.mockReturnValue({}); const result = { instrumentId: "HK:700", candles: [], coverage: [], providerSymbol: { provider: "tencent", symbol: "700" } }; expect((await PUT(new Request("http://localhost", { method: "PUT", body: JSON.stringify({ kind: "daily", result }) }))).status).toBe(200); expect(commitMarketData).toHaveBeenCalledWith(result); expect((await PUT(new Request("http://localhost", { method: "PUT", body: "{" }))).status).toBe(400); }); it("writes stable daily coverage without a provider symbol", async () => { openSqliteDatabase.mockReturnValue({}); const result = { instrumentId: "HK:700", candles: [], coverage: [{ startDate: "2024-01-02", endDate: "2024-01-02", status: "partial", missingTradingDates: [], reason: "no-data" }] }; expect((await PUT(new Request("http://localhost", { method: "PUT", body: JSON.stringify({ kind: "daily", result }) }))).status).toBe(200); expect(commitMarketData).toHaveBeenCalledWith(result); }); it("rejects cross-instrument and cross-interval commits before storage", async () => { const daily = { ...candle, instrumentId: "other" }; const badDaily = { instrumentId: "HK:700", candles: [daily], coverage: [], providerSymbol: { provider: "tencent", symbol: "700" } }; expect((await PUT(new Request("http://localhost", { method: "PUT", body: JSON.stringify({ kind: "daily", result: badDaily }) }))).status).toBe(400); const interval = { instrumentId: "HK:700", interval: "1D", candles: [candle], coverage: [], providerSymbol: { provider: "tencent", symbol: "700" } }; expect((await PUT(new Request("http://localhost", { method: "PUT", body: JSON.stringify({ kind: "interval", result: interval }) }))).status).toBe(400); }); it("rejects an unknown instrument", async () => { openSqliteDatabase.mockReturnValue({}); getInstrumentMetadata.mockReturnValue([]); expect((await GET(new Request("http://localhost/api/storage/market-data?instrumentId=HK%3A700&interval=1D"))).status).toBe(404); });

  it("accepts an oversized job only with its explicit marker", async () => {
    openSqliteDatabase.mockReturnValue({});
    const job = { instrumentId: "US:AAPL", symbol: "AAPL", market: "US", requestedAt: "2027-01-01T00:00:00.000Z", status: "error", message: "x".repeat(300 * 1024), intervals: [] };
    const body = JSON.stringify({ kind: "job", job });
    expect((await PUT(new Request("http://localhost/api/storage/market-data", { method: "PUT", body }))).status).toBe(413);
    expect(putMarketDataJob).not.toHaveBeenCalled();
    const marked = await PUT(new Request("http://localhost/api/storage/market-data?kind=job", { method: "PUT", body }));
    expect(marked.status).toBe(200);
    expect(putMarketDataJob).toHaveBeenCalledWith(job);
  });

  it("rejects a large-job marker on non-job mutations and over-limit jobs", async () => {
    const daily = { kind: "daily", result: { instrumentId: "HK:700", candles: [], coverage: [] } };
    expect((await PUT(new Request("http://localhost/api/storage/market-data?kind=job", { method: "PUT", body: JSON.stringify(daily) }))).status).toBe(400);
    const overLimit = JSON.stringify({ kind: "job", job: { instrumentId: "US:AAPL", symbol: "AAPL", market: "US", requestedAt: "2027-01-01T00:00:00.000Z", status: "error", message: "x".repeat(1024 * 1024), intervals: [] } });
    expect((await PUT(new Request("http://localhost/api/storage/market-data?kind=job", { method: "PUT", body: overLimit }))).status).toBe(413);
    expect(putMarketDataJob).not.toHaveBeenCalled();
  });

  it("keeps the large-job marker same-origin", async () => {
    const job = { instrumentId: "US:AAPL", symbol: "AAPL", market: "US", requestedAt: "2027-01-01T00:00:00.000Z", status: "error", intervals: [] };
    const result = await PUT(new Request("http://localhost/api/storage/market-data?kind=job", {
      method: "PUT",
      headers: { origin: "http://attacker.invalid" },
      body: JSON.stringify({ kind: "job", job }),
    }));
    expect(result.status).toBe(403);
    expect(putMarketDataJob).not.toHaveBeenCalled();
  });
});
