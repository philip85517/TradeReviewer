#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, lstatSync, realpathSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';

const exclusions = ['.scratch/', '.superpowers/', 'docs/', 'conf/database-iterations/', '.data/', 'dist/', '.next/', '.wrangler/', 'node_modules/', '.git/', 'config/', 'data/', 'logs/', 'trades/', '.env* except .env.example'];
const boundary = '不是数据库同步证明或推送授权；人工语义判断及实际部署验收不由本工具证明。';
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
env.GIT_OPTIONAL_LOCKS = '0';
function git(...args) {
  const result = spawnSync('git', args, { env, timeout: 10000, maxBuffer: 64 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`Git failed: ${args[0]} ${result.error?.message || result.stderr.toString()}`);
  return result.stdout;
}
function decode(buffer) {
  const str = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  return str;
}
function paths(buffer) { return decode(buffer).split('\0').filter(Boolean); }
function excluded(path) {
  return exclusions.slice(0, -1).some(prefix => path.startsWith(prefix)) || path.split('/').some(part => part.startsWith('.env') && part !== '.env.example');
}
function validatePath(path) {
  if (!path || path.startsWith('/') || path.split('/').some(p => !p || p === '.' || p === '..') || /[\x00-\x1f\x7f\\]/.test(path)) throw new Error(`Invalid path: ${path}`);
}
function digest(data) { return createHash('sha256').update(data).digest('hex'); }
function fileHash(root, path) {
  validatePath(path);
  let current = root;
  for (const part of path.split('/')) {
    current = join(current, part);
    let stat;
    try { stat = lstatSync(current); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    if (stat.isSymbolicLink()) throw new Error(`Symlink rejected: ${path}`);
    if (current !== join(root, path) && !stat.isDirectory()) throw new Error(`Invalid parent: ${path}`);
    if (current === join(root, path) && !stat.isFile()) throw new Error(`Non-regular file: ${path}`);
  }
  return digest(readFileSync(join(root, path)));
}
// Limit each Git response by object count and payload bytes. A large single blob
// retains the previous 64 MiB per-object limit, with room for its frame.
function baselineHashes(objects) {
  const hashes = new Map();
  for (let start = 0; start < objects.length; start += 128) {
    const group = objects.slice(start, start + 128);
    const input = group.map(object => object.id).join('\n') + '\n';
    const sizesResult = spawnSync('git', ['cat-file', '--batch-check'], { env, input, timeout: 10000, maxBuffer: 1024 * 1024 });
    if (sizesResult.error || sizesResult.status !== 0) throw new Error('Git batch size lookup failed');
    const lines = decode(sizesResult.stdout).trimEnd().split('\n');
    if (lines.length !== group.length) throw new Error('Invalid Git batch size response');
    const sized = group.map((object, index) => {
      const match = /^([0-9a-f]+) blob (\d+)$/.exec(lines[index]);
      const size = match && Number(match[2]);
      if (!match || match[1] !== object.id || !Number.isSafeInteger(size) || size > 64 * 1024 * 1024) throw new Error('Invalid or oversized Git blob');
      return { ...object, size };
    });
    let pending = [];
    let bytes = 0;
    function readBatch() {
      if (!pending.length) return;
      const result = spawnSync('git', ['cat-file', '--batch'], {
        env, input: pending.map(object => object.id).join('\n') + '\n',
        timeout: 10000, maxBuffer: 65 * 1024 * 1024,
      });
      if (result.error || result.status !== 0) throw new Error('Git batch content lookup failed');
      const data = result.stdout;
      let offset = 0;
      for (const object of pending) {
        const end = data.indexOf(10, offset);
        if (end < 0 || data.subarray(offset, end).toString('ascii') !== `${object.id} blob ${object.size}`) throw new Error('Invalid Git blob header');
        offset = end + 1;
        const blobEnd = offset + object.size;
        if (blobEnd >= data.length || data[blobEnd] !== 10) throw new Error('Truncated Git blob');
        hashes.set(object.path, digest(data.subarray(offset, blobEnd)));
        offset = blobEnd + 1;
      }
      if (offset !== data.length) throw new Error('Unexpected Git batch tail');
      pending = []; bytes = 0;
    }
    for (const object of sized) {
      if (pending.length && bytes + object.size > 8 * 1024 * 1024) readBatch();
      pending.push(object); bytes += object.size;
    }
    readBatch();
  }
  return hashes;
}
function capture(base) {
  const root = decode(git('rev-parse', '--show-toplevel')).trim();
  if (realpathSync(process.cwd()) !== realpathSync(root)) throw new Error('Run from repository root');
  const head = decode(git('rev-parse', '--verify', 'HEAD^{commit}')).trim();
  const baseCommit = decode(git('rev-parse', '--verify', `${base}^{commit}`)).trim();
  git('merge-base', '--is-ancestor', baseCommit, head);
  const trackedRaw = paths(git('ls-files', '--stage', '-z'));
  const tracked = new Set();
  for (const entry of trackedRaw) {
    const match = /^(\d+) [0-9a-f]+ \d\t([\s\S]+)$/.exec(entry);
    if (!match) throw new Error('Invalid index entry');
    const path = match[2]; validatePath(path); if (excluded(path)) continue;
    if (match[1] !== '100644' && match[1] !== '100755') throw new Error(`Unsupported tracked mode: ${path}`);
    tracked.add(path);
  }
  const untracked = paths(git('ls-files', '--others', '--exclude-standard', '-z'));
  const current = new Map();
  for (const path of [...tracked, ...untracked]) { validatePath(path); if (!excluded(path)) current.set(path, fileHash(root, path)); }
  const baseEntries = paths(git('ls-tree', '-r', '-z', baseCommit));
  const baseObjects = [];
  for (const entry of baseEntries) {
    const match = /^(\d+) (\w+) ([0-9a-f]+)\t([\s\S]+)$/.exec(entry);
    if (!match) throw new Error('Invalid tree entry');
    const path = match[4]; validatePath(path); if (excluded(path)) continue;
    if (!['100644', '100755'].includes(match[1]) || match[2] !== 'blob') throw new Error(`Unsupported base mode: ${path}`);
    baseObjects.push({ path, id: match[3] });
  }
  const baseline = baselineHashes(baseObjects);
  const all = [...new Set([...current.keys(), ...baseline.keys()])].sort();
  const changedFiles = [];
  for (const path of all) {
    const before = baseline.get(path) ?? null, after = current.get(path) ?? null;
    if (before !== after) changedFiles.push({ path, change: before === null ? 'added' : after === null ? 'deleted' : 'modified', sha256: after, review: 'unreviewed', reason: '' });
  }
  const sourceFingerprint = digest(JSON.stringify([...current].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
  return { version: 1, baseCommit, headCommit: head, sourceFingerprint, changedFiles, outOfBand: { review: 'unreviewed', reason: '' }, review: { reviewer: '', reviewedAt: '', summary: '' }, iteration: null, exclusions };
}
function stableCapture(base) {
  const first = capture(base), second = capture(base);
  if (JSON.stringify(first) !== JSON.stringify(second)) throw new Error('Source changed during capture');
  return first;
}
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const stringArray = value => Array.isArray(value) && value.every(nonempty);
function check(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) || manifest.version !== 1 || !Array.isArray(manifest.changedFiles) || !manifest.outOfBand || !manifest.review || !('iteration' in manifest)) throw new Error('Invalid manifest format or version');
  for (const field of ['baseCommit', 'headCommit', 'sourceFingerprint']) if (!nonempty(manifest[field])) throw new Error(`Invalid ${field}`);
  const validReview = item => item && typeof item === 'object' && ['unreviewed', 'no-release', 'release-required'].includes(item.review) && typeof item.reason === 'string';
  if (!validReview(manifest.outOfBand) || !['reviewer', 'reviewedAt', 'summary'].every(k => typeof manifest.review[k] === 'string')) throw new Error('Invalid review fields');
  for (const item of manifest.changedFiles) {
    if (!validReview(item) || typeof item.path !== 'string' || !['added', 'modified', 'deleted'].includes(item.change) || !(item.sha256 === null || typeof item.sha256 === 'string')) throw new Error('Invalid changed file');
    validatePath(item.path);
  }
  if (manifest.iteration !== null) {
    const i = manifest.iteration;
    if (!i || typeof i !== 'object' || !['id','title','fromVersion','toVersion','dataScope','backupRecovery'].every(k => nonempty(i[k])) || !stringArray(i.kinds) || !i.kinds.length || !i.kinds.every(k => ['schema','persisted-format','backfill','semantics'].includes(k)) || !stringArray(i.objects) || !i.objects.length || !['rehearsalEvidence','deploymentEvidence','compatibilityEvidence'].every(k => stringArray(i[k])) || !Array.isArray(i.migrationScripts)) throw new Error('Invalid iteration');
    for (const script of i.migrationScripts) {
      if (!script || !nonempty(script.path) || !/^[a-f0-9]{64}$/.test(script.sha256)) throw new Error('Invalid migration script');
      if (excluded(script.path) || fileHash(process.cwd(), script.path) !== script.sha256) throw new Error('Migration script mismatch');
    }
  }
  const current = stableCapture(manifest.baseCommit);
  const reasons = [];
  if (manifest.headCommit !== current.headCommit || manifest.baseCommit !== current.baseCommit || manifest.sourceFingerprint !== current.sourceFingerprint) reasons.push('Source or baseline is stale');
  const byPath = new Map();
  for (const item of manifest.changedFiles) { if (byPath.has(item.path)) reasons.push(`Duplicate path: ${item.path}`); byPath.set(item.path, item); }
  if (byPath.size !== current.changedFiles.length) reasons.push('Changed file coverage mismatch');
  for (const item of current.changedFiles) {
    const reviewed = byPath.get(item.path);
    if (!reviewed || reviewed.change !== item.change || reviewed.sha256 !== item.sha256) reasons.push(`Changed file mismatch: ${item.path}`);
    if (item.path.startsWith('drizzle/') || (item.path.startsWith('db/') && !/\.(?:node-)?test\./.test(item.path.split('/').at(-1)))) reasons.push(`Sensitive database source requires further review: ${item.path}`);
  }
  for (const item of [...manifest.changedFiles, manifest.outOfBand]) if (item.review !== 'no-release' || !nonempty(item.reason)) reasons.push('Review incomplete or release required');
  if (!nonempty(manifest.review.reviewer) || !nonempty(manifest.review.summary) || !nonempty(manifest.review.reviewedAt) || !Number.isFinite(Date.parse(manifest.review.reviewedAt))) reasons.push('Review attribution incomplete');
  if (manifest.iteration !== null) reasons.push('Iteration requires actual deployment acceptance');
  return { status: reasons.length ? 'BLOCKED' : 'DECLARATION_VALID', reasons, exclusions, boundary };
}
try {
  const args = process.argv.slice(2);
  let result;
  if (args.length === 3 && args[0] === 'snapshot' && args[1] === '--base' && args[2]) result = { ...stableCapture(args[2]), boundary };
  else if (args.length === 3 && args[0] === 'check' && args[1] === '--manifest' && args[2]) result = check(JSON.parse(readFileSync(resolve(args[2]), 'utf8')));
  else throw new Error('Usage: snapshot --base <ref> | check --manifest <json>');
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.status === 'BLOCKED') process.exitCode = 2;
} catch (error) {
  process.stdout.write(`${JSON.stringify({ status: 'ERROR', reasons: [error.message], boundary })}\n`);
  process.exitCode = 1;
}
