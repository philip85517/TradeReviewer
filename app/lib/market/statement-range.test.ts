import { expect, it } from "vitest";
import { buildInstrumentTradeSummaries } from "../trades/instruments";
import { statementReplayBounds } from "./statement-range";

it("extends requested history through a no-trade inventory boundary without changing trade dates", () => {
  const summary = buildInstrumentTradeSummaries([{ id: "buy", accountId: "a", accountLabel: "a", instrument: { id: "US:ABC", market: "US", symbol: "ABC", name: "ABC", currency: "USD" }, executedAt: "2025-01-02T15:00:00Z", side: "buy", quantity: "100", price: "10", fee: "0", source: { platform: "futu", row: 1, statementPositions: [{ accountId: "a", market: "US", symbol: "ABC", date: "2025-04-30", phase: "closing", quantity: "50", source: [{ page: 1, row: 2 }] }] } }])[0];
  expect(statementReplayBounds(summary).lastAt).toBe("2025-04-30");
  expect(summary.lastTradeAt).toBe("2025-01-02T15:00:00Z");
});

it("honors a false open hint while retaining current evidence dates", () => {
  const summary = buildInstrumentTradeSummaries([{ id: "buy", accountId: "a", accountLabel: "a", instrument: { id: "US:ABC", market: "US", symbol: "ABC", name: "ABC", currency: "USD" }, executedAt: "2025-01-02T15:00:00Z", side: "buy", quantity: "1", price: "10", fee: "0", source: { platform: "futu", row: 1, statementPositions: [{ accountId: "a", market: "US", symbol: "ABC", date: "2025-04", phase: "closing", quantity: "1", source: [{ page: 1, row: 2 }] }] } }])[0];
  expect(statementReplayBounds(summary, false)).toEqual({ firstAt: "2025-01-02T15:00:00Z", lastAt: "2025-04-30", open: false });
  expect(statementReplayBounds(summary).open).toBe(true);
});

it("rescans mutable compatibility facts and monthly opening evidence on every fallback call", () => {
  const instrument = { id: "US:ABC", market: "US", symbol: "ABC", name: "ABC", currency: "USD" };
  const evidence = { accountId: "a", market: "US", symbol: "ABC", date: "2024-12", phase: "opening" as const, quantity: "0", source: [{ page: 1, row: 1 }] };
  const buy = { id: "buy", accountId: "a", accountLabel: "a", instrument, executedAt: "2025-01-02T15:00:00Z", side: "buy" as const, quantity: "1", price: "10", fee: "0", source: { platform: "futu", row: 1, openingPosition: evidence } };
  const sell = { ...buy, id: "sell", side: "sell" as const, executedAt: "2025-01-03T15:00:00Z", source: {platform:"futu",row:2} };
  const summary = buildInstrumentTradeSummaries([buy,sell])[0];
  expect(statementReplayBounds(summary)).toEqual({firstAt:"2024-12-01",lastAt:"2025-01-03T15:00:00Z",open:false});
  summary.executions[1].quantity="0.5";
  evidence.date="2024-11";
  expect(statementReplayBounds(summary)).toEqual({firstAt:"2024-11-01",lastAt:"2025-01-03T15:00:00Z",open:true});
});
