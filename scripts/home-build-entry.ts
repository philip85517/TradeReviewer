import {buildFullRelease,type FullCapture} from '../app/lib/home/full-projection';
import {BusinessPairingStore} from '../app/lib/home/business-pairing-store';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { HOME_SCHEMA } from '../db/home-schema';
import { initializeSqlite } from '../db/sqlite';
import { readSourceSnapshot } from '../app/lib/home/source';
import { buildRelease } from '../app/lib/home/builder';
import {ProjectionCache} from '../app/lib/home/projection-cache';
import {HomeRefresh} from '../app/lib/home/refresh';
import { HomeStore } from '../app/lib/home/store';
export function buildOnce(path: string, asOf?: string, owner?:string) {
 const db = new DatabaseSync(path); const started = performance.now();
 let phase = 'initialize';
 let standalone:HomeRefresh|undefined;
 try {
  initializeSqlite(db); db.exec(HOME_SCHEMA);
  if(!owner){
   const refresh=new HomeRefresh(db),candidate=randomUUID();
   // The manual rebuild shares the worker's exclusion contract. Its bounded
   // lease is longer because this synchronous command has no heartbeat parent.
   if(!refresh.claim(candidate,Date.now(),30*60000,true))throw new Error('homepage build already leased or awaiting retry');
   owner=candidate;standalone=refresh;
  }else if(!db.prepare('SELECT 1 FROM home_refresh WHERE singleton=1 AND lease_owner=? AND lease_until>?').get(owner,Date.now()))throw new Error('publication lease expired');
  let capture:FullCapture|undefined;
  phase = 'read';
  const source = readSourceSnapshot(db, asOf,s=>{const pairing=new BusinessPairingStore(db);capture={inspections:pairing.readFullInspections(s),financial:pairing.readAll(s)};}); const readMs=performance.now()-started;
  phase = 'diagnostics';
  const interleavedAccountingDiagnostics=new BusinessPairingStore(db).readInterleavedAccountingDiagnostics(source);
  const pairingDiagnostics=new BusinessPairingStore(db).readAll(source);
  const crossZeroDiagnostics=new BusinessPairingStore(db).readCrossZeroDiagnostics(source);
  const crossZeroMoneyDiagnostics=new BusinessPairingStore(db).readCrossZeroMoneyDiagnostics(source);
  const crossZeroCostDiagnostics=new BusinessPairingStore(db).readCrossZeroCostDiagnostics(source);
  const store = new HomeStore(db), expected=store.head();
  const objects={reused:0,built:0},builderTimings:Record<string,number>={};
  phase = 'build';
  const result=buildRelease(source,randomUUID(),{cache:new ProjectionCache(db),reusePublished:false,stats:objects,timings:builderTimings});const computeMs=performance.now()-started-readMs;
  phase = 'full';
  const fullStart = performance.now();
  result.full=buildFullRelease(source,result,capture!);
  const reuseStart = performance.now();
  phase = 'reuse';
  const prepared=store.reuseUnchanged(result);
  const stageStart = performance.now();
  phase = 'stage';
  const {dailyInserts} = store.stage(prepared);
  const publishStart = performance.now();
  phase = 'publish';
  store.publish(result.id,expected,{owner,now:Date.now()});
  const end = performance.now();
  return {
    fullProjectionMs: reuseStart - fullStart, reuseMs: stageStart - reuseStart,
    stageMs: publishStart - stageStart, publishMs: end - publishStart,
    stagedScopes: prepared.scopes.length, dailyInserts,
    interleavedAccountingDiagnostics, pairingDiagnostics, crossZeroDiagnostics, crossZeroMoneyDiagnostics, crossZeroCostDiagnostics, objects, builderTimings, sourceTimings:source.timings, reusedScopes:prepared.reuse?.length??0, release:result.id, classification:source.classification, executions:source.executions.length, instruments:source.instruments.length, candles:source.candles.length, scopes:result.scopes.length+(result.reuse?.length??0),rebuiltScopes:result.scopes.length, dailyRows:result.scopes.reduce((n,s)=>n+s.days.length,0), holdings:result.scopes.find(s=>s.market==='all'&&s.accountId==='all')?.holdings.length, readMs,computeMs,persistMs:end-stageStart,totalMs:end-started };
 } catch (error) {
   if (error instanceof Error) {
    Object.defineProperty(error, 'homePhase', { value: phase, enumerable: false, configurable: true });
    Object.defineProperty(error, 'homeElapsedMs', { value: Math.max(0, performance.now() - started), enumerable: false, configurable: true });
   }
   throw error;
 } finally { try{if(standalone&&owner)standalone.finish(owner);}finally{db.close();} }
}

export function coordinator(path:string){const db=new DatabaseSync(path);initializeSqlite(db);return {db,refresh:new HomeRefresh(db,true),store:new HomeStore(db),close:()=>db.close()};}

export {sourceCompletion} from '../app/lib/home/source-completion';
