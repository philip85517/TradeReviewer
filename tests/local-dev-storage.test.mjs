import assert from "node:assert/strict";
import { lstatSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createTestSession } from "../scripts/test-resources.mjs";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const port = address.port;
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  return port;
}

async function waitForServer(child, url) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`dev server exited with ${child.signalCode ?? child.exitCode}`);
    }
    try {
      const response = await fetch(`${url}/api/storage/status`, {
        signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
      });
      return response;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error("timed out waiting for the dev server");
}

test("dev server exposes a working SQLite storage API", async (t) => {
  const port = await freePort();
  const inherited = process.env.TRADEREVIEW_TEST_RESOURCE_ROOT;
  const session = inherited === undefined ? createTestSession({ cwd: projectRoot }) : undefined;
  const root = session?.root ?? inherited;
  let directory, identity, passed = false, cleanupSafe = true;
  t.after(async () => {
    if (session) {
      await session.finish({ status: passed ? "PASS" : "FAIL", cleanupSafe });
    } else if (identity && cleanupSafe) {
      const current = lstatSync(directory);
      assert.ok(current.isDirectory() && current.dev === identity.dev && current.ino === identity.ino,
        "test directory replaced");
      rmSync(directory, { recursive: true });
    }
  });
  assert.ok(isAbsolute(root) && lstatSync(root).isDirectory(), "invalid test resource root");
  directory = mkdtempSync(join(root, "tradereview-dev-storage-"));
  identity = lstatSync(directory);
  // An external session may not have the project's dependencies in its ancestors.
  if (!session) symlinkSync(join(projectRoot, "node_modules"), join(directory, "node_modules"), "junction");
  const databasePath = join(directory, "tradereview.sqlite");
  const child = spawn(
    process.execPath,
    [join(projectRoot, "scripts", "start-local.mjs"), "--dev", "--hostname", "127.0.0.1", "--port", String(port)],
    {
      cwd: projectRoot,
      env: {
        ...process.env,
        PATH: `${join(projectRoot, "node_modules", ".bin")}${delimiter}${process.env.PATH || ""}`,
        TRADEREVIEW_DB_PATH: databasePath,
        TRADEREVIEW_DB_ROLE: "test",
        TRADEREVIEW_TEST_RESOURCE_ROOT: directory,
        WRANGLER_LOG_PATH: join(directory, "wrangler.log"),
      },
      stdio: "ignore",
    },
  );

  cleanupSafe = false;
  let childError;
  child.once("error", (error) => { childError = error; });
  const closed = new Promise((resolve) => child.once("close", resolve));
  try {
    if (!child.pid) {
      await closed;
      throw childError ?? new Error("dev server failed to spawn");
    }
    const response = await waitForServer(child, `http://127.0.0.1:${port}`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.schemaVersion, 33);
    const db = new DatabaseSync(databasePath, { readOnly: true });
    try {
      const versions = db.prepare("select version from schema_migrations order by version").all();
      assert.deepEqual(
        versions.map((row) => row.version),
        Array.from({ length: body.schemaVersion }, (_, i) => i + 1),
      );
    } finally {
      db.close();
    }
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    const code = await closed;
    cleanupSafe = child.pid ? code === 0 : !!childError;
  }
  if (childError) throw childError;
  assert.equal(child.exitCode, 0, "dev server did not confirm a clean shutdown");
  passed = true;
});
