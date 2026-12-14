import { calculateLedger, validateLedger, type MockLedgerInput } from './mock-ledger';
import { tradingDays } from './repository';
import type { ExperimentSnapshot } from './domain';

export type RevealRequest = { expectedRevealRevision:number; operationId:string; action:'advance'|'reveal' };
export type RevealedLedger = { datasetId:string; experimentId:string; dataVersion:string; revealRevision:number; marketThrough:string; ledger:MockLedgerInput; reveals:{revision:number;day:string;action:'advance'|'reveal';operationId:string}[] };
export type ProgressiveLedgerSource = { read(experiment:ExperimentSnapshot):Promise<RevealedLedger>; revealNext(experiment:ExperimentSnapshot,request:RevealRequest,signal?:AbortSignal):Promise<RevealedLedger> };
const error = () => new Error('实验数据不完整或与配置不一致，请检查数据后重新读取。');
const text = (v:unknown): v is string => typeof v === 'string' && v.length > 0;
const finite = (v:unknown): v is number => typeof v === 'number' && Number.isFinite(v);
function shape(v:unknown, required:string[], optional:string[] = []): asserts v is Record<string, any> {
 if (!v || typeof v !== 'object' || Array.isArray(v) || Object.getPrototypeOf(v)!==Object.prototype || required.some(k=>!Object.hasOwn(v,k)) || Object.keys(v).some(k=>!required.includes(k)&&!optional.includes(k))) throw error();
}
function eq(a:unknown,b:unknown):boolean {
 if(a===b) return true;
 if(Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length===b.length && a.every((item,i)=>eq(item,b[i]));
 if(!a || !b || typeof a!=='object' || typeof b!=='object') return false;
 const left=a as Record<string,unknown>, right=b as Record<string,unknown>; const keys=Object.keys(left);
 return keys.length===Object.keys(right).length && keys.every(key=>Object.hasOwn(right,key) && eq(left[key],right[key]));
}
export function validateRevealedLedger(value:unknown, experiment:ExperimentSnapshot, previous?:RevealedLedger):RevealedLedger {
 try {
  const start=tradingDays.indexOf(experiment.t0), end=tradingDays.indexOf(experiment.actualEnd);
  if(start<0 || end<start || !text(experiment.id) || !text(experiment.dataVersion) || !Array.isArray(experiment.combinations) || !experiment.combinations.length) throw error();
  const days=tradingDays.slice(start,end+1), ids=new Set<string>();
  for(const c of experiment.combinations) {if(!text(c.id)||ids.has(c.id)||!text(c.currency)||!text(c.strategy?.id)||!text(c.strategy?.version)||!finite(c.capital)||c.capital<=0||!finite(c.feePercent)||c.feePercent<0||!finite(c.slippagePercent)||c.slippagePercent<0||!['whole','fractional'].includes(c.shareRule)) throw error(); ids.add(c.id);}
  shape(value,['datasetId','experimentId','dataVersion','revealRevision','marketThrough','ledger','reveals']);
  if(!text(value.datasetId)||value.experimentId!==experiment.id||value.dataVersion!==experiment.dataVersion||!Number.isSafeInteger(value.revealRevision)||value.revealRevision<0||value.revealRevision>=days.length||value.marketThrough!==days[value.revealRevision]||!Array.isArray(value.reveals)||value.reveals.length!==value.revealRevision) throw error();
  const ops=new Set<string>();
  value.reveals.forEach((r:unknown,i:number)=>{shape(r,['revision','day','action','operationId']); if(r.revision!==i+1||r.day!==days[i+1]||!['advance','reveal'].includes(r.action)||!text(r.operationId)||r.operationId.length>256||ops.has(r.operationId)) throw error(); ops.add(r.operationId);});
  const l=value.ledger; shape(l,['inputVersion','experimentId','dataVersion','books']); if(!Array.isArray(l.books)) throw error();
  const date=(v:unknown)=>text(v)&&days.includes(v)&&v<=value.marketThrough;
  for(const b of l.books) {
   shape(b,['combinationId','configuration','assets','trades','quotes'],['plans']); shape(b.configuration,['capital','currency','feePercent','slippagePercent','shareRule','strategyId','strategyVersion']);
   const c=b.configuration; if(!text(b.combinationId)||![c.capital,c.feePercent,c.slippagePercent].every(finite)||![c.currency,c.shareRule,c.strategyId,c.strategyVersion].every(text)||!Array.isArray(b.assets)||!Array.isArray(b.trades)||!Array.isArray(b.quotes)||(b.plans!==undefined&&!Array.isArray(b.plans))) throw error();
   for(const a of b.assets) {shape(a,['id','name','currency']); if(![a.id,a.name,a.currency].every(text)) throw error();}
   let last=''; for(const t of b.trades) {shape(t,['id','assetId','day','side','quantity','price','fee']); if(![t.id,t.assetId,t.side].every(text)||!date(t.day)||t.day===experiment.t0||t.day<last||![t.quantity,t.price,t.fee].every(finite)) throw error(); last=t.day;}
   for(const q of b.quotes) {shape(q,['assetId','day','close'],['reason','open','high','low']); if(!text(q.assetId)||!date(q.day)||(q.close!==null&&!finite(q.close))||(q.reason!==undefined&&typeof q.reason!=='string')) throw error();}
   for(const p of b.plans??[]) {shape(p,['id','day','description','updates']); if(!text(p.id)||!text(p.description)||!date(p.day)||!Array.isArray(p.updates)) throw error(); for(const u of p.updates) {shape(u,['day','status','reason']); if(!date(u.day)||!text(u.status)||!text(u.reason)) throw error();}}
   for(const a of b.assets) if(!b.quotes.some((q:any)=>q.assetId===a.id)&&!b.trades.some((t:any)=>t.assetId===a.id)) throw error();
  }
  const ledger=validateLedger(JSON.stringify(l),experiment);
  for(const b of ledger.books) {
   let cash=b.configuration.capital; const quantities=new Map(b.assets.map(a=>[a.id,0]));
   for(const t of b.trades) {const q=quantities.get(t.assetId)!; const amount=t.quantity*t.price, fee=amount*b.configuration.feePercent/100; if(!Number.isFinite(amount)||!Number.isFinite(fee)||Math.abs(t.fee-fee)>Number.EPSILON*8*Math.max(Math.abs(t.fee),Math.abs(fee))) throw error(); if(t.side==='buy') {cash-=amount+t.fee; quantities.set(t.assetId,q+t.quantity);} else {if(t.quantity>q) throw error(); cash+=amount-t.fee; quantities.set(t.assetId,q-t.quantity);} if(!Number.isFinite(cash)||cash < 0||!Number.isFinite(quantities.get(t.assetId))) throw error();}
   for(const day of days.slice(0,value.revealRevision+1)) {const r=calculateLedger(b,b.configuration.capital,day,day); if(![r.cash,r.realized,r.fee].every(Number.isFinite)||[r.value,r.holdingsValue,r.unrealized,...r.contributions.map(x=>x.value)].some(x=>x!==null&&!Number.isFinite(x))) throw error();}
  }
  if(previous) {
   const old=validateRevealedLedger(previous,experiment);
   // Previously absent OHLC can be supplied once, without changing any known field.
   // Existing OHLC, when present, is always compared exactly as before.
   const comparable=structuredClone(value) as RevealedLedger;
   old.ledger.books.forEach((book,i)=>book.quotes.forEach((q,j)=>{
    const next=comparable.ledger.books[i]?.quotes[j];
    if(next && q.open===undefined && next.open!==undefined) {
      delete next.open; delete next.high; delete next.low;
    }
   }));
   if(old.datasetId!==value.datasetId||old.revealRevision>value.revealRevision||!eq(old.reveals,value.reveals.slice(0,old.revealRevision))) throw error();
   if(old.revealRevision===value.revealRevision && !eq(old,comparable)) throw error();
   if(old.ledger.books.length!==ledger.books.length) throw error();
   old.ledger.books.forEach((b,i)=>{const n=comparable.ledger.books[i]; if(!n||b.combinationId!==n.combinationId||!eq(b.configuration,n.configuration)) throw error(); for(const key of ['assets','trades','quotes'] as const) {if(!eq(b[key],n[key].slice(0,b[key].length))) throw error(); const additions=n[key].slice(b[key].length); if(key!=='assets' && additions.some(x=>'day' in x && x.day<=old.marketThrough)) throw error();} const plans=b.plans??[], newPlans=n.plans??[]; if(plans.length>newPlans.length) throw error(); plans.forEach((p,j)=>{const np=newPlans[j]; if(!np||!eq({...p,updates:[]},{...np,updates:[]})||!eq(p.updates,np.updates.slice(0,p.updates.length))||np.updates.slice(p.updates.length).some(u=>u.day<=old.marketThrough)) throw error();}); if(newPlans.slice(plans.length).some(p=>p.day<=old.marketThrough)) throw error();});
  }
  return structuredClone(value) as RevealedLedger;
 } catch { throw error(); }
}
