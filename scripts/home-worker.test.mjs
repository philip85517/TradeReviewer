import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";

const worker = join(import.meta.dirname, "home-worker.mjs");

function fixture(failing = false, failureMode = "generic") {
  const root = mkdtempSync(join(tmpdir(), "tradereview-home-log-"));
  const database = join(root, "test.sqlite");
  const bundle = join(root, "fake-home-worker.mjs");
  const releaseScripts = join(root, "release", "scripts");
  const releaseBundleDir = join(root, "release", "dist", "workers");
  mkdirSync(releaseScripts, { recursive: true });
  mkdirSync(releaseBundleDir, { recursive: true });
  copyFileSync(worker, join(releaseScripts, "home-worker.mjs"));
  copyFileSync(join(import.meta.dirname, "runtime-config.mjs"), join(releaseScripts, "runtime-config.mjs"));
  writeFileSync(database, "");
  writeFileSync(bundle, `
    let rejectSettlement = ${failureMode === "settle"};
    const refresh = { claim: () => true, tick() {}, heartbeat: () => ${failureMode !== "heartbeat"},
      finish() {}, fail(_owner, error) {
        if (rejectSettlement) {
          rejectSettlement = false;
          throw new Error("PRIVATE_FAILURE".repeat(2000));
        }
        if (error === "${failing ? "PRIVATE_FAILURE" : "never"}") throw new Error("unexpected"); } };
    export function coordinator() { return { db: {}, refresh, store: { collect() {} }, close() {} }; }
    export function sourceCompletion() { return { jobs: { hasRunnable: () => false } }; }
    export function buildOnce() {
      ${failureMode === "heartbeat" ? 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10000);' : ""}
      ${failureMode === "lease" ? 'const e=new Error("publication lease expired");e.homePhase="publish";throw e;' : ""}
      ${failing ? (failureMode === "busy"
        ? 'const error = new Error("database is locked: PRIVATE_FAILURE"); error.code = "ERR_SQLITE_ERROR"; error.errcode = 5; error.homePhase = "stage"; throw error;'
        : 'const error = new Error("publication head changed"); error.homePhase = "publish"; error.homeElapsedMs = 12.34; error.privateData = "PRIVATE_FAILURE"; throw error;') : `
      const diagnostics = Array.from({ length: 240 }, (_, i) => ({
        scope: { accountId: "PRIVATE_ACCOUNT_" + i, instrumentId: "PRIVATE_SYMBOL_" + i },
        status: i % 2 ? "blocked" : "ready", reasons: ["source-private-reason", "missing-content-ref"],
        executionId: "PRIVATE_EXECUTION_" + i, fingerprint: "PRIVATE_FINGERPRINT_" + i,
      }));
      return { release: "4e1a77cf-5da9-4115-914a-fc968bd0efba", classification: { live: 5, simulation: 2, unknown: 1 },
        executions: 5, instruments: 2, candles: 30, scopes: 4, rebuiltScopes: 1,
        reusedScopes: 3, dailyRows: 100, holdings: 6, objects: { built: 1, reused: 3 },
        readMs: 1.234, computeMs: 2.345, persistMs: 3.456, totalMs: 7.035,
        sourceTimings: { executions: 0.12, statements: 0.34, quotes: 0.56 },
        builderTimings: { objects: 1.23, scopes: 2.34, PRIVATE_TIMING: 999999 },
        interleavedAccountingDiagnostics: diagnostics, pairingDiagnostics: diagnostics,
        crossZeroDiagnostics: diagnostics, crossZeroMoneyDiagnostics: diagnostics,
        crossZeroCostDiagnostics: diagnostics,
      };`}
    }
  `);
  copyFileSync(bundle, join(releaseBundleDir, "home-worker.mjs"));
  return { root, database, bundle, worker: join(releaseScripts, "home-worker.mjs") };
}

function runFixture({ root, database, bundle, worker: fixtureWorker }) {
  const child = spawn(process.execPath, [fixtureWorker], {
    cwd: root,
    env: { ...process.env, TRADEREVIEW_DB_PATH: database, TRADEREVIEW_HOME_WORKER_BUNDLE: bundle, HOME_SOURCE_SYNC: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "", stderr = "";
  child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
  child.stdout.on("data", chunk => { stdout += chunk; });
  child.stderr.on("data", chunk => { stderr += chunk; });
  return { child, get stdout() { return stdout; }, get stderr() { return stderr; } };
}

async function waitFor(value, predicate) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for worker output: ${value.stderr}`);
}

async function stop(child) {
  if (child.exitCode !== null) return;
  child.kill("SIGTERM");
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("home worker did not stop")), 3_000);
    child.once("exit", (code, signal) => { clearTimeout(timer); assert.equal(signal, null); assert.equal(code, 0); resolve(); });
  });
}

test("shrinks a genuine child-process result before IPC and preserves counts/timing", async () => {
  const fixtureData = fixture();
  const run = runFixture(fixtureData);
  try {
    await waitFor(run, () => run.stdout.includes("首页结果已发布:"));
    const line = run.stdout.split("\n").find(value => value.includes("首页结果已发布:"));
    const payload = JSON.parse(line.slice(line.indexOf("{")));
    assert.ok(Buffer.byteLength(`${line}\n`, "utf8") < 4_096);
    assert.match(payload.chainId, /^[0-9a-f-]{36}$/);
    assert.match(payload.leaseId, /^[0-9a-f-]{36}$/);
    assert.equal(payload.attempt, 1);
    assert.equal(payload.version, "4e1a77cf-5da9-4115-914a-fc968bd0efba");
    assert.deepEqual(payload.counts.objects, { built: 1, reused: 3 });
    assert.equal(payload.timings.totalMs, 7.04);
    assert.equal(payload.diagnostics.pairing.count, 240);
    assert.doesNotMatch(line, /PRIVATE_/);
    assert.equal(payload.retryCount, 0);
  } finally {
    await stop(run.child);
    rmSync(fixtureData.root, { recursive: true, force: true });
  }
});

test("reports the publication failure without raw child diagnostics", async () => {
  const fixtureData = fixture(true);
  const run = runFixture(fixtureData);
  try {
    await waitFor(run, () => run.stderr.includes("首页后台计算失败:"));
    const line = run.stderr.split("\n").find(value => value.includes("首页后台计算失败:"));
    const payload = JSON.parse(line.slice(line.indexOf("{") ));
    assert.ok(Buffer.byteLength(`${line}\n`, "utf8") < 4_096);
    assert.match(payload.chainId, /^[0-9a-f-]{36}$/);
    assert.match(payload.leaseId, /^[0-9a-f-]{36}$/);
    assert.equal(payload.attempt, 1);
    assert.equal(payload.error, "error");
    assert.equal(payload.reason, "head-changed");
    assert.equal(payload.step, "publish");
    assert.equal(payload.elapsedMs, 12.34);
    assert.match(payload.startedAt, /^20\d\d-/);
    assert.match(payload.failedAt, /^20\d\d-/);
    assert.equal(payload.retryWaitMs, 0);
    assert.ok(payload.wallMs >= 0);
    assert.doesNotMatch(`${run.stdout}\n${run.stderr}`, /PRIVATE_FAILURE/);
  } finally {
    await stop(run.child);
    rmSync(fixtureData.root, { recursive: true, force: true });
  }
});

test("keeps one retry chain while lease IDs change", async () => {
  const fixtureData = fixture(true);
  const run = runFixture(fixtureData);
  try {
    await waitFor(run, () => run.stderr.split("首页后台计算失败:").length - 1 >= 2);
    const lines = run.stderr.split("\n").filter(value => value.includes("首页后台计算失败:"));
    const first = JSON.parse(lines[0].slice(lines[0].indexOf("{")));
    const second = JSON.parse(lines[1].slice(lines[1].indexOf("{")));
    assert.equal(first.error, "error");
    assert.equal(second.error, "error");
    assert.equal(first.reason, "head-changed");
    assert.equal(second.reason, "head-changed");
    assert.equal(first.chainId, second.chainId);
    assert.notEqual(first.leaseId, second.leaseId);
    assert.equal(first.attempt, 1);
    assert.equal(second.attempt, 2);
    assert.equal(first.retryCount, 1);
    assert.equal(second.retryCount, 2);
    assert.equal(first.retryWaitMs, 0);
    assert.ok(second.retryWaitMs >= 0);
    assert.ok(second.wallMs >= 0);
    assert.ok(Buffer.byteLength(`${lines[0]}\n`, "utf8") < 4_096);
    assert.ok(Buffer.byteLength(`${lines[1]}\n`, "utf8") < 4_096);
    assert.doesNotMatch(`${lines[0]}\n${lines[1]}`, /PRIVATE_FAILURE/);
  } finally {
    await stop(run.child);
    rmSync(fixtureData.root, { recursive: true, force: true });
  }
});

test("classifies SQLite busy failures without exposing the raw message", async () => {
  const fixtureData = fixture(true, "busy");
  const run = runFixture(fixtureData);
  try {
    await waitFor(run, () => run.stderr.includes("首页后台计算失败:"));
    const line = run.stderr.split("\n").find(value => value.includes("首页后台计算失败:"));
    const payload = JSON.parse(line.slice(line.indexOf("{") ));
    assert.equal(payload.error, "error");
    assert.equal(payload.reason, "database-busy");
    assert.equal(payload.step, "stage");
    assert.doesNotMatch(`${run.stdout}\n${run.stderr}`, /database is locked|PRIVATE_FAILURE/);
  } finally {
    await stop(run.child);
    rmSync(fixtureData.root, { recursive: true, force: true });
  }
});

for (const [mode, reason, step] of [
  ["settle", "settle", "settle"],
  ["lease", "lease-expired", "publish"],
  ["heartbeat", "heartbeat-rejected", "child-signal"],
]) {
  test("distinguishes " + reason + " without exposing the exception", async () => {
    const data = fixture(true, mode);
    const run = runFixture(data);
    try {
      await waitFor(run, () => run.stderr.includes("首页后台计算失败:"));
      const line = run.stderr.split("\n").find(value => value.includes("首页后台计算失败:"));
      const payload = JSON.parse(line.slice(line.indexOf("{")));
      assert.equal(payload.reason, reason);
      assert.equal(payload.step, step);
      assert.equal(payload.error, "error");
      assert.doesNotMatch(run.stderr, /publication lease expired|PRIVATE_FAILURE/);
    } finally {
      await stop(run.child);
      rmSync(data.root, { recursive: true, force: true });
    }
  });
}
