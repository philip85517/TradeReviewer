import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkRound } from './disk-round.mjs';
import { createTestSession } from './test-resources.mjs';

function fixture(t) {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'disk-round-')));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd });
  const run = (mode, ...samples) => checkRound(mode, cwd, () => {
    assert.ok(samples.length);
    return samples.shift();
  });
  return { cwd, run };
}

test('net growth accumulates across rounds, strictly above 50 GB runs bounded GC and remeasures', t => {
  const { cwd, run } = fixture(t);
  const GB = 1e9;
  const owned = createTestSession({ cwd, estimatedBytes: 1, minFreeBytes: 0 });
  const manifest = path.join(owned.root, 'manifest.json');
  const createdAt = Date.now() - 2 * 86400000;
  fs.writeFileSync(manifest, JSON.stringify({ ...JSON.parse(fs.readFileSync(manifest)),
    ownerPID: 2147483647, createdAt, expiresAt: createdAt + 86400000 }));
  const active = createTestSession({ cwd, estimatedBytes: 1, minFreeBytes: 0 });
  const unrelated = path.join(cwd, '.data', 'tradereview-test.sqlite');
  fs.writeFileSync(unrelated, 'protected');
  run('begin', 160 * GB);
  assert.equal(run('end', 135 * GB).gc, false);
  run('begin', 135 * GB);
  const edge = run('end', 110 * GB);
  assert.equal(edge.roundGrowth, 25 * GB);
  assert.equal(edge.growth, 50 * GB);
  assert.equal(edge.gc, false);
  assert.ok(fs.existsSync(owned.root));
  run('begin', 110 * GB);
  const result = run('end', 110 * GB - 1, 111 * GB);
  assert.equal(result.gc, true);
  assert.equal(result.released, GB + 1);
  assert.ok(!fs.existsSync(owned.root));
  assert.ok(fs.existsSync(active.root));
  assert.equal(fs.readFileSync(unrelated, 'utf8'), 'protected');
  assert.equal(run('begin', 111 * GB).growth, 0);
});

test('low space scans immediately, unsuccessful GC keeps baseline, malformed state blocks cleanup', t => {
  const { cwd, run } = fixture(t);
  run('begin', 120e9);
  const low = run('end', 90e9);
  assert.ok(low.scan);
  assert.equal(low.gc, false);
  const empty = run('end', 60e9, 60e9);
  assert.equal(empty.gc, true);
  assert.equal(empty.nextBaseline, 120e9);
  const state = path.join(cwd, '.git', 'tradereview-disk-' + fs.statSync(cwd).dev + '.json');
  fs.writeFileSync(state, '{}');
  assert.throws(() => run('end', 60e9), /Invalid disk baseline/);
  assert.equal(fs.existsSync(state + '.lock'), false);
  assert.ok(checkRound('scan', cwd).freeBytes >= 0);
});
