import assert from "node:assert/strict";
import {
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { createServiceLog } from "./service-log.mjs";

function fixture(name = "service-log-") {
  const root = mkdtempSync(join(tmpdir(), name));
  return { root, path: join(root, "service-3022.log") };
}

function files(root) {
  return readdirSync(root).filter(name => name.endsWith(".log"));
}

test("rotates at the Beijing day boundary even without a write", () => {
  const { root, path } = fixture();
  let clock = Date.UTC(2026, 11, 31, 2);
  const sink = createServiceLog(path, { now: () => clock, maxBytes: 8 });
  try {
    sink.write("old\n");
    clock = Date.UTC(2026, 11, 31, 16);
    assert.equal(sink.check(), true);
    sink.write("new\n");
    const archived = files(root).find(name => name.startsWith("service-3022.2026-12-31."));
    assert.ok(archived);
    assert.equal(readFileSync(join(root, archived), "utf8"), "old\n");
    assert.equal(readFileSync(path, "utf8"), "new\n");
    assert.equal(lstatSync(path).mode & 0o777, 0o600);
    assert.equal(lstatSync(join(root, archived)).mode & 0o777, 0o600);
  } finally {
    sink.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("uses the active file mtime as the startup calendar day", () => {
  const { root, path } = fixture();
  const old = Date.UTC(2026, 11, 30, 1);
  writeFileSync(path, "before\n", { mode: 0o600 });
  utimesSync(path, old / 1000, old / 1000);
  const sink = createServiceLog(path, { now: () => Date.UTC(2026, 11, 31, 1) });
  try {
    sink.check();
    const archived = files(root).find(name => name.startsWith("service-3022.2026-12-30."));
    assert.ok(archived);
    assert.equal(readFileSync(join(root, archived), "utf8"), "before\n");
  } finally {
    sink.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("rotates before a write that would exceed the byte budget", () => {
  const { root, path } = fixture();
  const sink = createServiceLog(path, { maxBytes: 5 });
  try {
    sink.write("1234");
    sink.write("56");
    const archived = files(root).find(name => /^service-3022\.\d{4}-\d{2}-\d{2}\./.test(name));
    assert.ok(archived);
    assert.equal(readFileSync(join(root, archived), "utf8"), "1234");
    assert.equal(readFileSync(path, "utf8"), "56");
  } finally {
    sink.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("reopens after an external rename and keeps the old fd during a blocked reopen", () => {
  const { root, path } = fixture();
  const moved = join(root, "externally-kept.log");
  const sink = createServiceLog(path, { maxBytes: 5 });
  try {
    sink.write("one\n");
    renameSync(path, moved);
    sink.write("two\n");
    assert.equal(readFileSync(moved, "utf8"), "one\n");
    assert.equal(readFileSync(path, "utf8"), "two\n");

    renameSync(path, join(root, "blocked-source.log"));
    symlinkSync(moved, path);
    assert.equal(sink.check(), false);
    sink.write("three\n");
    assert.ok(lstatSync(path).isSymbolicLink());
    assert.equal(readFileSync(moved, "utf8"), "one\n");
    assert.equal(readFileSync(join(root, "blocked-source.log"), "utf8"), "two\nthree\n");

    unlinkSync(path);
    sink.check();
    sink.write("four\n");
    assert.equal(readFileSync(path, "utf8"), "four\n");
  } finally {
    sink.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("fails closed for symlinks, hardlinks, and directories", () => {
  const { root, path } = fixture();
  try {
    const target = join(root, "target.log");
    writeFileSync(target, "target\n", { mode: 0o600 });
    symlinkSync(target, path);
    assert.throws(() => createServiceLog(path), /private regular file|ELOOP/);
    unlinkSync(path);

    linkSync(target, path);
    assert.throws(() => createServiceLog(path), /private regular file/);
    unlinkSync(path);

    const directory = join(root, "directory.log");
    mkdirSync(directory);
    assert.throws(() => createServiceLog(directory), /private regular file/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
