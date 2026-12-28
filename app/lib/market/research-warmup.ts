import { Temporal } from "@js-temporal/polyfill";
import { strictInstant } from "./research-calendar";
import type { preflightDaily } from "./research-preflight";
import { announcedSchedule } from "./research-sse-schedule";

const audit = { scope: "rowPresenceOnly", runnable: false } as const;

// Raw rows may have been collected after cutoff. Presence establishes neither
// publication at the time nor permission to use a row in a strategy snapshot.
export function assessTradingWeekWarmup(report: ReturnType<typeof preflightDaily>, cutoff: number) {
  if (report.market !== "CN-SH" && report.market !== "CN-SZ")
    return { ...audit, status: "unverified", reason: "unsupportedMarket" } as const;

  const local = Temporal.Instant.fromEpochMilliseconds(cutoff)
    .toZonedDateTimeISO("Asia/Shanghai")
    .toPlainDate();
  let monday = local.subtract({ days: local.dayOfWeek - 1 });
  const weeks: string[][] = [];
  while (weeks.length < 60) {
    const dates: string[] = [];
    // Check the entire week, including future planned closures and both years
    // across New Year, before deciding which close completes it.
    for (let day = 0; day < 5; day++) {
      const date = monday.add({ days: day }).toString();
      const plan = announcedSchedule(report.market, date, cutoff);
      if (plan.status === "unverified")
        return { ...audit, status: "unverified", reason: "missingSchedule", unverifiedDate: date } as const;
      if (plan.status === "scheduled") dates.push(date);
    }
    const last = dates.at(-1);
    if (last && strictInstant(last + "T15:00:00+08:00") <= cutoff) weeks.push(dates);
    monday = monday.subtract({ weeks: 1 });
  }

  weeks.reverse();
  const days = weeks.flat();
  const rows = new Map(report.rows.map((row) => [row.tradingDate, row]));
  return {
    ...audit,
    status: "scheduled",
    earliestDate: days[0],
    latestDate: days.at(-1)!,
    scheduledDays: days.length,
    weekEnds: weeks.map((week) => week.at(-1)!),
    missingCloseOrLowDates: days.filter((date) => {
      const row = rows.get(date);
      return !row?.close || !row.low;
    }),
    missingStatusDates: days.filter((date) => !rows.get(date)?.status),
  } as const;
}
