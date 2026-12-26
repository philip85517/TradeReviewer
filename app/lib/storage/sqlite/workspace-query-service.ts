import "server-only";

import { readMarketBadges } from "../live-market-badges";
import { liveBody, liveIndexRevision, matchingLiveDetail, matchingLiveResult, parseLiveBridge, parsePublishedJson, readHoldingQuotes, readLiveFillPage, type LiveFillPageOptions } from "../live-index-store";
import { isLiveCatalog, isLiveDetail } from "../live-projection-guards";
import type { LiveDetail } from "../../trades/live-directory";
import { RecallEvidenceIndex } from "../../recall/evidence-index";

import type { DatabaseSync } from "node:sqlite";

import { SQLITE_MIGRATIONS } from "../../../../db/sqlite-schema";
import { sortExecutions } from "../../import/execution-reconciliation";
import { listRecallReviewSummaries } from "../../recall/server-repository";
import type { EpisodeReviewRecord } from "../../reviews/types";
import { buildTradeEpisodes } from "../../trades/episodes";
import { bridgeRecallCompletion, bridgeRecallCompletions } from "../recall-completion-bridge";
import type {
  LiveDirectoryBootstrap,
  LibraryScope,
  LibraryScopeBootstrap,
  SqliteStatus,
  StorageBootstrap,
} from "../sqlite-contracts";

import { type Row, parseJson } from "./values";
import { mapExecutionRow } from "./row-mappers";
import { type InstrumentRepo } from "./instrument-repo";
import type { SettingsRepo } from "./settings-repo";
import type { MarketDataRepo } from "./market-data-repo";
import type { ReviewRecallRepo } from "./review-recall-repo";
import type { ExecutionImportRepo } from "./execution-import-repo";
import type { BrowserMigrationService } from "./browser-migration-service";
import { readVerifiedDirectory } from "./verified-directory";
import { getLibraryScope as readLibraryScope } from "./library-scope-query";

// Resolve shared reads on demand so fallback paths use the same request-scoped readers.
type WorkspaceReads =
  Pick<InstrumentRepo, "getInstruments" | "getInstrumentMetadata">
  & Pick<SettingsRepo, "getSettings">
  & Pick<MarketDataRepo, "getMarketDataJobs">
  & Pick<ReviewRecallRepo, "getReviewStates" | "getTagSuggestions">
  & Pick<ExecutionImportRepo, "getExecutions" | "getImportHistory">
  & {
    getBootstrap(): StorageBootstrap;
    getReviews(bridge?: ReadonlyMap<string, string>): EpisodeReviewRecord[];
  };

export class InvalidLibraryScopeError extends Error {
  constructor() { super("Invalid library scope"); this.name = "InvalidLibraryScopeError"; }
}

export class WorkspaceQueryService {
  constructor(
    private readonly database: DatabaseSync,
    private readonly review: ReviewRecallRepo,
    private readonly migration: Pick<BrowserMigrationService, "getLatestMigration">,
    private readonly reads: WorkspaceReads,
  ) {}

  getStatus(): SqliteStatus {
    const counts: Record<string, number> = {};
    for (const table of ["instruments", "executions", "import_batches", "reviews", "tag_suggestions", "market_data_jobs", "daily_candles", "market_candles"]) {
      counts[table] = Number((this.database.prepare(`select count(*) as count from ${table}`).get() as Row).count);
    }
    return { schemaVersion: SQLITE_MIGRATIONS.at(-1)?.version ?? 0, migration: this.migration.getLatestMigration(), counts };
  }

  private pageFields(bridge?: ReadonlyMap<string, string>) {
    return {
      schemaVersion: SQLITE_MIGRATIONS.at(-1)?.version ?? 0,
      migration: this.migration.getLatestMigration(),
      instruments: this.reads.getInstruments(),
      reviews: this.reads.getReviews(bridge),
      reviewStates: this.reads.getReviewStates(),
      tagSuggestions: this.reads.getTagSuggestions(),
      marketDataJobs: this.reads.getMarketDataJobs(),
      settings: this.reads.getSettings(),
    };
  }

  private bootstrapFields(bridge?: ReadonlyMap<string, string>) {
    return {
      recallEvidenceTokens: new RecallEvidenceIndex(this.database).tokens(),
      ...this.pageFields(bridge),
    };
  }

  /** The directory and detail share the workspace's live quotes, FX and market
   * status. Bind only identity, reviews and saved drafts to the publication. */
  private verifiedDirectory(cacheable: boolean) {
    return readVerifiedDirectory(this.database, cacheable, (bridge) => ({
      instruments: this.reads.getInstruments(),
      reviews: this.reads.getReviews(bridge),
      recallSummaries: listRecallReviewSummaries(this.database),
    }));
  }

  getLiveDirectory(): LiveDirectoryBootstrap | null {
    const cacheable = !this.database.isTransaction;
    return new RecallEvidenceIndex(this.database).capture(() => {
      const snapshot = this.verifiedDirectory(cacheable);
      if (!snapshot) return null;
      const { row, liveDirectoryRevision } = snapshot;
      const fillPage = readLiveFillPage(row.body, 1);
      if (!fillPage) return null;
      const catalog = parsePublishedJson(row.body.slice(0, row.body.indexOf("\n")));
      if (!isLiveCatalog(catalog)) return null;
      // The verified fields are shared only inside this connection. Clone the
      // cached value at the boundary so a caller cannot mutate a later read.
      const fields = structuredClone(snapshot.fields);
      // Directory badges use status only. Never write these summaries back to
      // storage. Management and retry paths always load the full bootstrap.
      const marketDataJobs = readMarketBadges(this.database);
      return { ...fields, liveIndexRevision: row.revision, liveDirectoryRevision,
        ...readHoldingQuotes(this.database, { seal: row.digest }),
        schemaVersion: SQLITE_MIGRATIONS.at(-1)?.version ?? 0,
        migration: this.migration.getLatestMigration(),
        reviewStates: this.reads.getReviewStates(),
        tagSuggestions: this.reads.getTagSuggestions(),
        marketDataJobs,
        settings: this.reads.getSettings(),
        liveDirectory: { ...catalog, fillPage } };
    }).facts;
  }

  getLiveFillPage(page: number, revision: string, options?: LiveFillPageOptions) {
    const cacheable = !this.database.isTransaction;
    return new RecallEvidenceIndex(this.database).capture(() => {
      const snapshot = this.verifiedDirectory(cacheable);
      if (!snapshot || snapshot.liveDirectoryRevision !== revision) return null;
      return readLiveFillPage(snapshot.row.body, page, options, snapshot.row);
    }).facts;
  }

  matchesLiveDirectoryRevision(revision: string): boolean {
    const cacheable = !this.database.isTransaction;
    return new RecallEvidenceIndex(this.database).capture(() =>
      this.verifiedDirectory(cacheable)?.liveDirectoryRevision === revision
    ).facts;
  }

  getLiveDetail(instrumentId: string, revision: string): LiveDetail | null {
    const cacheable = !this.database.isTransaction;
    return new RecallEvidenceIndex(this.database).capture(() => {
      const snapshot = this.verifiedDirectory(cacheable);
      if (!snapshot || snapshot.liveDirectoryRevision !== revision) return null;
      const body = matchingLiveDetail(this.database, snapshot.row, instrumentId);
      const detail = body === null ? null : parsePublishedJson(body);
      return isLiveDetail(detail) ? detail : null;
    }).facts;
  }

  getBootstrap(): StorageBootstrap {
    return new RecallEvidenceIndex(this.database).capture(() => ({
      executions: this.reads.getExecutions(),
      importHistory: this.reads.getImportHistory(),
      ...this.bootstrapFields(),
    })).facts;
  }

  /** The integrity-checked fragment was serialized and validated by our own worker.
   * Skip parsing and encoding all executions on each HTTP hit. */
  getBootstrapJson(effective = false): string {
    return new RecallEvidenceIndex(this.database).capture(() => {
      let liveIndexRevisionValue: string | undefined;
      let cached;
      try {
        liveIndexRevisionValue = liveIndexRevision(this.database);
        const row = matchingLiveResult(this.database, liveIndexRevisionValue);
        const bridge = row && parseLiveBridge(row.bridge);
        if (row && bridge) cached = {
          bridge, body: liveBody(row.body, effective),
          holdingQuoteRevision: readHoldingQuotes(this.database, { revision: row.revision })?.holdingQuoteRevision,
        };
      } catch { /* A missing/broken index never hides the authoritative source. */ }
      const version = { liveIndexRevision: liveIndexRevisionValue };
      if (!cached) return JSON.stringify({ ...this.reads.getBootstrap(), ...version });
      const fields = this.bootstrapFields(new Map<string, string>(cached.bridge));
      return JSON.stringify({ ...fields, ...version, holdingQuoteRevision: cached.holdingQuoteRevision })
        .slice(0, -1) + "," + cached.body.slice(1);
    }).facts;
  }

  /** Complete single-account/security source history in one SQLite read snapshot. */
  getLibraryScope(scope: LibraryScope): LibraryScopeBootstrap {
    return readLibraryScope({
      database: this.database,
      review: this.review,
      migration: this.migration,
      reads: this.reads,
      invalidLibraryScope: () => new InvalidLibraryScopeError(),
    }, scope);
  }

  getRecallEvidenceFacts() {
    if (this.database.isTransaction) throw new Error("Evidence facts require an independent read transaction");
    return new RecallEvidenceIndex(this.database).capture(() => ({ executions: this.reads.getExecutions().filter(e => e.source.platform !== "demo"), importHistory: this.reads.getImportHistory() }));
  }

  getReviews(bridge?: ReadonlyMap<string, string>): EpisodeReviewRecord[] {
    const legacy = this.review.getLegacyReviews();
    const completions = this.review.getFormalRecallCompletions();
    if (completions.length === 0) return legacy;
    const instrumentIdsByEpisode = bridge ?? new Map(
      buildTradeEpisodes(this.reads.getExecutions()).map((episode) => [episode.id, episode.instrument.id] as const),
    );
    return bridgeRecallCompletions(legacy, completions, instrumentIdsByEpisode);
  }

  getReview(episodeId: string): EpisodeReviewRecord | undefined {
    if (typeof episodeId !== "string" || episodeId.length === 0) return undefined;
    return new RecallEvidenceIndex(this.database).capture(() => this.readReview(episodeId)).facts;
  }

  private readReview(episodeId: string): EpisodeReviewRecord | undefined {
    const row = this.review.getReviewRow(episodeId);
    const legacy = row.review_json ? parseJson<EpisodeReviewRecord>(row.review_json, "review") : undefined;
    if (!row.finalized_json) return legacy;
    const finalized = parseJson<Record<string, unknown>>(row.finalized_json, "finalized recall document");
    if (finalized.status !== "completed" || typeof finalized.completedAt !== "string") return legacy;
    const completion = {
      episodeId,
      updatedAt: typeof finalized.updatedAt === "string" ? finalized.updatedAt : finalized.completedAt,
    };
    if (legacy) return bridgeRecallCompletion(legacy, completion, legacy.instrumentId);

    // A corrected opening can invalidate the episode without changing the execution IDs.
    // Use the IDs only to narrow the search. Older completion markers keep them in the draft.
    const rows = this.review.getRecallExecutionRows(episodeId);
    const episode = buildTradeEpisodes(sortExecutions(rows.map(mapExecutionRow))).find(item => item.id === episodeId);
    return bridgeRecallCompletion(undefined, completion, episode?.instrument.id);
  }
}
