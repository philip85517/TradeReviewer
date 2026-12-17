import { createHash } from "node:crypto";
import { lstatSync, realpathSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const isDigest = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const isCommit = value => typeof value === "string" && /^[0-9a-f]{40}$/.test(value);

function fail(message) {
  throw new Error(`Deployment writer rejected: ${message}`);
}

function inspectPath(path, label, { optional = false, directory = false } = {}) {
  if (typeof path !== "string" || !isAbsolute(path) || resolve(path) !== path) fail(`${label} must be a normalized absolute path`);
  const details = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!details && optional) return;
  if (!details) fail(`${label} is not available`);
  if (details.isSymbolicLink() || realpathSync.native(path) !== path) fail(`${label} has a path alias`);
  if (directory ? !details.isDirectory() : !details.isFile()) fail(`${label} has an invalid file type`);
  if (!directory && details.nlink !== 1n) fail(`${label} has a hard-link alias`);
  return details;
}

function validateWriter(config) {
  if (config?.role !== "deployment") fail("config.role must be deployment");
  const writer = config.databaseWriter;
  if (!writer || Object.keys(writer).sort().join(",") !== "commits,device,inode,migrationsSha256") {
    fail("config.databaseWriter is missing or incompatible");
  }
  if (!isDigest(writer.migrationsSha256)) fail("databaseWriter.migrationsSha256 must be lowercase SHA-256 hex");
  if (!Array.isArray(writer.commits) || !writer.commits.length || !writer.commits.every(isCommit)
      || new Set(writer.commits).size !== writer.commits.length) {
    fail("databaseWriter.commits must contain unique lowercase 40-character commits");
  }
  const details = inspectPath(config.databasePath, "config.databasePath");
  if (String(details.dev) !== writer.device || String(details.ino) !== writer.inode) {
    fail("database device or inode does not match databaseWriter");
  }
  return writer;
}

function validateRelease(releaseDir, commits, candidateCommit) {
  inspectPath(releaseDir, "releaseDir", { directory: true });
  const path = join(releaseDir, "release.json");
  inspectPath(path, "release.json");
  const release = JSON.parse(readFileSync(path, "utf8"));
  if (release?.schema !== 1 || !commits.includes(release.fullcommit)) fail("release commit is not approved for this database");
  if (candidateCommit !== undefined) {
    if (release.accepted !== false || release.fullcommit !== candidateCommit) fail("candidate does not match the selected commit");
  } else if (release.accepted !== true) {
    fail("release must have accepted=true");
  }
  return release.fullcommit;
}

function inspectMigrations(path, expectedDigest) {
  const wal = inspectPath(path + "-wal", "WAL", { optional: true });
  const shm = inspectPath(path + "-shm", "SHM", { optional: true });
  const journal = inspectPath(path + "-journal", "rollback journal", { optional: true });
  if (journal?.size) fail("a non-empty rollback journal is present");
  if (wal?.size && !shm?.size) fail("a non-empty WAL requires its SHM sidecar");
  // Immutable reads avoid creating sidecars on an idle file but ignore WAL.
  // Always let SQLite read a live WAL with its matching shared-memory file.
  const filename = wal?.size ? path : `${pathToFileURL(path).href}?immutable=1`;
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get()) {
      fail("schema_migrations table is missing");
    }
    const rows = db.prepare("SELECT version, checksum FROM schema_migrations ORDER BY version").all();
    if (!rows.length) fail("schema_migrations is empty");
    const sequence = rows.map(({ version, checksum }, index) => {
      if (version !== index + 1) fail("schema_migrations versions must be consecutive from 1");
      if (!isDigest(checksum)) fail(`schema_migrations checksum at version ${version} is invalid`);
      return [version, checksum];
    });
    const digest = createHash("sha256").update(JSON.stringify(sequence)).digest("hex");
    if (digest !== expectedDigest) fail("schema_migrations digest does not match databaseWriter.migrationsSha256");
    return rows.length;
  } finally { db.close(); }
}

// Admission for a managed release. OS access control is still needed to
// exclude old, unmanaged executables running with the same file permissions.
export function assertNativeWriter({ config, releaseDir, candidateCommit }) {
  const writer = validateWriter(config);
  const fullcommit = validateRelease(releaseDir, writer.commits, candidateCommit);
  const migrationVersion = inspectMigrations(config.databasePath, writer.migrationsSha256);
  return { fullcommit, migrationVersion };
}
