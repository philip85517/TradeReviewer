import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { initializeSqlite } from "../../../db/sqlite";
import { SqliteStore } from "./sqlite-store";
import type { TradeExecution } from "../trades/types";
const instrument = { id: "US:QZTA", symbol: "QZTA", name: "Synthetic Alpha", market: "US", currency: "USD" };
const execution: TradeExecution = { id: "original", instrument, accountId: "a", accountLabel: "账户A", source: { platform: "tiger", row: 0, sourceTimestampText: "fixture timestamp" }, executedAt: "2027-03-11T14:22:31Z", side: "buy", quantity: "12", price: "17.35", fee: "0" };
const databases: DatabaseSync[] = [];
afterEach(() => databases.splice(0).forEach((db) => db.close()));
function setup() { const db = new DatabaseSync(":memory:"); databases.push(db); initializeSqlite(db); const store = new SqliteStore(db); store.mergeTradeData({ executions: [execution] }); return { store, db }; }
it("reads the complete execution list only for the response and rejects an ID in another scope", () => {
  const { store } = setup();
  store.mergeTradeData({ executions: [{ ...execution, id: "other", accountId: "b" }] });
  const reads = vi.spyOn(store, "getExecutions");
  expect(() => store.reviseTrades({ id: "collision", instrumentId: instrument.id, accountId: "a", reason: "补录", changes: [{ before: null, after: { ...execution, id: "other" } }] })).toThrow(/conflict/i);
  reads.mockClear();
  const result = store.reviseTrades({ id: "scoped-read", instrumentId: instrument.id, accountId: "a", reason: "修正", changes: [{ before: execution, after: { ...execution, fee: "1" } }] });
  expect(result.executions).toHaveLength(2);
  expect(reads).toHaveBeenCalledTimes(1);
});
it("atomically revises, records original evidence, and makes retries idempotent", () => {
  const { store } = setup();
  const input = { id: "request-1", instrumentId: instrument.id, accountId: "a", reason: "核对原凭证数量", changes: [{ before: execution, after: { ...execution, quantity: "24" } }] };
  store.reviseTrades(input); store.reviseTrades(input);
  expect(store.getExecutions()[0].quantity).toBe("24");
  expect(store.getTradeRevisions(instrument.id)).toHaveLength(1);
  expect(store.getTradeRevisions(instrument.id)[0].changes[0].before).toEqual(execution);
  expect(() => store.reviseTrades({ ...input, id: "stale" })).toThrow(/conflict/i);
  expect(() => store.reviseTrades({ ...input, reason: "重用请求号" })).toThrow(/conflict/i);
});
it("rejects off-scope, invalid, and mixed stale changes without partial writes", () => {
  const { store } = setup();
  const base = { id: "bad", instrumentId: instrument.id, accountId: "a", reason: "修正" };
  expect(() => store.reviseTrades({ ...base, changes: [{ before: execution, after: { ...execution, accountId: "b" } }] })).toThrow();
  expect(() => store.reviseTrades({ ...base, changes: [{ before: execution, after: { ...execution, quantity: "-1" } }] })).toThrow();
  expect(() => store.reviseTrades({ ...base, changes: [{ before: null, after: { ...execution, id: "new" } }, { before: { ...execution, price: "999" }, after: null }] })).toThrow();
  expect(store.getExecutions()).toEqual([execution]); expect(store.getTradeRevisions(instrument.id)).toEqual([]);
});
it("supports explicit additions and removals while retaining their audit trail", () => {
  const { store } = setup();
  store.reviseTrades({ id: "add", instrumentId: instrument.id, accountId: "a", reason: "补录", changes: [{ before: null, after: { ...execution, id: "added", side: "sell", executedAt: "2027-03-12T15:01:17Z" } }] });
  store.reviseTrades({ id: "remove", instrumentId: instrument.id, accountId: "a", reason: "重复记录", changes: [{ before: execution, after: null }] });
  expect(store.getExecutions().map((e) => e.id)).toEqual(["added"]); expect(store.getTradeRevisions(instrument.id)).toHaveLength(2);
});
it("allows a historically revised empty account to receive a supplement but rejects an unknown account", () => {
  const { store } = setup();
  store.reviseTrades({ id: "empty", instrumentId: instrument.id, accountId: "a", reason: "删除", changes: [{ before: execution, after: null }] });
  const supplement = { ...execution, id: "restored" };
  expect(() => store.reviseTrades({ id: "unknown", instrumentId: instrument.id, accountId: "unknown", reason: "补录", changes: [{ before: null, after: { ...supplement, accountId: "unknown" } }] })).toThrow(/account/i);
  expect(store.reviseTrades({ id: "restore", instrumentId: instrument.id, accountId: "a", reason: "补录", expectedScope: [], changes: [{ before: null, after: supplement }] }).executions).toEqual([supplement]);
});
it("rolls back the execution edit if recording the audit fails", () => {
  const { store, db } = setup();
  db.exec("create trigger reject_revision before insert on trade_revisions begin select raise(abort, 'audit unavailable'); end");
  expect(() => store.reviseTrades({ id: "atomic", instrumentId: instrument.id, accountId: "a", reason: "核对", changes: [{ before: execution, after: null }] })).toThrow();
  expect(store.getExecutions()).toEqual([execution]);
});
it("rejects a changed scope snapshot and forged instrument identity", () => {
  const { store } = setup();
  const input = { id:"scope", instrumentId:instrument.id, accountId:"a", reason:"补充文件", expectedScope:[], changes:[{before:null,after:{...execution,id:"supplement"}}] };
  expect(()=>store.reviseTrades(input)).toThrow(/conflict/i);
  expect(()=>store.reviseTrades({...input,expectedScope:[execution],changes:[{before:null,after:{...execution,id:"supplement",instrument:{...instrument,symbol:"AAPL"}}}]})).toThrow(/Invalid/);
  store.reviseTrades({...input,expectedScope:[execution]});
  store.reviseTrades({...input,expectedScope:[execution]});
  expect(store.getExecutions()).toHaveLength(2);
  expect(store.getTradeRevisions(instrument.id)).toHaveLength(1);
});
it("does not let localized display metadata create a revision conflict", () => {
  const { store } = setup();
  const localizedName = {
    name: "科尔特瓦",
    locale: "zh-CN" as const,
    source: "tencent",
    resolvedAt: "2026-07-29T00:00:00.000Z",
  };
  const displaySnapshot = {
    ...execution,
    instrument: { ...instrument, localizedName },
  };

  store.mergeTradeData({
    instruments: [{ ...instrument, localizedName }],
    executions: [],
  });

  expect(store.getExecutions()[0]?.instrument.localizedName).toEqual(localizedName);
  store.reviseTrades({
    id: "localized-display",
    instrumentId: instrument.id,
    accountId: "a",
    reason: "修正数量",
    expectedScope: [displaySnapshot],
    changes: [{
      before: displaySnapshot,
      after: { ...displaySnapshot, quantity: "200" },
    }],
  });
  expect(store.getExecutions()[0]?.quantity).toBe("200");

  expect(() => store.reviseTrades({
    id: "localized-stale",
    instrumentId: instrument.id,
    accountId: "a",
    reason: "使用旧交易快照",
    changes: [{
      before: displaySnapshot,
      after: { ...displaySnapshot, quantity: "300" },
    }],
  })).toThrow(/conflict/i);
});

it("delta covers edits additions and removals without full reads", () => {
 const {store}=setup(); const reads=vi.spyOn(store,"getExecutions");
 const added={...execution,id:"added"};
 const r=store.reviseTradesDelta({id:"delta",instrumentId:instrument.id,accountId:"a",reason:"fix",changes:[{before:execution,after:{...execution,fee:"1"}},{before:null,after:added}]});
 expect(r.upserts.map(x=>x.id).sort()).toEqual(["added","original"]); expect(r.removedIds).toEqual([]); expect(reads).not.toHaveBeenCalled();
 const d=store.reviseTradesDelta({id:"delete",instrumentId:instrument.id,accountId:"a",reason:"fix",changes:[{before:added,after:null}]}); expect(d.removedIds).toEqual(["added"]);
});
it("delta retries read current rows and do not add audits", () => {
 const {store}=setup(); const input={id:"old",instrumentId:instrument.id,accountId:"a",reason:"fix",changes:[{before:execution,after:{...execution,fee:"1"}}]};
 store.reviseTradesDelta(input); store.reviseTradesDelta({...input,id:"new",changes:[{before:{...execution,fee:"1"},after:{...execution,fee:"2"}}]});
 expect(store.reviseTradesDelta(input).upserts[0].fee).toBe("2");
 store.reviseTradesDelta({...input,id:"delete",changes:[{before:{...execution,fee:"2"},after:null}]}); expect(store.reviseTradesDelta(input).removedIds).toEqual(["original"]); expect(store.getTradeRevisions(instrument.id)).toHaveLength(3);
});
it("delta conflicts and audit failure roll back", () => {
 const {store,db}=setup(); const input={id:"bad-delta",instrumentId:instrument.id,accountId:"a",reason:"fix",changes:[{before:{...execution,fee:"9"},after:null}]};
 expect(()=>store.reviseTradesDelta(input)).toThrow(/conflict/i); db.exec("create trigger reject_delta before insert on trade_revisions begin select raise(abort, 'audit unavailable'); end");
 expect(()=>store.reviseTradesDelta({...input,changes:[{before:execution,after:null}]})).toThrow(); expect(store.getExecutions()).toEqual([execution]); expect(store.getTradeRevisions(instrument.id)).toEqual([]);
});

it('preserves creation time through delta revision, new insert, retry, and atomic audit failure', () => {
 const {store,db}=setup();
 db.prepare("update executions set created_at='2001-02-03 04:05:06' where id=?").run('original');
 const added={...execution,id:'added',side:'sell' as const};
 const request={id:'created-at',instrumentId:instrument.id,accountId:'a',reason:'fee',changes:[{before:execution,after:{...execution,fee:'1'}},{before:null,after:added}]};
 const row=(id:string)=>db.prepare('select * from executions where id=?').get(id);
 store.reviseTradesDelta(request);
 expect(row('original')?.created_at).toBe('2001-02-03 04:05:06');
 expect(row('original')?.fee).toBe('1');
 expect(row('added')?.created_at).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
 const rows=[row('original'),row('added')];store.reviseTradesDelta(request);expect([row('original'),row('added')]).toEqual(rows);expect(store.getTradeRevisions(instrument.id)).toHaveLength(1);
 db.exec("create trigger reject_revision before insert on trade_revisions begin select raise(abort, 'audit unavailable'); end");
 expect(()=>store.reviseTradesDelta({id:'rollback',instrumentId:instrument.id,accountId:'a',reason:'fee',changes:[{before:{...execution,fee:'1'},after:{...execution,fee:'2'}}]})).toThrow(/audit unavailable/);
 expect([row('original'),row('added')]).toEqual(rows);expect(store.getTradeRevisions(instrument.id)).toHaveLength(1);
});
