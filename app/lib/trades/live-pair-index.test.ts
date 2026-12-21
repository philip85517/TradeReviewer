import { expect, it, vi } from "vitest";
import { createFullRecallEvidencePublication, prepareOwnedFullRecallEvidencePublication, preparedDisplaySummaryCache } from "../recall/evidence-publication";
import { buildCachedHoldingIds } from "../reviews/instrument-derived-cache";
import { DEFAULT_SHARED_SCOPE, filterEntriesBySharedScope } from "../reviews/shared-scope";
import type { ImportHistoryEntry } from "../storage/import-history";
import * as episodes from "./episodes";
import { buildTradeLibraryEntries } from "./library";
import { bindPairs, preparedPairs } from "./live-pair-binding";
import { buildLiveDirectory } from "./live-directory";
import { prepareLivePairIndex, prepareLivePairIndexForWorker, validateLivePairIndex } from "./live-pair-index";
import type { TradeExecution } from "./types";

function execution(row: number, side: "buy" | "sell", quantity: string, price: string): TradeExecution {
  return { id: "trade-" + row, accountId: "A", accountLabel: "A", source: { platform: "tiger", row, tradeNature: "live" },
    instrument: { id: "US:AAA", market: "US", symbol: "AAA", name: "AAA", currency: "USD" },
    executedAt: "2026-01-0" + row + "T15:00:00Z", side, quantity, price, fee: "1" };
}

it("protects the worker handoff without freezing public callers' inputs", () => {
  const input = { executions: [execution(1, "buy", "10", "10")], importHistory: [] };
  const owned = structuredClone(input);
  const ordinary = prepareLivePairIndex(input);
  const { index, counts } = prepareLivePairIndexForWorker(owned);
  expect(validateLivePairIndex(owned, index, counts)).toEqual(
    validateLivePairIndex(input, ordinary.index, ordinary.counts),
  );
  expect(() => { owned.executions[0].source.row++; }).toThrow(TypeError);
  expect(() => { index.groups[0].pairs[0][1]++; }).toThrow(TypeError);
  expect(() => { counts.executionCount++; }).toThrow(TypeError);
  expect(() => validateLivePairIndex({ ...owned }, index, counts)).toThrow();
  input.executions[0].source.row++;
  expect(() => validateLivePairIndex(input, ordinary.index, ordinary.counts)).toThrow();
});

it("shares the same unrounded reversal, quote marks and holding state without pairing again", () => {
  const simulation = execution(4, "buy", "10", "4");
  simulation.source.tradeNature = "simulation";
  simulation.source.simulationRunId = "run";
  const input = { executions: [execution(1, "buy", "100", "10"), execution(2, "sell", "150", "12"), simulation], importHistory: [] };
  const { summaries } = createFullRecallEvidencePublication({ ...input, tokens: [] });
  const marks = { "US:AAA": [{ instrumentId: "US:AAA", currency: "USD", adjustmentMode: "raw" as const,
    provider: "yahoo" as const, providerSymbol: "AAA", tradingDate: "2026-01-05", fetchedAt: "2026-01-06",
    open: "10", high: "11", low: "9", close: "10", volume: "5" }] };
  const expected = buildTradeLibraryEntries(summaries, marks, {});
  const { index, counts } = prepareLivePairIndex(input);
  expect(counts).toEqual({ instrumentCount: 1, episodeCount: 2, executionCount: 2, holdingCount: 1 });
  const decoded = JSON.parse(JSON.stringify(index));
  validateLivePairIndex(input, decoded, counts, index);
  expect(bindPairs(summaries, decoded)).toBe(true);
  const spy = vi.spyOn(episodes, "buildTradeEpisodes");
  try {
    expect(buildCachedHoldingIds(undefined, summaries).ids).toEqual(new Set(["US:AAA"]));
    const pairs = preparedPairs(summaries[0].executions)!;
    expect(pairs[0].executions[0]).toBe(summaries[0].executions[0]);
    expect(pairs[1].executions[0].id).toBe("trade-2:reverse");
    expect(buildTradeLibraryEntries(summaries, marks, {})).toStrictEqual(expected);
    expect(spy).not.toHaveBeenCalled();
  } finally { spy.mockRestore(); }
});

it("keeps verified legacy Tiger US originals while filtering the directory to the live review scope", () => {
  const buy = execution(1, "buy", "100", "10");
  buy.id = "buy";
  buy.source = { ...buy.source, fileFingerprint: "f2adbe9", formatRuleId: "tiger/pdf/monthly-v1" };
  delete buy.source.tradeNature;
  const sell = execution(2, "sell", "150", "12");
  sell.id = "sell";
  sell.fee = "3";
  sell.source = { ...sell.source, fileFingerprint: "f2adbe9", formatRuleId: "tiger/pdf/monthly-v1" };
  delete sell.source.tradeNature;
  const unverified = execution(3, "buy", "100", "10");
  unverified.id = "unknown";
  delete unverified.source.tradeNature;
  const input = { executions: [unverified, buy, sell], importHistory: [] };

  const { prepared, counts } = prepareLivePairIndex(input);
  expect(counts).toEqual({ instrumentCount: 1, episodeCount: 2, executionCount: 2, holdingCount: 1 });

  const allEntries = prepared.flatMap(({ entries }) => entries);
  const scopedEntries = filterEntriesBySharedScope(allEntries, DEFAULT_SHARED_SCOPE);
  expect(scopedEntries).toHaveLength(1);
  const entry = scopedEntries[0];
  if (!entry) throw new Error("expected one live entry");
  expect(entry.instrument.id).toBe("US:AAA");
  expect(entry.tradeCount).toBe(2);
  expect(entry.episodeCount).toBe(2);
  expect(entry.executions.map(({ id }) => id).sort()).toEqual(["buy", "sell"]);
  const originalSale = allEntries.flatMap(group => group.executions).find(fill => fill.id === sell.id);
  expect(originalSale).toStrictEqual(sell);
  expect(entry.executions.find(({ id }) => id === sell.id)).toBe(originalSale);

  const openShort = entry.episodes.find(({ episode }) => episode.status === "open");
  const closedLong = entry.episodes.find(({ episode }) => episode.status === "closed");
  expect(openShort?.episode).toMatchObject({ direction: "short", remainingQuantity: "50" });
  expect(openShort?.episode.executions.map(({ id, quantity, fee }) => [id, quantity, fee])).toEqual([["sell:reverse", "50", "1"]]);
  expect(closedLong?.metrics.netPnl).toBe("197");
  expect(closedLong?.episode.executions.map(({ id, quantity, fee }) => [id, quantity, fee])).toEqual([
    ["buy", "100", "1"], ["sell:close", "100", "2"],
  ]);

  const unknownEntry = allEntries.find(candidate => candidate.tradeNature === "unknown");
  expect(unknownEntry?.executions.map(({ id }) => id)).toEqual(["unknown"]);

  const openOnly = filterEntriesBySharedScope([{
    ...entry, episodes: entry.episodes.filter(({ episode }) => episode.status === "open"),
  }], DEFAULT_SHARED_SCOPE);
  expect(openOnly).toHaveLength(1);
  expect(openOnly[0]?.tradeCount).toBe(1);
  expect(openOnly[0]?.executions).toEqual([sell]);
  expect(openOnly[0]?.executions[0]).toBe(originalSale);

  const directory = buildLiveDirectory(prepared);
  expect(directory.instruments[0]?.instrument.id).toBe("US:AAA");
  expect(directory.rows).toHaveLength(2);
  expect(directory.stocks).toHaveLength(1);
  expect(directory.stocks[0]).toMatchObject({ instrument: 0, tradeCount: 2, episodeCount: 2, status: "open", tradeNature: "live" });
  expect(directory.stocks[0]?.rows).toHaveLength(2);
});

it("keeps a broker opening balance with the verified sale regardless of unknown row order", () => {
  const sale = execution(2, "sell", "5", "12");
  const bare = execution(1, "buy", "10", "10");
  delete bare.source.tradeNature;
  const opening = { accountId: "A", symbol: "AAA", market: "US", phase: "opening" as const,
    date: "2026-01-01", quantity: "5", source: [] };
  sale.source.openingPosition = opening;
  const live = (rows: TradeExecution[]) => episodes.buildTradeEpisodes(rows)
    .find(episode => episode.executions.some(fill => fill.id === sale.id));
  const control = live([sale]);
  expect(control).toMatchObject({ status: "closed", remainingQuantity: "0", initialPosition: opening });
  expect(live([bare, sale])).toEqual(control);
  expect(live([sale, bare])).toEqual(control);
  delete sale.source.openingPosition;
  bare.source.openingPosition = opening;
  expect(live([sale, bare])).toEqual(live([sale]));
});

it("rejects changed inputs, counts and broken references and preserves statement boundaries", () => {
  const history: ImportHistoryEntry = {
    id: "jan", fileName: "jan", sourceLabel: "tiger", importedAt: "2026-02-01", tradeCount: 0, instrumentCount: 1,
    excludedInstrumentCount: 0, excludedRecordCount: 0, duplicateTradeCount: 0, unresolvedInstrumentCount: 0,
    monthly: { documentId: "jan", accountId: "A", templateIds: [], reviewRequired: false, events: [], positions: [
      { accountId: "A", symbol: "AAA", market: "US", phase: "opening", date: "2026-01-01", quantity: "5", source: [] },
    ] },
  };
  const input = { executions: [execution(2, "sell", "5", "12")], importHistory: [history] };
  const { index, counts } = prepareLivePairIndex(input);
  const { summaries } = createFullRecallEvidencePublication({ ...input, tokens: [] });
  const expected = episodes.buildTradeEpisodes(summaries[0].executions);
  expect(expected[0].initialPosition?.quantity).toBe("5");
  expect(bindPairs(summaries, JSON.parse(JSON.stringify(index)))).toBe(true);
  expect(preparedPairs(summaries[0].executions)).toStrictEqual(expected);
  expect(() => validateLivePairIndex(input, index, { ...counts, holdingCount: 1 })).toThrow();
  const changed = createFullRecallEvidencePublication({ ...input, executions: [execution(2, "sell", "5", "13")], tokens: [] });
  expect(bindPairs(changed.summaries, index)).toBe(false);
  index.groups[0].pairs[0][2] = [42];
  expect(() => validateLivePairIndex(input, index, counts)).toThrow();
  expect(bindPairs(createFullRecallEvidencePublication({ ...input, tokens: [] }).summaries, index)).toBe(false);
});

it("does not grant a new review token to an old episode when the immutable fills are reused", async () => {
  const input = { executions: [execution(1, "buy", "10", "4")], importHistory: [] };
  const tokens = [{ account: "A", instrument: "US:AAA", instance: "a", rule: "r", version: 1 }];
  const before = await prepareOwnedFullRecallEvidencePublication({ ...input, tokens }, async () => {});
  expect(bindPairs(before.summaries, prepareLivePairIndex(input).index)).toBe(true);
  const original = before.episodesForInstrument("US:AAA")[0];
  const next = await prepareOwnedFullRecallEvidencePublication({
    ...structuredClone(input), tokens: [{ ...tokens[0], version: 2 }],
    previousSummaryCache: preparedDisplaySummaryCache(before.displaySnapshot),
  }, async () => {});
  expect(next.summaries[0]).toBe(before.summaries[0]);
  const current = next.episodesForInstrument("US:AAA")[0];
  expect(current).toStrictEqual(original);
  expect(next.tokenFor(current)?.version).toBe(2);
  expect(next.tokenFor(original)).toBeUndefined();
});
