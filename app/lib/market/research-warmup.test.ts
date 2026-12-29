import { expect, it } from "vitest";
import { preflightDaily } from "./research-preflight";
import { announcedSchedule } from "./research-sse-schedule";
import { assessTradingWeekWarmup } from "./research-warmup";

const symbol = "600001";
const dates = ["2024-06-14", "2024-06-17"];
const report = preflightDaily(
  { instrumentId: "x", market: "CN-SH", symbol, dates },
  {
    source: "eastmoney",
    adjustment: "raw",
    fetchedAt: "2025-10-25T00:00:00Z",
    quotes: { rc: 0, data: { market: 1, code: symbol, klines: dates.map((d) => d + ",9,10,11,8,20,20050") } },
    capital: { lngbbd: [] },
  },
);

function atClose(day: string, offset = 0) {
  const result = assessTradingWeekWarmup(report, Date.parse(day + "T07:00:00Z") + offset);
  if (result.status !== "scheduled") throw new Error("Expected a known schedule");
  return result;
}

it.each([
  ["2024-06-14", "2023-04-10", 286],
  ["2025-10-24", "2024-09-02", 275],
] as const)("counts 60 nonempty complete SSE weeks ending %s", (latestDate, earliestDate, scheduledDays) => {
  const result = atClose(latestDate);
  expect(result).toMatchObject({
    earliestDate,
    latestDate,
    scheduledDays,
    runnable: false,
    scope: "rowPresenceOnly",
  });
  expect(result.weekEnds).toHaveLength(60);
  expect(result.weekEnds.at(-1)).toBe(latestDate);
  expect(result.missingStatusDates).toHaveLength(scheduledDays);
  expect(result.missingCloseOrLowDates).toEqual(
    result.missingStatusDates.filter((day) => !dates.includes(day)),
  );
});

it("uses the final scheduled close even on a Monday, skips holiday weeks and spans New Year", () => {
  expect(atClose("2024-09-30", -1).latestDate).toBe("2024-09-27");
  expect(atClose("2024-09-30").latestDate).toBe("2024-09-30");
  const result = atClose("2025-01-03");
  expect(result.weekEnds.slice(-2)).toEqual(["2024-12-27", "2025-01-03"]);
  expect(result.missingStatusDates.slice(-4)).toEqual([
    "2024-12-30",
    "2024-12-31",
    "2025-01-02",
    "2025-01-03",
  ]);
  const spring = result.weekEnds.indexOf("2024-02-08");
  expect(result.weekEnds.slice(spring, spring + 2)).toEqual(["2024-02-08", "2024-02-23"]);
});

it("ignores unfinished weeks and distinguishes missing prices from missing status", () => {
  const cutoff = Date.parse("2024-06-14T15:00:00+08:00");
  expect(atClose("2024-06-14", -1)).toEqual(assessTradingWeekWarmup({ ...report, rows: [] }, cutoff - 1));
  expect(atClose("2024-06-14")).toEqual(
    assessTradingWeekWarmup({ ...report, rows: report.rows.slice(0, 1) }, cutoff),
  );
  const rows = [{ ...report.rows[0], status: "suspended", low: undefined }];
  const result = assessTradingWeekWarmup({ ...report, rows }, cutoff);
  if (result.status !== "scheduled") throw new Error("Expected a known schedule");
  expect(result.missingCloseOrLowDates.at(-1)).toBe("2024-06-14");
  expect(result.missingStatusDates.at(-1)).toBe("2024-06-13");
});

it.each(["CN-SH", "CN-SZ"] as const)("refuses partial calendars for %s", (market) => {
  for (const day of ["2023-12-29", "2025-12-31"]) {
    expect(assessTradingWeekWarmup({ ...report, market }, Date.parse(day + "T07:00:00Z"))).toMatchObject({
      status: "unverified",
      reason: "missingSchedule",
      runnable: false,
    });
  }
});

it.each([
  ["2023-01-02", "2022-12-27", "general/t20221227_598022"],
  ["2024-02-09", "2023-12-26", "t20231226_605108"],
  ["2025-10-08", "2024-12-23", "general/t20241223_611283"],
])("uses the Shenzhen notice for %s only after its publication day", (date, announcedOn, page) => {
  const available = Date.parse(announcedOn + "T23:59:59.999+08:00") + 1;
  expect(announcedSchedule("CN-SZ", date, available - 1)).toEqual({ date, status: "unverified" });
  expect(announcedSchedule("CN-SZ", date, available)).toMatchObject({
    date,
    status: "closed",
    announcedOn,
    url: "https://www.szse.cn/disclosure/notice/" + page + ".html",
  });
});

it("audits 60 complete Shenzhen weeks without authorizing the rows", () => {
  const result = assessTradingWeekWarmup({ ...report, market: "CN-SZ" }, Date.parse("2025-10-24T07:00:00Z"));
  expect(result).toMatchObject({
    status: "scheduled",
    earliestDate: "2024-09-02",
    latestDate: "2025-10-24",
    scheduledDays: 275,
    weekEnds: expect.arrayContaining(["2025-09-30", "2025-10-10"]),
    runnable: false,
    scope: "rowPresenceOnly",
  });
});
