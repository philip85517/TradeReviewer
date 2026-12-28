import Decimal from "decimal.js";

import type {
  BaoStockHistoryClient,
  BaoStockHistoryResponse,
} from "../baostock-client";
import { BaoStockClient, BaoStockClientError } from "../baostock-client";
import type { DailyCandleRequest, SupportedMarket } from "../contracts";
import { normalizeMarketSymbol } from "../symbol-map";
import { MarketDataProviderError } from "./errors";

const BAOSTOCK_DAILY_FIELDS = [
  "date",
  "code",
  "open",
  "high",
  "low",
  "close",
  "preclose",
  "volume",
  "amount",
  "adjustflag",
  "turn",
  "tradestatus",
  "pctChg",
  "isST",
] as const;
const BAOSTOCK_CODE_PATTERN = /^(?:sh|sz)\.\d{6}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export type BaoStockResearchDailyBar = {
  tradingDate: string;
  providerSymbol: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  /** BaoStock's documented amount field, in CNY yuan; never scaled or inferred. */
  amount: string;
  amountUnit: "CNY";
  tradingStatus: "normal" | "suspended";
  tradingStatusCode: "0" | "1";
  source: "baostock";
  fetchedAt: string;
};

export type BaoStockResearchDailyResult = {
  provider: "baostock";
  providerSymbol: string;
  startDate: string;
  endDate: string;
  fetchedAt: string;
  rows: BaoStockResearchDailyBar[];
  /** Dates absent from the response on weekdays; exchange holidays remain unverified. */
  missingDates: string[];
  warnings: string[];
  truncated: boolean;
  /** Intentionally absent: collection time is not a disclosure/publication time. */
  publicAt?: never;
};

export type BaoStockResearchProviderOptions = {
  signal?: AbortSignal;
  client?: BaoStockHistoryClient;
  now?: () => string;
};

/** Research-only request alias; it is intentionally separate from market persistence. */
export type BaoStockResearchDailyRequest = DailyCandleRequest;
export type BaoStockResearchResult = BaoStockResearchDailyResult;

function supportsBaoStockMarket(market: SupportedMarket) {
  return market === "CN-SH" || market === "CN-SZ";
}

function providerSymbol(market: SupportedMarket, symbol: string) {
  const normalized = normalizeMarketSymbol(market, symbol);
  return `${market === "CN-SH" ? "sh" : "sz"}.${normalized}`;
}

function isValidDate(value: string) {
  if (!DATE_PATTERN.test(value)) return false;
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function indexes(fields: string[]) {
  const result = Object.fromEntries(
    BAOSTOCK_DAILY_FIELDS.map((field) => [field, fields.indexOf(field)]),
  ) as Record<(typeof BAOSTOCK_DAILY_FIELDS)[number], number>;
  if (BAOSTOCK_DAILY_FIELDS.some((field) => result[field] < 0)) {
    throw new Error("BaoStock 日线响应缺少必要字段");
  }
  return result;
}

function value(row: string[], index: number, field: string) {
  const item = row[index];
  if (typeof item !== "string" || item.trim() === "") {
    throw new Error(`BaoStock 日线响应${field}字段缺失`);
  }
  return item;
}

function numberValue(row: string[], index: number, field: string, nonNegative = false) {
  const item = value(row, index, field);
  let parsed: Decimal;
  try {
    parsed = new Decimal(item);
  } catch {
    throw new Error(`BaoStock 日线响应${field}字段无效`);
  }
  if (!parsed.isFinite() || (nonNegative && parsed.isNegative())) {
    throw new Error(`BaoStock 日线响应${field}字段无效`);
  }
  return item;
}

function validateOhlc(open: string, high: string, low: string, close: string) {
  const values = [open, high, low, close].map((item) => new Decimal(item));
  const [o, h, l, c] = values;
  if (l.gt(o) || l.gt(c) || h.lt(o) || h.lt(c)) {
    throw new Error("BaoStock 日线响应价格关系无效");
  }
}

function weekdayDates(startDate: string, endDate: string) {
  const dates: string[] = [];
  const cursor = new Date(`${startDate}T00:00:00.000Z`);
  const end = new Date(`${endDate}T00:00:00.000Z`).getTime();
  while (cursor.getTime() <= end) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

export function parseBaoStockResearchDaily(
  response: Pick<BaoStockHistoryResponse, "fields" | "records">,
  expectedCode: string,
  startDate: string,
  endDate: string,
  fetchedAt = new Date().toISOString(),
): BaoStockResearchDailyBar[] {
  if (
    !BAOSTOCK_CODE_PATTERN.test(expectedCode) ||
    !isValidDate(startDate) ||
    !isValidDate(endDate) ||
    endDate < startDate ||
    !Array.isArray(response.fields) ||
    !Array.isArray(response.records) ||
    !response.fields.every((field) => typeof field === "string")
  ) {
    throw new Error("BaoStock 日线响应或请求边界无效");
  }
  const fieldIndex = indexes(response.fields);
  let previousDate = "";
  return response.records.map((record) => {
    if (!Array.isArray(record) || record.length !== response.fields.length || record.some((item) => typeof item !== "string")) {
      throw new Error("BaoStock 日线响应记录格式无效");
    }
    const date = value(record, fieldIndex.date, "交易日期");
    const code = value(record, fieldIndex.code, "证券代码");
    if (!isValidDate(date)) throw new Error("BaoStock 日线响应交易日期无效");
    if (date < startDate || date > endDate) throw new Error("BaoStock 日线响应日期超出请求区间");
    if (date <= previousDate) throw new Error("BaoStock 日线响应日期必须严格递增");
    if (code.toLowerCase() !== expectedCode.toLowerCase()) throw new Error("BaoStock 日线响应标的不匹配");
    if (value(record, fieldIndex.adjustflag, "复权标记") !== "3") throw new Error("BaoStock 日线响应不是不复权数据");
    const open = numberValue(record, fieldIndex.open, "开盘价", true);
    const high = numberValue(record, fieldIndex.high, "最高价", true);
    const low = numberValue(record, fieldIndex.low, "最低价", true);
    const close = numberValue(record, fieldIndex.close, "收盘价", true);
    const volume = numberValue(record, fieldIndex.volume, "成交量", true);
    const amount = numberValue(record, fieldIndex.amount, "成交金额", true);
    validateOhlc(open, high, low, close);
    const tradingStatusCode = value(record, fieldIndex.tradestatus, "交易状态");
    if (tradingStatusCode !== "0" && tradingStatusCode !== "1") throw new Error("BaoStock 日线响应交易状态无效");
    previousDate = date;
    return {
      tradingDate: date,
      providerSymbol: expectedCode.toLowerCase(),
      open,
      high,
      low,
      close,
      volume,
      amount,
      amountUnit: "CNY",
      tradingStatus: tradingStatusCode === "1" ? "normal" : "suspended",
      tradingStatusCode,
      source: "baostock",
      fetchedAt,
    } satisfies BaoStockResearchDailyBar;
  });
}

function providerError(error: unknown): never {
  if (error instanceof MarketDataProviderError) throw error;
  if (error instanceof BaoStockClientError) {
    if (error.code === "aborted") throw new DOMException("行情同步已被较新的请求取代", "AbortError");
    if (error.code === "timeout") throw new MarketDataProviderError("source-timeout", error.message);
    if (error.code === "server" && (error.serverCode === "10004011" || error.serverCode === "10004015")) {
      throw new MarketDataProviderError("no-data", error.message);
    }
    if (error.code === "server" && error.serverCode === "10004013") {
      throw new MarketDataProviderError("provider-history-limit", error.message);
    }
    throw new MarketDataProviderError(error.code === "connection" ? "source-unavailable" : "invalid-response", error.message);
  }
  throw new MarketDataProviderError("invalid-response", error instanceof Error ? error.message : "BaoStock 日线响应无效");
}

export class BaoStockResearchProvider {
  readonly id = "baostock" as const;
  private readonly signal?: AbortSignal;
  private readonly client: BaoStockHistoryClient;
  private readonly now: () => string;

  constructor(options: BaoStockResearchProviderOptions = {}) {
    this.signal = options.signal;
    this.client = options.client ?? new BaoStockClient({ signal: options.signal });
    this.now = options.now ?? (() => new Date().toISOString());
  }

  supports(market: SupportedMarket) {
    return supportsBaoStockMarket(market);
  }

  async fetchDaily(request: DailyCandleRequest): Promise<BaoStockResearchDailyResult> {
    if (!supportsBaoStockMarket(request.market)) throw new MarketDataProviderError("no-data", "BaoStock 研究日线仅支持中国 A 股");
    if (!isValidDate(request.startDate) || !isValidDate(request.endDate) || request.endDate < request.startDate) {
      throw new MarketDataProviderError("invalid-response", "BaoStock 研究日线请求日期范围无效");
    }
    if (this.signal?.aborted) throw new DOMException("行情同步已被较新的请求取代", "AbortError");
    const code = providerSymbol(request.market, request.symbol);
    const fetchedAt = this.now();
    try {
      const response = await this.client.queryHistoryKDataPlus({
        code,
        startDate: request.startDate,
        endDate: request.endDate,
        frequency: "d",
        adjustflag: "3",
        ...(this.signal ? { signal: this.signal } : {}),
      });
      if (response.truncated) throw new MarketDataProviderError("provider-history-limit", "BaoStock 日线响应被截断");
      if (response.records.length === 0) throw new MarketDataProviderError("no-data", "BaoStock 未返回该股票日线数据");
      const rows = parseBaoStockResearchDaily(response, code, request.startDate, request.endDate, fetchedAt);
      const returnedDates = new Set(rows.map((row) => row.tradingDate));
      const missingDates = weekdayDates(request.startDate, request.endDate).filter((date) => !returnedDates.has(date));
      return {
        provider: this.id,
        providerSymbol: code,
        startDate: request.startDate,
        endDate: request.endDate,
        fetchedAt,
        rows,
        missingDates,
        warnings: missingDates.length > 0 ? ["missing-trading-days-unverified"] : [],
        truncated: false,
      };
    } catch (error) {
      return providerError(error);
    }
  }
}
