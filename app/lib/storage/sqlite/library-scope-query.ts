import "server-only";

import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { SQLITE_MIGRATIONS } from "../../../../db/sqlite-schema";
import { compareExecutions, sortExecutions } from "../../import/execution-reconciliation";
import { isMonthlyEvidenceScope } from "../../import/monthly-statement";
import type { TagSuggestionRecord } from "../../insights/types";
import { buildRecallEvidenceEpisodes } from "../../recall/evidence-episodes";
import { validateRecallDocument } from "../../recall/document";
import { summarizeRecallDocument } from "../../recall/summary";
import type { RecallDocument } from "../../recall/types";
import { canonicalInstrumentId, instrumentDisplayName } from "../../instruments/display-name";
import { buildTradeEpisodes } from "../../trades/episodes";
import type { ImportHistoryEntry } from "../import-history";
import { readLibraryAccountDirectory } from "../library-account-directory";
import type { MarketDataJob } from "../market-data-jobs";
import { bridgeRecallCompletions } from "../recall-completion-bridge";
import { canonicalRecord } from "../trade-revisions";
import type { LibraryScope, LibraryScopeBootstrap, StorageBootstrap } from "../sqlite-contracts";
import { RecallEvidenceIndex } from "../../recall/evidence-index";
import { projectImportHistoryMonthly } from "./execution-evidence";
import { mapExecutionRow, mapReviewStateRow } from "./row-mappers";
import { marketCurrency } from "../market-currency";
import type { InstrumentRepo } from "./instrument-repo";
import type { SettingsRepo } from "./settings-repo";
import type { ReviewRecallRepo } from "./review-recall-repo";
import type { BrowserMigrationService } from "./browser-migration-service";
import { type Row, parseJson } from "./values";

type LibraryScopeReads = Pick<InstrumentRepo, "getInstrumentMetadata">
  & Pick<SettingsRepo, "getSettings">;

type LibraryScopeReview = Pick<ReviewRecallRepo, "getLegacyReviews" | "getFormalRecallCompletions">;

type LibraryScopeMigration = Pick<BrowserMigrationService, "getLatestMigration">;

export type LibraryScopeQueryDependencies = {
  database: DatabaseSync;
  review: LibraryScopeReview;
  migration: LibraryScopeMigration;
  reads: LibraryScopeReads;
  invalidLibraryScope: () => Error;
};

/** Read one account/security history without coupling the workspace query service to its details. */
export function getLibraryScope(
  { database, review, migration, reads, invalidLibraryScope }: LibraryScopeQueryDependencies,
  scope: LibraryScope,
): LibraryScopeBootstrap {
  if (!scope || typeof scope.accountId !== "string" || !scope.accountId.trim() || scope.accountId !== scope.accountId.trim() || scope.accountId.length > 500 || scope.accountId === "all" || typeof scope.instrumentId !== "string" || scope.instrumentId.length > 200 || !isMonthlyEvidenceScope(scope))
    throw invalidLibraryScope();
  const ownedTransaction = !database.isTransaction;
  if (ownedTransaction)
    database.exec("BEGIN");
  try {
    const instruments = reads.getInstrumentMetadata([scope.instrumentId]);
    const separator = scope.instrumentId.indexOf(":");
    const market = scope.instrumentId.slice(0, separator), symbol = scope.instrumentId.slice(separator + 1);
    const instrument = instruments[0] ?? {
      id: scope.instrumentId, market, symbol, name: instrumentDisplayName(symbol, market), currency: marketCurrency(market)
    };
    const rows = database.prepare("select e.*, i.symbol, i.name, i.market, i.currency, i.metadata_json, i.localized_name_json from executions e join instruments i on i.id=e.instrument_id where e.account=? and e.instrument_id=? and coalesce(json_extract(e.evidence_json, '$.source.platform'), '') <> 'demo'").all(scope.accountId, scope.instrumentId) as Row[];
    const executions = rows.map(mapExecutionRow).sort(compareExecutions);
    // Keep complete account documents: empty months and cash/IPO reversal chains
    // are evidence too. Never narrow their headers into invented scoped imports.
    const imports = database.prepare(`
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
      throw invalidLibraryScope();
    if (!instruments.length)
      instruments.push(instrument);
    // Monthly inventory/IPO evidence can change an opening episode identity.
    // Read both current effective IDs and original IDs, preserving existing
    // drafts and legacy reviews without broadening into other securities.
    const episodes = buildTradeEpisodes(executions);
    // IPO events can be carried by another account trading this security.
    // Resolve document replacement before filtering: a newer full statement
    // for another account can supersede a matching older document.
    const peers = database.prepare(`
        select e.*, i.symbol, i.name, i.market, i.currency, i.metadata_json, i.localized_name_json
        from executions e join instruments i on i.id=e.instrument_id
        where e.instrument_id=? and e.account is not ?
          and coalesce(json_extract(e.evidence_json, '$.source.platform'), '') <> 'demo'
      `).all(scope.instrumentId, scope.accountId) as Row[];
    const monthlyRows = database.prepare(`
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
    const legacy = review.getLegacyReviews(scopedEpisodeIds);
    const recallRows = database.prepare("select episode_id,draft_json,updated_at from recall_documents where episode_id in (select value from json_each(?)) order by updated_at desc,episode_id").all(episodeIds) as Row[];
    const completions = review.getFormalRecallCompletions(scopedEpisodeIds);
    const reviews = bridgeRecallCompletions(legacy, completions, new Map([...episodes, ...evidenceEpisodes].map(e => [e.id, e.instrument.id])));
    const reviewStates = (database.prepare("select episode_id,cursor_json,drawings_json from reviews where episode_id in (select value from json_each(?)) and cursor_json is not null order by episode_id").all(episodeIds) as Row[]).map(mapReviewStateRow);
    const tagSuggestions = (database.prepare("select evidence_json from tag_suggestions where episode_id in (select value from json_each(?)) order by id").all(episodeIds) as Row[]).map(row => parseJson<TagSuggestionRecord>(row.evidence_json, "tag suggestion"));
    const marketDataJobs = (database.prepare("select progress_json from market_data_jobs where instrument_id=? order by id").all(scope.instrumentId) as Row[]).map(row => parseJson<MarketDataJob>(row.progress_json, "market data job"));
    const recallSummaries = recallRows.map(row => {
      const document = parseJson<RecallDocument>(row.draft_json, "draft recall document");
      validateRecallDocument(document);
      if (typeof row.updated_at === "string")
        document.updatedAt = row.updated_at;
      return summarizeRecallDocument(document);
    });
    // Only compact identity/source columns cross this directory boundary;
    // verified IPO contracts alone trigger a bounded row-evidence lookup.
    const accountDirectory = readLibraryAccountDirectory(database);
    if (!accountDirectory.some(entry => entry.id === scope.accountId))
      accountDirectory.push({ id: scope.accountId, label: scope.accountId, natures: ['unknown'] });
    accountDirectory.sort((a, b) => a.id.localeCompare(b.id));
    const accountAliases = (database.prepare(`select a.operation_id,a.alias_kind,a.old_id,a.new_id from tradingview_account_migration_aliases a join tradingview_account_migration_operations o on o.operation_id=a.operation_id where a.alias_kind='account' and o.operation_kind='commit' and o.status='committed' order by a.operation_id,a.old_id`).all() as Row[]).map(row => ({
      operationId: String(row.operation_id), kind: 'account' as const, oldId: String(row.old_id), newId: String(row.new_id)
    }));
    const bootstrap: StorageBootstrap = {
      schemaVersion: SQLITE_MIGRATIONS.at(-1)?.version ?? 0, migration: migration.getLatestMigration(), executions, importHistory, instruments, reviews, reviewStates, tagSuggestions, marketDataJobs, settings: reads.getSettings(), recallEvidenceTokens: [new RecallEvidenceIndex(database).token({ account: scope.accountId, instrument: scope.instrumentId })]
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
      database.exec("COMMIT");
    return result;
  }
  catch (error) {
    if (ownedTransaction && database.isTransaction)
      database.exec("ROLLBACK");
    throw error;
  }
}
