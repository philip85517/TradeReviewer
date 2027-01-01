import { openSqliteDatabase } from "../../../../db/sqlite";
import type { CoverageSegment, DailyCandleRecord, IntervalCoverageSegment, MarketCandleRecord } from "../../../lib/market/contracts";
import type { MarketDataJob } from "../../../lib/storage/market-data-jobs";
import { getSqliteStore } from "../../../lib/storage/sqlite-store";
import { assertSameOriginMutation, readBoundedJson, readSameOriginJson, apiErrorResponse, mapLegacyDomainError } from "../../../lib/http";

export const runtime = "nodejs";
const intervals = new Set(["15m", "1h", "1D"]);
const coverageStatuses = new Set(["not-requested", "syncing", "complete", "latest-available", "partial", "stale", "source-rate-limited", "source-forbidden", "source-unavailable", "invalid-response", "storage-error"]);
const LARGE_MARKET_DATA_JOB_BODY_LIMIT = 1024 * 1024;
function response(body: unknown, status = 200) { return Response.json(body, { status, headers: { "Cache-Control": "no-store" } }); }
function invalid() { return response({ error: { code: "invalid-request", message: "invalid request" } }, 400); }
function validId(value: string | null) { return Boolean(value?.trim()); }
function validDay(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
function record(value: unknown): Record<string, unknown> | undefined { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined; }
function providerSymbol(value: unknown): { provider: string; symbol: string } | undefined { const item = record(value); return item && typeof item.provider === "string" && typeof item.symbol === "string" ? { provider: item.provider, symbol: item.symbol } : undefined; }
function validCoverage(value: unknown): value is CoverageSegment { const item = record(value); return Boolean(item && typeof item.startDate === "string" && typeof item.endDate === "string" && typeof item.status === "string" && coverageStatuses.has(item.status) && Array.isArray(item.missingTradingDates) && item.missingTradingDates.every((date) => typeof date === "string")); }
function parseDailyCommit(value: unknown) { const item = record(value); if (!item || typeof item.instrumentId !== "string" || !Array.isArray(item.candles) || !Array.isArray(item.coverage)) return undefined; const symbol = item.providerSymbol === undefined ? undefined : providerSymbol(item.providerSymbol); if ((item.providerSymbol !== undefined && !symbol) || !item.coverage.every(validCoverage) || !item.candles.every((candle) => { const c = record(candle); return c && c.instrumentId === item.instrumentId && typeof c.tradingDate === "string" && typeof c.open === "string" && typeof c.high === "string" && typeof c.low === "string" && typeof c.close === "string" && typeof c.volume === "string" && typeof c.currency === "string" && typeof c.provider === "string" && typeof c.providerSymbol === "string" && c.adjustmentMode === "raw" && typeof c.fetchedAt === "string"; })) return undefined; return { instrumentId: item.instrumentId, candles: item.candles as DailyCandleRecord[], coverage: item.coverage as CoverageSegment[], ...(symbol ? { providerSymbol: symbol } : {}) }; }
function parseIntervalCommit(value: unknown) { const item = record(value); if (!item || typeof item.instrumentId !== "string" || (item.interval !== "15m" && item.interval !== "1h" && item.interval !== "1D") || !Array.isArray(item.candles) || !Array.isArray(item.coverage)) return undefined; const interval = item.interval as "15m" | "1h" | "1D"; const symbol = item.providerSymbol === undefined ? undefined : providerSymbol(item.providerSymbol); if (item.providerSymbol !== undefined && !symbol) return undefined; if (!item.coverage.every((coverage) => { const c = record(coverage); return c && c.interval === interval && typeof c.requestedStart === "string" && typeof c.requestedEnd === "string" && typeof c.status === "string" && coverageStatuses.has(c.status); }) || !item.candles.every((candle) => { const c = record(candle); return c && c.instrumentId === item.instrumentId && c.interval === interval && typeof c.timestamp === "string" && typeof c.open === "string" && typeof c.high === "string" && typeof c.low === "string" && typeof c.close === "string" && typeof c.volume === "string" && typeof c.currency === "string" && typeof c.provider === "string" && typeof c.providerSymbol === "string" && c.adjustmentMode === "raw" && typeof c.fetchedAt === "string"; })) return undefined; return { instrumentId: item.instrumentId, interval, candles: item.candles as MarketCandleRecord[], coverage: item.coverage as IntervalCoverageSegment[], ...(symbol ? { providerSymbol: symbol } : {}) }; }
function parseJob(value: unknown): MarketDataJob | undefined { const item = record(value); return item && typeof item.instrumentId === "string" && typeof item.symbol === "string" && typeof item.market === "string" && typeof item.requestedAt === "string" && typeof item.status === "string" && Array.isArray(item.intervals) ? item as MarketDataJob : undefined; }
type DailyBatchItem = { id: string; startDate: string; endDate: string };
function parseDailyBatch(value: unknown): DailyBatchItem[] | undefined {
  const body = record(value);
  if (!body || !Array.isArray(body.items) || body.items.length < 1 || body.items.length > 8) return;
  const seen = new Set<string>();
  const items: DailyBatchItem[] = [];
  for (const candidate of body.items) {
    const item = record(candidate);
    if (!item || typeof item.id !== "string" || !item.id.trim() || seen.has(item.id) ||
        !validDay(item.startDate) || !validDay(item.endDate) || item.startDate > item.endDate) return;
    seen.add(item.id);
    items.push({ id: item.id, startDate: item.startDate, endDate: item.endDate });
  }
  return items;
}
export async function GET(request: Request) {
  const url = new URL(request.url);
  const instrumentId = url.searchParams.get("instrumentId");
  const provider = url.searchParams.get("provider");
  const interval = url.searchParams.get("interval");
  const start = url.searchParams.get("start") ?? undefined;
  const end = url.searchParams.get("end") ?? undefined;
  const dailyOnly = url.searchParams.get("dailyOnly");
  if (!validId(instrumentId) || (start && end && start > end)) return invalid();
  try {
    const store = getSqliteStore(openSqliteDatabase());
    if (!store.getInstrumentMetadata([instrumentId!]).some((item) => item.id === instrumentId)) {
      return response({ error: { code: "not-found", message: "not found" } }, 404);
    }
    if (provider !== null) {
      if (!provider.trim() || interval || start || end || dailyOnly) return invalid();
      return response({ providerSymbol: store.getProviderSymbol(instrumentId!, provider) ?? null });
    }
    if (!interval || !intervals.has(interval) || (dailyOnly !== null && dailyOnly !== "true")) return invalid();
    const from = start ?? "0000-01-01T00:00:00.000Z";
    const to = end ?? "9999-12-31T23:59:59.999Z";
    const intervalCoverage = store.getIntervalCoverage(instrumentId!, interval as MarketCandleRecord["interval"]);
    if (dailyOnly === "true") {
      if (interval !== "1D") return invalid();
      return response({
        dailyCandles: store.getDailyCandles(instrumentId!, from.slice(0, 10), to.slice(0, 10)),
        intervalCoverage,
        coverage: store.getCoverageSegments(instrumentId!),
      });
    }
    return response({
      candles: store.getCandles(instrumentId!, interval as MarketCandleRecord["interval"], from, to),
      intervalCoverage,
      ...(interval === "1D" ? { coverage: store.getCoverageSegments(instrumentId!) } : {}),
    });
  } catch (caught) {
    if (caught instanceof Error && caught.message.startsWith("Unknown instrument:")) {
      return response({ error: { code: "not-found", message: "not found" } }, 404);
    }
    return response({ error: { code: "storage-unavailable", message: "storage unavailable" } }, 503);
  }
}
export async function POST(request: Request) {
  let value: unknown;
  try { value = await readSameOriginJson(request); } catch (error) { return apiErrorResponse(error); }
  const items = parseDailyBatch(value);
  if (!items) return invalid();
  try {
    const store = getSqliteStore(openSqliteDatabase());
    const results = items.flatMap(item => {
      try {
        if (!store.getInstrumentMetadata([item.id]).some(instrument => instrument.id === item.id)) return [];
        store.getIntervalCoverage(item.id, "1D");
        return [{
          ...item,
          candles: store.getDailyCandles(item.id, item.startDate, item.endDate),
          coverage: store.getCoverageSegments(item.id),
        }];
      } catch { return []; }
    });
    return response({ items: results });
  } catch (caught) {
    if (caught instanceof Error && caught.message.startsWith("Unknown instrument:")) return response({ items: [] });
    return response({ error: { code: "storage-unavailable", message: "storage unavailable" } }, 503);
  }
}
export async function PUT(request: Request) {
  const markers = new URL(request.url).searchParams.getAll("kind");
  const largeJobMarker = markers.length === 1 && markers[0] === "job";
  if (markers.length > 0 && !largeJobMarker) return invalid();
  let value: unknown;
  try {
    if (largeJobMarker) {
      assertSameOriginMutation(request);
      value = await readBoundedJson(request, LARGE_MARKET_DATA_JOB_BODY_LIMIT);
    } else {
      value = await readSameOriginJson(request);
    }
  } catch (error) { return apiErrorResponse(error); }
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid(); const body = value as Record<string, unknown>;
  if (largeJobMarker && body.kind !== "job") return invalid();
  if (body.kind === "daily") { const result = parseDailyCommit(body.result); if (!result) return invalid(); try { getSqliteStore(openSqliteDatabase()).commitMarketData(result); return response({ ok: true }); } catch (caught) { const mapped = mapLegacyDomainError(caught); if (mapped?.code === "not-found") return response({ error: { code: "not-found", message: "not found" } }, 404); if (mapped?.code === "invalid-request") return invalid(); return response({ error: { code: "storage-unavailable", message: "storage unavailable" } }, 503); } }
  if (body.kind === "interval") { const result = parseIntervalCommit(body.result); if (!result) return invalid(); try { getSqliteStore(openSqliteDatabase()).commitIntervalMarketData(result); return response({ ok: true }); } catch (caught) { const mapped = mapLegacyDomainError(caught); if (mapped?.code === "not-found") return response({ error: { code: "not-found", message: "not found" } }, 404); if (mapped?.code === "invalid-request") return invalid(); return response({ error: { code: "storage-unavailable", message: "storage unavailable" } }, 503); } }
  if (body.kind === "job") { const job = parseJob(body.job); if (!job) return invalid(); try { getSqliteStore(openSqliteDatabase()).putMarketDataJob(job); return response(job); } catch (caught) { const mapped = mapLegacyDomainError(caught); if (mapped?.code === "not-found") return response({ error: { code: "not-found", message: "not found" } }, 404); if (mapped?.code === "invalid-request") return invalid(); return response({ error: { code: "storage-unavailable", message: "storage unavailable" } }, 503); } }
  return invalid();
}
