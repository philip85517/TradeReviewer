import type { DatabaseSync } from "node:sqlite";

import { withSqliteTransaction } from "../../../../db/sqlite";
import { normalizeDrawing, validateDrawing } from "../../chart/drawings";
import type { TagSuggestionRecord } from "../../insights/types";
import { createEmptyEpisodeReviewRecord, validReviewExtensions } from "../../reviews/review-metrics";
import type { EpisodeReviewRecord } from "../../reviews/types";
import type { EpisodeReviewState } from "../review-storage";
import type { RecallCompletionProjection } from "../recall-completion-bridge";
import { mapReviewStateRow } from "./row-mappers";
import type { InstrumentRepo } from "./instrument-repo";
import { asString, json, parseJson, type Row } from "./values";

export function validateReview(value: unknown): asserts value is EpisodeReviewRecord {
  if (!value || typeof value !== "object") throw new Error("Invalid review");
  const item = value as Partial<EpisodeReviewRecord>;
  if (item.version !== 1 || typeof item.episodeId !== "string" || typeof item.instrumentId !== "string" || typeof item.updatedAt !== "string" || !item.plan || !item.review || !Array.isArray(item.confirmedTagIds)) throw new Error("Invalid review");
  for (const field of ["thesis", "expectedPath", "invalidationCondition", "targetRange", "plannedRiskAmount"] as const) asString(item.plan[field], "review plan");
  for (const field of ["riskManagement", "psychology", "reusableRule"] as const) asString(item.review[field], "review");
  if (typeof item.review.completed !== "boolean" || item.confirmedTagIds.some((tag) => typeof tag !== "string")) throw new Error("Invalid review");
  if (!validReviewExtensions(item.review)) throw new Error("Invalid review extensions");
  json(item, "review");
}

export function validateReviewState(value: unknown): asserts value is EpisodeReviewState {
  if (!value || typeof value !== "object") throw new Error("Invalid review state");
  const state = value as EpisodeReviewState;
  if (state.version !== 2 || typeof state.episodeId !== "string" || typeof state.replayCursor !== "string" || !["15m", "1h", "4h", "1D", "1W"].includes(state.timeframe) || (state.activePanelTab !== "stats" && state.activePanelTab !== "notes") || !Array.isArray(state.drawings)) throw new Error("Invalid review state");
  for (const drawing of state.drawings) {
    if (!drawing || typeof drawing.id !== "string" || drawing.version !== 2 || drawing.episodeId !== state.episodeId || typeof drawing.name !== "string" || !Array.isArray(drawing.anchors) || !drawing.style || typeof drawing.style.color !== "string" || typeof drawing.style.lineWidth !== "number" || typeof drawing.style.opacity !== "number" || typeof drawing.zIndex !== "number" || typeof drawing.hidden !== "boolean" || typeof drawing.locked !== "boolean" || typeof drawing.createdAtCursor !== "string" || (drawing.visibleOn !== "all" && (!Array.isArray(drawing.visibleOn) || drawing.visibleOn.some((timeframe) => !["15m", "1h", "4h", "1D", "1W"].includes(timeframe)))) || !["pre-trade", "during-replay", "post-review"].includes(drawing.stage)) throw new Error("Invalid review drawing");
    try { validateDrawing(normalizeDrawing(drawing, state.episodeId, state.replayCursor, drawing.zIndex)); } catch { throw new Error("Invalid review drawing"); }
  }
}

export function validateTagSuggestion(value: unknown): asserts value is TagSuggestionRecord {
  if (!value || typeof value !== "object") throw new Error("Invalid tag suggestion");
  const item = value as Partial<TagSuggestionRecord>;
  if (item.version !== 1 || typeof item.id !== "string" || typeof item.episodeId !== "string" || typeof item.instrumentId !== "string" || typeof item.tagId !== "string" || !Array.isArray(item.evidence)) throw new Error("Invalid tag suggestion");
}

export class ReviewRecallRepo {
  constructor(private readonly database: DatabaseSync, private readonly instruments: InstrumentRepo) {}

  getLegacyReviews(episodeIds?: readonly string[]): EpisodeReviewRecord[] {
    return (this.database.prepare(`select review_json from reviews where review_json is not null ${episodeIds ? "and episode_id in (select value from json_each(?))" : ""} order by episode_id`).all(...(episodeIds ? [JSON.stringify(episodeIds)] : [])) as Row[])
      .map((row) => parseJson<EpisodeReviewRecord>(row.review_json, "review"));
  }

  getLegacyReview(episodeId: string): EpisodeReviewRecord | undefined {
    const row = this.database.prepare("select review_json from reviews where episode_id = ?").get(episodeId) as Row | undefined;
    return row?.review_json ? parseJson<EpisodeReviewRecord>(row.review_json, "review") : undefined;
  }

  getFormalRecallCompletions(episodeIds?: readonly string[]): RecallCompletionProjection[] {
    const rows = this.database
      .prepare(`select episode_id, finalized_json from recall_documents where finalized_json is not null ${episodeIds ? "and episode_id in (select value from json_each(?))" : ""} order by episode_id`)
      .all(...(episodeIds ? [JSON.stringify(episodeIds)] : [])) as Row[];
    return rows.flatMap((row) => {
      const finalized = parseJson<Record<string, unknown>>(row.finalized_json, "finalized recall document");
      if (finalized.status !== "completed" || typeof finalized.completedAt !== "string") return [];
      return [{
        episodeId: asString(row.episode_id, "recall episode id"),
        updatedAt:
          typeof finalized.updatedAt === "string"
            ? finalized.updatedAt
            : finalized.completedAt,
      }];
    });
  }

  getReviewRow(episodeId: string): Row {
    return this.database.prepare(`
      select r.review_json, d.finalized_json
      from (select ? as episode_id) ids
      left join reviews r on r.episode_id = ids.episode_id
      left join recall_documents d on d.episode_id = ids.episode_id
    `).get(episodeId) as Row;
  }

  getRecallExecutionRows(episodeId: string): Row[] {
    return this.database.prepare(`
      select e.*, i.symbol, i.name, i.market, i.currency, i.metadata_json, i.localized_name_json
      from executions e join instruments i on i.id = e.instrument_id
      where e.instrument_id in (
        select instrument_id from executions where id in (
          select ids.value from recall_documents d,
            json_each(d.finalized_json, '$.decisions') decisions, json_each(decisions.value, '$.executionIds') ids
          where d.episode_id = ?
          union all
          select ids.value from recall_documents d,
            json_each(d.draft_json, '$.decisions') decisions, json_each(decisions.value, '$.executionIds') ids
          where d.episode_id = ?
        )
      )
    `).all(episodeId, episodeId) as Row[];
  }

  getReviewStates(): EpisodeReviewState[] {
    const rows = this.database
      .prepare("select episode_id, cursor_json, drawings_json from reviews where cursor_json is not null order by episode_id")
      .all() as Row[];
    return rows.map(mapReviewStateRow);
  }
  getTagSuggestions(): TagSuggestionRecord[] { return (this.database.prepare("select evidence_json from tag_suggestions order by id").all() as Row[]).map((row) => parseJson<TagSuggestionRecord>(row.evidence_json, "tag suggestion")); }

  putReview(record: EpisodeReviewRecord): boolean {
    validateReview(record);
    return withSqliteTransaction(this.database, () => this.putReviewInTransaction(record));
  }

  putTagSuggestion(record: TagSuggestionRecord): void {
    validateTagSuggestion(record);
    withSqliteTransaction(this.database, () => this.putTagSuggestionInTransaction(record));
  }

  putSuggestionDecision(input: { suggestion: TagSuggestionRecord; review: EpisodeReviewRecord }): boolean {
    validateTagSuggestion(input.suggestion);
    validateReview(input.review);
    if (input.suggestion.episodeId !== input.review.episodeId || input.suggestion.instrumentId !== input.review.instrumentId) throw new Error("Invalid suggestion decision");
    return withSqliteTransaction(this.database, () => {
      if (!this.putReviewInTransaction(input.review)) return false;
      this.putTagSuggestionInTransaction(input.suggestion);
      return true;
    });
  }

  putReviewState(state: EpisodeReviewState): void {
    validateReviewState(state);
    withSqliteTransaction(this.database, () => this.putReviewStateInTransaction(state));
  }

  putReviewInTransaction(record: EpisodeReviewRecord): boolean {
    validateReview(record);
    const current = this.getLegacyReview(record.episodeId);
    if (current && Date.parse(current.updatedAt) > Date.parse(record.updatedAt)) return false;
    this.instruments.ensureInstrumentId(record.instrumentId);
    this.database.prepare(`
      insert into reviews (
        episode_id, instrument_id, plan_json, review_json, revisions_json,
        confirmed_tags_json, updated_at
      ) values (?, ?, ?, ?, ?, ?, ?)
      on conflict(episode_id) do update set
        instrument_id = excluded.instrument_id,
        plan_json = excluded.plan_json,
        review_json = excluded.review_json,
        revisions_json = excluded.revisions_json,
        confirmed_tags_json = excluded.confirmed_tags_json,
        updated_at = excluded.updated_at
    `).run(
      record.episodeId,
      record.instrumentId,
      json(record.plan, "review plan"),
      json(record, "review"),
      json(record.planRevisions ?? [], "review revisions"),
      json(record.confirmedTagIds, "review tags"),
      record.updatedAt,
    );
    return true;
  }

  putReviewStateInTransaction(state: EpisodeReviewState): void {
    validateReviewState(state);
    const cursor = json(
      {
        replayCursor: state.replayCursor,
        timeframe: state.timeframe,
        activePanelTab: state.activePanelTab,
      },
      "review cursor",
    );
    this.database.prepare(`
      insert into reviews (episode_id, cursor_json, drawings_json, updated_at)
      values (?, ?, ?, current_timestamp)
      on conflict(episode_id) do update set
        cursor_json = excluded.cursor_json,
        drawings_json = excluded.drawings_json,
        updated_at = excluded.updated_at
    `).run(state.episodeId, cursor, json(state.drawings, "review drawings"));
  }

  putTagSuggestionInTransaction(record: TagSuggestionRecord): void {
    validateTagSuggestion(record);
    this.instruments.ensureInstrumentId(record.instrumentId);
    if (!this.getLegacyReview(record.episodeId)) {
      this.putReviewInTransaction(createEmptyEpisodeReviewRecord(record.episodeId, record.instrumentId, record.suggestedAt));
    }
    this.database.prepare(`
      insert into tag_suggestions (
        id, episode_id, instrument_id, tag, status, evidence_json, created_at, updated_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        status = excluded.status,
        evidence_json = excluded.evidence_json,
        updated_at = excluded.updated_at
    `).run(
      record.id,
      record.episodeId,
      record.instrumentId,
      record.tagId,
      record.status,
      json(record, "tag suggestion"),
      record.suggestedAt,
      record.decidedAt ?? record.suggestedAt,
    );
  }
}
