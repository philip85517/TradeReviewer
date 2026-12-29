import { expect, it, vi } from "vitest";
import type { DailyCandleRecord } from "./contracts";
import { dailyRecordToChartCandle } from "./types";

function dailyRecord(instrumentId: string, tradingDate: string, close = "2"): DailyCandleRecord {
  return {
    instrumentId,
    tradingDate,
    open: "1",
    high: "9",
    low: "1",
    close,
    volume: "100",
    currency: "USD",
    provider: "tiger",
    providerSymbol: instrumentId,
    adjustmentMode: "raw",
    fetchedAt: "2026-09-05T00:00:00Z",
  };
}

it.each([
  ["HK:1021", "2026-01-05", "2026-01-05T08:10:00.000Z"],
  ["US:AAPL", "2026-01-05", "2026-01-05T21:00:00.000Z"],
  ["US:AAPL", "2026-07-06", "2026-07-06T20:00:00.000Z"],
  ["CN-SH:600000", "2026-01-05", "2026-01-05T07:00:00.000Z"],
])("uses the market session close for %s on %s", (instrumentId, tradingDate, close) => {
  expect(dailyRecordToChartCandle(dailyRecord(instrumentId, tradingDate)).knowledgeAt).toBe(close);
});

it("memoizes only the derived timestamp for repeated daily candles", () => {
  const formatToParts = vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts");
  try {
    const first = dailyRecordToChartCandle(dailyRecord("US:MEMO", "2031-02-03"));
    const callsAfterFirst = formatToParts.mock.calls.length;
    const second = dailyRecordToChartCandle(dailyRecord("US:MEMO", "2031-02-03", "9"));

    expect(callsAfterFirst).toBeGreaterThan(0);
    expect(formatToParts).toHaveBeenCalledTimes(callsAfterFirst);
    expect(second.knowledgeAt).toBe(first.knowledgeAt);
    expect(second.open).toBe(1);
    expect(second.close).toBe(9);
  } finally {
    formatToParts.mockRestore();
  }
});
