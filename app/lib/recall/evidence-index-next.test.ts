import {it,expect} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {RecallEvidenceIndex} from './evidence-index';
import type {RecallEvidenceScope} from './evidence-contracts';

it('chooses the same pending token as the old ordered list across cursor and state changes',()=>{
 const db=new DatabaseSync(':memory:');
 try {
  db.exec(`create table recall_evidence_head(id integer primary key check(id=1),instance text not null check(length(instance)>0),rule text not null check(length(rule)>0),facts_version integer not null check(typeof(facts_version)='integer' and facts_version between 1 and 9007199254740991));
   create table recall_evidence_scopes(account text not null,instrument text not null check(length(trim(instrument))>0),version integer not null check(typeof(version)='integer' and version between 0 and 9007199254740991),status text not null check(status in ('dirty','ready','failed')),error text check(error is null or length(error)<=512),primary key(account,instrument));
   insert into recall_evidence_head values(1,'instance','rule',3);`);
  const add=db.prepare('insert into recall_evidence_scopes values(?,?,?,?,null)');
  for(const [account,instrument,version,status] of [
   ['','US:A',3,'dirty'],['\t','US:A',2,'failed'],['a:|','US:A',3,'dirty'],['a:|','US:Z',2,'ready'],['a:|','证券:一',3,'dirty'],['中文','US:A',3,'dirty'],['😀','US:A',3,'failed'],['z','US:A',3,'ready'],
  ] as const) add.run(account,instrument,version,status);
  const index=new RecallEvidenceIndex(db);
  const oracle=(cursor?:RecallEvidenceScope)=>{const all=index.pending();const previous=all.findIndex(t=>t.account===cursor?.account && t.instrument===cursor?.instrument);return all.length?all[previous<0?0:(previous+1)%all.length]:undefined;};
  const check=()=>{
   const all=index.pending();
   for(const cursor of [undefined,{account:'missing',instrument:'US:A'},{account:'a:|',instrument:'US:MISSING'},...all.map(({account,instrument})=>({account,instrument}))])expect(index.nextPending(cursor)).toEqual(oracle(cursor));
   if(all.length){let cursor:RecallEvidenceScope|undefined;for(let n=0;n<all.length*2;n++){const next=index.nextPending(cursor);expect(next).toEqual(all[n%all.length]);cursor=next;}}
  };
  check();
  const stale=index.pending()[0];
  db.prepare('delete from recall_evidence_scopes where account=? and instrument=?').run(stale.account,stale.instrument);
  expect(index.nextPending(stale)).toEqual(index.pending()[0]);check();
  db.exec("update recall_evidence_scopes set version=3,status='ready' where account='a:|'");check();
  db.exec('begin');db.exec('update recall_evidence_head set facts_version=4');check();db.exec('rollback');check();
  db.exec('begin');db.exec("update recall_evidence_scopes set version=3,status=case when account='' then 'failed' else 'ready' end");expect(index.nextPending()).toBeUndefined();check();db.exec('rollback');check();
  db.exec('begin');db.exec('delete from recall_evidence_scopes');expect(index.nextPending()).toBeUndefined();check();db.exec('rollback');check();
  db.exec('begin');db.exec('delete from recall_evidence_head');expect(index.nextPending()).toBeUndefined();check();db.exec('rollback');check();
 } finally {if(db.isTransaction)db.exec('rollback');db.close();}
});
