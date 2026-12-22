import { statSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { openReadonlySqliteDatabase } from '../../../db/sqlite';
import { resolveRuntimeConfig } from '../../../scripts/runtime-config.mjs';
import { BusinessProjectionUnavailable, createBusinessProjectionReadPort } from './business-projection-read-port';

export type BusinessPort = ReturnType<typeof createBusinessProjectionReadPort>;

type CachedBusinessPort = {
  path: string;
  dev: bigint;
  ino: bigint;
  db: DatabaseSync;
  port: BusinessPort;
};

const requiredProjectionTables = [
  'library_projection_head',
  'library_projection_versions',
  'library_projection_practices',
  'library_projection_pairs',
] as const;

let cached: CachedBusinessPort | undefined;

/**
 * Open the published projection once per database inode.
 *
 * A same-path file replacement can leave a long-lived read connection attached
 * to an unlinked file. Comparing both device and inode keeps that stale handle
 * from being reused while retaining the connection cache for ordinary requests.
 */
export function openBusinessReadPort(): BusinessPort {
  const path = resolveRuntimeConfig().databasePath;
  const file = statSync(path, { bigint: true, throwIfNoEntry: false });

  if (cached) {
    if (cached.path === path && file?.dev === cached.dev && file.ino === cached.ino) return cached.port;
    cached.db.close();
    cached = undefined;
  }

  if (!file) throw new BusinessProjectionUnavailable('initializing');

  const db = openReadonlySqliteDatabase(path);
  try {
    const tables = db.prepare(
      `SELECT count(*) AS count FROM sqlite_master
       WHERE type='table' AND name IN (${requiredProjectionTables.map(() => '?').join(',')})`,
    ).get(...requiredProjectionTables) as { count: number };
    if (tables.count !== requiredProjectionTables.length) throw new BusinessProjectionUnavailable('initializing');

    const port = createBusinessProjectionReadPort(db);
    cached = { path, dev: file.dev, ino: file.ino, db, port };
    return port;
  } catch (error) {
    db.close();
    throw error;
  }
}
