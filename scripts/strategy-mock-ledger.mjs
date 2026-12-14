import {tradingDays} from '../app/lib/strategy-workbench/repository.ts';
import {validateLedger, calculateLedger} from '../app/lib/strategy-workbench/mock-ledger.ts';

const error = () => new Error('实验数据不完整或与配置不一致，请检查数据后重新读取。');
const text = v => typeof v === 'string' && v.length > 0;
function days(e) {
 if (!e || !text(e.id) || !text(e.dataVersion) || !Array.isArray(e.combinations) || !e.combinations.length) throw error();
 const start=tradingDays.indexOf(e.t0), end=tradingDays.indexOf(e.actualEnd);
 if(start<0 || end<start) throw error();
 const ids=new Set();
 for(const c of e.combinations) {
  if(!c || !text(c.id) || ids.has(c.id) || !text(c.currency) || !text(c.strategy?.id) || !text(c.strategy?.version) || !Number.isFinite(c.capital) || c.capital<=0 || !Number.isFinite(c.feePercent) || c.feePercent<0 || !Number.isFinite(c.slippagePercent) || c.slippagePercent<0 || !['whole','fractional'].includes(c.shareRule)) throw error();
  ids.add(c.id);
 }
 return tradingDays.slice(start,end+1);
}
function serializable(v) {
 if(v===null || typeof v==='string' || typeof v==='boolean') return true;
 if(typeof v==='number') return Number.isFinite(v);
 if(Array.isArray(v)) return v.every(serializable);
 if(typeof v==='object') return Object.values(v).every(serializable);
 return false;
}
// Validate raw primitive types before JSON serialization or projection.
function validateRawFields(ledger) {
 if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger) || ledger.inputVersion !== 1 || !text(ledger.experimentId) || !text(ledger.dataVersion) || !Array.isArray(ledger.books)) throw error();
 for (const b of ledger.books) {
  if (!b || typeof b !== 'object' || Array.isArray(b) || !text(b.combinationId) || !b.configuration || typeof b.configuration !== 'object' || Array.isArray(b.configuration)) throw error();
  const c=b.configuration;
  if (![c.capital,c.feePercent,c.slippagePercent].every(v=>typeof v==='number' && Number.isFinite(v)) || !text(c.currency) || !text(c.shareRule) || !text(c.strategyId) || !text(c.strategyVersion)) throw error();
  if (!Array.isArray(b.assets) || !Array.isArray(b.trades) || !Array.isArray(b.quotes) || (b.plans !== undefined && !Array.isArray(b.plans))) throw error();
  for (const a of b.assets) if (!a || !text(a.id) || !text(a.name) || !text(a.currency)) throw error();
  for (const t of b.trades) if (!t || !text(t.id) || !text(t.assetId) || !text(t.day) || !text(t.side) || ![t.quantity,t.price,t.fee].every(v=>typeof v==='number' && Number.isFinite(v))) throw error();
  for (const q of b.quotes) if (!q || !text(q.assetId) || !text(q.day) || !(q.close===null || (typeof q.close==='number' && Number.isFinite(q.close))) || (q.reason !== undefined && typeof q.reason !== 'string')) throw error();
  for (const p of b.plans ?? []) {
   if (!p || !text(p.id) || !text(p.day) || !text(p.description) || !Array.isArray(p.updates)) throw error();
   for (const u of p.updates) if (!u || !text(u.day) || !text(u.status) || !text(u.reason)) throw error();
  }
 }
}
export function validateServerLedger(ledger, experiment, through=experiment?.actualEnd) {
 try {
  const calendar=days(experiment); if(!calendar.includes(through) || !serializable(ledger)) throw error();
  validateRawFields(ledger);
  const value=validateLedger(JSON.stringify(ledger),experiment);
  for(const b of value.books) {
   const quantities=new Map(b.assets.map(a=>[a.id,0])); let cash=b.configuration.capital;
   for(const x of [...b.trades,...b.quotes,...(b.plans??[]),...(b.plans??[]).flatMap(p=>p.updates)]) if(!calendar.includes(x.day) || x.day>through) throw error();
   const trades=b.trades.slice().sort((a,b)=>a.day.localeCompare(b.day));
   for(const t of trades) {
    if(t.day===experiment.t0) throw error();
    const qty=quantities.get(t.assetId); const amount=t.quantity*t.price;
    const expectedFee=amount*b.configuration.feePercent/100;
    if(!Number.isFinite(amount) || !Number.isFinite(expectedFee) || Math.abs(t.fee-expectedFee)>Number.EPSILON*8*Math.max(Math.abs(t.fee),Math.abs(expectedFee))) throw error();
    if(t.side==='buy') {cash-=amount+t.fee; quantities.set(t.assetId,qty+t.quantity);} else {if(qty<=0 || t.quantity>qty) throw error(); cash+=amount-t.fee; quantities.set(t.assetId,qty-t.quantity);}
    if(!Number.isFinite(cash) || cash < -Number.EPSILON*8*Math.max(b.configuration.capital,Math.abs(amount),Math.abs(t.fee)) || !Number.isFinite(quantities.get(t.assetId))) throw error();
   }
   for(const day of calendar.filter(d=>d<=through)) {
    const result=calculateLedger(b,b.configuration.capital,day,day);
    if(result.value===null || !Number.isFinite(result.value) || !Number.isFinite(result.cash) || !Number.isFinite(result.realized) || !Number.isFinite(result.unrealized) || !Number.isFinite(result.fee) || result.cash < -Number.EPSILON*8*b.configuration.capital) throw error();
   }
  }
  return value;
 } catch { throw error(); }
}
export function buildMockLedger(experiment) {
 try {
  const calendar=days(experiment);
  const books=experiment.combinations.map(c=>{
   const asset={id:`sample-${c.id}`,name:'示例证券',currency:c.currency};
   const price=c.capital/(10*(1+c.slippagePercent/100)*(1+c.feePercent/100));
   const execution=price*(1+c.slippagePercent/100);
   const quantity=c.shareRule==='whole'?1:0.5;
   const trades=calendar.length>1?[{id:`buy-${c.id}`,assetId:asset.id,day:calendar[1],side:'buy',quantity,price:execution,fee:quantity*execution*c.feePercent/100}]:[];
   return {combinationId:c.id,configuration:{capital:c.capital,currency:c.currency,feePercent:c.feePercent,slippagePercent:c.slippagePercent,shareRule:c.shareRule,strategyId:c.strategy.id,strategyVersion:c.strategy.version},assets:[asset],trades,quotes:calendar.map((day,i)=>({assetId:asset.id,day,close:price*(1+i*0.01)})),plans:[{id:`plan-${c.id}`,day:calendar[0],description:'候选计划',updates:calendar.length>1?[{day:calendar[1],status:'已执行',reason:'示例成交'}]:[]}]};
  });
  return validateServerLedger({inputVersion:1,experimentId:experiment.id,dataVersion:experiment.dataVersion,books},experiment);
 } catch { throw error(); }
}
export function revealedLedger(ledger, experiment, through) {
 const full=validateServerLedger(ledger,experiment); if(!days(experiment).includes(through)) throw error();
 const books=full.books.map(b=>{
  const trades=b.trades.filter(t=>t.day<=through).map(({id,assetId,day,side,quantity,price,fee})=>({id,assetId,day,side,quantity,price,fee}));
  const quotes=b.quotes.filter(q=>q.day<=through).map(({assetId,day,close,reason})=>reason===undefined?{assetId,day,close}:{assetId,day,close,reason});
  const visible=new Set([...trades,...quotes].map(x=>x.assetId));
  const assets=b.assets.filter(a=>visible.has(a.id)).map(({id,name,currency})=>({id,name,currency}));
  const plans=b.plans?.filter(p=>p.day<=through).map(({id,day,description,updates})=>({id,day,description,updates:updates.filter(u=>u.day<=through).map(({day,status,reason})=>({day,status,reason}))}));
  return {combinationId:b.combinationId,configuration:((({capital,currency,feePercent,slippagePercent,shareRule,strategyId,strategyVersion})=>({capital,currency,feePercent,slippagePercent,shareRule,strategyId,strategyVersion}))(b.configuration)),assets,trades,quotes,...(plans===undefined?{}:{plans})};
 });
 return validateServerLedger({inputVersion:1,experimentId:full.experimentId,dataVersion:full.dataVersion,books},experiment,through);
}
