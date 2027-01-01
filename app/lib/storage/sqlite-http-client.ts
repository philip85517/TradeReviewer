import type { RecallEvidenceScope, RecallEvidenceToken, RecallEvidenceSummary } from "../recall/evidence-contracts";
import type {
  CoverageSegment,
  DailyCandleRecord,
  IntervalCoverageSegment,
  MarketCandleRecord,
  NativeMarketInterval,
} from "../market/contracts";
import type { EpisodeReviewRecord } from "../reviews/types";
import type { EpisodeReviewState } from "./review-storage";
import type { ChartSettings } from "./chart-settings";
import type { MarketDataJob } from "./market-data-jobs";
import type {
  DailyMarketDataRead,
  IntervalMarketDataCommit,
  MarketDataCommit,
} from "./market-data-repository";
import type {
  BrowserStatePayload,
  ExecutionMergeReport,
  InstrumentMetadataRead,
  MigrationReport,
  SqliteStatus,
  StorageBootstrap,
  LibraryScope,
  LibraryScopeBootstrap,
  MergeTradeDataInput,
} from "./sqlite-contracts";
import type { ResolvedInstrument } from "../instruments/metadata-contracts";
import type { TagSuggestionRecord } from "../insights/types";
import { createReadRequestCache } from "./read-request-cache";

export class StorageHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "StorageHttpError";
  }
}

export type MarketDataRead = {
  candles: MarketCandleRecord[];
  dailyCandles?: DailyCandleRecord[];
  intervalCoverage: IntervalCoverageSegment[];
  coverage?: CoverageSegment[];
};

export type MarketDataWrite =
  | { kind: "daily"; result: MarketDataCommit }
  | { kind: "interval"; result: IntervalMarketDataCommit };

export type DailyMarketDataBatchItem = { id: string; startDate: string; endDate: string };

export type { MergeTradeDataInput } from "./sqlite-contracts";

export type SuggestionDecisionInput = {
  suggestion: TagSuggestionRecord;
  review: EpisodeReviewRecord;
};

type SqliteHttpClientWithMetadata = ReturnType<typeof createSqliteHttpClient>;
export type SqliteHttpClient = Omit<
  SqliteHttpClientWithMetadata,
  "getInstrumentMetadata" | "putInstrumentMetadata" | "getLibraryScope"
> & Partial<Pick<
  SqliteHttpClientWithMetadata,
  "getInstrumentMetadata" | "putInstrumentMetadata" | "getLibraryScope"
>>;

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;
type ReadOptions = { force?: boolean };

const LARGE_MARKET_DATA_JOB_THRESHOLD = 256 * 1024;

function errorFromResponse(status: number, body: unknown): StorageHttpError {
  const error = body && typeof body === "object" && "error" in body
    ? (body as { error?: unknown }).error
    : undefined;
  const code = error && typeof error === "object" && typeof (error as { code?: unknown }).code === "string"
    ? (error as { code: string }).code
    : "storage-request-failed";
  const message = error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string"
    ? (error as { message: string }).message
    : `Storage request failed (${status})`;
  return new StorageHttpError(status, code, message);
}

async function parseResponse<T>(response: Response): Promise<T> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    if (!response.ok) throw new StorageHttpError(response.status, "storage-request-failed", `Storage request failed (${response.status})`);
    throw new StorageHttpError(response.status, "invalid-response", "Storage response was not valid JSON");
  }
  if (!response.ok) throw errorFromResponse(response.status, body);
  return body as T;
}

function jsonRequest(method: "POST" | "PUT", body: unknown): RequestInit {
  return {
    method,
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function marketDataJobRequest(job: MarketDataJob): { url: string; init: RequestInit } {
  const body = { kind: "job", job };
  const init = jsonRequest("PUT", body);
  const serialized = init.body;
  const isLarge = typeof serialized === "string" &&
    new TextEncoder().encode(serialized).byteLength > LARGE_MARKET_DATA_JOB_THRESHOLD;
  return {
    url: isLarge ? "/api/storage/market-data?kind=job" : "/api/storage/market-data",
    init,
  };
}

function marketDataUrl(input: {
  instrumentId: string;
  interval: NativeMarketInterval;
  start?: string;
  end?: string;
  dailyOnly?: boolean;
}): string {
  const params = new URLSearchParams({
    instrumentId: input.instrumentId,
    interval: input.interval,
  });
  if (input.start !== undefined) params.set("start", input.start);
  if (input.end !== undefined) params.set("end", input.end);
  if (input.dailyOnly) params.set("dailyOnly", "true");
  return `/api/storage/market-data?${params.toString()}`;
}

function instrumentMetadataUrl(instrumentIds: readonly string[]): string {
  const params = new URLSearchParams();
  for (const instrumentId of new Set(instrumentIds)) params.append("id", instrumentId);
  return `/api/storage/instruments/metadata?${params.toString()}`;
}

function validDailyBatchItem(item: DailyMarketDataBatchItem): boolean {
  const validDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  return Boolean(item.id?.trim()) && validDay(item.startDate) && validDay(item.endDate) && item.startDate <= item.endDate;
}

export type LiveEntryRead = StorageBootstrap | (Omit<StorageBootstrap,"executions"> & {
  liveEffective: import("../trades/live-effective").EffectiveArchive;
});

export function createSqliteHttpClient(fetcher: Fetcher = fetch): {
  getRecallEvidence(scope: RecallEvidenceScope, episodeId: string, expectedToken: RecallEvidenceToken, signal?: AbortSignal): Promise<RecallEvidenceSummary>;
  retryRecallEvidence(scope: RecallEvidenceScope, expectedToken: RecallEvidenceToken, signal?: AbortSignal): Promise<{ retried: boolean }>;
  getStatus(): Promise<SqliteStatus>;
  getBootstrap(signal?: AbortSignal, options?: ReadOptions): Promise<StorageBootstrap>;
  getLiveEntry?(signal: AbortSignal, options?: ReadOptions): Promise<LiveEntryRead>;
  getLibraryScope(scope: LibraryScope, signal?: AbortSignal): Promise<LibraryScopeBootstrap>;
  getInstrumentMetadata(instrumentIds: string[], signal?: AbortSignal): Promise<InstrumentMetadataRead>;
  putInstrumentMetadata(record: ResolvedInstrument): Promise<{ ok: true }>;
  migrate(payload: BrowserStatePayload): Promise<MigrationReport>;
  mergeExecutions(input: MergeTradeDataInput): Promise<ExecutionMergeReport>;
  putReview(record: EpisodeReviewRecord): Promise<EpisodeReviewRecord>;
  putReviewState(state: EpisodeReviewState): Promise<EpisodeReviewState>;
  putTagSuggestion(record: TagSuggestionRecord): Promise<TagSuggestionRecord>;
  putSuggestionDecision(input: SuggestionDecisionInput): Promise<SuggestionDecisionInput>;
  getProviderSymbol(instrumentId: string, provider: string): Promise<string | undefined>;
  getMarketData(input: {
    instrumentId: string;
    interval: NativeMarketInterval;
    start?: string;
    end?: string;
    dailyOnly?: boolean;
  }, signal?: AbortSignal): Promise<MarketDataRead>;
  getDailyMarketBatch?(items: DailyMarketDataBatchItem[], signal?: AbortSignal): Promise<Map<string, DailyMarketDataRead>>;
  putMarketData(input: MarketDataWrite): Promise<{ ok: true }>;
  putMarketDataJob(job: MarketDataJob): Promise<MarketDataJob>;
  getSettings(options?: ReadOptions): Promise<ChartSettings>;
  putSettings(settings: ChartSettings): Promise<ChartSettings>;
} {
  const readCache = createReadRequestCache();
  const read = <T>(key: string, loader: () => Promise<T>, options?: ReadOptions & { signal?: AbortSignal }) => readCache.read(key, loader, options);
  const write = async <T>(operation: () => Promise<T>): Promise<T> => {
    readCache.invalidate();
    try { return await operation(); }
    finally { readCache.invalidate(); }
  };
  return {
    getRecallEvidence: async (scope, episodeId, expectedToken, signal) => {
      if (scope.account !== expectedToken.account || scope.instrument !== expectedToken.instrument || !episodeId) throw new Error("Evidence request mismatch");
      const params = new URLSearchParams({ ...expectedToken, version: String(expectedToken.version), episodeId });
      const key = `GET /api/storage/recall-evidence?${params}`;
      const result = await read(key, async () => parseResponse<RecallEvidenceSummary>(await fetcher(`/api/storage/recall-evidence?${params}`, { cache: "no-store", ...(signal ? { signal } : {}) })), { signal });
      if (result.token.account !== scope.account || result.token.instrument !== scope.instrument || (result.status === "ready" && (result.episodeId !== episodeId || result.token.instance !== expectedToken.instance || result.token.rule !== expectedToken.rule || result.token.version !== expectedToken.version))) throw new Error("Evidence response mismatch");
      return result;
    },
    retryRecallEvidence: async (scope, expectedToken, signal) => {
      if (scope.account !== expectedToken.account || scope.instrument !== expectedToken.instrument) throw new Error("Evidence request mismatch");
      return write(() => fetcher("/api/storage/recall-evidence", { ...jsonRequest("POST", { scope, expectedToken }), ...(signal ? { signal } : {}) }).then(parseResponse<{ retried: boolean }>));
    },
    getStatus: async () => read("GET /api/storage/status", () => fetcher("/api/storage/status", { cache: "no-store" }).then(parseResponse<SqliteStatus>)),
    getLiveEntry: async (signal, options) => read("GET /api/storage/bootstrap?live=effective", () => fetcher("/api/storage/bootstrap?live=effective", { cache: "no-store", signal }).then(parseResponse<LiveEntryRead>), { ...options, signal }),
    getBootstrap: async (signal, options) => read("GET /api/storage/bootstrap", () => fetcher("/api/storage/bootstrap", { cache: "no-store", ...(signal ? { signal } : {}) }).then(parseResponse<StorageBootstrap>), { ...options, signal }),
    getLibraryScope: async (scope, signal) => {
      if (!scope?.accountId?.trim() || !scope?.instrumentId?.trim()) throw new Error("Invalid library scope");
      const params = new URLSearchParams({accountId:scope.accountId,instrumentId:scope.instrumentId});
      const value = await read(`GET /api/storage/library-scope?${params}`, () => fetcher(`/api/storage/library-scope?${params.toString()}`, {cache:"no-store",...(signal?{signal}:{})}).then(parseResponse<LibraryScopeBootstrap>), { signal });
      if (value?.scope?.accountId !== scope.accountId || value?.scope?.instrumentId !== scope.instrumentId || typeof value.revision !== "string") throw new Error("Library scope response mismatch");
      return value;
    },
    getInstrumentMetadata: async (instrumentIds, signal) => { const ids = [...new Set(instrumentIds)], keyIds = [...ids].sort(); return read(`GET ${instrumentMetadataUrl(keyIds)}`, () => fetcher(instrumentMetadataUrl(ids), { cache: "no-store", ...(signal ? { signal } : {}) }).then(parseResponse<InstrumentMetadataRead>), { signal }); },
    putInstrumentMetadata: async (record) => write(() => fetcher("/api/storage/instruments/metadata", jsonRequest("PUT", record)).then(parseResponse<{ ok: true }>)),
    migrate: async (payload) => write(() => fetcher("/api/storage/migrate", jsonRequest("POST", payload)).then(parseResponse<MigrationReport>)),
    mergeExecutions: async (input) => write(() => fetcher("/api/storage/trades", jsonRequest("PUT", input)).then(parseResponse<ExecutionMergeReport>)),
    putReview: async (record) => write(() => fetcher("/api/storage/reviews", jsonRequest("PUT", record)).then(parseResponse<EpisodeReviewRecord>)),
    putReviewState: async (state) => write(() => fetcher("/api/storage/reviews", jsonRequest("PUT", state)).then(parseResponse<EpisodeReviewState>)),
    putTagSuggestion: async (record) => write(() => fetcher("/api/storage/reviews", jsonRequest("PUT", record)).then(parseResponse<TagSuggestionRecord>)),
    putSuggestionDecision: async (input) => write(() => fetcher("/api/storage/reviews", jsonRequest("PUT", { kind: "suggestion-decision", ...input })).then(parseResponse<SuggestionDecisionInput>)),
    getProviderSymbol: async (instrumentId, provider) => {
      const params = new URLSearchParams({ instrumentId, provider });
      const result = await read(`GET /api/storage/market-data?${params}`, () => fetcher(`/api/storage/market-data?${params.toString()}`, { cache: "no-store" }).then(parseResponse<{ providerSymbol: string | null }>));
      return result.providerSymbol ?? undefined;
    },
    getMarketData: async (input, signal) => read(`GET ${marketDataUrl(input)}`, () => fetcher(marketDataUrl(input), { cache: "no-store", ...(signal ? { signal } : {}) }).then(parseResponse<MarketDataRead>), { signal }),
    getDailyMarketBatch: async (items, signal) => {
      if (items.length < 1 || items.length > 8 || new Set(items.map(item => item.id)).size !== items.length || !items.every(validDailyBatchItem)) {
        throw new Error("Invalid daily market batch");
      }
      const requested = [...items].sort((left, right) =>
        `${left.id}\u0000${left.startDate}\u0000${left.endDate}`.localeCompare(`${right.id}\u0000${right.startDate}\u0000${right.endDate}`));
      const key = `POST /api/storage/market-data daily-batch ${JSON.stringify(requested)}`;
      return read(key, async () => {
        const body = await parseResponse<{ items?: unknown }>(await fetcher(
          "/api/storage/market-data",
          { ...jsonRequest("POST", { items: requested }), ...(signal ? { signal } : {}) },
        ));
        if (!Array.isArray(body.items)) throw new StorageHttpError(200, "invalid-response", "Invalid daily market batch response");
        const expected = new Map(requested.map(item => [item.id, item]));
        const result = new Map<string, DailyMarketDataRead>();
        for (const candidate of body.items) {
          if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
            throw new StorageHttpError(200, "invalid-response", "Invalid daily market batch item");
          }
          const item = candidate as Record<string, unknown>;
          if (typeof item.id !== "string" || typeof item.startDate !== "string" || typeof item.endDate !== "string" ||
              !Array.isArray(item.candles) || !Array.isArray(item.coverage)) {
            throw new StorageHttpError(200, "invalid-response", "Invalid daily market batch item");
          }
          const request = expected.get(item.id);
          if (!request || request.startDate !== item.startDate || request.endDate !== item.endDate || result.has(item.id)) {
            throw new StorageHttpError(200, "invalid-response", "Mismatched daily market batch item");
          }
          result.set(item.id, { candles: item.candles as DailyMarketDataRead["candles"], coverage: item.coverage as DailyMarketDataRead["coverage"] });
        }
        return result;
      }, { signal });
    },
    putMarketData: async (input) => write(() => fetcher("/api/storage/market-data", jsonRequest("PUT", input)).then(parseResponse<{ ok: true }>)),
    putMarketDataJob: async (job) => write(() => {
      const request = marketDataJobRequest(job);
      return fetcher(request.url, request.init).then(parseResponse<MarketDataJob>);
    }),
    getSettings: async (options) => read("GET /api/storage/settings", () => fetcher("/api/storage/settings", { cache: "no-store" }).then(parseResponse<ChartSettings>), options),
    putSettings: async (settings) => write(() => fetcher("/api/storage/settings", jsonRequest("PUT", settings)).then(parseResponse<ChartSettings>)),
  };
}
