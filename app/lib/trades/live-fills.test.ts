import { expect, it } from "vitest";
import { buildReviewQueue } from "../reviews/review-queue";
import { buildInstrumentTradeSummaries } from "./instruments";
import { buildTradeLibraryEntries } from "./library";
import { buildLiveFills, liveFillPage } from "./live-fills";
import type { TradeExecution } from "./types";

function execution(row: number, side: TradeExecution["side"], quantity: string, fee: string): TradeExecution {
  return {
    id: "fill-" + row, accountId: "a", accountLabel: "A",
    instrument: { id: "US:AAA", market: "US", symbol: "AAA", name: "AAA", currency: "USD" },
    source: { platform: "tiger", row, tradeNature: "live" },
    executedAt: `2026-01-0${row}T15:00:00Z`, side, quantity, price: "10.1234", fee,
  };
}

function queue(executions: TradeExecution[]) {
  return buildReviewQueue(buildTradeLibraryEntries(buildInstrumentTradeSummaries(executions), {}, {}));
}

it("shows each source once across a LIFO close of 50 + 30 and the remaining 70 open", () => {
  const first = execution(1, "buy", "100", "3.50");
  const second = execution(2, "buy", "50", "2");
  const sell = execution(3, "sell", "80", "4");
  const [row] = queue([first, second, sell]);
  const project = (id: string, status: "open" | "closed", executions: TradeExecution[]) => ({
    entry: row.entry,
    item: { ...row.item, episode: { ...row.item.episode, id, status, executions } },
  });
  const closed = project("closed", "closed", [second, { ...first, quantity: "30", fee: "1.05" }, sell]);
  const open = project("open", "open", [{ ...first, quantity: "70", fee: "2.45" }]);
  const fills = buildLiveFills([closed, open, closed]);
  expect(fills.map(f => [f.side, f.quantity, f.fee, f.episodeIds])).toEqual([
    ["buy", "100", "3.50", ["closed", "open"]],
    ["buy", "50", "2", ["closed"]],
    ["sell", "80", "4", ["closed"]],
  ]);
  expect(buildLiveFills([open])).toEqual([{ ...fills[0], episodeIds: ["open"] }]);
});

it("resolves both sides of a reversal and isolates accounts sharing a source id", () => {
  const buy = execution(1, "buy", "10", "0");
  const sell = execution(2, "sell", "20", "3");
  const other = { ...buy, accountId: "b", source: { ...buy.source, feeStatus: "unknown" as const } };
  const rows = queue([buy, sell, other]);
  const all = buildLiveFills(rows);
  expect(all).toHaveLength(3);
  expect(all[2]).toMatchObject({ quantity: "20", fee: "3" });
  expect(all[2].episodeIds).toHaveLength(2);
  expect(buildLiveFills(rows.filter(row => row.item.episode.accountId === "b"))).toEqual([
    expect.objectContaining({ id: '["b","US:AAA","fill-1"]', fee: null, price: "10.1234" }),
  ]);
  expect(all[0].fee).toBe("0");
});

it("orders exchange dates before timestamps, preserving settlement currency and immutable page order", () => {
  const first = execution(1, "buy", "10", "0");
  const second = execution(2, "buy", "10", "1");
  const third = execution(3, "buy", "10", "2");
  second.executedAt = "2026-01-03T01:30:00Z"; // Still January 2 in New York.
  third.source.tradingDate = "2025-12-31";
  third.source.settlement = { currency: "HKD", quantity: "10", grossAmount: "100", netAmount: "101", fees: {} };
  first.source.marketCalendarDate = "2026-01-02";
  const fills = buildLiveFills(queue([third, second, first]));
  expect(fills.map(f => [f.tradingDate, f.fee])).toEqual([
    ["2025-12-31", "2"], ["2026-01-02", "0"], ["2026-01-02", "1"],
  ]);
  expect(fills[0]).toMatchObject({ currency: "USD", feeCurrency: "HKD" });
  const list = Array.from({ length: 51 }, (_, i) => ({ ...fills[0], id: String(i) }));
  expect(liveFillPage(list, 1, true).rows.map(f => f.id)).toEqual(Array.from({ length: 50 }, (_, i) => String(50 - i)));
  expect(liveFillPage(list, 2, true)).toEqual({ page: 2, total: 51, rows: [list[0]] });
  expect(liveFillPage(list, 3)).toEqual({ page: 2, total: 51, rows: [list[50]] });
  expect(list[0].id).toBe("0");
  expect(liveFillPage([], 0)).toEqual({ page: 1, total: 0, rows: [] });
});

it("prefers a literal :close id while resolving the other split to the whole original", () => {
  const original = execution(1, "buy", "20", "3");
  const literal = { ...execution(2, "buy", "7", "1"), id: "fill-1:close" };
  const [row] = queue([original, literal]);
  const episode = { ...row.item.episode, executions: [
    { ...literal, quantity: "2" },
    { ...original, id: " fill-1:reverse ", quantity: "5" },
  ] };
  const fills = buildLiveFills([{ entry: row.entry, item: { ...row.item, episode } }]);
  expect(fills.map(fill => [fill.id, fill.quantity, fill.fee])).toEqual([
    ['["a","US:AAA","fill-1"]', "20", "3"],
    ['["a","US:AAA","fill-1:close"]', "7", "1"],
  ]);
});
