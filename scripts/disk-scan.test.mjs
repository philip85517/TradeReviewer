import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { createTestSession } from './test-resources.mjs';
import { isDiskFailure, scanDisk } from './disk-scan.mjs';

test('scanDisk reports volume space and only dry-run session candidates', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'trade-review-disk-'));
  try {
    const session = createTestSession({ cwd, minFreeBytes: 0, estimatedBytes: 1 });
    const report = scanDisk(cwd);
    assert.equal(typeof report.freeBytes, 'number');
    assert.equal(report.sessions.some(item => item.id === path.basename(session.root) && item.removed), false);
    assert.ok(report.sessions.some(item => item.id === path.basename(session.root)));
    assert.ok(report.directories.every(item => item.entries <= 2048));
    assert.equal(fs.existsSync(session.root), true);
    await session.finish({ status: 'PASS' });
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});

test('disk failure matching is bounded to disk-related errors', () => {
  assert.equal(isDiskFailure({ code: 'ENOSPC', message: 'write failed' }), true);
  assert.equal(isDiskFailure('SQLite error SQLITE_FULL'), true);
  assert.equal(isDiskFailure('No space left on device'), true);
  assert.equal(isDiskFailure({ code: 'EDQUOT', message: 'quota exceeded' }), true);
  assert.equal(isDiskFailure('database or disk is full'), true);
  assert.equal(isDiskFailure('ordinary child failure'), false);
});

test('budget failure preserves original error and includes diagnostic without creating session', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'trade-review-disk-cli-'));
  try {
    const script = path.resolve('scripts/run-isolated-test.mjs');
    const result = spawnSync(process.execPath, [script, 'run', '--min-free-bytes', String(Number.MAX_SAFE_INTEGER - 512 * 1024 ** 2), '--', process.execPath, '-e', ''], { cwd, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /insufficient free space/);
    const diagnosticLine = result.stderr.split('\n').find(line => line.startsWith('{'));
    assert.equal(typeof JSON.parse(diagnosticLine).diskDiagnostic.freeBytes, 'number');
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});
