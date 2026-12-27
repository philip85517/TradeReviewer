import { describe, expect, it, vi } from "vitest";

import {
  marketRecoveryJobIdentity,
  marketRecoveryVersion,
  readUnfinishedMarketData,
  recoverySnapshotMatches,
  type MarketRecoverySnapshot,
} from "./market-refresh-recovery";

const job = {
  instrumentId: "US:AAA",
  symbol: "AAA",
  market: "US",
  requestedAt: "2026-12-26T00:00:00.000Z",
  status: "syncing" as const,
  intervals: [
    { interval: "1D" as const, status: "syncing" as const },
    { interval: "1h" as const, status: "not-requested" as const },
  ],
};

function snapshot(overrides: Partial<MarketRecoverySnapshot> = {}): MarketRecoverySnapshot {
  const identity = marketRecoveryJobIdentity(job);
  return {
    scopeKey: "scope-a",
    readAt: "2026-12-26T00:00:00.000Z",
    jobVersion: marketRecoveryVersion("scope-a", ["US:AAA"], ["US:AAA"], [identity]),
    taskIdentity: JSON.stringify(["US:AAA"]),
    ledgerIdentity: JSON.stringify(["US:AAA"]),
    inventoryIds: ["US:AAA"],
    unfinishedIds: ["US:AAA"],
    savedIds: ["US:AAA"],
    unsavedIds: [],
    temporaryIds: ["US:AAA"],
    temporaryOnlyIds: [],
    currentOnlyIds: [],
    jobs: [identity],
    ...overrides,
  };
}

describe("market recovery controller contract", () => {
  it("rejects a changed job version or scope before execution", () => {
    const before = snapshot();
    expect(recoverySnapshotMatches(before, snapshot())).toBe(true);
    expect(recoverySnapshotMatches(before, snapshot({ scopeKey: "scope-b" }))).toBe(false);
    expect(recoverySnapshotMatches(before, snapshot({ unfinishedIds: ["US:BBB"] }))).toBe(false);
    expect(recoverySnapshotMatches(before, snapshot({ jobVersion: "changed" }))).toBe(false);
  });

  it("does not project state when the durable read fails", async () => {
    await expect(readUnfinishedMarketData({
      storageClient: { getBootstrap: vi.fn().mockRejectedValue(new Error("offline")) },
      currentExecutionSnapshot: () => [],
      resumeScopeKey: "scope-a",
    })).rejects.toThrow("offline");
  });
});
