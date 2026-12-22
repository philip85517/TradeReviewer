import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { initializeSqlite } from "../../../db/sqlite";
import { createBusinessProjectionReadPort } from "./business-projection-read-port";
import { createBusinessProjectionStore } from "./business-projection-store";
import {
  BUSINESS_PROJECTION_RULE_VERSION,
  businessProjectionSnapshotVersion,
  isSupportedBusinessProjectionRuleVersion,
  matchesBusinessProjectionFence,
  matchesBusinessProjectionIdentity,
  requireBusinessProjectionRuleVersion,
  sameBusinessProjectionVersions,
} from "./business-projection-rules";

const head = { instance: "instance", rule_version: BUSINESS_PROJECTION_RULE_VERSION, generation: 4 };
const capture = { instance: "instance", ruleVersion: BUSINESS_PROJECTION_RULE_VERSION, generation: 4 };

describe("simulation library projection rules", () => {
  it("accepts only the current independent runtime rule", () => {
    expect(BUSINESS_PROJECTION_RULE_VERSION).toBe(3);
    expect(isSupportedBusinessProjectionRuleVersion(3)).toBe(true);
    expect(isSupportedBusinessProjectionRuleVersion(2)).toBe(false);
    expect(isSupportedBusinessProjectionRuleVersion(4)).toBe(false);
    expect(isSupportedBusinessProjectionRuleVersion(undefined)).toBe(false);
    expect(() => requireBusinessProjectionRuleVersion(2)).toThrow(/Unsupported/);
    expect(() => requireBusinessProjectionRuleVersion(4)).toThrow(/Unsupported/);
    expect(() => requireBusinessProjectionRuleVersion(undefined)).toThrow(/Unsupported/);
  });

  it("keeps snapshot and capture fences pure and exact", () => {
    expect(businessProjectionSnapshotVersion(head)).toBe("instance:4");
    expect(matchesBusinessProjectionIdentity(capture, head)).toBe(true);
    expect(matchesBusinessProjectionFence(capture, head)).toBe(true);
    expect(matchesBusinessProjectionFence({ ...capture, generation: 3 }, head)).toBe(false);
    expect(matchesBusinessProjectionFence({ ...capture, ruleVersion: 2 }, head)).toBe(false);
    expect(matchesBusinessProjectionFence({ ...capture, instance: "other" }, head)).toBe(false);
  });

  it("compares ordered pending scopes without involving SQLite or DDL", () => {
    const versions = [{ run_id: "run", account: '"account"', instrument_id: "instrument", version: 2 }];
    expect(sameBusinessProjectionVersions(versions, [...versions])).toBe(true);
    expect(sameBusinessProjectionVersions(versions, [{ ...versions[0], version: 3 }])).toBe(false);
    expect(sameBusinessProjectionVersions(versions, [])).toBe(false);
  });

  it("rejects old, future, and missing runtime versions on both ports", async () => {
    const db = new DatabaseSync(":memory:");
    initializeSqlite(db);
    const store = createBusinessProjectionStore(db);
    const read = createBusinessProjectionReadPort(db);
    const context = { signal: new AbortController().signal };
    try {
      for (const version of [2, 4]) {
        db.prepare("UPDATE library_projection_head SET rule_version=? WHERE id=1").run(version);
        expect(() => store.status()).toThrow(/Unsupported/);
        expect(() => store.recordFailure("must not write")).toThrow(/Unsupported/);
        await expect(read.readOptions({ mode: "simulation", from: "", to: "" }, context))
          .rejects.toMatchObject({ reason: "initializing" });
      }
      db.prepare("DELETE FROM library_projection_head WHERE id=1").run();
      expect(() => store.status()).toThrow(/Unsupported/);
      await expect(read.readOptions({ mode: "simulation", from: "", to: "" }, context))
        .rejects.toMatchObject({ reason: "initializing" });
    } finally {
      db.close();
    }
  });
});
