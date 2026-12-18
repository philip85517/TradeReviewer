import { expect, it, vi } from "vitest";
import { Temporal } from "@js-temporal/polyfill";
import type { TradeExecution } from "../trades/types";
import { applyTradeRevisionDelta, createTradeRevisionDeltaApplier } from "./apply-trade-revision-delta";

it("merges authoritative edits, deletes and additions into the latest rows in canonical order without mutation", () => {
  const row = (id: string, executedAt: string, quantity = "1"): TradeExecution => ({ id, executedAt, quantity, price: "10", fee: "0", side: "buy", instrument: { id: "i", symbol: "I", name: "I", market: "US", currency: "USD" }, accountId: "a", accountLabel: "A", source: { platform: "test", row: 1 } });
  const old = row("edit", "2026-01-02T00:00:00Z", "2");
  const latest = row("edit", "2026-01-03T00:00:00Z", "3");
  const unrelated = row("unrelated", "2026-01-04T00:00:00Z", "9");
  const removed = row("remove", "2026-01-01T00:00:00Z");
  const added = row("added", "2026-01-01T12:00:00Z");
  const current = [unrelated, removed, old];
  const delta = { revision: { id: "r", instrumentId: "i", accountId: "a", reason: "test", recordedAt: "now", changes: [{ before: old, after: old }] }, upserts: [latest, added], removedIds: ["remove"] };
  const before = structuredClone({ current, delta });
  expect(applyTradeRevisionDelta(current, delta)).toEqual([added, latest, unrelated]);
  expect({ current, delta }).toEqual(before);
});


it("keeps cached revision sorting current across edits and clear", () => {
  const row = (id: string, executedAt: string): TradeExecution => ({ id, executedAt, quantity: "1", price: "10", fee: "0", side: "buy", instrument: { id: "i", symbol: "I", name: "I", market: "US", currency: "USD" }, accountId: "a", accountLabel: "A", source: { platform: "test", row: 1 } });
  const date = row("date", "2026-01-01");
  const first = row("first", "2026-01-01T00:00:00+14:00");
  const second = row("second", "2025-12-31T23:00:00-12:00");
  const rows = [date, first, second];
  const delta = { revision: { id: "r", instrumentId: "i", accountId: "a", reason: "test", recordedAt: "now", changes: [] }, upserts: [], removedIds: [] };
  const applier = createTradeRevisionDeltaApplier();
  const check = () => expect(applier.apply(rows, delta)).toEqual(applyTradeRevisionDelta(rows, delta));
  const parse = vi.spyOn(Temporal.Instant, "from");
  try {
    applier.apply(rows, delta);
    const cold = parse.mock.calls.length;
    expect(cold).toBeGreaterThan(0);
    applier.apply(rows, delta);
    expect(parse.mock.calls.length).toBe(cold);
    applier.clear(); applier.apply(rows, delta);
    expect(parse.mock.calls.length).toBeGreaterThan(cold);
  } finally { parse.mockRestore(); }
  check();
  first.executedAt = "2024-01-01T00:00:00Z"; first.source.sourceOrder = -1; first.id = "changed";
  check(); applier.clear(); check();
});
