import { describe, expect, it } from 'vitest';
import { createMockRepository, tradingDays } from './repository';

const serialLock = <T>(fn: () => Promise<T>) => fn();

describe('mock observation repository', () => {
  it('projects the start and a completed day without exposing later data on lookback', async () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
    const repo = createMockRepository(storage, serialLock);
    const start = await repo.get();
    expect(start.state.view).toBe(0);
    expect(start.holdings).toHaveLength(0);
    expect(start.bars.every(bar => bar.day <= start.day)).toBe(true);
    const next = await repo.advance(start.state.revision);
    expect(next.state.market).toBe(1);
    expect(next.fills).toHaveLength(1);
    expect(next.bars.at(-1)?.day).toBe(next.day);
    const past = await repo.lookback(0, next.state.revision);
    expect(past.state.market).toBe(1);
    expect(past.state.seenSources[0].through).toBe(1);
    expect(past.fills).toHaveLength(0);
    expect(past.bars.at(-1)?.day).toBe(past.day);
    expect((await createMockRepository(storage, serialLock).get()).state.view).toBe(0);
  });
});

it('rejects stale writes and retries a failed day without duplicating its fill', async () => {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
  const repo = createMockRepository(storage, serialLock);
  const start = await repo.get();
  repo.failNextAdvance();
  await expect(repo.advance(start.state.revision)).rejects.toThrow('模拟');
  expect((await repo.get()).state.market).toBe(0);
  const done = await repo.advance(start.state.revision);
  await expect(repo.advance(start.state.revision)).rejects.toThrow('版本冲突');
  expect(done.fills).toHaveLength(1);
});

it('persists the initial paused sample and refuses to advance beyond the end', async () => {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
  const repo = createMockRepository(storage, serialLock);
  const start = await repo.get();
  await repo.save(start.state.revision);
  expect(data.size).toBe(1);
  const one = await repo.advance(start.state.revision + 1);
  let last = one;
  for (let i = 2; i < tradingDays.length; i++) last = await repo.advance(last.state.revision);
  await expect(repo.advance(last.state.revision)).rejects.toThrow('末尾');
});

it('retains seen provenance after lookback and serializes concurrent writers', async () => {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
  let pending = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => { const result = pending.then(fn); pending = result.then(() => {}, () => {}); return result; };
  const a = createMockRepository(storage, serial);
  const b = createMockRepository(storage, serial);
  const [one, other] = await Promise.allSettled([a.advance(0), b.advance(0)]);
  expect([one.status, other.status].sort()).toEqual(['fulfilled', 'rejected']);
  const advanced = await a.get();
  expect(advanced.state.seenSources[0]).toMatchObject({ action: 'advance', experimentId: 'demo-ema20', through: 1 });
  await a.lookback(0, advanced.state.revision);
  expect((await b.get()).state.seenSources[0].through).toBe(1);
});

it('persists mode-specific chart ranges independently of the replay cursor', async () => {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
  const repo = createMockRepository(storage, serialLock);
  await repo.saveViewport('candle', { from: -2, to: 12 });
  await repo.saveViewport('value', { from: 0, to: 8 });
  expect(await createMockRepository(storage, serialLock).getViewports()).toEqual({ candle: { from: -2, to: 12 }, value: { from: 0, to: 8 } });
  expect((await repo.get()).state.market).toBe(0);
});

it('does not commit an advance cancelled while waiting for the serial lock', async () => {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const serial = async <T>(fn: () => Promise<T>) => { await gate; return fn(); };
  const repo = createMockRepository(storage, serial);
  const controller = new AbortController();
  const pending = repo.advance(0, controller.signal);
  controller.abort(); release();
  await expect(pending).rejects.toThrow('已暂停');
  expect((await repo.get()).state.market).toBe(0);
});

it('records reveal and advance provenance separately', async () => {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
  const repo = createMockRepository(storage, serialLock);
  const first = await repo.advance(0);
  const next = await repo.advance(first.state.revision, undefined, 'reveal');
  expect(next.state.seenSources).toEqual([{ action: 'advance', experimentId: 'demo-ema20', through: 1 }, { action: 'reveal', experimentId: 'demo-ema20', through: 2 }]);
});

it('restores the selected chart mode and inspection tab without changing cutoffs', async () => {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
  const repo = createMockRepository(storage, serialLock);
  await repo.saveSelection({ mode: 'candle', tab: '调仓记录' });
  expect(await createMockRepository(storage, serialLock).getSelection()).toEqual({ mode: 'candle', tab: '调仓记录' });
  expect((await repo.get()).state.view).toBe(0);
});
