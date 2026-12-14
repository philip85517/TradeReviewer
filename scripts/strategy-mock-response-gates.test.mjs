import { test, expect } from 'vitest';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { startStrategyMockCatalog } from './strategy-mock-catalog.mjs';

const origin='http://127.0.0.1:3333', key='tradereview.strategy-workbench.v12.catalog';
const body=(id,version,value)=>({expectedVersion:version,operationId:id,action:'saveDraft',changes:{[key]:value}});
const rule=id=>({id,method:'POST',action:'saveDraft',effect:'hold-after-commit'});
async function setup(options={}) {
 const dir=await mkdtemp(join(tmpdir(),'response-gate-')), dataFile=join(dir,'data.json'), faultFile=join(dir,'fault.json');
 await writeFile(faultFile,JSON.stringify({rules:[]}));
 const server=await startStrategyMockCatalog({port:0,dataFile,faultFile,allowedOrigin:origin,...options});
 const request=(path,opts={})=>fetch(server.url+path,{...opts,headers:{Origin:origin,...opts.headers}});
 const post=(b,opts={})=>request('/snapshot',{...opts,method:'POST',body:JSON.stringify(b)});
 return {dir,dataFile,faultFile,server,request,post,rules:async (...rules)=>writeFile(faultFile,JSON.stringify({rules})),close:async()=>{await server.close();await rm(dir,{recursive:true,force:true});}};
}
test('valid saveDraft baseline returns and persists a receipt',async()=>{
 const s=await setup(); try { const res=await s.post(body('base',0,'base')); expect(res.status).toBe(200); expect((await res.json()).version).toBe(1); const disk=JSON.parse(await readFile(s.dataFile,'utf8')); expect(disk.receipts.base.result.version).toBe(1); } finally {await s.close();}
});
test('a committed saveDraft waits until its response is released',async()=>{
 const s=await setup({testResponseGates:true}); const controller=new AbortController();
 try {
  await s.rules(rule('gate-a')); let settled=false;
  const held=s.post(body('held',0,'draft'),{signal:controller.signal}).then(r=>{settled=true;return r;}).catch(e=>{settled=true;throw e;});
  await new Promise(r=>setTimeout(r,100));
  const gate=await s.request('/__test/response-gates/gate-a');
  expect(gate.status).toBe(200);
  expect(await gate.json()).toMatchObject({id:'gate-a',operationId:'held',committedVersion:1,status:'pending'});
  const disk=JSON.parse(await readFile(s.dataFile,'utf8')); expect(disk.snapshot.version).toBe(1); expect(disk.receipts.held.result.version).toBe(1); expect(settled).toBe(false);
  expect((await s.request('/__test/response-gates/gate-a/release',{method:'POST'})).status).toBe(200);
  expect((await held).status).toBe(200);
 } finally {controller.abort();await s.close();}
});

async function pending(s,id) {
 for(let i=0;i<200;i++) { const r=await s.request('/__test/response-gates/'+id); if(r.status===200) return r.json(); await new Promise(r=>setTimeout(r,5)); }
 throw new Error('gate never became pending');
}
test('pending durable commit leaves queue free; replay and later writes preserve the fixed response',async()=>{
 const s=await setup({testResponseGates:true}); let held; try {
  await s.rules(rule('queue')); let settled=false;
  const payload=body('one',0,'first'); held=s.post(payload).then(r=>{settled=true;return r;});
  expect(await pending(s,'queue')).toMatchObject({status:'pending',operationId:'one',committedVersion:1});
  const disk=JSON.parse(await readFile(s.dataFile,'utf8')); expect(disk.snapshot.version).toBe(1); expect(disk.receipts.one.result.version).toBe(1); expect(disk.consumedFaultIds).toContain('queue'); expect(settled).toBe(false);
  expect((await (await s.request('/snapshot')).json()).version).toBe(1);
  expect((await s.post(body('bad',0,'old'))).status).toBe(409);
  expect(await (await s.post(payload)).json()).toEqual({version:1,values:{[key]:'first'}});
  expect((await (await s.post(body('two',1,'later'))).json()).version).toBe(2);
  expect((await s.request('/__test/response-gates/queue/release',{method:'POST'})).status).toBe(200);
  expect(await (await held).json()).toEqual({version:1,values:{[key]:'first'}});
  expect((await s.request('/__test/response-gates/queue/release',{method:'POST'})).status).toBe(200);
  expect(await (await s.request('/__test/response-gates/queue')).json()).toMatchObject({status:'released'});
 } finally {await s.close();}
});
test('failed CAS does not consume or create a gate',async()=>{
 const s=await setup({testResponseGates:true}); try {
  await s.rules(rule('cas')); expect((await s.post(body('wrong',1,'x'))).status).toBe(409);
  expect((await s.request('/__test/response-gates/cas')).status).toBe(404);
  const held=s.post(body('correct',0,'y')); expect((await pending(s,'cas')).status).toBe('pending');
  await s.request('/__test/response-gates/cas/release',{method:'POST'}); expect((await held).status).toBe(200);
 } finally {await s.close();}
});
test('disabled and invalid gates fail closed without any business commit',async()=>{
 for(const opts of [{},{testResponseGates:false},{testResponseGates:true}]) {
  const s=await setup(opts); try {
   if(!opts.testResponseGates) expect((await s.request('/__test/response-gates/x')).status).toBe(404);
   const invalid=opts.testResponseGates ? [ {...rule('x'),action:'confirm'}, {...rule('x'),method:'GET'},rule('x/y'),rule('a'.repeat(129)),{...rule('x'),delayMs:1} ] : [rule('x')];
   for(const item of invalid) {await s.rules(item); expect((await s.post(body('id',0,'no'))).status).toBe(500); await s.rules(); expect((await (await s.request('/snapshot')).json()).version).toBe(0);}
  } finally {await s.close();}
 }
 const dir=await mkdtemp(join(tmpdir(),'response-options-')); try {for(const option of ['true',null,1]) await expect(startStrategyMockCatalog({port:0,dataFile:join(dir,'d.json'),allowedOrigin:origin,testResponseGates:option})).rejects.toThrow(); for(const n of [0,60001,1.5]) await expect(startStrategyMockCatalog({port:0,dataFile:join(dir,'d.json'),allowedOrigin:origin,responseGateTimeoutMs:n})).rejects.toThrow();} finally {await rm(dir,{recursive:true,force:true});}
});
test('control routes enforce origin, host, method, OPTIONS and unknown identity',async()=>{
 const s=await setup({testResponseGates:true}); try {
  const path='/__test/response-gates/x';
  expect((await s.request(path,{headers:{Origin:'http://127.0.0.1:4444'}})).status).toBe(403);
  const hostStatus=await new Promise((resolve,reject)=>{const req=http.get(s.server.url+path,{headers:{Origin:origin,Host:'localhost:3333'}},res=>{res.resume();resolve(res.statusCode);});req.on('error',reject);});
  expect(hostStatus).toBe(403);
  expect((await s.request(path,{method:'OPTIONS'})).status).toBe(204);
  expect((await s.request(path,{method:'POST'})).status).toBe(405);
  expect((await s.request(path+'/release',{method:'GET'})).status).toBe(405);
  expect((await s.request(path)).status).toBe(404);
  expect((await s.request('/__test/response-gates/x%2Fy')).status).toBe(404);
 } finally {await s.close();}
});
test('timeout and client disconnect produce distinct terminal states',async()=>{
 const s=await setup({testResponseGates:true,responseGateTimeoutMs:150}); try {
  await s.rules(rule('timeout')); const held=s.post(body('one',0,'a')); await pending(s,'timeout');
  expect((await held).status).toBe(200); expect((await (await s.request('/__test/response-gates/timeout')).json()).status).toBe('expired');
  expect((await s.request('/__test/response-gates/timeout/release',{method:'POST'})).status).toBe(409);
  await s.rules(rule('abort')); const ac=new AbortController(); const aborted=s.post(body('two',1,'b'),{signal:ac.signal}).catch(()=>null); await pending(s,'abort'); ac.abort(); await aborted;
  for(let i=0;i<100;i++) {if((await (await s.request('/__test/response-gates/abort')).json()).status==='aborted') break; await new Promise(r=>setTimeout(r,5));}
  expect((await (await s.request('/__test/response-gates/abort')).json()).status).toBe('aborted'); expect((await s.request('/__test/response-gates/abort/release',{method:'POST'})).status).toBe(409);
  expect((await (await s.request('/snapshot')).json()).version).toBe(2);
 } finally {await s.close();}
});
test('close cancels an active held connection without waiting for timeout',async()=>{
 const s=await setup({testResponseGates:true}); await s.rules(rule('close'));
 const held=s.post(body('one',0,'a')).catch(()=>null); await pending(s,'close');
 const start=Date.now(); await s.server.close(); expect(Date.now()-start).toBeLessThan(2000); await held;
 const disk=JSON.parse(await readFile(s.dataFile,'utf8')); expect(disk.receipts.one.result.version).toBe(1); await rm(s.dir,{recursive:true,force:true});
});
test('CLI rejects non-boolean gate option before binding',()=>{
 const result=spawnSync(process.execPath,['scripts/strategy-mock-catalog.mjs','--port','12345','--data-file','/tmp/unused-gate-cli.json','--allowed-origin',origin,'--test-response-gates','yes'],{encoding:'utf8'});
 expect(result.status).not.toBe(0); expect(result.stderr).toContain('Invalid arguments');
});
test('concurrent releases settle once and preserve the committed response',async()=>{
 const s=await setup({testResponseGates:true}); try {
  await s.rules(rule('race')); const held=s.post(body('race-op',0,'value')); await pending(s,'race');
  const replies=await Promise.all(Array.from({length:5},()=>s.request('/__test/response-gates/race/release',{method:'POST'})));
  expect(replies.map(r=>r.status)).toEqual([200,200,200,200,200]);
  expect((await (await held).json()).version).toBe(1); expect((await (await s.request('/__test/response-gates/race')).json()).status).toBe('released');
  const disk=JSON.parse(await readFile(s.dataFile,'utf8')); expect(disk.snapshot.version).toBe(1); expect(Object.keys(disk.receipts)).toEqual(['race-op']);
 } finally {await s.close();}
});
test('terminal retention is bounded while pending gates survive eviction',async()=>{
 const s=await setup({testResponseGates:true}); try {
  await s.rules(rule('still-pending')); const waiting=s.post(body('keep',0,'keep')); await pending(s,'still-pending');
  for(let i=0;i<101;i++) {
   const id='g'+i; await s.rules(rule(id)); const request=s.post(body('op'+i,i+1,String(i))); await pending(s,id);
   expect((await s.request('/__test/response-gates/'+id+'/release',{method:'POST'})).status).toBe(200); expect((await request).status).toBe(200);
  }
  expect((await s.request('/__test/response-gates/g0')).status).toBe(404);
  expect((await (await s.request('/__test/response-gates/g1')).json()).status).toBe('released');
  expect((await (await s.request('/__test/response-gates/still-pending')).json()).status).toBe('pending');
  await s.request('/__test/response-gates/still-pending/release',{method:'POST'}); expect((await waiting).status).toBe(200);
 } finally {await s.close();}
},15000);
test('close drains a request whose body completes after close starts',async()=>{
 const s=await setup();
 try {
  await s.rules({id:'queue-delay',method:'GET',effect:'delay',delayMs:400});
  const blocker=s.request('/snapshot').catch(()=>null);
  for(let i=0;i<100;i++) {try {const d=JSON.parse(await readFile(s.dataFile,'utf8'));if(d.consumedFaultIds.includes('queue-delay')) break;} catch {} await new Promise(r=>setTimeout(r,5));}
  expect(JSON.parse(await readFile(s.dataFile,'utf8')).consumedFaultIds).toContain('queue-delay');
  const payload=JSON.stringify(body('late-body',0,'durable'));
  const req=http.request(s.server.url+'/snapshot',{method:'POST',headers:{Origin:origin,'Content-Length':Buffer.byteLength(payload)}});
  const done=new Promise(resolve=>{req.on('response',res=>{res.resume();res.on('end',resolve);});req.on('error',resolve);});
  await new Promise((resolve,reject)=>{req.on('error',reject);req.write(payload.slice(0,10),resolve);});
  const closing=s.server.close();
  req.end(payload.slice(10));
  await closing; await done; await blocker;
  const disk=JSON.parse(await readFile(s.dataFile,'utf8'));
  expect(disk.receipts['late-body'].result.version).toBe(1);
  const reopened=await startStrategyMockCatalog({port:0,dataFile:s.dataFile,allowedOrigin:origin});
  expect((await (await fetch(reopened.url+'/snapshot',{headers:{Origin:origin}})).json()).version).toBe(1);
  await reopened.close();
 } finally {await rm(s.dir,{recursive:true,force:true});}
});
test('release racing timeout or disconnect leaves one honest terminal state',async()=>{
 const s=await setup({testResponseGates:true,responseGateTimeoutMs:80}); try {
  await s.rules(rule('timeout-race')); const held=s.post(body('one',0,'a')); await pending(s,'timeout-race');
  await new Promise(r=>setTimeout(r,75));
  const release=await s.request('/__test/response-gates/timeout-race/release',{method:'POST'});
  expect((await held).status).toBe(200);
  const state=(await (await s.request('/__test/response-gates/timeout-race')).json()).status;
  expect(['released','expired']).toContain(state); expect(release.status).toBe(state==='released'?200:409);
  await s.rules(rule('disconnect-race')); const ac=new AbortController(); const post=s.post(body('two',1,'b'),{signal:ac.signal}).catch(()=>null); await pending(s,'disconnect-race');
  const releasePromise=s.request('/__test/response-gates/disconnect-race/release',{method:'POST'}); ac.abort();
  const result=await releasePromise; await post;
  const terminal=(await (await s.request('/__test/response-gates/disconnect-race')).json()).status;
  expect(['released','aborted']).toContain(terminal); expect(result.status).toBe(terminal==='released'?200:409);
  expect((await (await s.request('/snapshot')).json()).version).toBe(2);
 } finally {await s.close();}
});
