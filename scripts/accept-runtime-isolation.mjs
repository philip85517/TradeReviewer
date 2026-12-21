import { copyResource } from './test-resource-copy.mjs';
import {mkdirSync,symlinkSync,writeFileSync,readFileSync,existsSync,openSync,closeSync,readdirSync,lstatSync,statSync,realpathSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {createServer} from 'node:net';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {createTestSession} from './test-resources.mjs';

if(process.argv.length!==2) throw Error('This command accepts no arguments');
if(process.platform!=='darwin') throw Error('This acceptance tool requires macOS');
const source=realpathSync(process.cwd());
const session=createTestSession({cwd:source,retainFailure:process.env.TRADEREVIEW_RETAIN_FAILED_TEST==='1'});
const root=session.root, work=join(root,'workspace');
const evidence={root,work,node:process.version,sqlite:process.versions.sqlite,stages:[]};
let active=null, interrupted=false, budgetError=null;
const stopErrors=[];
function manifest(dir){
 const files=[];
 function walk(p,rel=''){
  for(const name of readdirSync(p).sort()){
   const path=join(p,name),key=join(rel,name);
   if(key==='node_modules'||key==='conf/runtime.json')continue;
   if(statSync(path).isDirectory())walk(path,key);
   else files.push({path:key,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')});
  }
 }
 walk(dir);return files;
}
function fingerprint(dir){return createHash('sha256').update(JSON.stringify(manifest(dir))).digest('hex');}

const env={PATH:`${dirname(process.execPath)}:${join(work,'node_modules/.bin')}:/usr/bin:/bin:/usr/sbin:/sbin`,HOME:root,TMPDIR:root,NODE_ENV:'production',HOME_SOURCE_SYNC:'0',TRADEREVIEW_HOME_WORKER:'1',WRANGLER_WRITE_LOGS:'false'};
const log=(name)=>openSync(join(root,name+'.log'),'a');
// Record PID, process group and start identity before signalling any process.
function processes(){
 const lines=execFileSync('/bin/ps',['-axo','pid=,ppid=,pgid=,lstart='],{encoding:'utf8',timeout:3000}).trim().split('\n');
 return lines.map(line=>{const m=line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/);if(!m)throw Error('Cannot parse ps output');return {pid:+m[1],ppid:+m[2],pgid:+m[3],started:m[4]};});
}
const trackers=new Map();
function sample(child){
 const tracker=trackers.get(child);if(!tracker)return;
 const rows=processes(),known=new Set([child.pid]);let changed=true;
 while(changed){changed=false;for(const row of rows)if(known.has(row.ppid)&&!known.has(row.pid)){known.add(row.pid);changed=true;}}
 for(const row of rows)if(known.has(row.pid)){const key=`${row.pid}:${row.started}`;if(!tracker.seen.has(key)){tracker.seen.set(key,row);writeFileSync(tracker.log,JSON.stringify({time:new Date().toISOString(),...row})+'\n',{flag:'a'});}}
}
function launch(name,cmd,args,extra={}){
 if(interrupted)throw Error('interrupted');const fd=log(name);
 const child=spawn(cmd,args,{cwd:work,env:{...env,...extra},stdio:['ignore',fd,fd]});closeSync(fd);
 const tracker={seen:new Map(),log:join(root,name+'-processes.jsonl')};trackers.set(child,tracker);active=child;
 sample(child);tracker.timer=setInterval(()=>{try{sample(child);}catch(error){tracker.error=error;child.kill('SIGTERM');}},100);
 return child;
}
async function stop(child){
 if(!child)return;const tracker=trackers.get(child);if(!tracker)return;
 try{
  await shutdown(child,tracker);
 }catch(error){
  // A later stop(active) can be a no-op. Never lose an earlier unsafe shutdown.
  stopErrors.push(String(error?.stack??error).slice(0,1024));
  throw error;
 }
}
async function shutdown(child,tracker){
 try{sample(child);}catch(error){tracker.error=error;}
 if(child.exitCode===null&&!child.signalCode)child.kill('SIGTERM');
 const deadline=Date.now()+5000;
 while(Date.now()<deadline){if(child.exitCode!==null||child.signalCode)break;await new Promise(r=>setTimeout(r,100));}
 // Escalate only identities recorded while they were descendants. Recheck identity immediately before each signal.
 let rows=processes();for(const recorded of [...tracker.seen.values()].reverse()){
  const current=rows.find(r=>r.pid===recorded.pid&&r.started===recorded.started&&r.pgid===recorded.pgid);
  if(current){try{process.kill(current.pid,'SIGKILL');}catch(e){if(e.code!=='ESRCH')throw e;}}
 }
 const end=Date.now()+3000;while(Date.now()<end){rows=processes();if(![...tracker.seen.values()].some(x=>rows.some(r=>r.pid===x.pid&&r.started===x.started)))break;await new Promise(r=>setTimeout(r,100));}
 clearInterval(tracker.timer);trackers.delete(child);if(active===child)active=null;
 if([...tracker.seen.values()].some(x=>rows.some(r=>r.pid===x.pid&&r.started===x.started)))throw Error('Owned processes survived cleanup');
 if(tracker.error)throw tracker.error;
}
async function run(name,cmd,args,options={}){
 const child=launch(name,cmd,args,options.env);let timedOut=false;
 const timer=setTimeout(()=>{timedOut=true;child.kill('SIGTERM');},options.timeout??180000);
 let deadlineTimer;const result=await Promise.race([new Promise((ok,bad)=>{child.once('error',bad);child.once('close',(code,signal)=>ok({code,signal}));}),new Promise(ok=>{deadlineTimer=setTimeout(()=>ok(null),(options.timeout??180000)+5000);})]);
 clearTimeout(timer);clearTimeout(deadlineTimer);await stop(child);evidence.stages.push({name,...result,timedOut});
 if(interrupted||timedOut||!result||(!options.allowFailure&&result.code!==0))throw Error(`${name} failed: ${JSON.stringify(result)} timeout=${timedOut}`);return result;
}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{interrupted=true;active?.kill('SIGTERM');});
function listeners(p){try{return execFileSync('/usr/sbin/lsof',['-nP','-iTCP:'+p,'-sTCP:LISTEN','-t'],{encoding:'utf8',timeout:3000}).trim().split(/\s+/).filter(Boolean).map(Number);}catch(e){if(e.status===1&&!e.stdout)return [];throw e;}}
function assertListener(p,child){
 if(interrupted)throw Error('interrupted');const tracker=trackers.get(child);if(!tracker||tracker.error)throw Error('process tracking unavailable');sample(child);
 const pids=listeners(p);if(!pids.length)return false;const rows=processes(),leader=rows.find(r=>r.pid===child.pid);if(!leader)throw Error('listener ownership unknown');
 const descendants=new Set([child.pid]);let changed=true;while(changed){changed=false;for(const row of rows)if(descendants.has(row.ppid)&&!descendants.has(row.pid)){descendants.add(row.pid);changed=true;}}
 if(pids.some(pid=>!descendants.has(pid)))throw Error('listener belongs to another process');return true;
}
async function port(){return new Promise((ok,bad)=>{const s=createServer();s.on('error',bad);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>ok(p));});});}
async function request(p,path,body){if(!assertListener(p,active))throw Error('listener not ready');const response=await fetch(`http://127.0.0.1:${p}${path}`,{...(body?{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(5000)});const result=await response.json();if(!response.ok)throw Error(`${path}: ${response.status} ${JSON.stringify(result)}`);return result;}
async function waitFor(label,fn,child,ms=120000){const end=Date.now()+ms;let last;while(Date.now()<end){if(interrupted||child.exitCode!==null||child.signalCode)throw Error(`${label}: server exited or interrupted`);try{last=await fn();if(last)return last;}catch(e){if(/listener belongs|ownership unknown|tracking unavailable|interrupted/.test(e.message))throw e;last=e.message;}await new Promise(r=>setTimeout(r,500));}throw Error(`${label} timeout: ${JSON.stringify(last)}`);}
function dbRead(path,fn){const db=new DatabaseSync(path,{readOnly:true});try{return fn(db);}finally{db.close();}}
function verifyWorkerBundles(workspace) {
 return ['home-worker.mjs','library-worker.mjs'].map(name => {
  const path = join(workspace, 'dist/workers', name);
  const stats = lstatSync(path);
  if (!stats.isFile() || !stats.size) throw Error(`Invalid worker bundle: ${path}`);
  return {name, size:stats.size};
 });
}
function verifyIsolation(path, name, other, expectedGrid) {
 return dbRead(path, db => {
  const count = db.prepare('select count(*) n from executions where id=?');
  const own = count.get(`runtime-${name}`).n;
  const foreign = count.get(`runtime-${other}`).n;
  const settings = db.prepare('select * from app_settings').all();
  const grid = settings.find(row => row.key === 'showGrid');
  if (own !== 1 || foreign !== 0 || !grid || JSON.parse(grid.value_json) !== expectedGrid) {
   throw Error(`${name} DB isolation mismatch`);
  }
  return {own, other:foreign, settings};
 });
}
const instrument={id:'HK:700',symbol:'700',name:'腾讯',market:'HK',currency:'HKD',metadata:{market:'HK',symbol:'700',name:'腾讯',assetType:'stock',source:'hkex',confidence:'official',resolvedAt:'2025-01-01T00:00:00.000Z'}};
async function scenario(name,path,extra){const p=await port();const child=launch(name,process.execPath,['scripts/start-local.mjs','--port',String(p),'--hostname','127.0.0.1'],extra);try{await waitFor('storage',async()=>await request(p,'/api/storage/status'),child);await waitFor('initial publication',async()=>{const s=await request(p,'/api/home/status?reader=full-home-v1&verify=publication');return s.fullReady&&s;},child);
const settings={version:1,showGrid:name==='default',showVolume:true,showExecutions:true,showAverageCost:true,colorScheme:'teal-red'};const execution={id:`runtime-${name}`,source:{platform:'broker',row:1},accountId:'a',accountLabel:'A',instrument,side:'buy',executedAt:'2025-01-01T00:00:00Z',quantity:'1',price:'1',fee:'0'};
await request(p,'/api/storage/settings',settings);const put=await request(p,'/api/storage/trades',{executions:[execution],instruments:[instrument]});if(put.inserted!==1)throw Error(`Unexpected trade result ${JSON.stringify(put)}`);const trades=await request(p,'/api/storage/trades');if(!trades.executions.some(x=>x.id===execution.id))throw Error('trade missing from HTTP');
const sql=dbRead(path,db=>({execution:db.prepare('select * from executions where id=?').get(execution.id),settings:db.prepare('select * from app_settings').all(),sequence:db.prepare('select max(seq) seq from home_source_change').get().seq}));if(!sql.execution||!sql.settings.some(x=>x.key==='showGrid' && JSON.parse(x.value_json)===settings.showGrid)||!sql.sequence)throw Error('SQL facts missing');
const publication=await waitFor('publication',async()=>{const s=await request(p,'/api/home/status?reader=full-home-v1&verify=publication');return s.fullReady&&s.publishedSequence>=sql.sequence&&s;},child);const head=dbRead(path,db=>db.prepare('select r.release_id,r.source_sequence,f.release_id full_id from home_head h join home_release r using(release_id) join home_full_release f using(release_id)').get());if(head.release_id!==publication.fullReleaseId||head.source_sequence!==publication.publishedSequence)throw Error('HTTP/SQL head mismatch');evidence.stages.push({name,port:p,path,put,sql,publication,head});await stop(child);
const p2=await port();const restarted=launch(name+'-restart',process.execPath,['scripts/start-local.mjs','--port',String(p2),'--hostname','127.0.0.1'],extra);try{await waitFor('restart',async()=>await request(p2,'/api/storage/status'),restarted);const saved=await request(p2,'/api/storage/trades');const savedSettings=await request(p2,'/api/storage/settings');const status=await waitFor('restart publication',async()=>{const s=await request(p2,'/api/home/status?reader=full-home-v1&verify=publication');return s.fullReady&&s.publishedSequence>=sql.sequence&&s;},restarted);if(!saved.executions.some(x=>x.id===execution.id)||savedSettings.showGrid!==settings.showGrid||status.fullReleaseId!==head.release_id)throw Error('restart persistence mismatch');const persisted=dbRead(path,db=>({execution:db.prepare('select id from executions where id=?').get(execution.id),settings:db.prepare("select value_json from app_settings where key='showGrid'").get(),head:db.prepare('select r.release_id,r.source_sequence from home_head h join home_release r using(release_id)').get()}));if(!persisted.execution||JSON.parse(persisted.settings.value_json)!==settings.showGrid||persisted.head.release_id!==status.fullReleaseId||persisted.head.source_sequence!==status.publishedSequence)throw Error('restart SQL mismatch');evidence.stages.push({name:name+'-restart',port:p2,status,savedSettings,persisted});}finally{await stop(restarted);}
}finally{await stop(child);}}
const budgetTimer=setInterval(()=>{
 try{session.checkBudget();}catch(error){budgetError??=error;interrupted=true;active?.kill('SIGTERM');}
},1000);
budgetTimer.unref();
try{
 mkdirSync(work);
 const memory=new DatabaseSync(':memory:');
 try{evidence.sqliteActual=memory.prepare('select sqlite_version() version').get().version;}finally{memory.close();}
 const copyCheck=()=>{if(budgetError)throw budgetError;if(interrupted)throw Error('interrupted');session.checkBudget();};
 for(const name of ['app','db','build','worker','public','scripts','package.json','package-lock.json','vite.config.ts','next.config.ts','tsconfig.json','postcss.config.mjs','worker-configuration.d.ts'])await copyResource(join(source,name),join(work,name),{check:copyCheck});
 mkdirSync(join(work,'tests'));await copyResource(join(source,'tests/server-only.ts'),join(work,'tests/server-only.ts'),{check:copyCheck});mkdirSync(join(work,'conf'));for(const name of ['debug-runtime.json','native-environment.json'])await copyResource(join(source,'conf',name),join(work,'conf',name),{check:copyCheck});mkdirSync(join(work,'.openai'));await copyResource(join(source,'.openai/hosting.json'),join(work,'.openai/hosting.json'),{check:copyCheck});symlinkSync(join(source,'node_modules'),join(work,'node_modules'));
 const deployment=join(root,'deployment.sqlite');new DatabaseSync(deployment).close();const hash=()=>createHash('sha256').update(readFileSync(deployment)).digest('hex');const before=hash();writeFileSync(join(work,'conf/runtime.json'),JSON.stringify({databasePath:deployment}));
 const missingPort=await port();const missing=await run('missing',process.execPath,['scripts/start-local.mjs','--port',String(missingPort)],{allowFailure:true,timeout:15000});const missingLog=readFileSync(join(root,'missing.log'),'utf8');const defaultExists=existsSync(join(work,'.data/tradereview-test.sqlite'));const runtimeExists=existsSync(join(work,'.data')) && readdirSync(join(work,'.data')).some(x=>x.startsWith('home-worker-runtime-'));const missingProcesses=existsSync(join(root,'missing-processes.jsonl'))?readFileSync(join(root,'missing-processes.jsonl'),'utf8').trim().split('\n').map(JSON.parse):[];if(missingProcesses.length!==1||listeners(missingPort).length||missingProcesses.some(x=>x.ppid===missingProcesses[0]?.pid))throw Error('missing database started a child or listener');if(missing.code===0||!missingLog.includes('Configured SQLite database does not exist:')||defaultExists||runtimeExists)throw Error('missing DB negative check failed');evidence.stages.push({name:'missing-evidence',defaultExists,runtimeExists,expectedError:true});
 const sourceManifest=manifest(work);
 writeFileSync(join(root,'source-manifest.json'),JSON.stringify(sourceManifest,null,2));
 evidence.sourceFingerprint=createHash('sha256').update(JSON.stringify(sourceManifest)).digest('hex');
 const buildStarted=Date.now();
 await run('build',join(dirname(process.execPath),'npm'),['run','build'],{timeout:300000});
 evidence.buildDurationMs=Date.now()-buildStarted;
 evidence.workerBundles=verifyWorkerBundles(work);
 evidence.buildFingerprint=fingerprint(join(work,'dist'));
 mkdirSync(join(work,'.data'),{recursive:true});
 const first=join(work,'.data/tradereview-test.sqlite'),second=join(root,'second.sqlite');
 new DatabaseSync(first).close();
 new DatabaseSync(second).close();
 await scenario('default',first,{});
 writeFileSync(join(work,'conf/relative.json'),JSON.stringify({databasePath:second}));
 await scenario('explicit',second,{TRADEREVIEW_RUNTIME_CONFIG:'conf/relative.json'});
 const firstData=verifyIsolation(first,'default','explicit',true);
 const secondData=verifyIsolation(second,'explicit','default',false);
 if(before!==hash())throw Error('deployment surrogate changed');
 evidence.stages.push({name:'isolation',deploymentHash:before,firstData,secondData});
 if(interrupted)throw Error('interrupted');
 evidence.status='PASS';
}catch(error){evidence.status='FAIL';evidence.error=error.stack;process.exitCode=1;}finally{
 clearInterval(budgetTimer);
 try{await stop(active);}catch(error){
  clearInterval(trackers.get(active)?.timer);
  evidence.error??=error?.stack;
 }
 const cleanupSafe=stopErrors.length===0;
 if(!cleanupSafe){evidence.status='FAIL';evidence.cleanupErrors=stopErrors;process.exitCode=1;}
 if(budgetError){evidence.status='FAIL';evidence.budgetError=budgetError.stack;process.exitCode=1;}
 try{
  const resources=await session.finish({status:evidence.status,summary:evidence,cleanupSafe});
  console.log(JSON.stringify({status:evidence.status,resources}));
 }catch(error){process.exitCode=1;console.error(JSON.stringify({status:'FAIL',originalStatus:evidence.status,error:evidence.error?.slice(0,4096),cleanupErrors:evidence.cleanupErrors,resourceCleanupError:String(error).slice(0,1024),root}));}
}
