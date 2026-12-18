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

// One entry per connection; the transaction lock protects both the version
// and the instrument snapshot from concurrent writers during qualification.
const authoritativeEpisodeCache = new WeakMap<DatabaseSync, CachedAuthoritativeEpisode>();

function currentEpisode(database: DatabaseSync, episodeId: string): TradeEpisode {
  const table = database.prepare("select 1 from sqlite_master where type='table' and name='recall_evidence_head'").get();
  const head = table ? database.prepare("select instance, rule, facts_version from recall_evidence_head where id=1").get() as Row | undefined : undefined;
  const usable = head && typeof head.instance === "string" && head.instance.length > 0 &&
    head.rule === "recall-v1" && typeof head.facts_version === "number" &&
    Number.isSafeInteger(head.facts_version) && head.facts_version > 0;
  const store = getSqliteStore(database);
  const instruments = usable ? store.getExecutionInstruments() : undefined;
  const cached = authoritativeEpisodeCache.get(database);
  if (usable && cached && cached.episodeId === episodeId && cached.instance === head.instance &&
      cached.version === head.facts_version && isDeepStrictEqual(cached.instruments, instruments)) return cached.episode;
  authoritativeEpisodeCache.delete(database);
  // Match bootstrap's authoritative evidence projection before comparing a
  // capture. This is a pure read overlay, not a relaxation of capture checks.
  const executions = applyMonthlyHistoryEvidence(store.getExecutions(), selectMonthlyEvidenceHistory(store.getImportHistory()));
  const episode = buildTradeEpisodes(executions).find((candidate) => candidate.id === episodeId);
  if (!episode) throw new RecallNotFoundError(`Unknown episode: ${episodeId}`);
  if (usable && instruments !== undefined) authoritativeEpisodeCache.set(database, {
    episodeId, instance: head.instance as string, version: head.facts_version as number, instruments, episode,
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

    // Acquire SQLite's write lock before reading the revision. A read followed
    // by a later transaction would let two processes pass the same CAS check.
    return withSqliteTransaction(database, () => {
      const existing = database
        .prepare("select episode_id, draft_json, finalized_json, revision, updated_at from recall_documents where episode_id = ?")
        .get(input.document.episodeId) as Row | undefined;
      const currentRevision = existing && typeof existing.revision === "number" ? existing.revision : 0;
      if (currentRevision !== input.expectedRevision) {
        throw new RecallConflictError();
      }

      // Finalization is an explicit command. An edited completed draft can be
      // autosaved without replacing the last formal version.
      const finalize = input.finalize === true;
      let draft = cloneRecallDocument(input.document);
      let formal: RecallCompletedVersion | undefined = existing ? formalFromRow(existing) : undefined;
      // The client cannot replace the formal copy by echoing a different
      // `lastCompleted` value in an autosave payload.
      delete draft.lastCompleted;
      const previous = existing ? rowDocument(existing) : undefined;
      draft = reconcileRecallManualEvaluationAssociations(draft);
      const needsEpisode = finalize || Boolean(draft.exitEvaluations?.drafts.length) || Boolean(draft.manualEvaluations?.drafts.length) || Boolean(draft.plans?.drafts.length) || (draft.retainedBundles ?? []).some(b => !previous?.retainedBundles?.some(old => old.id === b.id));
      const authoritativeEpisode = needsEpisode ? currentEpisode(database, draft.episodeId) : undefined;
      validateRecallExitEvaluations(draft, authoritativeEpisode);
      validateRecallManualEvaluations(draft);
      validateRecallManualEvaluationEvidenceChanges(previous, draft);
      confirmRecallRetainedState(previous, draft, authoritativeEpisode, currentRevision + 1);
      retainRecallActualMetrics(previous, draft);
      if (finalize) {
        // The server is the authority for closed/open status. The request cannot
        // turn an open episode into a completed record by setting a boolean.
        const episode = authoritativeEpisode ?? currentEpisode(database, input.document.episodeId);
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
