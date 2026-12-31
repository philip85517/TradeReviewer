import {fork} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {resolveRuntimeConfig} from './runtime-config.mjs';

const MAX_LOG_BYTES=4096;
const LOG_SCHEMA_VERSION=1;
const RESULT_PREFIX='首页结果已发布:';
const FAILURE_PREFIX='首页后台计算失败:';
const SOURCE_TIMING_KEYS=['executions','statements','instruments','evidenceOverlay','monthlyAndFx','quotes','reviewFacts'];
const BUILDER_TIMING_KEYS=['prepare','fingerprints','objects','aggregate','trades','scopes'];
function errorCategory(error){
 if(error?.name==='AbortError')return 'aborted';
 if(error?.name==='TypeError')return 'type-error';
 if(error?.name==='RangeError')return 'range-error';
 if(error?.name==='SyntaxError')return 'syntax-error';
 if(error?.code==='SQLITE_BUSY'||error?.code==='SQLITE_LOCKED')return 'database-busy';
 return 'error';
}
const FAILURE_STEPS=['initialize','read','diagnostics','build','full','reuse','stage','publish','child-exit','child-signal','settle'];
const FAILURE_REASONS=['lease-expired','heartbeat-rejected','head-changed','release-not-validated','required-full-missing','older-release','database-busy','child-exit','child-signal','settle','error'];
function failureStep(error){
 const value=typeof error?.homePhase==='string'?error.homePhase:typeof error?.step==='string'?error.step:'unknown';
 return FAILURE_STEPS.includes(value)?value:'unknown';
}
function sqliteBusyReason(error){
 const errcode=Number(error?.errcode) & 255;
 return error?.code==='SQLITE_BUSY'||error?.code==='SQLITE_LOCKED'||(error?.code==='ERR_SQLITE_ERROR'&&(errcode===5||errcode===6));
}
function failureReason(error){
 if(sqliteBusyReason(error))return 'database-busy';
 const message=String(error?.message||'').trim().toLowerCase();
 if(message==='publication lease expired')return 'lease-expired';
 if(message==='publication head changed')return 'head-changed';
 if(message==='release not validated')return 'release-not-validated';
 if(message==='required full manifest missing')return 'required-full-missing';
 if(message==='older release')return 'older-release';
 return 'error';
}
function safeTimestamp(value){return Number.isFinite(value)&&value>0?new Date(value).toISOString():undefined;}
function safeCount(value){return Number.isFinite(value)&&value>=0?Math.trunc(value):0;}
function safeDuration(value){return Number.isFinite(value)&&value>=0?Math.round(value*100)/100:0;}
function safeUuid(value){return typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)?value:'unknown';}
function safeTimings(value,keys){
 if(!value||typeof value!=='object')return {};
 const result={};
 for(const key of keys){const raw=value[key];if(typeof raw==='number'&&Number.isFinite(raw)&&raw>=0)result[key]=Math.round(raw*100)/100;}
 return result;
}
function diagnosticSummary(value){return {count:Array.isArray(value)?value.length:0};}
function payloadBudget(prefix){return MAX_LOG_BYTES-Buffer.byteLength(prefix,'utf8')-3;}
function boundedPayload(payload,prefix){
 const encoded=JSON.stringify(payload);
 if(Buffer.byteLength(encoded,'utf8')<=payloadBudget(prefix))return encoded;
 return JSON.stringify({schemaVersion:LOG_SCHEMA_VERSION,stage:payload.stage,chainId:safeUuid(payload.chainId),leaseId:safeUuid(payload.leaseId),attempt:safeCount(payload.attempt),retryCount:safeCount(payload.retryCount),version:safeUuid(payload.version),truncated:true});
}
function buildSummary(result,leaseId,chainId,attempt,retryCount=0){
 const summary={
  schemaVersion:LOG_SCHEMA_VERSION,stage:'build',chainId:safeUuid(chainId),leaseId:safeUuid(leaseId),attempt:safeCount(attempt),
  version:safeUuid(result?.release),
  counts:{
   executions:safeCount(result?.executions),instruments:safeCount(result?.instruments),candles:safeCount(result?.candles),scopes:safeCount(result?.scopes),rebuiltScopes:safeCount(result?.rebuiltScopes),reusedScopes:safeCount(result?.reusedScopes),dailyRows:safeCount(result?.dailyRows),holdings:safeCount(result?.holdings),
   stagedScopes:safeCount(result?.stagedScopes),dailyInserts:safeCount(result?.dailyInserts),
   objects:{built:safeCount(result?.objects?.built),reused:safeCount(result?.objects?.reused)},
   classification:{live:safeCount(result?.classification?.live),simulation:safeCount(result?.classification?.simulation),unknown:safeCount(result?.classification?.unknown)},
  },
  timings:{fullProjectionMs:safeDuration(result?.fullProjectionMs),reuseMs:safeDuration(result?.reuseMs),stageMs:safeDuration(result?.stageMs),publishMs:safeDuration(result?.publishMs),
   readMs:safeDuration(result?.readMs),computeMs:safeDuration(result?.computeMs),persistMs:safeDuration(result?.persistMs),totalMs:safeDuration(result?.totalMs),source:safeTimings(result?.sourceTimings,SOURCE_TIMING_KEYS),builder:safeTimings(result?.builderTimings,BUILDER_TIMING_KEYS)},
  diagnostics:{interleavedAccounting:diagnosticSummary(result?.interleavedAccountingDiagnostics),pairing:diagnosticSummary(result?.pairingDiagnostics),crossZero:diagnosticSummary(result?.crossZeroDiagnostics),crossZeroMoney:diagnosticSummary(result?.crossZeroMoneyDiagnostics),crossZeroCost:diagnosticSummary(result?.crossZeroCostDiagnostics)},
  retryCount:safeCount(retryCount),
 };
 return JSON.parse(boundedPayload(summary,RESULT_PREFIX));
}
function failureLog(chainId,leaseId,attempt,retryCount,error,meta={}){
 const category=['aborted','type-error','range-error','syntax-error','database-busy','error'].includes(error)?error:'error';
 const reason=FAILURE_REASONS.includes(meta.reason)?meta.reason:'error';
 const payload={schemaVersion:LOG_SCHEMA_VERSION,stage:'build',chainId:safeUuid(chainId),leaseId:safeUuid(leaseId),attempt:safeCount(attempt),retryCount:safeCount(retryCount),error:category,reason,step:failureStep(meta),startedAt:safeTimestamp(meta.startedAt),failedAt:safeTimestamp(meta.failedAt),elapsedMs:safeDuration(meta.elapsedMs),wallMs:safeDuration(meta.wallMs),retryWaitMs:safeDuration(meta.retryWaitMs)};
 return boundedPayload(payload,FAILURE_PREFIX);
}
function failureDetails(error){
 return {reason:failureReason(error),step:failureStep(error),failedAt:Date.now(),elapsedMs:safeDuration(error?.homeElapsedMs)};
}
if(!process.env.TRADEREVIEW_DB_PATH||!isAbsolute(process.env.TRADEREVIEW_DB_PATH))throw new Error('后台首页进程需要显式绝对数据库路径');
const path=resolveRuntimeConfig().databasePath;
const sourceSync=process.env.HOME_SOURCE_SYNC ?? '0';
if(sourceSync!=='0'&&sourceSync!=='1')throw new Error('HOME_SOURCE_SYNC must be 0 or 1');
// Children share only their parent's immutable runtime. A second preview must
// never replace the bundle of an already running worker.
const childMode=process.argv[2];
let bundle=process.env.TRADEREVIEW_HOME_WORKER_BUNDLE;
if(childMode&&(!bundle||!isAbsolute(bundle)))throw new Error('后台子进程需要父进程的绝对运行模块路径');
if(!childMode){
 bundle=fileURLToPath(new URL('../dist/workers/home-worker.mjs',import.meta.url));
 if(!existsSync(bundle))throw new Error(`预构建首页后台进程缺失：${bundle}；请先执行 npm run build`);
 process.env.TRADEREVIEW_HOME_WORKER_BUNDLE=bundle;
}
if(childMode==='--sources'||childMode==='--sources-requested'){
 const {coordinator,sourceCompletion}=await import(pathToFileURL(bundle).href);
 const {db,close}=coordinator(path),completion=sourceCompletion(db),controller=new AbortController();
 process.on('SIGTERM',()=>controller.abort());process.on('SIGINT',()=>controller.abort());
 try{while(!controller.signal.aborted){
  try{if(childMode==='--sources')completion.plan();const ran=await completion.runOne(controller.signal);if(childMode==='--sources-requested'&&!ran)break;}catch(error){if(!controller.signal.aborted)console.error('数据补齐调度失败:',errorCategory(error));if(childMode==='--sources-requested')break;}
  if(!controller.signal.aborted)await new Promise(resolve=>{const timer=setTimeout(done,1000);function done(){clearTimeout(timer);controller.signal.removeEventListener('abort',done);resolve();}controller.signal.addEventListener('abort',done,{once:true});});
 }}finally{close();}
}else if(process.argv[2]==='--collect'){
 const {coordinator}=await import(pathToFileURL(bundle).href);
 const {store,close}=coordinator(path);
 try{store.collect();}catch(error){console.error('首页旧结果清理失败，保留已发布结果:',errorCategory(error));process.exitCode=1;}finally{close();}
}else if(process.argv[2]==='--child'){
 const {buildOnce}=await import(pathToFileURL(bundle).href);
 const chainId=process.argv[4],attempt=Number.isInteger(Number(process.argv[5]))&&Number(process.argv[5])>0?Number(process.argv[5]):1;
 const retryCount=Math.max(0,attempt-1);
 try{const result=buildOnce(path,undefined,process.argv[3]);process.send?.({result:buildSummary(result,process.argv[3],chainId,attempt,retryCount)});}
 catch(error){process.send?.({error:errorCategory(error),failure:failureDetails(error),retryCount});process.exitCode=1;}
}else{
 const {coordinator,sourceCompletion}=await import(pathToFileURL(bundle).href);
 const {db,refresh,close}=coordinator(path),sourceJobs=sourceCompletion(db).jobs;let child=null,owner=null,heartbeatRejected=false,stopped=false,collector=null,pendingResult=null,retryCount=0,chainId=randomUUID(),activeAttempt=0,attemptStartedAt=0,lastFailureAt=0;
 // Maintenance cannot hold the scheduler hostage or turn an accepted release
 // into a failed calculation. SQLite contention while settling a lease is
 // retried by the parent before it can claim any further calculation.
 const settle=()=>{
  if(!pendingResult)return true;
  const result=pendingResult;
  try{if(result.success)refresh.finish(result.owner);else refresh.fail(result.owner,result.error);}
  catch(error){const failedAt=Date.now();console.error(FAILURE_PREFIX+failureLog(chainId,result.owner,activeAttempt,retryCount,errorCategory(error),{step:'settle',reason:'settle',startedAt:attemptStartedAt,failedAt,wallMs:failedAt-attemptStartedAt,retryWaitMs:0}));return false;}
  pendingResult=null;
  if(result.success){retryCount=0;lastFailureAt=0;}
  if(result.success&&!stopped&&!collector){
   collector=fork(fileURLToPath(import.meta.url),['--collect'],{stdio:['ignore','inherit','inherit','ipc']});
   collector.on('error',error=>console.error('首页清理进程未启动:',errorCategory(error)));
   collector.on('exit',()=>{collector=null;});
  }
  return true;
 };
 let sources=null;
 const startSources=()=>{if(stopped||sources)return;sources=fork(fileURLToPath(import.meta.url),[sourceSync==='1'?'--sources':'--sources-requested'],{stdio:['ignore','inherit','inherit','ipc']});sources.on('error',error=>console.error('数据补齐进程未启动:',errorCategory(error)));sources.on('exit',()=>{sources=null;if(!stopped&&sourceSync==='1')setTimeout(startSources,5000);});};
 if(sourceSync==='1')startSources();
 const run=()=>{
  if(stopped||child)return;
  if(sourceSync==='0'&&sourceJobs.hasRunnable())startSources();
  if(!settle())return;
  const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);refresh.tick(day);
  const candidate=randomUUID();if(!refresh.claim(candidate))return;
  owner=candidate;heartbeatRejected=false;if(retryCount===0)chainId=randomUUID();const attempt=retryCount+1;activeAttempt=attempt;attemptStartedAt=Date.now();
  child=fork(fileURLToPath(import.meta.url),['--child',owner,chainId,String(attempt)],{stdio:['ignore','inherit','inherit','ipc'],execArgv:['--max-old-space-size=8192']});
  let reported=false;
  const recordFailure=(error,meta={})=>{
   retryCount+=1;pendingResult={owner:candidate,success:false,error,retryCount};settle();
   const failedAt=Number.isFinite(meta.failedAt)?meta.failedAt:Date.now();
   const retryWaitMs=lastFailureAt?Math.max(0,attemptStartedAt-lastFailureAt):0;
   console.error(FAILURE_PREFIX+failureLog(chainId,candidate,attempt,retryCount,error,{...meta,startedAt:attemptStartedAt,failedAt,wallMs:failedAt-attemptStartedAt,retryWaitMs}));
   lastFailureAt=failedAt;
  };
  child.on('message',message=>{
   if(message.error){reported=true;recordFailure(message.error,message.failure||{});}
   if(message.result){reported=true;console.log('首页结果已发布:',JSON.stringify(message.result));pendingResult={owner:candidate,success:true};settle();}
  });
  child.on('error',error=>{reported=true;recordFailure(errorCategory(error),{step:'child-exit',reason:'child-exit'});});
  child.on('exit',(_code,signal)=>{
   if(!reported){
    const step=signal?'child-signal':'child-exit';
    recordFailure('child-exit',{step,reason:heartbeatRejected?'heartbeat-rejected':step});
   }
   child=null;owner=null;if(stopped)close();
  });
 };
 const timer=setInterval(()=>{try{if(child&&owner){if(!refresh.heartbeat(owner)){heartbeatRejected=true;child.kill('SIGTERM');}}else run();}catch(error){console.error('首页调度失败:',errorCategory(error));}},2000);
 const stop=()=>{stopped=true;clearInterval(timer);sources?.kill('SIGTERM');collector?.kill('SIGTERM');settle();if(child)child.kill('SIGTERM');else close();};
 process.on('SIGTERM',stop);process.on('SIGINT',stop);run();
}
