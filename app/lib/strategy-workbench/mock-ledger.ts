import type { ExperimentSnapshot } from './domain';
export type LedgerAsset = { id:string; name:string; currency:string };
export type LedgerTrade = { id:string; assetId:string; day:string; side:'buy'|'sell'; quantity:number; price:number; fee:number };
export type LedgerQuote = { assetId:string; day:string; close:number|null; open?:number; high?:number; low?:number; reason?:string };
export type LedgerPlan = { id:string; day:string; description:string; updates:{day:string;status:'待执行'|'部分执行'|'已执行'|'已过期';reason:string}[] };
export type LedgerBook = { combinationId:string; configuration: { capital:number; currency:string; feePercent:number; slippagePercent:number; shareRule:'whole'|'fractional'; strategyId:string; strategyVersion:string }; assets:LedgerAsset[]; trades:LedgerTrade[]; quotes:LedgerQuote[]; plans?:LedgerPlan[] };
export type MockLedgerInput = { inputVersion:1; experimentId:string; dataVersion:string; books:LedgerBook[] };
export function validateLedger(raw:string, experiment:ExperimentSnapshot):MockLedgerInput {
  try {
    const x:MockLedgerInput = JSON.parse(raw);
    if (x.inputVersion!==1 || x.experimentId!==experiment.id || !x.dataVersion || x.dataVersion!==experiment.dataVersion || !Array.isArray(x.books) || x.books.length!==experiment.combinations.length) throw Error();
    const ids=new Set<string>();
    for(const book of x.books) {
      const c=experiment.combinations.find(v=>v.id===book.combinationId); const cfg=book.configuration;
      if(!c || ids.has(book.combinationId) || !cfg || cfg.capital!==c.capital || cfg.currency!==c.currency || cfg.feePercent!==c.feePercent || cfg.slippagePercent!==c.slippagePercent || cfg.shareRule!==c.shareRule || cfg.strategyId!==c.strategy.id || cfg.strategyVersion!==c.strategy.version) throw Error();
      ids.add(book.combinationId);
      if(!Array.isArray(book.assets)||!Array.isArray(book.trades)||!Array.isArray(book.quotes)) throw Error();
      const assetIds=new Set<string>(); for(const a of book.assets) {if(!a.id||!a.name||a.currency!==c.currency||assetIds.has(a.id)) throw Error(); assetIds.add(a.id);}
      const tradeIds=new Set<string>(); for(const t of book.trades) { if(!t.id||tradeIds.has(t.id)||!assetIds.has(t.assetId)||!validDate(t.day,experiment)||!['buy','sell'].includes(t.side)||!Number.isFinite(t.quantity)||t.quantity<=0||!Number.isFinite(t.price)||t.price<=0||!Number.isFinite(t.fee)||t.fee<0||Math.abs(t.fee-t.quantity*t.price*c.feePercent/100)>1e-8||(c.shareRule==='whole'&&!Number.isInteger(t.quantity))) throw Error(); tradeIds.add(t.id); }
      if(book.plans !== undefined) { if(!Array.isArray(book.plans)) throw Error(); const planIds=new Set<string>(); for(const p of book.plans) { if(!p.id||planIds.has(p.id)||!validDate(p.day,experiment)||!p.description||!Array.isArray(p.updates)) throw Error(); planIds.add(p.id); let last=p.day; for(const u of p.updates) { if(!validDate(u.day,experiment)||u.day<last||!['待执行','部分执行','已执行','已过期'].includes(u.status)||!u.reason) throw Error(); last=u.day; } } }
      const quoteIds=new Set<string>(); for(const q of book.quotes) {const key=q.assetId+'|'+q.day; if(!assetIds.has(q.assetId)||!validDate(q.day,experiment)||quoteIds.has(key)||(q.close!==null&&(!Number.isFinite(q.close)||q.close<0))||(q.close===null&&!q.reason)) throw Error(); if ([q.open,q.high,q.low].some(v=>v!==undefined) && (q.close===null || ![q.open,q.high,q.low].every(v=>typeof v==='number' && Number.isFinite(v) && v>=0) || q.high!<Math.max(q.open!,q.close) || q.low!>Math.min(q.open!,q.close))) throw Error(); quoteIds.add(key);}
    }
    return x;
  } catch { throw new Error('实验数据不完整或与配置不一致，请检查数据后重新读取。'); }
}
function validDate(day:string,e:ExperimentSnapshot) { return /^\d{4}-\d{2}-\d{2}$/.test(day)&&day>=e.t0&&day<=e.actualEnd; }
export function calculateLedger(book:Pick<LedgerBook,'assets'|'trades'|'quotes'|'plans'>, capital:number, cutoff:string, executionThrough:string) {
  let cash=capital, realized=0, fee=0, closedTrades=0;
  const states=new Map(book.assets.map(a=>[a.id,{quantity:0,cost:0,realized:0,fee:0}]));
  const events=book.trades.filter(t=>t.day<=cutoff&&t.day<=executionThrough).slice().sort((a,b)=>a.day.localeCompare(b.day));
  for(const t of events) { const s=states.get(t.assetId)!; const amount=t.quantity*t.price; fee+=t.fee;s.fee+=t.fee;
    if(t.side==='buy') {cash-=amount+t.fee;s.quantity+=t.quantity;s.cost+=amount;}
    else {if(t.quantity>s.quantity+1e-9) throw new Error('实验成交数据不完整，请检查数据后重新读取。'); const basis=s.cost*t.quantity/s.quantity; const profit=amount-basis; s.quantity-=t.quantity;s.cost-=basis;s.realized+=profit;realized+=profit;cash+=amount-t.fee;closedTrades++;}
  }
  let holdingsValue=0, unrealized=0, unknown=false;
  const holdings:{name:string;value:number}[]=[];
  const contributions=book.assets.map(a=>{const s=states.get(a.id)!; const q=book.quotes.find(q=>q.assetId===a.id&&q.day===cutoff); const missing=s.quantity>0&&(!q||q.close===null); if(missing) {unknown=true;return {id:a.id,name:a.name,value:null,reason:q?.reason||`${cutoff} ${a.name}估值缺失`};} const market=s.quantity*(q?.close??0); const gain=market-s.cost; holdingsValue+=market;unrealized+=gain; if(s.quantity>0) holdings.push({name:a.name,value:market});return {id:a.id,name:a.name,value:s.realized+gain-s.fee};});
  const limit = cutoff < executionThrough ? cutoff : executionThrough;
  const plans=(book.plans ?? []).filter(p=>p.day<=limit).map(p=>{const update=p.updates.filter(u=>u.day<=limit).at(-1); return {id:p.id,day:p.day,status:update?.status ?? '待执行',description:p.description + (update ? ` · ${update.reason}` : '')};});
  return {plans,cash,value:unknown?null:cash+holdingsValue,holdingsValue:unknown?null:holdingsValue,realized,unrealized:unknown?null:unrealized,fee,closedTrades,holdings,contributions,events};
}
