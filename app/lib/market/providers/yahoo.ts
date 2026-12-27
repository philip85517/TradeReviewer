import type {
  DailyCandleRequest,
  IntradayCandleRequest,
  IntradayProviderResult,
  MarketDataProvider,
  ProviderDailyCandle,
  ProviderMarketCandle,
  ProviderResult,
  SupportedMarket,
} from "../contracts";
import { marketSessionClose } from "../sync-range";
import { normalizeMarketSymbol } from "../symbol-map";
import {
  validateProviderCandles,
  validateProviderMarketCandles,
} from "../validation";
import {
  marketLocalTimestampToIso,
  MarketDataProviderError,
  readProviderJson,
  utcIsoToMarketLocal,
} from "./errors";

type YahooEnvelope = {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: unknown;
        dataGranularity?: unknown;
      };
      events?: { splits?: Record<string, { date?: unknown }> };
      timestamp?: unknown;
      indicators?: {
        quote?: Array<Record<string, unknown>>;
        adjclose?: Array<{ adjclose?: unknown }>;
      };
    }> | null;
    error?: {
      code?: unknown;
      description?: unknown;
    } | null;
  };
};

const YAHOO_CHART_HOSTS = [
  "query1.finance.yahoo.com",
  "query2.finance.yahoo.com",
] as const;

const YAHOO_RETRYABLE_ERRORS = new Set([
  "source-rate-limited",
  "source-forbidden",
  "source-unavailable",
]);

function yahooHistoryLimitDescription(value: unknown) {
  const description = (value as YahooEnvelope)?.chart?.error?.description;
  return typeof description === "string" &&
    /requested range must be within the last \d+ days/i.test(description)
    ? description
    : undefined;
}

async function readYahooJson(response: Response) {
  if (response.status === 422) {
    let value: unknown;
    try {
      value = await response.clone().json();
    } catch {
      value = undefined;
    }
    const description = yahooHistoryLimitDescription(value);
    if (description) {
      throw new MarketDataProviderError(
        "provider-history-limit",
        `Yahoo 行情历史范围受上游限制：${description}`,
        response.status,
      );
    }
  }
  return readProviderJson(response, "Yahoo 行情");
}

async function fetchYahooChart(
  fetcher: typeof fetch,
  providerSymbol: string,
  query: URLSearchParams,
) {
  let lastError: unknown;
  for (const host of YAHOO_CHART_HOSTS) {
    try {
      const response = await fetcher(
        `https://${host}/v8/finance/chart/${encodeURIComponent(providerSymbol)}?${query}`,
      );
      return await readYahooJson(response);
    } catch (error) {
      if (
        error instanceof MarketDataProviderError &&
        YAHOO_RETRYABLE_ERRORS.has(error.code)
      ) {
        lastError = error;
        continue;
      }
      // A failed connection has no HTTP response to classify, but query2 is
      // an independent Yahoo edge and is safe to try. Never turn cancellation
      // into a retry: callers use AbortError to replace an in-flight request.
      if (error instanceof TypeError) {
        lastError = new MarketDataProviderError(
          "source-unavailable",
          error.message || "Yahoo 行情连接失败",
        );
        continue;
      }
      throw error;
    }
  }
  throw (
    lastError ??
    new MarketDataProviderError("source-unavailable", "Yahoo 行情暂时不可用")
  );
}

function yahooNoDataMessage(value: unknown) {
  const chart = (value as YahooEnvelope)?.chart;
  if (
    !chart ||
    !(chart.result === null ||
      (Array.isArray(chart.result) && chart.result.length === 0))
  ) {
    return undefined;
  }
  const description = chart.error?.description;
  return typeof description === "string" && description.length > 0
    ? `Yahoo 未返回该股票数据：${description}`
    : "Yahoo 未返回该股票数据";
}

function validateYahooIdentity(value: unknown, providerSymbol: string) {
  const symbol = (value as YahooEnvelope)?.chart?.result?.[0]?.meta?.symbol;
  if (
    symbol !== undefined &&
    (typeof symbol !== "string" ||
      symbol.toUpperCase() !== providerSymbol.toUpperCase())
  ) {
    throw new Error("Yahoo 行情响应标的不匹配");
  }
}

function validateYahooGranularity(value: unknown, expectedInterval: string) {
  const granularity = (value as YahooEnvelope)?.chart?.result?.[0]?.meta
    ?.dataGranularity;
  if (granularity === undefined) return;
  if (typeof granularity !== "string") {
    throw new Error("Yahoo 行情响应颗粒度无效");
  }
  const accepted = expectedInterval === "1h" ? ["1h", "60m"] : [expectedInterval];
  if (!accepted.includes(granularity)) {
    throw new Error(`Yahoo 行情响应颗粒度 ${granularity} 与请求 ${expectedInterval} 不符`);
  }
}

function numberAt(value: unknown, index: number) {
  if (!Array.isArray(value) || typeof value[index] !== "number") {
    throw new Error("Yahoo 行情响应格式已变化");
  }
  return String(value[index]);
}

function yahooSymbol(market: SupportedMarket, symbol: string) {
  const normalized = normalizeMarketSymbol(market, symbol);
  if (market === "HK") return `${normalized.padStart(4, "0")}.HK`;
  if (market === "CN-SH") return `${normalized}.SS`;
  if (market === "CN-SZ") return `${normalized}.SZ`;
  return normalized;
}

export function parseYahooDaily(value: unknown): ProviderDailyCandle[] {
  const result = (value as YahooEnvelope)?.chart?.result?.[0];
  const timestamps = result?.timestamp;
  const quote = result?.indicators?.quote?.[0];
  if (!Array.isArray(timestamps) || !quote) {
    throw new Error("Yahoo 行情响应格式已变化");
  }

  return timestamps.map((timestamp, index) => {
    if (typeof timestamp !== "number") {
      throw new Error("Yahoo 行情响应格式已变化");
    }
    const adjusted = result.indicators?.adjclose?.[0]?.adjclose;
    const candle: ProviderDailyCandle = {
      tradingDate: new Date(timestamp * 1000).toISOString().slice(0, 10),
      open: numberAt(quote.open, index),
      high: numberAt(quote.high, index),
      low: numberAt(quote.low, index),
      close: numberAt(quote.close, index),
      volume: numberAt(quote.volume, index),
    };
    if (Array.isArray(adjusted) && typeof adjusted[index] === "number") {
      candle.adjustedClose = String(adjusted[index]);
    }
    return candle;
  });
}

function validateYahooDailyStructure(
  candles: ProviderDailyCandle[],
  startDate: string,
  endDate: string,
) {
  let previousDate = "";
  for (const candle of candles) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(candle.tradingDate) ||
      Number.isNaN(Date.parse(`${candle.tradingDate}T00:00:00Z`)) ||
      candle.tradingDate < startDate ||
      candle.tradingDate > endDate ||
      candle.tradingDate <= previousDate
    ) {
      throw new Error("Yahoo 日线日期无效");
    }
    for (const value of [candle.open, candle.high, candle.low, candle.close, candle.volume]) {
      if (!value.trim() || !Number.isFinite(Number(value)) || Number(value) < 0) {
        throw new Error("Yahoo 日线数值无效");
      }
    }
    previousDate = candle.tradingDate;
  }
}

function filterYahooHongKongDailyPriceOutliers(
  candles: ProviderDailyCandle[],
) {
  const rejectedDates: string[] = [];
  const valid = candles.filter((candle) => {
    const open = Number(candle.open);
    const high = Number(candle.high);
    const low = Number(candle.low);
    const close = Number(candle.close);
    if (
      open > 0 && high > 0 && low > 0 && close > 0 &&
      (high < Math.max(open, close) || low > Math.min(open, close))
    ) {
      rejectedDates.push(candle.tradingDate);
      return false;
    }
    return true;
  });
  return { valid, rejectedDates };
}

export function parseYahooIntraday(
  value: unknown,
  options: { allowNullPlaceholders?: boolean } = {},
): ProviderMarketCandle[] {
  const result = (value as YahooEnvelope)?.chart?.result?.[0];
  const timestamps = result?.timestamp;
  const quote = result?.indicators?.quote?.[0];
  if (!Array.isArray(timestamps) || !quote) {
    throw new Error("Yahoo 行情响应格式已变化");
  }

  return timestamps.flatMap((timestamp, index) => {
    if (typeof timestamp !== "number") {
      throw new Error("Yahoo 行情响应格式已变化");
    }
    // Yahoo uses null-filled entries for the lunch break and for empty
    // placeholders at the end of a session. They are not candles and must not
    // poison an otherwise valid response.
    const fields = [quote.open, quote.high, quote.low, quote.close, quote.volume];
    if (fields.some((field) => !Array.isArray(field))) {
      throw new Error("Yahoo 行情响应格式已变化");
    }
    const itemAt = (field: unknown) =>
      Array.isArray(field) ? field[index] : undefined;
    if (fields.some((field) => {
      const item = itemAt(field);
      return item !== null && typeof item !== "number";
    })) {
      throw new Error("Yahoo 行情响应格式已变化");
    }
    const nullCount = fields.filter((field) => itemAt(field) === null).length;
    if (nullCount > 0) {
      if (nullCount !== fields.length || !options.allowNullPlaceholders) {
        throw new Error("Yahoo 行情响应格式已变化");
      }
      return [];
    }
    return {
      timestamp: new Date(timestamp * 1000).toISOString(),
      open: numberAt(quote.open, index),
      high: numberAt(quote.high, index),
      low: numberAt(quote.low, index),
      close: numberAt(quote.close, index),
      volume: numberAt(quote.volume, index),
    };
  });
}

const MARKET_TIME_ZONES: Record<SupportedMarket, string> = {
  US: "America/New_York",
  HK: "Asia/Hong_Kong",
  "CN-SH": "Asia/Shanghai",
  "CN-SZ": "Asia/Shanghai",
};

const MARKET_SESSIONS: Record<SupportedMarket, Array<[number, number]>> = {
  US: [[9 * 60 + 30, 16 * 60]],
  HK: [[9 * 60 + 30, 12 * 60], [13 * 60, 16 * 60]],
  "CN-SH": [[9 * 60 + 30, 11 * 60 + 30], [13 * 60, 15 * 60]],
  "CN-SZ": [[9 * 60 + 30, 11 * 60 + 30], [13 * 60, 15 * 60]],
};

// Yahoo adjusts intraday prices for splits *inside* the requested range.
// Refetch each preceding segment ending on the previous UTC day. Ending
// just before the opening bell can still include that day's split.
async function rawUSHourlyBars(
  value: unknown,
  query: URLSearchParams,
  providerSymbol: string,
  fetcher: typeof fetch,
) {
  const splits = (value as YahooEnvelope).chart?.result?.[0]?.events?.splits ?? {};
  let bars = parseYahooIntraday(value, { allowNullPlaceholders: true });
  const days = new Set<number>();
  for (const event of Object.values(splits)) {
    if (typeof event.date !== "number" || !Number.isSafeInteger(event.date)) {
      throw new Error("Yahoo 拆股时间无效");
    }
    days.add(Math.floor(event.date / 86400) * 86400);
  }
  let start = Number(query.get("period1"));
  for (const day of [...days].sort((a, b) => a - b)) {
    if (day <= start) continue;
    if (day >= Number(query.get("period2"))) throw new Error("Yahoo 拆股时间超出请求范围");
    const segment = new URLSearchParams(query);
    segment.set("period1", String(start));
    segment.set("period2", String(day - 1));
    const prior = await fetchYahooChart(fetcher, providerSymbol, segment);
    validateYahooIdentity(prior, providerSymbol);
    validateYahooGranularity(prior, "1h");
    const events = (prior as YahooEnvelope).chart?.result?.[0]?.events;
    if (Object.keys(events?.splits ?? {}).length) throw new Error("Yahoo 拆股前区段仍含拆股事件");
    const inSegment = (bar: ProviderMarketCandle) =>
      Date.parse(bar.timestamp) >= start * 1000 && Date.parse(bar.timestamp) < day * 1000;
    const raw = parseYahooIntraday(prior, { allowNullPlaceholders: true }).filter(inSegment);
    bars = [...bars.filter((bar) => !inSegment(bar)), ...raw];
    start = day;
  }
  return days.size ? bars.sort((a, b) => a.timestamp.localeCompare(b.timestamp)) : bars;
}

// A US half-day ends with a single 12:30–13:00 ET bar. Yahoo sometimes
// returns null for this 1h bucket even though the real 30m bar is available.
function recentEarlyCloseTail(request: IntradayCandleRequest) {
  if (request.market !== "US" || request.interval !== "1h" ||
      Date.parse(request.startTime) < Date.now() - 60 * 86400000) return;
  const zone = MARKET_TIME_ZONES.US;
  const day = utcIsoToMarketLocal(request.endTime, zone).slice(0, 10);
  const close = marketSessionClose("US", day);
  if (close.time !== "13:00:00") return;
  const timestamp = marketLocalTimestampToIso(`${day} 12:30:00`, zone);
  const knowledgeAt = marketLocalTimestampToIso(`${day} ${close.time}`, zone);
  if (request.startTime <= timestamp && timestamp <= request.endTime &&
      Date.parse(timestamp) - Date.parse(request.startTime) < 3600000 &&
      request.endTime <= knowledgeAt && Date.parse(knowledgeAt) <= Date.now()) {
    return { timestamp, knowledgeAt };
  }
}

function localParts(timestamp: string, timeZone: string) {
  const [date, time] = utcIsoToMarketLocal(timestamp, timeZone).split(" ");
  const [year, month, day] = date!.split("-");
  const [hour, minute] = time!.split(":");
  return { year, month, day, hour, minute };
}

function yahooHourlyCandles(
  candles: ProviderMarketCandle[],
  market: SupportedMarket,
) {
  const timeZone = MARKET_TIME_ZONES[market];
  const sessions = MARKET_SESSIONS[market];
  const groups = new Map<string, { timestamp: string; candles: ProviderMarketCandle[]; bucketMinute: number }>();

  for (const candle of candles) {
    const parts = localParts(candle.timestamp, timeZone);
    const minute = Number(parts.hour) * 60 + Number(parts.minute);
    const sessionIndex = sessions.findIndex(([start, end]) => minute >= start && minute < end);
    if (sessionIndex < 0) continue;
    const sessionStart = sessions[sessionIndex]![0];
    const bucketMinute = sessionStart + Math.floor((minute - sessionStart) / 60) * 60;
    const bucketLocal = `${parts.year}-${parts.month}-${parts.day} ${String(Math.floor(bucketMinute / 60)).padStart(2, "0")}:${String(bucketMinute % 60).padStart(2, "0")}:00`;
    const timestamp = marketLocalTimestampToIso(bucketLocal, timeZone);
    const key = `${parts.year}-${parts.month}-${parts.day}:${sessionIndex}:${bucketMinute}`;
    const group = groups.get(key) ?? { timestamp, candles: [], bucketMinute };
    group.candles.push(candle);
    groups.set(key, group);
  }

  return [...groups.values()]
    .sort((left, right) => left.timestamp.localeCompare(right.timestamp))
    .flatMap((group) => {
      // Every normal hourly bucket must contain both 30m bars. HK 11:30 is
      // the documented half-hour tail of the morning session.
      const halfHourTail = market === "HK" && group.bucketMinute === 11 * 60 + 30;
      if (group.candles.length !== (halfHourTail ? 1 : 2)) return [];
      group.candles.sort((left, right) => left.timestamp.localeCompare(right.timestamp));
      if (group.candles[0]!.timestamp !== group.timestamp) return [];
      if (
        !halfHourTail &&
        Date.parse(group.candles[1]!.timestamp) - Date.parse(group.candles[0]!.timestamp) !== 30 * 60 * 1000
      ) return [];
      const first = group.candles[0]!;
      const last = group.candles.at(-1)!;
      const high = group.candles.reduce((value, candle) => Math.max(value, Number(candle.high)), -Infinity);
      const low = group.candles.reduce((value, candle) => Math.min(value, Number(candle.low)), Infinity);
      const volume = group.candles.reduce((value, candle) => value + Number(candle.volume), 0);
      return [{
        timestamp: group.timestamp,
        open: first.open,
        high: String(high),
        low: String(low),
        close: last.close,
        volume: String(volume),
      } satisfies ProviderMarketCandle];
    });
}

function filterAlignedNativeHourlyCandles(
  candles: ProviderMarketCandle[],
  market: SupportedMarket,
) {
  const timeZone = MARKET_TIME_ZONES[market];
  const sessions = MARKET_SESSIONS[market];
  return candles.filter((candle) => {
    const parts = localParts(candle.timestamp, timeZone);
    const minute = Number(parts.hour) * 60 + Number(parts.minute);
    const session = sessions.find(([start, end]) => minute >= start && minute < end);
    return Boolean(session && (minute - session[0]) % 60 === 0);
  });
}

export class YahooProvider implements MarketDataProvider {
  readonly id = "yahoo" as const;

  supports(market: SupportedMarket) {
    return (
      market === "US" ||
      market === "HK" ||
      market === "CN-SH" ||
      market === "CN-SZ"
    );
  }

  async fetchDaily(
    request: DailyCandleRequest,
    fetcher: typeof fetch = fetch,
  ): Promise<ProviderResult> {
    const providerSymbol = yahooSymbol(request.market, request.symbol);
    const period1 = Math.floor(
      new Date(`${request.startDate}T00:00:00Z`).getTime() / 1000,
    );
    const period2 =
      Math.floor(new Date(`${request.endDate}T00:00:00Z`).getTime() / 1000) +
      86400;
    const query = new URLSearchParams({
      period1: String(period1),
      period2: String(period2),
      interval: "1d",
      events: "history",
    });
    const value = await fetchYahooChart(fetcher, providerSymbol, query);
    try {
      validateYahooIdentity(value, providerSymbol);
      validateYahooGranularity(value, "1d");
      const noDataMessage = yahooNoDataMessage(value);
      if (noDataMessage) {
        throw new MarketDataProviderError("no-data", noDataMessage);
      }
      const parsed = parseYahooDaily(value);
      if (request.market === "HK") {
        validateYahooDailyStructure(parsed, request.startDate, request.endDate);
      }
      const filtered = request.market === "HK"
        ? filterYahooHongKongDailyPriceOutliers(parsed)
        : { valid: parsed, rejectedDates: [] };
      if (filtered.valid.length === 0 && filtered.rejectedDates.length > 0) {
        throw new MarketDataProviderError(
          "invalid-response",
          "Yahoo 香港日线没有合规 OHLC 记录",
        );
      }
      // Halted symbols may repeat the last close on every non-trading day.
      const candles = filtered.valid.filter((bar) => !(
        bar.volume === "0" && bar.open === bar.close &&
        bar.high === bar.low && bar.open === bar.high
      ));
      const placeholders = filtered.valid.length - candles.length;
      if (placeholders > 0 && !candles.length) {
        throw new MarketDataProviderError("no-data", "Yahoo 仅返回零成交占位日线");
      }
      validateProviderCandles(
        candles,
        request.startDate,
        request.endDate,
      );
      if (candles.length === 0) {
        throw new MarketDataProviderError(
          "no-data",
          "Yahoo 未返回该股票数据",
        );
      }
      return {
        provider: this.id,
        providerSymbol,
        fetchedAt: new Date().toISOString(),
        candles,
        warnings: [
          ...(filtered.rejectedDates.length ? [`Yahoo 香港日线过滤价格关系异常记录：${filtered.rejectedDates.join(",")}`] : []),
          ...(placeholders ? [`Yahoo 已过滤 ${placeholders} 条零成交占位日线`] : []),
        ],
      };
    } catch (error) {
      if (error instanceof MarketDataProviderError) throw error;
      throw new MarketDataProviderError(
        "invalid-response",
        error instanceof Error ? error.message : "Yahoo 行情响应无效",
      );
    }
  }

  async fetchIntraday(
    request: IntradayCandleRequest,
    fetcher: typeof fetch = fetch,
  ): Promise<IntradayProviderResult> {
    const providerSymbol = yahooSymbol(request.market, request.symbol);
    const recentThirtyMinute =
      request.interval === "1h" &&
      request.market !== "US" &&
      Date.parse(request.startTime) >= Date.now() - 60 * 24 * 60 * 60 * 1000;
    const tail = recentEarlyCloseTail(request);
    const yahooInterval = recentThirtyMinute || tail ? "30m" : request.interval;
    const period1 = Math.floor(new Date(request.startTime).getTime() / 1000);
    const period2 =
      Math.floor(new Date(request.endTime).getTime() / 1000) +
      (request.interval === "1h" ? 60 * 60 : 15 * 60);
    const query = new URLSearchParams({
      period1: String(period1),
      period2: String(period2),
      interval: yahooInterval,
      events: request.market === "US" && yahooInterval === "1h" ? "history,splits" : "history",
    });
    const value = await fetchYahooChart(fetcher, providerSymbol, query);
    try {
      validateYahooIdentity(value, providerSymbol);
      validateYahooGranularity(value, yahooInterval);
      const noDataMessage = yahooNoDataMessage(value);
      if (noDataMessage) {
        throw new MarketDataProviderError("no-data", noDataMessage);
      }
      const parsed = request.market === "US" && yahooInterval === "1h"
        ? await rawUSHourlyBars(value, query, providerSymbol, fetcher)
        : parseYahooIntraday(value, { allowNullPlaceholders: request.interval === "1h" });
      const synthesized = tail
        ? parsed.filter((bar) => bar.timestamp === tail.timestamp && Number(bar.volume) > 0)
            .map((bar) => ({ ...bar, knowledgeAt: tail.knowledgeAt }))
        : recentThirtyMinute
          ? yahooHourlyCandles(parsed, request.market)
          : request.interval === "1h" && request.market !== "US"
            ? filterAlignedNativeHourlyCandles(parsed, request.market)
            : parsed;
      const candles = synthesized.filter(
        (candle) =>
          candle.timestamp >= request.startTime && candle.timestamp <= request.endTime &&
          !(request.market === "US" && request.interval === "1h" &&
            candle.timestamp.slice(14, 16) === "00" && candle.volume === "0"),
      );
      if (candles.length === 0) {
        throw new MarketDataProviderError(
          parsed.length > 0 ? "provider-history-limit" : "no-data",
          parsed.length > 0
            ? `Yahoo 不提供该时间范围的 ${request.interval === "1h" ? "1 小时" : "15 分钟"}数据`
            : "Yahoo 未返回该股票数据",
        );
      }
      validateProviderMarketCandles(
        candles,
        request.startTime,
        request.endTime,
      );
      return {
        provider: this.id,
        providerSymbol,
        fetchedAt: new Date().toISOString(),
        interval: request.interval,
        candles,
        warnings: [],
      };
    } catch (error) {
      if (error instanceof MarketDataProviderError) throw error;
      throw new MarketDataProviderError(
        "invalid-response",
        error instanceof Error ? error.message : "Yahoo 行情响应无效",
      );
    }
  }
}
