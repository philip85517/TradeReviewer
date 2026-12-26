import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

function git(...args) {
  return execFileSync('git', ['--no-optional-locks', ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}

function projectRoot() {
  const root = fs.realpathSync(process.cwd());
  if (root !== path.resolve(import.meta.dirname, '../../../..') ||
      root !== fs.realpathSync(git('rev-parse', '--show-toplevel'))) {
    throw Error('Run from the TradeReview worktree containing this skill');
  }
  // A linked worktree can have any directory name. Verify the repository files.
  const markers = ['package.json', 'conf/DATABASE-POLICY.md', 'scripts/disk-scan.mjs',
    'scripts/disk-round.mjs', 'scripts/test-resources.mjs'];
  git('ls-files', '--error-unmatch', '--', ...markers);
  if (markers.some(file => fs.realpathSync(file) !== path.join(root, file)) ||
      JSON.parse(fs.readFileSync('package.json', 'utf8')).name !== 'trade-reviewer') {
    throw Error('TradeReview project markers are invalid');
  }
  return root;
}

function sizes(dev) {
  const targets = ['.data', '.scratch'].map(relative => {
    try {
      const stat = fs.lstatSync(relative);
      if (stat.isSymbolicLink()) return { path: relative, status: 'skipped', reason: 'symlink' };
      if (!stat.isDirectory()) return { path: relative, status: 'error', reason: 'not a directory' };
      if (stat.dev !== dev) return { path: relative, status: 'skipped', reason: 'different volume' };
      return { path: relative, status: 'ready' };
    } catch (error) {
      return { path: relative, status: error.code === 'ENOENT' ? 'missing' : 'error', reason: error.message };
    }
  });
  const ready = targets.filter(item => item.status === 'ready').map(item => item.path);
  const errors = [], entries = [];
  // Without an operand du would scan the entire repository.
  if (ready.length) {
    const result = spawnSync('du', ['-k', '-P', '-x', '-d', '1', ...ready], {
      encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
    });
    if (result.error) errors.push(result.error.message);
    if (result.stderr?.trim()) errors.push(result.stderr.trim());
    if (result.status !== 0) errors.push(`du exited with status ${result.status}`);
    for (const line of (result.stdout || '').split('\n').filter(Boolean)) {
      const match = /^(\d+)\s+(\.data|\.scratch)(?:\/([^/]+))?$/.exec(line);
      if (!match || !ready.includes(match[2]) || ['.', '..'].includes(match[3])) {
        errors.push('Unexpected du output');
        continue;
      }
      const [, kib, parent, child] = match;
      const bytes = Number(kib) * 1024;
      if (!child) {
        targets.find(item => item.path === parent).bytes = bytes;
        continue;
      }
      const relative = path.join(parent, child);
      try {
        const stat = fs.lstatSync(relative);
        if (stat.isDirectory() && stat.dev === dev) entries.push({ path: relative, bytes });
      } catch (error) {
        errors.push(error.message);
      }
    }
  }
  entries.sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));
  const complete = !errors.length && targets.every(item => Number.isSafeInteger(item.bytes));
  return { complete, targets, top10: entries.slice(0, 10), errors };
}

try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== '--sizes')) throw Error('Only --sizes is supported');
  const cwd = projectRoot();
  const dev = fs.statSync(cwd).dev;
  const branch = git('branch', '--show-current') || null;
  const HEAD = git('rev-parse', 'HEAD');
  const { scanDisk } = await import('../../../../scripts/disk-scan.mjs');
  const time = new Date().toISOString();
  const report = { time, dev, branch, HEAD, ...scanDisk(cwd) };
  if (args.length) report.sizes = sizes(dev);
  console.log(JSON.stringify(report));
} catch (error) {
  console.error(JSON.stringify({ error: error.message }));
  process.exitCode = 2;
}
