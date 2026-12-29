import type {
  CoverageSegment,
  DailyCandleRecord,
  IntervalCoverageSegment,
  MarketCandleRecord,
} from "../../market/contracts";
import type { EpisodeReviewState } from "../review-storage";
import type {
  CoverageRecord,
  MigrationReport,
  ProviderSymbolRecord,
  StoredInstrument,
} from "../sqlite-contracts";
import type { TradeExecution } from "../../trades/types";
import {
  asRecord,
  asString,
  assertJsonSafe,
  assertStringFields,
  parseJson,
  type Row,
} from "./values";

export type IntervalCoverageRecord = IntervalCoverageSegment & {
  instrumentId: string;
  adjustmentMode?: "raw";
};

export type NormalizedIntervalCoverageRecord = IntervalCoverageRecord & {
  adjustmentMode: "raw";
};

export type AccountCorrection = {
  originalAccountId: string;
  canonicalAccountId: string;
  reason: string;
  [key: string]: unknown;
};

export type StoredExecutionEvidence = Record<string, unknown> & {
  accountCorrection?: AccountCorrection;
};

function validateAccountCorrection(value: unknown): AccountCorrection {
  const correction = asRecord(value, "account correction");
  assertStringFields(
    correction,
    ["originalAccountId", "canonicalAccountId", "reason"],
    "account correction",
  );
  const originalAccountId = correction.originalAccountId;
  const canonicalAccountId = correction.canonicalAccountId;
  const reason = correction.reason;
  if (
    typeof originalAccountId !== "string" ||
    typeof canonicalAccountId !== "string" ||
    typeof reason !== "string" ||
    !originalAccountId.trim() ||
    !canonicalAccountId.trim() ||
    !reason.trim() ||
    originalAccountId === canonicalAccountId
  ) {
    throw new Error("Invalid account correction");
  }
  assertJsonSafe(correction, "account correction");
  return correction as AccountCorrection;
}

export function migrationReport(row: Row): MigrationReport {
  const counts = parseJson<MigrationReport>(row.counts_json, "migration counts");
  return { ...counts, sourceFingerprint: asString(row.source_fingerprint, "migration fingerprint"), validationDigest: typeof row.validation_digest === "string" ? row.validation_digest : "" };
}

export function mapInstrumentRow(row: Row): StoredInstrument {
  const metadata = row.metadata_json
    ? parseJson<StoredInstrument["metadata"]>(row.metadata_json, "instrument metadata")
    : undefined;
  const localizedName = row.localized_name_json
    ? parseJson<StoredInstrument["localizedName"]>(row.localized_name_json, "localized instrument name")
    : metadata?.localizedName;
  return {
    id: asString(row.id, "instrument id"),
    symbol: asString(row.symbol, "symbol"),
    name: asString(row.name, "name"),
    market: asString(row.market, "market"),
    currency: asString(row.currency, "currency"),
    ...(localizedName ? { localizedName } : {}),
    ...(metadata ? { metadata } : {}),
  };
}

export function mapExecutionInstrument(row: Row): TradeExecution["instrument"] {
  const instrument = { ...mapInstrumentRow(row) };
  delete instrument.metadata;
  return instrument;
}

export function mapExecutionRow(row: Row): TradeExecution {
  return readExecutionRow(row);
}

export function readExecutionRow(
  row: Row,
  evidenceById?: Map<string, StoredExecutionEvidence>,
  instruments?: Map<string, TradeExecution["instrument"]>,
): TradeExecution {
  const evidence = row.evidence_json
    ? parseJson<StoredExecutionEvidence & { source: TradeExecution["source"]; accountLabel: string }>(
      row.evidence_json,
      "execution evidence",
    )
    : undefined;
  if (evidenceById && evidence !== undefined) {
    asRecord(evidence, "execution evidence");
    if (evidence.accountCorrection !== undefined &&
        validateAccountCorrection(evidence.accountCorrection).canonicalAccountId !== row.account) {
      throw new Error("Invalid stored account correction");
    }
    evidenceById.set(asString(row.id, "execution id"), evidence);
  }
  const source: TradeExecution["source"] = evidence?.source ?? {
    platform: "unknown",
    row: 0,
  };
  if (typeof row.trade_nature === "string" && source.tradeNature === undefined) {
    source.tradeNature = row.trade_nature as TradeExecution["source"]["tradeNature"];
  }
  if (typeof row.simulation_run_id === "string" && source.simulationRunId === undefined) {
    source.simulationRunId = row.simulation_run_id;
  }
  let instrument = instruments?.get(asString(row.instrument_id, "instrument id"));
  if (!instrument) {
    instrument = mapExecutionInstrument({
      id: row.instrument_id,
      symbol: row.symbol,
      name: row.name,
      market: row.market,
      currency: row.currency,
      metadata_json: row.metadata_json,
      localized_name_json: row.localized_name_json,
    });
    if (instruments) {
      if (instrument.localizedName) Object.freeze(instrument.localizedName);
      instruments.set(instrument.id, Object.freeze(instrument));
    }
  }
  return {
    id: asString(row.id, "execution id"),
    source,
    accountId: String(row.account ?? ""),
    accountLabel: evidence?.accountLabel ?? "",
    instrument,
    side: asString(row.side, "side") as TradeExecution["side"],
    executedAt: asString(row.executed_at, "executed at"),
    quantity: asString(row.quantity, "quantity"),
    price: asString(row.price, "price"),
    fee: typeof row.fee === "string" ? row.fee : "",
  };
}

export function mapReviewStateRow(row: Row): EpisodeReviewState {
  const cursor = parseJson<Omit<EpisodeReviewState, "version" | "episodeId" | "drawings">>(
    row.cursor_json,
    "review cursor",
  );
  return {
    version: 2,
    episodeId: asString(row.episode_id, "episode id"),
    ...cursor,
    drawings: parseJson<EpisodeReviewState["drawings"]>(row.drawings_json, "review drawings"),
  };
}

/** Matches the ordered SELECT list in MarketDataRepo.getDailyCandles. */
export function mapDailyCandleRow(row: readonly unknown[]): DailyCandleRecord {
  const [
    instrumentId, date, open, high, low, close, volume, currency,
    provider, providerSymbol, adjustmentMode, fetchedAt,
  ] = row;
  return {
    instrumentId: asString(instrumentId, "instrument id"),
    tradingDate: asString(date, "date"),
    open: asString(open, "open"),
    high: asString(high, "high"),
    low: asString(low, "low"),
    close: asString(close, "close"),
    volume: typeof volume === "string" ? volume : "",
    currency: asString(currency, "currency"),
    provider: asString(provider, "provider") as DailyCandleRecord["provider"],
    providerSymbol: asString(providerSymbol, "provider symbol"),
    adjustmentMode: asString(adjustmentMode, "adjustment mode") as "raw",
    fetchedAt: asString(fetchedAt, "fetched at"),
  };
}

export function mapMarketCandleRow(row: Row): MarketCandleRecord {
  return {
    instrumentId: asString(row.instrument_id, "instrument id"),
    interval: asString(row.interval, "interval") as MarketCandleRecord["interval"],
    timestamp: asString(row.timestamp, "timestamp"),
    ...(typeof row.knowledge_at === "string" ? { knowledgeAt: row.knowledge_at } : {}),
    open: asString(row.open, "open"),
    high: asString(row.high, "high"),
    low: asString(row.low, "low"),
    close: asString(row.close, "close"),
    volume: typeof row.volume === "string" ? row.volume : "",
    currency: asString(row.currency, "currency"),
    provider: asString(row.provider, "provider") as MarketCandleRecord["provider"],
    providerSymbol: asString(row.provider_symbol, "provider symbol"),
    adjustmentMode: asString(row.adjustment_mode, "adjustment mode") as "raw",
    fetchedAt: asString(row.fetched_at, "fetched at"),
  };
}

export function mapCoverageRow(row: Row): CoverageRecord {
  return {
    instrumentId: asString(row.instrument_id, "instrument id"),
    adjustmentMode: asString(row.adjustment_mode, "adjustment mode") as "raw",
    ...(typeof row.start_date === "string" ? { startDate: row.start_date } : {}),
    ...(typeof row.end_date === "string" ? { endDate: row.end_date } : {}),
    ...(typeof row.details_json === "string" ? { segments: parseJson<CoverageSegment[]>(row.details_json, "coverage") } : {}),
  };
}

export function mapIntervalCoverageRow(row: Row): NormalizedIntervalCoverageRecord[] {
  const instrumentId = asString(row.instrument_id, "instrument id");
  const adjustmentMode = asString(row.adjustment_mode, "adjustment mode") as "raw";
  const parsed = parseJson<unknown>(row.details_json, "interval coverage");
  const segments = Array.isArray(parsed) ? parsed : [parsed];
  return segments.map((segment) => ({
    ...segment as IntervalCoverageSegment,
    instrumentId,
    adjustmentMode,
  }));
}

export function mapProviderSymbolRow(row: Row): ProviderSymbolRecord {
  return {
    instrumentId: asString(row.instrument_id, "instrument id"),
    provider: asString(row.provider, "provider"),
    providerSymbol: asString(row.provider_symbol, "provider symbol"),
    ...(row.metadata_json
      ? { metadata: parseJson<Record<string, unknown>>(row.metadata_json, "provider metadata") }
      : {}),
  };
}
