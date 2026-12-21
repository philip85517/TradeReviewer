import { DatabaseSync, backup as sqliteBackup } from "node:sqlite";
import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEBUG_HOSTNAME = "127.0.0.1";
export const DEBUG_PORT = 3333;
export const DEBUG_DATABASE_NAME = ".data/tradereview-test.sqlite";

function fail(message) { throw new Error(`Cannot start debug server: ${message}`); }

function projectRoot() { return resolve(dirname(fileURLToPath(import.meta.url)), ".."); }

function rejectRedirects(argv, env) {
  const forbidden = /^(?:--?(?:port|host|hostname|db|database|database-path|source|runtime-config)(?:=|$)|--dev=.*)/;
  const badArg = argv.find((arg) => forbidden.test(arg) || !["--dev", "--refresh-test-database"].includes(arg));
  if (badArg) fail(`standard debug launcher does not accept redirecting flag ${badArg}`);
  for (const name of ["TRADEREVIEW_DB_PATH", "TRADEREVIEW_RUNTIME_CONFIG"]) {
    if (env[name]?.trim()) fail(`standard debug launcher does not accept ${name}; use the lower-level launcher for isolated tests`);
  }
}

function readProductionConfig(root, read = readFileSync) {
  const path = join(root, "conf", "runtime.json");
  let parsed;
  try { parsed = JSON.parse(read(path, "utf8")); } catch (error) { fail(`cannot read production runtime config ${path}: ${error.message}`); }
  if (!parsed || typeof parsed.databasePath !== "string" || !isAbsolute(parsed.databasePath)) fail("conf/runtime.json must contain an absolute databasePath");
  return { path, databasePath: resolve(parsed.databasePath) };
}

function targetPath(root) { return resolve(root, DEBUG_DATABASE_NAME); }

function lsofHas(args) {
  try { execFileSync("lsof", ["-nP", "-t", ...args], { stdio: "ignore" }); return true; }
  catch (error) { if (error?.status === 1) return false; throw new Error(`lsof safety check failed: ${error.message}`); }
}

function defaultPortOccupied(port) {
  return lsofHas([`-iTCP:${port}`, "-sTCP:LISTEN"]);
}

function defaultPathOpen(path) { return lsofHas(["--", path]); }

function sameFile(a, b, fs = {}) {
  const lstat = fs.lstat ?? lstatSync;
  const realpath = fs.realpath ?? realpathSync;
  let sa, sb;
  try { sa = lstat(a); sb = lstat(b); } catch { return false; }
  if (sa.isSymbolicLink() || sb.isSymbolicLink()) return true;
  if (sa.dev === sb.dev && sa.ino === sb.ino) return true;
  try { return realpath(a) === realpath(b); } catch { return false; }
}

function rejectSymlinkComponents(path, fs = {}) {
  const lstat = fs.lstat ?? lstatSync;
  const parts = resolve(path).split("/");
  let current = "/";
  for (const part of parts.slice(1)) {
    if (!part) continue;
    current = join(current, part);
    // macOS exposes /var as a compatibility symlink to /private/var; this OS alias
    // is safe and must not mask checks on project-owned descendants.
    if (current === "/var") continue;
    try { if (lstat(current).isSymbolicLink()) fail(`unsafe symlink path component: ${current}`); }
    catch (error) { if (error.code !== "ENOENT") throw error; break; }
  }
}

function sidecarPaths(path) { return [`${path}-wal`, `${path}-shm`]; }

function rejectHardlink(path, fs = {}) {
  try { if ((fs.lstat ?? lstatSync)(path).nlink > 1) fail(`unsafe hard-linked database path: ${path}`); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
}

export function resolveDebugPaths(options = {}) {
  const root = resolve(options.root ?? projectRoot());
  const source = readProductionConfig(root, options.readFile ?? readFileSync).databasePath;
  const template = join(root, "conf", "debug-runtime.json");
  const expected = { role: "test", databasePath: DEBUG_DATABASE_NAME, hostname: DEBUG_HOSTNAME, port: DEBUG_PORT, initializationSource: "runtime.json" };
  if (existsSync(template)) { let config; try { config = JSON.parse((options.readFile ?? readFileSync)(template, "utf8")); } catch (error) { fail(`invalid debug runtime config: ${error.message}`); }
    if (!config || Object.keys(expected).some(key => config[key] !== expected[key]) || Object.keys(config).length !== Object.keys(expected).length) fail("invalid debug runtime config"); }
  const target = targetPath(root);
  return { root, source, target, lockPath: `${target}.debug.lock`, hostname: DEBUG_HOSTNAME, port: DEBUG_PORT };
}

export function assertDebugPreflight(paths, options = {}) {
  const fs = options.fs ?? {};
  if (options.requireSource !== false) rejectSymlinkComponents(paths.source, fs);
  rejectSymlinkComponents(paths.target, fs);
  for (const sidecar of [...(options.requireSource === false ? [] : sidecarPaths(paths.source)), ...sidecarPaths(paths.target)]) { rejectSymlinkComponents(sidecar, fs); rejectHardlink(sidecar, fs); }
  const sourceExists = (options.exists ?? existsSync)(paths.source);
  if (options.requireSource !== false && !sourceExists) fail(`configured production database does not exist: ${paths.source}`);
  if (options.requireSource !== false) {
  const sourceStat = (fs.lstat ?? lstatSync)(paths.source);
  if (sourceStat.isSymbolicLink() || !sourceStat.isFile()) fail("configured production database must be a regular file");
  if (sourceStat.nlink > 1) fail("configured production database must not be hard-linked");
  }
  if (sameFile(paths.source, paths.target, fs)) fail("source and fixed debug database alias each other");
  try {
    const targetStat = (fs.lstat ?? lstatSync)(paths.target);
    if (targetStat.isSymbolicLink()) fail("fixed debug database must not be a symlink");
    if (!targetStat.isFile()) fail("fixed debug database path is not a regular file");
    if (targetStat.nlink > 1) fail("fixed debug database must not be hard-linked");
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  for (const targetPath of [paths.target, ...sidecarPaths(paths.target)]) {
    if ((options.isOpen ?? defaultPathOpen)(targetPath)) fail(`fixed debug database path is already open: ${targetPath}`);
  }
  if ((options.isPortOccupied ?? defaultPortOccupied)(paths.port, paths.hostname)) fail(`port ${paths.port} is already occupied`);
}

export function acquireDebugLock(lockPath, options = {}) {
  const open = options.open ?? openSync;
  mkdirSync(dirname(lockPath), { recursive: true });
  let fd;
  try { fd = open(lockPath, "wx", 0o600); } catch (error) { if (error.code === "EEXIST") fail("another debug launcher is already preparing or serving this worktree"); throw error; }
  try { fsyncSync(fd); } catch {}
  let released = false;
  return { fd, release() { if (released) return; released = true; try { closeSync(fd); } finally { try { rmSync(lockPath, { force: true }); } catch {} } } };
}

export async function prepareDebugDatabase(paths, options = {}) {
  let targetExists = existsSync(paths.target);
  let requireSource = !targetExists || options.refresh === true;
  assertDebugPreflight(paths, { ...options, requireSource });
  const lock = options.lock ?? acquireDebugLock(paths.lockPath, options);
  const temporary = `${paths.target}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const openDatabase = options.openDatabase ?? ((path, opts) => new DatabaseSync(path, opts));
  try {
    if (options.signal?.aborted) fail("startup cancelled");
    targetExists = existsSync(paths.target);
    requireSource = !targetExists || options.refresh === true;
    assertDebugPreflight(paths, { ...options, requireSource });
    mkdirSync(dirname(paths.target), { recursive: true });
    if (!targetExists && sidecarPaths(paths.target).some(existsSync)) fail("orphan target sidecar");
    const check = (path) => {
      const db = openDatabase(path, { readOnly: true });
      try {
        const result = Object.values(db.prepare("PRAGMA quick_check").get() ?? {})[0];
        if (result !== "ok") fail(`SQLite quick_check failed: ${result ?? "unknown result"}`);
        const hasMigrations = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get();
        const version = hasMigrations ? db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get().version : null;
        return version == null ? "unknown" : String(version);
      } finally { db.close(); }
    };
    const metadataPath = `${paths.target}.metadata.json`;
    rejectSymlinkComponents(metadataPath); rejectHardlink(metadataPath);
    let priorMetadata;
    if (existsSync(metadataPath)) {
      try { priorMetadata = JSON.parse(readFileSync(metadataPath, "utf8")); }
      catch (error) { fail(`invalid metadata: ${error.message}`); }
      if (!priorMetadata || priorMetadata.role !== "test" || priorMetadata.path !== paths.target || !["initialized", "refreshed", "adopted", "reused"].includes(priorMetadata.mode) || typeof priorMetadata.migrationVersion !== "string" || (priorMetadata.source !== undefined && typeof priorMetadata.source !== "string") || (priorMetadata.backupPath !== undefined && typeof priorMetadata.backupPath !== "string") || (priorMetadata.copiedAt !== undefined && (typeof priorMetadata.copiedAt !== "string" || (priorMetadata.copiedAt !== "unknown" && Number.isNaN(Date.parse(priorMetadata.copiedAt)))))) fail("invalid metadata for test database");
    }
    const writeMetadata = (mode, version, backupPath, copiedAt) => {
      const temp = `${metadataPath}.tmp-${process.pid}`;
      const facts = mode === "reused" ? { ...priorMetadata, copiedAt: priorMetadata.copiedAt ?? "unknown", lastAction: mode } : { role: "test", path: paths.target, mode, source: mode === "adopted" ? "unknown" : paths.source, backupPath, copiedAt: copiedAt ?? "unknown", lastAction: mode };
      try { writeFileSync(temp, JSON.stringify({ ...facts, migrationVersion: version, updatedAt: new Date().toISOString() }, null, 2), { flag: "wx", mode: 0o600 }); (options.rename ?? renameSync)(temp, metadataPath); }
      finally { rmSync(temp, { force: true }); }
    };
    if (targetExists && !options.refresh) {
      const version = check(paths.target);
      const mode = priorMetadata ? "reused" : "adopted";
      writeMetadata(mode, version);
      Object.assign(lock, { mode, metadataPath, migrationVersion: version });
      return lock;
    }
    let recoveryBackup;
    if (targetExists) {
      check(paths.target);
      const backupDir = join(dirname(paths.target), "debug-backups");
      rejectSymlinkComponents(backupDir); mkdirSync(backupDir, { recursive: true });
      recoveryBackup = join(backupDir, `test-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`);
      const old = openDatabase(paths.target, { readOnly: true });
      try { await (options.backup ?? sqliteBackup)(old, recoveryBackup); } finally { old.close(); }
      check(recoveryBackup);
      if (options.signal?.aborted) fail("startup cancelled");
    }
    const sourceDb = openDatabase(paths.source, { readOnly: true });
    let backupPromise;
    try {
      backupPromise = Promise.resolve((options.backup ?? sqliteBackup)(sourceDb, temporary));
      if (options.signal) {
        options.signal.addEventListener("abort", () => { backupPromise.finally(() => { try { rmSync(temporary, { force: true }); } catch {} }).catch(() => {}); }, { once: true });
        await Promise.race([backupPromise, new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(new Error("startup cancelled")), { once: true }))]);
      } else await backupPromise;
    } finally { sourceDb.close(); }
    const copiedAt = new Date().toISOString();
    const version = check(temporary);
    if (options.signal?.aborted) fail("startup cancelled");
    assertDebugPreflight(paths, { ...options, requireSource });
    const quarantined = [];
    let published = false;
    const rename = options.rename ?? renameSync;
    const remove = options.remove ?? rmSync;
    try {
      for (const sidecar of sidecarPaths(paths.target)) {
        if (existsSync(sidecar)) {
          const quarantine = `${sidecar}.quarantine-${process.pid}-${Date.now()}`;
          rename(sidecar, quarantine); quarantined.push([sidecar, quarantine]);
        }
      }
      rename(temporary, paths.target);
      published = true;
      for (const [, quarantine] of quarantined) remove(quarantine, { force: true });
    } catch (error) {
      if (!published) {
        const failures = [];
        for (const [sidecar, quarantine] of quarantined.reverse()) {
          try { if (!existsSync(quarantine)) throw new Error("quarantine missing"); rename(quarantine, sidecar); }
          catch (restoreError) { failures.push(`${sidecar} missing; quarantine ${quarantine}: ${restoreError.message}`); }
        }
        if (failures.length) throw new Error(`publication failed: ${error.message}; restoration failed: ${failures.join("; ")}; recovery backup: ${recoveryBackup ?? "none"}`);
      }
      if (published) throw new Error(`database published; cleanup failed; recovery backup: ${recoveryBackup ?? "none"}: ${error.message}`);
      throw error;
    }
    try { writeMetadata(targetExists ? "refreshed" : "initialized", version, recoveryBackup, copiedAt); }
    catch (error) { throw new Error(`database published but metadata failed; recovery backup: ${recoveryBackup ?? "none"}: ${error.message}`); }
    Object.assign(lock, { mode: targetExists ? "refreshed" : "initialized", backupPath: recoveryBackup, metadataPath, migrationVersion: version });
    return lock;
  } catch (error) {
    try { rmSync(temporary, { force: true }); } catch {}
    lock.release();
    throw error;
  }
}

async function loadNativeAssertion() {
  try { return (await import("./native-environment.mjs")).assertNativeEnvironment; }
  catch (error) { fail(`native environment assertion unavailable: ${error.message}`); }
}

export async function startDebugServer(options = {}) {
  const argv = options.argv ?? process.argv.slice(2);
  const env = options.env ?? process.env;
  rejectRedirects(argv, env);
  const assertNative = options.assertNativeEnvironment ?? await loadNativeAssertion();
  assertNative(options.nativeOptions ?? {});
  const root = resolve(options.root ?? projectRoot());
  // Development workers must follow the current source tree. Refresh both
  // immutable bundles before touching the isolated test database; production
  // startup never reaches this path and therefore never invokes Vite.
  if (root === projectRoot() && options.skipWorkerBuild !== true) {
    execFileSync(process.execPath, [join(root, "scripts", "build-workers.mjs")], { cwd: root, stdio: "inherit" });
  }
  const controller = new AbortController();
  let child;
  let shutdown;
  const earlySignals = ["SIGINT", "SIGTERM", "SIGHUP"].map((signal) => {
    const handler = () => { controller.abort(); if (shutdown) shutdown(1); else if (child) { try { if (process.platform !== "win32" && child.pid) process.kill(-child.pid, signal); else child.kill(signal); } catch {} } };
    process.on(signal, handler); return [signal, handler];
  });
  let paths;
  let lock;
  try { paths = resolveDebugPaths(options); const refresh = argv.includes("--refresh-test-database"); if (refresh) console.log("Refreshing test database: local data will be replaced after a recovery backup."); lock = await prepareDebugDatabase(paths, { ...options, refresh, signal: controller.signal }); console.log(`Test database ${paths.target}: ${lock.mode}; migration version ${lock.migrationVersion}; recovery backup ${lock.backupPath ?? "none"}`); }
  catch (error) { for (const [name, handler] of earlySignals) process.off(name, handler); throw error; }
  const nodeDir = dirname(process.execPath);
  const childEnv = { ...env, PATH: `${nodeDir}:${join(paths.root, "node_modules", ".bin")}:${env.PATH ?? ""}`, TRADEREVIEW_DB_PATH: paths.target, TRADEREVIEW_DB_ROLE: "test" };
  try {
    child = (options.spawn ?? spawn)(process.execPath, [join(paths.root, "scripts", "start-local.mjs"), "--dev", "--hostname", DEBUG_HOSTNAME, "--port", String(DEBUG_PORT)], { cwd: paths.root, env: childEnv, stdio: "inherit", detached: process.platform !== "win32" });
  } catch (error) { for (const [name, handler] of earlySignals) process.off(name, handler); lock.release(); throw error; }
  let done = false;
  const killTree = (signal) => { try { if (process.platform !== "win32" && child.pid) process.kill(-child.pid, signal); else child.kill(signal); } catch {} };
  const waitForGone = async () => {
    if (process.platform === "win32" || !child.pid) return true;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try { process.kill(-child.pid, 0); } catch (error) { if (error.code === "ESRCH") return true; }
      await new Promise((resolveWait) => setTimeout(resolveWait, 50));
    }
    return false;
  };
  const finish = async (code = 1) => { if (done) return; done = true; for (const [name, handler] of earlySignals) process.off(name, handler); killTree("SIGTERM"); await new Promise((resolveWait) => setTimeout(resolveWait, 100)); killTree("SIGKILL"); const gone = await waitForGone(); if (gone) { lock.release(); process.exitCode = code; } else { console.error("Cannot prove debug child process group exited; retaining debug lock for safety"); process.exitCode = 1; } };
  shutdown = finish;
  const signals = earlySignals;
  child.once("error", (error) => { console.error(`无法启动本地服务：${error.message}`); finish(1); });
  child.once("close", (code, signal) => { for (const [name, handler] of signals) process.off(name, handler); finish(signal ? 1 : (code ?? 1)); });
  return { child, lock, paths };
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) startDebugServer().catch((error) => { console.error(error.message); process.exitCode = 1; });
