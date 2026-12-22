import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  initializeSqlite,
  openSqliteDatabase,
  openExistingSqliteDatabase,
  openReadonlySqliteDatabase,
  withSqliteTransaction,
} from "./sqlite";
import { HOME_FULL_SCHEMA } from "./home-full-schema";
import { SQLITE_MIGRATIONS } from "./sqlite-schema";

const temporaryDirectories: string[] = [];

function tempDatabasePath() {
  const directory = mkdtempSync(join(tmpdir(), "trade-review-sqlite-"));
  temporaryDirectories.push(directory);
  return join(directory, "tradereview.sqlite");
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe("SQLite storage foundation", () => {
  it("creates the unified schema and applies required pragmas", () => {
    const database = openSqliteDatabase(tempDatabasePath());

    expect(database.prepare("select name from sqlite_master where type='table'").all()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "instruments" }),
        expect.objectContaining({ name: "executions" }),
        expect.objectContaining({ name: "schema_migrations" }),
        expect.objectContaining({ name: "app_settings" }),
      ]),
    );
    expect(database.prepare("pragma foreign_keys").get()).toMatchObject({ foreign_keys: 1 });
    expect(database.prepare("pragma journal_mode").get()).toMatchObject({ journal_mode: "wal" });
    expect(database.prepare("pragma busy_timeout").get()).toMatchObject({ timeout: 5000 });
  });

  it("rolls back a transaction when a write throws", () => {
    const database = openSqliteDatabase(tempDatabasePath());

    expect(() =>
      withSqliteTransaction(database, () => {
        database.prepare(
          "insert into instruments (id, symbol, name, market, currency) values (?, ?, ?, ?, ?)",
        ).run("HK:700", "700", "腾讯控股", "HK", "HKD");
        throw new Error("abort");
      }),
    ).toThrow("abort");

    expect(database.prepare("select count(*) as count from instruments").get()).toEqual({ count: 0 });
  });

  it("records a checksum for every applied migration without reapplying them", () => {
    const database = openSqliteDatabase(tempDatabasePath());
    const appliedMigrations = database
      .prepare("select version, checksum from schema_migrations order by version")
      .all();

    expect(appliedMigrations).toEqual(
      SQLITE_MIGRATIONS.map((migration) => ({
        version: migration.version,
        checksum: createHash("sha256").update(migration.sql).digest("hex"),
      })),
    );

    initializeSqlite(database);
    expect(database.prepare("select count(*) as count from schema_migrations").get()).toEqual({
      count: SQLITE_MIGRATIONS.length,
    });
  });

  it("rejects root and unsafe database paths before creating a directory", () => {
    expect(() => openSqliteDatabase("/")).toThrow("unsafe");
    expect(() => openSqliteDatabase("relative.sqlite")).toThrow("absolute path");
    expect(() => openSqliteDatabase("/tmp/../unsafe.sqlite")).toThrow("unsafe");
  });

  it("uses a project-local database by default outside production", () => {
    const directory = mkdtempSync(join(tmpdir(), "trade-review-dev-"));
    temporaryDirectories.push(directory);
    const previousCwd = process.cwd();
    const previousDatabasePath = process.env.TRADEREVIEW_DB_PATH;

    process.chdir(directory);
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("HOME", directory);
    delete process.env.TRADEREVIEW_DB_PATH;

    try {
      expect(() => openSqliteDatabase()).toThrow(/standard dev/i);
      expect(existsSync(join(directory, ".data"))).toBe(false);
      mkdirSync(join(directory, ".data"));
      writeFileSync(join(directory, ".data", "tradereview-test.sqlite"), "");
      const db = openSqliteDatabase();
      db.exec("create table sample (value text); insert into sample values ('saved')");
      db.close();
      expect(openSqliteDatabase().prepare("select value from sample").get()).toEqual({value: "saved"});
    } finally {
      process.chdir(previousCwd);
      vi.unstubAllEnvs();
      if (previousDatabasePath === undefined) {
        delete process.env.TRADEREVIEW_DB_PATH;
      } else {
        process.env.TRADEREVIEW_DB_PATH = previousDatabasePath;
      }
    }
  });

  it("does not inspect the machine runtime config in tests", () => {
    const directory = mkdtempSync(join(tmpdir(), "trade-review-test-default-"));
    temporaryDirectories.push(directory);
    const previousCwd = process.cwd();
    const previousDatabasePath = process.env.TRADEREVIEW_DB_PATH;

    process.chdir(directory);
    vi.stubEnv("NODE_ENV", "test");
    delete process.env.TRADEREVIEW_DB_PATH;

    try {
      expect(() => openSqliteDatabase()).toThrow(/standard dev/i);
      expect(existsSync(join(directory, ".data"))).toBe(false);
      mkdirSync(join(directory, ".data"));
      writeFileSync(join(directory, ".data", "tradereview-test.sqlite"), "");
      const db = openSqliteDatabase();
      db.exec("create table sample (value text); insert into sample values ('saved')");
      db.close();
      expect(openSqliteDatabase().prepare("select value from sample").get()).toEqual({value: "saved"});
    } finally {
      process.chdir(previousCwd);
      vi.unstubAllEnvs();
      if (previousDatabasePath === undefined) delete process.env.TRADEREVIEW_DB_PATH;
      else process.env.TRADEREVIEW_DB_PATH = previousDatabasePath;
    }
  });

  it("requires a configured main database to already exist", () => {
    const directory = mkdtempSync(join(tmpdir(), "trade-review-configured-"));
    temporaryDirectories.push(directory);
    const configPath = join(directory, "runtime.json");
    const databasePath = join(directory, "missing", "tradereview.sqlite");
    const previousConfigPath = process.env.TRADEREVIEW_RUNTIME_CONFIG;
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("TRADEREVIEW_RUNTIME_CONFIG", configPath);
    vi.stubEnv("TRADEREVIEW_DB_PATH", "");
    writeFileSync(configPath, JSON.stringify({ databasePath, port: 3022, hostname: "127.0.0.1" }));

    try {
      expect(() => openSqliteDatabase()).toThrow(/check the explicit configuration.*initialize or restore/i);
    } finally {
      vi.unstubAllEnvs();
      if (previousConfigPath === undefined) delete process.env.TRADEREVIEW_RUNTIME_CONFIG;
      else process.env.TRADEREVIEW_RUNTIME_CONFIG = previousConfigPath;
    }
  });

  it("allows an explicit isolated database path despite malformed runtime config", () => {
    const databasePath = tempDatabasePath();
    const previousConfigPath = process.env.TRADEREVIEW_RUNTIME_CONFIG;
    vi.stubEnv("TRADEREVIEW_RUNTIME_CONFIG", "/tmp/malformed-runtime.json");
    try {
      expect(() => openSqliteDatabase(databasePath)).not.toThrow();
    } finally {
      vi.unstubAllEnvs();
      if (previousConfigPath === undefined) delete process.env.TRADEREVIEW_RUNTIME_CONFIG;
      else process.env.TRADEREVIEW_RUNTIME_CONFIG = previousConfigPath;
    }
  });

  it("reopens a usable connection after a cached connection is closed", () => {
    const databasePath = tempDatabasePath();
    const firstDatabase = openSqliteDatabase(databasePath);
    firstDatabase.close();

    const reopenedDatabase = openSqliteDatabase(databasePath);
    expect(reopenedDatabase.prepare("select 1 as value").get()).toEqual({ value: 1 });
  });

  it.each(["master", "feature"])("upgrades the %s migration history without losing stored data", (branch) => {
    const database = new DatabaseSync(tempDatabasePath());
    database.exec("create table schema_migrations (version integer primary key, name text not null, checksum text not null)");
    const prior = SQLITE_MIGRATIONS.filter(m => m.version <= 3 || m.version === (branch === "master" ? 4 : 5));
    for (const migration of prior) {
      database.exec(migration.sql);
      database.prepare("insert into schema_migrations values (?, ?, ?)").run(migration.version === 5 ? 4 : migration.version, migration.name, migration.checksum);
    }
    database.prepare("insert into app_settings (key, value_json) values (?, ?)").run("preserved", '{"value":42}');
    initializeSqlite(database);
    initializeSqlite(database);
    expect(database.prepare("select value_json from app_settings where key='preserved'").get()).toEqual({ value_json: '{"value":42}' });
    expect(database.prepare("select count(*) as count from trade_revisions").get()).toEqual({ count: 0 });
    expect(database.prepare("select trade_nature, simulation_run_id from executions").all()).toEqual([]);
    expect(database.prepare("select version, checksum from schema_migrations order by version").all()).toEqual(SQLITE_MIGRATIONS.map(m => ({ version: m.version, checksum: m.checksum })));
    database.close();
  });

  it("rejects a changed checksum for an already-applied migration", () => {
    const database = openSqliteDatabase(tempDatabasePath());
    database.prepare("update schema_migrations set checksum = ? where version = 1").run("changed");

    expect(() => initializeSqlite(database)).toThrow("checksum does not match");
  });

  it("applies targeted invalidation then rebuilds simulation scopes once per rule upgrade from v28", () => {
    const database = new DatabaseSync(":memory:");
    try {
      database.exec("create table schema_migrations (version integer primary key, name text not null, checksum text not null)");
      for (const migration of SQLITE_MIGRATIONS.filter(m => m.version <= 28)) {
        database.exec(migration.sql);
        database.prepare("insert into schema_migrations values (?, ?, ?)").run(migration.version, migration.name, migration.checksum);
      }
      database.exec("insert into instruments(id,symbol,name,market,currency) values ('US:PAIR','PAIR','Pair','US','USD')");
      const insert = database.prepare(`
        insert into executions(id,instrument_id,account,side,executed_at,quantity,price,fee,currency,evidence_json,trade_nature,simulation_run_id)
        values (?,'US:PAIR',?,'buy','2026-01-01','1','10','0','USD',?,?,?)
      `);
      // Same run and instrument, different accounts. Null is distinct from an empty string.
      for (const [account, source] of [
        ["current", { sourceTradeId: "A" }],
        ["dupe", { sourceTradeId: "2", simulationTradeId: "2" }],
        ["invalid", { simulationTradeId: 2 }],
        ["legacy", { simulationTradeId: "007" }],
        [null, { sourceTradeId: null, simulationTradeId: "1" }],
        ["", { simulationTradeId: "1" }],
      ] as const) {
        insert.run(`entry-${account}`, account, JSON.stringify({ source }), "simulation", "run");
      }
      insert.run("live", "legacy", '{"source":{"sourceTradeId":"1"}}', "live", null);
      // Simulate persisted results, including one already scheduled for recomputation.
      database.exec(`update library_projection_versions set version=7,dirty=(account=json_quote('invalid'))`);
      const facts = database.prepare("select * from executions order by id");
      const original = facts.all();
      const versions = database.prepare("select account,version,dirty from library_projection_versions order by account");
      for (const migration of SQLITE_MIGRATIONS.filter(m => m.version > 28 && m.version < 35)) {
        database.exec(migration.sql);
        database.prepare("insert into schema_migrations values (?, ?, ?)").run(migration.version, migration.name, migration.checksum);
      }
      const updated = versions.all();
      expect(updated).toEqual([
        { account: '""', version: 7, dirty: 0 },
        { account: '"current"', version: 8, dirty: 1 },
        { account: '"dupe"', version: 8, dirty: 1 },
        { account: '"invalid"', version: 8, dirty: 1 },
        { account: '"legacy"', version: 7, dirty: 0 },
        { account: "null", version: 8, dirty: 1 },
      ]);
      initializeSqlite(database);
      // v35 (rule 2) and v40 (rule 3) each invalidate every scope once.
      const rebuilt = updated.map(row => ({ ...row, version: Number(row.version) + 2, dirty: 1 }));
      expect(database.prepare("select rule_version from library_projection_head").get()).toEqual({ rule_version: 3 });
      expect(versions.all()).toEqual(rebuilt);
      initializeSqlite(database);
      expect(versions.all()).toEqual(rebuilt);
      expect(facts.all()).toEqual(original);
    } finally {
      database.close();
    }
  });
});

it("configures the lock timeout on all connections and uses the scope index", () => {
  const path = tempDatabasePath();
  vi.stubEnv("TRADEREVIEW_DB_PATH", path);
  const writer = new DatabaseSync(path);
  try {
    initializeSqlite(writer);
    const readers = [openExistingSqliteDatabase(true), openReadonlySqliteDatabase(path)];
    const worker = openExistingSqliteDatabase(false);
    try {
      for (const db of [writer, worker, ...readers]) {
        expect(db.prepare("pragma busy_timeout").get()?.timeout).toBe(5000);
        if (!readers.includes(db)) expect(db.prepare("pragma foreign_keys").get()?.foreign_keys).toBe(1);
      }
      const plan = worker.prepare("explain query plan select * from executions where account=? and instrument_id=?").get("a", "i");
      expect(plan?.detail).toContain("SEARCH executions USING INDEX executions_account_instrument_executed_at");
      expect(() => withSqliteTransaction(worker, () => {
        worker.exec("create table conflict (id integer primary key); insert or rollback into conflict values (1),(1)");
      })).toThrow(/UNIQUE constraint failed/);
      expect(worker.isTransaction).toBe(false);
    } finally { for (const db of [...readers, worker]) db.close(); }
  } finally { writer.close(); vi.unstubAllEnvs(); }
});

it("requires v38 even when all five home tables already exist and preserves their rows", () => {
  const path = tempDatabasePath();
  const db = new DatabaseSync(path);
  const snapshot = (connection: DatabaseSync) =>
    ["release", "module", "evidence", "financial", "query"].map(table =>
      connection.prepare(`select * from home_full_${table}`).all());
  vi.stubEnv("TRADEREVIEW_DB_PATH", path);
  try {
    db.exec("create table schema_migrations (version integer primary key, name text not null, checksum text not null)");
    for (const { version, name, sql, checksum } of SQLITE_MIGRATIONS.filter(m => m.version <= 37)) {
      db.exec(sql);
      db.prepare("insert into schema_migrations values (?, ?, ?)").run(version, name, checksum);
    }
    // The v37 initializer created the full-home tables outside the migration log.
    db.exec(HOME_FULL_SCHEMA);
    db.exec(`
      insert into home_full_release values ('release', '{"version":1}', 1700000000000);
      insert into home_full_module values ('release', 'catalog', '[{"tradeSetId":"trade"}]');
      insert into home_full_evidence values ('release', 'source', '{"source":"fixture"}', 'hash');
      insert into home_full_financial values ('release', 'USD', 'algorithm', 'manifest', 'payload', '{"amount":"42.00"}');
      insert into home_full_query values ('release', 'query', 'artifact', '{"rows":1}');
    `);
    const before = snapshot(db);
    expect(() => openExistingSqliteDatabase(true)).toThrow("Database schema is not current");
    initializeSqlite(db);
    initializeSqlite(db);
    const reader = openExistingSqliteDatabase(true);
    try {
      expect(reader.prepare("select name from schema_migrations where version = 38").get())
        .toEqual({ name: "adopt-home-full-release-schema" });
      expect(snapshot(reader)).toEqual(before);
    } finally { reader.close(); }
  } finally { db.close(); vi.unstubAllEnvs(); }
});
