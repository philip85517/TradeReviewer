import { describe, expect, it, vi } from "vitest";

const { getDailyCandles, getInstrumentMetadata, getIntervalCoverage, getCoverageSegments, openSqliteDatabase } = vi.hoisted(() => ({
  getDailyCandles: vi.fn(), getInstrumentMetadata: vi.fn(), getIntervalCoverage: vi.fn(() => []),
  getCoverageSegments: vi.fn(() => []), openSqliteDatabase: vi.fn(),
}));
vi.mock("../../../lib/storage/sqlite-store", () => ({ getSqliteStore: vi.fn(() => ({ getDailyCandles, getInstrumentMetadata, getIntervalCoverage, getCoverageSegments })) }));
vi.mock("../../../../db/sqlite", () => ({ openSqliteDatabase }));

import { POST } from "./route";

describe("storage market-data daily batch", () => {
  it("omits not-found and failed items without fabricating empty data", async () => {
    openSqliteDatabase.mockReturnValue({});
    getInstrumentMetadata.mockImplementation((ids: string[]) => ids[0] === "missing" ? [] : [{ id: ids[0] }]);
    getDailyCandles.mockImplementation((id: string) => id === "broken" ? (() => { throw new Error("read failed"); })() : [{ instrumentId: id }]);
    const result = await POST(new Request("http://localhost/api/storage/market-data", {
      method: "POST",
      body: JSON.stringify({ items: [
        { id: "HK:700", startDate: "2025-01-01", endDate: "2025-01-31" },
        { id: "missing", startDate: "2025-01-01", endDate: "2025-01-31" },
        { id: "broken", startDate: "2025-01-01", endDate: "2025-01-31" },
      ] }),
    }));
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ items: [{ id: "HK:700", candles: [{ instrumentId: "HK:700" }] }] });
  });
});
