import assert from 'node:assert/strict';
import { it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { handleLibraryRead } from './business-server';
it('reports a missing projection as initializing', async () => {
  const dir=mkdtempSync(join(process.cwd(),'.data/library-http-')); const path=join(dir,'test.sqlite');
  new DatabaseSync(path).close(); const old=process.env.TRADEREVIEW_DB_PATH; process.env.TRADEREVIEW_DB_PATH=path;
  try { const response=await handleLibraryRead(new Request('http://localhost/?mode=simulation&from=&to='),'options'); expect(response.status).toBe(503); expect(await response.json()).toEqual({error:{code:'network',message:'交易库正在准备结果，请稍后重试',retryable:true,availability:'initializing'}}); }
  finally { if(old===undefined) delete process.env.TRADEREVIEW_DB_PATH; else process.env.TRADEREVIEW_DB_PATH=old; rmSync(dir,{recursive:true,force:true}); }
});

it('serves published SQLite projection and observes dirty, failed, recovery and stale snapshots', async () => {
  const { initializeSqlite } = await import('../../../db/sqlite');
  const { SqliteStore } = await import('../storage/sqlite-store');
  const { createBusinessProjectionStore } = await import('./business-projection-store');
  const { createBusinessReadPort } = await import('./test-support/business-read-port');
  const dir=mkdtempSync(join(process.cwd(),'.data/library-http-')); const path=join(dir,'test.sqlite'); const db=new DatabaseSync(path); initializeSqlite(db);
  const old=process.env.TRADEREVIEW_DB_PATH; process.env.TRADEREVIEW_DB_PATH=path;
  try {
    const store=new SqliteStore(db), projection=createBusinessProjectionStore(db);
    const source={platform:'tradingview',inputKind:'tradingview' as const,tradeNature:'simulation' as const,simulationRunId:'run',simulationTradeId:'1',timePrecision:'date-only' as const,sourceTimezone:'Asia/Shanghai',row:1,fileName:'source_2026-01-01.csv'};
    const execution={id:'entry',instrument:{id:'CN-SH:1',symbol:'1',name:'name',market:'CN-SH',currency:'CNY'},accountId:'a',accountLabel:'A',source:{...source,simulationRole:'entry' as const},side:'buy' as const,executedAt:'2020-01-01T00:00:00Z',quantity:'1',price:'10',fee:'1'};
    store.mergeExecutions([execution]);
    const request=(query:string,op='options')=>handleLibraryRead(new Request('http://localhost/?'+query),op);
    const params='mode=simulation&from=&to=';
    expect(await (await request(params)).json()).toMatchObject({error:{availability:'updating'}});
    projection.recordFailure('private');expect(await (await request(params)).json()).toMatchObject({error:{availability:'failed',message:'交易库结果更新失败，请稍后重试'}});
    projection.publish(projection.capturePending());
    const response=await request(params);expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toBe('no-store');const body=await response.json();
    assert(body && typeof body === 'object' && 'snapshotVersion' in body && typeof body.snapshotVersion === 'string' && body.snapshotVersion.length > 0);
    const oracle=await createBusinessReadPort(db).readOptions({mode:'simulation',from:'',to:''},{signal:new AbortController().signal});expect({...body,snapshotVersion:'token'}).toEqual({...oracle,snapshotVersion:'token'});
    const list=await request('from=&to=&market=all&accountId=all&search=&sort=date-asc&pageIndex=1&pageSize=6','practices');expect(list.status).toBe(200);
    const page=await list.json();
    assert(page && typeof page === 'object' && 'rows' in page && Array.isArray(page.rows));
    expect(page.rows).toHaveLength(1);
    const row: unknown = page.rows[0];
    assert(row && typeof row === 'object' && 'key' in row);
    const key = row.key;
    assert(key && typeof key === 'object' &&
      'practiceId' in key && typeof key.practiceId === 'string' &&
      'revisionId' in key && typeof key.revisionId === 'string' &&
      'practiceVersion' in key && typeof key.practiceVersion === 'string');
    const { practiceId, revisionId, practiceVersion } = key;
    const identity=new URLSearchParams({ practiceId, revisionId, practiceVersion }).toString(); expect((await request(identity,'detail')).status).toBe(200);expect((await request(identity+'&pageIndex=1&pageSize=6','pairs')).status).toBe(200);
    expect((await request(params+'&snapshotVersion=stale')).status).toBe(409);expect((await request(params+'&mode=simulation')).status).toBe(400);
    const before=store.getExecutions()[0];store.reviseTrades({id:'rev',instrumentId:before.instrument.id,accountId:before.accountId,reason:'fee',changes:[{before,after:{...before,fee:'2'}}]});
    expect((await request(params)).status).toBe(503);projection.publish(projection.capturePending());expect((await request(params+'&snapshotVersion='+body.snapshotVersion)).status).toBe(409);expect((await request(params)).status).toBe(200);
  } finally { db.close(); if(old===undefined) delete process.env.TRADEREVIEW_DB_PATH; else process.env.TRADEREVIEW_DB_PATH=old; rmSync(dir,{recursive:true,force:true}); }
});

it('reads under a reserved lock and refreshes the cached projection after atomic replacement', async () => {
  const { initializeSqlite } = await import('../../../db/sqlite');
  const dir = mkdtempSync(join(process.cwd(), '.data/library-http-'));
  const path = join(dir, 'live.sqlite'), next = join(dir, 'next.sqlite');
  const old = process.env.TRADEREVIEW_DB_PATH;
  process.env.TRADEREVIEW_DB_PATH = path;
  const request = () => handleLibraryRead(new Request('http://localhost/?mode=simulation&from=&to='), 'options');
  const writer = new DatabaseSync(path);
  try {
    initializeSqlite(writer);
    writer.exec('pragma journal_mode=delete; begin immediate');
    const [response] = await Promise.all([request(), new Promise(resolve => setTimeout(resolve, 300))]);
    expect(response.status).toBe(200);
    expect(await response.json()).not.toHaveProperty('excluded');
    writer.exec('rollback');
    const replacement = new DatabaseSync(next);
    try {
      initializeSqlite(replacement);
      replacement.exec("pragma journal_mode=delete; insert into library_projection_issues values ('run','a','i','date')");
    } finally { replacement.close(); }
    renameSync(next, path);
    expect(await (await request()).json()).toMatchObject({ excluded: { account: 0, date: 1 } });
  } finally {
    writer.close();
    if (old === undefined) delete process.env.TRADEREVIEW_DB_PATH;
    else process.env.TRADEREVIEW_DB_PATH = old;
    rmSync(dir, { recursive: true, force: true });
  }
});
