import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  initializeSqlite,
  openSqliteDatabase,
  withSqliteTransaction,
} from "./sqlite";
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

  it("invalidates only affected simulation scopes once on upgrade from v28", () => {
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
      initializeSqlite(database);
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
      expect(versions.all()).toEqual(updated);
      expect(facts.all()).toEqual(original);
    } finally {
      database.close();
    }
  });
});
