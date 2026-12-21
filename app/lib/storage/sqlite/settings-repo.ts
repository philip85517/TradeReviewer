import type { DatabaseSync } from "node:sqlite";

import { withSqliteTransaction } from "../../../../db/sqlite";
import {
  isReviewSummaryNote,
  reviewSummarySettingKey,
  type ReviewSummaryNote,
} from "../../reviews/review-summary";
import type { ChartSettings } from "../chart-settings";
import { asString, json, parseJson, type Row } from "./values";

export class SettingsRepo {
  constructor(private readonly database: DatabaseSync) {}

  getSettings(): Record<string, unknown> {
    return Object.fromEntries(
      (this.database.prepare("select key, value_json from app_settings order by key").all() as Row[])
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
    if (!isReviewSummaryNote(value)) throw new Error("Invalid review summary");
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

  putReviewSummary(record: ReviewSummaryNote): boolean {
    if (!isReviewSummaryNote(record)) throw new Error("Invalid review summary");
    const current = this.getReviewSummary(record.scopeId, record.rangeId);
    if (
      current &&
      Date.parse(current.updatedAt) > Date.parse(record.updatedAt)
    ) {
      return false;
    }
    this.putSetting(
      reviewSummarySettingKey(record.scopeId, record.rangeId),
      record,
    );
    return true;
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
