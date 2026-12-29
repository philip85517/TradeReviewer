import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { openSqliteDatabase } from "../../../db/sqlite";
import { reviewSummarySettingKey, type ReviewSummaryNote } from "../reviews/review-summary";
import type { BrowserStatePayload } from "./sqlite-contracts";
import { SqliteStore } from "./sqlite-store";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function createStore() {
  const directory = mkdtempSync(join(tmpdir(), "review-summary-store-"));
  directories.push(directory);
  return new SqliteStore(openSqliteDatabase(join(directory, "store.sqlite")));
}

const note: ReviewSummaryNote = {
  version: 1,
  scopeId: "review-scope:v1:account-a:US:live::USD",
  rangeId: "all",
  updatedAt: "2026-09-10T00:00:00.000Z",
  keep: "保留耐心",
  change: "减少追价",
  next: "等待确认",
  evidenceEpisodeIds: ["episode-1"],
  observationVersion: "v1.1",
  followUpStartDate: "2026-09-11",
  followUpEndDate: "2026-10-11",
};

describe("SQLite review summaries", () => {
  it("keeps stage summaries out of ordinary settings reads while migration sees them", () => {
    const store = createStore();
    const key = reviewSummarySettingKey(note.scopeId, note.rangeId);
    const settings = { chart: { showGrid: true }, [key]: note };

    store.putSettings(settings);
    expect(store.getSettings()).toEqual({ chart: settings.chart });
    expect(store.getBootstrap().settings).toEqual({ chart: settings.chart });

    const migration = store.mergeBrowserState({
      version: 1,
      sourceClientId: "browser-boundary",
      sourceFingerprint: "migration-boundary",
      executions: [],
      importHistory: [],
      instruments: [],
      reviews: [],
      reviewStates: [],
      tagSuggestions: [],
      marketDataJobs: [],
      settings: { [key]: note },
      dailyCandles: [],
      marketCandles: [],
      coverage: [],
      intervalCoverage: [],
      providerSymbols: [],
    } satisfies BrowserStatePayload);
    expect(migration).toMatchObject({ inserted: 0, duplicate: 1, conflict: 0 });
    expect(store.getReviewSummary(note.scopeId, note.rangeId)).toEqual(note);
  });

  it("persists independently by scope and range", () => {
    const store = createStore();

    expect(store.putReviewSummary(note, "2099-01-01T00:00:00.000Z")).toBe(false);
    const saved = store.putReviewSummary(note);
    expect(saved).toMatchObject({
      scopeId: note.scopeId,
      rangeId: note.rangeId,
      keep: note.keep,
      change: note.change,
      next: note.next,
    });
    expect(saved && saved.revision).toMatch(/^rev:[0-9a-f-]+$/);
    expect(store.getReviewSummary(note.scopeId, note.rangeId)).toEqual(saved);
    expect(store.getReviewSummary(note.scopeId, "other-range")).toBeUndefined();
  });

  it("uses the server revision as the only base after upgrading a legacy note", () => {
    const store = createStore();
    const second = { ...note, keep: "second", updatedAt: "2000-01-01T00:00:00.000Z" };
    const stale = { ...note, keep: "stale", updatedAt: "2099-01-01T00:00:00.000Z" };
    const first = store.putReviewSummary(note, "");
    expect(first).not.toBe(false);
    if (first === false) throw new Error("expected first save");
    expect(store.putReviewSummary(second, "")).toBe(false);
    expect(store.putReviewSummary(second, note.updatedAt)).toBe(false);
    expect(store.putReviewSummary(stale, stale.updatedAt)).toBe(false);
    const saved = store.putReviewSummary(second, first.revision);
    expect(saved).not.toBe(false);
    expect(saved && saved.keep).toBe("second");
    expect(saved && saved.updatedAt).not.toBe(second.updatedAt);
    expect(store.putReviewSummary(stale, first.revision)).toBe(false);
    expect(store.putReviewSummary({ ...second, keep: "same time" }, first.revision)).toBe(false);
    expect(store.getReviewSummary(note.scopeId, note.rangeId)).toEqual(saved);
  });

  it("upgrades a historical note with its legacy timestamp and refuses a non-empty creation base", () => {
    const store = createStore();
    const key = reviewSummarySettingKey(note.scopeId, note.rangeId);
    store.putSettings({ [key]: note });

    expect(store.putReviewSummary({ ...note, keep: "upgraded", updatedAt: "1999-01-01T00:00:00.000Z" }, note.updatedAt)).toMatchObject({ keep: "upgraded" });
    expect(store.putReviewSummary({ ...note, keep: "wrong base" }, "2099-01-01T00:00:00.000Z")).toBe(false);
  });

  it("rejects an older writer without overwriting the saved note", () => {
    const store = createStore();
    store.putReviewSummary(note);

    expect(
      store.putReviewSummary({
        ...note,
        updatedAt: "2026-09-09T00:00:00.000Z",
        keep: "stale",
      }),
    ).toBe(false);
    expect(store.getReviewSummary(note.scopeId, note.rangeId)?.keep).toBe(
      "保留耐心",
    );
  });
});
