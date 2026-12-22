import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openSqliteDatabase } from "./sqlite";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function database() {
  const directory = mkdtempSync(join(tmpdir(), "import-batch-scopes-"));
  directories.push(directory);
  return openSqliteDatabase(join(directory, "test.sqlite"));
}

const monthly = (accountId: string, positionAccount = accountId, eventAccount = accountId, zeroAccount = accountId) => JSON.stringify({
  id: "monthly", fileName: "monthly.pdf", sourceLabel: "test", importedAt: "2026-01-02",
  tradeCount: 0, instrumentCount: 1, excludedInstrumentCount: 0, duplicateTradeCount: 0,
  unresolvedInstrumentCount: 0,
  monthly: {
    documentId: "monthly", accountId, templateIds: [], reviewRequired: false,
    positions: [{ accountId: positionAccount, market: "US", symbol: "TEST", date: "2026-01-01", phase: "opening", quantity: "1", source: [] }],
    events: [{ id: "event", accountId: eventAccount, date: "2026-01-01", description: "event", kind: "other", source: [] }],
    zeroStockEvidence: [{ accountId: zeroAccount, date: "2026-01-01", phase: "opening", proof: "complete-cash-only-asset-breakdown", markets: ["US"], source: [{ page: 1, row: 1 }, { page: 1, row: 2 }, { page: 1, row: 3 }] }],
  },
});

describe("import batch scope migration", () => {
  it("keeps empty months and refreshes deduplicated accounts on replace and revision key changes", () => {
    const db = database();
    try {
      db.prepare("insert into instruments(id, symbol, name, market, currency) values(?,?,?,?,?)")
        .run("US:TEST", "TEST", "Test", "US", "USD");
      db.prepare("insert into import_batches(id, imported_at, reconciliation_json) values(?,?,?)")
        .run("batch", "2026-01-02", monthly("account-a", "account-b", "account-a", "account-c"));
      expect(db.prepare("select batch_id, account_id, has_monthly from import_batch_scopes where batch_id=? order by account_id").all("batch"))
        .toEqual([
          { batch_id: "batch", account_id: null, has_monthly: 1 },
          { batch_id: "batch", account_id: "account-a", has_monthly: 0 },
          { batch_id: "batch", account_id: "account-b", has_monthly: 0 },
          { batch_id: "batch", account_id: "account-c", has_monthly: 0 },
        ]);

      db.prepare("insert into import_batches(id, imported_at, reconciliation_json) values(?,?,?)")
        .run("empty", "2026-02-02", JSON.stringify({ id: "empty", importedAt: "2026-02-02", monthly: { documentId: "empty", templateIds: [], reviewRequired: false, positions: [], events: [] } }));
      expect(db.prepare("select batch_id, account_id, has_monthly from import_batch_scopes where batch_id='empty'").all())
        .toEqual([{ batch_id: "empty", account_id: null, has_monthly: 1 }]);

      db.prepare("insert or replace into import_batches(id, imported_at, reconciliation_json) values(?,?,?)")
        .run("batch", "2026-03-02", monthly("account-new"));
      expect(db.prepare("select account_id from import_batch_scopes where batch_id='batch' and account_id is not null order by account_id").all())
        .toEqual([{ account_id: "account-new" }]);

      db.prepare("insert into trade_revisions(id, instrument_id, account_id, request_json, revision_json, recorded_at) values(?,?,?,?,?,?)")
        .run("batch", "US:TEST", "revision-column", JSON.stringify({ accountId: "revision-a" }), "{}", "2026-03-03");
      expect(db.prepare("select account_id from import_batch_scopes where batch_id='batch' and account_id is not null order by account_id").all())
        .toEqual([{ account_id: "account-new" }, { account_id: "revision-a" }]);

      db.prepare("insert into import_batches(id, imported_at, reconciliation_json) values(?,?,?)")
        .run("other", "2026-04-02", JSON.stringify({ id: "other", importedAt: "2026-04-02" }));
      db.prepare("update trade_revisions set id=?, request_json=? where id=?")
        .run("other", JSON.stringify({ accountId: "revision-b" }), "batch");
      expect(db.prepare("select batch_id, account_id from import_batch_scopes where account_id like 'revision-%' order by batch_id").all())
        .toEqual([{ batch_id: "other", account_id: "revision-b" }]);
      db.prepare("delete from trade_revisions where id='other'").run();
      expect(db.prepare("select batch_id, account_id from import_batch_scopes where account_id like 'revision-%'").all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("removes the displaced batch and its accounts on fingerprint replacement", () => {
    const db = database();
    try {
      db.exec("pragma recursive_triggers = off");
      const replace = db.prepare("insert or replace into import_batches(id, source_fingerprint, imported_at, reconciliation_json) values(?, 'same', '2026-04-02', ?)");
      replace.run("old", monthly("account-old"));
      replace.run("new", monthly("account-new"));
      expect(db.prepare("select batch_id, account_id from import_batch_scopes order by account_id").all())
        .toEqual([{ batch_id: "new", account_id: null }, { batch_id: "new", account_id: "account-new" }]);
    } finally {
      db.close();
    }
  });

  it("pushes a batch_id predicate through the shared account view", () => {
    const db = database();
    try {
      const plan = db.prepare("explain query plan select batch_id, account_id from import_batch_scope_accounts where batch_id=?").all("missing");
      expect(plan.some(row => String((row as { detail?: unknown }).detail ?? "").includes("SCAN import_batches"))).toBe(false);
    } finally {
      db.close();
    }
  });
});
