import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
const cli = resolve('scripts/database-release-check.mjs');
test('actual CLI checks reviewed source state', () => {
  const dir = mkdtempSync(join(tmpdir(), 'release-check-'));
  const git = (...args) => { const r = spawnSync('git', args, { cwd: dir }); assert.equal(r.status, 0, r.stderr.toString()); };
  const run = (...args) => { const r = spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' }); return { status: r.status, output: JSON.parse(r.stdout) }; };
  try {
    git('init'); git('config', 'user.email', 'test@example.com'); git('config', 'user.name', 'Test');
    writeFileSync(join(dir, 'old'), 'old');
    writeFileSync(join(dir, 'binary'), Buffer.from([0, 10, 255, 13, 0, 42]));
    git('add', '.'); git('commit', '-m', 'base');
    writeFileSync(join(dir, 'binary'), Buffer.from([255, 0, 10, 13]));
    writeFileSync(join(dir, '新 文件'), 'new'); rmSync(join(dir, 'old'));
    const snapshot = run('snapshot', '--base', 'HEAD'); assert.equal(snapshot.status, 0);
    const manifest = snapshot.output; assert.equal(manifest.changedFiles.length, 3);
    assert.equal(manifest.changedFiles.find(item => item.path === 'binary').sha256, 'a6f3fa4833c02e761f99418f10e496b6733318ccc74afe9edbce925ddc290f66');
    const save = () => writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
    // Keep the manifest outside the captured scope.
    mkdirSync(join(dir, 'conf', 'database-iterations'), { recursive: true });
    const path = join(dir, 'conf', 'database-iterations', 'manifest.json');
    const check = () => { writeFileSync(path, JSON.stringify(manifest)); return run('check', '--manifest', path); };
    assert.equal(check().status, 2);
    for (const item of manifest.changedFiles) { item.review = 'no-release'; item.reason = 'reviewed'; }
    manifest.outOfBand = { review: 'no-release', reason: 'reviewed' };
    manifest.review = { reviewer: 'reviewer', reviewedAt: '2026-11-26T00:00:00Z', summary: 'reviewed' };
    assert.equal(check().status, 0);
    manifest.iteration = { id:'i', title:'t', kinds:['schema'], objects:['x'], fromVersion:'1', toVersion:'2', migrationScripts:[], dataScope:'all', backupRecovery:'backup', rehearsalEvidence:['done'], deploymentEvidence:['done'], compatibilityEvidence:['done'] };
    const iterationOnly = check();
    assert.equal(iterationOnly.status, 2);
    assert.ok(iterationOnly.output.reasons.some(reason => reason.includes('actual deployment acceptance')));
    manifest.iteration = null;
    mkdirSync(join(dir, 'drizzle')); writeFileSync(join(dir, 'drizzle', 'schema.test.ts'), 'test');
    const drizzle = run('snapshot', '--base', 'HEAD').output;
    for (const item of drizzle.changedFiles) { item.review = 'no-release'; item.reason = 'reviewed'; }
    drizzle.outOfBand = { review: 'no-release', reason: 'reviewed' };
    drizzle.review = { reviewer: 'reviewer', reviewedAt: '2026-11-26T00:00:00Z', summary: 'reviewed' };
    writeFileSync(path, JSON.stringify(drizzle));
    const drizzleCheck = run('check', '--manifest', path);
    assert.equal(drizzleCheck.status, 2);
    assert.ok(drizzleCheck.output.reasons.some(reason => reason.includes('drizzle/schema.test.ts')));
    rmSync(join(dir, 'drizzle'), { recursive: true });
    const removed = manifest.changedFiles.pop(); assert.equal(check().status, 2); manifest.changedFiles.push(removed);
    writeFileSync(join(dir, '新 文件'), 'changed'); assert.equal(check().status, 2);
    mkdirSync(join(dir, 'db')); writeFileSync(join(dir, 'db', 'schema.ts'), 'schema');
    const sensitive = run('snapshot', '--base', 'HEAD').output;
    Object.assign(manifest, sensitive); for (const item of manifest.changedFiles) { item.review = 'no-release'; item.reason = 'reviewed'; }
    manifest.outOfBand = { review: 'no-release', reason: 'reviewed' }; manifest.review = { reviewer: 'r', reviewedAt: '2026-11-26T00:00:00Z', summary: 's' };
    assert.equal(check().status, 2);
    manifest.changedFiles[0].review = 'release-required';
    manifest.iteration = { id:'i', title:'t', kinds:['schema'], objects:['x'], fromVersion:'1', toVersion:'2', migrationScripts:[], dataScope:'all', backupRecovery:'backup', rehearsalEvidence:['done'], deploymentEvidence:['done'], compatibilityEvidence:['done'] };
    assert.equal(check().status, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
