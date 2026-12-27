import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RecallEvidencePublication } from '../../lib/recall/evidence-publication';
import type { RecallEvidenceSummary, RecallEvidenceToken } from '../../lib/recall/evidence-contracts';
import type { TradeEpisode } from '../../lib/trades/types';
import type { SqliteHttpClient } from '../../lib/storage/sqlite-http-client';

type Client = Pick<SqliteHttpClient,'getRecallEvidence'|'retryRecallEvidence'>;
type State = {status:'unavailable'|'loading'|'failed';reason:string} | {status:'ready';digest:string;executionCount:number};
const same=(a:RecallEvidenceToken,b:RecallEvidenceToken)=>a.instance===b.instance&&a.rule===b.rule&&a.version===b.version&&a.account===b.account&&a.instrument===b.instrument;
export function useEvidenceSummary(publication:RecallEvidencePublication | undefined, episode:TradeEpisode | undefined, client:Client, reload:()=>void | Promise<void>): State & {retry:()=>void;reload:()=>void} {
 const token=episode && publication?.tokenFor(episode);
 const key=useMemo(()=>({publication,episode,token}),[publication,episode,token]);
 const identity=useRef<typeof key | null>(null);
 const [stored,setStored]=useState<{key:typeof key;state:State}>({key,state:{status:'loading',reason:'preparing'}});
 const [attempt,setAttempt]=useState(0);
 const callbacks=useRef({client,reload});
 const retryKey=useRef<typeof key | undefined>(undefined);
 const seq=useRef(0);
 // Reloading replaces the publication object. Do not start another bootstrap
 // for the same unresolved episode when that replacement is still stale.
 const staleEpisode=useRef<string | null>(null);
 useLayoutEffect(()=>{
  identity.current=key;
  return ()=>{identity.current=null;};
 },[key]);
 useLayoutEffect(()=>{callbacks.current={client,reload};},[client,reload]);
 const isCurrent=useCallback(()=>identity.current===key && !!episode && !!token && publication?.tokenFor(episode)===token,[key,episode,publication,token]);
 const reloadSafe=useCallback(()=>{
  if(!isCurrent()) return;
  const sequence=seq.current;
  const failed=(error:unknown)=>{
   if(isCurrent() && sequence===seq.current) setStored({key,state:{status:'failed',reason:String(error)}});
  };
  try { Promise.resolve(callbacks.current.reload()).catch(failed); } catch(error) { failed(error); }
 },[key,isCurrent]);
 useEffect(()=>{
  const sequence=++seq.current; const controller=new AbortController(); let timer:ReturnType<typeof setTimeout> | undefined; let deadline:ReturnType<typeof setTimeout> | undefined; const start=Date.now();
  const active=()=>isCurrent() && sequence===seq.current && !controller.signal.aborted;
  if(!episode || !token || !isCurrent()) return;
  const scope={account:token.account,instrument:token.instrument};
  const set=(state:State)=>{if(active()) { if(state.status !== 'loading' && deadline) { clearTimeout(deadline); deadline=undefined; } setStored({key,state}); }};
  deadline=setTimeout(()=>{if(active()) {set({status:'failed',reason:'background-not-ready'}); controller.abort();}},10000);
  const run=async()=>{
   try {
    if(retryKey.current===key) { retryKey.current=undefined; await callbacks.current.client.retryRecallEvidence(scope,token,controller.signal); if (!active()) return; }
    const poll=async():Promise<void>=>{
     if(!active()) return;
     const result:RecallEvidenceSummary=await callbacks.current.client.getRecallEvidence(scope,episode.id,token,controller.signal);
     if(!active()) return;
     if(result.token.account!==token.account || result.token.instrument!==token.instrument) {
      set({status:'failed',reason:'token-mismatch'});
      return;
     }
     if(result.status==='updating' && result.reason==='stale-facts') {
      set({status:'failed',reason:'stale-facts'});
      if(staleEpisode.current!==episode.id){
       staleEpisode.current=episode.id;
       try {await callbacks.current.reload();} catch(e){set({status:'failed',reason:String(e)});}
      }
      return;
     }
     if(!same(result.token,token)) {set({status:'failed',reason:'token-mismatch'});return;}
     if(result.status==='ready') {if(result.episodeId!==episode.id) {set({status:'failed',reason:'episode-mismatch'});return;} staleEpisode.current=null;set({status:'ready',digest:result.digest,executionCount:result.executionCount});return;}
     if(result.status==='updating') {if(Date.now()-start>=10000){set({status:'failed',reason:'background-not-ready'});return;} set({status:'loading',reason:result.reason}); timer=setTimeout(()=>{void poll().catch(e=>set({status:'failed',reason:String(e)}));},250);return;}
     set({status:'failed',reason:result.reason});
    };
    await poll();
   } catch(e) {set({status:'failed',reason:String(e)});}
  };
  void run();
  return ()=>{controller.abort();if(timer) clearTimeout(timer);if(deadline) clearTimeout(deadline);};
 },[key,attempt,episode,isCurrent,token]);
 const state:State=!token ? {status:'unavailable',reason:'unavailable'} : stored.key===key ? stored.state : {status:'loading',reason:'preparing'};
 return {...state,retry:()=>{
  if(!isCurrent()) return;
  seq.current++;
  retryKey.current=key;
  setStored({key,state:{status:'loading',reason:'preparing'}});
  setAttempt(x=>x+1);
 },reload:reloadSafe};
}
