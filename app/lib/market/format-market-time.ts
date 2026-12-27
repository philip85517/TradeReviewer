import { marketTimeZone } from "./trading-date";

export function marketZoneLabel(market: string) {
  const zone = marketTimeZone(market);
  return zone === "America/New_York" ? "美东" : zone === "Asia/Hong_Kong" ? "香港" : zone === "Asia/Shanghai" ? "北京时间" : zone;
}

// One formatter per exchange zone, shared by every row in a trading day.
const executionTimeFormats = new Map<string, Intl.DateTimeFormat>();

export function formatMarketCursor(timestamp: string, market: string) {
  const timeZone = marketTimeZone(market);
  let formatter = executionTimeFormats.get(timeZone);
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
    executionTimeFormats.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(new Date(timestamp)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} · ${timeZone}`;
}

export function marketTimeLabel(timestamp: string, market: string) {
  return `${formatMarketCursor(timestamp, market).slice(0, 19)} · ${marketZoneLabel(market)}`;
}
