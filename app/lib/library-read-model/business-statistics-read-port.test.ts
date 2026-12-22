import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { initializeSqlite } from '../../../db/sqlite';
import type { PracticeQuery } from '../simulation-library/contracts';
import { createBusinessProjectionReadPort } from './business-projection-read-port';
import { handleLibraryRead } from './business-server';

const query: PracticeQuery = { from: '', to: '', market: 'all', accountId: 'all', search: '', sort: 'date-asc', pageIndex: 2, pageSize: 6 };
const context = { signal: new AbortController().signal };
let db: DatabaseSync | undefined;

function seed() {
  db = new DatabaseSync(':memory:');
  initializeSqlite(db);
  db.prepare('UPDATE library_projection_head SET initial_complete=1').run();
  const insert = db.prepare('INSERT INTO library_projection_practices VALUES (?,?,?,?,?,?,?,?,?,?)');
  for (let i = 0; i < 7; i++) {
    const key = { practiceId: `practice-${i}`, revisionId: `revision-${i}`, practiceVersion: `version-${i}` };
    const amount = '50';
    const row = {
      key, instrument: { id: 'CN-SH:600000', symbol: '600000', name: 'Fixture', market: 'CN-SH' },
      account: { id: 'account-1', label: 'Fixture account' }, sequence: i + 1,
      practiceDate: `2026-01-${String(i + 1).padStart(2, '0')}`, practiceDateSource: 'filename',
      historicalFrom: '2026-01-01T00:00:00Z', historicalTo: '2026-01-02T00:00:00Z', importedAt: '', displayTimezone: 'UTC',
      executionCount: 2, pairCount: { state: 'known', value: 1 }, openQuantity: { state: 'known', value: i === 0 ? '2' : '0' },
      net: { state: 'known', value: { amount, currency: 'CNY' } }, returnRate: { state: 'known', value: '0.05' },
    };
    const model = {
      row, gross: { state: 'known', value: { amount: '51', currency: 'CNY' } },
      fees: { state: 'known', value: { amount: '1', currency: 'CNY' } }, source: 'fixture_2026-01-01.csv',
    };
    insert.run(`run-${i}`, JSON.stringify('account-1'), 'CN-SH:600000', key.practiceId, row.practiceDate, 'CN-SH', 'fixture 600000 fixture account', amount, 'CNY', JSON.stringify(model));
  }
  return createBusinessProjectionReadPort(db);
}

afterEach(() => { vi.restoreAllMocks(); db?.close(); db = undefined; });

it('aggregates all matching projection rows, preserves identity, and paginates selected members', async () => {
  const port = seed();
  const statements: string[] = [];
  const original = db!.prepare.bind(db);
  vi.spyOn(db!, 'prepare').mockImplementation((sql: string) => { statements.push(sql); return original(sql); });
  const report = await port.readStatistics!(query, { metric: 'amount', bucket: 3, page: 2 }, context);
  expect(report.total).toBe(7);
  expect(report.open).toBe(1);
  expect(report.counts[3]).toBe(7);
  expect(report.pageCount).toBe(2);
  expect(report.selection.page).toBe(2);
  expect(report.members).toHaveLength(1);
  expect(report.members[0]).toMatchObject({ id: 'practice-6', net: '50', currency: 'CNY', rate: '5', practiceKey: { practiceId: 'practice-6' } });
  expect(statements.every(sql => !/\b(?:executions|library_projection_pairs)\b/i.test(sql))).toBe(true);
});

it('clamps the statistics page and rejects a stale snapshot without side effects', async () => {
  const port = seed();
  const report = await port.readStatistics!(query, { metric: 'amount', bucket: 3, page: 99 }, context);
  expect(report.selection.page).toBe(2);
  await expect(port.readStatistics!(query, { metric: 'amount', bucket: 3, page: 1 }, { ...context, snapshotVersion: 'stale' })).rejects.toMatchObject({ code: 'version-expired' });
  expect(db!.isTransaction).toBe(false);
});

it('rejects invalid metric, bucket, and page before reading the projection', async () => {
  const port = seed();
  await expect(port.readStatistics!(query, { metric: 'rate', bucket: 5, page: 1 }, context)).rejects.toMatchObject({ code: 'contract' });
  await expect(port.readStatistics!(query, { metric: 'amount', bucket: null, page: 0 }, context)).rejects.toMatchObject({ code: 'contract' });
});

it('rejects malformed statistics HTTP parameters and honors snapshot expiry', async () => {
  const dir = mkdtempSync(join(process.cwd(), '.data/library-statistics-http-'));
  const path = join(dir, 'fixture.sqlite');
  const fileDb = new DatabaseSync(path);
  initializeSqlite(fileDb);
  fileDb.close();
  const previous = process.env.TRADEREVIEW_DB_PATH;
  process.env.TRADEREVIEW_DB_PATH = path;
  const base = 'from=&to=&market=all&accountId=all&search=&sort=date-asc&pageIndex=1&pageSize=6&metric=amount&bucket=null&page=1';
  try {
    expect((await handleLibraryRead(new Request(`http://localhost/?${base.replace('bucket=null', 'bucket=6')}`), 'statistics')).status).toBe(400);
    const response = await handleLibraryRead(new Request(`http://localhost/?${base}`), 'statistics');
    expect(response.status).toBe(200);
    const body = await response.json() as { snapshotVersion: string };
    expect((await handleLibraryRead(new Request(`http://localhost/?${base}&snapshotVersion=stale`), 'statistics')).status).toBe(409);
    expect(body.snapshotVersion).toBeTruthy();
  } finally {
    if (previous === undefined) delete process.env.TRADEREVIEW_DB_PATH;
    else process.env.TRADEREVIEW_DB_PATH = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

it('refuses mismatched projection amounts and never relabels a foreign fee', async () => {
  const port = seed();
  const read = () => port.readStatistics!(query, { metric: 'amount', bucket: null, page: 1 }, context);
  db!.exec("UPDATE library_projection_practices SET model_json=json_set(model_json,'$.fees.value.currency','HKD') WHERE practice_id='practice-1'");
  expect((await read()).fees).toBeNull();
  db!.exec("UPDATE library_projection_practices SET net_amount='500' WHERE practice_id='practice-1'");
  await expect(read()).rejects.toMatchObject({code:'contract'});
  expect(db!.isTransaction).toBe(false);
});
