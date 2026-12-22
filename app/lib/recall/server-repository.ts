import { getRecallExitDecisions, validateRecallExitEvaluations } from "./exit-evaluations";
import { rebuildRecallEvaluationProjections } from "./evaluation-projections";
import { rebuildRecallManualEvaluationProjections } from "./manual-evaluation-projections";
import { retainRecallActualMetrics } from "./metric-retention";
import { rebuildRecallMetricProjections } from "./metric-projections";
import "server-only";

import { confirmRecallRetainedState } from "./retained-bundles";
import { rebuildRecallPlanProjections } from "./plan-projections";
import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";

import { withSqliteTransaction } from "../../../db/sqlite";
import { applyMonthlyHistoryEvidence, selectMonthlyEvidenceHistory } from "../import/statement-evidence";
import { buildTradeEpisodes } from "../trades/episodes";
import type { TradeEpisode } from "../trades/types";
import { getSqliteStore } from "../storage/sqlite-store";
import {
  cloneRecallDocument,
  completeRecallDocument,
  RecallValidationError,
  validateRecallDocument,
} from "./document";
import { reconcileRecallManualEvaluationAssociations, validateRecallManualEvaluationEvidenceChanges, validateRecallManualEvaluations } from "./manual-evaluations";
import { summarizeRecallDocument, type RecallReviewSummary } from "./summary";
import type {
  RecallCompletedVersion,
  RecallDocument,
  RecallSaveInput,
  RecallSaveResult,
} from "./types";
import type { RecallStrategyBinding } from "./strategy-binding";

type Row = Record<string, unknown>;

export class RecallConflictError extends Error {
  readonly code = "conflict";

  constructor(message = "Recall document revision is stale") {
    super(message);
    this.name = "RecallConflictError";
  }
}

export class RecallNotFoundError extends Error {
  readonly code = "not-found";

  constructor(message: string) {
    super(message);
    this.name = "RecallNotFoundError";
  }
}

function parseDocument(value: unknown, field: string): RecallDocument {
  if (typeof value !== "string") throw new RecallValidationError(`${field} is invalid`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new RecallValidationError(`${field} is invalid JSON`);
  }
  validateRecallDocument(parsed);
  return parsed;
}

function serialize(document: RecallDocument): string {
  validateRecallDocument(document);
  return JSON.stringify(document);
}

function withoutLastCompleted(document: RecallDocument): RecallDocument {
  const draft = cloneRecallDocument(document);
  delete draft.lastCompleted;
  return draft;
}

function asFormal(document: RecallDocument): RecallCompletedVersion {
  const formal = withoutLastCompleted(document);
  delete formal.reconciliation;
  if (formal.status !== "completed" || !formal.completedAt) {
    throw new RecallValidationError("finalized recall document must be completed");
  }
  return formal as RecallCompletedVersion;
}

function formalFromRow(row: Row): RecallCompletedVersion | undefined {
  if (row.finalized_json === null || row.finalized_json === undefined) return undefined;
  const formal = parseDocument(row.finalized_json, "finalized recall document");
  if (formal.status !== "completed" || !formal.completedAt) {
    throw new RecallValidationError("stored finalized recall document is incomplete");
  }
  return asFormal(formal);
}

function rowDocument(row: Row): RecallDocument {
  const draft = parseDocument(row.draft_json, "draft recall document");
  const formal = formalFromRow(row);
  if (formal) draft.lastCompleted = formal;
  if (typeof row.revision === "number") draft.revision = row.revision;
  if (typeof row.updated_at === "string") draft.updatedAt = row.updated_at;
  validateRecallDocument(draft);
  return draft;
}

export function getRecallDocument(
  database: DatabaseSync,
  episodeId: string,
): RecallDocument | undefined {
  if (typeof episodeId !== "string" || episodeId.trim().length === 0) {
    throw new RecallValidationError("episodeId is required");
  }
  const row = database
    .prepare("select episode_id, draft_json, finalized_json, revision, updated_at from recall_documents where episode_id = ?")
    .get(episodeId) as Row | undefined;
  return row ? rowDocument(row) : undefined;
}

export const loadRecallDocument = getRecallDocument;

type AuthoritativeEpisodeCache = {
  instance: string;
  version: number;
  instruments: TradeEpisode["instrument"][];
  entries: Map<string, TradeEpisode>;
};

const AUTHORITATIVE_EPISODE_CACHE_LIMIT = 16;

// One bounded LRU per connection.  The facts version is checked again
// immediately before the write so qualification can happen outside the lock.
// A facts-version or execution-instrument change invalidates every entry: a
// single episode can be affected by monthly evidence or a shared instrument
// projection, so retaining unrelated entries would be unsound.
const authoritativeEpisodeCache = new WeakMap<DatabaseSync, AuthoritativeEpisodeCache>();

function cacheFor(database: DatabaseSync, head: EvidenceVersion, instruments: TradeEpisode["instrument"][]): AuthoritativeEpisodeCache {
  let cache = authoritativeEpisodeCache.get(database);
  if (!cache || cache.instance !== head.instance || cache.version !== head.factsVersion || !isDeepStrictEqual(cache.instruments, instruments)) {
    cache = { instance: head.instance, version: head.factsVersion, instruments, entries: new Map() };
    authoritativeEpisodeCache.set(database, cache);
  }
  return cache;
}

function clearAuthoritativeEpisodeCache(database: DatabaseSync): void {
  authoritativeEpisodeCache.get(database)?.entries.clear();
}

function cachedExecutionInstruments(database: DatabaseSync): TradeEpisode["instrument"][] | undefined {
  return authoritativeEpisodeCache.get(database)?.instruments;
}

type EvidenceVersion = { instance: string; factsVersion: number };

function evidenceFactsVersion(database: DatabaseSync): EvidenceVersion | undefined {
  const table = database.prepare("select 1 from sqlite_master where type='table' and name='recall_evidence_head'").get();
  if (!table) return undefined;
  const row = database.prepare("select instance, rule, facts_version from recall_evidence_head where id=1").get() as Row | undefined;
  if (row?.rule !== "recall-v1" || typeof row.instance !== "string" || !row.instance ||
      typeof row.facts_version !== "number" || !Number.isSafeInteger(row.facts_version) || row.facts_version <= 0) return undefined;
  return { instance: row.instance, factsVersion: row.facts_version };
}

function dataVersion(database: DatabaseSync) {
  return database.prepare("pragma data_version").get()?.data_version;
}

function currentEpisode(database: DatabaseSync, document: RecallDocument, head: EvidenceVersion | undefined): TradeEpisode {
  const { episodeId } = document;
  const store = getSqliteStore(database);
  // Keep the instrument projection used by execution reads, including its
  // JSON validation. Lookup metadata that does not affect a fill is ignored.
  const instruments = head ? store.getExecutionInstruments() : undefined;
  const cache = head && instruments ? cacheFor(database, head, instruments) : undefined;
  if (cache) {
    const cached = cache.entries.get(episodeId);
    if (cached) {
      // Map insertion order is the recency order for this bounded cache.
      cache.entries.delete(episodeId);
      cache.entries.set(episodeId, cached);
      return cached;
    }
  }

  let episode: TradeEpisode | undefined;
  const executionIds = [...new Set(document.decisions.flatMap(decision => decision.executionIds))];
  if (head && executionIds.length) {
    const scopes = database.prepare(`
      select distinct e.account, e.instrument_id from executions e
      where e.id in (select value from json_each(?))
        and coalesce(json_extract(evidence_json, '$.source.platform'), '') <> 'demo'
    `).all(JSON.stringify(executionIds)) as Row[];
    const scope = scopes.length === 1 ? scopes[0] : undefined;
    if (typeof scope?.account === "string" && typeof scope.instrument_id === "string") {
      const scoped = store.getLibraryScope({ accountId: scope.account, instrumentId: scope.instrument_id });
      episode = scoped.evidenceEpisodes.find(candidate => candidate.id === episodeId);
    }
  }
  if (!episode) {
    // Legacy documents may not retain execution ids. Preserve their behavior,
    // but keep demo rows out of the authoritative live evidence projection.
    const executions = applyMonthlyHistoryEvidence(
      store.getExecutions().filter(execution => execution.source.platform !== "demo"),
      selectMonthlyEvidenceHistory(store.getImportHistory()),
    );
    episode = buildTradeEpisodes(executions).find((candidate) => candidate.id === episodeId);
  }
  if (!episode) throw new RecallNotFoundError(`Unknown episode: ${episodeId}`);
  if (cache && instruments) {
    cache.entries.set(episodeId, episode);
    if (cache.entries.size > AUTHORITATIVE_EPISODE_CACHE_LIMIT) {
      const oldest = cache.entries.keys().next().value;
      if (typeof oldest === "string") cache.entries.delete(oldest);
    }
  }
  return episode;
}

function strategyBindingIdentityMatches(left: RecallStrategyBinding, right: RecallStrategyBinding): boolean {
  return left.strategyId === right.strategyId &&
    left.strategyVersionId === right.strategyVersionId &&
    left.strategyVersion === right.strategyVersion &&
    isDeepStrictEqual(left.rules, right.rules);
}

function validateStrategyBindingAgainstDatabase(
  database: DatabaseSync,
  binding: RecallStrategyBinding | undefined,
  previous: RecallStrategyBinding | undefined,
): void {
  if (!binding) return;
  const tables = database.prepare(
    "select count(*) as count from sqlite_master where type='table' and name in ('strategy_definitions','strategy_versions')",
  ).get() as Row | undefined;
  if (tables?.count !== 2) {
    throw new RecallValidationError("strategy binding requires the strategy version tables");
  }
  const row = database.prepare(`
    select v.strategy_id, v.version, v.rules_json, d.name, d.archived
    from strategy_versions v
    join strategy_definitions d on d.id = v.strategy_id
    where v.id = ?
  `).get(binding.strategyVersionId) as Row | undefined;
  if (!row) throw new RecallValidationError("strategy binding references an unknown immutable strategy version");
  if (row.strategy_id !== binding.strategyId) {
    throw new RecallValidationError("strategy binding strategyId does not match strategy version");
  }
  if (row.version !== binding.strategyVersion) {
    throw new RecallValidationError("strategy binding strategyVersion does not match strategy version");
  }
  let rules: unknown;
  try {
    rules = JSON.parse(String(row.rules_json));
  } catch {
    throw new RecallValidationError("strategy version rules are invalid JSON");
  }
  if (!isDeepStrictEqual(rules, binding.rules)) {
    throw new RecallValidationError("strategy binding rules must match the immutable strategy version snapshot");
  }

  const historicalIdentity = previous && strategyBindingIdentityMatches(previous, binding);
  if (historicalIdentity) {
    if (binding.name !== previous.name) {
      throw new RecallValidationError("strategy binding name cannot change for an existing version snapshot");
    }
    // A rename or archive after binding must not rewrite an existing snapshot.
    return;
  }
  if (Number(row.archived) !== 0) {
    throw new RecallValidationError("new strategy bindings require an active strategy");
  }
  if (row.name !== binding.name) {
    throw new RecallValidationError("strategy binding name does not match the strategy definition");
  }
}

function validateStrategyExitIdentity(document: RecallDocument, episode: TradeEpisode | undefined): void {
  const checks = document.strategyBinding?.exitChecks;
  if (!checks?.length) return;
  if (!episode) throw new RecallNotFoundError("Recall episode is required for strategy exit checks");
  const exits = new Map(getRecallExitDecisions(document, episode).map(exit => [exit.decisionId, exit.executionIds]));
  for (const check of checks) {
    const executions = exits.get(check.decisionId);
    if (!executions || executions.length !== check.executionIds.length ||
        !executions.every(id => check.executionIds.includes(id))) {
      throw new RecallValidationError("strategy exit must match every authoritative closing execution of the decision");
    }
    if (check.comparedPlanVersionId !== null &&
        !document.plans?.versions.some(version => version.id === check.comparedPlanVersionId)) {
      throw new RecallValidationError("strategy exit references an unknown plan version");
    }
  }
}

export function saveRecallDocument(
  database: DatabaseSync,
  input: RecallSaveInput,
): RecallSaveResult {
  try {
    if (!input || typeof input !== "object") throw new RecallValidationError("recall save input is invalid");
    validateRecallDocument(input.document);
    if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0) {
      throw new RecallValidationError("expectedRevision must be a non-negative integer");
    }

    // Qualification is intentionally outside the write transaction. The short
    // transaction below rechecks both CAS versions before writing.
    const existingBefore = database
      .prepare("select episode_id, draft_json, finalized_json, revision, updated_at from recall_documents where episode_id = ?")
      .get(input.document.episodeId) as Row | undefined;
    const revisionBefore = existingBefore && typeof existingBefore.revision === "number" ? existingBefore.revision : 0;
    // Reject an already-stale request before qualifying the episode. This
    // preserves the CAS contract even when the episode was concurrently
    // deleted or its evidence is no longer discoverable.
    if (revisionBefore !== input.expectedRevision) throw new RecallConflictError();
    const previousBefore = existingBefore ? rowDocument(existingBefore) : undefined;
    let draft = cloneRecallDocument(input.document);
    delete draft.lastCompleted;
    draft = reconcileRecallManualEvaluationAssociations(draft);
    const needsEpisode = input.finalize === true || Boolean(draft.exitEvaluations?.drafts.length) ||
      Boolean(draft.manualEvaluations?.drafts.length) || Boolean(draft.plans?.drafts.length) ||
      Boolean(draft.strategyBinding?.exitChecks?.length) ||
      (draft.retainedBundles ?? []).some(bundle => !previousBefore?.retainedBundles?.some(old => old.id === bundle.id));
    const before = needsEpisode ? dataVersion(database) : undefined;
    const facts = needsEpisode ? evidenceFactsVersion(database) : undefined;
    const authoritativeEpisode = needsEpisode ? currentEpisode(database, draft, facts) : undefined;

    return withSqliteTransaction(database, () => {
      const existing = database
        .prepare("select episode_id, draft_json, finalized_json, revision, updated_at from recall_documents where episode_id = ?")
        .get(input.document.episodeId) as Row | undefined;
      const currentRevision = existing && typeof existing.revision === "number" ? existing.revision : 0;
      if (currentRevision !== input.expectedRevision || currentRevision !== revisionBefore) {
        throw new RecallConflictError();
      }
      if (needsEpisode) {
        const current = evidenceFactsVersion(database);
        // Legacy databases lack an evidence head. Display-name changes also
        // bypass facts_version. Recheck those only on a concurrent commit.
        const changed = facts?.instance !== current?.instance || facts?.factsVersion !== current?.factsVersion;
        if (changed || (before !== dataVersion(database) && (!facts || !isDeepStrictEqual(
          cachedExecutionInstruments(database), getSqliteStore(database).getExecutionInstruments(),
        )))) throw new RecallConflictError("Recall evidence changed while the document was being qualified");
      }

      // Finalization is an explicit command. An edited completed draft can be
      // autosaved without replacing the last formal version.
      const finalize = input.finalize === true;
      let formal: RecallCompletedVersion | undefined = existing ? formalFromRow(existing) : undefined;
      const previous = existing ? rowDocument(existing) : undefined;
      validateStrategyBindingAgainstDatabase(database, draft.strategyBinding, previous?.strategyBinding);
      validateStrategyExitIdentity(draft, authoritativeEpisode);
      validateRecallExitEvaluations(draft, authoritativeEpisode);
      validateRecallManualEvaluations(draft);
      validateRecallManualEvaluationEvidenceChanges(previous, draft);
      confirmRecallRetainedState(previous, draft, authoritativeEpisode, currentRevision + 1);
      retainRecallActualMetrics(previous, draft);
      if (finalize) {
        // The server is the authority for closed/open status. The request cannot
        // turn an open episode into a completed record by setting a boolean.
        const episode = authoritativeEpisode;
        if (!episode) throw new RecallNotFoundError(`Unknown episode: ${input.document.episodeId}`);
        draft = completeRecallDocument(draft, episode, draft.completedAt ?? new Date().toISOString());
        formal = asFormal(draft);
      }
      const nextRevision = currentRevision + 1;
      draft.revision = nextRevision;
      draft.updatedAt = new Date().toISOString();
      if (finalize && formal) {
        formal.revision = nextRevision;
        formal.updatedAt = draft.updatedAt;
        formal = asFormal(formal);
      }
      const draftJson = serialize(withoutLastCompleted(draft));
      const formalJson = formal ? serialize(formal) : null;
      database.prepare(`
        insert into recall_documents (episode_id, draft_json, finalized_json, revision, updated_at)
        values (?, ?, ?, ?, ?)
        on conflict(episode_id) do update set
          draft_json = excluded.draft_json,
          finalized_json = coalesce(excluded.finalized_json, recall_documents.finalized_json),
          revision = excluded.revision,
          updated_at = excluded.updated_at
      `).run(draft.episodeId, draftJson, formalJson, nextRevision, draft.updatedAt);
      rebuildRecallPlanProjections(database, draft, "draft");
      rebuildRecallEvaluationProjections(database, draft, "draft");
      rebuildRecallManualEvaluationProjections(database, draft, "draft");
      rebuildRecallMetricProjections(database, draft, "draft");
      if (finalize && formal) { rebuildRecallPlanProjections(database, formal, "formal"); rebuildRecallEvaluationProjections(database, formal, "formal"); rebuildRecallManualEvaluationProjections(database, formal, "formal"); rebuildRecallMetricProjections(database, formal, "formal"); }
      if (formal) draft.lastCompleted = formal;
      validateRecallDocument(draft);
      return { document: draft, revision: nextRevision };
    });
  } catch (error) {
    clearAuthoritativeEpisodeCache(database);
    throw error;
  }
}

export const putRecallDocument = saveRecallDocument;

/** Read current drafts only; old formal image/candle payloads never leave this layer. */
export function listRecallReviewSummaries(database: DatabaseSync): RecallReviewSummary[] {
  const rows = database.prepare(
    "select draft_json, updated_at from recall_documents order by updated_at desc, episode_id asc",
  ).all() as Row[];
  return rows.map(row => {
    const document = parseDocument(row.draft_json, "draft recall document");
    if (typeof row.updated_at === "string") document.updatedAt = row.updated_at;
    return summarizeRecallDocument(document);
  });
}
