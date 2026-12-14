import { expect, it } from 'vitest';
import { validateRevealedLedger } from './revealed-ledger';
import { experiment, initial, next, dynamicJourney } from './progressive-ledger-test-fixtures';
it('accepts a detached progressive prefix and preserves its predecessor',()=>{const a=validateRevealedLedger(initial,experiment); const b=next(); const r=validateRevealedLedger(b,experiment,a); b.ledger.books[0].assets[0].name='changed'; expect(r.ledger.books[0].assets[0].name).toBe('X');});
it('rejects future data, rewritten history, dataset changes and unknown fields',()=>{const prev=validateRevealedLedger(initial,experiment); for(const mutate of [(v:any)=>v.ledger.books[0].quotes[0].close=99,(v:any)=>v.datasetId='other',(v:any)=>v.ledger.books[0].quotes.push({assetId:'x',day:'2024-06-18',close:1}),(v:any)=>v.ledger.books[0].assets[0].secret='future',(v:any)=>v.ledger.books[0].configuration.capital=2]) {const v=next(); mutate(v); expect(()=>validateRevealedLedger(v,experiment,prev)).toThrow();} expect(()=>validateRevealedLedger(initial,experiment,validateRevealedLedger(next(),experiment,prev))).toThrow();});
it('rejects unaffordable buys and even tiny fractional oversells',()=>{for(const trade of [{id:'t',assetId:'x',day:'2024-06-17',side:'buy',quantity:101,price:10,fee:1.01},{id:'s',assetId:'x',day:'2024-06-17',side:'sell',quantity:0.50000000001,price:10,fee:0.0050000000001}]) {const v=next(); if(trade.side==='buy') v.ledger.books[0].trades=[]; (v.ledger.books[0].trades as unknown[]).push(trade); expect(()=>validateRevealedLedger(v,experiment)).toThrow();}});
it('validates an experiment confirmed by the actual catalog with its configured funds',async()=>{
 const {createCatalog}=await import('./catalog'); let raw:string|null=null;
 const catalog=createCatalog({getItem:()=>raw,setItem:(_key,value)=>{raw=value;}},async fn=>fn());
 const state=await catalog.read(); const strategy=state.strategies[0]; const key=`${strategy.id}@${strategy.version}`;
 const draft={id:'dynamic-draft',submissionKey:'dynamic-submit',name:'动态',step:4,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:[key],funds:{[key]:{capital:'120000',currency:'CNY',feePercent:'0.03',slippagePercent:'0.1',shareRule:'whole' as const}},partial:true};
 const saved=await catalog.saveDraft(draft,state.revision); const e=(await catalog.confirm(draft.id,saved.revision)).experiments[0]; const c=e.combinations[0];
 const prefix={datasetId:'actual',experimentId:e.id,dataVersion:e.dataVersion,revealRevision:0,marketThrough:e.t0,reveals:[],ledger:{inputVersion:1,experimentId:e.id,dataVersion:e.dataVersion,books:[{combinationId:c.id,configuration:{capital:c.capital,currency:c.currency,feePercent:c.feePercent,slippagePercent:c.slippagePercent,shareRule:c.shareRule,strategyId:c.strategy.id,strategyVersion:c.strategy.version},assets:[],quotes:[],trades:[]}]}};
 expect(validateRevealedLedger(prefix,e).ledger.books[0].configuration.capital).toBe(120000);
});
it('rejects overlong operation IDs in revealed history',()=>{const v=next(); (v.reveals[0] as {operationId:string}).operationId='x'.repeat(257); expect(()=>validateRevealedLedger(v,experiment)).toThrow();});
it('validates both confirmed books through the first day with independent financial expectations',async()=>{
 const {experiment:e,t0,first}=await dynamicJourney(); const before=validateRevealedLedger(t0,e); const result=validateRevealedLedger(first,e,before);
 expect(e.combinations).toHaveLength(2); expect(e.combinations.map(c=>c.shareRule)).toEqual(['whole','fractional']);
 const {calculateLedger}=await import('./mock-ledger');
 for(const [i,book] of result.ledger.books.entries()) {
  const config=e.combinations[i], trade=book.trades[0], quote=book.quotes.find(q=>q.day===result.marketThrough)!;
  const t0calc=calculateLedger(before.ledger.books[i],config.capital,e.t0,e.t0);
  expect(t0calc.cash).toBe(config.capital); expect(t0calc.holdings).toEqual([]);
  const expectedFee=trade.quantity*trade.price*config.feePercent/100;
  const calc=calculateLedger(book,config.capital,result.marketThrough,result.marketThrough);
  expect(trade.fee).toBeCloseTo(expectedFee,10); expect(calc.cash).toBeCloseTo(config.capital-trade.quantity*trade.price-expectedFee,8);
  expect(calc.holdingsValue).toBeCloseTo(trade.quantity*quote.close!,8);
  expect(book.plans?.[0].updates).toHaveLength(1); expect(before.ledger.books[i].plans?.[0].updates).toHaveLength(0);
  expect(book.plans?.[0].updates[0].day).toBe(result.marketThrough);
 }
 first.ledger.books[0].assets[0].name='mutated'; expect(result.ledger.books[0].assets[0].name).not.toBe('mutated');
});
it('compares object members semantically while keeping array order and rejecting rewrites',()=>{
 const reorder=(value:unknown):unknown=>Array.isArray(value)?value.map(reorder):value && typeof value==='object'?Object.fromEntries(Object.entries(value).reverse().map(([k,v])=>[k,reorder(v)])):value;
 const prior=validateRevealedLedger(initial,experiment);
 expect(()=>validateRevealedLedger(reorder(initial),experiment,prior)).not.toThrow();
 expect(()=>validateRevealedLedger(reorder(next()),experiment,prior)).not.toThrow();
 const latest=validateRevealedLedger(next(),experiment,prior); const changed=next(); changed.ledger.books[0].quotes.reverse();
 expect(()=>validateRevealedLedger(changed,experiment,latest)).toThrow();
 const rewritten=next(); rewritten.ledger.books[0].quotes[0].close=9;
 expect(()=>validateRevealedLedger(rewritten,experiment,prior)).toThrow();
});
it('allows first complete OHLC for an old snapshot while preserving all known history',()=>{
 const old=validateRevealedLedger(initial,experiment);
 const upgraded=structuredClone(initial) as any;
 Object.assign(upgraded.ledger.books[0].quotes[0],{open:9,high:11,low:8});
 expect(()=>validateRevealedLedger(upgraded,experiment,old)).not.toThrow();
 const bad=structuredClone(upgraded); bad.ledger.books[0].quotes[0].close=9;
 expect(()=>validateRevealedLedger(bad,experiment,old)).toThrow();
 const partial=structuredClone(upgraded); delete partial.ledger.books[0].quotes[0].low;
 expect(()=>validateRevealedLedger(partial,experiment,old)).toThrow();
 const altered=structuredClone(upgraded); altered.ledger.books[0].quotes[0].high=12;
 expect(()=>validateRevealedLedger(altered,experiment,validateRevealedLedger(upgraded,experiment))).toThrow();
});
