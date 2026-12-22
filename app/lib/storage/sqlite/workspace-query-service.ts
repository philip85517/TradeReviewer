import "server-only";

import { readMarketBadges } from "../live-market-badges";
import { liveBody, liveIndexRevision, matchingLiveDetail, matchingLiveDirectory, matchingLiveResult, parseLiveBridge, parsePublishedJson, readHoldingQuotes, readLiveFillPage, type LiveFillPageOptions } from "../live-index-store";
import { isLiveCatalog, isLiveDetail } from "../live-projection-guards";
import type { LiveDetail } from "../../trades/live-directory";
import { buildRecallEvidenceEpisodes } from "../../recall/evidence-episodes";
import { RecallEvidenceIndex } from "../../recall/evidence-index";

import { canonicalRecord } from "../trade-revisions";
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { SQLITE_MIGRATIONS } from "../../../../db/sqlite-schema";
import { compareExecutions, sortExecutions } from "../../import/execution-reconciliation";
import type { TagSuggestionRecord } from "../../insights/types";
import { summarizeRecallDocument } from "../../recall/summary";
import { listRecallReviewSummaries } from "../../recall/server-repository";
import { validateRecallDocument } from "../../recall/document";
import type { RecallDocument } from "../../recall/types";
import type { EpisodeReviewRecord } from "../../reviews/types";
import type { ImportHistoryEntry } from "../import-history";
import { isMonthlyEvidenceScope } from "../../import/monthly-statement";
import { canonicalInstrumentId, instrumentDisplayName } from "../../instruments/display-name";
import type { MarketDataJob } from "../market-data-jobs";
import { readLibraryAccountDirectory } from "../library-account-directory";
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
import { projectImportHistoryMonthly } from "./execution-evidence";
import { mapExecutionRow, mapReviewStateRow } from "./row-mappers";
import { marketCurrency, type InstrumentRepo } from "./instrument-repo";
import type { SettingsRepo } from "./settings-repo";
import type { MarketDataRepo } from "./market-data-repo";
import type { ReviewRecallRepo } from "./review-recall-repo";
import type { ExecutionImportRepo } from "./execution-import-repo";
import type { BrowserMigrationService } from "./browser-migration-service";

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

// Store instances are request-scoped. Share only the verified directory row
// (strings) and its seal across requests on the same SQLite connection.
type VerifiedDirectory = {
  stamp: string;
  row: NonNullable<ReturnType<typeof matchingLiveDirectory>>;
  fields: {
    instruments: ReturnType<WorkspaceReads["getInstruments"]>;
    reviews: ReturnType<WorkspaceReads["getReviews"]>;
    recallSummaries: ReturnType<typeof listRecallReviewSummaries>;
  };
  liveDirectoryRevision: string;
};

const verifiedDirectories = new WeakMap<DatabaseSync, VerifiedDirectory>();

// `readLiveFillPage` keys its filtered-publication cache by the verified row
// object.  Keep that identity only when every publication component is equal;
// comparing just digest/revision would allow a damaged or mixed-version row to
// borrow decoded fills from another publication.
function sameDirectoryPublication(
  left: VerifiedDirectory["row"],
  right: VerifiedDirectory["row"],
): boolean {
  return left.revision === right.revision
    && left.bridge === right.bridge
    && left.body === right.body
    && left.digest === right.digest;
}

function directoryStamp(db: DatabaseSync): string {
  // Cover instruments, reviews, recall_documents and the projection itself.
  // Unrelated writes conservatively expire this single-entry cache too.
  const row = db.prepare(`SELECT total_changes() AS local, data_version AS external, schema_version AS schema
    FROM pragma_data_version, pragma_schema_version`).get()!;
  return JSON.stringify(row);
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
  private directorySnapshot(stamp?: string, previous?: VerifiedDirectory) {
    const revision = liveIndexRevision(this.database);
    const row = matchingLiveDirectory(this.database, revision);
    if (!row) return null;
    const bridge = parseLiveBridge(row.bridge);
    if (!bridge) return null;
    const fields = {
      instruments: this.reads.getInstruments(),
      reviews: this.reads.getReviews(new Map(bridge)),
      recallSummaries: listRecallReviewSummaries(this.database),
    };
    const liveDirectoryRevision = createHash("sha256").update(row.digest)
      .update(JSON.stringify(fields)).digest("hex");
    // Reuse the immutable publication object only after reading and comparing
    // the complete row.  Static fields above are deliberately re-read on an
    // invalidated stamp, so reviews/instrument names still get a new revision.
    const publication = previous && sameDirectoryPublication(previous.row, row)
      ? previous.row
      : row;
    const snapshot = { row: publication, fields, liveDirectoryRevision };
    if (stamp !== undefined && stamp === directoryStamp(this.database)) {
      verifiedDirectories.set(this.database, { stamp, ...snapshot });
    }
    return snapshot;
  }

  private verifiedDirectory(cacheable: boolean) {
    // Never reuse or publish results inside a caller transaction that could roll back.
    const stamp = cacheable ? directoryStamp(this.database) : undefined;
    const cached = cacheable ? verifiedDirectories.get(this.database) : undefined;
    // A stamp miss (including an unrelated write) revalidates static fields;
    // directorySnapshot may still retain the publication row when all four
    // sealed row components are unchanged.
    return cached && cached.stamp === stamp ? cached : this.directorySnapshot(stamp, cached);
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
    if (!scope || typeof scope.accountId !== "string" || !scope.accountId.trim() || scope.accountId !== scope.accountId.trim() || scope.accountId.length > 500 || scope.accountId === "all" || typeof scope.instrumentId !== "string" || scope.instrumentId.length > 200 || !isMonthlyEvidenceScope(scope))
      throw new InvalidLibraryScopeError();
    const ownedTransaction = !this.database.isTransaction;
    if (ownedTransaction)
      this.database.exec("BEGIN");
    try {
      const instruments = this.reads.getInstrumentMetadata([scope.instrumentId]);
      const separator = scope.instrumentId.indexOf(":");
      const market = scope.instrumentId.slice(0, separator), symbol = scope.instrumentId.slice(separator + 1);
      const instrument = instruments[0] ?? {
        id: scope.instrumentId, market, symbol, name: instrumentDisplayName(symbol, market), currency: marketCurrency(market)
      };
      const rows = this.database.prepare("select e.*, i.symbol, i.name, i.market, i.currency, i.metadata_json, i.localized_name_json from executions e join instruments i on i.id=e.instrument_id where e.account=? and e.instrument_id=? and coalesce(json_extract(e.evidence_json, '$.source.platform'), '') <> 'demo'").all(scope.accountId, scope.instrumentId) as Row[];
      const executions = rows.map(mapExecutionRow).sort(compareExecutions);
      // Keep complete account documents: empty months and cash/IPO reversal chains
      // are evidence too. Never narrow their headers into invented scoped imports.
      const imports = this.database.prepare(`
    with target_batches(batch_id) as (
      select e.import_batch_id
      from executions e
      where e.account=? and e.instrument_id=? and e.import_batch_id is not null
      union
      select b.id
      from import_batches b
      join (
        select distinct json_extract(e.evidence_json,'$.source.fileFingerprint') as source_fingerprint
        from executions e
        where e.account=? and e.instrument_id=?
          and json_extract(e.evidence_json,'$.source.fileFingerprint') is not null
      ) f on f.source_fingerprint=b.source_fingerprint
      union
      select s.batch_id
      from import_batch_scopes s
      where s.account_id=?
    )
    select b.reconciliation_json, r.request_json as revision_request_json
    from target_batches t
    join import_batches b on b.id=t.batch_id
    left join trade_revisions r on r.id=b.id
    order by b.imported_at desc,b.id
   `).all(scope.accountId, scope.instrumentId, scope.accountId, scope.instrumentId, scope.accountId) as Row[];
      const importHistory = imports.map(row => projectImportHistoryMonthly(parseJson<ImportHistoryEntry>(row.reconciliation_json, "import history"), row.revision_request_json));
      const matching = (v: {
        accountId: string;
        symbol?: string;
        market?: string;
      }) => v.accountId === scope.accountId && v.symbol !== undefined && v.market !== undefined && canonicalInstrumentId(v.symbol, v.market) === scope.instrumentId;
      if (!executions.length && !importHistory.some(h => h.monthly && ([...h.monthly.positions, ...h.monthly.events].some(matching) || h.monthly.evidenceScope?.accountId === scope.accountId && h.monthly.evidenceScope.instrumentId === scope.instrumentId)))
        throw new InvalidLibraryScopeError();
      if (!instruments.length)
        instruments.push(instrument);
      // Monthly inventory/IPO evidence can change an opening episode identity.
      // Read both current effective IDs and original IDs, preserving existing
      // drafts and legacy reviews without broadening into other securities.
      const episodes = buildTradeEpisodes(executions);
      // IPO events can be carried by another account trading this security.
      // Resolve document replacement before filtering: a newer full statement
      // for another account can supersede a matching older document.
      const peers = this.database.prepare(`
        select e.*, i.symbol, i.name, i.market, i.currency, i.metadata_json, i.localized_name_json
        from executions e join instruments i on i.id=e.instrument_id
        where e.instrument_id=? and e.account is not ?
          and coalesce(json_extract(e.evidence_json, '$.source.platform'), '') <> 'demo'
      `).all(scope.instrumentId, scope.accountId) as Row[];
      const monthlyRows = this.database.prepare(`
        select b.reconciliation_json, r.request_json as revision_request_json
        from (
          select distinct batch_id
          from import_batch_scopes
          where has_monthly=1
        ) s
        join import_batches b on b.id=s.batch_id
        left join trade_revisions r on r.id=b.id
        order by b.imported_at desc, b.id
      `).all() as Row[];
      const evidence = buildRecallEvidenceEpisodes({
        executions: sortExecutions([...executions, ...peers.map(mapExecutionRow)]),
        importHistory: monthlyRows.map(row => projectImportHistoryMonthly(
          parseJson<ImportHistoryEntry>(row.reconciliation_json, "import history"), row.revision_request_json,
        )),
      });
      const effectiveExecutions = evidence.effectiveExecutions.filter(e => e.accountId === scope.accountId && e.instrument.id === scope.instrumentId);
      const evidenceEpisodes = evidence.episodes.filter(e => e.accountId === scope.accountId && e.instrument.id === scope.instrumentId);
      const scopedEpisodeIds = [...new Set([...episodes.map(e => e.id), ...evidenceEpisodes.map(e => e.id)])];
      const episodeIds = JSON.stringify(scopedEpisodeIds);
      const legacy = this.review.getLegacyReviews(scopedEpisodeIds);
      const recallRows = this.database.prepare("select episode_id,draft_json,updated_at from recall_documents where episode_id in (select value from json_each(?)) order by updated_at desc,episode_id").all(episodeIds) as Row[];
      const completions = this.review.getFormalRecallCompletions(scopedEpisodeIds);
      const reviews = bridgeRecallCompletions(legacy, completions, new Map([...episodes, ...evidenceEpisodes].map(e => [e.id, e.instrument.id])));
      const reviewStates = (this.database.prepare("select episode_id,cursor_json,drawings_json from reviews where episode_id in (select value from json_each(?)) and cursor_json is not null order by episode_id").all(episodeIds) as Row[]).map(mapReviewStateRow);
      const tagSuggestions = (this.database.prepare("select evidence_json from tag_suggestions where episode_id in (select value from json_each(?)) order by id").all(episodeIds) as Row[]).map(row => parseJson<TagSuggestionRecord>(row.evidence_json, "tag suggestion"));
      const marketDataJobs = (this.database.prepare("select progress_json from market_data_jobs where instrument_id=? order by id").all(scope.instrumentId) as Row[]).map(row => parseJson<MarketDataJob>(row.progress_json, "market data job"));
      const recallSummaries = recallRows.map(row => {
        const document = parseJson<RecallDocument>(row.draft_json, "draft recall document");
        validateRecallDocument(document);
        if (typeof row.updated_at === 'string')
          document.updatedAt = row.updated_at;
        return summarizeRecallDocument(document);
      });
      // Only compact identity/source columns cross this directory boundary;
      // verified IPO contracts alone trigger a bounded row-evidence lookup.
      const accountDirectory = readLibraryAccountDirectory(this.database);
      if (!accountDirectory.some(entry => entry.id === scope.accountId))
        accountDirectory.push({ id: scope.accountId, label: scope.accountId, natures: ['unknown'] });
      accountDirectory.sort((a, b) => a.id.localeCompare(b.id));
      const accountAliases = (this.database.prepare(`select a.operation_id,a.alias_kind,a.old_id,a.new_id from tradingview_account_migration_aliases a join tradingview_account_migration_operations o on o.operation_id=a.operation_id where a.alias_kind='account' and o.operation_kind='commit' and o.status='committed' order by a.operation_id,a.old_id`).all() as Row[]).map(row => ({
        operationId: String(row.operation_id), kind: 'account' as const, oldId: String(row.old_id), newId: String(row.new_id)
      }));
      const bootstrap: StorageBootstrap = {
        schemaVersion: SQLITE_MIGRATIONS.at(-1)?.version ?? 0, migration: this.migration.getLatestMigration(), executions, importHistory, instruments, reviews, reviewStates, tagSuggestions, marketDataJobs, settings: this.reads.getSettings(), recallEvidenceTokens: [new RecallEvidenceIndex(this.database).token({ account: scope.accountId, instrument: scope.instrumentId })]
      };
      const payload = {
        scope: {
          accountId: scope.accountId, instrumentId: scope.instrumentId
        }, bootstrap, effectiveExecutions, evidenceEpisodes, accountDirectory, accountAliases, recallSummaries
      };
      const result = {
        ...payload, revision: createHash('sha256').update(canonicalRecord(payload)).digest('hex')
      };
      if (ownedTransaction)
        this.database.exec("COMMIT");
      return result;
    }
    catch (error) {
      if (ownedTransaction && this.database.isTransaction)
        this.database.exec("ROLLBACK");
      throw error;
    }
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
