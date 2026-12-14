import { test } from 'vitest';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';

async function load() { return import('./strategy-lock-acceptance-proxy.mjs'); }
async function server(handler) { const s=http.createServer(handler); s.listen(0,'127.0.0.1'); await once(s,'listening'); return s; }
async function close(s) { s.closeAllConnections?.(); await new Promise(r=>s.close(r)); }
async function request(port,path='/',options={}) { return new Promise((resolve,reject)=>{ const q=http.request({host:'127.0.0.1',port,path,...options},r=>{let chunks=[];r.on('data',x=>chunks.push(x));r.on('end',()=>resolve({status:r.statusCode,headers:r.headers,body:Buffer.concat(chunks).toString()}));});q.on('error',reject);q.end(options.body); }); }

test('proxy streams real POST and preserves response, helper stays separate',async()=>{
 const {startLockAcceptanceProxy}=await load(); const upstream=await server((req,res)=>{let b='';req.on('data',x=>b+=x);req.on('end',()=>{res.writeHead(201,{'x-test':'kept','content-type':'text/plain'});res.write(req.url+'|'+req.headers['x-client']+'|');res.end(b);});});
 let proxy; try {proxy=await startLockAcceptanceProxy({port:0,upstreamPort:upstream.address().port}); const port=proxy.address().port;
 const result=await request(port,'/api?q=1',{method:'POST',headers:{'x-client':'ok'},body:'payload'});assert.deepEqual([result.status,result.headers['x-test'],result.body],[201,'kept','/api?q=1|ok|payload']);
 const helper=await request(port,'/__acceptance/web-lock');assert.equal(helper.status,200);assert.match(helper.body,/navigator\.locks\.request/);assert.match(helper.body,/tradereview\.strategy-workbench\.v12\.runs/);assert.match(helper.body,/获取锁/);assert.match(helper.body,/释放锁/);assert.doesNotMatch(helper.body,/sessionStorage/);
 assert.equal((await request(port,'/__acceptance/web-lock',{method:'POST'})).status,405);assert.equal((await request(port,'/',{headers:{host:'evil.example'}})).status,403);
 } finally {if(proxy)await close(proxy);await close(upstream);}
});

test('rejects unsafe configuration and returns 502 when upstream unavailable',async()=>{
 const {startLockAcceptanceProxy}=await load();await assert.rejects(()=>startLockAcceptanceProxy({port:0,upstreamPort:0}));await assert.rejects(()=>startLockAcceptanceProxy({port:12345,upstreamPort:12345}));
 const free=await server((_,r)=>r.end());const unused=free.address().port;await close(free);const proxy=await startLockAcceptanceProxy({port:0,upstreamPort:unused});try {assert.equal((await request(proxy.address().port)).status,502);}finally{await close(proxy);}
});

test('forwards websocket upgrade and duplex bytes',async()=>{
 const {startLockAcceptanceProxy}=await load();const upstream=await server((_,r)=>r.end());upstream.on('upgrade',(req,socket,head)=>{socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');socket.on('data',b=>socket.write(b));socket.on('end',()=>socket.destroy());if(head.length)socket.write(head);});const proxy=await startLockAcceptanceProxy({port:0,upstreamPort:upstream.address().port});
 try {const socket=net.connect(proxy.address().port,'127.0.0.1');await once(socket,'connect');socket.write(`GET /hmr HTTP/1.1\r\nHost: 127.0.0.1:${proxy.address().port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);let data='';for await(const b of socket){data+=b;if(data.includes('101 Switching Protocols')&&!data.includes('ping'))socket.write('ping');if(data.includes('ping')){socket.destroy();break;}}assert.match(data,/101 Switching Protocols/);assert.match(data,/ping/);}finally{await close(proxy);await close(upstream);}
});

test('helper buttons acquire, release, cancel and timeout with controlled lock API',async()=>{
 const {JSDOM}=await import('jsdom'); const {startLockAcceptanceProxy}=await load();const upstream=await server((_,r)=>r.end());const proxy=await startLockAcceptanceProxy({port:0,upstreamPort:upstream.address().port});
 try {const html=(await request(proxy.address().port,'/__acceptance/web-lock')).body.replace("finish('timeout'), 60000","finish('timeout'), 20");let pending;
 const dom=new JSDOM(html,{url:`http://127.0.0.1:${proxy.address().port}`,runScripts:'dangerously',beforeParse(window){window.navigator.locks={request(_name,{signal},cb){return new Promise((resolve,reject)=>{pending={begin:()=>Promise.resolve(cb()).then(resolve,reject)};signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});});}};}});
 const click=id=>dom.window.document.querySelector(id).click(), state=()=>dom.window.document.querySelector('#status').textContent, tick=()=>new Promise(r=>setTimeout(r,0));
 click('#acquire');assert.equal(state(),'queued');pending.begin();assert.equal(state(),'held');click('#release');await tick();assert.equal(state(),'released');
 click('#acquire');assert.equal(state(),'queued');click('#release');await tick();assert.equal(state(),'released');
 click('#acquire');pending.begin();await new Promise(r=>setTimeout(r,40));assert.equal(state(),'timeout');await tick();click('#acquire');await new Promise(r=>setTimeout(r,40));assert.equal(state(),'timeout');await tick();click('#acquire');dom.window.dispatchEvent(new dom.window.Event('pagehide'));await tick();assert.equal(state(),'closed');dom.window.close();
 }finally{await close(proxy);await close(upstream);}
});

test('client abort interrupts upstream streaming response',async()=>{
 const {startLockAcceptanceProxy}=await load();let disconnected;const done=new Promise(r=>disconnected=r);const upstream=await server((_,res)=>{res.writeHead(200);res.write('first');res.on('close',disconnected);});const proxy=await startLockAcceptanceProxy({port:0,upstreamPort:upstream.address().port});
 try {await new Promise((resolve,reject)=>{const req=http.get({host:'127.0.0.1',port:proxy.address().port},res=>res.once('data',()=>{req.destroy();resolve();}));req.on('error',reject);});await Promise.race([done,new Promise((_,reject)=>setTimeout(()=>reject(new Error('upstream did not disconnect')),1000))]);}finally{await close(proxy);await close(upstream);}
});

test('CLI fails closed without explicit valid listener and upstream',async()=>{
 const {spawnSync}=await import('node:child_process');const file=new URL('./strategy-lock-acceptance-proxy.mjs',import.meta.url).pathname;
 for(const args of [[],['--port','0','--upstream-port','1234'],['--port','1234','--upstream-port','1234'],['--port','1234','--upstream-port','evil']]) {const result=spawnSync(process.execPath,[file,...args],{encoding:'utf8',timeout:2000});assert.equal(result.status,1,JSON.stringify(args));}
});


test('explicit stop closes an active upgraded connection',async()=>{
 const {startLockAcceptanceProxy}=await load();const upstream=await server((_,r)=>r.end());upstream.on('upgrade',(_,socket)=>{socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');socket.on('end',()=>socket.destroy());});const proxy=await startLockAcceptanceProxy({port:0,upstreamPort:upstream.address().port});
 try {const socket=net.connect(proxy.address().port,'127.0.0.1');await once(socket,'connect');socket.write(`GET /hmr HTTP/1.1\r\nHost: 127.0.0.1:${proxy.address().port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);await once(socket,'data');const closed=once(socket,'close');await proxy.stop();await closed;}finally{await close(upstream);}
});

test('lock query displays snapshot, errors, and discards older or post-unload results',async()=>{
 const {JSDOM}=await import('jsdom');const {startLockAcceptanceProxy}=await load();const upstream=await server((_,r)=>r.end());const proxy=await startLockAcceptanceProxy({port:0,upstreamPort:upstream.address().port});let dom;
 try {const html=(await request(proxy.address().port,'/__acceptance/web-lock')).body;const deferred=[];
 dom=new JSDOM(html,{url:`http://127.0.0.1:${proxy.address().port}`,runScripts:'dangerously',beforeParse(window){window.navigator.locks={query(){return new Promise((resolve,reject)=>deferred.push({resolve,reject}));}};}});
 const button=dom.window.document.querySelector('#query'), output=dom.window.document.querySelector('#snapshot');assert.ok(button);assert.ok(output);const tick=()=>new Promise(r=>setTimeout(r,0));
 button.click();deferred.shift().resolve({held:[{name:'tradereview.strategy-workbench.v12.runs',mode:'exclusive',clientId:'a'},{name:'other',mode:'exclusive',clientId:'x'}],pending:[{name:'tradereview.strategy-workbench.v12.runs',mode:'exclusive',clientId:'b'}]});await tick();const snapshot=JSON.parse(output.textContent);assert.match(snapshot.queriedAt,/^\d{4}-\d\d-\d\dT/);assert.deepEqual(snapshot.held,[{name:'tradereview.strategy-workbench.v12.runs',mode:'exclusive',clientId:'a'}]);assert.deepEqual(snapshot.pending,[{name:'tradereview.strategy-workbench.v12.runs',mode:'exclusive',clientId:'b'}]);
 button.click();deferred.shift().reject(new Error('query failed'));await tick();assert.match(output.textContent,/query failed/);
 button.click();button.click();const older=deferred.shift(),newer=deferred.shift();newer.resolve({held:[],pending:[]});await tick();const latest=output.textContent;older.reject(new Error('stale'));await tick();assert.equal(output.textContent,latest);
 button.click();button.click();const olderSuccess=deferred.shift(),newerFailure=deferred.shift();newerFailure.reject(new Error('current error'));await tick();const failure=output.textContent;olderSuccess.resolve({held:[{name:'tradereview.strategy-workbench.v12.runs',mode:'exclusive',clientId:'stale'}],pending:[]});await tick();assert.equal(output.textContent,failure);assert.match(failure,/current error/);
 button.click();const abandoned=deferred.shift();dom.window.dispatchEvent(new dom.window.Event('pagehide'));abandoned.resolve({held:[{name:'tradereview.strategy-workbench.v12.runs',mode:'exclusive',clientId:'stale'}],pending:[]});await tick();assert.equal(output.textContent,failure);dom.window.dispatchEvent(new dom.window.Event('pageshow'));button.click();deferred.shift().resolve({held:[],pending:[]});await tick();assert.match(output.textContent,/queriedAt/);
 } finally {dom?.window.close();await close(proxy);await close(upstream);}
});


test('saved state reads only the selected fixed run and view keys without writes',async()=>{
 const {JSDOM}=await import('jsdom');const {startLockAcceptanceProxy}=await load();const upstream=await server((_,r)=>r.end());const proxy=await startLockAcceptanceProxy({port:0,upstreamPort:upstream.address().port});let dom;
 try {const html=(await request(proxy.address().port,'/__acceptance/web-lock')).body;const calls=[],writes=[];const records=new Map();
 dom=new JSDOM(html,{url:`http://127.0.0.1:${proxy.address().port}`,runScripts:'dangerously',beforeParse(w){Object.defineProperty(w,'localStorage',{value:{getItem(key){calls.push(key);return records.get(key)??null;},setItem(...args){writes.push(args);},removeItem(...args){writes.push(args);},clear(...args){writes.push(args);}}});}});
 const doc=dom.window.document,select=doc.querySelector('#experiment'),button=doc.querySelector('#read-saved'),output=doc.querySelector('#saved-state');assert.ok(select&&button&&output,'fixed sample selector and saved-state button must exist');
 const ids=['68e92723-7872-4584-95ce-9b61eda7028e','1cdb6fca-7c21-4aaf-b52b-f592fd55be43','38af4733-0ba6-4232-9ac6-883188de029b'];assert.deepEqual([...select.options].map(o=>o.value),ids);assert.deepEqual(calls,[]);
 const run={revision:4,viewRevision:3,market:'2024-07-08',view:'2024-07-05',result:'2024-07-03',resultRevision:2,paused:true,combinations:[{id:'c',execution:'2024-07-08',nested:{value:2}}],seenSources:[{sourceId:'x',through:'2024-07-05',action:'compare'},{sourceId:'y',through:'2024-07-03'}],ledger:'do not display'};const view={combinationId:'c',assetId:'a',mode:'value',period:'day',tab:'overview',ranges:{c:{day:{from:1,to:3}}},resultUi:{scrollY:50,focusId:'result'},extra:'private'};
 const prefix='tradereview.strategy-workbench.v12.';records.set(prefix+'run.'+ids[0],JSON.stringify(run));records.set(prefix+'view.'+ids[0],JSON.stringify(view));button.click();let result=JSON.parse(output.textContent);assert.equal(result.experimentId,ids[0]);assert.match(result.readAt,/^\d{4}-\d\d-\d\dT/);assert.deepEqual(result.run,{status:'saved',data:{revision:4,viewRevision:3,market:'2024-07-08',view:'2024-07-05',result:'2024-07-03',resultRevision:2,paused:true,combinations:run.combinations,seenSources:run.seenSources}});assert.deepEqual(result.view,{status:'saved',data:{combinationId:'c',assetId:'a',mode:'value',period:'day',tab:'overview',ranges:view.ranges,resultUi:view.resultUi}});
 select.value=ids[1];button.click();result=JSON.parse(output.textContent);assert.equal(result.experimentId,ids[1]);assert.deepEqual(result.run,{status:'missing',data:null});assert.deepEqual(result.view,{status:'missing',data:null});
 records.set(prefix+'run.'+ids[2],'{broken');records.set(prefix+'view.'+ids[2],'null');select.value=ids[2];button.click();result=JSON.parse(output.textContent);assert.equal(result.run.status,'error');assert.equal(result.view.status,'error');assert.match(result.run.error,/解析/);
 assert.deepEqual(calls,ids.flatMap(id=>[prefix+'run.'+id,prefix+'view.'+id]));assert.deepEqual(writes,[]);
 const forged=doc.createElement('option');forged.value='unapproved';select.append(forged);select.value='unapproved';button.click();assert.equal(calls.length,6);select.value=ids[2];
 dom.window.dispatchEvent(new dom.window.Event('pagehide'));const last=output.textContent;button.click();assert.equal(output.textContent,last);assert.equal(calls.length,6);dom.window.dispatchEvent(new dom.window.Event('pageshow'));button.click();assert.equal(calls.length,8);assert.deepEqual(writes,[]);
 } finally {dom?.window.close();await close(proxy);await close(upstream);}
});
