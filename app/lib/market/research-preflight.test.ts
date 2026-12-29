import { it, expect } from "vitest";
import { preflightDaily } from "./research-preflight";
const dates = ["2025-10-23", "2025-10-24"];
const query = { instrumentId: "x", market: "CN-SH", symbol: "600000", dates } as const;
const capital = {
  lngbbd: dates.map((date, i) => ({
    SECUCODE: "600000.SH",
    SECURITY_CODE: "600000",
    END_DATE: date + " 00:00:00",
    TOTAL_SHARES: 1000 + i,
  })),
};
const quotes = {
  rc: 0,
  data: { market: 1, code: "600000", klines: dates.map((d) => d + ",9,10,11,8,2,1999.50") },
};
const data = {
  source: "eastmoney",
  adjustment: "raw",
  fetchedAt: "2025-10-25T10:00:00Z",
  quotes,
  capital,
} as const;
it("joins raw amounts to exact-day shares only and never promotes a collection timestamp", () => {
  const report = preflightDaily(query, data);
  expect(report.rows.map((r) => [r.totalCap, r.turnover])).toEqual([
    ["10000", "1999.5"],
    ["10010", "1999.5"],
  ]);
  expect(report.runnable).toBe(false);
  expect(report.gaps).toContain("publicAt");
  const partial = preflightDaily(query, { ...data, capital: { lngbbd: capital.lngbbd.slice(1) } });
  expect(partial.rows[0].totalCap).toBeUndefined();
  expect(partial.rows[0].missing).toContain("datedShares");
});
it("rejects mismatched identities, duplicate dates, unit changes and missing amounts", () => {
  for (const patch of [
    { quotes: { ...quotes, data: { ...quotes.data, klines: ["2025-10-23,9,0,11,0,2,199.00"] } } },
    { quotes: { ...quotes, data: { ...quotes.data, klines: [quotes.data.klines[0], quotes.data.klines[0]] } } },
    { capital: { lngbbd: [...capital.lngbbd, ...capital.lngbbd] } },
    { adjustment: "qfq" },
    { quotes: { ...quotes, data: { ...quotes.data, market: 0 } } },
    { quotes: { ...quotes, data: { ...quotes.data, klines: ["2025-10-23,9,10,11,8,2"] } } },
  ])
    expect(() => preflightDaily(query, { ...data, ...patch })).toThrow();
});
