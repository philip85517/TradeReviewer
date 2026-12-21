import "server-only";

import { existsSync, mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, isAbsolute, parse, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

import { SQLITE_MIGRATIONS } from "./sqlite-schema";
import { resolveRuntimeConfig } from "../scripts/runtime-config.mjs";

export const SQLITE_DATABASE_PATH = "/var/lib/tradereview/tradereview.sqlite";

const databases = new Map<string, DatabaseSync>();

function resolveDatabasePath(path?: string): string {
  const candidate = path ?? resolveRuntimeConfig().databasePath;

  if (!candidate || candidate.includes("\0") || !isAbsolute(candidate)) {
    throw new Error("SQLite database path must be a non-empty absolute path");
  }

  const resolvedPath = resolve(candidate);
  if (
    resolvedPath === parse(resolvedPath).root ||
    candidate.split(sep).includes("..") ||
    candidate.endsWith(sep)
  ) {
    throw new Error("SQLite database path is unsafe");
  }

  return resolvedPath;
}

function ensureDatabaseDirectory(path: string): void {
  const directory = dirname(path);
  if (directory === parse(directory).root) {
    return;
  }

  mkdirSync(directory, { recursive: true });
}

function configureSqliteConnection(database: DatabaseSync, readOnly: boolean): void {
  database.exec("pragma busy_timeout = 5000");
  if (!readOnly) database.exec("pragma foreign_keys = on");
}

export function initializeSqlite(database: DatabaseSync): void {
  configureSqliteConnection(database, false);
  database.exec("pragma journal_mode = wal");
  database.exec(`
    create table if not exists schema_migrations (
      version integer primary key,
      name text not null,
      checksum text not null,
      applied_at text not null default current_timestamp
    )
  `);

  const applied = database.prepare("select checksum from schema_migrations where version = ?");
  const record = database.prepare(
    "insert into schema_migrations (version, name, checksum) values (?, ?, ?)",
  );

  // The feature branch shipped simulation columns as migration 4, while
  // master shipped audited revisions under that number. Recognize only the
  // exact published simulation checksum before promoting its history to 5.
  const simulationMigration = SQLITE_MIGRATIONS.find(m => m.name === "persist-trade-nature-and-simulation-scope")!;
  const legacy = applied.get(4) as { checksum: string } | undefined;
  if (legacy?.checksum === simulationMigration.checksum && !applied.get(simulationMigration.version)) {
    withSqliteTransaction(database, () => {
      const lockedLegacy = applied.get(4) as { checksum: string } | undefined;
      if (lockedLegacy?.checksum === simulationMigration.checksum && !applied.get(simulationMigration.version)) {
        database.prepare("update schema_migrations set version = ? where version = 4 and checksum = ?")
          .run(simulationMigration.version, simulationMigration.checksum);
      }
    });
  }

  for (const migration of SQLITE_MIGRATIONS) {
    const existing = applied.get(migration.version) as { checksum: string } | undefined;
    if (existing) {
      if (existing.checksum !== migration.checksum) {
        throw new Error(`SQLite migration ${migration.version} checksum does not match`);
      }
      continue;
    }

    withSqliteTransaction(database, () => {
      const lockedExisting = applied.get(migration.version) as { checksum: string } | undefined;
      if (lockedExisting) {
        if (lockedExisting.checksum !== migration.checksum) throw new Error(`SQLite migration ${migration.version} checksum does not match`);
        return;
      }
      database.exec(migration.sql);
      record.run(migration.version, migration.name, migration.checksum);
    });
  }
}

export function openSqliteDatabase(path?: string): DatabaseSync {
  const databasePath = resolveDatabasePath(path);
  if (!path && !process.env.TRADEREVIEW_DB_PATH?.trim()) {
    const runtime = resolveRuntimeConfig();
    if ((runtime.databasePathSource === "config" || runtime.databasePathSource === "worktree") && !existsSync(databasePath)) {
      throw new Error(`Configured SQLite database does not exist: ${databasePath}; ${runtime.databasePathSource === "worktree" ? "initialize the test database with standard dev (npm run dev)" : "check the explicit configuration target and initialize or restore it separately"}`);
    }
  }
  const existing = databases.get(databasePath);
  if (existing?.isOpen) {
    return existing;
  }
  if (existing) {
    databases.delete(databasePath);
  }

  ensureDatabaseDirectory(databasePath);
  const database = new DatabaseSync(databasePath);
  try {
    initializeSqlite(database);
  } catch (error) {
    database.close();
    throw error;
  }

  databases.set(databasePath, database);
  return database;
}

function openExistingConnection(path: string, readOnly: boolean): DatabaseSync {
  const uri = `${pathToFileURL(resolveDatabasePath(path)).href}?mode=${readOnly ? "ro" : "rw"}`;
  const database = new DatabaseSync(uri, { readOnly });
  try {
    configureSqliteConnection(database, readOnly);
    return database;
  } catch (error) { database.close(); throw error; }
}

/** Projection readers can observe databases still being initialized. Caller owns the connection. */
export function openReadonlySqliteDatabase(path: string): DatabaseSync {
  return openExistingConnection(path, true);
}

/** Open an existing, fully migrated database without initialization or creation.
 * The caller owns the connection and must close it. */
export function openExistingSqliteDatabase(readOnly: boolean): DatabaseSync {
  const database = openExistingConnection(resolveDatabasePath(), readOnly);
  try {
    const lookup = database.prepare("select checksum from schema_migrations where version = ?");
    for (const migration of SQLITE_MIGRATIONS) {
      const row = lookup.get(migration.version) as { checksum: string } | undefined;
      if (row?.checksum !== migration.checksum) throw new Error("Database schema is not current");
    }
    return database;
  } catch (error) { database.close(); throw error; }
}

export function withSqliteTransaction<T>(database: DatabaseSync, work: () => T): T {
  database.exec("begin immediate");
  try {
    const result = work();
    database.exec("commit");
    return result;
  } catch (error) {
    if (database.isTransaction) database.exec("rollback");
    throw error;
  }
}
