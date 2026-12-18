import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTestSession } from './test-resources.mjs';

function fixture(fn, maxBytes = 4096) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'resource-race-'));
  try {
    const session = createTestSession({ cwd, estimatedBytes: 1, minFreeBytes: 0, maxBytes });
    fn(session, cwd);
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
}
function inject(method, target, replacement, run) {
  const original = fs[method];
  fs[method] = function (p, ...args) {
    if (p === target) return replacement(original, p, ...args);
    return original.call(fs, p, ...args);
  };
  try { run(); } finally { fs[method] = original; }
}

test('a child file removed after readdir does not fail checkBudget', () => fixture(s => {
  const child = path.join(s.root, 'transient-file'); fs.writeFileSync(child, 'x');
  inject('lstatSync', child, (original, p, ...args) => {
    fs.unlinkSync(p); return original.call(fs, p, ...args);
  }, () => assert.doesNotThrow(() => s.checkBudget()));
}));

test('a child directory removed between lstat and readdir does not fail checkBudget', () => fixture(s => {
  const child = path.join(s.root, 'transient-dir'); fs.mkdirSync(child);
  inject('readdirSync', child, (original, p, ...args) => {
    fs.rmdirSync(p); return original.call(fs, p, ...args);
  }, () => assert.doesNotThrow(() => s.checkBudget()));
}));

test('non-ENOENT child errors propagate', () => fixture(s => {
  const child = path.join(s.root, 'denied'); fs.writeFileSync(child, 'x');
  const denied = Object.assign(new Error('fixture denied'), { code: 'EACCES' });
  inject('lstatSync', child, () => { throw denied; }, () => assert.throws(() => s.checkBudget(), e => e === denied));
}));

test('missing root or manifest is rejected', () => fixture(s => {
  const manifest = path.join(s.root, 'manifest.json'), movedManifest = `${manifest}.saved`;
  fs.renameSync(manifest, movedManifest);
  try { assert.throws(() => s.checkBudget()); } finally { fs.renameSync(movedManifest, manifest); }
  const movedRoot = `${s.root}.saved`; fs.renameSync(s.root, movedRoot);
  try { assert.throws(() => s.checkBudget()); } finally { fs.renameSync(movedRoot, s.root); }
}));

test('budget overrun is rejected and a symlink target is not traversed', () => fixture((s, cwd) => {
  const outside = path.join(cwd, 'outside'); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'large'), Buffer.alloc(8192));
  fs.symlinkSync(outside, path.join(s.root, 'link'));
  assert.doesNotThrow(() => s.checkBudget());
  fs.writeFileSync(path.join(s.root, 'large'), Buffer.alloc(8192));
  assert.throws(() => s.checkBudget(), /resource budget exceeded/);
}));
