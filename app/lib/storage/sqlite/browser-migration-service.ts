import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { withSqliteTransaction } from "../../../../db/sqlite";
import type {
  BrowserStatePayload,
  ExecutionMergeReport,
  MigrationReport,
} from "../sqlite-contracts";
import { asRecord, assertJsonSafe, json, sameJson, type Row } from "./values";
import { migrationReport } from "./row-mappers";
import { validateInstrument, type InstrumentRepo } from "./instrument-repo";
import { type ExecutionImportRepo } from "./execution-import-repo";
import {
  normalizeIntervalCoverage,
  validateCoverage,
  validateDailyCandle,
  validateIntervalCoverage,
  validateJob,
  validateMarketCandle,
  validateProviderSymbol,
  type MarketDataRepo,
} from "./market-data-repo";
import {
  validateReview,
  validateReviewState,
  validateTagSuggestion,
  type ReviewRecallRepo,
} from "./review-recall-repo";
import { validateExecution, validateImportHistory } from "./execution-validation";
import type { SettingsRepo } from "./settings-repo";

type MigrationCounts = Pick<MigrationReport, "inserted" | "duplicate" | "conflict">;

function validateJsonCollection(
  value: unknown,
  field: string,
  validate: (item: unknown) => void,
): void {
  if (!Array.isArray(value)) throw new Error(`Invalid ${field}`);
  value.forEach(validate);
  assertJsonSafe(value, field);
}

function validateBrowserState(payload: BrowserStatePayload): void {
  if (
    !payload
    || payload.version !== 1
    || typeof payload.sourceClientId !== "string"
    || !payload.sourceClientId
    || typeof payload.sourceFingerprint !== "string"
    || !payload.sourceFingerprint
  ) {
    throw new Error("Invalid browser state");
  }

  asRecord(payload.settings, "settings");
  assertJsonSafe(payload.settings, "settings");
  validateJsonCollection(payload.instruments, "instruments", validateInstrument);
  validateJsonCollection(payload.executions, "executions", validateExecution);
  validateJsonCollection(payload.importHistory, "import history", validateImportHistory);
  validateJsonCollection(payload.reviews, "reviews", validateReview);
  validateJsonCollection(payload.reviewStates, "review states", validateReviewState);
  validateJsonCollection(payload.tagSuggestions, "tag suggestions", validateTagSuggestion);
  validateJsonCollection(payload.marketDataJobs, "market data jobs", validateJob);
  validateJsonCollection(payload.dailyCandles, "daily candles", validateDailyCandle);
  validateJsonCollection(payload.marketCandles, "market candles", validateMarketCandle);
  validateJsonCollection(payload.coverage, "coverage", validateCoverage);
  validateJsonCollection(payload.intervalCoverage, "interval coverage", validateIntervalCoverage);
  validateJsonCollection(payload.providerSymbols, "provider symbols", validateProviderSymbol);
}

function classifyMigrationRecord(
  counts: MigrationCounts,
  existing: unknown,
  incoming: unknown,
): void {
  if (existing === undefined) counts.inserted += 1;
  else if (sameJson(existing, incoming)) counts.duplicate += 1;
  else counts.conflict += 1;
}

function addExecutionCounts(counts: MigrationCounts, execution: ExecutionMergeReport): void {
  counts.inserted += execution.inserted;
  counts.duplicate += execution.duplicate;
  counts.conflict += execution.conflict;
}

export class BrowserMigrationService {
  constructor(
    private readonly database: DatabaseSync,
    private readonly instruments: InstrumentRepo,
    private readonly execution: ExecutionImportRepo,
    private readonly review: ReviewRecallRepo,
    private readonly market: MarketDataRepo,
    private readonly settings: SettingsRepo,
  ) {}

  mergeBrowserState(payload: BrowserStatePayload): MigrationReport {
    validateBrowserState(payload);
    const existing = this.database.prepare("select * from data_migrations where source_fingerprint = ?").get(payload.sourceFingerprint) as Row | undefined;
    if (existing) {
      const prior = migrationReport(existing);
      return { ...prior, inserted: 0, duplicate: prior.inserted + prior.duplicate };
    }
    const report = withSqliteTransaction(this.database, () => {
      const counts: MigrationCounts = { inserted: 0, duplicate: 0, conflict: 0 };
      for (const instrument of payload.instruments) {
        classifyMigrationRecord(
          counts,
          this.instruments.getInstruments().find((item) => item.id === instrument.id),
          instrument,
        );
        this.instruments.putInstrument(instrument);
      }
      const execution = this.execution.mergeExecutionsInTransaction(payload.executions);
      addExecutionCounts(counts, execution);
      for (const entry of payload.importHistory) {
        classifyMigrationRecord(
          counts,
          this.execution.getImportHistory().find((item) => item.id === entry.id),
          entry,
        );
        this.execution.putImportHistory(entry);
      }
      for (const review of payload.reviews) {
        const before = this.review.getLegacyReview(review.episodeId);
        if (before && Date.parse(before.updatedAt) > Date.parse(review.updatedAt)) {
          counts.conflict += 1;
        } else {
          classifyMigrationRecord(counts, before, review);
          this.review.putReviewInTransaction(review);
        }
      }
      for (const state of payload.reviewStates) {
        classifyMigrationRecord(
          counts,
          this.review.getReviewStates().find((item) => item.episodeId === state.episodeId),
          state,
        );
        this.review.putReviewStateInTransaction(state);
      }
      for (const suggestion of payload.tagSuggestions) {
        classifyMigrationRecord(
          counts,
          this.review.getTagSuggestions().find((item) => item.id === suggestion.id),
          suggestion,
        );
        this.review.putTagSuggestionInTransaction(suggestion);
      }
      for (const job of payload.marketDataJobs) {
        classifyMigrationRecord(
          counts,
          this.market.getMarketDataJobs().find((item) => item.instrumentId === job.instrumentId),
          job,
        );
        this.market.putMarketDataJobRecord(job);
      }
      for (const candle of payload.dailyCandles) {
        classifyMigrationRecord(
          counts,
          this.market.getDailyCandles(candle.instrumentId).find(
            (item) => item.tradingDate === candle.tradingDate
              && item.adjustmentMode === candle.adjustmentMode,
          ),
          candle,
        );
        this.market.putDailyCandle(candle);
      }
      for (const candle of payload.marketCandles) {
        classifyMigrationRecord(
          counts,
          this.market.getMarketCandles(candle.instrumentId, candle.interval).find(
            (item) => item.timestamp === candle.timestamp
              && item.adjustmentMode === candle.adjustmentMode,
          ),
          candle,
        );
        this.market.putMarketCandle(candle);
      }
      for (const coverage of payload.coverage) {
        classifyMigrationRecord(
          counts,
          this.market.getCoverage().find(
            (item) => item.instrumentId === coverage.instrumentId
              && item.adjustmentMode === coverage.adjustmentMode,
          ),
          coverage,
        );
        this.market.putCoverage(coverage);
      }
      for (const rawCoverage of payload.intervalCoverage) {
        const coverage = normalizeIntervalCoverage(rawCoverage);
        classifyMigrationRecord(
          counts,
          this.market.getIntervalCoverage().find(
            (item) => item.instrumentId === coverage.instrumentId
              && item.interval === coverage.interval
              && item.adjustmentMode === coverage.adjustmentMode,
          ),
          coverage,
        );
        this.market.putIntervalCoverage(coverage);
      }
      for (const providerSymbol of payload.providerSymbols) {
        classifyMigrationRecord(
          counts,
          this.market.getProviderSymbols().find(
            (item) => item.instrumentId === providerSymbol.instrumentId
              && item.provider === providerSymbol.provider,
          ),
          providerSymbol,
        );
        this.market.putProviderSymbol(providerSymbol);
      }
      // Browser migration is an explicit complete-state path. Ordinary settings
      // reads intentionally omit review summaries, so do not use that projection
      // for duplicate/conflict classification here.
      const existingSettings = this.settings.getSettingsForMigration();
      for (const [key, value] of Object.entries(payload.settings)) {
        classifyMigrationRecord(counts, existingSettings[key], value);
        this.settings.putSetting(key, value);
      }
      const validationDigest = createHash("sha256").update(json(payload, "browser state")).digest("hex");
      const result: MigrationReport = {
        sourceFingerprint: payload.sourceFingerprint,
        ...counts,
        failed: 0,
        validationDigest,
      };
      this.database.prepare("insert into data_migrations (source_fingerprint, source_client_id, version, status, counts_json, validation_digest, completed_at) values (?, ?, ?, 'complete', ?, ?, current_timestamp)").run(payload.sourceFingerprint, payload.sourceClientId, payload.version, json(result, "migration counts"), validationDigest);
      return result;
    });
    return report;
  }

  getLatestMigration(): MigrationReport | null {
    const row = this.database
      .prepare("select * from data_migrations where status = 'complete' order by completed_at desc, source_fingerprint desc limit 1")
      .get() as Row | undefined;
    return row ? migrationReport(row) : null;
  }
}
