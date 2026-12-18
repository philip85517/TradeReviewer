import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync, linkSync, rmSync, existsSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dirname } from "node:path";
import { acquireDebugLock, assertDebugPreflight, prepareDebugDatabase, resolveDebugPaths, startDebugServer } from "./debug-local.mjs";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "tradereview-debug-"));
  const source = join(root, "source.sqlite");
  mkdirSync(join(root, "conf"), { recursive: true });
  writeFileSync(join(root, "conf", "runtime.json"), JSON.stringify({ databasePath: source, port: 3022, hostname: "127.0.0.1" }));
  const db = new DatabaseSync(source);
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE sample(value TEXT); INSERT INTO sample VALUES ('wal-value');");
  db.close();
  return { root, source, paths: resolveDebugPaths({ root }) };
}

test("copies committed WAL content and isolates writes", async (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const lock = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false });
  const copy = new DatabaseSync(f.paths.target);
  assert.deepEqual(copy.prepare("SELECT value FROM sample").all().map((r) => r.value), ["wal-value"]);
  copy.exec("INSERT INTO sample VALUES ('debug-only')"); copy.close();
  const source = new DatabaseSync(f.source, { readOnly: true });
  assert.deepEqual(source.prepare("SELECT value FROM sample").all().map((r) => r.value), ["wal-value"]); source.close();
  lock.release();
});

test("refresh preserves a recoverable local copy and reads live source WAL", async (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const first = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false }); first.release();
  const local = new DatabaseSync(f.paths.target); local.exec("INSERT INTO sample VALUES ('local')"); local.close();
  const live = new DatabaseSync(f.source); live.exec("INSERT INTO sample VALUES ('live-wal')");
  const lock = await prepareDebugDatabase(f.paths, { refresh: true, isPortOccupied: () => false });
  const backup = new DatabaseSync(lock.backupPath, { readOnly: true });
  assert.deepEqual(backup.prepare("SELECT value FROM sample").all().map(r => r.value), ['wal-value', 'local']); backup.close();
  const copy = new DatabaseSync(f.paths.target, { readOnly: true });
  assert.deepEqual(copy.prepare("SELECT value FROM sample").all().map(r => r.value), ['wal-value', 'live-wal']); copy.close(); live.close(); lock.release();
});

test("failed refresh backup keeps previous database", async (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const first = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false }); first.release();
  await assert.rejects(() => prepareDebugDatabase(f.paths, { refresh: true, isPortOccupied: () => false, backup: async () => { throw new Error('backup failed'); } }), /backup failed/);
  const db = new DatabaseSync(f.paths.target, { readOnly: true }); assert.equal(db.prepare('SELECT count(*) AS n FROM sample').get().n, 1); db.close();
  assert.equal(existsSync(f.paths.lockPath), false);
});

test("occupied port is rejected before copying", async (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  await assert.rejects(() => prepareDebugDatabase(f.paths, { isPortOccupied: () => true }), /occupied/);
  assert.equal(existsSync(f.paths.target), false);
});

test("rejects same path, symlink, hard link, open target, and concurrent lock", async (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const same = { ...f.paths, target: f.source }; assert.throws(() => assertDebugPreflight(same), /alias/);
  mkdirSync(join(f.root, ".data"), { recursive: true });
  symlinkSync(f.source, f.paths.target); assert.throws(() => assertDebugPreflight(f.paths), /alias|symlink/); rmSync(f.paths.target);
  linkSync(f.source, f.paths.target); assert.throws(() => assertDebugPreflight(f.paths), /alias|hard-linked/); rmSync(f.paths.target);
  const unrelated = join(f.root, "unrelated.sqlite"); writeFileSync(unrelated, "target"); linkSync(unrelated, f.paths.target);
  assert.throws(() => assertDebugPreflight(f.paths), /hard-linked/); rmSync(f.paths.target); rmSync(unrelated);
  assert.throws(() => assertDebugPreflight(f.paths, { isOpen: () => true }), /open/);
  const held = acquireDebugLock(f.paths.lockPath);
  assert.throws(() => acquireDebugLock(f.paths.lockPath), /another debug launcher/); held.release();
});

test("standard launcher rejects redirecting environment and forwards fixed child contract", async (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const calls = [];
  const child = { kill(signal) { calls.push(["kill", signal]); }, once(event, fn) { if (event === "close") this.close = fn; return this; } };
  const result = await startDebugServer({ root: f.root, env: { TRADEREVIEW_DB_PATH: "/tmp/wrong.sqlite" }, assertNativeEnvironment() {}, spawn() { return child; } }).catch((error) => error);
  assert.match(result.message, /TRADEREVIEW_DB_PATH/);
  const started = await startDebugServer({ root: f.root, env: { TRADEREVIEW_DB_ROLE: "deployment" }, isPortOccupied: () => false, assertNativeEnvironment() {}, spawn(command, args, opts) { calls.push([command, args, opts]); return child; } });
  assert.equal(calls[0][0], process.execPath); assert.deepEqual(calls[0][1].slice(-5), ["--dev", "--hostname", "127.0.0.1", "--port", "3333"]);
  assert.equal(calls[0][2].env.TRADEREVIEW_DB_ROLE, "test");
  assert.equal(calls[0][2].env.PATH.startsWith(`${dirname(process.execPath)}:${join(f.root, "node_modules", ".bin")}:`), true);
  child.close?.(0, null); started.lock.release();
});

test("native mismatch is rejected before config/database filesystem access", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "tradereview-debug-mismatch-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  await assert.rejects(() => startDebugServer({ root, assertNativeEnvironment() { throw new Error("runtime mismatch"); }, env: {} }), /runtime mismatch/);
  assert.equal(existsSync(join(root, "conf")), false);
  assert.equal(existsSync(join(root, ".data")), false);
});

test("corrupt/failed quick check and synchronous spawn failure preserve copy and release lock", async (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  mkdirSync(join(f.root, ".data"), { recursive: true });
  writeFileSync(f.paths.target, "previous");
  await assert.rejects(() => prepareDebugDatabase(f.paths, { isPortOccupied: () => false, backup: async (_db, target) => writeFileSync(target, "corrupt") }), /file is not a database|not a database/);
  assert.equal(readFileSync(f.paths.target, "utf8"), "previous");
  assert.equal(existsSync(f.paths.lockPath), false);
  rmSync(f.paths.target);
  const started = await startDebugServer({ root: f.root, env: {}, isPortOccupied: () => false, assertNativeEnvironment() {}, spawn() { throw new Error("spawn failed"); } }).catch((error) => error);
  assert.match(started.message, /spawn failed/);
  assert.equal(existsSync(f.paths.lockPath), false);
});

test("cancellation during an awaited backup releases lock and cannot publish", async (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const controller = new AbortController();
  let releaseBackup;
  const pending = new Promise((resolve) => { releaseBackup = resolve; });
  const operation = prepareDebugDatabase(f.paths, { signal: controller.signal, isPortOccupied: () => false, backup: async () => pending });
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort(); releaseBackup();
  await assert.rejects(operation, /cancelled|unable to open database/);
  assert.equal(existsSync(f.paths.lockPath), false);
  assert.equal(existsSync(f.paths.target), false);
});

test("orphan sidecars and corrupt targets are rejected", async (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  mkdirSync(join(f.root, '.data'), { recursive: true });
  writeFileSync(`${f.paths.target}-wal`, 'orphan');
  await assert.rejects(() => prepareDebugDatabase(f.paths, { isOpen: () => false, isPortOccupied: () => false }), /orphan/);
  rmSync(`${f.paths.target}-wal`); writeFileSync(f.paths.target, 'corrupt');
  await assert.rejects(() => prepareDebugDatabase(f.paths, { isPortOccupied: () => false }), /not a database/);
  assert.equal(readFileSync(f.paths.target, 'utf8'), 'corrupt');
});

test("ordinary restart preserves local data without backup or source availability", async (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const first = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false }); first.release();
  const db = new DatabaseSync(f.paths.target); db.exec("INSERT INTO sample VALUES ('local')"); db.close();
  rmSync(f.source);
  const second = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false, backup() { throw new Error('unexpected backup'); } });
  const reopened = new DatabaseSync(f.paths.target, { readOnly: true });
  assert.deepEqual(reopened.prepare('SELECT value FROM sample').all().map(r => r.value), ['wal-value', 'local']);
  reopened.close(); second.release();
});

test("metadata failure stops launch without silently succeeding", async (t) => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  mkdirSync(`${f.paths.target}.metadata.json`, { recursive: true });
  await assert.rejects(() => prepareDebugDatabase(f.paths, { isPortOccupied: () => false }), /metadata.json/);
  assert.equal(existsSync(f.paths.target), false); assert.equal(existsSync(f.paths.lockPath), false);
});

test("reused metadata retains initialization and refresh provenance", async t => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  let lock = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false }); lock.release();
  lock = await prepareDebugDatabase(f.paths, { refresh: true, isPortOccupied: () => false }); const backupPath = lock.backupPath; lock.release();
  lock = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false }); lock.release();
  const metadata = JSON.parse(readFileSync(`${f.paths.target}.metadata.json`, 'utf8'));
  assert.equal(metadata.source, f.source); assert.equal(metadata.mode, 'refreshed'); assert.equal(metadata.backupPath, backupPath); assert.equal(metadata.lastAction, 'reused');
});

test("malformed candidate migration schema fails before publication", async t => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  let lock = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false }); lock.release();
  const src = new DatabaseSync(f.source); src.exec('CREATE TABLE schema_migrations(bad TEXT)'); src.close();
  await assert.rejects(() => prepareDebugDatabase(f.paths, { refresh: true, isPortOccupied: () => false }), /version/);
  const db = new DatabaseSync(f.paths.target, { readOnly: true }); assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='schema_migrations'").get().n, 0); db.close();
});

test("refresh rollback reports failed sidecar restoration and retains material", async t => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  let lock = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false }); lock.release();
  const { backup } = await import('node:sqlite'); let calls = 0;
  await assert.rejects(() => prepareDebugDatabase(f.paths, { refresh: true, isOpen: () => false, isPortOccupied: () => false,
    async backup(db, path) { await backup(db, path); if (++calls === 2) writeFileSync(`${f.paths.target}-wal`, 'sidecar'); },
    rename(from, to) { if (from.includes('.tmp-') || from.includes('.quarantine-')) throw new Error('rename injected'); return renameSync(from, to); }
  }), /restor.*quarantine.*backup/i);
  const quarantined = readdirSync(join(f.root, '.data')).find(name => name.includes('-wal.quarantine-'));
  assert.ok(quarantined); assert.equal(readFileSync(join(f.root, '.data', quarantined), 'utf8'), 'sidecar');
  const backups = readdirSync(join(f.root, '.data', 'debug-backups')); const db = new DatabaseSync(join(f.root, '.data', 'debug-backups', backups[0]), { readOnly: true }); assert.equal(db.prepare('SELECT count(*) n FROM sample').get().n, 1); db.close();
});

test('refresh publication failures preserve recovery materials and report stage', async t => {
  for (const kind of ['rollback', 'cleanup', 'metadata']) await t.test(kind, async t => {
    const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
    let lock = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false }); lock.release();
    const db = new DatabaseSync(f.paths.target); db.exec("INSERT INTO sample VALUES ('local')"); db.close();
    const { backup } = await import('node:sqlite'); let calls = 0; let backupPath;
    await assert.rejects(() => prepareDebugDatabase(f.paths, { refresh: true, isOpen: () => false, isPortOccupied: () => false,
      async backup(db, path) { await backup(db, path); if (++calls === 1) backupPath = path; else if (kind !== 'metadata') writeFileSync(`${f.paths.target}-wal`, 'sidecar'); },
      rename(from, to) { if (kind === 'rollback' && from.includes('.tmp-') && !from.includes('.metadata.json')) throw new Error('publish injected'); if (kind === 'metadata' && from.includes('.metadata.json.tmp-')) throw new Error('metadata injected'); return renameSync(from, to); },
      remove(path, opts) { if (kind === 'cleanup' && path.includes('quarantine')) throw new Error('cleanup injected'); return rmSync(path, opts); }
    }), kind === 'rollback' ? /publish injected/ : /published.*backup/i);
    const recovered = new DatabaseSync(backupPath, { readOnly: true }); assert.equal(recovered.prepare("SELECT count(*) n FROM sample WHERE value='local'").get().n, 1); recovered.close();
    if (kind === 'rollback') assert.equal(readFileSync(`${f.paths.target}-wal`, 'utf8'), 'sidecar');
  });
});

test('refresh cancellation during candidate creation preserves target', async t => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  let lock = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false }); lock.release();
  const controller = new AbortController(); const { backup } = await import('node:sqlite'); let calls = 0;
  await assert.rejects(() => prepareDebugDatabase(f.paths, { refresh: true, signal: controller.signal, isPortOccupied: () => false,
    async backup(db, path) { await backup(db, path); if (++calls === 2) controller.abort(); }
  }), /cancelled/);
  const db = new DatabaseSync(f.paths.target, { readOnly: true }); assert.equal(db.prepare('SELECT count(*) n FROM sample').get().n, 1); db.close();
});

test('debug template and stored metadata reject invalid content', async t => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const template = join(f.root, 'conf', 'debug-runtime.json');
  const valid = { role: 'test', databasePath: '.data/tradereview-test.sqlite', hostname: '127.0.0.1', port: 3333, initializationSource: 'runtime.json' };
  assert.equal(resolveDebugPaths({ root: f.root }).target, f.paths.target);
  writeFileSync(template, JSON.stringify(valid)); assert.equal(resolveDebugPaths({ root: f.root }).target, f.paths.target);
  writeFileSync(template, JSON.stringify({ ...valid, databasePath: '/tmp/outside' })); assert.throws(() => resolveDebugPaths({ root: f.root }), /invalid debug/);
  writeFileSync(template, JSON.stringify({ ...valid, extra: true })); assert.throws(() => resolveDebugPaths({ root: f.root }), /invalid debug/);
  const lock = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false }); lock.release();
  writeFileSync(`${f.paths.target}.metadata.json`, '{bad'); await assert.rejects(() => prepareDebugDatabase(f.paths, { isPortOccupied: () => false }), /invalid metadata/);
  writeFileSync(`${f.paths.target}.metadata.json`, JSON.stringify({ role: 'test', path: '/wrong', mode: 'initialized', migrationVersion: 'unknown' })); await assert.rejects(() => prepareDebugDatabase(f.paths, { isPortOccupied: () => false }), /invalid metadata/);
});

test('corrupt candidate fails before refresh publication', async t => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const lock = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false }); lock.release();
  const { backup } = await import('node:sqlite'); let calls = 0;
  await assert.rejects(() => prepareDebugDatabase(f.paths, { refresh: true, isPortOccupied: () => false, async backup(db, path) { if (++calls === 1) await backup(db, path); else writeFileSync(path, 'corrupt candidate'); } }), /not a database/);
  const db = new DatabaseSync(f.paths.target, { readOnly: true }); assert.equal(db.prepare('SELECT count(*) n FROM sample').get().n, 1); db.close();
});

test('copy time survives reuse and unknown historical provenance stays unknown', async t => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const path = `${f.paths.target}.metadata.json`;
  const read = () => JSON.parse(readFileSync(path, 'utf8'));
  let lock = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false }); lock.release();
  const initialized = read().copiedAt; assert.ok(!Number.isNaN(Date.parse(initialized)));
  lock = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false }); lock.release(); assert.equal(read().copiedAt, initialized);
  lock = await prepareDebugDatabase(f.paths, { refresh: true, isPortOccupied: () => false }); lock.release();
  const refreshed = read().copiedAt; assert.ok(!Number.isNaN(Date.parse(refreshed)));
  lock = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false }); lock.release(); assert.equal(read().copiedAt, refreshed);
  const old = read(); delete old.copiedAt; old.updatedAt = '2000-01-01T00:00:00.000Z'; writeFileSync(path, JSON.stringify(old));
  lock = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false }); lock.release(); assert.equal(read().copiedAt, 'unknown');
  rmSync(path); lock = await prepareDebugDatabase(f.paths, { isPortOccupied: () => false }); lock.release(); assert.equal(read().copiedAt, 'unknown');
});
