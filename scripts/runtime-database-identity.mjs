import { realpathSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

// Observes only the startup target; later application migrations are not reflected.
export function inspectDatabaseIdentity(path, allowMissing = false) {
  let actualPath;
  try {
    actualPath = realpathSync(path);
    if (!statSync(actualPath).isFile()) throw new Error(`Database is not a regular file: ${path}`);
  } catch (error) {
    if (allowMissing && error.code === 'ENOENT') return { path, migrationVersion: null, migrationState: 'uninitialized' };
    throw error;
  }
  const db = new DatabaseSync(actualPath, { readOnly: true });
  try {
    const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get();
    const version = table ? db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get().version : null;
    if (version !== null && (!Number.isSafeInteger(version) || version < 0)) throw new Error('Invalid schema migration version');
    return { path: actualPath, migrationVersion: version, migrationState: version === null ? 'uninitialized' : 'observed-before-start' };
  } finally { db.close(); }
}
