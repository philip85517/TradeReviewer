import { afterEach, expect, it, vi } from "vitest";
import { sameRefreshReviewIdentity } from "./workspace-library-page";

afterEach(() => vi.restoreAllMocks());

const entry = (accountId = "acct-1", executionIds = ["fill-1"]) => ({
  instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
  episodes: [{ episode: {
    id: "episode-1", accountId, accountLabel: accountId, startedAt: "2026-12-01T10:00:00Z",
    direction: "long", status: "closed", openingQuantity: "1", remainingQuantity: "0",
    instrument: { id: "US:TEST", symbol: "TEST", name: "Test", market: "US", currency: "USD" },
    executions: executionIds.map(id => ({ id })),
  } }],
}) as never;

const pending = {
  instrumentId: "US:TEST", episodeId: "episode-1", accountId: "acct-1",
  startedAt: "2026-12-01T10:00:00Z", executionIds: ["fill-1"],
};

it("accepts the same account and fill identity after a refresh", () => {
  expect(sameRefreshReviewIdentity(pending, entry())).toBe(true);
});

it("rejects an account change or merged fills instead of opening another round", () => {
  expect(sameRefreshReviewIdentity(pending, entry("acct-2"))).toBe(false);
  const merged = entry("acct-1", ["fill-1", "fill-2"]);
  expect(sameRefreshReviewIdentity(pending, merged)).toBe(false);
});
