import type { TradeExecution } from '../trades/types';
import type { TradeRevisionDeltaResult } from '../storage/trade-revisions';
import { expect, it } from 'vitest';
import { createEpisodeIdentityProcessor } from './episode-identity-processor';
import { buildTradeEpisodes } from '../trades/episodes';

const fill = (id: string, price = '12'): TradeExecution => ({
  id, accountId: 'a', accountLabel: 'a',
  instrument: { id: 'US:A', symbol: 'A', name: 'A', market: 'US', currency: 'USD' },
  side: 'buy', executedAt: '2025-01-02T10:00:00Z', quantity: '10', price, fee: '1',
  source: { platform: 'demo', row: 1 },
});
const delta = (upserts: TradeExecution[] = []): TradeRevisionDeltaResult => ({
  revision: { id: 'r', instrumentId: 'US:A', accountId: 'a', reason: 'test', recordedAt: '2025-01-03T00:00:00Z', changes: [] },
  upserts, removedIds: [],
});
it('uses the full engine, skips it for null selection, and resets after errors', () => {
  const process = createEpisodeIdentityProcessor();
  const rows = [fill('buy')];
  const id = buildTradeEpisodes(rows)[0].id;
  const reset = () => process({ kind: 'reset', requestId: 1, session: 's', rows });
  const update = (change: ReturnType<typeof delta>, selectedId: string | null, baseVersion: number) => process({ kind: 'update', requestId: 2, session: 's', baseVersion, nextVersion: baseVersion + 1, delta: change, selectedId });
  expect(reset().exists).toBeNull();
  expect(update(delta([{ ...rows[0], fee: '7' }]), id, 0).exists).toBe(true);
  expect(update(delta([{ ...rows[0], price: '90' }]), id, 1).exists).toBe(false);
  expect(update(delta([fill('bad', 'invalid')]), null, 2).exists).toBeNull();
  expect(update(delta(), id, 3).error).toBeDefined();
  expect(update(delta(), id, 3).error?.message).toMatch(/mismatch/i);
  reset();
  expect(update(delta(), id, 0).exists).toBe(true);
});
