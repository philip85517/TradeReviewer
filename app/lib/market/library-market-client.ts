import Decimal from "decimal.js";

import type { CoverageStatus, DailyCandleRecord, MarketDataProviderId } from "./contracts";
import { validateProviderCandles } from "./validation";

export type MarketRequest = {
  id: string;
  market: string;
  currency: string;
  startDate: string;
  endDate: string;
};

export type MarketProjection = MarketRequest & {
  dailyStatus: CoverageStatus;
  hasDaily: boolean;
  hasCoverage: boolean;
  latest: DailyCandleRecord | null;
  holding: DailyCandleRecord | null;
};

const statuses = new Set<CoverageStatus>([
  "not-requested", "syncing", "complete", "latest-available", "partial", "stale",
  "source-rate-limited", "source-forbidden", "source-unavailable", "invalid-response", "storage-error",
]);
const providers = new Set<MarketDataProviderId>([
  "tencent", "eastmoney", "yahoo", "sina", "baidu", "tiger", "baostock",
]);

function validDate(day: string) {
  return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day;
}

function usable(candle: DailyCandleRecord | null, request: MarketRequest): candle is DailyCandleRecord {
  if (!candle || candle.instrumentId !== request.id || candle.currency !== request.currency ||
      candle.adjustmentMode !== "raw" || !providers.has(candle.provider) ||
      typeof candle.providerSymbol !== "string" || !candle.providerSymbol.trim() ||
      typeof candle.fetchedAt !== "string" || !Number.isFinite(Date.parse(candle.fetchedAt)) ||
      typeof candle.tradingDate !== "string") return false;
  try {
    validateProviderCandles([candle], request.startDate, request.endDate);
    return new Decimal(candle.close).gt(0);
  } catch {
    return false;
  }
}

function checked(item: MarketProjection | null, request: MarketRequest): MarketProjection | null {
  if (!item || item.id !== request.id || item.market !== request.market ||
      item.currency !== request.currency || item.startDate !== request.startDate ||
      item.endDate !== request.endDate || !statuses.has(item.dailyStatus) ||
      typeof item.hasDaily !== "boolean" || typeof item.hasCoverage !== "boolean" ||
      (!item.hasCoverage && item.dailyStatus !== "not-requested")) return null;
  const { latest, holding } = item;
  if (!item.hasDaily) return latest === null && holding === null ? item : null;
  // When the newest quote is usable it must also be the holding mark.
  // Leave malformed histories to the full reader, which can select an earlier mark.
  if (!usable(latest, request) || !usable(holding, request) ||
      latest.tradingDate !== holding.tradingDate || latest.close !== holding.close) return null;
  return item;
}

function checkCancellation(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException("Market read cancelled", "AbortError");
}

function validRequests(items: MarketRequest[]) {
  return new Set(items.map(item => item.id)).size === items.length &&
    items.every(item => item.id.trim() && item.market.trim() && item.currency.trim() &&
      validDate(item.startDate) && validDate(item.endDate) && item.startDate <= item.endDate);
}

// A prepared batch replaces exactly one complete holding request. Unlike an
// ordinary response, a partial hit must not suppress even one normal read.
export function checkedHoldingQuotes(expected: MarketRequest[], items: MarketProjection[]) {
  if (!expected.length || expected.length > 8 || items.length !== expected.length || !validRequests(expected)) return;
  const values = new Map<string, MarketProjection>();
  for (const [index, request] of expected.entries()) {
    const quote = checked(items[index], request);
    if (!quote?.holding) return;
    values.set(request.id, quote);
  }
  return values;
}

export async function readMarketBatch(
  items: MarketRequest[],
  signal: AbortSignal,
): Promise<(MarketProjection | null)[]> {
  checkCancellation(signal);
  const fallback = Array<null>(items.length).fill(null);
  if (!items.length || items.length > 8) return fallback;
  try {
    const expected = items.map(({ id, market, currency, startDate, endDate }) =>
      ({ id, market, currency, startDate, endDate }));
    if (!validRequests(expected)) return fallback;
    const response = await fetch("/api/storage/library-market", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: expected }),
      cache: "no-store",
      signal,
    });
    checkCancellation(signal);
    if (!response.ok) return fallback;
    const data = await response.json() as { items?: unknown };
    const result = data?.items;
    checkCancellation(signal);
    if (!Array.isArray(result) || result.length !== expected.length) return fallback;
    return expected.map((request, index) => checked(result[index], request));
  } catch (error) {
    checkCancellation(signal);
    if (error instanceof Error && error.name === "AbortError") throw error;
    return fallback;
  }
}
