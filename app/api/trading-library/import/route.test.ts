import { Request as UploadRequest, Response as UploadResponse } from 'undici';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { initializeSqlite } from '../../../../db/sqlite';
import { POST } from './route';

const headers = [
  '交易编号', '类型', '日期和时间', '信号', '价格 CNY', '大小（数量）', '大小（价值）',
  '净损益 CNY', '回报 %', '有利波动 CNY', '有利波动 %', '不利波动 CNY', '不利波动 %',
  '累计损益 CNY', '累计损益 %', '持续时间（K线）',
];
const row = ['1', '多头进场', '2024-01-02', 'Buy market order', '10', '2', '20', '0', '0', '0', '0', '0', '0', '0', '0', '1'];
const csv = (value = row) => [headers, value].map(line => line.join(',')).join('\n');

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'tradingview-import-route-'));
  const path = join(directory, 'test.sqlite');
  vi.stubEnv('TRADEREVIEW_DB_PATH', path);
  const database = new DatabaseSync(path);
  try { initializeSqlite(database); } finally { database.close(); }
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(directory, { recursive: true, force: true });
});

async function post(content: string, fileName = '回放交易_SSE_600330_2026-09-03.csv') {
  vi.stubGlobal('Response', UploadResponse);
  const boundary = '----trade-review-test-boundary';
  const body = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: text/csv\r\n\r\n${content}\r\n--${boundary}--\r\n`;
  return POST(new UploadRequest('http://localhost/api/trading-library/import', {
    method: 'POST',
    headers: { Origin: 'http://localhost', 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    body,
  }) as unknown as Request);
}

describe('TradingView simulation import route', () => {
  it('persists once and keeps batch time/evidence unchanged on equivalent re-import', async () => {
    const first = await post(csv());
    expect(first.status).toBe(200);
    const firstBody = await first.json() as { batchId: string; inserted: number };
    expect(firstBody.inserted).toBe(1);
    const database = new DatabaseSync(process.env.TRADEREVIEW_DB_PATH!);
    const before = database.prepare('select imported_at, reconciliation_json from import_batches where id = ?').get(firstBody.batchId) as { imported_at: string; reconciliation_json: string };
    const executionBefore = database.prepare('select evidence_json from executions').get() as { evidence_json: string };
    database.close();

    const second = await post(csv());
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ inserted: 0, duplicate: 1 });
    const changed = await post(csv(row.map((value, index) => index === 4 ? '11' : value)));
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ error: { message: expect.stringContaining('同名文件') } });
    const reopened = new DatabaseSync(process.env.TRADEREVIEW_DB_PATH!);
    expect(reopened.prepare('select count(*) as n from executions').get()).toEqual({ n: 1 });
    expect(reopened.prepare('select count(*) as n from import_batches').get()).toEqual({ n: 1 });
    const after = reopened.prepare('select imported_at, reconciliation_json from import_batches where id = ?').get(firstBody.batchId) as typeof before;
    const executionAfter = reopened.prepare('select evidence_json from executions').get() as typeof executionBefore;
    reopened.close();
    expect(after).toEqual(before);
    expect(executionAfter).toEqual(executionBefore);
  });

  it('returns the filename/date diagnostic and writes no rows for a bad source', async () => {
    const response = await post(csv(row.map((value, index) => index === 2 ? 'not-a-date' : value)), '回放交易_SSE_600330_2026-09-03_2026-09-04.csv');
    expect(response.status).toBe(400);
    const body = await response.json() as { error: { message: string }; diagnostics: Array<{ row?: number }> };
    expect(body.error.message).toContain('只包含一个有效练习日期');
    expect(body.diagnostics).toEqual([expect.objectContaining({ code: 'tradingview-invalid-practice-date' })]);
    const database = new DatabaseSync(process.env.TRADEREVIEW_DB_PATH!);
    expect(database.prepare('select count(*) as count from executions').get()).toEqual({ count: 0 });
    database.close();
  });
});
