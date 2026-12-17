import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
const { openSqliteDatabase } = vi.hoisted(()=>({openSqliteDatabase:vi.fn()}));
vi.mock("../../../../db/sqlite", async importOriginal=>({...await importOriginal<typeof import('../../../../db/sqlite')>(),openSqliteDatabase}));
import { initializeSqlite } from "../../../../db/sqlite";
import { SqliteStore } from "../../../lib/storage/sqlite-store";
import { GET, POST } from "./route";
const databases: DatabaseSync[]=[];
afterEach(()=>{databases.splice(0).forEach(db=>db.close());vi.clearAllMocks();});
it("validates scope over HTTP, returns conflict for stale input, and reads the audit",async()=>{
 const db=new DatabaseSync(':memory:');databases.push(db);initializeSqlite(db);openSqliteDatabase.mockReturnValue(db);
 const execution={id:'a',instrument:{id:'US:QZTA',symbol:'QZTA',name:'Synthetic Alpha',market:'US',currency:'USD'},accountId:'a',accountLabel:'A',executedAt:'2027-03-11T14:22:31Z',side:'buy' as const,quantity:'12',price:'17.35',fee:'0',source:{platform:'tiger',row:0}};
 new SqliteStore(db).mergeTradeData({executions:[execution]});
 const request=(body:unknown)=>new Request('http://localhost/api/storage/trade-revisions',{method:'POST',body:JSON.stringify(body)});
 const body={id:'repair',instrumentId:'US:QZTA',accountId:'a',reason:'核对',changes:[{before:execution,after:{...execution,quantity:'24'}}]};
 expect((await POST(request({...body,accountId:'other'}))).status).toBe(400);
 expect((await POST(request(body))).status).toBe(200);
 expect((await POST(request(body))).status).toBe(200);
 expect((await POST(request({...body,id:'stale'}))).status).toBe(409);
 const history=await GET(new Request('http://localhost/api/storage/trade-revisions?instrumentId=US:QZTA'));
 expect(history.headers.get('cache-control')).toBe('no-store');expect(await history.json()).toHaveLength(1);
 expect((await POST(new Request('http://localhost',{method:'POST',body:'{'}))).status).toBe(400);
});

it("accepts explicit unknown fees and precise source timestamps over HTTP", async () => {
 const db=new DatabaseSync(':memory:');databases.push(db);initializeSqlite(db);openSqliteDatabase.mockReturnValue(db);
 const execution={id:'unknown',instrument:{id:'US:QZTA',symbol:'QZTA',name:'Synthetic Alpha',market:'US',currency:'USD'},accountId:'a',accountLabel:'A',executedAt:'2027-03-11T14:22:31Z',side:'buy' as const,quantity:'12',price:'17.35',fee:'0',source:{platform:'manual',row:0,feeStatus:'unknown' as const,timePrecision:'second' as const,sourceTimestampText:'2027/03/11 10:22:31',sourceTimezone:'America/New_York'}};
 const store=new SqliteStore(db);store.mergeTradeData({executions:[execution]});
 const request=(body:unknown)=>new Request('http://localhost/api/storage/trade-revisions',{method:'POST',body:JSON.stringify(body)});
 const response=await POST(request({id:'unknown-edit',instrumentId:'US:QZTA',accountId:'a',reason:'核对时间',changes:[{before:execution,after:{...execution,executedAt:'2027-03-11T14:30:00Z',source:{...execution.source,timePrecision:'second',sourceTimestampText:'2027-03-11 10:30:00'}}}]}));
 expect(response.status).toBe(200);
 expect(store.getExecutions()[0]?.source.feeStatus).toBe('unknown');
});

it("opts into current delta while default and other parameters remain full on retries", async () => {
 const db=new DatabaseSync(':memory:');databases.push(db);initializeSqlite(db);openSqliteDatabase.mockReturnValue(db);
 const execution={id:'a',instrument:{id:'US:QZTA',symbol:'QZTA',name:'Synthetic Alpha',market:'US',currency:'USD'},accountId:'a',accountLabel:'A',executedAt:'2027-03-11T14:22:31Z',side:'buy' as const,quantity:'12',price:'17.35',fee:'0',source:{platform:'tiger',row:0}};
 const other={...execution,id:'other'};new SqliteStore(db).mergeTradeData({executions:[execution,other]});
 const req=(body:unknown,query='')=>new Request('http://localhost/api/storage/trade-revisions'+query,{method:'POST',body:JSON.stringify(body)});
 const body={id:'delta',instrumentId:'US:QZTA',accountId:'a',reason:'fix',changes:[{before:execution,after:{...execution,fee:'1'}}]};
 const first=await POST(req(body,'?result=changes'));expect(first.headers.get('cache-control')).toBe('no-store');expect(await first.json()).toMatchObject({upserts:[{id:'a',fee:'1'}],removedIds:[]});
 for (const query of ['', '?result=other']) {
   const full = await POST(req(body, query));
   expect(full.status).toBe(200);
   expect(await full.json()).toMatchObject({ executions: [{ id: 'a', fee: '1' }, { id: 'other' }] });
 }
 const changed={...body,id:'later',changes:[{before:{...execution,fee:'1'},after:{...execution,fee:'2'}}]};expect((await POST(req(changed))).status).toBe(200);
 const retry = await POST(req(body, '?result=changes'));
 expect(retry.status).toBe(200);
 expect(await retry.json()).toMatchObject({ upserts: [{ id: 'a', fee: '2' }], removedIds: [] });
 expect((await POST(req({...body,id:'delete',changes:[{before:{...execution,fee:'2'},after:null}]}))).status).toBe(200);
 expect(await (await POST(req(body,'?result=changes'))).json()).toMatchObject({upserts:[],removedIds:['a']});
});

it("returns delta errors and rolls back when audit insertion fails", async () => {
 const db=new DatabaseSync(':memory:');databases.push(db);initializeSqlite(db);openSqliteDatabase.mockReturnValue(db);
 const execution={id:'a',instrument:{id:'US:QZTA',symbol:'QZTA',name:'Synthetic Alpha',market:'US',currency:'USD'},accountId:'a',accountLabel:'A',executedAt:'2027-03-11T14:22:31Z',side:'buy' as const,quantity:'12',price:'17.35',fee:'0',source:{platform:'tiger',row:0}};
 const store=new SqliteStore(db);store.mergeTradeData({executions:[execution]});
 const req=(body:unknown)=>new Request('http://localhost/api/storage/trade-revisions?result=changes',{method:'POST',body:JSON.stringify(body)});
 const body={id:'fail',instrumentId:'US:QZTA',accountId:'a',reason:'fix',changes:[{before:execution,after:null}]};
 expect((await POST(req({...body,accountId:'bad'}))).status).toBe(400);
 expect((await POST(req({...body,changes:[{before:{...execution,fee:'9'},after:null}]}))).status).toBe(409);
 db.exec("create trigger reject_revision before insert on trade_revisions begin select raise(abort, 'audit unavailable'); end");
 const response=await POST(req(body));expect(response.status).toBe(503);expect(response.headers.get('cache-control')).toBe('no-store');expect(store.getExecutions()).toEqual([execution]);expect(store.getTradeRevisions('US:QZTA')).toEqual([]);
});
