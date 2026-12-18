import {it,expect} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {initializeSqlite} from '../../../db/sqlite';
import {SqliteStore} from '../storage/sqlite-store';
import {RecallEvidenceIndex} from './evidence-index';

it('counts the same scope predicate through version, retry and rollback changes',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  initializeSqlite(db);const store=new SqliteStore(db),index=new RecallEvidenceIndex(db);
  const instrument={id:'US:A',symbol:'A',name:'A',market:'US' as const,currency:'USD' as const};
  store.mergeExecutions(['A','B','C','D','E'].map((accountId,i)=>({id:`count-${i}`,accountId,accountLabel:accountId,instrument,side:'buy' as const,executedAt:'2025-01-02T10:00:00Z',quantity:'1',price:'10',fee:'0',source:{platform:'broker',row:i}})));
  const eq=(n:number)=>{expect(index.pendingCount()).toBe(n);expect(index.pending()).toHaveLength(n);};
  eq(5);const a=index.token({account:'A',instrument:'US:A'}), b=index.token({account:'B',instrument:'US:A'});
  expect(index.publish(a,[])).toBe(true);expect(index.fail(b,'x')).toBe(true);eq(3);
  expect(index.retry(b,b)).toBe(true);eq(4);
  db.prepare("update recall_evidence_scopes set status='ready',version=(select facts_version-1 from recall_evidence_head where id=1) where account='C'").run();
  db.prepare("update recall_evidence_scopes set status='failed',version=(select facts_version-1 from recall_evidence_head where id=1) where account='D'").run();eq(4);
  db.exec('begin');db.prepare("update recall_evidence_scopes set status='ready',version=(select facts_version from recall_evidence_head where id=1) where account='E'").run();eq(3);db.exec('rollback');eq(4);
  store.mergeExecutions([{id:'count-0',accountId:'A',accountLabel:'A',instrument,side:'buy',executedAt:'2025-01-02T10:00:00Z',quantity:'1',price:'10',fee:'1',source:{platform:'broker',row:0}}]);eq(5);
  db.exec('begin');db.exec('delete from recall_evidence_head');eq(0);db.exec('rollback');eq(5);
 }finally{if(db.isTransaction)db.exec('rollback');db.close();}
});
