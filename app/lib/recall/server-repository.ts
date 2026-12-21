import { validateRecallExitEvaluations } from "./exit-evaluations";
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

type CachedAuthoritativeEpisode = {
  episodeId: string;
  instance: string;
  version: number;
  instruments: TradeEpisode["instrument"][];
  episode: TradeEpisode;
};

// One entry per connection; the facts version is checked again immediately
// before the write so the expensive qualification can happen outside the lock.
const authoritativeEpisodeCache = new WeakMap<DatabaseSync, CachedAuthoritativeEpisode>();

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
  const cached = authoritativeEpisodeCache.get(database);
  if (head && cached && cached.episodeId === episodeId && cached.instance === head.instance &&
      cached.version === head.factsVersion && isDeepStrictEqual(cached.instruments, instruments)) return cached.episode;
  authoritativeEpisodeCache.delete(database);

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
  if (head && instruments) authoritativeEpisodeCache.set(database, {
    episodeId, instance: head.instance, version: head.factsVersion, instruments, episode,
  });
  return episode;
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
          authoritativeEpisodeCache.get(database)?.instruments, getSqliteStore(database).getExecutionInstruments(),
        )))) throw new RecallConflictError("Recall evidence changed while the document was being qualified");
      }

      // Finalization is an explicit command. An edited completed draft can be
      // autosaved without replacing the last formal version.
      const finalize = input.finalize === true;
      let formal: RecallCompletedVersion | undefined = existing ? formalFromRow(existing) : undefined;
      const previous = existing ? rowDocument(existing) : undefined;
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
    authoritativeEpisodeCache.delete(database);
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
