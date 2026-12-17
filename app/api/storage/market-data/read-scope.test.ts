import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
const holder = vi.hoisted(() => ({ db: null as DatabaseSync | null }));
vi.mock('../../../../db/sqlite', () => ({ openSqliteDatabase: () => holder.db }));
import { GET } from './route';
import { getSqliteStore } from '../../../lib/storage/sqlite-store';

it('reads only the target instrument and interval while preserving route results', async () => {
  const db = new DatabaseSync(':memory:'); holder.db = db;
  try {
    db.exec(`create table instruments(id text, symbol text, name text, market text, currency text, metadata_json text, localized_name_json text);
      create table interval_coverage(instrument_id text, interval text, adjustment_mode text, details_json text);
      create table daily_candles(instrument_id text, date text);
      create table coverage(instrument_id text, adjustment_mode text, details_json text, start_date text, end_date text);
      create table market_candles(instrument_id text, interval text, timestamp text);
      create table provider_symbols(instrument_id text, provider text, provider_symbol text, metadata_json text);`);
    const ins=db.prepare('insert into instruments values(?,?,?,?,?,?,?)');
    ins.run('US:A','A','A','US','USD',null,null); ins.run('US:B','B','B','US','USD',null,null);
    const add=db.prepare('insert into interval_coverage values(?,?,?,?)');
    const segment=(interval:string)=>JSON.stringify([{interval,requestedStart:'2025-01-01',requestedEnd:'2025-01-02',status:'complete'}]);
    add.run('US:A','1D','raw',segment('1D'));add.run('US:A','1h','raw',segment('1h'));add.run('US:B','1D','raw',segment('1D'));
    const original=db.prepare.bind(db); const observed:Record<string,number>={};
    const spy=vi.spyOn(db,'prepare').mockImplementation((sql:string)=>{const stmt=original(sql); if (!/from (instruments|interval_coverage)/i.test(sql)) return stmt; return new Proxy(stmt,{get(target,key){if(key==='all') return (...args:SQLInputValue[])=>{const rows=target.all(...args); observed[sql.includes('interval_coverage')?'coverage':'instruments']=rows.length; return rows};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value}})});
    try {
      const req=(query:string)=>GET(new Request('http://localhost/api/storage/market-data?'+query));
      const response=await req('instrumentId=US%3AA&interval=1D&dailyOnly=true'); expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({dailyCandles:[], intervalCoverage:[{instrumentId:'US:A',interval:'1D',status:'complete'}],coverage:[]});
      expect(observed).toEqual({instruments:1,coverage:1});
      const hourly=await req('instrumentId=US%3AA&interval=1h');expect(hourly.status).toBe(200);expect(await hourly.json()).toMatchObject({intervalCoverage:[{instrumentId:'US:A',interval:'1h'}]});
      expect((await req('instrumentId=US%3Aunknown&interval=1D')).status).toBe(404);
      expect((await req('instrumentId=US%3AA&interval=invalid')).status).toBe(400);
      expect((await req('instrumentId=US%3AA&provider=tencent&interval=1D')).status).toBe(400);
      const provider=await req('instrumentId=US%3AA&provider=tencent');expect(await provider.json()).toEqual({providerSymbol:null});
      expect(getSqliteStore(db).getIntervalCoverage()).toHaveLength(3);
    } finally {spy.mockRestore()}
  } finally { holder.db=null; db.close() }
});
