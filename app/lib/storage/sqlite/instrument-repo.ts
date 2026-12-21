import type { DatabaseSync } from "node:sqlite";

import { withSqliteTransaction } from "../../../../db/sqlite";
import { canonicalInstrumentId } from "../../instruments/display-name";
import {
  mergeExchange,
  validateExchange,
  validateLocalizedNameLookup,
  validateLocalizedInstrumentName,
  validateResolvedInstrument,
  type LocalizedInstrumentName,
  type ResolvedInstrument,
} from "../../instruments/metadata-contracts";
import type { TradeExecution } from "../../trades/types";
import type { StoredInstrument } from "../sqlite-contracts";
import { type Row, asRecord, assertJsonSafe, assertStringFields, json } from "./values";
import { mapExecutionInstrument, mapInstrumentRow } from "./row-mappers";

export function marketCurrency(market: string): string {
  if (market === "HK") return "HKD";
  if (market === "CN-SH" || market === "CN-SZ") return "CNY";
  return "USD";
}

function resolvedAtTimestamp(value: string | undefined): number | undefined {
  if (typeof value !== "string") return undefined;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

function newestByResolvedAt<T extends { resolvedAt: string }>(
  candidates: readonly (T | undefined)[],
): T | undefined {
  let newest: T | undefined;
  let newestTimestamp: number | undefined;
  for (const candidate of candidates) {
    if (!candidate) continue;
    const timestamp = resolvedAtTimestamp(candidate.resolvedAt);
    if (timestamp === undefined) continue;
    if (newest === undefined || newestTimestamp === undefined || timestamp >= newestTimestamp) {
      newest = candidate;
      newestTimestamp = timestamp;
    }
  }
  return newest;
}

function storedLocalizedName(value: unknown): LocalizedInstrumentName | undefined {
  try {
    return validateLocalizedInstrumentName(value);
  } catch {
    return undefined;
  }
}

function storedMetadata(value: unknown): ResolvedInstrument | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const candidate = value as Partial<ResolvedInstrument>;
  if (typeof candidate.market !== "string" || typeof candidate.symbol !== "string") return undefined;
  try {
    return validateResolvedInstrument(value, {
      market: candidate.market,
      symbol: candidate.symbol,
    });
  } catch {
    return undefined;
  }
}

function storedLookup(value: unknown): ResolvedInstrument["localizedNameLookup"] {
  try { return validateLocalizedNameLookup(value); } catch { return undefined; }
}

function storedExchange(value: unknown): ResolvedInstrument["exchange"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  try { return validateExchange((value as Record<string, unknown>).exchange); }
  catch { return undefined; }
}

export function validateInstrument(value: unknown): asserts value is StoredInstrument {
  const instrument = asRecord(value, "instrument");
  assertStringFields(
    instrument,
    ["id", "symbol", "name", "market", "currency"],
    "instrument",
  );
  if (instrument.localizedName !== undefined) {
    validateLocalizedInstrumentName(instrument.localizedName);
  }
  if (instrument.metadata !== undefined) {
    const metadata = asRecord(instrument.metadata, "instrument metadata");
    assertStringFields(metadata, ["market", "symbol", "name", "assetType", "source", "confidence", "resolvedAt"], "instrument metadata");
    if (metadata.market !== instrument.market || metadata.symbol !== instrument.symbol) {
      throw new Error("Invalid instrument metadata");
    }
    if (metadata.localizedName !== undefined) {
      validateLocalizedInstrumentName(metadata.localizedName);
    }
    validateExchange(metadata.exchange);
    assertJsonSafe(metadata, "instrument metadata");
  }
}

export class InstrumentRepo {
  constructor(private readonly database: DatabaseSync) {}

  getInstruments(): StoredInstrument[] {
    const rows = this.database
      .prepare("select id, symbol, name, market, currency, metadata_json, localized_name_json from instruments order by id")
      .all() as Row[];
    return rows.map(mapInstrumentRow);
  }

  getInstrumentMetadata(instrumentIds: readonly string[]): StoredInstrument[] {
    const uniqueIds = [...new Set(instrumentIds)];
    if (uniqueIds.length === 0) return [];
    const placeholders = uniqueIds.map(() => "?").join(", ");
    const rows = this.database
      .prepare(`select id, symbol, name, market, currency, metadata_json, localized_name_json from instruments where id in (${placeholders}) order by id`)
      .all(...uniqueIds) as Row[];
    return rows.map(mapInstrumentRow);
  }

  putInstrumentMetadata(record: ResolvedInstrument): void {
    const normalized = validateResolvedInstrument(record, {
      market: record.market,
      symbol: record.symbol,
    });
    const instrumentId = canonicalInstrumentId(normalized.symbol, normalized.market);
    withSqliteTransaction(this.database, () => {
      this.putInstrument({
        id: instrumentId,
        market: normalized.market,
        symbol: normalized.symbol,
        name: normalized.name,
        currency: marketCurrency(normalized.market),
        metadata: normalized,
      }, "metadata");
    });
  }

  /** The instrument projection used by execution reads, once per traded instrument. */
  getExecutionInstruments(): TradeExecution["instrument"][] {
    const rows = this.database.prepare(`
      select id, symbol, name, market, currency, metadata_json, localized_name_json
      from instruments i where exists (select 1 from executions e where e.instrument_id=i.id) order by i.id
    `).all() as Row[];
    return rows.map(mapExecutionInstrument);
  }

  private hasInstrument(id: string): boolean {
    return Boolean(this.database.prepare("select 1 from instruments where id = ?").get(id));
  }

  putInstrument(
    instrument: StoredInstrument,
    origin: "trades" | "metadata" | "execution" = "trades",
  ): void {
    validateInstrument(instrument);
    let { name, currency, metadata, localizedName } = instrument;
    if (metadata || localizedName) {
      const row = this.database
        .prepare("select id, symbol, name, market, currency, metadata_json, localized_name_json from instruments where id = ?")
        .get(instrument.id) as Row | undefined;
      const existing = row ? mapInstrumentRow(row) : undefined;
      const previous = existing?.metadata;
      const current = storedMetadata(previous);
      const keepCurrent = current && newestByResolvedAt([current, storedMetadata(metadata)]) === current;

      // A metadata refresh must not rename the original instrument from a trade.
      if (existing && (origin === "metadata" || keepCurrent)) {
        name = existing.name;
        currency = existing.currency;
      }

      // Each layer has its own clock. Both name projections must agree on readback.
      localizedName = newestByResolvedAt([
        storedLocalizedName(existing?.localizedName),
        storedLocalizedName(previous?.localizedName),
        storedLocalizedName(localizedName),
        storedLocalizedName(metadata?.localizedName),
      ]);
      const base = keepCurrent ? previous : metadata ?? previous;
      if (base) {
        const exchange = mergeExchange(storedExchange(previous), validateExchange(metadata?.exchange));
        const priorLookup = storedLookup(previous?.localizedNameLookup);
        const nextLookup = storedLookup(metadata?.localizedNameLookup);
        let lookup = priorLookup?.source === base.source ? priorLookup : undefined;
        if (nextLookup?.source === base.source && (!lookup || Date.parse(nextLookup.checkedAt) >= Date.parse(lookup.checkedAt))) {
          lookup = nextLookup;
        }
        metadata = { ...base, exchange, localizedName, localizedNameLookup: lookup };
        if (!exchange) delete metadata.exchange;
        if (!localizedName) delete metadata.localizedName;
        if (!lookup) delete metadata.localizedNameLookup;
      }
    }
    // A bare execution may create an instrument, but must not overwrite resolved
    // data saved earlier in this import. An explicit name-only update is valid.
    const referenceOnly = origin === "execution" && !metadata && !localizedName;
    this.database.prepare(`
      insert into instruments (id, symbol, name, market, currency, metadata_json, localized_name_json, updated_at)
      values (?, ?, ?, ?, ?, ?, ?, current_timestamp)
      on conflict(id) do update set
        symbol = excluded.symbol,
        name = excluded.name,
        market = excluded.market,
        currency = excluded.currency,
        metadata_json = coalesce(excluded.metadata_json, instruments.metadata_json),
        localized_name_json = coalesce(excluded.localized_name_json, instruments.localized_name_json),
        updated_at = excluded.updated_at
      where instruments.metadata_json is null or ? = 0
    `).run(
      instrument.id,
      instrument.symbol,
      name,
      instrument.market,
      currency,
      metadata ? json(metadata, "instrument metadata") : null,
      localizedName
        ? json(localizedName, "localized instrument name")
        : null,
      Number(referenceOnly),
    );
  }

  ensureInstrumentId(id: string): void {
    if (!this.hasInstrument(id)) throw new Error(`Unknown instrument: ${id}`);
  }
}
