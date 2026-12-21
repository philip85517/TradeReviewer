import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { createBusinessReadPort } from './test-support/business-read-port';

describe('business read port', () => {
  it('pairs source trades and fees and aggregates beyond the first page', async () => {
    const db=new DatabaseSync(':memory:');
    db.exec(`CREATE TABLE import_batches(id TEXT,record_count INTEGER,reconciliation_json TEXT); CREATE TABLE instruments(id TEXT,symbol TEXT,name TEXT,market TEXT); CREATE TABLE executions(id TEXT,simulation_run_id TEXT,account TEXT,instrument_id TEXT,side TEXT,executed_at TEXT,quantity TEXT,price TEXT,fee TEXT,currency TEXT,evidence_json TEXT,created_at TEXT,trade_nature TEXT); INSERT INTO instruments VALUES ('CN-SH:1','1','name','CN-SH');`);
    const insert=db.prepare('INSERT INTO executions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
    for(let i=0;i<7;i++) for(const [role,side,price,fee] of [['entry','buy','10','1'],['exit','sell','15','2']]) insert.run(`${i}-${role}`,`run${i}`,'account','CN-SH:1',side,`2020-01-0${role==='entry'?1:2}`, '2',price,fee,'CNY',JSON.stringify({source:{platform:'tradingview',simulationRunId:`run${i}`,simulationTradeId:'1',simulationRole:role,fileName:`source_2026-01-0${i+1}.csv`},accountLabel:'account'}),'2026-01-01','simulation');
    const port=createBusinessReadPort(db),context={signal:new AbortController().signal};
    const p=await port.readPracticePage({from:'',to:'',market:'all',accountId:'all',search:'',sort:'date-asc',pageIndex:1,pageSize:6},context);
    expect(p.totalCount).toBe(7); expect(p.rows.map(r=>r.sequence)).toEqual([1,1,1,1,1,1]); expect(p.rows).toHaveLength(6); expect(p.scopeNet).toEqual({state:'known',value:{amount:'49',currency:'CNY'}});
    const d=await port.readPracticeDetail(p.rows[0].key,context); expect(d.pairs.rows[0].net).toEqual({state:'known',value:{amount:'7',currency:'CNY'}}); expect(d.financial.unrealizedGross).toEqual({state:'known',value:{amount:'0',currency:'CNY'}}); expect(d.endValuation.state).toBe('unknown');
    await expect(port.readPracticePage({...p.query,from:'2026-02-30'},context)).rejects.toMatchObject({code:'contract'}); await expect(port.readPracticePage({...p.query,from:'2026-01-01',to:''},context)).rejects.toMatchObject({code:'contract'}); expect(d.actions).toHaveLength(3); expect(d.actions.every(a=>!a.available)).toBe(true);
    db.prepare("UPDATE executions SET fee='-1' WHERE id='0-entry'").run();
    // Same connection writes do not advance data_version: instantiate a fresh reader.
    const changed=await createBusinessReadPort(db).readPracticePage(p.query,context); expect(changed.rows[0].net.state).toBe('unknown'); db.close();
  });
});
