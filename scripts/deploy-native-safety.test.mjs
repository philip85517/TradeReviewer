import { mkdtemp, mkdir, open, readFile, readlink, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { createServer } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";
import { runNativeDeployment, verifyNativeShortcut } from "./deploy-native.mjs";
import { acquireDeploymentLock, runDeployment } from "./deploy.mjs";
import { prepareWriterFixture } from "./deploy-native-fixture.mjs";

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "tradereview-native-safety-")));
  const targetDir = join(root, "target");
  const sourceDir = join(root, "source");
  const oldRelease = join(targetDir, "app", "releases", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  await mkdir(oldRelease, { recursive: true });
  await mkdir(join(sourceDir, ".git"), { recursive: true });
  await mkdir(join(targetDir, "config"), { recursive: true });
  const config = await prepareWriterFixture(root, targetDir);
  await writeFile(join(oldRelease, "release.json"), JSON.stringify({ schema: 1, accepted: true, fullcommit: "b".repeat(40) }));
  await writeFile(join(targetDir, "config", ".env"), "RELEASES_TO_KEEP=1\n");
  await mkdir(join(targetDir, "ops"), { recursive: true });
  await writeFile(join(targetDir, "ops", "deploy-native.mjs"), "toolkit sentinel\n");
  await writeFile(join(sourceDir, "package.json"), JSON.stringify({ version: "1.2.3" }));
  await symlink(join("releases", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"), join(targetDir, "app", "current"));
  return { root, targetDir, sourceDir, oldRelease, config };
}

function dependencies(fixture, runtime) {
  return {
    runtimeFactory: () => runtime,
    resolveReleaseSource: async () => ({ commit: "a".repeat(40), requestedRef: "current", branch: "main", resolvedRef: "HEAD" }),
    createSourceSnapshot: async ({ destinationDir }) => {
      await writeFile(join(destinationDir, "package.json"), "{}");
      return destinationDir;
    },
  };
}

async function deploy(fixture, runtime, extra = {}) {
  return runNativeDeployment({ mode: "deploy", sourceDir: fixture.sourceDir, targetDir: fixture.targetDir, ...extra }, dependencies(fixture, runtime));
}

async function simulation(t, { running = true, health, failStop } = {}) {
  const f = await fixture();
  t.after(() => rm(f.root, { recursive: true, force: true }));
  let active = running ? { pid: 701, startTime: "original", cwd: f.oldRelease } : null;
  const calls = [];
  const role = dir => dir === f.oldRelease ? "previous" : "candidate";
  const runtime = {
    inspect: async () => active,
    build: async () => calls.push("build"),
    start: async dir => {
      assert.equal(active, null);
      calls.push("start." + role(dir));
      active = { pid: 800 + calls.length, startTime: String(calls.length), cwd: dir };
      return active;
    },
    stop: async handle => {
      assert.equal(active.pid, handle.pid);
      calls.push("stop." + role(handle.cwd));
      if (role(handle.cwd) === failStop) throw new Error("injected stop failure");
      active = null;
    },
    waitHealthy: async dir => {
      calls.push("health." + role(dir));
      if (dir !== f.oldRelease) await health?.(f);
      return active;
    },
  };
  return { f, runtime, calls, current: join(f.targetDir, "app", "current") };
}

for (const fault of ["health", "finish"]) {
  for (const running of [true, false]) {
    for (const approved of [false, true]) {
      test(`${fault} failure, initially ${running ? "running" : "idle"}, ${approved ? "approved" : "legacy"} release`, async t => {
        const { f, runtime, calls, current } = await simulation(t, { running, health() {
          if (fault === "health") throw new Error("unhealthy candidate");
        } });
        if (!approved) await rm(join(f.oldRelease, "release.json"));
        const before = await readFile(f.config.databasePath);
        await assert.rejects(deploy(f, runtime), fault === "health" ? /unhealthy candidate/ : /RELEASES_TO_KEEP/);
        const restart = approved && running;
        assert.deepEqual(calls, ["build", ...(running ? ["stop.previous"] : []),
          "start.candidate", "health.candidate", "stop.candidate",
          ...(restart ? ["start.previous", "health.previous"] : [])]);
        assert.equal((await runtime.inspect())?.cwd ?? null, restart ? f.oldRelease : null);
        if (approved) assert.equal(await realpath(current), f.oldRelease);
        else {
          await assert.rejects(readlink(current), { code: "ENOENT" });
          await assert.rejects(verifyNativeShortcut(f.targetDir, f.oldRelease), /active release/);
          assert.deepEqual(await readdir(f.oldRelease), []);
        }
        assert.deepEqual(await readFile(f.config.databasePath), before);
      });
    }
  }
}

for (const failStop of ["previous", "candidate"]) {
  test(`ambiguous stop of ${failStop} prevents a second start`, async t => {
    const { f, runtime, calls } = await simulation(t, { failStop, health() { throw new Error("unhealthy"); } });
    await assert.rejects(deploy(f, runtime), /injected stop failure/);
    assert.equal(calls.at(-1), "stop." + failStop);
    assert.equal(calls.includes("start.previous"), false);
    assert.ok(await realpath((await runtime.inspect()).cwd));
  });
}

test("health checks cannot approve a changed database or silently restart the previous writer", async t => {
  const { f, runtime, calls } = await simulation(t, { health({ config }) {
    const db = new DatabaseSync(config.databasePath);
    try { db.prepare("INSERT INTO schema_migrations VALUES (2, ?)").run("2".repeat(64)); }
    finally { db.close(); }
  } });
  await assert.rejects(deploy(f, runtime), /digest.*recovery failed.*digest/);
  assert.equal(calls.at(-1), "stop.candidate");
  assert.equal(await runtime.inspect(), null);
});

test("a config switch during health does not authorize a restart on the new target", async t => {
  const { f, runtime, calls } = await simulation(t, { async health({ targetDir, config }) {
    await writeFile(join(targetDir, "config", "runtime.json"), JSON.stringify({ ...config, port: config.port + 1 }));
  } });
  await assert.rejects(deploy(f, runtime), /configuration changed.*recovery failed.*configuration changed/);
  assert.equal(calls.at(-1), "stop.candidate");
  assert.equal(await runtime.inspect(), null);
});

test("legacy config cannot authorize build hooks, startup or a status HTTP request", async t => {
  const { f, runtime, calls } = await simulation(t);
  const { databasePath, port, hostname } = f.config;
  await writeFile(join(f.targetDir, "config", "runtime.json"), JSON.stringify({ databasePath, port, hostname }));
  const status = await deploy(f, runtime, { mode: "status" });
  assert.equal(status.consistent, false);
  assert.match(status.writerError, /role must be deployment/);
  await assert.rejects(deploy(f, runtime), /role must be deployment/);
  assert.deepEqual(calls, []);
});

test("rollback rejects unapproved commits before downtime and allows a compatible release", async t => {
  const { f, runtime, calls, current } = await simulation(t);
  const previous = join(f.targetDir, "app", "releases", "prior");
  await mkdir(previous);
  const metadata = { schema: 1, accepted: true, fullcommit: "b".repeat(40) };
  await writeFile(join(f.oldRelease, "release.json"), JSON.stringify({ ...metadata, previousRelease: "prior" }));
  const rollback = () => deploy(f, runtime, { mode: "rollback" });
  await assert.rejects(rollback(), /incomplete release/);
  await writeFile(join(previous, "release.json"), JSON.stringify({ ...metadata, fullcommit: "c".repeat(40) }));
  await assert.rejects(rollback(), /not approved/);
  assert.deepEqual(calls, []);
  await writeFile(join(previous, "release.json"), JSON.stringify({ ...metadata, fullcommit: "a".repeat(40) }));
  await rollback();
  assert.equal((await runtime.inspect()).cwd, previous);
  assert.equal(await realpath(current), previous);
});

async function configureShortcutPort(f, whileListening) {
  await using listener = createServer();
  listener.listen(0, f.config.hostname);
  await once(listener, "listening");
  f.config.port = listener.address().port;
  await writeFile(join(f.targetDir, "config", "runtime.json"), JSON.stringify(f.config));
  await whileListening?.(listener);
}

test("shortcut refuses a busy port before startup and allows the same release after it clears", async t => {
  const { f } = await simulation(t, { running: false });
  const before = await readFile(f.config.databasePath);
  await configureShortcutPort(f, async listener => {
    await assert.rejects(verifyNativeShortcut(f.targetDir, f.oldRelease), /remaining native listener/);
    assert.equal(listener.listening, true);
  });
  await verifyNativeShortcut(f.targetDir, f.oldRelease);
  assert.deepEqual(await readFile(f.config.databasePath), before);
});

test("a background database or sidecar handle blocks startup even without a listener", async t => {
  const { f, runtime, calls } = await simulation(t, { running: false });
  await configureShortcutPort(f);
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const handle = await open(f.config.databasePath + suffix, "a");
    try {
      await assert.rejects(verifyNativeShortcut(f.targetDir, f.oldRelease), /another process holds/);
      if (!suffix) await assert.rejects(deploy(f, runtime), /another process holds/);
    } finally { await handle.close(); }
  }
  assert.deepEqual(calls, ["build"]);
  await verifyNativeShortcut(f.targetDir, f.oldRelease);
});

test("mixed targets cannot activate a Docker writer through legacy operations", async t => {
  const { f } = await simulation(t);
  const invoked = [];
  for (const mode of ["full", "deploy", "code", "rollback", "restore"]) {
    await assert.rejects(runDeployment({ mode, targetDir: f.targetDir, sourceDir: f.sourceDir },
      { commandRunner: async () => invoked.push(mode) }), /Docker writer/);
  }
  assert.deepEqual(invoked, []);
});

test("does not stop an active service whose PID is reused with a new start time", async () => {
  const f = await fixture();
  let inspectCalls = 0;
  let stopCalls = 0;
  const runtime = {
    inspect: async () => { inspectCalls += 1; return inspectCalls === 1
      ? { pid: 700, startTime: "started-before-build", cwd: f.oldRelease, command: "node start-local.mjs" }
      : { pid: 700, startTime: "different-process", cwd: f.oldRelease, command: "node start-local.mjs" }; },
    build: async () => undefined,
    stop: async () => { stopCalls += 1; },
  };
  await assert.rejects(deploy(f, runtime), /Active service changed during build/);
  assert.equal(stopCalls, 0, "PID reuse must never stop the replacement process");
  assert.equal(await readlink(join(f.targetDir, "app", "current")), join("releases", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"));
  await rm(f.root, { recursive: true, force: true });
});

test("does not stop an unexpected listener that appears during a build", async () => {
  const f = await fixture();
  let inspections = 0;
  let stopCalls = 0;
  const runtime = {
    inspect: async () => {
      inspections += 1;
      return inspections === 1 ? null : { pid: 799, startTime: "foreign", cwd: join(f.root, "foreign"), command: "python foreign.py" };
    },
    build: async () => undefined,
    stop: async () => { stopCalls += 1; },
  };
  await assert.rejects(deploy(f, runtime), /Unexpected native listener|foreign|listener/i);
  assert.equal(stopCalls, 0);
  await rm(f.root, { recursive: true, force: true });
});

test("an unhealthy A-to-B release recovers the old service", async () => {
  const f = await fixture();
  const starts = [];
  const stops = [];
  const waits = [];
  const runtime = {
    inspect: async () => stops.length ? null : { pid: 701, startTime: "old", cwd: f.oldRelease, command: "node start-local.mjs" },
    build: async () => undefined,
    stop: async (service) => { stops.push(service.cwd); },
    start: async (releaseDir) => { starts.push(resolve(releaseDir)); return { pid: 702, startTime: String(starts.length), cwd: resolve(releaseDir), command: "node start-local.mjs" }; },
    waitHealthy: async (releaseDir) => { waits.push(resolve(releaseDir)); if (waits.length === 1) throw new Error("candidate unhealthy"); return { pid: 703, cwd: resolve(releaseDir), command: "node start-local.mjs" }; },
  };
  await assert.rejects(deploy(f, runtime), /candidate unhealthy/);
  assert.equal(starts.length, 2);
  assert.equal(starts[1], f.oldRelease);
  assert.deepEqual(stops, [f.oldRelease, starts[0]]);
  assert.deepEqual(waits, [starts[0], f.oldRelease]);
  assert.equal(await readlink(join(f.targetDir, "app", "current")), join("releases", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"));
  await rm(f.root, { recursive: true, force: true });
});

test("preserves the candidate release when old-service recovery fails", async () => {
  const f = await fixture();
  let candidate;
  let starts = 0;
  let stopped = false;
  const runtime = {
    inspect: async () => stopped ? null : { pid: 704, startTime: "old", cwd: f.oldRelease, command: "node start-local.mjs" },
    build: async () => undefined,
    stop: async () => { stopped = true; },
    start: async (releaseDir) => {
      starts += 1;
      if (starts === 1) { candidate = resolve(releaseDir); return { pid: 705, startTime: "candidate", cwd: candidate, command: "node start-local.mjs" }; }
      throw new Error("old service recovery failed");
    },
    waitHealthy: async () => { throw new Error("candidate unhealthy"); },
  };
  await assert.rejects(deploy(f, runtime), /recovery failed/);
  assert.ok(candidate);
  assert.ok((await readdir(join(f.targetDir, "app", "releases"))).some((name) => join(f.targetDir, "app", "releases", name) === candidate));
  await rm(f.root, { recursive: true, force: true });
});

test("post-publication failure recovers service and toolkit while the deployment lock is held", async () => {
  const f = await fixture();
  try {
    let active = { pid: 706, startTime: "old", cwd: f.oldRelease, command: "node start-local.mjs" };
    const stops = [];
    const starts = [];
    const assertLocked = () => assert.rejects(acquireDeploymentLock(f.targetDir), /already running|lock|busy|locked/i);
    const runtime = {
      inspect: async () => active,
      build: async () => undefined,
      stop: async (handle) => { await assertLocked(); stops.push(handle); active = null; },
      start: async (releaseDir) => {
        await assertLocked();
        starts.push(releaseDir);
        // The launcher wrapper and listener have distinct process identities.
        const wrapper = { pid: 707 + starts.length * 2, startTime: `wrapper-${starts.length}`, cwd: resolve(releaseDir) };
        active = { pid: wrapper.pid + 1, startTime: `child-${starts.length}`, cwd: wrapper.cwd };
        return wrapper;
      },
      waitHealthy: async () => active,
    };
    await assert.rejects(deploy(f, runtime), /RELEASES_TO_KEEP|integer/);
    assert.equal(await readlink(join(f.targetDir, "app", "current")), join("releases", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"));
    assert.equal(await readFile(join(f.targetDir, "ops", "deploy-native.mjs"), "utf8"), "toolkit sentinel\n");
    assert.equal(stops.length, 2);
    assert.equal(stops[1].pid, 709, "recovery stops the original wrapper after checking its distinct child listener");
    assert.equal(starts.length, 2);
    assert.equal(active.cwd, f.oldRelease);
  } finally { await rm(f.root, { recursive: true, force: true }); }
});

test("down and rollback refuse a held deployment lock before inspecting", async () => {
  const f = await fixture();
  const release = await acquireDeploymentLock(f.targetDir);
  let inspected = 0;
  try {
    for (const mode of ["down", "rollback"]) {
      await assert.rejects(runNativeDeployment({ mode, targetDir: f.targetDir }, {
        runtimeFactory: () => ({ inspect: async () => { inspected += 1; return null; } }),
      }), /already running|lock|busy|locked/i);
    }
    assert.equal(inspected, 0);
  } finally { await release(); await rm(f.root, { recursive: true, force: true }); }
});
