import { expect, it } from "vitest";
import { preflightDaily } from "./research-preflight";
import { compareSseDisplay, type SseDailyDisplay } from "./research-sse-comparison";

const tradingDate = "2024-06-14";
const symbol = "600001";
const readAt = "2024-06-14T15:00:00+08:00";
const cutoff = Date.parse(readAt);
const display: SseDailyDisplay = {
  symbol,
  tradingDate,
  readAt,
  unit: "万元",
  close: "10.00",
  low: "8",
  turnover: "2.0",
  totalCap: "1.01",
};
const report = preflightDaily(
  { instrumentId: "x", market: "CN-SH", symbol, dates: [tradingDate, "2024-06-17"] },
  {
    source: "eastmoney",
    adjustment: "raw",
    fetchedAt: readAt,
    quotes: { rc: 0, data: { market: 1, code: symbol, klines: [tradingDate + ",9,10,11,8,20,20050.01"] } },
    capital: {
      lngbbd: [
        {
          SECUCODE: symbol + ".SH",
          SECURITY_CODE: symbol,
          END_DATE: tradingDate + " 00:00:00",
          TOTAL_SHARES: 1005,
        },
      ],
    },
  },
);

it("hides later readings and only diagnoses display differences at the inclusive cutoff", () => {
  expect(compareSseDisplay(report, [display], cutoff - 1)).toEqual([]);
  expect(compareSseDisplay(report, [display], cutoff)).toEqual([
    {
      tradingDate,
      symbol,
      readAt,
      eligible: false,
      closeMatches: true,
      lowMatches: true,
      turnover: { status: "compared", absoluteDifferenceCny: "50.01", within50Cny: false },
      totalCap: { status: "compared", absoluteDifferenceCny: "50", within50Cny: true },
    },
  ]);
});

it("does not compare missing fields or amounts for conflicting prices", () => {
  const rows = [
    { ...report.rows[0], historicalShareBasis: undefined, totalCap: undefined, turnover: undefined },
  ];
  expect(compareSseDisplay({ ...report, rows }, [display], cutoff)[0]).toMatchObject({
    turnover: { status: "missingRaw" },
    totalCap: { status: "missingRaw" },
  });
  for (const patch of [{ low: "7" }, { close: "11" }])
    expect(compareSseDisplay(report, [{ ...display, ...patch }], cutoff)[0]).toMatchObject({
      turnover: { status: "priceConflict" },
      totalCap: { status: "priceConflict" },
    });
});

it("rejects invalid bindings, times and display values", () => {
  expect(() => compareSseDisplay({ ...report, market: "CN-SZ" }, [display], cutoff)).toThrow();
  expect(() => compareSseDisplay(report, [display, display], cutoff)).toThrow();
  for (const patch of [
    { symbol: "600002" },
    { tradingDate: "2024-06-17", readAt: "2024-06-17T07:00:00Z" },
    { unit: "元" },
    { turnover: "2.001" },
    { totalCap: "-1" },
    { turnover: 2 },
    { close: "0" },
    { low: "11" },
    { low: "8e0" },
    { readAt: "2024-06-14T06:59:59.999Z" },
    { readAt: "2999-01-01T00:00:00Z" },
  ])
    expect(() => compareSseDisplay(report, [{ ...display, ...patch } as SseDailyDisplay], cutoff)).toThrow();
});
