import { test, expect } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startStrategyMockCatalog } from './strategy-mock-catalog.mjs';

const origin = 'http://127.0.0.1:3333';
const key = 'tradereview.strategy-workbench.v12.catalog';
test('CAS, receipts, restart and fault recovery over HTTP', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'catalog-')); const dataFile = join(dir, 'data.json'); const faultFile = join(dir, 'fault.json');
 await writeFile(faultFile, JSON.stringify({rules:[]})); let server;
 try {
  const start = async () => server = await startStrategyMockCatalog({port:0,dataFile,allowedOrigin:origin,faultFile});
  await start();
  const get = () => fetch(server.url + '/snapshot', {headers:{Origin:origin}});
  const post = body => fetch(server.url + '/snapshot', {method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const body = (id, version, value) => ({expectedVersion:version,operationId:id,action:'saveDraft',changes:{[key]:value}});
  expect(await (await get()).json()).toEqual({version:0,values:{}});
  const [a,b] = await Promise.all([post(body('a',0,'a')),post(body('b',0,'b'))]); expect([a.status,b.status].sort()).toEqual([200,409]);
  const winner = a.status === 200 ? body('a',0,'a') : body('b',0,'b');
  expect((await post(winner)).status).toBe(200); expect((await post({...winner,action:'confirm'})).status).toBe(409);
  await writeFile(faultFile, JSON.stringify({rules:[{id:'reject',method:'POST',effect:'reject'}]}));
  expect((await post(body('c',1,'c'))).status).toBe(503); expect((await post(body('c',1,'c'))).status).toBe(200);
  await writeFile(faultFile, JSON.stringify({rules:[{id:'drop',method:'POST',effect:'drop-after-commit'}]}));
  await expect(post(body('d',2,'d'))).rejects.toThrow();
  await server.close(); await start(); expect(await (await post(body('d',2,'d'))).json()).toEqual({version:3,values:{[key]:'d'}});
  expect((await fetch(server.url+'/snapshot')).status).toBe(403);
  expect((await post({...body('e',3,'x'),changes:{bad:'x'}})).status).toBe(400);
 } finally { if(server) await server.close(); await rm(dir,{recursive:true,force:true}); }
});
test('rejects invalid configuration', async () => { await expect(startStrategyMockCatalog({port:0,dataFile:'relative.sqlite',allowedOrigin:origin})).rejects.toThrow(); });
test('validates origin, routes, body size, faults and persistent data', async () => {
 const dir = await mkdtemp(join(tmpdir(),'catalog-')); const dataFile = join(dir,'data.json'); const faultFile = join(dir,'fault.json'); let server;
 try {
  await writeFile(faultFile,JSON.stringify({rules:[{id:'read-fail',method:'GET',effect:'reject'}]}));
  server = await startStrategyMockCatalog({port:0,dataFile,faultFile,allowedOrigin:origin});
  const request = (path, options={}) => fetch(server.url+path,{...options,headers:{Origin:origin,...options.headers}});
  expect((await request('/snapshot')).status).toBe(503); expect(await (await request('/snapshot')).json()).toEqual({version:0,values:{}});
  expect((await request('/other')).status).toBe(404); expect((await request('/snapshot',{method:'PUT'})).status).toBe(405);
  expect((await request('/snapshot',{method:'OPTIONS'})).status).toBe(204);
  expect((await request('/snapshot',{headers:{Origin:'http://127.0.0.1:4444'}})).status).toBe(403);
  expect((await request('/snapshot',{method:'POST',body:'x'.repeat(1048577)})).status).toBe(413);
  await server.close(); server = null; await writeFile(dataFile,'{}');
  await expect(startStrategyMockCatalog({port:0,dataFile,allowedOrigin:origin})).rejects.toThrow();
  await expect(startStrategyMockCatalog({port:0,dataFile,allowedOrigin:'http://localhost:3333'})).rejects.toThrow();
 } finally { if(server) await server.close(); await rm(dir,{recursive:true,force:true}); }
});
test('exclusive data ownership survives refusal and is released on close or listen failure', async () => {
 const dir = await mkdtemp(join(tmpdir(),'catalog-lock-')); const dataFile = join(dir,'data.json'); let first, second;
 try {
  first = await startStrategyMockCatalog({port:0,dataFile,allowedOrigin:origin});
  const payload = {expectedVersion:0,operationId:'persisted',action:'confirm',changes:{[key]:'saved'}};
  const post = server => fetch(server.url+'/snapshot',{method:'POST',headers:{Origin:origin},body:JSON.stringify(payload)});
  expect((await post(first)).status).toBe(200);
  await expect(startStrategyMockCatalog({port:0,dataFile,allowedOrigin:origin})).rejects.toThrow();
  expect(await (await post(first)).json()).toEqual({version:1,values:{[key]:'saved'}});
  const port = Number(new URL(first.url).port);
  const otherFile = join(dir,'other.json');
  await expect(startStrategyMockCatalog({port,dataFile:otherFile,allowedOrigin:origin})).rejects.toThrow();
  second = await startStrategyMockCatalog({port:0,dataFile:otherFile,allowedOrigin:origin}); await second.close(); second = null;
  await first.close(); first = null;
  second = await startStrategyMockCatalog({port:0,dataFile,allowedOrigin:origin});
  expect(await (await post(second)).json()).toEqual({version:1,values:{[key]:'saved'}});
 } finally { if(first) await first.close(); if(second) await second.close(); await rm(dir,{recursive:true,force:true}); }
});
test('blocks replacing an unknown baseline even when the incoming snapshot omits its marker', async () => {
 const dir=await mkdtemp(join(tmpdir(),'catalog-unknown-')); const dataFile=join(dir,'data.json'); let server;
 const initial={version:1,values:{[key]:JSON.stringify({referenceCoverage:{strategies:'unknown',experiments:'complete'}})}};
 try {
  await writeFile(dataFile,JSON.stringify({snapshot:initial,receipts:{},consumedFaultIds:[]}));
  server=await startStrategyMockCatalog({port:0,dataFile,allowedOrigin:origin});
  const result=await fetch(server.url+'/snapshot',{method:'POST',headers:{Origin:origin},body:JSON.stringify({expectedVersion:1,operationId:'bypass',action:'manage',changes:{[key]:'{}'}})});
  expect(result.status).toBe(409);
  const forged=await fetch(server.url+'/snapshot',{method:'POST',headers:{Origin:origin},body:JSON.stringify({expectedVersion:1,operationId:'forged-complete',action:'manage',changes:{[key]:JSON.stringify({referenceCoverage:{strategies:'complete',experiments:'complete'}})}})});
  expect(forged.status).toBe(409);
  expect(await (await fetch(server.url+'/snapshot',{headers:{Origin:origin}})).json()).toEqual(initial);
 } finally { if(server) await server.close(); await rm(dir,{recursive:true,force:true}); }
});
test('fails closed on malformed authority coverage', async () => {
 for (const bad of [null,{strategies:'complete'}, {strategies:'complete',experiments:'bad'}]) {
  const dir=await mkdtemp(join(tmpdir(),'catalog-invalid-')); const dataFile=join(dir,'data.json'); let server;
  const initial={version:1,values:{[key]:JSON.stringify({referenceCoverage:bad})}};
  try {
   await writeFile(dataFile,JSON.stringify({snapshot:initial,receipts:{},consumedFaultIds:[]})); server=await startStrategyMockCatalog({port:0,dataFile,allowedOrigin:origin});
   const result=await fetch(server.url+'/snapshot',{method:'POST',headers:{Origin:origin},body:JSON.stringify({expectedVersion:1,operationId:'bypass',action:'manage',changes:{[key]:'{}'}})});
   expect(result.status).toBe(409); expect(await (await fetch(server.url+'/snapshot',{headers:{Origin:origin}})).json()).toEqual(initial);
  } finally { if(server) await server.close(); await rm(dir,{recursive:true,force:true}); }
 }
});
