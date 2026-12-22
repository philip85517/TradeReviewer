import { expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { initializeSqlite } from "../../../db/sqlite";
import { createBusinessProjectionStore } from "./business-projection-store";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

it("persists atomic projections and source invalidation", () => {
  const dir = mkdtempSync(
    join(process.cwd(), ".data/library-projection-acceptance-"),
  );
  const path = join(dir, "test.sqlite");
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode=WAL");
  initializeSqlite(db);
  initializeSqlite(db);
  db.exec(
    "INSERT INTO instruments(id,symbol,name,market,currency) VALUES ('CN-SH:1','1','name','CN-SH','CNY')",
  );
  const insert = db.prepare(
    "INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,currency,evidence_json,trade_nature,simulation_run_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  const evidence = (role: string) =>
    JSON.stringify({
      source: {
        platform: "tradingview",
        simulationRunId: "run",
        simulationTradeId: "1",
        simulationRole: role,
        fileName: "source_2026-01-01.csv",
      },
    });
  insert.run(
    "entry",
    "CN-SH:1",
    "a",
    "buy",
    "2020-01-01",
    "2",
    "10",
    "1",
    "CNY",
    evidence("entry"),
    "simulation",
    "run",
  );
  insert.run(
    "exit",
    "CN-SH:1",
    "a",
    "sell",
    "2020-01-02",
    "2",
    "15",
    "2",
    "CNY",
    evidence("exit"),
    "simulation",
    "run",
  );
  const store = createBusinessProjectionStore(db);
  const capture = store.capturePending();
  expect(store.publish(capture)).toBe("published");
  expect(store.publish(capture)).toBe("already-published");
  const model = JSON.parse(
    (
      db
        .prepare("SELECT model_json FROM library_projection_practices")
        .get() as { model_json: string }
    ).model_json,
  );
  expect(model.row.net.value.amount).toBe("7");
  expect(model).not.toHaveProperty("pairs");
  expect(
    db.prepare("SELECT count(*) AS count FROM library_projection_pairs").get(),
  ).toEqual({ count: 1 });
  expect(model).not.toHaveProperty("pairs");
  expect(
    db.prepare("SELECT count(*) AS count FROM library_projection_pairs").get(),
  ).toEqual({ count: 1 });
  db.prepare("UPDATE executions SET fee='2' WHERE id='entry'").run();
  const stale = store.capturePending();
  db.prepare("UPDATE instruments SET name='renamed' WHERE id='CN-SH:1'").run();
  expect(store.publish(stale)).toBe("stale");
  db.prepare(
    "UPDATE executions SET account='b' WHERE id='entry' OR id='exit'",
  ).run();
  const moved = store.capturePending();
  expect(moved.items.length).toBe(2);
  const reader = new DatabaseSync(path);
  reader.exec("BEGIN");
  expect(
    reader.prepare("SELECT account FROM library_projection_practices").all(),
  ).toEqual([{ account: '"a"' }]);
  expect(store.publish(moved)).toBe("published");
  expect(
    reader.prepare("SELECT account FROM library_projection_practices").all(),
  ).toEqual([{ account: '"a"' }]);
  reader.exec("COMMIT");
  expect(
    reader.prepare("SELECT account FROM library_projection_practices").all(),
  ).toEqual([{ account: '"b"' }]);
  reader.close();
  expect(store.publish(capture)).toBe("stale");
  const second = new DatabaseSync(path);
  expect(
    second.prepare("SELECT account FROM library_projection_practices").all(),
  ).toEqual([{ account: '\"b\"' }]);
  second.close();
  db.prepare("DELETE FROM executions WHERE id='exit'").run();
  store.recordFailure("failure");
  expect(store.status().pendingCount).toBe(1);
  db.close();
  const reopened = new DatabaseSync(path);
  const resumed = createBusinessProjectionStore(reopened);
  expect(resumed.status().lastError).toBe("failure");
  expect(resumed.publish(resumed.capturePending())).toBe("published");
  const unknown = JSON.parse(
    (
      reopened
        .prepare("SELECT model_json FROM library_projection_practices")
        .get() as { model_json: string }
    ).model_json,
  );
  expect(unknown.row.net.state).toBe("unknown");
  reopened.prepare("UPDATE executions SET account=NULL WHERE id='entry'").run();
  expect(resumed.status().pendingCount).toBe(2);
  reopened.close();
  rmSync(dir, { recursive: true, force: true });
});

it("tracks real SqliteStore imports and duplicate retries", async () => {
  const { SqliteStore } = await import("../storage/sqlite-store");
  const dir = mkdtempSync(
    join(process.cwd(), ".data/library-projection-acceptance-"),
  );
  const db = new DatabaseSync(join(dir, "test.sqlite"));
  initializeSqlite(db);
  const source = {
    platform: "tradingview",
    inputKind: "tradingview" as const,
    tradeNature: "simulation" as const,
    simulationRunId: "run",
    simulationTradeId: "1",
    simulationRole: "entry" as const,
    timePrecision: "date-only" as const,
    sourceTimezone: "Asia/Shanghai",
    row: 1,
    fileName: "source_2026-01-01.csv",
  };
  const execution = {
    id: "one",
    source,
    accountId: "a",
    accountLabel: "a",
    instrument: {
      id: "CN-SH:1",
      symbol: "1",
      name: "name",
      market: "CN-SH",
      currency: "CNY",
    },
    side: "buy" as const,
    executedAt: "2020-01-01T00:00:00Z",
    quantity: "2",
    price: "10",
    fee: "1",
  };
  const store = new SqliteStore(db);
  const projection = createBusinessProjectionStore(db);
  store.mergeExecutions([execution]);
  expect(projection.status().pendingCount).toBe(1);
  expect(projection.publish(projection.capturePending())).toBe("published");
  store.mergeExecutions([execution]);
  expect(store.getExecutions()).toHaveLength(1);
  db.exec("BEGIN");
  db.prepare("UPDATE executions SET fee='9' WHERE id='one'").run();
  db.exec("ROLLBACK");
  expect(projection.status().pendingCount).toBe(0);
  const before = store.getExecutions()[0];
  const revision = {
    id: "revision",
    instrumentId: "CN-SH:1",
    accountId: "a",
    reason: "fee correction",
    changes: [{ before, after: { ...before, fee: "2" } }],
  };
  store.reviseTrades(revision);
  expect(projection.status().pendingCount).toBe(1);
  expect(projection.publish(projection.capturePending())).toBe("published");
  store.reviseTrades(revision);
  expect(projection.status().pendingCount).toBe(0);
  const corrected = store.getExecutions()[0];
  store.reviseTrades({
    id: "delete",
    instrumentId: "CN-SH:1",
    accountId: "a",
    reason: "remove",
    changes: [{ before: corrected, after: null }],
  });
  expect(projection.publish(projection.capturePending())).toBe("published");
  expect(
    db
      .prepare("SELECT count(*) AS count FROM library_projection_practices")
      .get(),
  ).toEqual({ count: 0 });
  store.reviseTrades({
    id: "restore",
    instrumentId: "CN-SH:1",
    accountId: "a",
    reason: "restore",
    changes: [{ before: null, after: corrected }],
  });
  expect(projection.publish(projection.capturePending())).toBe("published");
  expect(
    db
      .prepare("SELECT count(*) AS count FROM library_projection_practices")
      .get(),
  ).toEqual({ count: 1 });
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

it("invalidates REPLACE old and new scopes and batch record counts", () => {
  const dir = mkdtempSync(
    join(process.cwd(), ".data/library-projection-acceptance-"),
  );
  const db = new DatabaseSync(join(dir, "test.sqlite"));
  initializeSqlite(db);
  db.exec(`INSERT INTO instruments(id,symbol,name,market,currency) VALUES ('CN-SH:1','1','name','CN-SH','CNY');
    INSERT INTO import_batches(id,imported_at,record_count,reconciliation_json) VALUES ('batch','2026-01-01',1,'{"simulationRunId":"run","fileName":"source_2026-01-01.csv"}');`);
  const evidence = JSON.stringify({
    source: {
      platform: "tradingview",
      simulationRunId: "run",
      simulationTradeId: "1",
      simulationRole: "entry",
      fileName: "source_2026-01-01.csv",
    },
  });
  const sql = `INSERT OR REPLACE INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,currency,evidence_json,trade_nature,simulation_run_id) VALUES ('one','CN-SH:1',?,'buy','2020-01-01','2','10','1','CNY',?,'simulation','run')`;
  db.prepare(sql).run("a", evidence);
  const projection = createBusinessProjectionStore(db);
  expect(projection.publish(projection.capturePending())).toBe("published");
  db.prepare(sql).run("b", evidence);
  expect(projection.status().pendingCount).toBe(2);
  expect(projection.publish(projection.capturePending())).toBe("published");
  db.prepare("UPDATE import_batches SET record_count=2 WHERE id=?").run(
    "batch",
  );
  expect(projection.status().pendingCount).toBe(1);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

it("keeps a surviving practice ordinal after its same-date neighbor is removed", () => {
  const dir = mkdtempSync(
    join(process.cwd(), ".data/library-projection-acceptance-"),
  );
  const db = new DatabaseSync(join(dir, "test.sqlite"));
  initializeSqlite(db);
  db.exec(
    "INSERT INTO instruments(id,symbol,name,market,currency) VALUES ('CN-SH:1','1','name','CN-SH','CNY')",
  );
  const insert = db.prepare(
    "INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,currency,evidence_json,trade_nature,simulation_run_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  for (const run of ["a", "b"]) {
    const evidence = JSON.stringify({
      source: {
        platform: "tradingview",
        simulationRunId: run,
        simulationTradeId: "1",
        simulationRole: "entry",
        fileName: "source_2026-01-01.csv",
      },
    });
    insert.run(
      run,
      "CN-SH:1",
      "a",
      "buy",
      "2020-01-01",
      "2",
      "10",
      "1",
      "CNY",
      evidence,
      "simulation",
      run,
    );
  }
  const projection = createBusinessProjectionStore(db);
  projection.publish(projection.capturePending());
  const rows = () =>
    (
      db
        .prepare("SELECT model_json FROM library_projection_practices")
        .all() as { model_json: string }[]
    )
      .map((r) => JSON.parse(r.model_json).row.sequence)
      .sort();
  expect(rows()).toEqual([1, 2]);
  db.prepare("DELETE FROM executions WHERE id='a'").run();
  projection.publish(projection.capturePending());
  expect(rows()).toEqual([2]);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

it("migrates existing NULL-account executions without changing source rows", async () => {
  const { SQLITE_MIGRATIONS } = await import("../../../db/sqlite-schema");
  const dir = mkdtempSync(
    join(process.cwd(), ".data/library-projection-acceptance-"),
  );
  const db = new DatabaseSync(join(dir, "test.sqlite"));
  db.exec(
    "CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,checksum TEXT NOT NULL,applied_at TEXT NOT NULL DEFAULT current_timestamp)",
  );
  for (const migration of SQLITE_MIGRATIONS.filter((m) => m.version <= 22)) {
    db.exec(migration.sql);
    db.prepare(
      "INSERT INTO schema_migrations(version,name,checksum) VALUES (?,?,?)",
    ).run(migration.version, migration.name, migration.checksum);
  }
  db.exec(
    "INSERT INTO instruments(id,symbol,name,market,currency) VALUES ('CN-SH:1','1','name','CN-SH','CNY'); INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,trade_nature,simulation_run_id) VALUES ('one','CN-SH:1',NULL,'buy','2020-01-01','2','10','simulation','run')",
  );
  const before = db.prepare("SELECT * FROM executions").all();
  initializeSqlite(db);
  initializeSqlite(db);
  expect(db.prepare("SELECT * FROM executions").all()).toEqual(before);
  expect(
    db.prepare("SELECT account FROM library_projection_versions").all(),
  ).toEqual([{ account: "null" }]);
  expect(createBusinessProjectionStore(db).status().pendingCount).toBe(1);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

it("batch replacement invalidates both runs and trigger failure rolls back source", () => {
  const dir = mkdtempSync(
    join(process.cwd(), ".data/library-projection-acceptance-"),
  );
  const db = new DatabaseSync(join(dir, "test.sqlite"));
  initializeSqlite(db);
  db.exec(
    "INSERT INTO instruments(id,symbol,name,market,currency) VALUES ('CN-SH:1','1','name','CN-SH','CNY')",
  );
  const insert = db.prepare(
    "INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,currency,evidence_json,trade_nature,simulation_run_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  for (const run of ["a", "b"])
    insert.run(
      run,
      "CN-SH:1",
      "a",
      "buy",
      "2020-01-01",
      "2",
      "10",
      "1",
      "CNY",
      JSON.stringify({
        source: {
          platform: "tradingview",
          simulationRunId: run,
          simulationTradeId: "1",
          simulationRole: "entry",
          fileName: "source_2026-01-01.csv",
        },
      }),
      "simulation",
      run,
    );
  const batch = db.prepare(
    "INSERT OR REPLACE INTO import_batches(id,imported_at,record_count,reconciliation_json) VALUES ('batch','2026-01-01',1,?)",
  );
  batch.run(JSON.stringify({ simulationRunId: "a" }));
  const projection = createBusinessProjectionStore(db);
  projection.publish(projection.capturePending());
  batch.run(JSON.stringify({ simulationRunId: "b" }));
  expect(projection.status().pendingCount).toBe(2);
  projection.publish(projection.capturePending());
  db.exec(
    "CREATE TRIGGER reject_projection BEFORE UPDATE ON library_projection_versions BEGIN SELECT RAISE(ABORT,'reject projection'); END",
  );
  expect(() =>
    db.prepare("UPDATE executions SET fee='9' WHERE id='a'").run(),
  ).toThrow("reject projection");
  expect(db.prepare("SELECT fee FROM executions WHERE id='a'").get()).toEqual({
    fee: "1",
  });
  expect(projection.status().pendingCount).toBe(0);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

it("publishes NULL and empty account scopes distinctly and removes tombstones", async () => {
  const { buildBusinessPracticeModels } = await import(
    "./business-practice-builder"
  );
  const dir = mkdtempSync(
    join(process.cwd(), ".data/library-projection-acceptance-"),
  );
  const db = new DatabaseSync(join(dir, "test.sqlite"));
  initializeSqlite(db);
  db.exec(
    "INSERT INTO instruments(id,symbol,name,market,currency) VALUES ('CN-SH:1','1','name','CN-SH','CNY')",
  );
  const insert = db.prepare(
    "INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,currency,evidence_json,trade_nature,simulation_run_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  for (const [run, account] of [
    ["null-run", null],
    ["empty-run", ""],
  ] as const)
    for (const role of ["entry", "exit"] as const)
      insert.run(
        `${run}-${role}`,
        "CN-SH:1",
        account,
        role === "entry" ? "buy" : "sell",
        role === "entry" ? "2020-01-01" : "2020-01-02",
        "2",
        role === "entry" ? "10" : "15",
        "1",
        "CNY",
        JSON.stringify({
          source: {
            platform: "tradingview",
            simulationRunId: run,
            simulationTradeId: "1",
            simulationRole: role,
            fileName: "source_2026-01-01.csv",
          },
        }),
        "simulation",
        run,
      );
  const store = createBusinessProjectionStore(db);
  const captured = store.capturePending();
  expect(captured.items).toHaveLength(2);
  for (const item of captured.items) {
    const rows = db
      .prepare(
        "SELECT e.*,i.symbol,i.name,i.market FROM executions e JOIN instruments i ON i.id=e.instrument_id WHERE e.simulation_run_id=? ORDER BY e.executed_at,e.id",
      )
      .all(item.run_id) as never;
    expect(item.model).toEqual(buildBusinessPracticeModels(rows, [])[0] ?? null);
    if (item.model) expect(item.model.row.sequence).toBe(1);
  }
  const allRows = db
    .prepare(
      `SELECT e.*,i.symbol,i.name,i.market FROM executions e JOIN instruments i ON i.id=e.instrument_id ORDER BY e.simulation_run_id,e.account,e.instrument_id,e.executed_at,e.id`,
    )
    .all() as never;
  expect(buildBusinessPracticeModels(allRows, [])).toEqual([]);
  expect(store.publish(captured)).toBe("published");
  expect(
    db
      .prepare(
        "SELECT account FROM library_projection_practices ORDER BY account",
      )
      .all(),
  ).toEqual([]);
  db.prepare("DELETE FROM executions WHERE simulation_run_id='null-run'").run();
  expect(store.publish(store.capturePending())).toBe("published");
  expect(db.prepare("SELECT account FROM library_projection_practices").all()).toEqual([]);
  expect(
    db
      .prepare(
        "SELECT dirty FROM library_projection_versions WHERE account='null'",
      )
      .get(),
  ).toEqual({ dirty: 0 });
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

it("checks duplicate capture versions inside the publication transaction", () => {
  const dir = mkdtempSync(
    join(process.cwd(), ".data/library-projection-acceptance-"),
  );
  const db = new DatabaseSync(join(dir, "test.sqlite"));
  initializeSqlite(db);
  db.exec(
    "INSERT INTO instruments(id,symbol,name,market,currency) VALUES ('CN-SH:1','1','name','CN-SH','CNY')",
  );
  const evidence = JSON.stringify({
    source: {
      platform: "tradingview",
      simulationRunId: "run",
      simulationTradeId: "1",
      simulationRole: "entry",
      fileName: "source_2026-01-01.csv",
    },
  });
  db.prepare(
    "INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,currency,evidence_json,trade_nature,simulation_run_id) VALUES ('one','CN-SH:1','a','buy','2020-01-01','2','10','1','CNY',?,'simulation','run')",
  ).run(evidence);
  const store = createBusinessProjectionStore(db);
  const capture = store.capturePending();
  store.publish(capture);
  const original = db.prepare.bind(db);
  let active = false;
  const spy = vi.spyOn(db, "prepare").mockImplementation((sql) => {
    if (sql.startsWith("SELECT version,dirty FROM library_projection_versions"))
      active = db.isTransaction;
    return original(sql);
  });
  expect(store.publish(capture)).toBe("already-published");
  expect(active).toBe(true);
  spy.mockRestore();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

it("keeps closed pairs and separates open-tail fees in the published detail", async () => {
  const { createBusinessProjectionReadPort } = await import("./business-projection-read-port");
  const dir = mkdtempSync(join(process.cwd(), ".data/library-projection-acceptance-"));
  const db = new DatabaseSync(join(dir, "test.sqlite"));
  try {
    initializeSqlite(db);
    db.exec("INSERT INTO instruments(id,symbol,name,market,currency) VALUES ('CN-SH:1','1','name','CN-SH','CNY')");
    const insert = db.prepare("INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,currency,evidence_json,trade_nature,simulation_run_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
    const evidence = (id: string, role: string) => JSON.stringify({ source: { platform: "tradingview", simulationRunId: "tail", simulationTradeId: id, simulationRole: role, fileName: "source_2026-01-01.csv" }, accountLabel: "account" });
    insert.run("entry-1", "CN-SH:1", "account", "buy", "2020-01-01", "2", "10", "1", "CNY", evidence("1", "entry"), "simulation", "tail");
    insert.run("exit-1", "CN-SH:1", "account", "sell", "2020-01-02", "2", "15", "2", "CNY", evidence("1", "exit"), "simulation", "tail");
    insert.run("entry-2", "CN-SH:1", "account", "buy", "2020-01-03", "2", "20", "3", "CNY", evidence("2", "entry"), "simulation", "tail");
    const projection = createBusinessProjectionStore(db);
    expect(projection.publish(projection.capturePending())).toBe("published");
    const port = createBusinessProjectionReadPort(db);
    const context = { signal: new AbortController().signal };
    const page = await port.readPracticePage({ from: "", to: "", accountId: "all", market: "all", search: "", sort: "date-asc", pageIndex: 1, pageSize: 6 }, context);
    const row = page.rows[0]!;
    expect(row).toMatchObject({ pairCount: { state: "known", value: 1 }, openQuantity: { state: "known", value: "2" }, net: { state: "unknown" } });
    const detail = await port.readPracticeDetail(row.key, context);
    expect(detail.pairs).toMatchObject({ totalCount: 1, completeness: { state: "known", value: "partial" } });
    expect(detail.financial.closedNet).toEqual({ state: "known", value: { amount: "7", currency: "CNY" } });
    expect(detail.financial.closedFees).toEqual({ state: "known", value: { amount: "3", currency: "CNY" } });
    expect(detail.financial.retainedOpenFees).toEqual({ state: "known", value: { amount: "3", currency: "CNY" } });
    expect(detail.financial.totalFees).toEqual({ state: "known", value: { amount: "6", currency: "CNY" } });
    expect(detail.financial.unrealizedGross.state).toBe("unknown");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
