import {describe,expect,it,vi} from 'vitest';
import {initializeHomeRuntime,loadProductionEnvironment,waitForManagedLiveIndex} from './start-production.mjs';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

describe('production readiness',()=>{
 it('preserves vinext environment precedence, interpolation and explicit overrides',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'home-start-env-'));
  try{
   writeFileSync(join(dir,'.env'),'CHOICE=base\nBASE=base\n');
   writeFileSync(join(dir,'.env.production'),'CHOICE=production\n');
   writeFileSync(join(dir,'.env.local'),'CHOICE=local\nREF=${CHOICE}\n');
   writeFileSync(join(dir,'.env.production.local'),'TOP=highest\n');
   const environment={TOP:'explicit'};await loadProductionEnvironment(dir,environment);
   expect(environment).toEqual({TOP:'explicit',CHOICE:'local',REF:'local',BASE:'base'});
  }finally{rmSync(dir,{recursive:true,force:true});}
 });
 it('consumes the initial HTML stream before resolving readiness and checks the published release without producing a query result',async()=>{
  let finish,done=false;const paths=[];
  const pending=initializeHomeRuntime({fetch:async request=>{
   const url=new URL(request.url);paths.push(url.pathname+url.search);
   if(paths.length===1)return new Response(new ReadableStream({start(controller){finish=()=>controller.close();}}));
   return Response.json({state:'recovering'});
  }}).then(()=>{done=true;});
  await new Promise(r=>setTimeout(r,0));expect(done).toBe(false);expect(paths).toEqual(['/home']);
  finish();await pending;expect(paths).toEqual(['/home','/api/home/status?reader=full-home-v1&verify=publication']);
 });
 it('rejects a broken route or database instead of marking the process ready',async()=>{
  await expect(initializeHomeRuntime({fetch:async()=>new Response('failed',{status:500})})).rejects.toThrow('500');
  await expect(initializeHomeRuntime({fetch:async r=>new URL(r.url).pathname==='/home'?new Response('shell'):new Response('database unavailable',{status:503})})).rejects.toThrow('503');
 });
});

it('rejects a missing configured database before importing the production bundle', async()=>{
 const {spawnSync}=await import('node:child_process');
 const dir=mkdtempSync(join(tmpdir(),'production-missing-'));
 try {
  const config=join(dir,'runtime.json');
  writeFileSync(config,JSON.stringify({databasePath:join(dir,'missing.sqlite'),role:'test'}));
  const result=spawnSync(process.execPath,[join(process.cwd(),'scripts/start-production.mjs')],{cwd:dir,env:{PATH:process.env.PATH,TRADEREVIEW_RUNTIME_CONFIG:config},encoding:'utf8'});
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('Configured SQLite database does not exist');
 } finally {rmSync(dir,{recursive:true,force:true});}
});

it('rejects an invalid final environment port before importing the bundle', async()=>{
 const {spawnSync}=await import('node:child_process');
 const dir=mkdtempSync(join(tmpdir(),'production-port-'));
 try {
  const result=spawnSync(process.execPath,[join(process.cwd(),'scripts/start-production.mjs')],{cwd:dir,env:{PATH:process.env.PATH,TRADEREVIEW_DB_PATH:join(dir,'new.sqlite'),PORT:'0'},encoding:'utf8'});
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('Invalid production port');
 } finally {rmSync(dir,{recursive:true,force:true});}
});

it('rejects the unsupported dev option before help or database access', async()=>{
 const {spawnSync}=await import('node:child_process');
 const dir=mkdtempSync(join(tmpdir(),'production-dev-'));
 try {
  const result=spawnSync(process.execPath,[join(process.cwd(),'scripts/start-production.mjs'),'--dev','--help'],{cwd:dir,env:{PATH:process.env.PATH,TRADEREVIEW_RUNTIME_CONFIG:join(dir,'missing.json')},encoding:'utf8'});
  expect(result.status).not.toBe(0);
  expect(result.stderr).toMatch(/Unknown option|unsupported/i);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

describe('managed live index readiness',()=>{
 const runtime={databasePath:'/fixture.sqlite',databaseRole:'test'};
 const env={TRADEREVIEW_DB_PATH:runtime.databasePath,TRADEREVIEW_DB_ROLE:runtime.databaseRole,
  TRADEREVIEW_MANAGED_DATABASE:JSON.stringify({path:runtime.databasePath,role:runtime.databaseRole}),TRADEREVIEW_LIBRARY_WORKER:'1'};
 it('skips direct, disabled, mismatched and default-only workers',async()=>{
  const fetch=vi.fn();
  for(const inherited of [{},{...env,TRADEREVIEW_LIBRARY_WORKER:'0'},{...env,TRADEREVIEW_LIBRARY_WORKER:undefined},
    {...env,TRADEREVIEW_MANAGED_DATABASE:'other'},{...env,TRADEREVIEW_DB_ROLE:undefined},{...env,TRADEREVIEW_DB_PATH:'/other'}])
   expect(await waitForManagedLiveIndex({fetch},inherited,runtime)).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
 });
 it('only reads status and spaces probes while a replacement is pending',async()=>{
  vi.useFakeTimers();
  try {
   const states=['dirty','running','ready'];
   const fetch=vi.fn(()=>Response.json({state:states.shift()}));
   const pending=waitForManagedLiveIndex({fetch},env,runtime);
   await vi.advanceTimersByTimeAsync(200);
   expect(await pending).toEqual({event:'live-index-startup',state:'ready',waitMs:200});
   expect(fetch.mock.calls.map(([req])=>[req.method,req.url])).toEqual(Array(3).fill(['GET','http://localhost/api/storage/live-index']));
   expect(vi.getTimerCount()).toBe(0);
  } finally {vi.useRealTimers();}
 });
 it('allows recovery immediately on empty databases and failed status reads',async()=>{
  for(const [state,fetch] of [['empty',()=>Response.json({state:'empty'})],['failed',()=>Response.json({state:'failed'})],
   ['error',()=>new Response(null,{status:503})],['error',()=>{throw Error('offline');}]])
   expect(await waitForManagedLiveIndex({fetch},env,runtime)).toMatchObject({state});
 });
 it('bounds ongoing work and stalled reads without polling after timeout',async()=>{
  vi.useFakeTimers();
  try {
   for(const read of [()=>Response.json({state:'missing'}),()=>new Promise(()=>{})]) {
    const fetch=vi.fn(read);
    const pending=waitForManagedLiveIndex({fetch},env,runtime);
    await vi.advanceTimersByTimeAsync(4000);
    expect(await pending).toMatchObject({state:'timeout',waitMs:4000});
    const count=fetch.mock.calls.length;
    await vi.advanceTimersByTimeAsync(500);
    expect(fetch).toHaveBeenCalledTimes(count);
   }
  } finally {vi.useRealTimers();}
 });
});
