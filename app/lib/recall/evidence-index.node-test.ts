import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { join } from 'node:path';
import { initializeSqlite, withSqliteTransaction } from '../../../db/sqlite';
import { SQLITE_MIGRATIONS } from '../../../db/sqlite-schema';
import { RecallEvidenceIndex } from './evidence-index';
import { SqliteStore } from '../storage/sqlite-store';
import { buildTradeEpisodes } from '../trades/episodes';
import type { TradeExecution } from '../trades/types';
const root = process.env.TRADEREVIEW_TEST_RESOURCE_ROOT!;
if (!root) throw new Error('Managed resource root required');
if (!isMainThread) {
  if (workerData.failBeforeGate) throw new Error('intentional early worker failure');
  const gate = new Int32Array(workerData.gate);
  const db = new DatabaseSync(workerData.path);
  try { Atomics.add(gate,0,1); Atomics.notify(gate,0); while (Atomics.load(gate,1) === 0) Atomics.wait(gate,1,0); initializeSqlite(db); parentPort!.postMessage('ok'); }
  catch (e) { parentPort!.postMessage(String(e)); } finally { db.close(); }
} else {
  const path = join(root,'task1.sqlite');
  const db = new DatabaseSync(path);
  try {
    db.exec('pragma foreign_keys=on; create table schema_migrations(version integer primary key,name text not null,checksum text not null,applied_at text not null default current_timestamp)');
    const rec = db.prepare('insert into schema_migrations(version,name,checksum) values(?,?,?)');
    for (const m of SQLITE_MIGRATIONS.slice(0,23)) { db.exec(m.sql); rec.run(m.version,m.name,m.checksum); }
    db.exec("insert into instruments(id,symbol,name,market,currency) values('X','X','X','US','USD'),('Y','Y','Y','US','USD'); insert into import_batches(id,imported_at) values('doc','2020-01-01')");
    const ins = db.prepare("insert into executions(id,import_batch_id,instrument_id,account,side,executed_at,quantity,price) values(?, 'doc', ?, ?, 'buy', '2020-01-01', '1', '1')");
    for(let i=0;i<80;i++) ins.run(`a${i}`,'X','A');
    ins.run('b','Y','B');
    ins.run('legacy-null','X',null as unknown as string); ins.run('legacy-empty','X',''); ins.run('legacy-space','X',' '); ins.run('legacy-tab','X','\t');
    const before = db.prepare('select id,quantity,account,instrument_id from executions order by id').all();
    db.close();
    async function runMigrationWorkers(failBeforeGate = false): Promise<void> {
      const gate = new SharedArrayBuffer(8), shared = new Int32Array(gate);
      const workers: { worker: Worker; message?: string; error?: Error; exit?: number; exited: Promise<void> }[] = [];
      try {
        for (let i=0;i<2;i++) {
          const worker = new Worker(new URL(import.meta.url),{workerData:{path,gate,failBeforeGate:failBeforeGate && i===0}});
          const entry: (typeof workers)[number] = {worker, exited: Promise.resolve()};
          entry.exited = new Promise<void>(resolve => worker.once('exit',code => {entry.exit=code; resolve();}));
          worker.on('error',error=>{entry.error=error;});
          worker.on('message',message=>{entry.message=String(message);});
          workers.push(entry);
        }
        const deadline=Date.now()+5000;
        while (Atomics.load(shared,0)<2) {
          const failed=workers.find(w=>w.error || w.exit !== undefined);
          if (failed) throw new Error(`worker before gate: ${failed.error?.message ?? `exit ${failed.exit}`}`);
          if (Date.now()>deadline) throw new Error('worker gate timeout');
          await new Promise(r=>setTimeout(r,2));
        }
        Atomics.store(shared,1,1); Atomics.notify(shared,1,2);
        await Promise.all(workers.map(w=>w.exited));
        for (const w of workers) { assert.equal(w.error,undefined); assert.equal(w.exit,0); assert.equal(w.message,'ok'); }
      } finally {
        Atomics.store(shared,1,1); Atomics.notify(shared,1,2);
        await Promise.all(workers.map(async w=>{ if(w.exit===undefined) await w.worker.terminate(); await w.exited; }));
      }
    }
    await assert.rejects(runMigrationWorkers(true), /worker before gate/);
    await runMigrationWorkers();
    const d = new DatabaseSync(path);
    try {
      initializeSqlite(d); initializeSqlite(d);
      assert.deepEqual(d.prepare('select id,quantity,account,instrument_id from executions order by id').all(),before);
      assert.equal(d.prepare('select count(*) n from schema_migrations where version=24').get()?.n,1);
      for (const m of SQLITE_MIGRATIONS.slice(0,23)) assert.equal(d.prepare('select checksum from schema_migrations where version=?').get(m.version)?.checksum,m.checksum);
      const index = new RecallEvidenceIndex(d);
      assert.deepEqual(index.tokens().filter(t=>t.instrument==='X').map(t=>t.account),['','\t',' ','A']);
      const A={account:'A',instrument:'X'}, B={account:'B',instrument:'Y'};
      let a=index.token(A), b=index.token(B); const oldA=a, oldB=b;
      assert.equal(index.publish(a,[{episodeId:'e',digest:'a'.repeat(64),executionCount:80}]),true);
      assert.equal(index.publish(b,[{episodeId:'f',digest:'c'.repeat(64),executionCount:1}]),true);
      assert.equal(index.read(A,'e',a).status,'ready');
      assert.equal(index.fail(a,'late'),false);
      withSqliteTransaction(d,()=>d.prepare("update executions set quantity='2' where id='a0'").run());
      a=index.token(A); b=index.token(B); assert(a.version>oldA.version); const stale = index.read(B,'f',oldB); assert.equal(stale.status,'updating'); if (stale.status !== 'updating') throw new Error('Expected stale status'); assert.equal(stale.reason,'stale-facts');
      assert.equal(index.publish(oldA,[]),false); assert.equal(index.fail(oldA,'old'),false);
      assert.equal(index.publish(a,[{episodeId:'e',digest:'b'.repeat(64),executionCount:79}]),true);
      assert.deepEqual(index.read(A,'e',a),{status:'ready',token:a,episodeId:'e',digest:'b'.repeat(64),executionCount:79});
      d.prepare("update import_batches set source_name='changed' where id='doc'").run(); assert(index.token(B).version>b.version);
      const beforeRollback=index.token(A); d.exec('begin immediate'); d.prepare("update executions set quantity='3' where id='a0'").run(); assert(index.token(A).version>beforeRollback.version); d.exec('rollback'); assert.deepEqual(index.token(A),beforeRollback);
      d.exec('begin'); const captured=index.capture(()=>({count:d.prepare('select count(*) n from executions').get()?.n})); assert(d.isTransaction); assert.equal(captured.facts.count,85); d.exec('rollback');
      assert.throws(()=>index.capture(()=>{throw new Error('capture error')})); assert.equal(d.isTransaction,false);
      assert.throws(()=>index.capture((()=>Promise.resolve(1)) as unknown as ()=>number), /synchronous/i); assert.equal(d.isTransaction,false);
      d.exec('begin'); assert.throws(()=>index.capture((()=>({then(){}})) as unknown as ()=>number), /synchronous/i); assert(d.isTransaction); d.exec('rollback');
      if (false) {
        // @ts-expect-error capture must reject asynchronous callbacks at type-check time
        index.capture(async () => 1);
      }
      a=index.token(A); assert(index.fail(a,'x'.repeat(600))); assert.equal(index.read(A,'e',a).status,'failed'); assert(!index.pending().some(x=>x.account==='A')); assert(index.retry(A,a)); assert.equal(index.read(A,'e',a).status,'updating');
      d.prepare("delete from executions where account='A' and instrument_id='X'").run(); a=index.token(A); assert(index.publish(a,[])); assert.equal(index.read(A,'e',a).status,'missing'); assert(index.tokens().some(x=>x.account==='A'));
      d.prepare('update recall_evidence_head set facts_version=9007199254740991').run(); assert.throws(()=>d.prepare("update executions set quantity='9' where id='b'").run()); assert.equal(d.prepare("select quantity from executions where id='b'").get()?.quantity,'1');
      const storeDb = new DatabaseSync(join(root,'task1-store.sqlite'));
      const failures: string[] = [];
      try {
        initializeSqlite(storeDb);
        const store = new SqliteStore(storeDb);
        const fill: TradeExecution = { id:'store-fill', instrument:{id:'US:QZTA',symbol:'QZTA',name:'Synthetic Alpha',market:'US',currency:'USD'}, accountId:'a', accountLabel:'A', source:{platform:'tiger',row:0,sourceTimestampText:'fixture-time'}, executedAt:'2027-03-11T14:22:31Z',side:'buy',quantity:'12',price:'17.35',fee:'0' };
        try {
          store.mergeTradeData({executions:[fill]});
          const beforeVersion = new RecallEvidenceIndex(storeDb).token({account:'a',instrument:'US:QZTA'}).version;
          store.reviseTradesDelta({id:'revision',instrumentId:'US:QZTA',accountId:'a',reason:'fee correction',changes:[{before:fill,after:{...fill,fee:'1'}}]});
          assert.equal(store.getExecutions()[0].fee,'1');
          assert(new RecallEvidenceIndex(storeDb).token({account:'a',instrument:'US:QZTA'}).version > beforeVersion);
          assert.equal(storeDb.prepare("select count(*) n from recall_evidence_scopes where account='a' and instrument='US:QZTA'").get()?.n,1);
        } catch (error) { failures.push(`store UPSERT: ${String(error)}`); }
        try {
          const pre = new RecallEvidenceIndex(storeDb).token({account:'a',instrument:'US:QZTA'}).version;
          storeDb.prepare(`insert into executions (id,import_batch_id,instrument_id,account,side,executed_at,quantity,price,fee,currency,trade_nature,simulation_run_id,evidence_json,updated_at)
            select id,import_batch_id,instrument_id,account,side,executed_at,quantity,price,'2',currency,trade_nature,simulation_run_id,evidence_json,current_timestamp from executions where id='store-fill'
            on conflict(id) do update set import_batch_id=excluded.import_batch_id,instrument_id=excluded.instrument_id,account=excluded.account,side=excluded.side,executed_at=excluded.executed_at,quantity=excluded.quantity,price=excluded.price,fee=excluded.fee,currency=excluded.currency,trade_nature=excluded.trade_nature,simulation_run_id=excluded.simulation_run_id,evidence_json=excluded.evidence_json,updated_at=excluded.updated_at`).run();
          assert.equal(store.getExecutions()[0].fee,'2');
          assert(new RecallEvidenceIndex(storeDb).token({account:'a',instrument:'US:QZTA'}).version > pre);
          assert.equal(storeDb.prepare("select count(*) n from recall_evidence_scopes where account='a' and instrument='US:QZTA'").get()?.n,1);
        } catch (error) { failures.push(`SQL UPSERT: ${String(error)}`); }
        try {
          const empty = {...fill,id:'empty-fill',accountId:'',executedAt:'2027-03-12T14:22:31Z',source:{...fill.source,row:1}};
          const legacy = {...empty,id:'null-fill',executedAt:'2027-03-13T14:22:31Z',source:{...fill.source,row:2}};
          store.mergeTradeData({executions:[empty,legacy]});
          storeDb.prepare("update executions set account=null where id='null-fill'").run();
          const executions=store.getExecutions().filter(x=>x.id==='empty-fill'||x.id==='null-fill');
          assert.equal(executions.length,2); assert(executions.every(x=>x.accountId===''));
          const episodes=buildTradeEpisodes(executions); assert(episodes.length>0); assert(episodes.every(x=>x.accountId===''));
          const idx=new RecallEvidenceIndex(storeDb), scope={account:'',instrument:'US:QZTA'}, token=idx.token(scope);
          assert.equal(idx.tokens().filter(t=>t.account==='' && t.instrument===scope.instrument).length,1);
          assert(idx.publish(token,[{episodeId:episodes[0].id,digest:'d'.repeat(64),executionCount:2}]));
          assert.equal(idx.read(scope,episodes[0].id,token).status,'ready');
          for (const account of [' ','\t']) { store.mergeTradeData({executions:[{...fill,id:`space-${account.charCodeAt(0)}`,accountId:account,executedAt:'2027-03-14T14:22:31Z',source:{...fill.source,row:account.charCodeAt(0)}}]}); assert.equal(idx.token({account,instrument:scope.instrument}).account,account); assert(idx.tokens().some(t=>t.account===account)); }
        } catch (error) { failures.push(`empty account: ${String(error)}`); }
        try {
          storeDb.prepare('update recall_evidence_head set facts_version=9007199254740991').run();
          const beforeFact = storeDb.prepare("select quantity from executions where id='store-fill'").get();
          assert.throws(()=>storeDb.prepare("update or ignore executions set quantity='9' where id='store-fill'").run(), /overflow/i);
          assert.deepEqual(storeDb.prepare("select quantity from executions where id='store-fill'").get(), beforeFact);
          assert.equal(new RecallEvidenceIndex(storeDb).token({account:'a',instrument:'US:QZTA'}).version, Number.MAX_SAFE_INTEGER);
        } catch (error) { failures.push(`OR IGNORE overflow: ${String(error)}`); }
      } finally { storeDb.close(); }
      assert.deepEqual(failures,[]);
      console.log('GREEN: store revision, SQL UPSERT, empty account and OR IGNORE overflow abort');
      console.log('GREEN: migration concurrency/checksums, epoch/CAS, 80→79 manual summaries, cross-scope history, rollback, capture, retry, delete-empty and overflow');
    } finally { d.close(); }
  } finally { if (db.isOpen) db.close(); }
}
