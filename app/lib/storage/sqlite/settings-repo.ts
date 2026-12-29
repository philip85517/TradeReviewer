import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

import { withSqliteTransaction } from "../../../../db/sqlite";
import {
  isReviewSummaryNote,
  reviewSummaryBase,
  reviewSummarySettingKey,
  type ReviewSummaryNote,
} from "../../reviews/review-summary";
import type { ChartSettings } from "../chart-settings";
import { asString, json, parseJson, type Row } from "./values";

export class SettingsRepo {
  constructor(private readonly database: DatabaseSync) {}

  getSettings(): Record<string, unknown> {
    return this.readSettings(
      "where key not like 'review-summary:v1:%'",
    );
  }

  /** Complete settings are reserved for migration/recovery paths, not ordinary page reads. */
  getSettingsForMigration(): Record<string, unknown> {
    return this.readSettings();
  }

  private readSettings(where = ""): Record<string, unknown> {
    return Object.fromEntries(
      (this.database.prepare(`select key, value_json from app_settings ${where} order by key`).all() as Row[])
        .map((row) => [asString(row.key, "setting key"), parseJson(row.value_json, "setting value")])
    );
  }

  getReviewSummary(
    scopeId: string,
    rangeId: string,
  ): ReviewSummaryNote | undefined {
    const key = reviewSummarySettingKey(scopeId, rangeId);
    const row = this.database
      .prepare("select value_json from app_settings where key = ?")
      .get(key) as Row | undefined;
    if (!row) return undefined;
    const value = parseJson<unknown>(row.value_json, "review summary");
    if (!isReviewSummaryNote(value) || value.scopeId !== scopeId || value.rangeId !== rangeId) throw new Error("Invalid review summary");
    return value;
  }

  updateSetting<T>(key: string, update: (current: unknown) => T): T {
    return withSqliteTransaction(this.database, () => {
      const row = this.database.prepare("select value_json from app_settings where key = ?").get(key);
      const next = update(row ? parseJson(row.value_json, "setting value") : undefined);
      this.putSetting(key, next);
      return next;
    });
  }

  putSettings(settings: ChartSettings | Record<string, unknown>): void {
    withSqliteTransaction(this.database, () => {
      for (const [key, value] of Object.entries(settings)) this.putSetting(key, value);
    });
  }

  putReviewSummary(record: ReviewSummaryNote, expectedBase?: string): ReviewSummaryNote | false {
    if (!isReviewSummaryNote(record)) throw new Error("Invalid review summary");
    // Compare and write under one transaction. Legacy notes use their old
    // timestamp as a base; once upgraded, only the server-issued revision is
    // accepted, so old clients cannot overwrite a newer-format note.
    return withSqliteTransaction(this.database, () => {
      const current = this.getReviewSummary(record.scopeId, record.rangeId);
      if (reviewSummaryBase(current) !== (expectedBase ?? "")) return false;
      const saved: ReviewSummaryNote = {
        ...record,
        updatedAt: new Date().toISOString(),
        revision: `rev:${randomUUID()}`,
      };
      this.putSetting(reviewSummarySettingKey(record.scopeId, record.rangeId), saved);
      return saved;
    });
  }

  putSetting(key: string, value: unknown): void {
    this.database.prepare(`
      insert into app_settings (key, value_json, updated_at)
      values (?, ?, current_timestamp)
      on conflict(key) do update set
        value_json = excluded.value_json,
        updated_at = excluded.updated_at
    `).run(key, json(value, "setting"));
  }
}
