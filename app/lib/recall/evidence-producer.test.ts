import { describe, it, expect, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { initializeSqlite } from '../../../db/sqlite';
import { SqliteStore } from '../storage/sqlite-store';
import { RecallEvidenceIndex } from './evidence-index';
import { createRecallEvidenceProducer } from './evidence-producer';
import { buildTradeEpisodes } from '../trades/episodes';
import { buildInstrumentTradeSummaries } from '../trades/instruments';
import { captureRecallExecutionEvidence } from './retained-bundles';
import * as retained from './retained-bundles';
import { applyMonthlyHistoryEvidence, selectMonthlyEvidenceHistory } from '../import/statement-evidence';

describe('evidence producer', () => {
 it('publishes the independent global oracle and invalidates on fee changes', () => {
  const db = new DatabaseSync(':memory:');
  try {
   initializeSqlite(db); const store = new SqliteStore(db); const index = new RecallEvidenceIndex(db);
   const instrument = {id:'US:A',symbol:'A',name:'A',market:'US' as const,currency:'USD' as const};
   const buy = {id:'buy',accountId:'A',accountLabel:'A',instrument,side:'buy' as const,executedAt:'2025-01-02T10:00:00Z',quantity:'10',price:'10',fee:'0',source:{platform:'broker',row:1}};
   const sell = {...buy,id:'sell',side:'sell' as const,executedAt:'2025-01-03T10:00:00Z',price:'18',source:{platform:'broker',row:2}};
   store.mergeExecutions([buy,sell]); const producer=createRecallEvidenceProducer(db);
   const oracle = () => buildInstrumentTradeSummaries(applyMonthlyHistoryEvidence(store.getExecutions().filter(e=>e.source.platform!=='demo'),selectMonthlyEvidenceHistory(store.getImportHistory()))).flatMap(s=>buildTradeEpisodes(s.executions))[0];
   const episode=oracle(); const token=index.token({account:'A',instrument:'US:A'});
   expect(producer.runOnce().result).toBe('published');
   expect(index.read(token,episode.id,token)).toMatchObject({status:'ready',digest:captureRecallExecutionEvidence(episode).digest});
   store.mergeExecutions([{...sell,fee:'1'}]); expect(index.read(token,episode.id,token).status).toBe('updating');
   expect(producer.runOnce().result).toBe('published'); const next=oracle(); const nextToken=index.token(token);
   expect(index.read(nextToken,next.id,nextToken)).toMatchObject({status:'ready',digest:captureRecallExecutionEvidence(next).digest});
  } finally { db.close(); }
 });
 it('rotates past stale scopes with exact account strings', () => {
  const db=new DatabaseSync(':memory:');
  try {
   initializeSqlite(db); const store=new SqliteStore(db), index=new RecallEvidenceIndex(db);
   const instrument={id:'US:A',symbol:'A',name:'A',market:'US' as const,currency:'USD' as const};
   store.mergeExecutions(['\t','', 'B'].map((accountId,i)=>({id:`fill-${i}`,accountId,accountLabel:accountId,instrument,side:'buy' as const,executedAt:'2025-01-02T10:00:00Z',quantity:'1',price:'10',fee:'0',source:{platform:'broker',row:i}})));
   const original=RecallEvidenceIndex.prototype.publish; const publish=vi.spyOn(RecallEvidenceIndex.prototype,'publish');
   publish.mockImplementation(function(this: RecallEvidenceIndex, token, rows) { if(token.account==='') return false; return original!.call(this,token,rows); });
   const producer=createRecallEvidenceProducer(db);
   for(let i=0;i<4;i++) producer.runOnce();
   expect(index.read({account:'B',instrument:'US:A'},'not-present',index.token({account:'B',instrument:'US:A'}))).toMatchObject({status:'missing',reason:'episode-missing'});
   publish.mockRestore();
  } finally { vi.restoreAllMocks(); db.close(); }
 });

 it('reports phases and reuses global work for a second scope', () => {
  const db=new DatabaseSync(':memory:');
  try { initializeSqlite(db); const store=new SqliteStore(db);
   const instrument={id:'US:A',symbol:'A',name:'A',market:'US' as const,currency:'USD' as const};
   store.mergeExecutions(['A','B'].map((accountId,i)=>({id:`p${i}`,accountId,accountLabel:accountId,instrument,side:'buy' as const,executedAt:'2025-01-02T10:00:00Z',quantity:'1',price:'10',fee:'0',source:{platform:'broker',row:i}})));
   const producer=createRecallEvidenceProducer(db), cold=producer.runOnce(), warm=producer.runOnce();
   expect(cold).toMatchObject({result:'published',cacheHit:false});
   expect(warm).toMatchObject({result:'published',cacheHit:true,captureMs:0});
   for (const field of ['captureMs','computeMs','digestMs','publishMs','bookkeepingMs','durationMs'] as const) expect(cold[field]).toBeGreaterThanOrEqual(0);
  } finally { db.close(); }
 });
 it('classifies pending and failure-write errors without losing stale semantics', () => {
  const db=new DatabaseSync(':memory:');
  try { initializeSqlite(db); const store=new SqliteStore(db);
   const instrument={id:'US:A',symbol:'A',name:'A',market:'US' as const,currency:'USD' as const};
   store.mergeExecutions([{id:'p',accountId:'A',accountLabel:'A',instrument,side:'buy' as const,executedAt:'2025-01-02T10:00:00Z',quantity:'1',price:'10',fee:'0',source:{platform:'broker',row:1}}]);
   const producer=createRecallEvidenceProducer(db);
   const pending=vi.spyOn(RecallEvidenceIndex.prototype,'nextPending').mockImplementationOnce(()=>{throw Error('pending');});
   expect(producer.runOnce()).toMatchObject({result:'infrastructure-error',pendingCount:null}); expect(pending).toHaveBeenCalledTimes(1); pending.mockRestore();
   const publish=vi.spyOn(RecallEvidenceIndex.prototype,'publish').mockImplementation(()=>{throw Error('publish');});
   const fail=vi.spyOn(RecallEvidenceIndex.prototype,'fail').mockReturnValueOnce(false).mockImplementationOnce(()=>{throw Error('fail write');});
   expect(producer.runOnce().result).toBe('stale');
   expect(producer.runOnce().result).toBe('infrastructure-error');
   fail.mockRestore();
   const failed=producer.runOnce();
   expect(failed).toMatchObject({result:'failed',error:'publish',pendingCount: new RecallEvidenceIndex(db).pending().length});
   expect(failed.pendingCount).toBe(0);
   publish.mockRestore();
  } finally { vi.restoreAllMocks(); db.close(); }
 });

 it('keeps a successful publication ready when the following pending read fails', () => {
  const db=new DatabaseSync(':memory:');
  try { initializeSqlite(db); const store=new SqliteStore(db), index=new RecallEvidenceIndex(db);
   const instrument={id:'US:A',symbol:'A',name:'A',market:'US' as const,currency:'USD' as const};
   store.mergeExecutions([{id:'p',accountId:'A',accountLabel:'A',instrument,side:'buy' as const,executedAt:'2025-01-02T10:00:00Z',quantity:'1',price:'10',fee:'0',source:{platform:'broker',row:1}}]);
   vi.spyOn(RecallEvidenceIndex.prototype,'pendingCount').mockImplementationOnce(()=>{throw Error('post pending');});
   const fail=vi.spyOn(RecallEvidenceIndex.prototype,'fail');
   expect(createRecallEvidenceProducer(db).runOnce()).toMatchObject({result:'infrastructure-error'});
   expect(fail).not.toHaveBeenCalled();
   const token=index.token({account:'A',instrument:'US:A'});
   expect(index.read(token,'missing',token)).toMatchObject({status:'missing',reason:'episode-missing'});
  } finally {vi.restoreAllMocks(); db.close();}
 });

 it('refreshes the count after stale capture and reports a bookkeeping failure', () => {
  const db=new DatabaseSync(':memory:');
  try { initializeSqlite(db); const store=new SqliteStore(db);
   const instrument={id:'US:A',symbol:'A',name:'A',market:'US' as const,currency:'USD' as const};
   store.mergeExecutions([{id:'p',accountId:'A',accountLabel:'A',instrument,side:'buy' as const,executedAt:'2025-01-02T10:00:00Z',quantity:'1',price:'10',fee:'0',source:{platform:'broker',row:1}}]);
   const real=SqliteStore.prototype.getRecallEvidenceFacts;
   vi.spyOn(SqliteStore.prototype,'getRecallEvidenceFacts').mockImplementation(function(this: SqliteStore){const captured=real.call(this); return {...captured,head:{...captured.head,version:captured.head.version+1}};});
   const pending=vi.spyOn(RecallEvidenceIndex.prototype,'pendingCount').mockReturnValueOnce(0);
   expect(createRecallEvidenceProducer(db).runOnce()).toMatchObject({result:'stale',pendingCount:0});
   pending.mockImplementationOnce(()=>{throw Error('post stale');});
   expect(createRecallEvidenceProducer(db).runOnce()).toMatchObject({result:'infrastructure-error',pendingCount:null,error:'post stale'});
  } finally {vi.restoreAllMocks(); db.close();}
 });

 it('digests only the selected scope and discards epoch cache on close', () => {
  const db=new DatabaseSync(':memory:');try {initializeSqlite(db);const store=new SqliteStore(db);
   const instrument={id:'US:A',symbol:'A',name:'A',market:'US' as const,currency:'USD' as const};
   store.mergeExecutions(['A','B'].map((accountId,i)=>({id:`lazy-${i}`,accountId,accountLabel:accountId,instrument,side:'buy' as const,executedAt:'2025-01-02T10:00:00Z',quantity:'1',price:'10',fee:'0',source:{platform:'broker',row:i}})));
   const material=vi.spyOn(retained,'recallExecutionEvidenceMaterial'),capture=vi.spyOn(SqliteStore.prototype,'getRecallEvidenceFacts');const producer=createRecallEvidenceProducer(db);
   expect(producer.runOnce().result).toBe('published');expect(material).toHaveBeenCalledTimes(1);expect(capture).toHaveBeenCalledTimes(1);
   producer.close();expect(producer.runOnce().result).toBe('published');expect(capture).toHaveBeenCalledTimes(2);expect(material).toHaveBeenCalledTimes(2);
  }finally{vi.restoreAllMocks();db.close()}
 });

 it('never publishes a partial scope when a later digest fails', () => {
  const db=new DatabaseSync(':memory:');try {initializeSqlite(db);const store=new SqliteStore(db),index=new RecallEvidenceIndex(db);
   const instrument={id:'US:A',symbol:'A',name:'A',market:'US' as const,currency:'USD' as const};
   store.mergeExecutions(['buy','sell','reopen'].map((id,i)=>({id,accountId:'A',accountLabel:'A',instrument,side:(i===1?'sell':'buy') as 'buy'|'sell',executedAt:`2025-01-0${i+1}T10:00:00Z`,quantity:'1',price:'10',fee:'0',source:{platform:'broker',row:i}})));
   const original=retained.recallExecutionEvidenceMaterial, spy=vi.spyOn(retained,'recallExecutionEvidenceMaterial');let count=0;spy.mockImplementation(e=>{if(++count===2)throw Error('digest failure');return original(e)});
   const producer=createRecallEvidenceProducer(db),token=index.pending()[0];expect(producer.runOnce()).toMatchObject({result:'failed'});expect(count).toBe(2);expect(db.prepare('select count(*) n from recall_evidence_results where account=? and instrument=? and version=?').get(token.account,token.instrument,token.version)).toMatchObject({n:0});producer.close();
  }finally{vi.restoreAllMocks();db.close()}
 });

 it('recaptures after live head change, same-head CAS rejection and drained requeue', () => {
  const db=new DatabaseSync(':memory:');try {initializeSqlite(db);const store=new SqliteStore(db),index=new RecallEvidenceIndex(db);
   const instrument={id:'US:A',symbol:'A',name:'A',market:'US' as const,currency:'USD' as const};
   store.mergeExecutions(['A','B'].map((accountId,i)=>({id:`life-${i}`,accountId,accountLabel:accountId,instrument,side:'buy' as const,executedAt:'2025-01-02T10:00:00Z',quantity:'1',price:'10',fee:'0',source:{platform:'broker',row:i}})));
   const capture=vi.spyOn(SqliteStore.prototype,'getRecallEvidenceFacts'), producer=createRecallEvidenceProducer(db);
   expect(producer.runOnce().result).toBe('published');expect(index.pending()).toHaveLength(1);
   db.prepare("update executions set fee='2' where id='life-1'").run();expect(producer.runOnce().result).toBe('published');expect(capture).toHaveBeenCalledTimes(2);
   const oracle=buildInstrumentTradeSummaries(applyMonthlyHistoryEvidence(store.getExecutions(),selectMonthlyEvidenceHistory(store.getImportHistory()))).flatMap(s=>buildTradeEpisodes(s.executions));const b=oracle.find(e=>e.accountId==='B')!, token=index.token({account:'B',instrument:'US:A'});expect(index.read(token,b.id,token)).toMatchObject({status:'ready',digest:captureRecallExecutionEvidence(b).digest});
   while(index.pending().length)expect(producer.runOnce().result).toBe('published');
   db.prepare("update recall_evidence_scopes set status='dirty' where account in ('A','B')").run();
   const original=RecallEvidenceIndex.prototype.publish;const spy=vi.spyOn(RecallEvidenceIndex.prototype,'publish').mockReturnValueOnce(false).mockImplementation(function(this: RecallEvidenceIndex,t,r){return original.call(this,t,r)});
   const before=capture.mock.calls.length;expect(producer.runOnce().result).toBe('stale');expect(index.pending()).toHaveLength(2);expect(producer.runOnce().result).toBe('published');expect(capture.mock.calls.length).toBe(before+2);spy.mockRestore();
   while(index.pending().length)expect(producer.runOnce().result).toBe('published');const drained=capture.mock.calls.length;
   db.prepare("update recall_evidence_scopes set status='dirty' where account='A'").run();expect(producer.runOnce().result).toBe('published');expect(capture.mock.calls.length).toBe(drained+1);producer.close();
  }finally{vi.restoreAllMocks();db.close()}
 });

});
