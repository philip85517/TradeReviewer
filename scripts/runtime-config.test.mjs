import { describe, expect, test } from "vitest";

import { resolveRuntimeConfig } from "./runtime-config.mjs";

const projectDatabasePath = "/deployment/tradereview.sqlite";

function configOptions({ cwd, env = {}, files = {} }) {
  return {
    cwd,
    env,
    exists: (path) => Object.hasOwn(files, path),
    readFile: (path) => files[path],
  };
}

describe("runtime config resolution", () => {
test("two project roots resolve to separate worktree databases", () => {
  const files = {
    "/worktree-a/conf/runtime.json": JSON.stringify({ databasePath: projectDatabasePath }),
    "/worktree-b/conf/runtime.json": JSON.stringify({ databasePath: projectDatabasePath }),
  };

  const first = resolveRuntimeConfig(configOptions({ cwd: "/worktree-a", env: { NODE_ENV: "development" }, files }));
  const second = resolveRuntimeConfig(configOptions({ cwd: "/worktree-b", env: { NODE_ENV: "development" }, files }));

  expect(first.databasePath).toBe("/worktree-a/.data/tradereview-test.sqlite");
  expect(second.databasePath).toBe("/worktree-b/.data/tradereview-test.sqlite");
  expect(first.port).toBe(3333);
});

test("implicit project and machine configs are ignored", () => {
  const machinePath = "/machine/tradereview.sqlite";
  const result = resolveRuntimeConfig(configOptions({
    cwd: "/project",
    env: { NODE_ENV: "development", HOME: "/home/test" },
    files: {
      "/project/conf/runtime.json": JSON.stringify({ databasePath: projectDatabasePath }),
      "/home/test/.config/tradereview/runtime.json": JSON.stringify({ databasePath: machinePath }),
    },
  }));

  expect(result.databasePath).toBe("/project/.data/tradereview-test.sqlite");
  expect(result.configPath).toBeUndefined();
});

test("test mode skips implicit project and machine config", () => {
  const result = resolveRuntimeConfig(configOptions({
    cwd: "/project",
    env: { NODE_ENV: "test", HOME: "/home/test" },
    files: {
      "/project/conf/runtime.json": JSON.stringify({ databasePath: projectDatabasePath }),
      "/home/test/.config/tradereview/runtime.json": JSON.stringify({ databasePath: "/machine/tradereview.sqlite" }),
    },
  }));

  expect(result.databasePath).toBe("/project/.data/tradereview-test.sqlite");
  expect(result.databasePathSource).toBe("worktree");
});

test("explicit settings override implicit project config", () => {
  const explicitPath = "/isolated/test.sqlite";
  const result = resolveRuntimeConfig(configOptions({
    cwd: "/project",
    env: { NODE_ENV: "development", TRADEREVIEW_DB_PATH: explicitPath },
    files: { "/project/conf/runtime.json": JSON.stringify({ databasePath: projectDatabasePath }) },
  }));

  expect(result.databasePath).toBe(explicitPath);
  expect(result.databasePathSource).toBe("environment");
});

test("malformed debug template fails without falling back", () => {
  expect(() => resolveRuntimeConfig(configOptions({
      cwd: "/project",
      env: { NODE_ENV: "development", HOME: "/home/test" },
      files: {
        "/project/conf/debug-runtime.json": "{",
        "/home/test/.config/tradereview/runtime.json": JSON.stringify({ databasePath: "/machine/tradereview.sqlite" }),
      },
    }))).toThrow(
    /cannot parse.*\/project\/conf\/debug-runtime\.json/i,
  );
});

test("explicit config remains available in test mode", () => {
  const result = resolveRuntimeConfig(configOptions({
    cwd: "/project",
    env: { NODE_ENV: "test", TRADEREVIEW_RUNTIME_CONFIG: "/tmp/test-runtime.json" },
    files: { "/tmp/test-runtime.json": JSON.stringify({ databasePath: "/isolated/test.sqlite" }) },
  }));

  expect(result.databasePath).toBe("/isolated/test.sqlite");
  expect(result.configPath).toBe("/tmp/test-runtime.json");
});
});

test("production ignores deployment config and validates the test template", () => {
  const opts = configOptions({cwd: "/tree", env: {NODE_ENV: "production"}, files: {"/tree/conf/debug-runtime.json": JSON.stringify({role: "test", databasePath: ".data/tradereview-test.sqlite", hostname: "127.0.0.1", port: 3333, initializationSource: "runtime.json"})}});
  expect(resolveRuntimeConfig(opts)).toMatchObject({databasePath: "/tree/.data/tradereview-test.sqlite", databasePathSource: "worktree", port: 3333});
  opts.readFile = () => JSON.stringify({role: "production"});
  expect(() => resolveRuntimeConfig(opts)).toThrow();
});

test("relative explicit config is resolved against cwd", () => {
  expect(resolveRuntimeConfig(configOptions({cwd: "/tree", env: {TRADEREVIEW_RUNTIME_CONFIG: "conf/custom.json"}, files: {"/tree/conf/custom.json": JSON.stringify({databasePath: "/tmp/custom.sqlite"})}})).databasePath).toBe("/tmp/custom.sqlite");
});
