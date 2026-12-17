import type { TradeExecution } from '../trades/types';
import type { TradeRevisionDeltaResult } from '../storage/trade-revisions';
import { expect, it } from 'vitest';
import { createEpisodeIdentityVerifier } from './episode-identity-verifier';
import type { EpisodeIdentityRequest } from './episode-identity-protocol';

abstract class TestWorker extends EventTarget implements Worker {
  onmessage = null;
  onmessageerror = null;
  onerror = null;
  abstract postMessage(request: EpisodeIdentityRequest): void;
  abstract terminate(): void;
}

it('rejects a response with the wrong session', async () => {
  class FakeWorker extends TestWorker {
    postMessage(request: EpisodeIdentityRequest) { queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: { requestId: request.requestId, session: 'wrong', version: 0, exists: null } }))); }
    terminate() {}
  }
  const verifier = createEpisodeIdentityVerifier({ workerFactory: () => new FakeWorker() });
  await expect(verifier.prepare([])).rejects.toThrow();
});
it('serializes updates and resets when the baseline reference changes', async () => {
  const requests: EpisodeIdentityRequest[] = [];
  class FakeWorker extends TestWorker {
    postMessage(request: EpisodeIdentityRequest) { requests.push(request); queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: { requestId: request.requestId, session: request.session, version: request.kind === 'reset' ? 0 : request.nextVersion, exists: request.kind === 'reset' || request.selectedId === null ? null : true } }))); }
    terminate() {}
  }
  const verifier = createEpisodeIdentityVerifier({ workerFactory: () => new FakeWorker() });
  const a: TradeExecution[] = [], b: TradeExecution[] = [], c: TradeExecution[] = [], replacement: TradeExecution[] = [];
  const delta: TradeRevisionDeltaResult = {
    revision: { id: 'r', instrumentId: 'US:A', accountId: 'a', reason: 'test', recordedAt: '2025-01-03T00:00:00Z', changes: [] },
    upserts: [], removedIds: [],
  };
  await verifier.prepare(a);
  await Promise.all([verifier.verify({ before: a, after: b, delta, selectedId: 'x' }), verifier.verify({ before: b, after: c, delta, selectedId: null })]);
  await verifier.verify({ before: replacement, after: c, delta, selectedId: null });
  expect(requests.map(r => r.kind)).toEqual(['reset', 'update', 'update', 'reset', 'update']);
  expect(requests.filter(r => r.kind === 'update').map(r => r.baseVersion)).toEqual([0, 1, 0]);
  verifier.dispose();
});
it('times out and rejects work after disposal', async () => {
  class SilentWorker extends TestWorker { postMessage() {} terminate() {} }
  const verifier = createEpisodeIdentityVerifier({ workerFactory: () => new SilentWorker(), timeoutMs: 5 });
  await expect(verifier.prepare([])).rejects.toThrow('timed out');
  verifier.dispose();
  await expect(verifier.prepare([])).rejects.toThrow('disposed');
});
it('ignores late errors from a terminated worker after recovery', async () => {
  const workers: FakeWorker[] = [];
  class FakeWorker extends TestWorker {
    postMessage(request: EpisodeIdentityRequest) { if (workers.length === 1) throw new Error('clone'); setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: { requestId: request.requestId, session: request.session, version: 0, exists: null } })), 20); }
    terminate() {}
  }
  const verifier = createEpisodeIdentityVerifier({ workerFactory: () => { const w = new FakeWorker(); workers.push(w); return w; } });
  await expect(verifier.prepare([])).rejects.toThrow('clone');
  const recovery = verifier.prepare([]);
  await Promise.resolve(); await Promise.resolve();
  workers[0].dispatchEvent(new Event('error'));
  await expect(recovery).resolves.toBeUndefined();
  verifier.dispose();
});
it.each(['requestId', 'version'])('rejects mismatched %s', async (field) => {
  class BadWorker extends TestWorker {
    postMessage(request: EpisodeIdentityRequest) { queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: { requestId: request.requestId + (field === 'requestId' ? 1 : 0), session: request.session, version: field === 'version' ? 1 : 0, exists: null } }))); }
    terminate() {}
  }
  const verifier = createEpisodeIdentityVerifier({ workerFactory: () => new BadWorker() });
  await expect(verifier.prepare([])).rejects.toThrow('protocol mismatch');
});
it('rejects pending and queued requests on disposal', async () => {
  class SilentWorker extends TestWorker { postMessage() {} terminate() {} }
  const verifier = createEpisodeIdentityVerifier({ workerFactory: () => new SilentWorker() });
  const first = verifier.prepare([]);
  const second = verifier.prepare([]);
  await Promise.resolve();
  verifier.dispose();
  await expect(first).rejects.toThrow('disposed');
  await expect(second).rejects.toThrow('disposed');
});
it.each(['error', 'messageerror'])('recovers with a fresh worker after %s', async (eventType) => {
  let count = 0;
  class WorkerStub extends TestWorker {
    postMessage(request: EpisodeIdentityRequest) { if (count === 1) queueMicrotask(() => this.dispatchEvent(new Event(eventType))); else queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: { requestId: request.requestId, session: request.session, version: 0, exists: null } }))); }
    terminate() {}
  }
  const verifier = createEpisodeIdentityVerifier({ workerFactory: () => { count++; return new WorkerStub(); } });
  await expect(verifier.prepare([])).rejects.toThrow();
  await expect(verifier.prepare([])).resolves.toBeUndefined();
  expect(count).toBe(2);
  verifier.dispose();
});
