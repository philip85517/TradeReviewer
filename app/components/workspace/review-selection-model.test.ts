import { expect, it } from "vitest";
import { DEFAULT_SHARED_SCOPE } from "../../lib/reviews/shared-scope";
import { buildInstrumentTradeSummaries } from "../../lib/trades/instruments";
import { buildTradeLibraryEntries } from "../../lib/trades/library";
import { buildWorkspaceScopedEntries, buildWorkspaceScopedEntriesCached } from "./review-selection-model";

it("only reuses the last projection for the same entries, accounts and activity range", () => {
  const entries = buildTradeLibraryEntries(buildInstrumentTradeSummaries(["AAA", "BBB"].map(id => ({
    id, accountId: "a", accountLabel: "账户",
    instrument: { id, symbol: id, name: id, market: "US", currency: "USD" },
    source: { platform: "fixture", row: 1, tradingNature: "live" },
    side: "buy", executedAt: "2026-01-02T14:30:00.000Z", quantity: "1", price: "10", fee: "0",
  }))), {}, {});
  const scope = DEFAULT_SHARED_SCOPE;
  const first = buildWorkspaceScopedEntriesCached(entries, null, scope, { byEntry: new Map() });
  expect(first.entries).toHaveLength(2);
  const changed = [entries[1]!, { ...entries[0]! }];
  const next = buildWorkspaceScopedEntriesCached(changed, null, scope, first.cache);
  expect(next.entries).toEqual(buildWorkspaceScopedEntries(changed, null, scope));
  expect(next.entries[0]).toBe(first.entries[1]);
  expect(next.entries[1]).not.toBe(first.entries[0]);
  expect(next.cache.byEntry.has(entries[0]!)).toBe(false);
  expect(buildWorkspaceScopedEntriesCached(entries, null, { ...scope, accountIds: ["b"] }, first.cache).entries).toEqual([]);
  expect(buildWorkspaceScopedEntriesCached(entries, { from: "2026-02-01", to: null }, scope, first.cache).entries).toEqual([]);
  const duplicate = buildWorkspaceScopedEntriesCached([entries[0]!, entries[0]!], null, scope, first.cache);
  expect(duplicate.entries).toHaveLength(2);
  expect(duplicate.entries[0]).not.toBe(duplicate.entries[1]);
});
