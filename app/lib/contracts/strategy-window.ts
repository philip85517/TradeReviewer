import { researchWindow, type ResearchCalendar } from "../market/research-calendar";
import type { Draft } from "./strategy-experiments";

// Synthetic weekdays, deliberately unrelated to any exchange holiday calendar.
export const sampleCalendar: ResearchCalendar = {
  timeZone: "Asia/Shanghai",
  coveredThrough: "2025-06-30",
  sessions: [],
};
for (let t = Date.parse("2023-12-01"); t <= Date.parse(sampleCalendar.coveredThrough); t += 86400000) {
  const d = new Date(t),
    day = d.getUTCDay();
  if (day === 0 || day === 6) continue;
  const date = d.toISOString().slice(0, 10);
  sampleCalendar.sessions.push({
    date,
    openAt: date + "T09:30:00+08:00",
    closeAt: date + "T15:00:00+08:00",
    weekEnd: day === 5,
  });
}
export function sampleInstant(d: Pick<Draft, "date" | "time" | "timeZone">) {
  return d.date + "T" + d.time + (d.timeZone === "UTC" ? ":00Z" : ":00+08:00");
}
export function sampleWindow(d: Pick<Draft, "date" | "time" | "timeZone" | "term">) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time))
    throw Error("请填写有效的日期与时间");
  try {
    const window = researchWindow(sampleCalendar, sampleInstant(d), d.term, true);
    if (window.start === sampleCalendar.sessions[0].date || !window.dates.length) throw Error();
    return window;
  } catch {
    throw Error("样本数据不足，请检查日期、两日预热和后续完整交易日。");
  }
}
