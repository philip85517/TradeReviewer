import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { trackTestProcess } from './test-resource-process.mjs';

test('temporary EPERM is retried until ESRCH, and stop is idempotent', async () => {
  const child = spawn(process.execPath, ['-e', ''], { detached: true, stdio: 'ignore' });
  let probes = 0;
  const tracked = trackTestProcess(child, { intervalMs: 5, termMs: 200, killMs: 200, signal: (pid, sig) => {
    if (sig !== 0) return;
    if (++probes < 3) throw Object.assign(new Error('denied'), { code: 'EPERM' });
    throw Object.assign(new Error('gone'), { code: 'ESRCH' });
  }});
  const [a, b] = await Promise.all([tracked.stop(), tracked.stop()]);
  assert.equal(a.safe, true); assert.deepEqual(a, b); assert.ok(probes >= 3); assert.ok(a.close);
});

test('persistent unknown group status remains unsafe', async () => {
  const child = spawn(process.execPath, ['-e', ''], { detached: true, stdio: 'ignore' });
  const tracked = trackTestProcess(child, { intervalMs: 5, termMs: 20, killMs: 20, signal: () => { throw Object.assign(new Error('denied'), { code: 'EPERM' }); } });
  const result = await tracked.stop();
  assert.equal(result.safe, false); assert.equal(result.probe, 'EPERM');
});

test('TERM-resistant child is killed and group disappears', async () => {
  const child = spawn(process.execPath, ['-e', "process.on('SIGTERM',()=>{}); console.log('ready'); setInterval(()=>{},1000)"], { detached: true, stdio: ['ignore','pipe','pipe'] });
  const tracked = trackTestProcess(child, { intervalMs: 10, termMs: 100, killMs: 1000 });
  await new Promise(resolve => child.stdout.once('data', resolve));
  const result = await tracked.stop();
  assert.equal(result.safe, true); assert.equal(result.exit.signal, 'SIGKILL'); assert.ok(result.close);
});

test('retired group is not signalled again', async () => {
  const child = spawn(process.execPath, ['-e', ''], { detached: true, stdio: 'ignore' });
  let calls = 0;
  const tracked = trackTestProcess(child, { signal: () => { calls++; throw Object.assign(new Error(), { code: 'ESRCH' }); } });
  await new Promise(resolve => child.once('close', resolve));
  assert.equal((await tracked.retire()).safe, true);
  const before = calls; assert.equal((await tracked.stop()).safe, true); assert.equal(calls, before);
});


test('rejects invalid or unbounded timing options before tracking', () => {
  for (const key of ['intervalMs', 'termMs', 'killMs']) {
    for (const value of [NaN, Infinity, -1, 2147483648, 0.5]) {
      assert.throws(() => trackTestProcess({ once() {} }, { [key]: value }), RangeError, `${key}: ${value}`);
    }
  }
  assert.throws(() => trackTestProcess({ once() {} }, { intervalMs: 0 }), RangeError);
});
