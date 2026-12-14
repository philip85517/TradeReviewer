import { expect, it } from 'vitest';
import { calculateLedger, validateLedger } from './mock-ledger';
const assets = ['甲','乙','丙'].map(id => ({id,name:id,currency:'CNY'}));
const trades = [
 ...assets.map(a => ({id:`buy-${a.id}`,assetId:a.id,day:'2024-06-17',side:'buy' as const,quantity:10,price:100,fee:1})),
 {id:'sell-甲',assetId:'甲',day:'2024-06-19',side:'sell' as const,quantity:10,price:112,fee:1.12},
 {id:'sell-丙',assetId:'丙',day:'2024-06-20',side:'sell' as const,quantity:10,price:101,fee:1.01},
];
const quotes = Object.entries({'2024-06-14':[100,100,100],'2024-06-17':[100,100,100],'2024-06-18':[110,90,100.1],'2024-06-19':[112,95,100.1],'2024-06-20':[112,94,101]}).flatMap(([day,prices])=>assets.map((a,i)=>({assetId:a.id,day,close:prices[i]})));
it('calculates one ledger at each cutoff without future fills',()=>{
 const input={assets,trades,quotes}; const r=calculateLedger(input,10000,'2024-06-19','2024-06-20');
 expect(r.cash).toBeCloseTo(8115.88); expect(r.value).toBeCloseTo(10066.88); expect(r.fee).toBeCloseTo(4.12); expect(r.events).toHaveLength(4); expect(r.contributions.map(x=>x.value)).toEqual([expect.closeTo(117.88),expect.closeTo(-51),expect.closeTo(0)]);
 const earlier=calculateLedger(input,10000,'2024-06-18','2024-06-20'); expect(earlier.value).toBeCloseTo(9998); expect(earlier.events).toHaveLength(3); expect(earlier.fee).toBe(3);
});
it('keeps known items and cash when a held asset has no valuation',()=>{
 const r=calculateLedger({assets,trades,quotes:quotes.map(q=>q.assetId==='乙'&&q.day==='2024-06-19'?{...q,close:null}:q)},10000,'2024-06-19','2024-06-20'); expect(r.cash).toBeCloseTo(8115.88); expect(r.value).toBeNull(); expect(r.unrealized).toBeNull(); expect(r.contributions[0].value).toBeCloseTo(117.88); expect(r.contributions[1].value).toBeNull(); expect(r.contributions[2].value).toBeCloseTo(0);
});
it('rejects mismatched versions, duplicate events and invalid fees',()=>{
 const c={id:'K',capital:10000,currency:'CNY',feePercent:.1,slippagePercent:0,shareRule:'whole',strategy:{id:'s',version:'1'}};const ex={id:'e',dataVersion:'v',t0:'2024-06-14',actualEnd:'2024-06-20',combinations:[c]} as never;
 const book={combinationId:'K',configuration:{capital:10000,currency:'CNY',feePercent:.1,slippagePercent:0,shareRule:'whole',strategyId:'s',strategyVersion:'1'},assets,trades,quotes}; const valid={inputVersion:1,experimentId:'e',dataVersion:'v',books:[book]};expect(()=>validateLedger(JSON.stringify(valid),ex)).not.toThrow();
 for(const bad of [{...valid,dataVersion:''},{...valid,experimentId:'wrong'},{...valid,books:[{...book,trades:[...trades,trades[0]]}]},{...valid,books:[{...book,trades:[{...trades[0],fee:2}]}]},{...valid,books:[{...book,combinationId:'other'}]}]) expect(()=>validateLedger(JSON.stringify(bad),ex)).toThrow('实验数据');
});
it('exposes only plan states known at each execution cutoff', () => {
 const book={assets,trades,quotes,plans:[{id:'plan-a',day:'2024-06-14',description:'候选甲',updates:[{day:'2024-06-17',status:'部分执行' as const,reason:'成交一部分'},{day:'2024-06-19',status:'已过期' as const,reason:'收盘未完成'}]}]};
 expect(calculateLedger(book,10000,'2024-06-18','2024-06-20').plans[0]).toMatchObject({status:'部分执行',description:'候选甲 · 成交一部分'});
 expect(calculateLedger(book,10000,'2024-06-19','2024-06-20').plans[0]).toMatchObject({status:'已过期',description:'候选甲 · 收盘未完成'});
 expect(calculateLedger(book,10000,'2024-06-19','2024-06-18').plans[0].status).toBe('部分执行');
});
