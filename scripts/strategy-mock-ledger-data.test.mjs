import {describe,it,expect} from 'vitest';
import {buildMockLedger,validateServerLedger,revealedLedger} from './strategy-mock-ledger.mjs';
import {calculateLedger} from '../app/lib/strategy-workbench/mock-ledger.ts';
const experiment = () => ({id:crypto.randomUUID(), dataVersion:crypto.randomUUID(), t0:'2024-06-14', actualEnd:'2024-06-19', combinations:[{id:crypto.randomUUID(),capital:100,currency:'USD',feePercent:1,slippagePercent:2,shareRule:'whole',strategy:{id:'a',version:'1'}},{id:crypto.randomUUID(),capital:0.01,currency:'CNY',feePercent:0.5,slippagePercent:1,shareRule:'fractional',strategy:{id:'b',version:'2'}}]});
describe('server ledger',()=>{
 it('preserves configuration and reveals affordable executions',()=>{const e=experiment(), before=structuredClone(e), l=buildMockLedger(e); expect(e).toEqual(before); for(const [i,b] of l.books.entries()){expect(b.configuration.capital).toBe(e.combinations[i].capital); expect(calculateLedger(b,b.configuration.capital,e.t0,e.t0).holdings).toEqual([]); const next=calculateLedger(b,b.configuration.capital,'2024-06-17','2024-06-17'); expect(next.cash).toBeGreaterThanOrEqual(0); expect(next.holdings.length).toBe(1); } expect(l.books[1].trades[0].quantity%1).not.toBe(0); });
 it('clips future identities and detaches prefixes',()=>{const e=experiment(),l=buildMockLedger(e), b=l.books[0]; b.assets.push({id:'future',name:'future',currency:'USD'}); b.quotes.push({assetId:'future',day:'2024-06-19',close:1}); b.plans.push({id:'later',day:'2024-06-19',description:'later',updates:[]}); const original=structuredClone(l), p=revealedLedger(l,e,e.t0); expect(p.books[0].assets.some(a=>a.id==='future')).toBe(false); expect(p.books[0].plans.some(a=>a.id==='later')).toBe(false); expect(p.books[0].plans.flatMap(a=>a.updates)).toEqual([]); p.books[0].assets[0].name='changed'; expect(l).toEqual(original); expect(revealedLedger(l,e,'2024-06-19').books[0].assets.some(a=>a.id==='future')).toBe(true); });
 it('rejects invalid configuration and financial records',()=>{const e=experiment(),l=buildMockLedger(e); expect(()=>buildMockLedger({...e,t0:'2024-06-15'})).toThrow(); expect(()=>buildMockLedger({...e,combinations:[]})).toThrow(); const bad=structuredClone(l); bad.books[0].trades[0].quantity=100000; bad.books[0].trades[0].fee=bad.books[0].trades[0].quantity*bad.books[0].trades[0].price*0.01; expect(()=>validateServerLedger(bad,e)).toThrow(); expect(()=>validateServerLedger(l,e,e.t0)).toThrow(); });
 it('supports end at T0',()=>{const e=experiment(); e.actualEnd=e.t0; const l=buildMockLedger(e); expect(l.books.every(b=>b.trades.length===0)).toBe(true); expect(()=>validateServerLedger(l,e)).not.toThrow();});
});

import {createCatalog,strategyKey} from '../app/lib/strategy-workbench/catalog.ts';
import {tradingDays} from '../app/lib/strategy-workbench/repository.ts';
async function confirmed() {
 const data=new Map(); const catalog=createCatalog({getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)},f=>f());
 let db=await catalog.read(); const keys=db.strategies.map(strategyKey);
 const values=[{capital:'100000',currency:'CNY',feePercent:'0.03',slippagePercent:'0.1',shareRule:'whole'},{capital:'250000',currency:'CNY',feePercent:'0.2',slippagePercent:'0.5',shareRule:'fractional'}];
 db=await catalog.saveDraft({id:crypto.randomUUID(),submissionKey:crypto.randomUUID(),name:'run',step:4,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:keys,funds:Object.fromEntries(keys.map((k,i)=>[k,values[i]])),partial:false},db.revision);
 db=await catalog.confirm(db.drafts[0].id,db.revision); return db.experiments[0];
}
it('preserves confirmed catalog configuration and independent valuation at every cutoff',async()=>{
 const e=await confirmed(), saved=structuredClone(e), ledger=buildMockLedger(e); expect(e).toEqual(saved);
 expect(e.combinations).toHaveLength(2);
 for(const [i,b] of ledger.books.entries()) {
  const c=e.combinations[i]; expect(b.configuration).toEqual({capital:c.capital,currency:c.currency,feePercent:c.feePercent,slippagePercent:c.slippagePercent,shareRule:c.shareRule,strategyId:c.strategy.id,strategyVersion:c.strategy.version});
  const t=b.trades[0]; expect(t.quantity).toBeGreaterThan(0); if(c.shareRule==='fractional') expect(t.quantity%1).not.toBe(0);
  for(const day of tradingDays.filter(d=>d>=e.t0&&d<=e.actualEnd)) {
   const prefix=revealedLedger(ledger,e,day), result=calculateLedger(prefix.books[i],c.capital,day,day);
   const active=day!==e.t0, quote=b.quotes.find(q=>q.day===day);
   const fee=active?t.quantity*t.price*c.feePercent/100:0, cash=c.capital-(active?t.quantity*t.price+fee:0);
   expect(result.cash).toBeCloseTo(cash,10); expect(result.fee).toBeCloseTo(fee,10); expect(result.value).toBeCloseTo(cash+(active?t.quantity*quote.close:0),10);
  }
 }
});
it('rejects tiny overspend, zero-held sale and incorrect tiny fee',()=>{
 const e=experiment(); e.combinations[0].capital=1e-12; e.combinations[0].feePercent=0; e.combinations[0].shareRule='fractional';
 const l=buildMockLedger(e), t=l.books[0].trades[0]; Object.assign(t,{quantity:20,price:1e-13,fee:0}); expect(()=>validateServerLedger(l,e)).toThrow();
 t.side='sell'; t.quantity=5e-10; expect(()=>validateServerLedger(l,e)).toThrow();
 t.side='buy'; t.quantity=1; t.fee=1e-14; expect(()=>validateServerLedger(l,e)).toThrow();
});
it('accepts multiple assets and fractional partial sells, preserving earlier records',()=>{
 const e=experiment(), l=buildMockLedger(e), b=l.books[1], a=b.assets[0];
 b.assets.push({id:'later',name:'later',currency:b.configuration.currency});
 b.quotes.push({assetId:'later',day:'2024-06-18',close:0.0001},{assetId:'later',day:'2024-06-19',close:0.0002});
 const trade=(id,assetId,day,side,quantity,price)=>({id,assetId,day,side,quantity,price,fee:quantity*price*b.configuration.feePercent/100});
 b.trades.push(trade('b2','later','2024-06-18','buy',0.25,0.0001),trade('s1',a.id,'2024-06-18','sell',0.2,b.quotes[2].close));
 b.plans.push({id:'later-plan',day:'2024-06-18',description:'later',updates:[]});
 const original=structuredClone(l), p0=revealedLedger(l,e,e.t0), p1=revealedLedger(l,e,'2024-06-17'), p2=revealedLedger(l,e,'2024-06-18');
 expect(p0.books[1].assets).toEqual(p1.books[1].assets); expect(p1.books[1].trades).toEqual(p2.books[1].trades.filter(t=>t.day<='2024-06-17'));
 expect(p1.books[1].quotes).toEqual(p2.books[1].quotes.filter(q=>q.day<='2024-06-17')); expect(p1.books[1].plans[0].updates).toEqual(p2.books[1].plans[0].updates.filter(u=>u.day<='2024-06-17'));
 expect(p1.books[1].assets.some(x=>x.id==='later')).toBe(false); expect(p1.books[1].plans.some(x=>x.id==='later-plan')).toBe(false); expect(p2.books[1].assets.some(x=>x.id==='later')).toBe(true);
 p2.books[1].trades[0].price=99; expect(l).toEqual(original); expect(p1).toEqual(revealedLedger(l,e,'2024-06-17'));
});
it('rejects invalid date, config, fee and trade ordering; handles tiny whole and fractional capital',()=>{
 const e=experiment(); for(const c of e.combinations) c.capital=1e-12; const l=buildMockLedger(e); expect(l.books[0].trades[0].quantity).toBe(1); expect(l.books[1].trades[0].quantity).toBe(0.5);
 for(const mutate of [x=>x.combinations[0].feePercent=-1,x=>x.combinations[0].capital=NaN,x=>x.combinations[1].id=x.combinations[0].id,x=>x.combinations[0].shareRule='bad',x=>x.actualEnd='2024-06-15']) {const bad=structuredClone(e); mutate(bad); expect(()=>buildMockLedger(bad)).toThrow();}
 for(const mutate of [x=>x.books[0].trades[0].day='2024-06-15',x=>x.books[0].trades[0].day=e.t0,x=>x.books[0].trades[0].fee=NaN,x=>x.books[0].configuration.capital=0,x=>x.books[0].trades[0].side='sell']) {const bad=structuredClone(l); mutate(bad); expect(()=>validateServerLedger(bad,e)).toThrow();}
 expect(()=>revealedLedger(l,e,'2024-06-15')).toThrow();
});

it('rejects nested payloads in projected primitive fields without leaking them',()=>{
 const e=experiment(), original=buildMockLedger(e);
 const mutations=[
  b=>b.assets[0].name={futureAsset:'SECRET'},
  b=>b.plans[0].description={futureAsset:'SECRET'},
  b=>b.plans[0].updates[0].reason=['SECRET'],
  b=>b.quotes[0].reason={futureAsset:'SECRET'},
  b=>b.assets[0].id={futureAsset:'SECRET'},
  b=>b.trades[0].id=['SECRET'],
  b=>b.plans[0].id=['SECRET'],
 ];
 for(const mutate of mutations) {const bad=structuredClone(original); mutate(bad.books[0]); expect(()=>revealedLedger(bad,e,e.t0)).toThrow('实验数据不完整或与配置不一致');}
 const valid=structuredClone(original); valid.books[0].quotes[0].reason='已知报价';
 expect(revealedLedger(valid,e,e.t0).books[0].quotes[0].reason).toBe('已知报价');
 delete valid.books[0].quotes[0].reason; delete valid.books[0].plans;
 expect(revealedLedger(valid,e,e.t0).books[0]).not.toHaveProperty('plans');
});
