import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
const DAY = 86400000, RETAIN = 128 * 1024 ** 2;
function safePath(p) {
  let cur = path.parse(p).root;
  for (const part of p.slice(cur.length).split(path.sep).filter(Boolean)) {
    cur = path.join(cur, part);
    try { if (fs.lstatSync(cur).isSymbolicLink()) throw Error(`symlink forbidden: ${cur}`); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
}
function location(cwd) {
  if (!cwd) throw Error('cwd required');
  const real = fs.realpathSync(cwd), root = path.join(real, '.data', 'isolated-tests');
  safePath(root);
  return { real, root };
}
function nearest(p) { while (!fs.existsSync(p)) p = path.dirname(p); return p; }
function free(p) { const s = fs.statfsSync(nearest(p)); return s.bavail * s.bsize; }
function bytes(p) {
  const s = fs.lstatSync(p);
  if (!s.isDirectory() || s.isSymbolicLink()) return s.size;
  return fs.readdirSync(p).reduce((n, name) => {
    try { return n + bytes(path.join(p, name)); }
    catch (error) { if (error.code === 'ENOENT') return n; throw error; }
  }, 0);
}
function noHandles(p) {
  const r = spawnSync('lsof', ['-n', '-P', '+D', p], { encoding: 'utf8' });
  if (r.error || r.status !== 1 || r.stdout || r.stderr) throw Error('open handles or lsof check failed');
}
function readManifest(root, id) {
  safePath(root);
  const file = path.join(root, 'manifest.json');
  if (!fs.lstatSync(file).isFile()) throw Error('invalid manifest file');
  const raw = fs.readFileSync(file, 'utf8'), m = JSON.parse(raw);
  if (m.version !== 1 || m.id !== id || !Number.isSafeInteger(m.ownerPID) || m.ownerPID <= 0 || !Number.isFinite(m.createdAt) || !Number.isFinite(m.expiresAt) || m.expiresAt !== m.createdAt + DAY || typeof m.retainFailure !== 'boolean') throw Error('invalid manifest');
  return { m, raw };
}
function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } }
function summaryValue(summary) {
  if (summary === undefined) return undefined;
  let s;
  try { s = JSON.stringify(summary); } catch { s = '"[unserializable summary]"'; }
  if (s === undefined) return '[unserializable summary]';
  if (Buffer.byteLength(s) > 60 * 1024) return '[summary truncated: exceeds 60 KiB]';
  return JSON.parse(s);
}
export function createTestSession({ cwd, estimatedBytes = 512 * 1024 ** 2, minFreeBytes = 5 * 1024 ** 3, maxBytes = 2 * 1024 ** 3, retainFailure = false, retentionLimitBytes = RETAIN } = {}) {
  if ([estimatedBytes, minFreeBytes, maxBytes, retentionLimitBytes].some(x => !Number.isSafeInteger(x) || x < 0) || !Number.isSafeInteger(minFreeBytes + estimatedBytes) || estimatedBytes > maxBytes || retentionLimitBytes > RETAIN || typeof retainFailure !== 'boolean') throw Error('invalid resource budget');
  const { real, root: parent } = location(cwd);
  if (free(parent) < minFreeBytes + estimatedBytes) throw Error('insufficient free space');
  const results = path.join(real, '.scratch', 'test-resource-results');
  safePath(results); fs.mkdirSync(results, { recursive: true }); fs.accessSync(results, fs.constants.W_OK);
  fs.mkdirSync(parent, { recursive: true }); safePath(parent);
  const id = randomUUID(), root = path.join(parent, id), createdAt = Date.now();
  fs.mkdirSync(root);
  const raw = JSON.stringify({ version: 1, id, ownerPID: process.pid, createdAt, expiresAt: createdAt + DAY, retainFailure });
  const identity = fs.lstatSync(root);
  try { fs.writeFileSync(path.join(root, 'manifest.json'), raw, { flag: 'wx' }); }
  catch (error) {
    try { const current = fs.lstatSync(root); if (current.dev === identity.dev && current.ino === identity.ino && current.isDirectory()) fs.rmSync(root, { recursive: true }); } catch {}
    throw error;
  }
  let finished, pending, removed = false;
  function validate() {
    const st = fs.lstatSync(root);
    if (!st.isDirectory() || st.isSymbolicLink() || st.dev !== identity.dev || st.ino !== identity.ino) throw Error('session root replaced');
    const manifest = readManifest(root, id);
    if (manifest.raw !== raw || manifest.m.ownerPID !== process.pid) throw Error('session manifest changed');
  }
  return {
    root,
    checkBudget() { validate(); if (bytes(root) > maxBytes || free(parent) < minFreeBytes) throw Error('resource budget exceeded'); },
    async finish(options = {}) {
      if (finished) return finished;
      const { status, summary, cleanupSafe = true } = options;
      if (!['PASS', 'FAIL'].includes(status) || typeof cleanupSafe !== 'boolean') throw Error('invalid finish options');
      if (!pending) {
        validate();
        if (!cleanupSafe) throw Error('cleanup unsafe: resources still active');
        noHandles(root);
        const retained = retainFailure && status === 'FAIL' && bytes(root) <= retentionLimitBytes;
        const resultPath = path.join(results, `${id}.json`);
        const result = { id, status, retained, removed: !retained, resultPath, root };
        pending = { result, summaryData: summaryValue(summary), resultIdentity: null };
      } else if (status !== pending.result.status) {
        throw Error('finish status differs from pending result');
      }
      const { result, summaryData } = pending;
      function writeResult(final) {
        safePath(results);
        let fd;
        if (!pending.resultIdentity) {
          fd = fs.openSync(result.resultPath, 'wx');
          pending.resultIdentity = fs.fstatSync(fd);
        } else {
          const st = fs.lstatSync(result.resultPath);
          if (!st.isFile() || st.ino !== pending.resultIdentity.ino || st.dev !== pending.resultIdentity.dev) throw Error('pending result replaced');
          fd = fs.openSync(result.resultPath, 'r+');
          const opened = fs.fstatSync(fd);
          if (opened.ino !== st.ino || opened.dev !== st.dev) { fs.closeSync(fd); throw Error('pending result replaced'); }
        }
        try {
          const data = JSON.stringify({ ...result, removed: final && result.removed, summary: summaryData, ...(final ? {} : { cleanupPending: true }) });
          fs.ftruncateSync(fd, 0);
          fs.writeFileSync(fd, data);
        } finally { fs.closeSync(fd); }
      }
      let summaryError;
      try { writeResult(false); } catch (error) { summaryError = error; result.retained = false; result.removed = true; }
      if (!result.retained && !removed) {
        validate();
        if (!cleanupSafe) throw Error('cleanup unsafe: resources still active');
        noHandles(root);
        fs.rmSync(root, { recursive: true });
        removed = true;
      }
      try { writeResult(true); } catch (error) {
        const failure = summaryError || error;
        failure.resourcesRemoved = removed;
        throw failure;
      }
      finished = result; return result;
    }
  };
}
export function cleanupExpiredSessions({ cwd, apply = false, now = Date.now() } = {}) {
  if (typeof apply !== 'boolean' || !Number.isFinite(now)) throw Error('invalid cleanup options');
  const { root: parent } = location(cwd);
  if (!fs.existsSync(parent)) return [];
  const results = [];
  for (const id of fs.readdirSync(parent)) {
    const root = path.join(parent, id);
    try {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) throw Error('invalid id');
      const { m } = readManifest(root, id);
      if (alive(m.ownerPID) || m.expiresAt > now) throw Error('active or unexpired');
      noHandles(root);
      if (apply) fs.rmSync(root, { recursive: true });
      results.push({ id, eligible: true, removed: apply });
    } catch (e) { results.push({ id, eligible: false, reason: e.message }); }
  }
  return results;
}
