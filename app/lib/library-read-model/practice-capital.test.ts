import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { initializeSqlite, withSqliteTransaction } from '../../../db/sqlite';
import { createBusinessProjectionReadPort } from './business-projection-read-port';
import { createBusinessProjectionStore } from './business-projection-store';
import { isCapitalMutation, savePracticeCapital } from './practice-capital';

it('applies practice overrides and per-currency defaults only to their own scope, rejecting stale edits', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    initializeSqlite(db);
    const insert = db.prepare(`INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,currency,evidence_json,trade_nature,simulation_run_id)
      VALUES (?,?, 'a',?,?,'1',?,'0.5',?,?,'simulation',?)`);
    for (const [run, currency] of ['CNY','CNY','USD','HKD','USDT','UNKNOWN'].entries()) {
      const id = 'CN-SH:' + (run + 1);
      db.prepare("INSERT INTO instruments(id,symbol,name,market,currency) VALUES (?,?,?,'CN-SH',?)")
        .run(id, String(run + 1), currency, currency);
      for (const entry of [true, false]) {
        const source = { platform: 'tradingview', fileName: 'sample_20260101.csv', simulationRunId: String(run),
          simulationTradeId: '1', simulationRole: entry ? 'entry' : 'exit' };
        insert.run(id + entry, id, entry ? 'buy' : 'sell', entry ? '2021-02-19' : '2021-02-22',
          entry ? '10' : '21', currency, JSON.stringify({ source }), String(run));
      }
    }
    const worker = createBusinessProjectionStore(db), port = createBusinessProjectionReadPort(db);
    const publish = () => expect(worker.publish(worker.capturePending())).toBe('published');
    const ctx = { signal: new AbortController().signal };
    publish();
    const page = await port.readPracticePage({ from: '', to: '', accountId: 'all', market: 'all', search: '', pageIndex: 1, pageSize: 6, sort: 'date-asc' }, ctx);
    const detail = (symbol: string) => port.readPracticeDetail(page.rows.find(r => r.instrument.symbol === symbol)!.key, ctx);
    for (const symbol of ['1','2','3','4','5']) {
      expect((await detail(symbol)).financial.returnRate).toEqual({ state: 'known', value: '0.0001' });
    }
    expect((await detail('6')).capital.value.state).toBe('unknown');
    const edit = { practiceId: (await detail('1')).practice.key.practiceId, snapshotVersion: page.snapshotVersion,
      currency: 'CNY', scope: 'custom' as const, amount: '500' };
    const save = (input: Parameters<typeof savePracticeCapital>[1]) => withSqliteTransaction(db, () => savePracticeCapital(db, input));
    for (const amount of ['0','-1','1.2.3','NaN','1e3','Infinity',1]) expect(isCapitalMutation({ ...edit, amount })).toBe(false);
    expect(isCapitalMutation(edit)).toBe(true);
    expect(save({ ...edit, currency: 'USD' })).toBe(false);
    expect(save(edit)).toBe(true);
    expect(save({ ...edit, amount: '1' })).toBe(false);
    publish();
    expect(save(edit)).toBe(false);
    const custom = await detail('1');
    expect(custom.financial.returnRate).toEqual({ state: 'known', value: '0.02' });
    expect(save({ ...edit, scope: 'default', snapshotVersion: custom.snapshotVersion, amount: '200' })).toBe(true);
    publish();
    expect((await detail('1')).capital).toEqual(custom.capital);
    expect((await detail('2')).financial.returnRate).toEqual({ state: 'known', value: '0.05' });
    expect((await detail('3')).financial.returnRate).toEqual({ state: 'known', value: '0.0001' });
    expect(save({ ...edit, scope: 'inherit', snapshotVersion: (await detail('1')).snapshotVersion, amount: undefined })).toBe(true);
    publish();
    expect((await detail('1')).capital).toEqual((await detail('2')).capital);
  } finally { db.close(); }
});
