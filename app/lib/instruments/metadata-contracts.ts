import {
  canonicalInstrumentId,
  canonicalInstrumentSymbol,
} from "./display-name";

export type InstrumentLookup = {
  market: "US" | "HK" | "CN-SH" | "CN-SZ";
  symbol: string;
};

export type LocalizedInstrumentName = {
  name: string;
  locale: "zh-CN";
  source: string;
  resolvedAt: string;
};

export type InstrumentAssetType = "stock" | "etf";
export type InstrumentMetadataSource =
  | "statement"
  | "nasdaq"
  | "sec"
  | "hkex"
  | "tencent"
  | "eastmoney"
  | "sina";
export type InstrumentMetadataConfidence =
  | "statement"
  | "official"
  | "portal";

export type ResolvedInstrument = InstrumentLookup & {
  name: string;
  exchange?: { code: string; source: string; resolvedAt: string };
  localizedName?: LocalizedInstrumentName;
  /** Successful dedicated Chinese-name lookup, including a valid result without Chinese. */
  localizedNameLookup?: { checkedAt: string; source: InstrumentMetadataSource };
  assetType: InstrumentAssetType;
  source: InstrumentMetadataSource;
  confidence: InstrumentMetadataConfidence;
  resolvedAt: string;
};

export type InstrumentMetadataFailure = InstrumentLookup & {
  attempts: Array<{
    source: Exclude<InstrumentMetadataSource, "statement">;
    code: string;
    message: string;
  }>;
};

const MARKETS = new Set<InstrumentLookup["market"]>([
  "US",
  "HK",
  "CN-SH",
  "CN-SZ",
]);
const ASSET_TYPES = new Set<InstrumentAssetType>(["stock", "etf"]);
const SOURCES = new Set<InstrumentMetadataSource>([
  "statement",
  "nasdaq",
  "sec",
  "hkex",
  "tencent",
  "eastmoney",
  "sina",
]);
const CONFIDENCES = new Set<InstrumentMetadataConfidence>([
  "statement",
  "official",
  "portal",
]);

function invalidResolvedInstrument(): never {
  throw new Error("证券元数据结果无效");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const HAN_CHARACTER = /\p{Script=Han}/u;
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/u;
const MARKUP_CHARACTER = /[<>]/u;

export function validateLocalizedInstrumentName(
  value: unknown,
): LocalizedInstrumentName {
  if (!isRecord(value)) invalidResolvedInstrument();
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const source = typeof value.source === "string" ? value.source.trim() : "";
  const resolvedAt =
    typeof value.resolvedAt === "string" ? value.resolvedAt.trim() : "";
  if (
    value.locale !== "zh-CN" ||
    !name ||
    !HAN_CHARACTER.test(name) ||
    CONTROL_CHARACTER.test(name) ||
    MARKUP_CHARACTER.test(name) ||
    name.length > 200 ||
    !source ||
    CONTROL_CHARACTER.test(source) ||
    source.length > 100 ||
    !resolvedAt ||
    !Number.isFinite(Date.parse(resolvedAt))
  ) {
    invalidResolvedInstrument();
  }
  return {
    name,
    locale: "zh-CN",
    source,
    resolvedAt: new Date(resolvedAt).toISOString(),
  };
}

export function validateResolvedInstrument(
  value: unknown,
  lookup: InstrumentLookup,
): ResolvedInstrument {
  if (!isRecord(value)) invalidResolvedInstrument();

  const market = typeof value.market === "string" ? value.market.toUpperCase() : "";
  const symbol = typeof value.symbol === "string" ? value.symbol : "";
  const name = typeof value.name === "string" ? value.name.trim() : "";

  if (!MARKETS.has(market as InstrumentLookup["market"]) || !symbol || !name) {
    invalidResolvedInstrument();
  }

  const normalizedMarket = market as InstrumentLookup["market"];
  const normalizedSymbol = canonicalInstrumentSymbol(symbol, normalizedMarket);
  if (
    canonicalInstrumentId(symbol, normalizedMarket) !==
      canonicalInstrumentId(lookup.symbol, lookup.market) ||
    canonicalInstrumentSymbol(name, normalizedMarket) === normalizedSymbol
  ) {
    invalidResolvedInstrument();
  }

  const localizedName =
    value.localizedName === undefined
      ? undefined
      : validateLocalizedInstrumentName(value.localizedName);

  if (
    !ASSET_TYPES.has(value.assetType as InstrumentAssetType) ||
    !SOURCES.has(value.source as InstrumentMetadataSource) ||
    !CONFIDENCES.has(value.confidence as InstrumentMetadataConfidence) ||
    typeof value.resolvedAt !== "string" ||
    !value.resolvedAt.trim() ||
    !Number.isFinite(Date.parse(value.resolvedAt))
  ) {
    invalidResolvedInstrument();
  }

  const lookupAttempt = validateLocalizedNameLookup(value.localizedNameLookup);

  const exchange = validateExchange(value.exchange);

  return {
    ...(exchange ? { exchange } : {}),
    market: normalizedMarket,
    symbol: normalizedSymbol,
    name,
    ...(lookupAttempt ? { localizedNameLookup: lookupAttempt } : {}),
    ...(localizedName ? { localizedName } : {}),
    assetType: value.assetType as InstrumentAssetType,
    source: value.source as InstrumentMetadataSource,
    confidence: value.confidence as InstrumentMetadataConfidence,
    resolvedAt: new Date(value.resolvedAt.trim()).toISOString(),
  };
}

export function mergeExchange(existing: ResolvedInstrument["exchange"], incoming: ResolvedInstrument["exchange"]): ResolvedInstrument["exchange"] {
  if (!existing) return incoming;
  if (!incoming) return existing;
  const difference = Date.parse(incoming.resolvedAt) - Date.parse(existing.resolvedAt);
  if (difference === 0 && (existing.code !== incoming.code || existing.source !== incoming.source)) throw new Error("Invalid conflicting exchange observation");
  return difference > 0 ? incoming : existing;
}

function isRealExchangeTimestamp(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) return false;
  const [, year, month, day, hour, minute, second, zone] = match;
  const y = Number(year), m = Number(month), d = Number(day);
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return m >= 1 && m <= 12 && d >= 1 && d <= days[m - 1] &&
    Number(hour) <= 23 && Number(minute) <= 59 && Number(second) <= 59 &&
    (zone === "Z" || (Number(zone.slice(1, 3)) <= 23 && Number(zone.slice(4, 6)) <= 59)) && Number.isFinite(Date.parse(value));
}

export function validateExchange(value: unknown): ResolvedInstrument["exchange"] {
  if (value === undefined) return undefined;
  if (!isRecord(value) || typeof value.code !== "string" || !value.code.trim() ||
      typeof value.source !== "string" || !value.source.trim() ||
      CONTROL_CHARACTER.test(value.code) || CONTROL_CHARACTER.test(value.source) ||
      value.code.length > 100 || value.source.length > 100 ||
      typeof value.resolvedAt !== "string" || !value.resolvedAt.trim() || !isRealExchangeTimestamp(value.resolvedAt)) throw new Error("Invalid exchange observation");
  return { code: value.code.trim(), source: value.source.trim(), resolvedAt: new Date(value.resolvedAt).toISOString() };
}

export function validateLocalizedNameLookup(value: unknown): ResolvedInstrument["localizedNameLookup"] {
  if (value === undefined) return undefined;
  if (!isRecord(value) || typeof value.checkedAt !== "string" || !value.checkedAt.trim() ||
      !Number.isFinite(Date.parse(value.checkedAt)) || !SOURCES.has(value.source as InstrumentMetadataSource)) invalidResolvedInstrument();
  return { checkedAt: new Date(value.checkedAt).toISOString(), source: value.source as InstrumentMetadataSource };
}
