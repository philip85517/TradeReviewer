import { it, expect, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { initializeSqlite } from '../../../db/sqlite';
import { createBusinessProjectionReadPort } from './business-projection-read-port';
it('reads the initialized empty projection', async () => {
  const db = new DatabaseSync(':memory:'); initializeSqlite(db);
  const result = await createBusinessProjectionReadPort(db).readOptions({ mode: 'simulation', from: '', to: '' }, { signal: new AbortController().signal });
  expect(result.accounts).toEqual([]); db.close();
});

it('matches the old four reads after actual store and projection writes and handles invalidation', async () => {
  const { SqliteStore } = await import('../storage/sqlite-store');
  const { createBusinessProjectionStore } = await import('./business-projection-store');
  const { createBusinessReadPort } = await import('./business-read-port');
  const db = new DatabaseSync(':memory:'); initializeSqlite(db);
  const store = new SqliteStore(db), projection = createBusinessProjectionStore(db), actual = createBusinessProjectionReadPort(db), reference = createBusinessReadPort(db);
  const ctx = { signal: new AbortController().signal };
  const executions = [];
  for (const [run, account, label] of [['r1', 'b', 'B%'], ['r2', 'a', 'A_'], ['r3', 'a', 'Last'], ['r4', 'c', 'C']]) for (let n = 0; n < 8; n++) for (const role of ['entry', 'exit'] as const) executions.push({ id: `${run}-${n}-${role}`, instrument: { id: 'CN-SH:1', symbol: '1', name: 'name', market: 'CN-SH', currency: 'CNY' }, accountId: account, accountLabel: label, source: { platform: 'tradingview', inputKind: 'tradingview' as const, tradeNature: 'simulation' as const, simulationRunId: run, simulationTradeId: String(n), simulationRole: role, timePrecision: 'date-only' as const, sourceTimezone: 'Asia/Shanghai', row: n, fileName: 'source_2026-01-01.csv' }, side: role === 'entry' ? 'buy' as const : 'sell' as const, executedAt: role === 'entry' ? '2020-01-01T00:00:00Z' : '2020-01-02T00:00:00Z', quantity: '2', price: role === 'entry' ? '10' : '15', fee: '1' });
  db.prepare('UPDATE library_projection_head SET initial_complete=0').run();
  await expect(actual.readOptions({ mode: 'simulation', from: '', to: '' }, ctx)).rejects.toMatchObject({ reason: 'initializing' });
  store.mergeExecutions(executions);
  await expect(actual.readOptions({ mode: 'simulation', from: '', to: '' }, ctx)).rejects.toMatchObject({ reason: 'initializing' });
  expect(projection.publish(projection.capturePending())).toBe('published');
  const normalize = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (k, x) => k === 'snapshotVersion' ? 'TOKEN' : x));
  const options = { mode: 'simulation' as const, from: '', to: '' };
  expect(normalize(await actual.readOptions(options, ctx))).toEqual(normalize(await reference.readOptions(options, ctx)));
  const query = { from: '', to: '', market: 'all', accountId: 'all', search: '', sort: 'date-desc' as const, pageIndex: 1, pageSize: 6 as const };
  for (const search of ['', '%', '_', 'Last']) {
    const q = { ...query, search }; expect(normalize(await actual.readPracticePage(q, ctx))).toEqual(normalize(await reference.readPracticePage(q, ctx)));
  }
  const statements: string[] = []; const prepare = vi.spyOn(db, 'prepare').mockImplementation((sql) => { statements.push(sql); return originalPrepare(sql); });
  const originalPrepare = Object.getPrototypeOf(db).prepare.bind(db);
  const page = await actual.readPracticePage(query, ctx);
  for (const row of page.rows) {
    const legacy = await reference.readPracticeDetail(row.key, ctx);
    expect(normalize(await actual.readPracticeDetail(row.key, ctx))).toEqual(normalize({ ...legacy, actions: legacy.actions.filter(a => a.id !== 'replay') }));
    expect(normalize(await actual.readPairPage(row.key, { pageIndex: 99, pageSize: 6 }, ctx))).toEqual(normalize(await reference.readPairPage(row.key, { pageIndex: 99, pageSize: 6 }, ctx)));
  }
  expect(statements.every(sql => !/\b(?:executions|instruments|import_batches)\b/i.test(sql))).toBe(true);
  expect(statements.filter(sql => /SELECT pair_json/.test(sql)).every(sql => /LIMIT 6 OFFSET/.test(sql))).toBe(true); prepare.mockRestore();
  await expect(actual.readPracticePage(query, { ...ctx, snapshotVersion: 'old' })).rejects.toMatchObject({ code: 'version-expired' });
  await expect(actual.readPracticeDetail({ practiceId: 'missing' }, ctx)).rejects.toMatchObject({ code: 'not-found' });
  await expect(actual.readPracticeDetail({ ...page.rows[0].key, revisionId: 'old' }, ctx)).rejects.toMatchObject({ code: 'version-expired' });
  const abort = new AbortController(); abort.abort(); await expect(actual.readOptions(options, { signal: abort.signal })).rejects.toThrow(); expect(db.isTransaction).toBe(false);
  const before = store.getExecutions()[0]; store.reviseTrades({ id: 'change', instrumentId: before.instrument.id, accountId: before.accountId, reason: 'fee', changes: [{ before, after: { ...before, fee: '2' } }] });
  await expect(actual.readOptions(options, ctx)).rejects.toMatchObject({ reason: 'updating' }); projection.recordFailure('error'); await expect(actual.readOptions(options, ctx)).rejects.toMatchObject({ reason: 'failed' });
  projection.publish(projection.capturePending()); expect((await actual.readOptions(options, ctx)).snapshotVersion).not.toBe(page.snapshotVersion);
  const exit = store.getExecutions().find(e => e.source.simulationRole === 'exit')!; store.reviseTrades({ id: 'remove-exit', instrumentId: exit.instrument.id, accountId: exit.accountId, reason: 'remove', changes: [{ before: exit, after: null }] }); projection.publish(projection.capturePending());
  const after = await actual.readPracticePage(query, ctx); expect(after.unknownCount).toBe(1); expect(normalize(after)).toEqual(normalize(await createBusinessReadPort(db).readPracticePage(query, ctx)));
  const unknownRow = after.rows.find(r => r.net.state === 'unknown')!; const incomplete = await actual.readPracticeDetail(unknownRow.key, ctx);
  expect(incomplete.actions.find(a => a.id === 'replay')).toMatchObject({ available: false, reason: '没有完整成交配对' });
  const previous = await createBusinessReadPort(db).readPracticeDetail(unknownRow.key, ctx);
  expect(normalize(incomplete)).toEqual(normalize({ ...previous, actions: previous.actions.map(a => a.id === 'replay' ? { ...a, reasonCode: 'unsupported', reason: '没有完整成交配对' } : a) }));
  db.close();
});

it('rejects a NULL account and leaves no read transaction open', async () => {
  const db = new DatabaseSync(':memory:');
  initializeSqlite(db);
  db.exec(`INSERT INTO instruments(id,symbol,name,market,currency) VALUES ('CN-SH:1','1','name','CN-SH','CNY');
    INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,currency,evidence_json,trade_nature,simulation_run_id)
    VALUES ('null-account','CN-SH:1',NULL,'buy','2020-01-01','1','10','0','CNY','{"source":{"platform":"tradingview","simulationRunId":"run","simulationTradeId":"1","simulationRole":"entry","fileName":"source_2026-01-01.csv"}}','simulation','run');`);
  const { createBusinessProjectionStore } = await import('./business-projection-store');
  const projection = createBusinessProjectionStore(db);
  projection.publish(projection.capturePending());
  const port = createBusinessProjectionReadPort(db);
  await expect(port.readOptions({ mode: 'simulation', from: '', to: '' }, { signal: new AbortController().signal })).rejects.toMatchObject({ code: 'contract' });
  expect(db.isTransaction).toBe(false);
  db.close();
});
