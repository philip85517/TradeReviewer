import { candleKnowledgeAt, type Candle } from "../market/types";
import { marketTimeZone } from "../market/trading-date";
import type { RecallSnapshot } from "./types";

type DateParts = Record<"year" | "month" | "day" | "hour" | "minute" | "second", string>;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string) {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

function dateParts(timestamp: string, timeZone: string): DateParts | null {
  if (!Number.isFinite(Date.parse(timestamp))) return null;
  const parts = Object.fromEntries(
    formatterFor(timeZone).formatToParts(new Date(timestamp)).map(part => [part.type, part.value]),
  ) as Partial<DateParts>;
  if (!parts.year || !parts.month || !parts.day || !parts.hour || !parts.minute || !parts.second) return null;
  return parts as DateParts;
}

export function formatTimestampInZone(timestamp: string, timeZone: string) {
  const parts = dateParts(timestamp, timeZone);
  if (!parts) return "时间未知";
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} (${timeZone})`;
}

export function replayClientTimeZone() {
  return typeof Intl !== "undefined"
    ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
    : "UTC";
}

export function formatReplayCursor(timestamp: string) {
  const timeZone = replayClientTimeZone();
  return formatTimestampInZone(timestamp, timeZone);
}

export function replayClientZoneLabel() {
  const timeZone = replayClientTimeZone();
  return ({
    "Asia/Shanghai": "北京时间",
    "Asia/Hong_Kong": "香港",
    "America/New_York": "美东",
  } as Record<string, string>)[timeZone] ?? timeZone;
}

export function lastVisibleCandle(snapshot: Pick<RecallSnapshot, "candles">): Candle | undefined {
  return snapshot.candles.at(-1);
}

export function formatLastVisibleCandle(snapshot: Pick<RecallSnapshot, "candles">, market: string) {
  const candle = lastVisibleCandle(snapshot);
  if (!candle) return "暂无已收盘 K 线";
  const timestamp = candleKnowledgeAt(candle);
  return `${formatTimestampInZone(timestamp, marketTimeZone(market))}`;
}
