import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { inspectDatabaseIdentity } from './runtime-database-identity.mjs';

describe('database identity', () => {
  it('observes versions and uninitialized files without creating missing targets', () => {
    const dir = mkdtempSync(join(tmpdir(), 'identity-'));
    try {
      const path = join(dir, 'test.sqlite');
      expect(inspectDatabaseIdentity(path, true)).toMatchObject({ migrationVersion: null, migrationState: 'uninitialized' });
      const db = new DatabaseSync(path);
      db.exec('CREATE TABLE schema_migrations(version INTEGER); INSERT INTO schema_migrations VALUES (7)'); db.close();
      expect(inspectDatabaseIdentity(path, false)).toMatchObject({ migrationVersion: 7, migrationState: 'observed-before-start' });
      writeFileSync(join(dir, 'bad'), 'not sqlite');
      expect(() => inspectDatabaseIdentity(join(dir, 'bad'), false)).toThrow();
      expect(() => inspectDatabaseIdentity(dir, false)).toThrow();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

import { resolveRuntimeConfig } from './runtime-config.mjs';
describe('database roles', () => {
  it('keeps declarations bound to their selected target', () => {
    expect(resolveRuntimeConfig({ env: {}, cwd: '/tmp/no-config' }).databaseRole).toBe('test');
    expect(resolveRuntimeConfig({ env: { TRADEREVIEW_DB_PATH: '/tmp/example' } }).databaseRole).toBe('unknown');
    expect(resolveRuntimeConfig({ env: { TRADEREVIEW_DB_PATH: '/tmp/example', TRADEREVIEW_DB_ROLE: 'deployment' } }).databaseRole).toBe('deployment');
    expect(() => resolveRuntimeConfig({ env: { TRADEREVIEW_DB_ROLE: 'deployment' } })).toThrow();
    expect(() => resolveRuntimeConfig({ env: { TRADEREVIEW_DB_PATH: '/tmp/example', TRADEREVIEW_DB_ROLE: 'bad' } })).toThrow();
    expect(resolveRuntimeConfig({ env: { TRADEREVIEW_RUNTIME_CONFIG: '/tmp/config' }, readFile: () => JSON.stringify({ databasePath: '/tmp/example' }) }).databaseRole).toBe('unknown');
  });
});

it('reads the current migration version from an active WAL', () => {
  const dir = mkdtempSync(join(tmpdir(), 'identity-wal-'));
  const path = join(dir, 'wal.sqlite');
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA journal_mode=WAL; CREATE TABLE schema_migrations(version INTEGER); INSERT INTO schema_migrations VALUES (7)');
    expect(inspectDatabaseIdentity(path)).toMatchObject({ migrationVersion: 7, migrationState: 'observed-before-start' });
    expect(db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get().version).toBe(7);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
