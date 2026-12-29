'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {initialFullRequest,type FullRequestV1,type FullResultV1} from '../../lib/home/full-contracts';
import {readFull,fullRead,retryFull,repairFull,FullReadError,type FullRefreshStatus} from './full-client';
import type {HomeRequest} from './display-contract';
import { FULL_CONTEXT_KEY } from './full-library';
export { FULL_CONTEXT_KEY };
export type FullMemories=Record<'current'|'historical',FullRequestV1['contribution']>;
export type FullHomeRestore={request:FullRequestV1;memories:FullMemories};
function isRecord(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
function isContribution(value: unknown, mode: keyof FullMemories): value is FullRequestV1['contribution'] {
 if (!isRecord(value) || value.mode !== mode) return false;
 const {category, localOpenOnly, drillMarket, sort, direction, page} = value;
 return typeof category === 'string' && ['all', 'long', 'short', 'ipo'].includes(category)
  && typeof localOpenOnly === 'boolean' && !(mode === 'historical' && localOpenOnly)
  && typeof drillMarket === 'string' && ['all', 'CN', 'HK', 'US'].includes(drillMarket)
  && (sort === 'name' || sort === 'net') && (direction === 'asc' || direction === 'desc')
  && typeof page === 'number' && Number.isInteger(page) && page > 0 && page <= 1_000_000;
}
function isFullRequest(value:unknown):value is FullRequestV1{
 if(!isRecord(value)||value.schema!=='full-home-query-v1'||!isRecord(value.selection)||!isRecord(value.currentPeriod)||!isRecord(value.historyRange)||!isRecord(value.holdings)||!isRecord(value.contribution))return false;
 const mode=value.contribution.mode;
 return (mode==='current'||mode==='historical')&&isContribution(value.contribution,mode);
}
function defaultFullMemories(first:FullRequestV1):FullMemories{
 return {current:{...first.contribution,mode:'current'},historical:{...first.contribution,mode:'historical'}};
}
function mergeInactiveMemory(base:FullMemories,raw:unknown,active:'current'|'historical'):FullMemories{
 if(!isRecord(raw))return base;
 const inactive = active === 'current' ? 'historical' : 'current';
 const memory = raw[inactive];
 return isContribution(memory, inactive) ? {...base, [inactive]: memory} : base;
}
export function restoreFullHomeState(first:FullRequestV1,search:string,readSession:()=>string|null):FullHomeRestore{
 const params=new URLSearchParams(search),defaults=defaultFullMemories(first);
 let explicit:FullRequestV1|null=null;
 try{const encoded=params.get('state');if(encoded){const parsed=JSON.parse(encoded);if(isFullRequest(parsed))explicit=parsed;}}catch{/* A broken URL state falls back to the normal session path. */}
 let request=explicit??first,memories:FullMemories={...defaults};
 if(!explicit){
  try{
   const raw=readSession(),context=raw?JSON.parse(raw):null;
   if(isRecord(context)&&isFullRequest(context.request)){
    request=context.request;
    memories=mergeInactiveMemory(defaults,context.memories,request.contribution.mode);
   }
  }catch{/* Storage and JSON failures must not block URL/default restoration. */}
 }
 try{
  const encoded=params.get('contributionState');
  if(encoded)memories=mergeInactiveMemory(memories,JSON.parse(encoded),request.contribution.mode);
 }catch{/* A broken optional memory link is equivalent to the default memory. */}
 memories[request.contribution.mode]=request.contribution;
 return {request,memories};
}
export function serializeFullHomeState(request:FullRequestV1,memories:FullMemories,first:FullRequestV1):{state:string;contributionState?:string}{
 const inactive=request.contribution.mode==='current'?'historical':'current';
 const defaults=defaultFullMemories(first);
 const state=JSON.stringify(request);
 return JSON.stringify(memories[inactive])===JSON.stringify(defaults[inactive])
  ? {state}
  : {state,contributionState:JSON.stringify({[inactive]:memories[inactive]})};
}
function sameRepairRange(a:FullRequestV1['currentPeriod'],b:FullRequestV1['currentPeriod']){
 return a.from===b.from&&a.to===b.to;
}
export function fullHomeRequest(r:FullRequestV1):HomeRequest {
 const selection=r.selection;
 return {
  ...r.holdings,
  market:selection.market,
  accountId:selection.accountId,
  period:r.currentPeriod,
  filters:{
   assetTypes:selection.assetTypes.map(value=>value==='stock'?'股票':value==='etf'?'ETF':value),
   openOnly:selection.globalOpenOnly,
   review:selection.review,
   ...(selection.nativeCurrency ? {nativeCurrency:selection.nativeCurrency} : {}),
  },
 };
}
type AccountDirectory={core:{accounts:readonly {id:string}[]};accountIdsByMarket:Record<'CN'|'HK'|'US',string[]>};
export function compatibleAccount(result:AccountDirectory,market:FullRequestV1['selection']['market'],accountId:string){return accountId==='all'||(market==='all'?result.core.accounts.some(a=>a.id===accountId):result.accountIdsByMarket[market].includes(accountId))?accountId:'all';}
export function useFullHome(){
 const [result,setResult]=useState<FullResultV1|null>(null),[pending,setPending]=useState(true),[error,setError]=useState<string|null>(null);
 const [marketPending,setMarketPending]=useState(false);
 const [first]=useState(()=>initialFullRequest(new Date(Date.now()+8*3600000).toISOString().slice(0,10)));
 const desired=useRef(first),controller=useRef<AbortController|null>(null),generation=useRef(0),current=useRef(result);
 const recoveryDelay=useRef(0),[autoRecover,setAutoRecover]=useState(false);
 const [refresh,setRefresh]=useState<FullRefreshStatus|null>(null),inFlight=useRef(false);
 const [repairing,setRepairing]=useState(false),[repairMessage,setRepairMessage]=useState<string|null>(null),repairControl=useRef<AbortController|null>(null);
 const memories=useRef<FullMemories>({current:first.contribution,historical:{...first.contribution,mode:'historical'}});
 // Only contribution-originated reads can be retried from the contribution panel.
 const [contributionRequest,setContributionRequest]=useState<FullRequestV1['contribution']|null>(null);
 const abortRead=useCallback(()=>{
  controller.current?.abort();
  ++generation.current;
  inFlight.current=false;
 },[]);
 const acceptResult=useCallback((next:FullResultV1)=>{
  // A failed selection still shows the old period. Retire its feedback only
  // when another range is actually applied. In-flight repairs settle below.
  if(!repairControl.current&&current.current&&!sameRepairRange(current.current.request.currentPeriod,next.request.currentPeriod)){
   setRepairMessage(null);
  }
  current.current=next;
  setResult(next);
 },[]);
 const readSelection=useCallback(async(request:FullRequestV1,reload:boolean)=>{
 const c=new AbortController(),token=++generation.current;
 controller.current?.abort();
 controller.current=c;
 inFlight.current=true;
 desired.current=request;
 const timeout=setTimeout(()=>c.abort('timeout'),15000);
 try{const active=()=>token===generation.current&&!c.signal.aborted;
 const resetAccount=(value:FullRequestV1):FullRequestV1=>({...value,selection:{...value.selection,accountId:'all'},holdings:{...value.holdings,page:1},contribution:{...value.contribution,drillMarket:'all',page:1}});
 const read=async()=>{
  try{return await readFull(request,c.signal,reload?undefined:current.current?.releaseId);}
  catch(e){
   // A removed saved identity cannot return the directory needed for normalisation.
   // Only recover the initial restore, never widen a failed live selection.
   if(!active()||current.current||request.selection.accountId==='all'||!(e instanceof FullReadError)||e.status!==404||e.message!=='账户范围不存在')throw e;
   request=resetAccount(request);desired.current=request;
   return readFull(request,c.signal);
  }
 };
 let next=await read();
 if(!active())return;
 const accountId=compatibleAccount(next,next.request.selection.market,next.request.selection.accountId);
 if(accountId!==next.request.selection.accountId){
  request=resetAccount(next.request);desired.current=request;
  next=await readFull(request,c.signal,next.releaseId);
 }
 if(!active())return;
 if(current.current&&JSON.stringify(current.current.request.selection)!==JSON.stringify(next.request.selection))for(const mode of ['current','historical'] as const)memories.current[mode]={...memories.current[mode],drillMarket:'all',page:1};
 acceptResult(next);
 desired.current=next.request;
 memories.current[next.request.contribution.mode]=next.request.contribution;
 return next.releaseId;}
 catch(e){if(token===generation.current){if(current.current)desired.current=current.current.request;setAutoRecover(!current.current&&e instanceof FullReadError&&e.status===503);if(c.signal.reason==='timeout')setError('读取超时，新选择未应用，请重新读取');else if(!c.signal.aborted)setError(e instanceof Error?e.message:'读取失败');}}
 finally{clearTimeout(timeout);if(token===generation.current){inFlight.current=false;setPending(false);}}},[acceptResult]);
 const load=useCallback((request:FullRequestV1,reload=false,marketSwitch=false,origin?:'contribution')=>{
  setContributionRequest(origin==='contribution'?request.contribution:null);
  setMarketPending(marketSwitch);
  setPending(true);
  setError(null);
  return readSelection(request,reload);
 },[readSelection]);
 useEffect(()=>{const restored=restoreFullHomeState(first,window.location.search,()=>sessionStorage.getItem(FULL_CONTEXT_KEY));memories.current=restored.memories;void readSelection(restored.request,true);return abortRead;},[first,readSelection,abortRead]);
 useEffect(()=>{
  if(result||!error||!autoRecover)return;
  let disposed=false,timer:ReturnType<typeof setTimeout>|undefined,active:AbortController|null=null;
  const schedule=()=>{if(!disposed&&document.visibilityState!=='hidden')timer=setTimeout(check,recoveryDelay.current);};
  const check=async()=>{
   if(disposed||active||document.visibilityState==='hidden')return;
   const control=new AbortController();active=control;
   const timeout=setTimeout(()=>control.abort(),10000);
   try{
    const status=await fullRead<FullRefreshStatus>('status',{},control.signal);
    if(disposed||control.signal.aborted)return;
    setRefresh(status);
    if(status.fullReady&&!inFlight.current){recoveryDelay.current=Math.min(15000,Math.max(2000,recoveryDelay.current*2));void load(desired.current,true);return;}
    if(status.state==='failed'){setAutoRecover(false);setError(status.error??'首页首次构建失败，请重新读取重试');return;}
   }catch{/* A temporary status failure keeps the last honest unavailable state. */}
   finally{clearTimeout(timeout);active=null;}
   recoveryDelay.current=Math.min(15000,Math.max(2000,recoveryDelay.current*2));schedule();
  };
  const visibility=()=>{if(timer)clearTimeout(timer);if(document.visibilityState==='hidden')active?.abort();else void check();};
  document.addEventListener('visibilitychange',visibility);schedule();
  return()=>{disposed=true;if(timer)clearTimeout(timer);active?.abort();document.removeEventListener('visibilitychange',visibility);};
 },[result,error,autoRecover,load]);
 const reload=useCallback(async()=>{setPending(true);setError(null);recoveryDelay.current=0;try{if(refresh?.canRetry)setRefresh(await retryFull());void load(desired.current,true);}catch(e){setPending(false);setError(e instanceof Error?e.message:'重试失败');}},[load,refresh]);
 const followPublication=useCallback(async(acquireSources=false)=>{
  repairControl.current?.abort();const control=new AbortController();repairControl.current=control;setRepairing(true);setRepairMessage('后台处理中，仍显示当前结果');
  const period=desired.current.currentPeriod;
  let rangeNote='';
  try{
   if(acquireSources){const accepted=await repairFull(period.from,control.signal,period.to);setRefresh(accepted);if(accepted.sourceRepairRange?.limited){rangeNote=`本次补齐 ${accepted.sourceRepairRange.from} 至 ${accepted.sourceRepairRange.to} 的逐日行情及期初、当前端点；更早日期请选相应自定义期间。`;setRepairMessage(rangeNote+'后台处理中，仍显示当前结果');}}
   const started=Date.now();let lastRelease=current.current?.releaseId;
   while(!control.signal.aborted&&Date.now()-started<90000){
    const status=await fullRead<FullRefreshStatus>('status',{},control.signal);setRefresh(status);
    if(status.fullReady&&status.fullReleaseId&&status.fullReleaseId!==lastRelease&&!inFlight.current){const loaded=await load(desired.current,true);if(loaded)lastRelease=loaded;}
    const caughtUp=(status.pendingSequence??0)<=(status.publishedSequence??0);
    if(caughtUp&&!status.sourcePending&&status.fullReleaseId===lastRelease&&!inFlight.current&&(status.state==='ready'||status.state==='failed')){
     setRepairMessage(rangeNote+(status.state==='failed'?'部分未补齐，请核对后重试':'已读取最新结果'));
     return;
    }
    await new Promise<void>(resolve=>{const timer=setTimeout(done,1500);function done(){clearTimeout(timer);control.signal.removeEventListener('abort',done);resolve();}control.signal.addEventListener('abort',done,{once:true});});
   }
   if(!control.signal.aborted)setRepairMessage(rangeNote+'后台仍在处理，可稍后重新读取');
  }catch{if(!control.signal.aborted)setRepairMessage(rangeNote+'修复状态暂不可用，请稍后重试');}
  finally{
   if(repairControl.current===control){
    repairControl.current=null;
    if(current.current&&!sameRepairRange(period,current.current.request.currentPeriod))setRepairMessage(null);
    setRepairing(false);
   }
  }
 },[load]);
 useEffect(()=>()=>repairControl.current?.abort(),[]);
 useEffect(()=>{if(repairing||!repairMessage?.startsWith('已读取最新结果'))return;const timer=setTimeout(()=>setRepairMessage(null),2000);return()=>clearTimeout(timer);},[repairing,repairMessage]);
 useEffect(()=>{
  if(!result)return;
  const url=new URL(window.location.href);
  const encoded=serializeFullHomeState(result.request,memories.current,first);
  url.searchParams.set('state',encoded.state);
  if(encoded.contributionState)url.searchParams.set('contributionState',encoded.contributionState);
  else url.searchParams.delete('contributionState');
  const entry={...window.history.state};
  if(entry.tradeHomePosition?.href!==url.href)delete entry.tradeHomePosition;
  window.history.replaceState(entry,'',url);
 },[result,first]);
 const change=useCallback((patch:Partial<HomeRequest>)=>{
  const r=desired.current,applied=current.current;
  const selection:FullRequestV1['selection']={...r.selection,...(patch.market?{market:patch.market}:{}),...(patch.accountId?{accountId:patch.accountId}:{}),...(patch.filters?{assetTypes:patch.filters.assetTypes.map(value=>value==='股票'?'stock':value==='ETF'?'etf':value),globalOpenOnly:patch.filters.openOnly,review:patch.filters.review}: {})};
  if (patch.filters) {
   if (patch.filters.nativeCurrency) selection.nativeCurrency=patch.filters.nativeCurrency;
   else {
    delete selection.nativeCurrency;
   }
  }
  if(applied){
   const visible=applied.request.selection;
   const candidate=patch.market&&!patch.accountId?visible.accountId:selection.accountId;
   selection.accountId=compatibleAccount(applied,selection.market,candidate);
   // The menu still shows the applied market while its replacement loads.
   // An explicit, visible account choice takes precedence over that pending switch.
   if(inFlight.current&&!patch.market&&patch.accountId&&selection.market!==visible.market&&
      selection.accountId!==patch.accountId&&compatibleAccount(applied,visible.market,patch.accountId)===patch.accountId){
    selection.market=visible.market;
    selection.accountId=patch.accountId;
   }
  }
  const holdings={...r.holdings,...Object.fromEntries(Object.entries(patch).filter(([k])=>['query','sort','direction','page'].includes(k)))};
  if(patch.market||patch.accountId||patch.filters||patch.query!==undefined||patch.sort!==undefined||patch.direction!==undefined)holdings.page=1;
  const global=!!(patch.market||patch.accountId||patch.filters);
  void load({...r,selection,currentPeriod:patch.period??r.currentPeriod,holdings,contribution:global?{...r.contribution,drillMarket:'all',page:1}:r.contribution},false,patch.market!==undefined);
 },[load]);
 const contribution=useCallback((next:FullRequestV1['contribution'])=>{const r=desired.current;if(next.mode!==r.contribution.mode)next=memories.current[next.mode];void load({...r,contribution:next},false,false,'contribution');},[load]);
 return {result,pending,contributionRequest:pending||error?contributionRequest:null,marketPending:pending&&!!result&&marketPending,error,change,contribution,memories,load,refresh,reload,repairing,repairMessage,repair:()=>followPublication(true),followPublication:()=>followPublication(false),cancel:()=>{abortRead();desired.current=current.current?.request??first;setPending(false);},request:result?.request??first};
}
