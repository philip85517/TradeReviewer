import "fake-indexeddb/auto";

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TradeExecution } from "../trades/types";
import { openSqliteDatabase } from "../../../db/sqlite";

import {
  calculateBrowserStateFingerprint,
  exportLegacyBrowserState,
} from "./browser-state-export";
import {
  COVERAGE,
  DAILY_CANDLES,
  INSTRUMENT_METADATA,
  INTERVAL_COVERAGE,
  MARKET_CANDLES,
  openTradeReviewDatabase,
  PROVIDER_SYMBOLS,
  REVIEWS,
  TAG_SUGGESTIONS,
  transactionDone,
} from "./legacy-indexeddb/indexeddb-schema";
import { SqliteStore } from "./sqlite-store";
import { FOUR_MARKET_METADATA, HK_EXPLICIT_METADATA } from "./__fixtures__/market-metadata";

const DATABASE = "trade-reviewer";

async function seedStore(name: string, value: unknown) {
  const database = await openTradeReviewDatabase(DATABASE);
  try {
    const transaction = database.transaction(name, "readwrite");
    transaction.objectStore(name).put(value);
    await transactionDone(transaction);
  } finally {
    database.close();
  }
}

async function deleteDatabase() {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DATABASE);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

const execution: TradeExecution = {
  id: "execution-1", accountId: "account-1", accountLabel: "Primary", side: "buy",
  executedAt: "2025-01-02T03:04:05.000Z", quantity: "10", price: "12.3", fee: "0",
  source: { platform: "broker", row: 1 },
  instrument: { id: "HK:700", symbol: "700", name: "腾讯控股", market: "HK", currency: "HKD" },
};

beforeEach(() => localStorage.clear());
afterEach(async () => { localStorage.clear(); await deleteDatabase(); });

describe("exportLegacyBrowserState", () => {
  it("maps new markets and preserves a different recorded execution currency", async () => {
    const explicitExecution: TradeExecution = {
      ...execution,
      id: "execution-usd",
      instrument: { id: "HK:701", symbol: "701", name: "港币原币样本", market: "HK", currency: "USD" },
    };
    localStorage.setItem("trade-reviewer:executions:v1", JSON.stringify({ version: 1, executions: [execution, explicitExecution] }));
    for (const record of FOUR_MARKET_METADATA) {
      await seedStore(INSTRUMENT_METADATA, { instrumentId: `${record.market}:${record.symbol}`, ...record });
    }
    await seedStore(INSTRUMENT_METADATA, { instrumentId: "HK:701", ...HK_EXPLICIT_METADATA });

    const payload = await exportLegacyBrowserState();
    const currencies = Object.fromEntries(payload!.instruments.map((item) => [item.id, item.currency]));
    expect(currencies).toEqual({ "CN-SH:600000": "CNY", "CN-SZ:000001": "CNY", "HK:700": "HKD", "HK:701": "USD", "US:SPY": "USD" });
    expect(payload!.instruments.find((item) => item.id === "HK:701")).toMatchObject({
      currency: "USD",
      metadata: HK_EXPLICIT_METADATA,
    });
  });

  it("rejects an unknown legacy instrument market instead of guessing currency", async () => {
    await seedStore(INSTRUMENT_METADATA, {
      instrumentId: "JP:7203", market: "JP", symbol: "7203", name: "未知市场样本",
      assetType: "stock", source: "statement", confidence: "statement", resolvedAt: "2025-01-02T03:04:05.000Z",
    });

    await expect(exportLegacyBrowserState()).rejects.toThrow("Invalid legacy instrument metadata");
  });

  it("exports every legacy browser store and leaves rollback data untouched", async () => {
    localStorage.setItem("trade-reviewer:executions:v1", JSON.stringify({ version: 1, executions: [execution] }));
    localStorage.setItem("trade-reviewer:import-history:v1", JSON.stringify([{ id: "batch-1", fileName: "trades.csv", sourceLabel: "Broker", importedAt: "2025-01-02T03:04:05.000Z", tradeCount: 1, instrumentCount: 1, excludedInstrumentCount: 0 }]));
    localStorage.setItem("trade-reviewer:market-data-jobs:v1", JSON.stringify({ version: 2, jobs: [{ instrumentId: "HK:700", symbol: "700", market: "HK", requestedAt: "2025-01-02T03:04:05.000Z", status: "complete", intervals: [{ interval: "1D", status: "complete" }] }] }));
    localStorage.setItem("trade-reviewer:chart-settings:v1", JSON.stringify({ version: 1, showGrid: true, showVolume: true, showExecutions: true, showAverageCost: true, colorScheme: "teal-red" }));
    localStorage.setItem("trade-reviewer:review:v2:episode-1", JSON.stringify({ version: 2, episodeId: "episode-1", replayCursor: "2025-01-02T00:00:00.000Z", timeframe: "1D", activePanelTab: "notes", drawings: [] }));

    await seedStore(REVIEWS, { version: 1, episodeId: "episode-1", instrumentId: "HK:700", updatedAt: "2025-01-02T03:04:05.000Z", plan: { thesis: "", expectedPath: "", invalidationCondition: "", targetRange: "", plannedRiskAmount: "", confidence: null }, review: { decisionQuality: null, executionQuality: null, riskManagement: "", psychology: "", reusableRule: "", completed: false }, confirmedTagIds: [] });
    await seedStore(TAG_SUGGESTIONS, { version: 1, tagDictionaryVersion: 1, id: "suggestion-1", episodeId: "episode-1", instrumentId: "HK:700", tagId: "entry-20d-breakout", finalTagId: null, ruleId: "entry-20d-breakout", ruleVersion: 1, status: "suggested", suggestedAt: "2025-01-02T03:04:05.000Z", decidedAt: null, evidence: [] });
    await seedStore(INSTRUMENT_METADATA, { instrumentId: "HK:700", market: "HK", symbol: "700", name: "腾讯控股", assetType: "stock", source: "hkex", confidence: "official", resolvedAt: "2025-01-02T03:04:05.000Z" });
    await seedStore(DAILY_CANDLES, { instrumentId: "HK:700", tradingDate: "2025-01-02", open: "1", high: "2", low: "0.5", close: "1.5", volume: "10", currency: "HKD", provider: "tencent", providerSymbol: "700", adjustmentMode: "raw", fetchedAt: "2025-01-02T03:04:05.000Z" });
    await seedStore(MARKET_CANDLES, { instrumentId: "HK:700", interval: "15m", timestamp: "2025-01-02T03:00:00.000Z", open: "1", high: "2", low: "0.5", close: "1.5", volume: "10", currency: "HKD", provider: "tencent", providerSymbol: "700", adjustmentMode: "raw", fetchedAt: "2025-01-02T03:04:05.000Z" });
    const coverageSegments = [{ startDate: "2025-01-01", endDate: "2025-01-02", status: "partial", provider: "tencent", fetchedAt: "2025-01-02T03:04:05.000Z", missingTradingDates: ["2025-01-01"], reason: "missing source data" }];
    await seedStore(COVERAGE, { instrumentId: "HK:700", segments: coverageSegments });
    await seedStore(INTERVAL_COVERAGE, { instrumentId: "HK:700", interval: "15m", segments: [{ interval: "15m", requestedStart: "2025-01-02T03:00:00.000Z", requestedEnd: "2025-01-02T03:15:00.000Z", status: "complete" }] });
    await seedStore(PROVIDER_SYMBOLS, { instrumentId: "HK:700", provider: "tencent", symbol: "700" });

    const payload = await exportLegacyBrowserState();

    expect(payload).toMatchObject({ executions: [execution], importHistory: [expect.objectContaining({ id: "batch-1" })], instruments: [expect.objectContaining({ id: "HK:700", metadata: expect.objectContaining({ assetType: "stock" }) })], reviews: [expect.objectContaining({ episodeId: "episode-1" })], reviewStates: [expect.objectContaining({ episodeId: "episode-1" })], tagSuggestions: [expect.objectContaining({ id: "suggestion-1" })], marketDataJobs: [expect.objectContaining({ instrumentId: "HK:700" })], dailyCandles: [expect.objectContaining({ tradingDate: "2025-01-02" })], marketCandles: [expect.objectContaining({ interval: "15m" })], coverage: [expect.objectContaining({ instrumentId: "HK:700", segments: coverageSegments })], intervalCoverage: [expect.objectContaining({ instrumentId: "HK:700", interval: "15m" })], providerSymbols: [expect.objectContaining({ providerSymbol: "700" })] });
    const directory = mkdtempSync(join(tmpdir(), "tradereview-browser-export-"));
    try {
      const store = new SqliteStore(openSqliteDatabase(join(directory, "store.sqlite")));
      store.mergeBrowserState(payload!);
      expect(store.getCoverageSegments("HK:700")).toEqual(coverageSegments);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
    expect(localStorage.getItem("trade-reviewer:executions:v1")).not.toBeNull();
    expect(localStorage.getItem("trade-reviewer:review:v2:episode-1")).not.toBeNull();
  });

  it("hashes semantically identical payloads independently of record order", async () => {
    const payload = await exportLegacyBrowserState();
    expect(payload).toBeNull();
    const base = { version: 1 as const, sourceClientId: "browser", sourceFingerprint: "", executions: [execution, { ...execution, id: "execution-2" }], importHistory: [], instruments: [], reviews: [], reviewStates: [], tagSuggestions: [], marketDataJobs: [], settings: {}, dailyCandles: [], marketCandles: [], coverage: [], intervalCoverage: [], providerSymbols: [] };
    const reordered = { ...base, executions: [...base.executions].reverse() };
    expect(calculateBrowserStateFingerprint(base)).toBe(calculateBrowserStateFingerprint(reordered));
    const canonicalize = (value: unknown): string => {
      if (value === null || ["boolean", "number", "string"].includes(typeof value)) return JSON.stringify(value);
      if (Array.isArray(value)) return `[${value.map(canonicalize).sort().join(",")}]`;
      return `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${canonicalize((value as Record<string, unknown>)[key])}`).join(",")}}`;
    };
    const { sourceFingerprint, ...state } = base;
    void sourceFingerprint;
    expect(calculateBrowserStateFingerprint(base)).toBe(createHash("sha256").update(canonicalize(state)).digest("hex"));
  });

  it("infers instruments referenced only by market data and reviews", async () => {
    await seedStore(DAILY_CANDLES, { instrumentId: "US:ORPH", tradingDate: "2025-01-02", open: "1", high: "2", low: "0.5", close: "1.5", volume: "10", currency: "USD", provider: "yahoo", providerSymbol: "ORPH", adjustmentMode: "raw", fetchedAt: "2025-01-02T03:04:05.000Z" });
    await seedStore(REVIEWS, { version: 1, episodeId: "episode-orphan", instrumentId: "US:ORPH", updatedAt: "2025-01-02T03:04:05.000Z", plan: { thesis: "", expectedPath: "", invalidationCondition: "", targetRange: "", plannedRiskAmount: "", confidence: null }, review: { decisionQuality: null, executionQuality: null, riskManagement: "", psychology: "", reusableRule: "", completed: false }, confirmedTagIds: [] });

    const payload = await exportLegacyBrowserState();

    expect(payload?.instruments).toContainEqual(expect.objectContaining({ id: "US:ORPH", symbol: "ORPH", market: "US", currency: "USD" }));
    const directory = mkdtempSync(join(tmpdir(), "tradereview-inferred-instrument-"));
    try {
      const store = new SqliteStore(openSqliteDatabase(join(directory, "store.sqlite")));
      expect(() => store.mergeBrowserState(payload!)).not.toThrow();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects malformed legacy records and does not rewrite v1 review state", async () => {
    localStorage.setItem("trade-reviewer:review:v1:legacy", JSON.stringify({ version: 1, replayCursor: "2025-01-02T00:00:00.000Z", timeframe: "1D", thesis: "", drawings: [] }));
    await seedStore(DAILY_CANDLES, { instrumentId: "HK:700", tradingDate: "2025-01-02", open: "1", high: "2", low: "0.5", close: "1.5", volume: "10", currency: "HKD", provider: "tencent", providerSymbol: "700", adjustmentMode: "raw", fetchedAt: "2025-01-02T03:04:05.000Z" });
    await seedStore(REVIEWS, { episodeId: "broken" });

    await expect(exportLegacyBrowserState()).rejects.toThrow("Invalid legacy reviews");
    expect(localStorage.getItem("trade-reviewer:review:v2:legacy")).toBeNull();
    expect(localStorage.getItem("trade-reviewer:review:v1:legacy")).not.toBeNull();
  });

  it("skips malformed rebuildable market cache records without blocking migration", async () => {
    await seedStore(MARKET_CANDLES, { instrumentId: "HK:700", interval: "15m", timestamp: "2025-01-02T03:00:00.000Z", open: "1", high: "2", low: "0.5", close: "1.5", volume: "10", currency: "HKD", provider: "tencent", providerSymbol: "700", adjustmentMode: "raw", fetchedAt: "2025-01-02T03:04:05.000Z" });
    await seedStore(MARKET_CANDLES, { instrumentId: "HK:700", interval: "1h", timestamp: "2025-01-02T04:00:00.000Z", open: "1", high: "2", low: "0.5", close: "1.5", volume: "10", currency: "HKD", provider: "tencent", providerSymbol: 700, adjustmentMode: "raw", fetchedAt: "2025-01-02T04:04:05.000Z" });

    const payload = await exportLegacyBrowserState();

    expect(payload?.marketCandles).toEqual([expect.objectContaining({ interval: "15m" })]);
  });

  it("normalizes JSON-unsafe optional values from legacy IndexedDB records", async () => {
    await seedStore(DAILY_CANDLES, { instrumentId: "HK:700", tradingDate: "2025-01-02", open: "1", high: "2", low: "0.5", close: "1.5", volume: "10", currency: "HKD", provider: "tencent", providerSymbol: "700", adjustmentMode: "raw", fetchedAt: "2025-01-02T03:04:05.000Z", legacyOptional: undefined });

    const payload = await exportLegacyBrowserState({ excludeDemo: true });

    expect(payload?.dailyCandles).toEqual([expect.objectContaining({ instrumentId: "HK:700" })]);
    expect(payload?.dailyCandles[0]).not.toHaveProperty("legacyOptional");
  });

  it("rejects invalid coverage and tag records instead of silently dropping them", async () => {
    await seedStore(COVERAGE, { instrumentId: "HK:700", segments: [
      { startDate: "2025-01-01", endDate: "2025-01-02", status: "unexpected", missingTradingDates: [] },
      { startDate: "2025-01-03", endDate: "2025-01-04", status: "partial", provider: "tencent", fetchedAt: "2025-01-04T00:00:00.000Z", missingTradingDates: [], reason: "late source" },
    ] });
    await seedStore(INTERVAL_COVERAGE, { instrumentId: "HK:700", interval: "15m", segments: [
      { interval: "15m", requestedStart: "2025-01-01T00:00:00.000Z", requestedEnd: "2025-01-01T00:15:00.000Z", status: "complete", provider: 1 },
      { interval: "15m", requestedStart: "2025-01-02T00:00:00.000Z", requestedEnd: "2025-01-02T00:15:00.000Z", status: "complete", actualStart: "2025-01-02T00:00:00.000Z" },
    ] });
    const validTag = { version: 1, tagDictionaryVersion: 1, id: "valid-tag", episodeId: "episode", instrumentId: "HK:700", tagId: "entry-20d-breakout", finalTagId: null, ruleId: "entry-20d-breakout", ruleVersion: 1, status: "suggested", suggestedAt: "2025-01-02T00:00:00.000Z", decidedAt: null, evidence: [] };
    await seedStore(TAG_SUGGESTIONS, { ...validTag, id: "bad-tag", finalTagId: 1 });
    await seedStore(TAG_SUGGESTIONS, validTag);

    await expect(exportLegacyBrowserState()).rejects.toThrow("Invalid legacy tag suggestions");
  });

  it("excludes the built-in XPEV demo from production migration payloads", async () => {
    const demo: TradeExecution = { ...execution, id: "demo-execution", source: { platform: "demo", row: 0 }, instrument: { id: "US:XPEV", symbol: "XPEV", name: "小鹏汽车", market: "US", currency: "USD" } };
    const real: TradeExecution = { ...demo, id: "real-xpev", source: { platform: "broker", row: 1 }, accountId: "real-account" };
    localStorage.setItem("trade-reviewer:executions:v1", JSON.stringify({ version: 1, executions: [demo, real] }));
    localStorage.setItem("trade-reviewer:review:v2:demo-xpev-2025", JSON.stringify({ version: 2, episodeId: "demo-xpev-2025", replayCursor: "2025-01-01T00:00:00.000Z", timeframe: "1D", activePanelTab: "stats", drawings: [] }));

    const payload = await exportLegacyBrowserState({ excludeDemo: true });

    expect(payload?.executions).toEqual([real]);
    expect(payload?.instruments).toEqual([expect.objectContaining({ id: "US:XPEV" })]);
    expect(payload?.reviewStates).toEqual([]);
  });

  it("does not treat a demo-only XPEV market cache as real activity", async () => {
    const demo: TradeExecution = { ...execution, id: "demo-execution", source: { platform: "demo", row: 0 }, instrument: { id: "US:XPEV", symbol: "XPEV", name: "小鹏汽车", market: "US", currency: "USD" } };
    localStorage.setItem("trade-reviewer:executions:v1", JSON.stringify({ version: 1, executions: [demo] }));
    await seedStore(DAILY_CANDLES, { instrumentId: "US:XPEV", tradingDate: "2025-01-02", open: "1", high: "2", low: "0.5", close: "1.5", volume: "10", currency: "USD", provider: "yahoo", providerSymbol: "XPEV", adjustmentMode: "raw", fetchedAt: "2025-01-02T03:04:05.000Z" });

    const payload = await exportLegacyBrowserState({ excludeDemo: true });

    expect(payload?.executions).toEqual([]);
    expect(payload?.dailyCandles).toEqual([]);
    expect(payload?.instruments).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: "US:XPEV" })]));
  });

  it("strictly validates optional legacy job and history fields before migration", async () => {
    localStorage.setItem("trade-reviewer:market-data-jobs:v1", JSON.stringify({ version: 2, jobs: [{ instrumentId: "HK:700", symbol: "700", market: "HK", requestedAt: "2025-01-02T00:00:00.000Z", status: "complete", message: 42, intervals: [{ interval: "1D", status: "complete", coverageStart: 42 }] }] }));
    localStorage.setItem("trade-reviewer:import-history:v1", JSON.stringify([{ id: "batch", fileName: "trades.csv", importedAt: "2025-01-02T00:00:00.000Z", tradeCount: 1, instrumentCount: 1, excludedInstrumentCount: 0, excludedRecordCount: "bad" }]));

    await expect(exportLegacyBrowserState()).rejects.toThrow("Invalid legacy market data jobs");
    localStorage.removeItem("trade-reviewer:market-data-jobs:v1");
    await expect(exportLegacyBrowserState()).rejects.toThrow("Invalid legacy import history");
    expect(localStorage.getItem("trade-reviewer:sqlite-migration:complete:v1")).toBeNull();
  });

  it("preserves valid optional legacy job and history fields", async () => {
    const job = { instrumentId: "HK:700", symbol: "700", market: "HK", requestedAt: "2025-01-02T00:00:00.000Z", status: "complete", message: "done", intervals: [{ interval: "1D", status: "partial", coverageStart: "2025-01-01", coverageEnd: "2025-01-02", message: "partial" }] };
    const history = { id: "batch", fileName: "trades.csv", sourceLabel: "Broker", importedAt: "2025-01-02T00:00:00.000Z", tradeCount: 1, instrumentCount: 1, excludedInstrumentCount: 0, excludedRecordCount: 2, duplicateTradeCount: 3, unresolvedInstrumentCount: 4, firstTradeAt: "2025-01-01T00:00:00.000Z", lastTradeAt: "2025-01-02T00:00:00.000Z", sourceKind: "screenshot", captureCount: 5, conflictTradeCount: 6 };
    localStorage.setItem("trade-reviewer:market-data-jobs:v1", JSON.stringify({ version: 2, jobs: [job] }));
    localStorage.setItem("trade-reviewer:import-history:v1", JSON.stringify([history]));

    const payload = await exportLegacyBrowserState();

    expect(payload?.marketDataJobs).toEqual([job]);
    expect(payload?.importHistory).toEqual([history]);
  });

  it("keeps real XPEV references when no execution row is present", async () => {
    await seedStore(REVIEWS, { version: 1, episodeId: "real-xpev-episode", instrumentId: "US:XPEV", updatedAt: "2025-01-02T03:04:05.000Z", plan: { thesis: "real", expectedPath: "", invalidationCondition: "", targetRange: "", plannedRiskAmount: "", confidence: null }, review: { decisionQuality: null, executionQuality: null, riskManagement: "", psychology: "", reusableRule: "", completed: false }, confirmedTagIds: [] });
    await seedStore(DAILY_CANDLES, { instrumentId: "US:XPEV", tradingDate: "2025-01-02", open: "1", high: "2", low: "0.5", close: "1.5", volume: "10", currency: "USD", provider: "yahoo", providerSymbol: "XPEV", adjustmentMode: "raw", fetchedAt: "2025-01-02T03:04:05.000Z" });

    const payload = await exportLegacyBrowserState({ excludeDemo: true });

    expect(payload?.instruments).toEqual([expect.objectContaining({ id: "US:XPEV" })]);
    expect(payload?.reviews).toEqual([expect.objectContaining({ episodeId: "real-xpev-episode" })]);
    expect(payload?.dailyCandles).toEqual([expect.objectContaining({ instrumentId: "US:XPEV" })]);
  });
});
