import type { DatabaseSync } from "node:sqlite";

import { putMarketBadge } from "../live-market-badges";
import { noEligibleHours, type MarketDataJob } from "../market-data-jobs";
import { isArchivedGap } from "../../market/archived-gap";
import type {
  CoverageSegment,
  DailyCandleRecord,
  IntervalCoverageSegment,
  MarketCandleRecord,
  NativeMarketInterval,
} from "../../market/contracts";
import { withSqliteTransaction } from "../../../../db/sqlite";
import type {
  CoverageRecord,
  ProviderSymbolRecord,
} from "../sqlite-contracts";
import {
  type Row,
  asRecord,
  assertJsonSafe,
  assertOptionalStringFields,
  assertStringFields,
  json,
  parseJson,
} from "./values";
import {
  type IntervalCoverageRecord,
  type NormalizedIntervalCoverageRecord,
  mapDailyCandleRow,
  mapIntervalCoverageRow,
  mapMarketCandleRow,
  mapCoverageRow,
  mapProviderSymbolRow,
} from "./row-mappers";
import type { InstrumentRepo } from "./instrument-repo";

type IntervalCoverageInput = IntervalCoverageSegment & {
  instrumentId?: string;
  adjustmentMode?: "raw";
};

export type MarketDataCommitInput = {
  instrumentId: string;
  candles: DailyCandleRecord[];
  coverage: CoverageSegment[];
  providerSymbol?: { provider: string; symbol: string };
};
export type IntervalMarketDataCommitInput = {
  instrumentId: string;
  interval: "15m" | "1h" | "1D";
  candles: MarketCandleRecord[];
  coverage: IntervalCoverageSegment[];
  providerSymbol?: { provider: string; symbol: string };
};

const MARKET_DATA_STATUSES = new Set([
  "not-requested", "syncing", "complete", "latest-available", "partial", "stale",
  "source-rate-limited", "source-forbidden", "source-unavailable",
  "invalid-response", "storage-error", "needs-provider", "ready", "error",
]);
const COVERAGE_STATUSES = new Set([
  "not-requested", "syncing", "complete", "latest-available", "partial", "stale",
  "source-rate-limited", "source-forbidden", "source-unavailable",
  "invalid-response", "storage-error",
]);

function isStoredMarketDataErrorDetail(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const error = value as { code?: unknown; message?: unknown };
  return typeof error.code === "string" &&
    error.code.length > 0 &&
    typeof error.message === "string" &&
    error.message.length > 0;
}

function validateJobInterval(value: unknown): void {
  const interval = asRecord(value, "market data job");
  if (
    interval.interval !== "15m" &&
    interval.interval !== "1h" &&
    interval.interval !== "1D"
  ) {
    throw new Error("Invalid market data job");
  }
  if (typeof interval.status !== "string" || !MARKET_DATA_STATUSES.has(interval.status)) {
    throw new Error("Invalid market data job");
  }
  assertOptionalStringFields(
    interval,
    ["message", "coverageStart", "coverageEnd"],
    "market data job",
  );
  if (interval.archive !== undefined && !isArchivedGap(interval.archive)) throw new Error("Invalid market data job");
  if (interval.reason !== undefined && !noEligibleHours(interval)) throw new Error("Invalid market data job");
  if (interval.error !== undefined && !isStoredMarketDataErrorDetail(interval.error)) {
    throw new Error("Invalid market data job");
  }
}

export function validateJob(value: unknown): asserts value is MarketDataJob {
  const job = asRecord(value, "market data job");
  assertStringFields(
    job,
    ["instrumentId", "symbol", "market", "requestedAt", "status"],
    "market data job",
  );
  if (!MARKET_DATA_STATUSES.has(job.status as string) || !Array.isArray(job.intervals)) {
    throw new Error("Invalid market data job");
  }
  if (job.error !== undefined && !isStoredMarketDataErrorDetail(job.error)) {
    throw new Error("Invalid market data job");
  }
  job.intervals.forEach(validateJobInterval);
}

export function validateDailyCandle(value: unknown): asserts value is DailyCandleRecord {
  assertStringFields(
    asRecord(value, "daily candle"),
    [
      "instrumentId", "tradingDate", "open", "high", "low", "close", "volume",
      "currency", "provider", "providerSymbol", "adjustmentMode", "fetchedAt",
    ],
    "daily candle",
  );
}

export function validateMarketCandle(value: unknown): asserts value is MarketCandleRecord {
  assertStringFields(
    asRecord(value, "market candle"),
    [
      "instrumentId", "interval", "timestamp", "open", "high", "low", "close",
      "volume", "currency", "provider", "providerSymbol", "adjustmentMode", "fetchedAt",
    ],
    "market candle",
  );
}

export function validateCoverage(value: unknown): asserts value is CoverageRecord {
  const coverage = asRecord(value, "coverage");
  if (typeof coverage.instrumentId !== "string" || coverage.adjustmentMode !== "raw") {
    throw new Error("Invalid coverage");
  }
  assertOptionalStringFields(coverage, ["startDate", "endDate"], "coverage");
  if (coverage.segments !== undefined) {
    if (!Array.isArray(coverage.segments)) throw new Error("Invalid coverage");
    for (const segment of coverage.segments) {
      const item = asRecord(segment, "coverage segment");
      if (
        typeof item.startDate !== "string"
        || typeof item.endDate !== "string"
        || typeof item.status !== "string"
        || !COVERAGE_STATUSES.has(item.status)
        || !Array.isArray(item.missingTradingDates)
        || item.missingTradingDates.some((date) => typeof date !== "string")
      ) throw new Error("Invalid coverage");
      assertOptionalStringFields(item, ["actualEndDate", "provider", "fetchedAt", "reason"], "coverage segment");
    }
    assertJsonSafe(coverage.segments, "coverage");
  }
}

export function normalizeIntervalCoverage(value: IntervalCoverageRecord): NormalizedIntervalCoverageRecord {
  return { ...value, adjustmentMode: value.adjustmentMode ?? "raw" };
}

function intervalCoverageKey(value: IntervalCoverageSegment) {
  return JSON.stringify({
    interval: value.interval,
    requestedStart: value.requestedStart,
    requestedEnd: value.requestedEnd,
    actualStart: value.actualStart,
    actualEnd: value.actualEnd,
    status: value.status,
    provider: value.provider,
    fetchedAt: value.fetchedAt,
    reason: value.reason,
  });
}

export function validateIntervalCoverage(value: unknown): asserts value is IntervalCoverageRecord {
  const coverage = asRecord(value, "interval coverage");
  if (
    typeof coverage.instrumentId !== "string"
    || !["15m", "1h", "1D"].includes(coverage.interval as string)
    || typeof coverage.requestedStart !== "string"
    || typeof coverage.requestedEnd !== "string"
    || typeof coverage.status !== "string"
    || !COVERAGE_STATUSES.has(coverage.status)
    || (coverage.adjustmentMode !== undefined && coverage.adjustmentMode !== "raw")
  ) {
    throw new Error("Invalid interval coverage");
  }
  assertOptionalStringFields(
    coverage,
    ["actualStart", "actualEnd", "provider", "fetchedAt", "reason"],
    "interval coverage",
  );
}

export function validateProviderSymbol(value: unknown): asserts value is ProviderSymbolRecord {
  const providerSymbol = asRecord(value, "provider symbol");
  assertStringFields(
    providerSymbol,
    ["instrumentId", "provider", "providerSymbol"],
    "provider symbol",
  );
  if (
    providerSymbol.metadata !== undefined
    && (!providerSymbol.metadata
      || typeof providerSymbol.metadata !== "object"
      || Array.isArray(providerSymbol.metadata))
  ) {
    throw new Error("Invalid provider symbol");
  }
  if (providerSymbol.metadata !== undefined) {
    assertJsonSafe(providerSymbol.metadata, "provider metadata");
  }
}

export class MarketDataRepo {
  constructor(private readonly database: DatabaseSync, private readonly instruments: InstrumentRepo) {}

  getMarketDataJobs(): MarketDataJob[] { return (this.database.prepare("select progress_json from market_data_jobs order by id").all() as Row[]).map((row) => parseJson<MarketDataJob>(row.progress_json, "market data job")); }
  getDailyCandles(instrumentId?: string, start?: string, end?: string): DailyCandleRecord[] {
    const clauses = [instrumentId ? "instrument_id = ?" : "", start ? "date >= ?" : "", end ? "date <= ?" : ""].filter(Boolean);
    const where = clauses.length ? `where ${clauses.join(" and ")}` : "";
    const statement = this.database.prepare(`select
      instrument_id, date, open, high, low, close, volume, currency,
      provider, provider_symbol, adjustment_mode, fetched_at
      from daily_candles ${where} order by instrument_id, date`);
    statement.setReturnArrays(true);
    const rows = statement.all(
      ...[instrumentId, start, end].filter((value): value is string => Boolean(value)),
    ) as unknown as unknown[][];
    return rows.map(mapDailyCandleRow);
  }

  getMarketCandles(
    instrumentId?: string,
    interval?: MarketCandleRecord["interval"],
    start?: string,
    end?: string,
  ): MarketCandleRecord[] {
    const clauses = [
      instrumentId ? "instrument_id = ?" : "",
      interval ? "interval = ?" : "",
      start ? "timestamp >= ?" : "",
      end ? "timestamp <= ?" : "",
    ].filter(Boolean);
    const values = [instrumentId, interval, start, end].filter((value): value is string => Boolean(value));
    const where = clauses.length ? `where ${clauses.join(" and ")}` : "";
    const rows = this.database
      .prepare(`select * from market_candles ${where} order by instrument_id, interval, timestamp`)
      .all(...values) as Row[];
    return rows.map(mapMarketCandleRow);
  }

  getCoverage(): CoverageRecord[] {
    const rows = this.database
      .prepare("select instrument_id, adjustment_mode, start_date, end_date, details_json from coverage order by instrument_id")
      .all() as Row[];
    return rows.map(mapCoverageRow);
  }

  getCoverageSegments(instrumentId: string): CoverageSegment[] {
    const row = this.database.prepare("select details_json, start_date, end_date from coverage where instrument_id = ? and adjustment_mode = 'raw'").get(instrumentId) as Row | undefined;
    if (!row) return [];
    if (row.details_json) return parseJson<CoverageSegment[]>(row.details_json, "coverage");
    return typeof row.start_date === "string" && typeof row.end_date === "string" ? [{ startDate: row.start_date, endDate: row.end_date, status: "complete", missingTradingDates: [] }] : [];
  }

  getCandles(instrumentId: string, interval: NativeMarketInterval, start: string, end: string): MarketCandleRecord[] {
    const generic = this.getMarketCandles(instrumentId, interval, start, end);
    if (interval !== "1D") return generic;
    const byTimestamp = new Map(generic.map((candle) => [candle.timestamp, candle]));
    for (const candle of this.getDailyCandles(instrumentId, start.slice(0, 10), end.slice(0, 10))) {
      const timestamp = `${candle.tradingDate}T00:00:00.000Z`;
      if (timestamp >= start && timestamp <= end && !byTimestamp.has(timestamp)) byTimestamp.set(timestamp, { ...candle, interval: "1D", timestamp });
    }
    return [...byTimestamp.values()].sort((left, right) => left.timestamp.localeCompare(right.timestamp));
  }

  getIntervalCoverage(instrumentId?: string, interval?: MarketCandleRecord["interval"]): NormalizedIntervalCoverageRecord[] {
    const clauses = [instrumentId !== undefined ? "instrument_id = ?" : "", interval !== undefined ? "interval = ?" : ""].filter(Boolean);
    const values = [instrumentId, interval].filter((value): value is string => value !== undefined);
    const where = clauses.length ? `where ${clauses.join(" and ")}` : "";
    const rows = this.database
      .prepare(`select * from interval_coverage ${where} order by instrument_id, interval`)
      .all(...values) as Row[];
    return rows.flatMap(mapIntervalCoverageRow);
  }

  getProviderSymbols(): ProviderSymbolRecord[] {
    const rows = this.database
      .prepare("select * from provider_symbols order by instrument_id, provider")
      .all() as Row[];
    return rows.map(mapProviderSymbolRow);
  }

  getProviderSymbol(instrumentId: string, provider: string): string | undefined {
    const row = this.database.prepare(
      "select provider_symbol from provider_symbols where instrument_id = ? and provider = ?",
    ).get(instrumentId, provider) as Row | undefined;
    return typeof row?.provider_symbol === "string" ? row.provider_symbol : undefined;
  }

  commitMarketData(result: MarketDataCommitInput): void {
    if (!result || typeof result.instrumentId !== "string" || !Array.isArray(result.candles) || !Array.isArray(result.coverage) || (result.providerSymbol !== undefined && (typeof result.providerSymbol.provider !== "string" || typeof result.providerSymbol.symbol !== "string"))) throw new Error("Invalid market data");
    result.candles.forEach((candle) => { validateDailyCandle(candle); if (candle.instrumentId !== result.instrumentId) throw new Error("Invalid market data"); });
    result.coverage.forEach((segment) => { if (!segment || typeof segment.startDate !== "string" || typeof segment.endDate !== "string" || !COVERAGE_STATUSES.has(segment.status) || !Array.isArray(segment.missingTradingDates) || segment.missingTradingDates.some((date) => typeof date !== "string")) throw new Error("Invalid coverage"); });
    withSqliteTransaction(this.database, () => {
      result.candles.forEach((candle) => this.putDailyCandle(candle));
      this.putCoverageSegments(result.instrumentId, result.coverage);
      if (result.providerSymbol) this.putProviderSymbol({ instrumentId: result.instrumentId, provider: result.providerSymbol.provider, providerSymbol: result.providerSymbol.symbol }, { skipConflictingAlias: true });
    });
  }

  commitIntervalMarketData(result: IntervalMarketDataCommitInput): void {
    if (!result || typeof result.instrumentId !== "string" || !["15m", "1h", "1D"].includes(result.interval) || !Array.isArray(result.candles) || !Array.isArray(result.coverage)) throw new Error("Invalid market data");
    result.candles.forEach((candle) => { validateMarketCandle(candle); if (candle.instrumentId !== result.instrumentId || candle.interval !== result.interval) throw new Error("Invalid market data"); }); result.coverage.forEach((coverage) => { if (coverage.interval !== result.interval) throw new Error("Invalid market data"); validateIntervalCoverage({ ...coverage, instrumentId: result.instrumentId }); });
    withSqliteTransaction(this.database, () => { result.candles.forEach((candle) => this.putMarketCandle(candle)); this.putIntervalCoverageSegments(result.instrumentId, result.interval, result.coverage); if (result.providerSymbol) this.putProviderSymbol({ instrumentId: result.instrumentId, provider: result.providerSymbol.provider, providerSymbol: result.providerSymbol.symbol }, { skipConflictingAlias: true }); });
  }

  putMarketData(input: { dailyCandles?: DailyCandleRecord[]; marketCandles?: MarketCandleRecord[]; coverage?: CoverageRecord[]; intervalCoverage?: IntervalCoverageRecord[]; providerSymbols?: ProviderSymbolRecord[] }): void {
    if (!input || typeof input !== "object") throw new Error("Invalid market data");
    input.dailyCandles?.forEach(validateDailyCandle);
    input.marketCandles?.forEach(validateMarketCandle);
    input.coverage?.forEach(validateCoverage);
    input.intervalCoverage?.forEach(validateIntervalCoverage);
    input.providerSymbols?.forEach(validateProviderSymbol);
    withSqliteTransaction(this.database, () => {
      for (const candle of input.dailyCandles ?? []) this.putDailyCandle(candle);
      for (const candle of input.marketCandles ?? []) this.putMarketCandle(candle);
      for (const entry of input.coverage ?? []) this.putCoverage(entry);
      for (const entry of input.intervalCoverage ?? []) this.putIntervalCoverage(entry);
      for (const entry of input.providerSymbols ?? []) this.putProviderSymbol(entry);
    });
  }

  putMarketDataJob(job: MarketDataJob): void {
    validateJob(job);
    withSqliteTransaction(this.database, () => this.putMarketDataJobRecord(job));
  }

  putMarketDataJobRecord(job: MarketDataJob): void {
    validateJob(job);
    this.instruments.ensureInstrumentId(job.instrumentId);
    const progress = json(job, "market data job");
    this.database.prepare(`
      insert into market_data_jobs (id, instrument_id, provider, status, progress_json, error_json)
      values (?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        status = excluded.status,
        progress_json = excluded.progress_json,
        error_json = excluded.error_json,
        updated_at = current_timestamp
    `).run(
      job.instrumentId,
      job.instrumentId,
      "browser",
      job.status,
      progress,
      job.error ? json(job.error, "market data job error") : null,
    );
    putMarketBadge(this.database, job.instrumentId, progress);
  }

  putDailyCandle(candle: DailyCandleRecord): void {
    validateDailyCandle(candle);
    this.instruments.ensureInstrumentId(candle.instrumentId);
    this.database.prepare(`
      insert into daily_candles (
        instrument_id, date, adjustment_mode, open, high, low, close,
        volume, provider, provider_symbol, currency, fetched_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(instrument_id, date, adjustment_mode) do update set
        open = excluded.open,
        high = excluded.high,
        low = excluded.low,
        close = excluded.close,
        volume = excluded.volume,
        provider = excluded.provider,
        provider_symbol = excluded.provider_symbol,
        currency = excluded.currency,
        fetched_at = excluded.fetched_at
    `).run(
      candle.instrumentId,
      candle.tradingDate,
      candle.adjustmentMode,
      candle.open,
      candle.high,
      candle.low,
      candle.close,
      candle.volume,
      candle.provider,
      candle.providerSymbol,
      candle.currency,
      candle.fetchedAt,
    );
  }

  putMarketCandle(candle: MarketCandleRecord): void {
    validateMarketCandle(candle);
    this.instruments.ensureInstrumentId(candle.instrumentId);
    this.database.prepare(`
      insert into market_candles (
        instrument_id, interval, timestamp, adjustment_mode, open, high, low, close,
        volume, provider, provider_symbol, currency, fetched_at, knowledge_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(instrument_id, interval, timestamp, adjustment_mode) do update set
        open = excluded.open,
        high = excluded.high,
        low = excluded.low,
        close = excluded.close,
        volume = excluded.volume,
        provider = excluded.provider,
        provider_symbol = excluded.provider_symbol,
        currency = excluded.currency,
        fetched_at = excluded.fetched_at,
        knowledge_at = excluded.knowledge_at
    `).run(
      candle.instrumentId,
      candle.interval,
      candle.timestamp,
      candle.adjustmentMode,
      candle.open,
      candle.high,
      candle.low,
      candle.close,
      candle.volume,
      candle.provider,
      candle.providerSymbol,
      candle.currency,
      candle.fetchedAt,
      candle.knowledgeAt ?? null,
    );
  }

  putCoverage(coverage: CoverageRecord): void {
    validateCoverage(coverage);
    this.instruments.ensureInstrumentId(coverage.instrumentId);
    this.database.prepare(`
      insert into coverage (instrument_id, adjustment_mode, start_date, end_date, details_json, updated_at)
      values (?, ?, ?, ?, ?, current_timestamp)
      on conflict(instrument_id, adjustment_mode) do update set
        start_date = excluded.start_date,
        end_date = excluded.end_date,
        details_json = excluded.details_json,
        updated_at = excluded.updated_at
    `).run(
      coverage.instrumentId,
      coverage.adjustmentMode,
      coverage.startDate ?? null,
      coverage.endDate ?? null,
      coverage.segments ? json(coverage.segments, "coverage") : null,
    );
  }

  private putCoverageSegments(instrumentId: string, segments: CoverageSegment[]): void {
    this.instruments.ensureInstrumentId(instrumentId);
    const startDate = segments.at(0)?.startDate ?? null;
    const endDate = segments.at(-1)?.endDate ?? null;
    this.database.prepare("insert into coverage (instrument_id, adjustment_mode, start_date, end_date, details_json, updated_at) values (?, 'raw', ?, ?, ?, current_timestamp) on conflict(instrument_id, adjustment_mode) do update set start_date = excluded.start_date, end_date = excluded.end_date, details_json = excluded.details_json, updated_at = excluded.updated_at").run(instrumentId, startDate, endDate, json(segments, "coverage"));
  }

  putIntervalCoverage(coverage: IntervalCoverageRecord): void {
    validateIntervalCoverage(coverage);
    const normalized = normalizeIntervalCoverage(coverage);
    const existing = this.getIntervalCoverage().filter(
      (item) =>
        item.instrumentId === normalized.instrumentId
        && item.interval === normalized.interval
        && item.adjustmentMode === normalized.adjustmentMode,
    );
    const segments = [...existing, normalized].filter(
      (item, index, items) =>
        items.findIndex((candidate) => intervalCoverageKey(candidate) === intervalCoverageKey(item)) === index,
    );
    this.putIntervalCoverageSegments(normalized.instrumentId, normalized.interval, segments);
  }

  private putIntervalCoverageSegments(
    instrumentId: string,
    interval: IntervalCoverageSegment["interval"],
    coverage: IntervalCoverageInput[],
  ): void {
    this.instruments.ensureInstrumentId(instrumentId);
    const normalized = coverage.map((item) => normalizeIntervalCoverage({ ...item, instrumentId, interval }));
    const starts = normalized.map((item) => item.actualStart ?? item.requestedStart).sort();
    const ends = normalized.map((item) => item.actualEnd ?? item.requestedEnd).sort();
    this.database.prepare(`
      insert into interval_coverage (
        instrument_id, interval, adjustment_mode, start_timestamp,
        end_timestamp, details_json, updated_at
      ) values (?, ?, ?, ?, ?, ?, current_timestamp)
      on conflict(instrument_id, interval, adjustment_mode) do update set
        start_timestamp = excluded.start_timestamp,
        end_timestamp = excluded.end_timestamp,
        details_json = excluded.details_json,
        updated_at = excluded.updated_at
    `).run(
      instrumentId,
      interval,
      "raw",
      starts[0] ?? null,
      ends.at(-1) ?? null,
      json(normalized, "interval coverage"),
    );
  }

  putProviderSymbol(
    record: ProviderSymbolRecord,
    options: { skipConflictingAlias?: boolean } = {},
  ): void {
    validateProviderSymbol(record);
    this.instruments.ensureInstrumentId(record.instrumentId);
    // Provider symbols are an optional lookup cache. The market-data commit
    // methods may keep the first mapping when a historical instrument shares
    // an alias with its renamed successor (for example FB and META), while
    // migration and explicit browser-state writes remain strict by default.
    if (options.skipConflictingAlias) {
      const conflicting = this.database.prepare(
        `select instrument_id from provider_symbols
         where provider = ? and provider_symbol = ? and instrument_id <> ?
         limit 1`,
      ).get(record.provider, record.providerSymbol, record.instrumentId) as Row | undefined;
      if (conflicting) return;
    }
    this.database.prepare(`
      insert into provider_symbols (
        instrument_id, provider, provider_symbol, metadata_json, updated_at
      ) values (?, ?, ?, ?, current_timestamp)
      on conflict(instrument_id, provider) do update set
        provider_symbol = excluded.provider_symbol,
        metadata_json = excluded.metadata_json,
        updated_at = excluded.updated_at
    `).run(
      record.instrumentId,
      record.provider,
      record.providerSymbol,
      record.metadata ? json(record.metadata, "provider metadata") : null,
    );
  }
}
