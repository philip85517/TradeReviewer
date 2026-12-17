import type { TagSuggestionRecord } from "../insights/types";
import type { CoverageSegment, DailyCandleRecord, IntervalCoverageSegment, MarketCandleRecord } from "../market/contracts";
import type { EpisodeReviewRecord } from "../reviews/types";
import type { ResolvedInstrument } from "../instruments/metadata-contracts";
import type { Instrument, TradeExecution, TradeEpisode } from "../trades/types";
import type { ChartSettings } from "./chart-settings";
import type { ImportHistoryEntry } from "./import-history";
import type { MarketDataJob } from "./market-data-jobs";
import type { EpisodeReviewState } from "./review-storage";

export type CoverageRecord = {
  instrumentId: string;
  adjustmentMode: "raw";
  startDate?: string;
  endDate?: string;
  /** Complete legacy coverage evidence, retained during browser-to-SQLite migration. */
  segments?: CoverageSegment[];
};

export type ProviderSymbolRecord = {
  instrumentId: string;
  provider: string;
  providerSymbol: string;
  metadata?: Record<string, unknown>;
};

export type StorageMigrationStatus = MigrationReport | null;

export type StorageBootstrap = {
  /** Source revision and optional validated historical facts for this full read. */
  liveIndexRevision?: string;
  holdingQuoteRevision?: string;
  livePairIndex?: import("../trades/live-pair-index").LivePairIndex;
  recallEvidenceTokens?: import("../recall/evidence-contracts").RecallEvidenceToken[];
  schemaVersion: number;
  migration: StorageMigrationStatus;
  executions: TradeExecution[];
  importHistory: ImportHistoryEntry[];
  instruments: StoredInstrument[];
  reviews: EpisodeReviewRecord[];
  reviewStates: EpisodeReviewState[];
  tagSuggestions: TagSuggestionRecord[];
  marketDataJobs: MarketDataJob[];
  settings: Record<string, unknown>;
};

/** Read-only page data. Never supply these fields as the base of an import or correction. */
export type LiveDirectoryBootstrap = Omit<StorageBootstrap,
  "executions" | "importHistory" | "livePairIndex" | "recallEvidenceTokens"> & {
  liveIndexRevision: string;
  liveDirectoryRevision: string;
  initialHoldingQuotes?: import("../market/library-market-client").MarketProjection[];
  recallSummaries: import("../recall/summary").RecallReviewSummary[];
  liveDirectory: import("../trades/live-directory").LiveDirectory;
};

export type LibraryScope = { accountId: string; instrumentId: string };
export type LibraryScopeBootstrap = {
  scope: LibraryScope;
  effectiveExecutions: TradeExecution[];
  evidenceEpisodes: TradeEpisode[];
  /** Content identity of this single consistent read snapshot, not a full-bootstrap revision. */
  revision: string;
  bootstrap: StorageBootstrap;
  accountDirectory: Array<{ id: string; label: string; natures: import("../trades/types").TradeNature[] }>;
  accountAliases: import("./tradingview-account-migration-client").TradingViewAccountMigrationAlias[];
  recallSummaries: import("../recall/summary").RecallReviewSummary[];
};

export type InstrumentMetadataRead = {
  instruments: StoredInstrument[];
};

export type BrowserStatePayload = {
  version: 1;
  sourceClientId: string;
  sourceFingerprint: string;
  executions: TradeExecution[];
  importHistory: ImportHistoryEntry[];
  instruments: StoredInstrument[];
  reviews: EpisodeReviewRecord[];
  reviewStates: EpisodeReviewState[];
  tagSuggestions: TagSuggestionRecord[];
  marketDataJobs: MarketDataJob[];
  settings: ChartSettings | Record<string, unknown>;
  dailyCandles: DailyCandleRecord[];
  marketCandles: MarketCandleRecord[];
  coverage: CoverageRecord[];
  intervalCoverage: Array<IntervalCoverageSegment & {
    instrumentId: string;
    adjustmentMode?: "raw";
  }>;
  providerSymbols: ProviderSymbolRecord[];
};

export type MigrationReport = {
  sourceFingerprint: string;
  inserted: number;
  duplicate: number;
  conflict: number;
  failed: number;
  validationDigest: string;
};

export type MergeTradeDataInput = {
  executions: TradeExecution[];
  instruments?: StoredInstrument[];
  importHistory?: ImportHistoryEntry[];
  /** Existing rows covered by an explicit decision, including retained fills. */
  replaceExecutionIds?: string[];
  /** Only the affected originals as seen when the preview was prepared. */
  expectedReplacements?: TradeExecution[];
};

export type ExecutionMergeReport = Pick<MigrationReport, "inserted" | "duplicate" | "conflict">;

export type SqliteStatus = {
  schemaVersion: number;
  migration: StorageMigrationStatus;
  counts: Record<string, number>;
};
export type StoredInstrument = Instrument & {
  metadata?: ResolvedInstrument;
};
