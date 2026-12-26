import fs from 'node:fs';
import path from 'node:path';
import { cleanupExpiredSessions } from './test-resources.mjs';

function boundedBytes(target, maxEntries = 2048) {
  let entries = 0;
  let total = 0;
  let truncated = false;
  const errors = [];
  const visit = current => {
    if (entries >= maxEntries) { truncated = true; return; }
    entries += 1;
    let stat;
    try { stat = fs.lstatSync(current); }
    catch (error) {
      if (error.code !== 'ENOENT' && errors.length < 8) errors.push({ path: current, error: String(error.message).slice(0, 160) });
      return;
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) { total += stat.size; return; }
    let names;
    try { names = fs.readdirSync(current); }
    catch (error) {
      if (error.code !== 'ENOENT' && errors.length < 8) errors.push({ path: current, error: String(error.message).slice(0, 160) });
      return;
    }
    for (const name of names) {
      if (entries >= maxEntries) { truncated = true; break; }
      visit(path.join(current, name));
    }
  };
  visit(target);
  return { bytes: total, entries, truncated, errors };
}

function scanDirectory(cwd, relative) {
  const target = path.join(cwd, relative);
  try {
    // lstat on the leaf alone would still follow a redirected .data or .scratch.
    if (fs.lstatSync(path.dirname(target)).isSymbolicLink()) {
      return { path: relative, error: 'symlink parent skipped' };
    }
    return { path: relative, ...boundedBytes(target) };
  } catch (error) {
    if (error.code === 'ENOENT') return { path: relative, missing: true };
    return { path: relative, error: String(error.message).slice(0, 160) };
  }
}

/** Return a bounded, read-only disk diagnostic suitable for JSON output. */
export function scanDisk(cwd = process.cwd()) {
  const root = path.resolve(cwd);
  const report = { cwd: root, freeBytes: null, sessions: [], directories: [] };
  try {
    const stat = fs.statfsSync(root);
    report.freeBytes = stat.bavail * stat.bsize;
  } catch (error) {
    report.freeBytesError = String(error.message).slice(0, 160);
  }
  try {
    report.sessions = cleanupExpiredSessions({ cwd: root, apply: false });
  } catch (error) {
    report.sessionsError = String(error.message).slice(0, 160);
  }
  // These are the only bounded, project-owned locations relevant to isolation.
  for (const relative of ['.data/isolated-tests', '.scratch/test-resource-results']) {
    report.directories.push(scanDirectory(root, relative));
  }
  return report;
}

export function isDiskFailure(errorOrText) {
  const text = typeof errorOrText === 'string'
    ? errorOrText
    : `${errorOrText?.code || ''} ${errorOrText?.message || ''}`;
  return /ENOSPC|EDQUOT|SQLITE_FULL|no space left|database or disk is full|insufficient free space|budget exceeded|disk quota exceeded/i.test(text);
}
