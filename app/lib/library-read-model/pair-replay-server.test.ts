import { DatabaseSync } from 'node:sqlite';
import { it, expect } from 'vitest';
import { initializeSqlite } from '../../../db/sqlite';
import { SqliteStore } from '../storage/sqlite-store';
import type { TradeExecution } from '../trades/types';
import { createBusinessProjectionReadPort } from './business-projection-read-port';
import { createBusinessProjectionStore } from './business-projection-store';
import type { PairReplayAction } from './pair-replay';

async function setup(db: DatabaseSync, exit = '2021-02-22T16:00:00Z') {
  initializeSqlite(db);
  const store = new SqliteStore(db), projection = createBusinessProjectionStore(db);
  const fills: TradeExecution[] = [];
  for (const timed of [false, true]) for (const entry of [true, false]) {
    fills.push({
      id: [timed, entry].join('-'),
      source: { platform: 'tradingview', row: fills.length + 1, fileName: 'source_2026-01-01.csv',
        inputKind: 'tradingview', tradeNature: 'simulation', simulationRunId: 'r1',
        simulationRole: entry ? 'entry' : 'exit', sourceTimezone: 'Asia/Shanghai',
        ...(timed ? { simulationTradeId: '2', timePrecision: 'date-only' } : { sourceTradeId: 'a:1', timePrecision: 'date-only' }) },
      instrument: { id: 'CN-SH:600330', symbol: '600330', name: '天通股份', market: 'CN-SH', currency: 'CNY' },
      accountId: 'a', accountLabel: 'A', side: entry ? 'buy' : 'sell',
      executedAt: timed ? (entry ? '2021-02-19T01:40:00Z' : '2021-02-19T02:40:00Z')
        : (entry ? '2021-02-18T16:00:00Z' : exit),
      quantity: '100', price: entry ? '10' : '11', fee: '1',
    });
  }
  store.mergeExecutions(fills);
  // Current imports accept only date-only rows and reports on exits.
  // Exercise conservative replay of timestamped rows and untrusted evidence.
  db.exec(`UPDATE executions SET evidence_json=json_set(evidence_json,'$.source.simulationReport.net','SECRET',
    '$.source.timePrecision',CASE WHEN id LIKE 'true-%' THEN 'second' ELSE 'date-only' END)`);
  projection.publish(projection.capturePending());
  for (const day of [18, 19, 22, 23, 24]) db.prepare(`INSERT INTO daily_candles(instrument_id,date,open,high,low,close,volume,currency)
    VALUES('CN-SH:600330',?,'10','11','9','10','50','CNY')`).run('2021-02-' + day);
  const port = createBusinessProjectionReadPort(db), context = { signal: new AbortController().signal };
  const page = await port.readPracticePage({ from: '', to: '', accountId: 'all', market: 'all', search: '', pageIndex: 1, pageSize: 6, sort: 'date-desc' }, context);
  const target = { ...page.rows[0].key, snapshotVersion: page.snapshotVersion, pairId: 'a:1' };
  return (action: PairReplayAction, step: number, override: Partial<typeof target> = {}) =>
    port.readPairReplay({ ...target, ...override }, action, step, context);
}

it('returns only the market and selected pair prefix, restores a step and keeps same-day timed trades before close', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    const replay = await setup(db);
    const start = await replay('start', 0);
    expect(start.candles.map(c => c.time)).toEqual(['2021-02-18T00:00:00.000Z']);
    expect(start).toMatchObject({ executions: [], net: null, step: 0 });
    const bar = await replay('bar', 0);
    expect(bar).toMatchObject({ executions: [], step: 1 });
    expect(bar.candles.at(-1)?.knowledgeAt).toBe('2021-02-19T07:00:00.000Z');
    const entry = await replay('trade', 0);
    expect(entry).toMatchObject({ step: 2, executions: [{ id: 'false-true', executedAt: '2021-02-18T16:00:00Z', source: { timePrecision: 'date-only', marketCalendarDate: '2021-02-19' } }], net: null });
    expect(JSON.stringify(entry)).not.toMatch(/SECRET|Report|false-false|fileName/);
    const exit = await replay('trade', 2);
    expect(exit).toMatchObject({ step: 5, canTrade: false, canBar: false, net: { value: { amount: '98' } } });
    expect(exit.candles.at(-1)?.time).toBe('2021-02-23T00:00:00.000Z');
    expect(await replay('restore', 2)).toEqual(entry);
    const timed = await replay('trade', 1, { pairId: '2' });
    expect(timed).toMatchObject({ step: 2, canTrade: false, canBar: true, candles: start.candles });
    expect(timed.executions.map(e => e.id)).toEqual(['true-true', 'true-false']);
    expect((await replay('bar', 2, { pairId: '2' })).candles).toEqual(bar.candles);
  } finally { db.close(); }
});

it('rejects wrong versions, missing IDs, invalid steps, missing sessions and projection mismatches', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    const replay = await setup(db);
    for (const stale of [{ snapshotVersion: 'old' }, { practiceVersion: 'old' }, { revisionId: 'old' }])
      await expect(replay('start', 0, stale)).rejects.toMatchObject({ code: 'version-expired' });
    await expect(replay('start', 0, { pairId: 'other' })).rejects.toMatchObject({ code: 'not-found' });
    await expect(replay('restore', 6)).rejects.toMatchObject({ code: 'contract' });
    await expect(replay('trade', 5)).rejects.toMatchObject({ code: 'contract' });
    db.exec("DELETE FROM daily_candles WHERE date='2021-02-23'");
    await expect(replay('start', 0)).rejects.toMatchObject({ code: 'not-found' });
    db.exec("UPDATE library_projection_pairs SET pair_json=json_set(pair_json,'$.quantity','999')");
    await expect(replay('start', 0, { pairId: '2' })).rejects.toMatchObject({ code: 'contract' });
    expect(db.isTransaction).toBe(false);
  } finally { db.close(); }
});

it('starts before the first ever bar and reports only gaps already passed', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    const replay = await setup(db, '2021-02-23T16:00:00Z');
    db.exec("DELETE FROM daily_candles WHERE date NOT IN ('2021-02-19','2021-02-24')");
    const start = await replay('start', 0);
    expect(start).toMatchObject({ candles: [], executions: [], net: null, canBar: true, missingSessions: 0 });
    const intraday = await replay('trade', 0, { pairId: '2' });
    expect(intraday).toMatchObject({ candles: [], executions: [{ id: 'true-true' }], canBar: true });
    const first = await replay('bar', 0);
    expect(first).toMatchObject({ step: 1, executions: [], missingSessions: 0 });
    expect(first.candles.map(c => c.time.slice(0, 10))).toEqual(['2021-02-19']);
    const last = await replay('bar', first.step);
    expect(last).toMatchObject({ step: 3, net: null, canBar: false, canTrade: true, missingSessions: 2 });
    expect(last.candles.map(c => c.time.slice(0, 10))).toEqual(['2021-02-19', '2021-02-24']);
    expect(await replay('trade', last.step)).toMatchObject({ net: { value: { amount: '98' } } });
    expect(await replay('restore', 1)).toEqual(first);
    expect(await replay('start', 0)).toEqual(start);
    db.exec("DELETE FROM daily_candles WHERE date='2021-02-19'");
    await expect(replay('start', 0)).rejects.toMatchObject({ code: 'not-found' });
  } finally { db.close(); }
});
