import {it,expect} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {RecallEvidenceIndex} from './evidence-index';

function database(path = ':memory:') {
 const db = new DatabaseSync(path);
 db.exec(`create table recall_evidence_head(id integer primary key,instance text,rule text,facts_version integer);
 create table recall_evidence_scopes(account text,instrument text,version integer,status text,error text,primary key(account,instrument));
 create table recall_evidence_results(account text,instrument text,episode_id text,digest text,execution_count integer,instance text,rule text,version integer,primary key(account,instrument,episode_id));
 insert into recall_evidence_head values(1,'instance','rule',1);
 insert into recall_evidence_scopes values('a','s',0,'dirty',null);`);
 return db;
}
const token={account:'a',instrument:'s',instance:'instance',rule:'rule',version:1};
const row={episodeId:'episode',digest:'digest',executionCount:2};
function snapshot(db:DatabaseSync) {
 return {head:db.prepare('select * from recall_evidence_head').all(), scope:db.prepare('select * from recall_evidence_scopes').all(), results:db.prepare('select * from recall_evidence_results order by episode_id').all()};
}
it('publishes repeatedly, rolls back errors, and reads current head facts', () => {
 const db = database();
 try {
  const index = new RecallEvidenceIndex(db);
  expect(index.publish(token,[row])).toBe(true);
  expect(index.publish(token,[row])).toBe(true);
  expect(index.publish(token,[])).toBe(true);
  expect(db.prepare('select count(*) as count from recall_evidence_results').get()).toEqual({count:0});
  expect(index.publish(token,[row])).toBe(true);
  const before = snapshot(db);
  expect(() => index.publish(token,[row,row])).toThrow();
  expect(snapshot(db)).toEqual(before);
  expect(index.publish(token,[{...row,digest:'after-rollback'}])).toBe(true);
  expect(db.prepare('select digest from recall_evidence_results').get()).toEqual({digest:'after-rollback'});
  db.exec('update recall_evidence_head set facts_version=2');
  expect(index.publish(token,[row])).toBe(false);
  expect(index.token(token).version).toBe(2);
  expect(index.capture(()=>42).head.version).toBe(2);
  const fresh={...token,version:2};
  expect(index.fail(fresh,'failure')).toBe(true);
  expect(index.retry(fresh,fresh)).toBe(true);
  db.exec('drop table recall_evidence_results');
  const newIndex=new RecallEvidenceIndex(db);
  expect(newIndex.publish(token,[row])).toBe(false);
  expect(newIndex.publish({...fresh,instrument:'missing'},[row])).toBe(false);
 } finally {if(db.isTransaction)db.exec('rollback');db.close();}
});
it('keeps connections isolated and publishes after closing and reopening', () => {
 const a=database(),b=database();
 try {
  const ia=new RecallEvidenceIndex(a),ib=new RecallEvidenceIndex(b);
  b.exec('update recall_evidence_head set facts_version=2');
  expect(ia.publish(token,[row])).toBe(true);
  expect(ib.publish(token,[row])).toBe(false);
  expect(ib.publish({...token,version:2},[{...row,digest:'other'}])).toBe(true);
  expect(a.prepare('select digest from recall_evidence_results').get()).toEqual({digest:'digest'});
  expect(b.prepare('select digest from recall_evidence_results').get()).toEqual({digest:'other'});
 } finally {a.close();b.close();}
 const directory=mkdtempSync(join(tmpdir(),'statement-reopen-'));
 let opened:DatabaseSync | undefined;
 try {
  const file=join(directory,'tiny.sqlite');
  opened=database(file);
  expect(new RecallEvidenceIndex(opened).publish(token,[row])).toBe(true);
  opened.close();opened=undefined;
  opened=new DatabaseSync(file);
  expect(opened.prepare('select digest from recall_evidence_results').get()).toEqual({digest:'digest'});
  expect(new RecallEvidenceIndex(opened).publish(token,[{...row,digest:'reopened'}])).toBe(true);
  expect(opened.prepare('select digest from recall_evidence_results').get()).toEqual({digest:'reopened'});
 } finally {if(opened){if(opened.isTransaction)opened.exec('rollback');opened.close();}rmSync(directory,{recursive:true,force:true});}
});
