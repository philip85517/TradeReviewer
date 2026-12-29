import "server-only";

import type { LiveDetail } from "../trades/live-directory";
import type { LiveFillPageOptions } from "./live-index-store";
import type { TradeRevision, TradeRevisionResult, TradeRevisionDeltaResult } from "./trade-revisions";
import type { DatabaseSync } from "node:sqlite";
import type { TagSuggestionRecord } from "../insights/types";
import type { CoverageSegment, DailyCandleRecord, MarketCandleRecord, NativeMarketInterval } from "../market/contracts";
import type { EpisodeReviewRecord } from "../reviews/types";
import type { ReviewSummaryNote } from "../reviews/review-summary";
import type { TradeExecution } from "../trades/types";
import type { ChartSettings } from "./chart-settings";
import type { ImportHistoryEntry } from "./import-history";
import type { ResolvedInstrument } from "../instruments/metadata-contracts";
import type { MarketDataJob } from "./market-data-jobs";
import type { EpisodeReviewState } from "./review-storage";
import type {
  BrowserStatePayload,
  CoverageRecord,
  ExecutionMergeReport,
  MergeTradeDataInput,
  MigrationReport,
  ProviderSymbolRecord,
  SqliteStatus,
  StorageBootstrap,
  LiveDirectoryBootstrap,
  LibraryScope,
  LibraryScopeBootstrap,
  StoredInstrument,
} from "./sqlite-contracts";
import type { IntervalCoverageRecord, NormalizedIntervalCoverageRecord } from "./sqlite/row-mappers";
import { InstrumentRepo } from "./sqlite/instrument-repo";
import { SettingsRepo } from "./sqlite/settings-repo";
import { type MarketDataCommitInput, type IntervalMarketDataCommitInput, MarketDataRepo } from "./sqlite/market-data-repo";
import { ReviewRecallRepo } from "./sqlite/review-recall-repo";
import { ExecutionImportRepo } from "./sqlite/execution-import-repo";
import { BrowserMigrationService } from "./sqlite/browser-migration-service";
import { WorkspaceQueryService } from "./sqlite/workspace-query-service";

export { InvalidLibraryScopeError } from "./sqlite/workspace-query-service";

export class SqliteStore {
  private readonly instruments: InstrumentRepo;
  private readonly settings: SettingsRepo;
  private readonly market: MarketDataRepo;
  private readonly review: ReviewRecallRepo;
  private readonly execution: ExecutionImportRepo;
  private readonly migration: BrowserMigrationService;
  private readonly query: WorkspaceQueryService;

  constructor(private readonly database: DatabaseSync) {
    this.instruments = new InstrumentRepo(database);
    this.settings = new SettingsRepo(database);
    this.market = new MarketDataRepo(database, this.instruments);
    this.review = new ReviewRecallRepo(database, this.instruments);
    this.execution = new ExecutionImportRepo(database, this.instruments);
    this.migration = new BrowserMigrationService(
      this.database, this.instruments, this.execution, this.review, this.market, this.settings,
    );
    this.query = new WorkspaceQueryService(this.database, this.review, this.migration, {
      getInstruments: () => this.getInstruments(),
      getInstrumentMetadata: ids => this.getInstrumentMetadata(ids),
      getSettings: () => this.getSettings(),
      getMarketDataJobs: () => this.getMarketDataJobs(),
      getReviewStates: () => this.getReviewStates(),
      getTagSuggestions: () => this.getTagSuggestions(),
      getExecutions: () => this.getExecutions(),
      getImportHistory: () => this.getImportHistory(),
      getBootstrap: () => this.getBootstrap(),
      getReviews: bridge => this.getReviews(bridge),
    });
  }

  getStatus(): SqliteStatus {
    return this.query.getStatus();
  }

  getLiveDirectory(): LiveDirectoryBootstrap | null {
    return this.query.getLiveDirectory();
  }

  getLiveFillPage(page: number, revision: string, options?: LiveFillPageOptions) {
    return this.query.getLiveFillPage(page, revision, options);
  }

  matchesLiveDirectoryRevision(revision: string): boolean {
    return this.query.matchesLiveDirectoryRevision(revision);
  }

  getLiveDetail(instrumentId: string, revision: string): LiveDetail | null {
    return this.query.getLiveDetail(instrumentId, revision);
  }

  getBootstrap(): StorageBootstrap {
    return this.query.getBootstrap();
  }

  getBootstrapJson(effective = false): string {
    return this.query.getBootstrapJson(effective);
  }

  /** Complete single-account/security source history in one SQLite read snapshot. */
  getLibraryScope(scope: LibraryScope): LibraryScopeBootstrap {
    return this.query.getLibraryScope(scope);
  }

  getInstruments(): StoredInstrument[] {
    return this.instruments.getInstruments();
  }

  getInstrumentMetadata(instrumentIds: readonly string[]): StoredInstrument[] {
    return this.instruments.getInstrumentMetadata(instrumentIds);
  }

  putInstrumentMetadata(record: ResolvedInstrument): void {
    return this.instruments.putInstrumentMetadata(record);
  }

  getRecallEvidenceFacts() {
    return this.query.getRecallEvidenceFacts();
  }

  /** The instrument projection used by execution reads, once per traded instrument. */
  getExecutionInstruments(): TradeExecution["instrument"][] {
    return this.instruments.getExecutionInstruments();
  }

  getExecutions(): TradeExecution[] {
    return this.execution.getExecutions();
  }

  /** Only the read-only index builder may share instruments within a single query. */
  getLiveIndexExecutions(): TradeExecution[] {
    return this.execution.getLiveIndexExecutions();
  }

  getImportHistory(): ImportHistoryEntry[] {
    return this.execution.getImportHistory();
  }

  getReviews(bridge?: ReadonlyMap<string, string>): EpisodeReviewRecord[] {
    return this.query.getReviews(bridge);
  }

  getReview(episodeId: string): EpisodeReviewRecord | undefined {
    return this.query.getReview(episodeId);
  }

  getReviewStates(): EpisodeReviewState[] {
    return this.review.getReviewStates();
  }

  getTagSuggestions(): TagSuggestionRecord[] {
    return this.review.getTagSuggestions();
  }

  getMarketDataJobs(): MarketDataJob[] {
    return this.market.getMarketDataJobs();
  }

  getSettings(): Record<string, unknown> {
    return this.settings.getSettings();
  }

  getReviewSummary(
    scopeId: string,
    rangeId: string,
  ): ReviewSummaryNote | undefined {
    return this.settings.getReviewSummary(scopeId, rangeId);
  }

  getDailyCandles(instrumentId?: string, start?: string, end?: string): DailyCandleRecord[] {
    return this.market.getDailyCandles(instrumentId, start, end);
  }

  getMarketCandles(
    instrumentId?: string,
    interval?: MarketCandleRecord["interval"],
    start?: string,
    end?: string,
  ): MarketCandleRecord[] {
    return this.market.getMarketCandles(instrumentId, interval, start, end);
  }

  getCoverage(): CoverageRecord[] {
    return this.market.getCoverage();
  }

  getCoverageSegments(instrumentId: string): CoverageSegment[] {
    return this.market.getCoverageSegments(instrumentId);
  }

  getCandles(instrumentId: string, interval: NativeMarketInterval, start: string, end: string): MarketCandleRecord[] {
    return this.market.getCandles(instrumentId, interval, start, end);
  }

  getIntervalCoverage(instrumentId?: string, interval?: MarketCandleRecord["interval"]): NormalizedIntervalCoverageRecord[] {
    return this.market.getIntervalCoverage(instrumentId, interval);
  }

  getProviderSymbols(): ProviderSymbolRecord[] {
    return this.market.getProviderSymbols();
  }

  getProviderSymbol(instrumentId: string, provider: string): string | undefined {
    return this.market.getProviderSymbol(instrumentId, provider);
  }

  mergeExecutions(incoming: readonly TradeExecution[]): ExecutionMergeReport {
    return this.execution.mergeExecutions(incoming);
  }

  mergeTradeData(input: MergeTradeDataInput): ExecutionMergeReport {
    return this.execution.mergeTradeData(input);
  }

  getTradeRevisions(instrumentId: string): TradeRevision[] {
    return this.execution.getTradeRevisions(instrumentId);
  }

  reviseTrades(value: unknown): TradeRevisionResult {
    return this.execution.reviseTradesWith(value, (revision) => ({ executions: this.getExecutions(), revision }));
  }

  reviseTradesDelta(value: unknown): TradeRevisionDeltaResult {
    return this.execution.reviseTradesDelta(value);
  }

  putReview(record: EpisodeReviewRecord): boolean {
    return this.review.putReview(record);
  }

  putTagSuggestion(record: TagSuggestionRecord): void {
    return this.review.putTagSuggestion(record);
  }

  putSuggestionDecision(input: { suggestion: TagSuggestionRecord; review: EpisodeReviewRecord }): boolean {
    return this.review.putSuggestionDecision(input);
  }

  putReviewState(state: EpisodeReviewState): void {
    return this.review.putReviewState(state);
  }

  commitMarketData(result: MarketDataCommitInput): void {
    return this.market.commitMarketData(result);
  }

  commitIntervalMarketData(result: IntervalMarketDataCommitInput): void {
    return this.market.commitIntervalMarketData(result);
  }

  putMarketData(input: { dailyCandles?: DailyCandleRecord[]; marketCandles?: MarketCandleRecord[]; coverage?: CoverageRecord[]; intervalCoverage?: IntervalCoverageRecord[]; providerSymbols?: ProviderSymbolRecord[] }): void {
    return this.market.putMarketData(input);
  }

  updateSetting<T>(key: string, update: (current: unknown) => T): T {
    return this.settings.updateSetting(key, update);
  }

  putSettings(settings: ChartSettings | Record<string, unknown>): void {
    return this.settings.putSettings(settings);
  }

  putReviewSummary(record: ReviewSummaryNote, expectedBase?: string): ReviewSummaryNote | false {
    return this.settings.putReviewSummary(record, expectedBase);
  }

  putMarketDataJob(job: MarketDataJob): void {
    return this.market.putMarketDataJob(job);
  }

  mergeBrowserState(payload: BrowserStatePayload): MigrationReport {
    return this.migration.mergeBrowserState(payload);
  }
}

export function getSqliteStore(database: DatabaseSync) { return new SqliteStore(database); }
