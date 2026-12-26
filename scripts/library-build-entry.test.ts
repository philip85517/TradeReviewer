import { it, expect, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openLibraryProjectionWorker } from './library-build-entry';
import { RecallEvidenceIndex } from '../app/lib/recall/evidence-index';
import { SqliteStore } from '../app/lib/storage/sqlite-store';

it('isolates evidence pending errors in both queue orders and resumes business', () => {
 const root=process.env.TRADEREVIEW_TEST_RESOURCE_ROOT!;
 let dir: string | undefined;
 let worker: ReturnType<typeof openLibraryProjectionWorker> | undefined;
 let db: DatabaseSync | undefined;
 try {
  dir=mkdtempSync(join(root,'worker-boundary-'));
  const path=join(dir,'fixture.sqlite');
  writeFileSync(path,'');
  worker=openLibraryProjectionWorker(path);
  db=new DatabaseSync(path);
  const store=new SqliteStore(db), instrument={id:'US:A',symbol:'A',name:'A',market:'US' as const,currency:'USD' as const};
  store.mergeExecutions([{id:'p',accountId:'A',accountLabel:'A',instrument,side:'buy' as const,executedAt:'2025-01-02T10:00:00Z',quantity:'1',price:'10',fee:'0',source:{platform:'broker',row:1}}]);
  db.prepare("update executions set trade_nature='simulation', simulation_run_id='run', evidence_json=? where id='p'").run(JSON.stringify({source:{platform:'tradingview',simulationRunId:'run',simulationTradeId:'1',simulationRole:'entry',fileName:'source_2026-01-01.csv'}}));
  const afterPublish=vi.spyOn(RecallEvidenceIndex.prototype,'pending').mockImplementationOnce(()=>{throw Error('post publish');});
  const beforeEvidence=vi.spyOn(RecallEvidenceIndex.prototype,'nextPending').mockImplementationOnce(()=>{throw Error('initial pending');});
  expect(worker.runOnce()).toMatchObject({result:'infrastructure-error',queue:'evidence',businessResult:'published',error:'post publish'});
  expect(db.prepare('select last_error from library_projection_head').get()).toMatchObject({last_error:null});
  expect(worker.runOnce()).toMatchObject({result:'infrastructure-error',queue:'evidence',error:'initial pending'});
  afterPublish.mockRestore();
  beforeEvidence.mockRestore();
  db.prepare("update executions set fee='1' where id='p'").run();
  expect(worker.runOnce()).toMatchObject({queue:'business',result:'published'});
  expect(db.prepare('select last_error from library_projection_head').get()).toMatchObject({last_error:null});
 } finally {
  vi.restoreAllMocks();
  try { worker?.close(); } finally {
   try { db?.close(); } finally { if (dir) rmSync(dir,{recursive:true,force:true}); }
  }
 }
});

it('publishes evidence while a concurrently dirty business task remains eligible', () => {
 const root=process.env.TRADEREVIEW_TEST_RESOURCE_ROOT!;
 let dir: string | undefined, worker: ReturnType<typeof openLibraryProjectionWorker> | undefined, db: DatabaseSync | undefined;
 try {
  dir=mkdtempSync(join(root,'worker-contention-')); const path=join(dir,'fixture.sqlite'); writeFileSync(path,'');
  worker=openLibraryProjectionWorker(path); db=new DatabaseSync(path);
  const store=new SqliteStore(db), instrument={id:'US:A',symbol:'A',name:'A',market:'US' as const,currency:'USD' as const};
  store.mergeExecutions([{id:'p',accountId:'A',accountLabel:'A',instrument,side:'buy' as const,executedAt:'2025-01-02T10:00:00Z',quantity:'1',price:'10',fee:'0',source:{platform:'broker',row:1}}]);
  db.prepare("update executions set trade_nature='simulation', simulation_run_id='run', evidence_json=? where id='p'").run(JSON.stringify({source:{platform:'tradingview',simulationRunId:'run',simulationTradeId:'1',simulationRole:'entry',fileName:'source_2026-01-01.csv'}}));
  expect(worker.runOnce()).toMatchObject({queue:'business',result:'published'});
  db.prepare("update executions set fee='1' where id='p'").run();
  expect(worker.runOnce()).toMatchObject({queue:'evidence',result:'published',businessPendingCount:1,businessRetryAfterMs:0});
  expect(worker.runOnce()).toMatchObject({queue:'business',result:'published'});
 } finally {
  try { worker?.close(); } finally { try { db?.close(); } finally { if(dir) rmSync(dir,{recursive:true,force:true}); } }
 }
});
