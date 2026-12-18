import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, statSync, writeFileSync, linkSync, existsSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assertNativeWriter } from "./deploy-writer.mjs";

const baseRoot = process.env.TRADEREVIEW_TEST_RESOURCE_ROOT ?? tmpdir();
const commit = "a".repeat(40);
const candidate = "b".repeat(40);
const checksum = value => createHash("sha256").update(value).digest("hex");

function fixtureRoot() {
  return realpathSync(mkdtempSync(join(baseRoot, "deploy-writer-")));
}

function writeRelease(root, { accepted = true, fullcommit = commit } = {}) {
  const releaseDir = join(root, "release");
  mkdirSync(releaseDir);
  writeFileSync(join(releaseDir, "release.json"), JSON.stringify({ schema: 1, accepted, fullcommit }));
  return releaseDir;
}

function createDatabase(path, rows, { wal = false } = {}) {
  const database = new DatabaseSync(path);
  if (wal) database.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;");
  database.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, checksum TEXT NOT NULL);");
  const insert = database.prepare("INSERT INTO schema_migrations(version, checksum) VALUES (?, ?)");
  for (const [version, value] of rows) insert.run(version, value);
  return database;
}

function configFor(path, rows, commits = [commit]) {
  const identity = statSync(path, { bigint: true });
  return {
    role: "deployment",
    databasePath: path,
    databaseWriter: {
      device: String(identity.dev),
      inode: String(identity.ino),
      migrationsSha256: checksum(JSON.stringify(rows)),
      commits,
    },
  };
}

function closeAndRemove(root, handles = []) {
  for (const handle of handles) handle?.close();
  rmSync(root, { recursive: true, force: true });
}

test("rejects a missing deployment database", () => {
  const root = fixtureRoot();
  try {
    const path = join(root, "missing.sqlite");
    const releaseDir = writeRelease(root);
    assert.throws(() => assertNativeWriter({
      config: { role: "deployment", databasePath: path, databaseWriter: {} }, releaseDir,
    }), /not available|databaseWriter/);
  } finally { closeAndRemove(root); }
});

test("rejects incompatible role, migration digest, and non-consecutive migrations", () => {
  const root = fixtureRoot();
  const rows = [[1, checksum("one")], [2, checksum("two")]];
  let database;
  try {
    const path = join(root, "database.sqlite");
    database = createDatabase(path, [[1, rows[0][1]], [3, rows[1][1]]]);
    const releaseDir = writeRelease(root);
    const config = configFor(path, rows);
    assert.throws(() => assertNativeWriter({ config: { ...config, role: "test" }, releaseDir }), /role must be deployment/);
    assert.throws(() => assertNativeWriter({ config, releaseDir }), /consecutive/);
  } finally { closeAndRemove(root, [database]); }
});

test("rejects symbolic-link and hard-link database aliases", () => {
  const root = fixtureRoot();
  const rows = [[1, checksum("one")]];
  let database;
  try {
    const real = join(root, "database.sqlite");
    database = createDatabase(real, rows);
    const releaseDir = writeRelease(root);
    const symlinkPath = join(root, "symlink.sqlite");
    symlinkSync(real, symlinkPath);
    const symlinkConfig = configFor(real, rows);
    symlinkConfig.databasePath = symlinkPath;
    assert.throws(() => assertNativeWriter({ config: symlinkConfig, releaseDir }), /symbolic link|path alias/);
    const hardlinkPath = join(root, "hardlink.sqlite");
    linkSync(real, hardlinkPath);
    const hardlinkConfig = configFor(real, rows);
    hardlinkConfig.databasePath = hardlinkPath;
    assert.throws(() => assertNativeWriter({ config: hardlinkConfig, releaseDir }), /hard-link alias/);
  } finally { closeAndRemove(root, [database]); }
});

test("reads a WAL-only appended migration and accepts an explicitly unaccepted candidate", () => {
  const root = fixtureRoot();
  const one = [1, checksum("one")];
  const two = [2, checksum("two")];
  let database;
  try {
    const path = join(root, "database.sqlite");
    database = createDatabase(path, [one]);
    database.close();
    database = new DatabaseSync(path);
    database.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;");
    database.prepare("INSERT INTO schema_migrations(version, checksum) VALUES (?, ?)").run(...two);
    assert.ok(statSync(`${path}-wal`).size > 0, "fixture must contain a non-empty WAL");
    assert.ok(existsSync(`${path}-shm`), "fixture must contain SHM");
    const rows = [one, two];
    const releaseDir = writeRelease(root, { accepted: false, fullcommit: candidate });
    const config = configFor(path, rows, [candidate]);
    assert.throws(() => assertNativeWriter({ config: configFor(path, [one], [candidate]), releaseDir, candidateCommit: candidate }), /digest/);
    assert.throws(() => assertNativeWriter({ config, releaseDir }), /accepted=true/);
    assert.throws(() => assertNativeWriter({ config, releaseDir, candidateCommit: commit }), /selected commit/);
    assert.deepEqual(assertNativeWriter({ config, releaseDir, candidateCommit: candidate }), { fullcommit: candidate, migrationVersion: 2 });
  } finally { closeAndRemove(root, [database]); }
});

test("rejects a replaced file even with identical migrations, sidecar aliases and ambiguous approvals", () => {
  const root = fixtureRoot();
  const rows = [[1, checksum("one")]];
  try {
    const path = join(root, "database.sqlite");
    createDatabase(path, rows).close();
    const releaseDir = writeRelease(root);
    const config = configFor(path, rows);
    const proof = config.databaseWriter;
    const verify = (databaseWriter = proof) => assertNativeWriter({ config: { ...config, databaseWriter }, releaseDir });
    assert.throws(() => verify({ ...proof, commits: [commit, commit] }), /unique/);
    assert.throws(() => verify({ ...proof, migrationsSha256: [proof.migrationsSha256] }), /SHA-256/);
    for (const suffix of ["-wal", "-shm", "-journal"]) {
      symlinkSync(path, path + suffix);
      assert.throws(() => verify(), /alias/);
      rmSync(path + suffix);
    }
    renameSync(path, path + ".saved");
    createDatabase(path, rows).close();
    assert.throws(() => verify(), /inode/);
    const meta = join(releaseDir, "release.json");
    renameSync(meta, meta + ".saved");
    symlinkSync(meta + ".saved", meta);
    assert.throws(() => verify(configFor(path, rows).databaseWriter), /release.json.*alias/);
  } finally { closeAndRemove(root); }
});

test("accepts a compatible static deployment database without creating sidecars", () => {
  const root = fixtureRoot();
  const rows = [[1, checksum("one")], [2, checksum("two")]];
  let database;
  try {
    const path = join(root, "database.sqlite");
    database = createDatabase(path, rows);
    database.close();
    database = undefined;
    const releaseDir = writeRelease(root);
    const config = configFor(path, rows);
    assert.deepEqual(assertNativeWriter({ config, releaseDir }), { fullcommit: commit, migrationVersion: 2 });
    assert.equal(existsSync(`${path}-wal`), false);
    assert.equal(existsSync(`${path}-shm`), false);
  } finally { closeAndRemove(root, [database]); }
});

test("rejects a non-empty rollback journal", () => {
  const root = fixtureRoot();
  const rows = [[1, checksum("one")]];
  let database;
  try {
    const path = join(root, "database.sqlite");
    database = createDatabase(path, rows);
    database.close();
    database = undefined;
    writeFileSync(`${path}-journal`, "recovery");
    const releaseDir = writeRelease(root);
    assert.throws(() => assertNativeWriter({ config: configFor(path, rows), releaseDir }), /rollback journal/);
  } finally { closeAndRemove(root, [database]); }
});
