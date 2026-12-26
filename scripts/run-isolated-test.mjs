#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { mkdir, open } from 'node:fs/promises';
import { writeSync } from 'node:fs';
import path from 'node:path';
import { trackTestProcess } from './test-resource-process.mjs';
import { createTestSession, cleanupExpiredSessions } from './test-resources.mjs';
import { isDiskFailure, scanDisk } from './disk-scan.mjs';

const cwd = process.cwd();
const args = process.argv.slice(2);
const mode = args.shift();
try {
  if (mode === 'cleanup') {
    if (args.some(x => x !== '--apply') || args.length > 1) throw Error('Usage: cleanup [--apply]');
    console.log(JSON.stringify(await cleanupExpiredSessions({ cwd, apply: args.includes('--apply') })));
  } else if (mode === 'run') {
    const options = { estimatedBytes: 512 * 1024 ** 2, minFreeBytes: 5 * 1024 ** 3, maxBytes: 2 * 1024 ** 3, retainFailure: false };
    let timeoutMs = 0;
    while (args.length && args[0] !== '--') {
      const flag = args.shift();
      if (flag === '--retain-failure') { options.retainFailure = true; continue; }
      const keys = { '--estimated-bytes': 'estimatedBytes', '--min-free-bytes': 'minFreeBytes', '--max-bytes': 'maxBytes', '--timeout-ms': 'timeoutMs' };
      if (!keys[flag] || !args.length || !/^\d+$/.test(args[0])) throw Error(`Invalid option: ${flag}`);
      const n = Number(args.shift());
      if (!Number.isSafeInteger(n)) throw Error(`Invalid value: ${flag}`);
      if (flag === '--timeout-ms') { if (n > 2147483647) throw Error('Invalid value: --timeout-ms'); timeoutMs = n; } else options[keys[flag]] = n;
    }
    if (args.shift() !== '--' || !args.length) throw Error('Usage: run [options] -- command args...');
    const session = createTestSession({ cwd, ...options });
    let diskFailure = false;
    let child, log, reason, code = 1, cleanupSafe = true, logBytes = 0, truncated = false, tracked, shutdown, processResult, result, finishResult, logWriteFailed = false, outputTail = Buffer.alloc(0);
    const limit = 8 * 1024 * 1024;
    let notifyStop;
    const stopRequested = new Promise(resolve => { notifyStop = resolve; });
    const stop = why => { if (!reason) reason = why; if (tracked) { shutdown ||= tracked.stop(); notifyStop(shutdown.then(() => ({ stopped: true }))); } };
    const onInt = () => stop('SIGINT');
    const onTerm = () => stop('SIGTERM');
    process.on('SIGINT', onInt); process.on('SIGTERM', onTerm);
    let interval, timer;
    try {
      await mkdir(path.join(session.root, 'logs'), { recursive: true });
      log = await open(path.join(session.root, 'logs', 'command.log'), 'w');
      if (reason) throw Error(reason);
      child = spawn(args[0], args.slice(1), { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, TRADEREVIEW_TEST_RESOURCE_ROOT: session.root, TRADEREVIEW_DB_PATH: path.join(session.root, 'test.sqlite'), TRADEREVIEW_DB_ROLE: 'test', WRANGLER_LOG_PATH: path.join(session.root, 'logs', 'wrangler.log') } });
      tracked = trackTestProcess(child);
      if (reason) stop(reason);
      const write = chunk => {
        // Remember early disk errors even if subsequent logs push them out of the retained tail.
        diskFailure ||= isDiskFailure(outputTail.subarray(-64).toString() + chunk.toString());
        outputTail = Buffer.concat([outputTail, chunk]).subarray(-4096);
        if (logWriteFailed) return;
        try {
        const remaining = limit - logBytes;
        if (remaining > 0) { const part = chunk.subarray(0, remaining); logBytes += part.length; writeSync(log.fd, part); }
        if (chunk.length > remaining && !truncated) { truncated = true; writeSync(log.fd, Buffer.from('\n[output truncated]\n')); }
        } catch (error) { diskFailure ||= isDiskFailure(error); logWriteFailed = true; stop('log write failed'); }
      };
      child.stdout.on('data', write); child.stderr.on('data', write);
      child.stdout.on('error', () => stop('log stream failed')); child.stderr.on('error', () => stop('log stream failed'));
      interval = setInterval(() => { try { session.checkBudget(); } catch { stop('budget exceeded'); } }, 1000);
      if (timeoutMs) timer = setTimeout(() => stop('timeout'), timeoutMs);
      result = await Promise.race([new Promise(resolve => { child.once('error', error => resolve({ error })); child.once('exit', (exit, signal) => resolve({ exit, signal })); }), stopRequested]);
      if (result.error) reason ||= `spawn failed (${result.error.code || 'error'})`;
      else if (result.exit !== 0 || result.signal) reason ||= `child failed (${result.exit ?? result.signal})`;
      code = reason ? 1 : 0;
    } catch (error) {
      reason ||= error.message;
      diskFailure ||= isDiskFailure(error);
    }
    finally {
      clearInterval(interval); clearTimeout(timer);
      if (tracked) {
        try { processResult = await (shutdown || tracked.stop()); cleanupSafe = processResult.safe; }
        catch (error) { cleanupSafe = false; processResult = { safe: false, error: String(error.message).slice(0, 160) }; }
      }
      if (log) await log.close().catch(error => { diskFailure ||= isDiskFailure(error); cleanupSafe = false; });
      try { finishResult = await session.finish({ status: code === 0 && cleanupSafe ? 'PASS' : 'FAIL', summary: JSON.stringify({ reason: reason || 'completed', exit: result?.exit, signal: result?.signal, spawnError: result?.error?.code, process: processResult, outputTail: code === 0 ? undefined : outputTail.toString('utf8') }), cleanupSafe }); }
      catch (error) { diskFailure ||= isDiskFailure(error); finishResult = { root: session.root, removed: error.resourcesRemoved === true, cleanupError: String(error.message).slice(0, 256) }; code = 1; }
      process.off('SIGINT', onInt); process.off('SIGTERM', onTerm);
    }
    const diskDiagnostic = (code !== 0 || !cleanupSafe) && (diskFailure || isDiskFailure(reason) || isDiskFailure(result?.error))
      ? scanDisk(cwd) : undefined;
    console.log(JSON.stringify({ status: code === 0 && cleanupSafe ? 'PASS' : 'FAIL', reason: reason || undefined, exit: result?.exit, signal: result?.signal, spawnError: result?.error?.code, cleanupSafe, process: processResult, resources: finishResult, diskDiagnostic }));
    if (!cleanupSafe) code = 1;
    process.exitCode = code;
  } else throw Error('Usage: run-isolated-test.mjs run|cleanup');
} catch (error) {
  if (mode === 'run' && isDiskFailure(error)) {
    console.error(JSON.stringify({ diskDiagnostic: scanDisk(cwd) }));
  }
  console.error(error.message);
  process.exitCode = 1;
}
