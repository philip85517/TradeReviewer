import { expect, it, vi } from 'vitest';
import { createSqliteHttpClient } from './sqlite-http-client';

type Fetcher = NonNullable<Parameters<typeof createSqliteHttpClient>[0]>;

it('forwards a complete evidence token and abort signal without caching', async () => {
  const token = { instance: 'i', rule: 'r', account: '', instrument: 'US:X', version: 1 };
  const result = { status: 'ready', token, episodeId: 'e', digest: 'a'.repeat(64), executionCount: 1 };
  const fetcher = vi.fn<Fetcher>(async () => Response.json(result));
  const signal = new AbortController().signal;
  const client = createSqliteHttpClient(fetcher);
  expect(await client.getRecallEvidence({ account: '', instrument: 'US:X' }, 'e', token, signal)).toEqual(result);
  expect(fetcher.mock.calls[0][1]).toMatchObject({ cache: 'no-store', signal });
});

it('refuses a ready result signed with a different facts token', async () => {
  const token = { instance: 'i', rule: 'r', account: '', instrument: 'X', version: 1 };
  const client = createSqliteHttpClient(async () => Response.json({ status:'ready', token:{...token,version:2}, episodeId:'e', digest:'a'.repeat(64), executionCount:1 }));
  await expect(client.getRecallEvidence(token,'e',token)).rejects.toThrow('Evidence response mismatch');
});

it('forwards retry abort signal and rejects a real aborted fetch', async () => {
  const token = { instance: 'i', rule: 'r', account: '', instrument: 'X', version: 1 };
  const signal = new AbortController().signal;
  const fetcher = vi.fn<Fetcher>(async () => Response.json({retried:false}));
  await createSqliteHttpClient(fetcher).retryRecallEvidence(token,token,signal);
  expect(fetcher.mock.calls[0][1]).toMatchObject({cache:'no-store',signal});
  const controller = new AbortController(); controller.abort();
  const client = createSqliteHttpClient((input, init) => fetch(`http://127.0.0.1:1${input}`, init));
  await expect(client.retryRecallEvidence(token,token,controller.signal)).rejects.toMatchObject({name:'AbortError'});
});
