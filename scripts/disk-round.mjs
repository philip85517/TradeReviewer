import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cleanupExpiredSessions } from './test-resources.mjs';
import { isDiskFailure, scanDisk } from './disk-scan.mjs';

const threshold = 50_000_000_000;
const reserveTarget = 100_000_000_000;

function freeBytes(cwd) {
  const { bavail, bsize } = fs.statfsSync(cwd);
  return bavail * bsize;
}

function readState(file, dev, available) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { dev, baseline: available, last: available, starts: {} };
  }
  const state = JSON.parse(raw);
  const valid = n => Number.isSafeInteger(n) && n >= 0;
  if (state.dev !== dev || !valid(state.baseline) || !valid(state.last) ||
      !state.starts || typeof state.starts !== 'object' || Array.isArray(state.starts) ||
      !Object.values(state.starts).every(valid)) throw Error('Invalid disk baseline. Check the volume and saved record.');
  return state;
}

// One coordinator per worktree. Linked worktrees on the same volume share a GC baseline.
export function checkRound(mode, cwd, measure = freeBytes) {
  if (mode === 'scan') return scanDisk(cwd);
  if (!['begin', 'end'].includes(mode)) throw Error('Usage: disk-round.mjs begin|end|scan');
  const git = flag => execFileSync('git', ['rev-parse', '--path-format=absolute', flag], { cwd, encoding: 'utf8' }).trimEnd();
  cwd = fs.realpathSync(cwd);
  if (fs.realpathSync(git('--show-toplevel')) !== cwd) throw Error('Run from the worktree root');
  const dev = fs.statSync(cwd).dev;
  const file = path.join(git('--git-common-dir'), 'tradereview-disk-' + dev + '.json');
  const lock = file + '.lock';
  // O_EXCL also prevents two coordinators from applying cleanup concurrently.
  const fd = fs.openSync(lock, 'wx', 0o600);
  let saved = false;
  try {
    const before = measure(cwd);
    const state = readState(file, dev, before);
    const baseline = Math.max(state.baseline, before);
    const growth = baseline - before;
    const roundGrowth = mode === 'end' ? (state.starts[cwd] ?? state.last) - before : null;
    const gc = mode === 'end' && Math.max(growth, roundGrowth) > threshold;
    const result = {
      mode, time: new Date().toISOString(), dev, baseline, before,
      roundGrowth, growth, gc, threshold
    };
    if (mode === 'begin') state.starts[cwd] ??= before;
    else delete state.starts[cwd];
    if (gc || before < reserveTarget) result.scan = scanDisk(cwd);
    if (gc) {
      const managed = path.join(cwd, '.data', 'isolated-tests');
      if (fs.existsSync(managed) && fs.statSync(managed).dev !== dev) throw Error('Test resources are on a different volume');
      result.sessions = cleanupExpiredSessions({ cwd, apply: true });
    }
    result.after = gc ? measure(cwd) : before;
    result.released = result.after - before;
    result.belowTarget = result.after < reserveTarget;
    const recovered = !result.belowTarget && result.released > 0 && result.sessions?.some(s => s.removed);
    state.baseline = recovered ? result.after : baseline;
    state.last = result.after;
    result.nextBaseline = state.baseline;
    state.time = result.time;
    fs.writeFileSync(fd, JSON.stringify(state) + '\n');
    fs.fsyncSync(fd);
    fs.renameSync(lock, file);
    saved = true;
    return result;
  } finally {
    fs.closeSync(fd);
    if (!saved) fs.unlinkSync(lock);
  }
}

if (import.meta.main) {
  const [mode, ...extra] = process.argv.slice(2);
  try {
    if (extra.length) throw Error('Usage: disk-round.mjs begin|end|scan');
    console.log(JSON.stringify(checkRound(mode, process.cwd())));
  } catch (error) {
    console.error(error.message);
    if (isDiskFailure(error)) console.error(JSON.stringify(scanDisk(process.cwd())));
    process.exitCode = 1;
  }
}
