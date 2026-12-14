import type { ExperimentSnapshot } from './domain';
export const experiment:ExperimentSnapshot = { id:'dynamic/id', submissionKey:'submit', name:'测试实验', t0:'2024-06-14', time:'15:00', timezone:'Asia/Shanghai', market:'A股', universe:'沪深300', nominalEnd:'2024-06-20', actualEnd:'2024-06-20', dataVersion:'mock-1', seenSources:[], combinations:[{id:'a',capital:1000,currency:'CNY',feePercent:0.1,slippagePercent:0.2,shareRule:'fractional',strategy:{id:'s',name:'策略',version:'1',packages:[],executable:true,publishedAt:'2024-06-01'}}] };
export const initial = {datasetId:'dataset',experimentId:'dynamic/id',dataVersion:'mock-1',revealRevision:0,marketThrough:'2024-06-14',reveals:[],ledger:{inputVersion:1,experimentId:'dynamic/id',dataVersion:'mock-1',books:[{combinationId:'a',configuration:{capital:1000,currency:'CNY',feePercent:0.1,slippagePercent:0.2,shareRule:'fractional',strategyId:'s',strategyVersion:'1'},assets:[{id:'x',name:'X',currency:'CNY'}],quotes:[{assetId:'x',day:'2024-06-14',close:10}],trades:[],plans:[]}]}};
export const next = () => {const v=structuredClone(initial); v.revealRevision=1; v.marketThrough='2024-06-17'; (v.reveals as unknown[]).push({revision:1,day:'2024-06-17',action:'advance',operationId:'op'}); v.ledger.books[0].quotes.push({assetId:'x',day:'2024-06-17',close:11}); (v.ledger.books[0].trades as unknown[]).push({id:'t',assetId:'x',day:'2024-06-17',side:'buy',quantity:0.5,price:10,fee:0.005}); return v;};

import { createCatalog, strategyKey } from './catalog';
// Test-only use of the accepted service generator.
import { buildMockLedger, revealedLedger } from '../../../scripts/strategy-mock-ledger.mjs';
export async function dynamicJourney() {
 let raw:string|null=null; const catalog=createCatalog({getItem:()=>raw,setItem:(_key,value)=>{raw=value;}},async fn=>fn());
 let state=await catalog.read(); const selected=state.strategies.map(strategyKey);
 const funds={ [selected[0]]:{capital:'100000',currency:'CNY',feePercent:'0.03',slippagePercent:'0.1',shareRule:'whole' as const}, [selected[1]]:{capital:'80000',currency:'CNY',feePercent:'0.15',slippagePercent:'0.4',shareRule:'fractional' as const} };
 state=await catalog.saveDraft({id:'two-draft',submissionKey:'two-submit',name:'动态双组合',step:4,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected,funds,partial:false},state.revision);
 const experiment=(await catalog.confirm('two-draft',state.revision)).experiments[0]; const full=buildMockLedger(experiment);
 const response=(day:string,revision:number)=>({datasetId:'dynamic-dataset',experimentId:experiment.id,dataVersion:experiment.dataVersion,revealRevision:revision,marketThrough:day,ledger:revealedLedger(full,experiment,day),reveals:revision?[{revision:1,day,action:'advance',operationId:'first'}]:[]});
 return {experiment,t0:response(experiment.t0,0),first:response('2024-06-17',1)};
}
