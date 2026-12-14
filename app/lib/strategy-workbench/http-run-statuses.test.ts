import { expect, it } from 'vitest';
import { readRemoteRunStatuses } from './http-run-statuses';

it('accepts only status summaries and forwards cancellation without revealing ledger data', async () => {
  const controller = new AbortController();
  let calls = 0;
  const request = async (url: string | URL | Request, init?: RequestInit) => {
    calls++;
    expect(url).toBe('http://127.0.0.1:3333/run-statuses');
    expect(init?.signal).toBe(controller.signal);
    return Response.json({ statuses: { a: '未开始', b: '暂停', c: '完成' } });
  };
  expect(await readRemoteRunStatuses('http://127.0.0.1:3333', controller.signal, request)).toEqual({ a: '未开始', b: '暂停', c: '完成' });
  expect(calls).toBe(1);
  for (const body of [{ statuses: { a: '失败' } }, { statuses: {}, ledger: {} }, { statuses: [] }]) {
    await expect(readRemoteRunStatuses('http://127.0.0.1:3333', undefined, async () => Response.json(body))).rejects.toThrow();
  }
  await expect(readRemoteRunStatuses('http://127.0.0.1:3333', undefined, async () => new Response('', { status: 503 }))).rejects.toThrow();
});
