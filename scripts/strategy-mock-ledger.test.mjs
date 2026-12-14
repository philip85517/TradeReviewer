import { test, expect } from 'vitest';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCatalog, strategyKey } from '../app/lib/strategy-workbench/catalog.ts';
import { calculateLedger } from '../app/lib/strategy-workbench/mock-ledger.ts';
import { startStrategyMockCatalog } from './strategy-mock-catalog.mjs';

const key = 'tradereview.strategy-workbench.v12.catalog';
const origin = 'http://127.0.0.1:3333';
test('confirmed experiment reveals one complete trading day without exposing the future', async () => {
 const data = new Map();
 const catalog = createCatalog({getItem:k=>data.get(k) ?? null,setItem:(k,v)=>data.set(k,v)},async f=>f());
 let db = await catalog.read();
 const selected = db.strategies.map(strategyKey);
 const funds = Object.fromEntries(selected.map(k=>[k,{capital:'100000',currency:'CNY',feePercent:'0.03',slippagePercent:'0.1',shareRule:'whole'}]));
 db = await catalog.saveDraft({id:'d',submissionKey:'s',name:'run',step:4,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected,funds,partial:false},db.revision);
 db = await catalog.confirm('d',db.revision);
 const experiment = db.experiments[0];
 const dir = await mkdtemp(join(tmpdir(),'ledger-http-')); let server;
 try {
  server = await startStrategyMockCatalog({port:0,dataFile:join(dir,'data.json'),allowedOrigin:origin});
  const post = (path,body)=>fetch(server.url+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const get = path=>fetch(server.url+path,{headers:{Origin:origin}});
  expect((await post('/snapshot',{expectedVersion:0,operationId:'catalog',action:'confirm',changes:{[key]:data.get(key)}})).status).toBe(200);
  const status = async expected => { const before=await readFile(join(dir,'data.json'),'utf8'); const response=await get('/run-statuses'); expect(await response.json()).toEqual({statuses:{[experiment.id]:expected}}); expect(await readFile(join(dir,'data.json'),'utf8')).toBe(before); };
  await status('未开始');
  const path = `/experiments/${encodeURIComponent(experiment.id)}`;
  const initialResponse = await get(path+'/revealed-ledger'); expect(initialResponse.status).toBe(200);
  const initial = await initialResponse.json(); expect(initial.marketThrough).toBe(experiment.t0);
  for(const book of initial.ledger.books) { const q=book.quotes[0]; expect(q.open).toBe(q.close*0.995); expect(q.high).toBe(q.close*1.01); expect(q.low).toBe(q.close*0.99); }
  const initialDisk=JSON.parse(await readFile(join(dir,'data.json'),'utf8')); expect(initialDisk.ledgers[experiment.id].full.books[0].quotes[0]).not.toHaveProperty('open');
  for (const book of initial.ledger.books) { expect(book.trades).toEqual([]); expect(book.quotes.every(q=>q.day<=experiment.t0)).toBe(true); expect(book.plans.every(p=>p.updates.every(u=>u.day<=experiment.t0))).toBe(true); }
  expect(await (await get(path+'/revealed-ledger')).json()).toEqual(initial);
  const next = await post(path+'/reveal-next',{expectedRevealRevision:0,operationId:'first',action:'advance'}); expect(next.status).toBe(200);
  await status('暂停');
  const revealed = await next.json(); expect(revealed.marketThrough).toBe('2024-06-17');
  for(const [i,book] of revealed.ledger.books.entries()) { expect(book.trades).toHaveLength(1); expect(book.quotes).toHaveLength(2); expect(book.quotes[0]).toEqual(initial.ledger.books[i].quotes[0]); }
  const disk=JSON.parse(await readFile(join(dir,'data.json'),'utf8')); expect(disk.ledgers[experiment.id].receipts.first.result.ledger.books[0].quotes[0]).not.toHaveProperty('open');
  expect(await (await post(path+'/reveal-next',{expectedRevealRevision:0,operationId:'first',action:'advance'})).json()).toEqual(revealed);
  expect((await post(path+'/reveal-next',{expectedRevealRevision:0,operationId:'first',action:'reveal'})).status).toBe(409);
  expect((await post(path+'/reveal-next',{expectedRevealRevision:0,operationId:'second',action:'advance'})).status).toBe(409);
  expect((await get(path+'/revealed-ledger?day=2024-06-20')).status).toBe(404);
  await server.close(); server=await startStrategyMockCatalog({port:0,dataFile:join(dir,'data.json'),allowedOrigin:origin});
  expect(await (await get(path+'/revealed-ledger')).json()).toEqual(revealed);
  expect(await (await post(path+'/reveal-next',{expectedRevealRevision:0,operationId:'first',action:'advance'})).json()).toEqual(revealed);
  expect((await post('/snapshot',{expectedVersion:1,operationId:'catalog2',action:'manage',changes:{[key]:data.get(key)}})).status).toBe(200);
  expect(await (await get(path+'/revealed-ledger')).json()).toEqual(revealed);
  let revision=1; let current=revealed;
  while(current.marketThrough!==experiment.actualEnd) { const response=await post(path+'/reveal-next',{expectedRevealRevision:revision,operationId:`op-${revision}`,action:'reveal'}); expect(response.status).toBe(200); current=await response.json(); revision++; }
  await status('完成');
  expect((await post(path+'/reveal-next',{expectedRevealRevision:revision,operationId:'end',action:'advance'})).status).toBe(409);
  expect((await get('/experiments/unknown/revealed-ledger')).status).toBe(404);
 } finally { if(server) await server.close(); await rm(dir,{recursive:true,force:true}); }
});


test('ledger faults, durable receipts and concurrent writers preserve a complete prefix', async () => {
 const data=new Map();
 const catalog=createCatalog({getItem:k=>data.get(k) ?? null,setItem:(k,v)=>data.set(k,v)},async f=>f());
 let db=await catalog.read(); const selected=db.strategies.map(strategyKey);
 const funds=Object.fromEntries(selected.map(k=>[k,{capital:'100000',currency:'CNY',feePercent:'0.03',slippagePercent:'0.1',shareRule:'whole'}]));
 db=await catalog.saveDraft({id:'fault-draft',submissionKey:'fault-submission',name:'fault journey',step:4,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected,funds,partial:false},db.revision);
 db=await catalog.confirm('fault-draft',db.revision);
 const dir=await mkdtemp(join(tmpdir(),'ledger-fault-')); const dataFile=join(dir,'data.json'), faultFile=join(dir,'fault.json'); let server;
 const rules=async (...rules)=>writeFile(faultFile,JSON.stringify({rules}));
 const start=async()=>{server=await startStrategyMockCatalog({port:0,dataFile,faultFile,allowedOrigin:origin});};
 const get=path=>fetch(server.url+path,{headers:{Origin:origin}});
 const post=(path,body)=>fetch(server.url+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
 const body=(revision,operationId,action='advance')=>({expectedRevealRevision:revision,operationId,action});
 const path=`/experiments/${encodeURIComponent(db.experiments[0].id)}`;
 const ledger=path+'/revealed-ledger', next=path+'/reveal-next';
 try {
  await rules(); await start();
  const catalogBody={expectedVersion:0,operationId:'catalog',action:'confirm',changes:{[key]:data.get(key)}};
  expect((await post('/snapshot',catalogBody)).status).toBe(200);
  const initial=await (await get(ledger)).json(); expect(initial.revealRevision).toBe(0);
  await rules({id:'pre',method:'POST',action:'revealNext',effect:'reject'});
  const first=body(0,'first'); expect((await post(next,first)).status).toBe(503);
  expect(await (await get(ledger)).json()).toEqual(initial);
  const firstResponse=await post(next,first); expect(firstResponse.status).toBe(200); const firstResult=await firstResponse.json(); expect(firstResult.revealRevision).toBe(1);
  await server.close(); server=undefined; await start();
  // The consumed precommit fault remains consumed across restart.
  const second=body(1,'second'); const secondResponse=await post(next,second); expect(secondResponse.status).toBe(200); const secondResult=await secondResponse.json(); expect(secondResult.revealRevision).toBe(2);
  await rules({id:'lost',method:'POST',action:'revealNext',effect:'drop-after-commit'});
  const third=body(2,'third'); await expect(post(next,third)).rejects.toThrow();
  await server.close(); server=undefined; await start();
  const committed=await (await get(ledger)).json(); expect(committed.revealRevision).toBe(3);
  await rules({id:'new-reject',method:'POST',action:'revealNext',effect:'reject'});
  const replay=await post(next,third); expect(replay.status).toBe(200); expect(await replay.json()).toEqual(committed);
  expect((await post(next,{...third,action:'reveal'})).status).toBe(409);
  expect(await (await get(ledger)).json()).toEqual(committed);
  // Replay did not consume the new fault; a fresh operation does.
  const fourth=body(3,'fourth'); expect((await post(next,fourth)).status).toBe(503);
  expect(await (await get(ledger)).json()).toEqual(committed);
  const [a,b]=await Promise.all([post(next,fourth),post(next,body(3,'rival'))]);
  expect([a.status,b.status].sort()).toEqual([200,409]);
  const winner=a.status===200?fourth:body(3,'rival'); const winningResponse=await (a.status===200?a:b).json();
  expect(winningResponse.revealRevision).toBe(4); expect(winningResponse.reveals).toHaveLength(4);
  const updated={expectedVersion:1,operationId:'catalog-later',action:'manage',changes:{[key]:data.get(key)}};
  expect((await post('/snapshot',updated)).status).toBe(200);
  await server.close(); server=undefined; await start();
  expect(await (await get(ledger)).json()).toEqual(winningResponse);
  expect(await (await post(next,third)).json()).toEqual(committed);
  expect(await (await post(next,winner)).json()).toEqual(winningResponse);
  expect(await (await post('/snapshot',updated)).json()).toEqual({version:2,values:{[key]:data.get(key)}});
  // A targeted ledger-read fault leaves snapshot reads untouched.
  await rules({id:'read',method:'GET',action:'readLedger',effect:'reject'});
  expect((await get('/snapshot')).status).toBe(200); expect((await get(ledger)).status).toBe(503);
  expect(await (await get(ledger)).json()).toEqual(winningResponse);
  expect((await post('/snapshot',{...updated,operationId:'invalid-action',expectedVersion:2,action:'revealNext'})).status).toBe(400);
  expect((await (await get('/snapshot')).json()).version).toBe(2);
 } finally { if(server) await server.close(); await rm(dir,{recursive:true,force:true}); }
});


async function confirmed(date='2024-06-14',partial=false) {
 const data=new Map(); const catalog=createCatalog({getItem:k=>data.get(k) ?? null,setItem:(k,v)=>data.set(k,v)},async f=>f());
 let db=await catalog.read(); const selected=db.strategies.map(strategyKey);
 const funds=Object.fromEntries(selected.map((k,i)=>[k,{capital:i?'0.01':'0.02',currency:i?'USD':'CNY',feePercent:i?'2':'1',slippagePercent:i?'3':'4',shareRule:i?'fractional':'whole'}]));
 db=await catalog.saveDraft({id:'small',submissionKey:'small',name:'small',step:4,date,time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected,funds,partial},db.revision);
 db=await catalog.confirm('small',db.revision); return {db,raw:data.get(key)};
}
const headers={Origin:origin,'Content-Type':'application/json'};
test('old file migration, small configured books, protocol boundaries and unrelated catalog edits', async()=>{
 const {db,raw}=await confirmed(); const e=db.experiments[0]; const dir=await mkdtemp(join(tmpdir(),'ledger-config-')); const dataFile=join(dir,'data.json'); let server;
 const get=(path,options={})=>fetch(server.url+path,{headers,...options});
 const post=(path,b)=>fetch(server.url+path,{method:'POST',headers,body:JSON.stringify(b)});
 const path=`/experiments/${encodeURIComponent(e.id)}`, ledger=path+'/revealed-ledger', next=path+'/reveal-next';
 try {
  const old={snapshot:{version:1,values:{[key]:raw}},receipts:{},consumedFaultIds:['old-fault']}; await writeFile(dataFile,JSON.stringify(old));
  server=await startStrategyMockCatalog({port:0,dataFile,allowedOrigin:origin});
  expect((await post(next,{expectedRevealRevision:0,operationId:'uninitialized',action:'advance'})).status).toBe(409);
  expect((await get('/experiments/missing/revealed-ledger')).status).toBe(404);
  expect((await get(ledger,{headers:{Origin:'http://127.0.0.1:4444'}})).status).toBe(403);
  expect((await get(ledger+'?date=2024-06-20')).status).toBe(404);
  expect((await get(ledger,{method:'PUT'})).status).toBe(405);
  expect((await post(next,{expectedRevealRevision:0,operationId:'x',action:'advance',day:'2024-06-20'})).status).toBe(400);
  expect((await post(next,{expectedRevealRevision:-1,operationId:'x',action:'advance'})).status).toBe(400);
  expect((await fetch(server.url+next,{method:'POST',headers,body:'x'.repeat(1048577)})).status).toBe(413);
  const initial=await (await get(ledger)).json(); expect(initial.revealRevision).toBe(0);
  for(const b of initial.ledger.books) { expect(b.trades).toEqual([]); expect(b.quotes.every(q=>q.day===e.t0)).toBe(true); expect(b.plans.flatMap(p=>p.updates)).toEqual([]); expect(b.assets.map(a=>a.id).sort()).toEqual([...new Set(b.quotes.map(q=>q.assetId))].sort()); }
  const stored=JSON.parse(await readFile(dataFile,'utf8')); expect(stored.consumedFaultIds).toEqual(['old-fault']); expect(stored.snapshot).toEqual(old.snapshot); expect(stored.receipts).toEqual(old.receipts);
  const advance={expectedRevealRevision:0,operationId:'buy',action:'advance'}; const res=await post(next,advance); expect(res.status).toBe(200); const one=await res.json();
  for(const b of one.ledger.books) {
   const c=e.combinations.find(c=>c.id===b.combinationId), trade=b.trades[0], quote=b.quotes.find(q=>q.day===one.marketThrough), prior=b.quotes.find(q=>q.day===e.t0);
   expect(b.configuration).toMatchObject({capital:c.capital,currency:c.currency,feePercent:c.feePercent,slippagePercent:c.slippagePercent,shareRule:c.shareRule,strategyId:c.strategy.id,strategyVersion:c.strategy.version});
   expect(trade.price).toBeCloseTo(prior.close*(1+c.slippagePercent/100),12); expect(trade.fee).toBeCloseTo(trade.quantity*trade.price*c.feePercent/100,12);
   const cash=c.capital-trade.quantity*trade.price-trade.fee; const value=cash+trade.quantity*quote.close;
   const actual=calculateLedger(b,c.capital,one.marketThrough,one.marketThrough); expect(actual.cash).toBeCloseTo(cash,12); expect(actual.value).toBeCloseTo(value,12); expect(actual.fee).toBeCloseTo(trade.fee,12); expect(cash).toBeGreaterThanOrEqual(0); expect(value).toBeGreaterThan(0); if(c.shareRule==='whole') expect(Number.isInteger(trade.quantity)).toBe(true); else expect(trade.quantity%1).not.toBe(0);
  }
  const changed=JSON.parse(raw); changed.packages[0].note='unrelated'; changed.revision++;
  expect((await post('/snapshot',{expectedVersion:1,operationId:'note',action:'manage',changes:{[key]:JSON.stringify(changed)}})).status).toBe(200);
  expect(await (await get(ledger)).json()).toEqual(one);
  await server.close(); server=undefined; server=await startStrategyMockCatalog({port:0,dataFile,allowedOrigin:origin}); expect(await (await get(ledger)).json()).toEqual(one);
  const altered=structuredClone(changed); altered.experiments[0].combinations[0].capital*=2;
  expect((await post('/snapshot',{expectedVersion:2,operationId:'alter',action:'manage',changes:{[key]:JSON.stringify(altered)}})).status).toBe(200);
  expect((await get(ledger)).status).toBe(409);
 } finally {if(server) await server.close(); await rm(dir,{recursive:true,force:true});}
});

test('confirmed final calendar day is cash only and cannot advance',async()=>{
 const {db,raw}=await confirmed('2024-07-11',true); const e=db.experiments[0]; expect(e.t0).toBe(e.actualEnd);
 const dir=await mkdtemp(join(tmpdir(),'ledger-end-')); let server;
 try { server=await startStrategyMockCatalog({port:0,dataFile:join(dir,'data.json'),allowedOrigin:origin});
  const post=(p,b)=>fetch(server.url+p,{method:'POST',headers,body:JSON.stringify(b)});
  expect((await post('/snapshot',{expectedVersion:0,operationId:'c',action:'confirm',changes:{[key]:raw}})).status).toBe(200);
  const path=`/experiments/${e.id}`; const response=await fetch(server.url+path+'/revealed-ledger',{headers}); expect(response.status).toBe(200); const result=await response.json();
  expect(result.ledger.books.every(b=>b.trades.length===0)).toBe(true); expect((await post(path+'/reveal-next',{expectedRevealRevision:0,operationId:'end',action:'advance'})).status).toBe(409);
 } finally {if(server) await server.close(); await rm(dir,{recursive:true,force:true});}
});

test('startup rejects corrupted private records and catalog mismatch',async()=>{
 const {db,raw}=await confirmed(); const e=db.experiments[0], dir=await mkdtemp(join(tmpdir(),'ledger-corrupt-')), dataFile=join(dir,'data.json'); let server;
 try {
  server=await startStrategyMockCatalog({port:0,dataFile,allowedOrigin:origin}); const post=(p,b)=>fetch(server.url+p,{method:'POST',headers,body:JSON.stringify(b)});
  await post('/snapshot',{expectedVersion:0,operationId:'c',action:'confirm',changes:{[key]:raw}});
  const path=`/experiments/${e.id}`; await fetch(server.url+path+'/revealed-ledger',{headers}); await post(path+'/reveal-next',{expectedRevealRevision:0,operationId:'buy',action:'advance'});
  await server.close(); server=undefined; const valid=JSON.parse(await readFile(dataFile,'utf8'));
  const cases=[
   s=>{s.ledgers[e.id].reveals[0].day='2024-06-20';},
   s=>{s.ledgers[e.id].receipts.buy.result.marketThrough='2024-06-20';},
   s=>{s.ledgers[e.id].full.books[0].trades[0].fee+=1;},
   s=>{s.ledgers[e.id].signature='bad';},
   s=>{const c=JSON.parse(s.snapshot.values[key]); c.experiments[0].combinations[0].capital*=2; s.snapshot.values[key]=JSON.stringify(c);},
   s=>{const c=JSON.parse(s.snapshot.values[key]); c.experiments=[]; s.snapshot.values[key]=JSON.stringify(c);},
   s=>{const c=JSON.parse(s.snapshot.values[key]); delete c.experiments[0].name; s.snapshot.values[key]=JSON.stringify(c);},
   s=>{const c=JSON.parse(s.snapshot.values[key]); delete c.experiments[0].seenSources; s.snapshot.values[key]=JSON.stringify(c);},
  ];
  for(const mutate of cases) {const corrupted=structuredClone(valid); mutate(corrupted); await writeFile(dataFile,JSON.stringify(corrupted)); let unexpected; try { unexpected=await startStrategyMockCatalog({port:0,dataFile,allowedOrigin:origin}); } catch { continue; } finally { if(unexpected) await unexpected.close(); } throw new Error('corrupt current catalog or ledger accepted');}
 } finally {if(server) await server.close(); await rm(dir,{recursive:true,force:true});}
});


test('invalid catalog and experiment bounds fail without synthetic data',async()=>{
 const {db,raw}=await confirmed(); const dir=await mkdtemp(join(tmpdir(),'ledger-invalid-')); let server;
 try {server=await startStrategyMockCatalog({port:0,dataFile:join(dir,'data.json'),allowedOrigin:origin});
  const post=b=>fetch(server.url+'/snapshot',{method:'POST',headers,body:JSON.stringify(b)});
  const read=()=>fetch(server.url+`/experiments/${db.experiments[0].id}/revealed-ledger`,{headers});
  const write=(version,id,value)=>post({expectedVersion:version,operationId:id,action:'confirm',changes:{[key]:value}});
  expect((await write(0,'malformed','{')).status).toBe(200); expect((await read()).status).toBe(500);
  const invalid=JSON.parse(raw); invalid.experiments[0].actualEnd='2024-06-15';
  expect((await write(1,'invalid',JSON.stringify(invalid))).status).toBe(200); expect((await read()).status).toBe(500);
  expect((await write(2,'valid',raw)).status).toBe(200); expect((await read()).status).toBe(200);
 } finally {if(server) await server.close(); await rm(dir,{recursive:true,force:true});}
});

test('malformed confirmed experiment cannot initialize or survive restart',async()=>{
 const {db,raw}=await confirmed(); const id=db.experiments[0].id;
 const mutations=[
  e=>{delete e.timezone;}, e=>{e.dataVersion='arbitrary-invalid';}, e=>{delete e.nominalEnd;},
  e=>{delete e.duration;}, e=>{delete e.time;}, e=>{delete e.market;}, e=>{delete e.universe;},
  e=>{e.time='14:59';}, e=>{e.timezone='UTC';}, e=>{e.nominalEnd='2024-07-11';},
  e=>{e.actualEnd='2024-06-18';}, e=>{e.partial=false; e.t0='2024-07-11'; e.actualEnd=e.t0; e.nominalEnd='2024-07-18';},
  e=>{e.combinations[0].feePercent=101;}, e=>{e.combinations[0].strategy.configuration.execution='';},
 ];
 const dir=await mkdtemp(join(tmpdir(),'ledger-confirm-invalid-')); let server;
 try {
  const dataFile=join(dir,'data.json'); server=await startStrategyMockCatalog({port:0,dataFile,allowedOrigin:origin});
  const post=(version,value)=>fetch(server.url+'/snapshot',{method:'POST',headers,body:JSON.stringify({expectedVersion:version,operationId:`version-${version}`,action:'confirm',changes:{[key]:value}})});
  const read=()=>fetch(server.url+`/experiments/${id}/revealed-ledger`,{headers});
  let version=0;
  for(const mutate of mutations) {const catalog=JSON.parse(raw); mutate(catalog.experiments[0]); expect((await post(version++,JSON.stringify(catalog))).status).toBe(200); expect((await read()).status).toBe(500);}
  expect((await post(version,raw)).status).toBe(200); expect((await read()).status).toBe(200);
  await server.close(); server=undefined; const valid=JSON.parse(await readFile(dataFile,'utf8'));
  for(const mutate of mutations) {
   const s=structuredClone(valid), catalog=JSON.parse(s.snapshot.values[key]), e=catalog.experiments[0], record=s.ledgers[id]; mutate(e); record.experiment=structuredClone(e);
   record.signature=JSON.stringify({id:e.id,t0:e.t0,actualEnd:e.actualEnd,nominalEnd:e.nominalEnd,duration:e.duration,time:e.time,timezone:e.timezone,market:e.market,universe:e.universe,dataVersion:e.dataVersion,combinations:e.combinations});
   s.snapshot.values[key]=JSON.stringify(catalog); await writeFile(dataFile,JSON.stringify(s));
   let unexpected; try {unexpected=await startStrategyMockCatalog({port:0,dataFile,allowedOrigin:origin});} catch {continue;} finally {if(unexpected) await unexpected.close();}
   throw new Error('invalid confirmed experiment accepted at startup');
  }
 } finally {if(server) await server.close(); await rm(dir,{recursive:true,force:true});}
});
