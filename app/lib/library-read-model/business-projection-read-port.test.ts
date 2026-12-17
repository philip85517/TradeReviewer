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

it('atomically expires v33 date-only scopes and republishes their history and paged pairs once', async () => {
  const { SQLITE_MIGRATIONS } = await import('../../../db/sqlite-schema');
  const { createBusinessProjectionStore } = await import('./business-projection-store');
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL)');
    for (const m of SQLITE_MIGRATIONS.filter(m => m.version <= 33)) {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations VALUES (?,?,?)').run(m.version, m.name, m.checksum);
    }
    db.exec(`INSERT INTO instruments(id,symbol,name,market,currency)
      VALUES ('CN-SH:1','1','Test','CN-SH','CNY'), ('CN-SH:2','2','Other','CN-SH','CNY')`);
    const insert = db.prepare(`INSERT INTO executions(id,instrument_id,account,side,executed_at,quantity,price,fee,currency,evidence_json,trade_nature,simulation_run_id)
      VALUES (?,?,?,?,?,'100',?,'0.30','CNY',?,'simulation',?)`);
    const start = '2021-02-18T16:00:00Z', end = '2021-03-01T00:00:00+08:00';
    for (const [run, account, instrument, count] of [
      ['r', 'a', 'CN-SH:1', 7], ['r', 'b', 'CN-SH:1', 1], ['s', 'a', 'CN-SH:1', 1], ['r', 'a', 'CN-SH:2', 1],
    ] as const) {
      for (let i = 1; i <= count; i++) for (const role of ['entry', 'exit']) {
        const source = { platform: 'tradingview', simulationRunId: run, simulationRole: role,
          sourceTradeId: String(i), fileName: 'test_20261217.csv', timePrecision: count === 7 ? 'date-only' : 'second' };
        insert.run([run, account, instrument, i, role].join('-'), instrument, account, role === 'entry' ? 'buy' : 'sell',
          role === 'entry' ? start : end, role === 'entry' ? '10' : '11', JSON.stringify({ source }), run);
      }
    }
    const projection = createBusinessProjectionStore(db), port = createBusinessProjectionReadPort(db);
    projection.publish(projection.capturePending());
    // Reproduce v33 serialized rows without the new display metadata.
    db.exec(`UPDATE library_projection_practices SET model_json=json_remove(model_json,'$.row.historicalFromDateOnly','$.row.historicalToDateOnly');
      UPDATE library_projection_pairs SET pair_json=json_remove(pair_json,'$.openedAtDateOnly','$.closedAtDateOnly')`);
    const context = { signal: new AbortController().signal };
    const page = await port.readPracticePage({ from: '', to: '', accountId: 'a', market: 'all', search: '', pageIndex: 1, pageSize: 6, sort: 'date-asc' }, context);
    const { key } = page.rows.find(row => row.executionCount === 14)!;
    const versions = db.prepare('SELECT * FROM library_projection_versions ORDER BY run_id,account,instrument_id');
    const facts = db.prepare('SELECT * FROM executions ORDER BY id');
    const before = versions.all(), original = facts.all();
    db.exec(`CREATE TRIGGER interrupt BEFORE INSERT ON schema_migrations WHEN NEW.version=34
      BEGIN SELECT RAISE(ABORT, 'interrupt v34'); END`);
    expect(() => initializeSqlite(db)).toThrow('interrupt v34');
    expect(versions.all()).toEqual(before);
    expect(db.prepare('SELECT max(version) AS n FROM schema_migrations').get()).toEqual({ n: 33 });
    db.exec('DROP TRIGGER interrupt');
    initializeSqlite(db);
    const changed = versions.all();
    expect(changed).toEqual([{ ...before[0], version: Number(before[0].version) + 1, dirty: 1 }, ...before.slice(1)]);
    await expect(port.readPracticeDetail(key, context)).rejects.toMatchObject({ reason: 'updating' });
    expect(projection.publish(projection.capturePending())).toBe('published');
    await expect(port.readPracticeDetail(key, { ...context, snapshotVersion: page.snapshotVersion })).rejects.toMatchObject({ code: 'version-expired' });
    const detail = await port.readPracticeDetail(key, context);
    expect(detail.practice).toMatchObject({ key, historicalFrom: start, historicalTo: end, historicalFromDateOnly: true, historicalToDateOnly: true });
    const pairs = await port.readPairPage(key, { pageIndex: 2, pageSize: 6 }, context);
    expect(pairs.rows).toMatchObject([{ pairId: '7', openedAt: start, closedAt: end, openedAtDateOnly: true, closedAtDateOnly: true, net: { value: { amount: '99.4' } } }]);
    initializeSqlite(db);
    expect(versions.all()).toEqual([{ ...changed[0], dirty: 0 }, ...before.slice(1)]);
    expect(await port.readPracticeDetail(key, context)).toEqual(detail);
    expect(facts.all()).toEqual(original);
  } finally { db.close(); }
});
