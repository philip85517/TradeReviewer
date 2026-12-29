import { expect, it, vi } from "vitest";
import { createHomeMarketReadScheduler } from "../../lib/market/home-market-read-scheduler";
import { createDailyInventoryReader } from "./daily-inventory-reader";

const items = Array.from({ length: 9 }, (_, i) => ({
  id: "US:" + i, startDate: "2020-01-01", endDate: "2020-01-0" + (i + 1),
}));

it("retains per-instrument ranges, failures and partial batches through the scheduler", async () => {
  const scheduler = createHomeMarketReadScheduler();
  const getDailyMarketBatch = vi.fn(async (rows: typeof items) =>
    new Map(rows.filter(r => r !== items[2]).map(r => [r.id, { candles: [], coverage: [] }])));
  const read = createDailyInventoryReader({ getDailyMarketBatch }, scheduler, new AbortController().signal);
  const results = await Promise.allSettled(items.map(read));
  expect(getDailyMarketBatch.mock.calls.map(([rows]) => rows)).toEqual([items.slice(0, 8), items.slice(8)]);
  expect(results.map(r => r.status)).toEqual(items.map((_, i) => i === 2 ? "rejected" : "fulfilled"));
  scheduler.dispose();
});

it("cancels the inventory before dispatch without reading abandoned instruments", async () => {
  const controller = new AbortController();
  const scheduler = createHomeMarketReadScheduler();
  const getDailyMarketBatch = vi.fn(async () => new Map());
  const read = createDailyInventoryReader({ getDailyMarketBatch }, scheduler, controller.signal);
  const result = Promise.allSettled(items.map(read));
  controller.abort();
  expect((await result).every(r => r.status === "rejected" && r.reason.name === "AbortError")).toBe(true);
  expect(getDailyMarketBatch).not.toHaveBeenCalled();
  scheduler.dispose();
});
