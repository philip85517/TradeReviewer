import type { SupportedMarket } from "./contracts";
import { marketLocalTimestampToIso } from "./providers/errors";

const MARKET_TIME_ZONES = {
  US: "America/New_York",
  HK: "Asia/Hong_Kong",
  "CN-SH": "Asia/Shanghai",
  "CN-SZ": "Asia/Shanghai",
} satisfies Record<SupportedMarket, string>;

const MARKET_TRADING_DATE_FORMATTERS = new Map<string, Intl.DateTimeFormat>();
// Library updates re-derive the same execution/episode timestamps on every
// market batch. The label depends only on (time zone, timestamp), so keep a
// bounded memo of finished strings instead of re-running Intl formatToParts.
const MARKET_TRADING_DATE_CACHE_LIMIT = 20_000;
const MARKET_TRADING_DATE_CACHE = new Map<string, Map<string, string>>();

export function marketTimeZone(market: string) {
  return (
    MARKET_TIME_ZONES[market.toUpperCase() as SupportedMarket] ?? "UTC"
  );
}

export function marketCalendarDateOffset(
  timestamp: string,
  market: string,
  days: number,
) {
  const timeZone = marketTimeZone(market);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(timestamp))
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );
  const localDate = new Date(
    Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)),
  );
  localDate.setUTCDate(localDate.getUTCDate() + days);
  return marketLocalTimestampToIso(
    `${localDate.toISOString().slice(0, 10)} ${parts.hour}:${parts.minute}:${parts.second}`,
    timeZone,
  );
}

const EN_US_NUMERIC_DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/;

// `format()` is much cheaper than `formatToParts()`. Accept only the exact
// en-US MM/DD/YYYY shape; anything else falls back to the parts-based path.
function tradingDateLabel(formatter: Intl.DateTimeFormat, date: Date) {
  const match = EN_US_NUMERIC_DATE.exec(formatter.format(date));
  if (match) return `${match[3]}-${match[1]}-${match[2]}`;
  const values = Object.fromEntries(
    formatter.formatToParts(date).map((part) => [part.type, part.value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

export function marketTradingDate(timestamp: string, market: string) {
  // Date-only evidence is already a calendar label, not midnight in UTC.
  if (/^\d{4}-\d{2}-\d{2}$/.test(timestamp)) return timestamp;
  const timeZone = marketTimeZone(market);
  let labels = MARKET_TRADING_DATE_CACHE.get(timeZone);
  if (!labels) {
    labels = new Map<string, string>();
    MARKET_TRADING_DATE_CACHE.set(timeZone, labels);
  }
  const cached = labels.get(timestamp);
  if (cached !== undefined) return cached;
  let formatter = MARKET_TRADING_DATE_FORMATTERS.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    MARKET_TRADING_DATE_FORMATTERS.set(timeZone, formatter);
  }
  const label = tradingDateLabel(formatter, new Date(timestamp));
  if (labels.size >= MARKET_TRADING_DATE_CACHE_LIMIT) {
    labels.delete(labels.keys().next().value!);
  }
  labels.set(timestamp, label);
  return label;
}

export function formatMarketTradingDate(
  timestamp: string,
  market: string,
) {
  const [year, month, day] = marketTradingDate(timestamp, market).split(
    "-",
  );
  return `${year}/${Number(month)}/${Number(day)}`;
}
