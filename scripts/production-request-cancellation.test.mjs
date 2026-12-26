import {afterEach, expect, test, vi} from 'vitest';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {statSync} from 'node:fs';
import {resolve, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {request} from 'node:http';
import {tmpdir} from 'node:os';
import {sanitizeAssetAcceptEncoding,startAbortableProductionServer} from './production-request-cancellation.mjs';
import {startProdServer} from 'vinext/server/prod-server';

let dir, server;
afterEach(async()=>{ if(server) await new Promise(r=>server.close(r)); server=undefined; if(dir) await rm(dir,{recursive:true,force:true}); delete globalThis.__cancelFixture; });
async function fixture(custom, options={}) {
  dir=await mkdtemp(join(process.env.TRADEREVIEW_TEST_RESOURCE_ROOT ?? tmpdir(),'tradereview-cancel-test-'));
  await mkdir(join(dir,'server'),{recursive:true}); await mkdir(join(dir,'client'));
  const entry=join(dir,'server/index.js');
  await writeFile(entry,'export default globalThis.__cancelFixture;');
  let entered; const ready=new Promise(r=>entered=r);
  let signal;
  const handler={async fetch(req,env,ctx){signal=req.signal; entered(); if(custom) return custom.call(this,req,env,ctx); await new Promise(r=>setTimeout(r,400)); return new Response('ok');}};
  globalThis.__cancelFixture=handler;
  const imported=(await import(`${pathToFileURL(entry).href}?t=${statSync(entry).mtimeMs}`)).default;
  const start=()=>startProdServer({port:0,host:'127.0.0.1',outDir:dir,noCompression:!options.compress});
  const result=await startAbortableProductionServer(imported,start);
  server=result.server;
  return {port:result.port,ready,getSignal:()=>signal};
}

test('asset accept-encoding keeps only exact positive variants',()=>{
  expect(sanitizeAssetAcceptEncoding('/assets/app.js','br;q=0, gzip;q=0.5, notbr')).toBe('gzip');
  expect(sanitizeAssetAcceptEncoding('/assets/app.js','notbr')).toBeUndefined();
  expect(sanitizeAssetAcceptEncoding('/assets/app.js','br;q=0')).toBeUndefined();
  expect(sanitizeAssetAcceptEncoding('/assets/app.js','identity')).toBe('identity');
  expect(sanitizeAssetAcceptEncoding('/assets/app.js',undefined)).toBeUndefined();
  expect(sanitizeAssetAcceptEncoding('/api/data','br;q=0, gzip')).toBe('br;q=0, gzip');
});

test('request bridge rewrites only static asset accept-encoding',async()=>{
  const {createServer}=await import('node:http');
  const seen=[];
  const s=createServer((req,res)=>{seen.push({url:req.url,encoding:req.headers['accept-encoding']});res.end('ok');});
  await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));
  server=s;
  await startAbortableProductionServer({fetch(){return new Response('unused');}},async()=>({server:s,port:s.address().port}));
  const get=(path,acceptEncoding)=>new Promise((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port:s.address().port,path,headers:{'accept-encoding':acceptEncoding}},res=>{res.resume();res.on('end',resolve);});
    req.on('error',reject);req.end();
  });
  await get('/assets/app.js','notbr');
  await get('/assets/app.js','br;q=0, gzip');
  await get('/api/data','notbr');
  expect(seen).toEqual([
    {url:'/assets/app.js',encoding:undefined},
    {url:'/assets/app.js',encoding:'gzip'},
    {url:'/api/data',encoding:'notbr'}
  ]);
});

test('socket disconnect aborts the real vinext handler signal',async()=>{
  let completed=false;
  const f=await fixture(req=>new Promise(resolve=>{const timer=setTimeout(()=>{completed=true; resolve(new Response('late'));},300); req.signal.addEventListener('abort',()=>{clearTimeout(timer); resolve(new Response('cancelled'));},{once:true});}));
  const req=request({host:'127.0.0.1',port:f.port,path:'/wait'}); req.on('error',()=>{}); req.end();
  await f.ready; req.destroy(); await new Promise(r=>setTimeout(r,100));
  expect(f.getSignal().aborted).toBe(true); await new Promise(r=>setTimeout(r,250)); expect(completed).toBe(false);
});

test('normal streaming POST preserves body, response and context without abort',async()=>{
  const handle = vi.fn(async function(req){ return new Response(await req.text(),{status:201,headers:{'x-test':'yes'}}); });
  const f=await fixture(handle);
  const response=await fetch(`http://127.0.0.1:${f.port}/post`,{method:'POST',body:new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('hello')); c.close();}}),duplex:'half'});
  expect(response.status).toBe(201); expect(response.headers.get('x-test')).toBe('yes'); expect(await response.text()).toBe('hello');
  await new Promise(r=>setTimeout(r,30)); expect(handle).toHaveBeenCalledTimes(1); expect(handle.mock.calls[0][0].signal.aborted).toBe(false); expect(handle.mock.contexts[0]).toBe(globalThis.__cancelFixture); expect(handle.mock.calls[0][2].waitUntil).toBeTypeOf('function');
});
test('concurrent disconnect does not abort another request',async()=>{
  const signals=new Map(); let entered; const both=new Promise(r=>entered=r);
  const f=await fixture(async req=>{signals.set(new URL(req.url).pathname,req.signal); if(signals.size===2) entered(); await new Promise(r=>setTimeout(r,200)); return new Response('ok');});
  const a=request({host:'127.0.0.1',port:f.port,path:'/a'}); a.on('error',()=>{}); a.end();
  const b=fetch(`http://127.0.0.1:${f.port}/b`); await both; a.destroy(); await new Promise(r=>setTimeout(r,50));
  expect(signals.get('/a').aborted).toBe(true); expect(signals.get('/b').aborted).toBe(false); expect(await (await b).text()).toBe('ok');
});
test('incompatible listener shape closes the started server',async()=>{
  const {createServer}=await import('node:http'); const s=createServer(); s.on('request',()=>{}); s.on('request',()=>{});
  await new Promise(r=>s.listen(0,'127.0.0.1',r));
  const handler={fetch(){}}; const original=handler.fetch;
  await expect(startAbortableProductionServer(handler,async()=>({server:s,port:s.address().port}))).rejects.toThrow('Unsupported production server');
  expect(s.listening).toBe(false); expect(handler.fetch).toBe(original);
});
test('disconnect during streaming response aborts handler signal',async()=>{
  let signal,timer,resolveAbort; const aborted=new Promise(r=>resolveAbort=r);
  const f=await fixture(async req=>{signal=req.signal;signal.addEventListener('abort',resolveAbort,{once:true});return new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('first'));timer=setInterval(()=>c.enqueue(new TextEncoder().encode('next')),30);},cancel(){clearInterval(timer);}}));});
  try {await new Promise((resolve,reject)=>{const req=request({host:'127.0.0.1',port:f.port,path:'/stream'},res=>{res.once('data',()=>{res.destroy();req.destroy();resolve();});});req.on('error',reject);req.end();});await aborted;expect(signal.aborted).toBe(true);}finally{clearInterval(timer);}
});
test('existing request signal is retained and no-context calls are unchanged',async()=>{
  const {createServer}=await import('node:http'); let seen;
  const handler={fetch(req){seen=req; return new Response('ok');}};
  const s=createServer((req,res)=>{const source=new AbortController(); const web=new Request('http://localhost/',{signal:source.signal}); handler.fetch(web); source.abort(); res.end();});
  await new Promise(r=>s.listen(0,'127.0.0.1',r));
  await startAbortableProductionServer(handler,async()=>({server:s,port:s.address().port}));
  const direct=new Request('http://localhost/'); handler.fetch(direct); expect(seen).toBe(direct);
  await fetch(`http://127.0.0.1:${s.address().port}/`); expect(seen.signal.aborted).toBe(true);
  await new Promise(r=>s.close(r));
});

test('aborted upload cancels the request signal',async()=>{
  let signal;
  const f=await fixture(req=>{signal=req.signal; return new Promise(resolve=>req.signal.addEventListener('abort',()=>resolve(new Response('cancelled')),{once:true}));});
  const req=request({host:'127.0.0.1',port:f.port,path:'/upload',method:'POST',headers:{'content-length':'1000'}}); req.on('error',()=>{}); req.write('partial'); await f.ready; req.destroy();
  await new Promise(r=>setTimeout(r,80)); expect(signal.aborted).toBe(true);
});
test('restores handler on startup failure and server close',async()=>{
  const handler={fetch(){}}; const original=handler.fetch;
  await expect(startAbortableProductionServer(handler,async()=>{throw new Error('startup');})).rejects.toThrow('startup'); expect(handler.fetch).toBe(original);
  const {createServer}=await import('node:http'); const s=createServer(()=>{}); await new Promise(r=>s.listen(0,'127.0.0.1',r));
  await startAbortableProductionServer(handler,async()=>({server:s,port:s.address().port})); await new Promise(r=>s.close(r)); expect(handler.fetch).toBe(original);
});
test('removes bridge listeners on normal finish',async()=>{
  const {createServer}=await import('node:http'); let nodeReq,nodeRes,counts;
  const handler={fetch(){return new Response('ok');}};
  const s=createServer((req,res)=>{nodeReq=req; nodeRes=res; counts=[req.listenerCount('aborted'),res.listenerCount('finish'),res.listenerCount('close')]; res.end('ok');}); await new Promise(r=>s.listen(0,'127.0.0.1',r));
  await startAbortableProductionServer(handler,async()=>({server:s,port:s.address().port}));
  await (await fetch(`http://127.0.0.1:${s.address().port}/`)).text();
  expect(nodeReq.listenerCount('aborted')).toBe(counts[0]-1); expect(nodeRes.listenerCount('finish')).toBeLessThan(counts[1]); expect(nodeRes.listenerCount('close')).toBe(counts[2]-1);
  await new Promise(r=>s.close(r));
});


test('closed socket before compressed JSON response does not enter pipeline',async()=>{
  let enter, release, closeSeen, canceled=0;
  const entered=new Promise(r=>enter=r), gate=new Promise(r=>release=r), closed=new Promise(r=>closeSeen=r);
  let signal; const calls=[]; const errors=[]; const oldError=console.error;
  console.error=(...args)=>{errors.push(args.map(x=>[x?.stack||String(x),x?.code||''].join(' ')).join(' ')); oldError(...args);};
  try {
    const f=await fixture(async req=>{signal=req.signal; enter(); await gate;
      return new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(JSON.stringify({payload:'a'.repeat(2048)})));},cancel(){canceled++;}}),{status:200,headers:{'content-type':'application/json'}});},{compress:true});
    server.prependListener('request',(_req,res)=>{
      for(const name of ['writeHead','end']) {const fn=res[name]; res[name]=function(...args){try{const ret=fn.apply(this,args); calls.push({name,threw:false}); return ret;}catch(e){calls.push({name,threw:true,error:String(e)}); throw e;}};}
      res.once('close',()=>closeSeen({destroyed:res.destroyed,finished:res.writableFinished}));
    });
    const req=request({host:'127.0.0.1',port:f.port,path:'/late',headers:{'accept-encoding':'gzip'}}); req.on('error',()=>{}); req.end();
    await entered; req.destroy(); const state=await closed; expect(state.destroyed).toBe(true); expect(signal.aborted).toBe(true); release();
    await new Promise(r=>setTimeout(r,100));
    process.stdout.write('H1-EVIDENCE '+JSON.stringify({originalStatus:200,state,aborted:signal.aborted,calls,canceled,errors})+'\n');
    expect(errors.join('\n')).not.toContain('ERR_STREAM_UNABLE_TO_PIPE'); expect(canceled).toBe(1);
    expect(calls).toEqual([{name:'writeHead',threw:false},{name:'end',threw:false}]);
  } finally {release(); console.error=oldError;}
});

test('active compressed JSON and concurrent 502 retain response contracts',async()=>{
  let releaseA,enteredA; const gate=new Promise(r=>releaseA=r), entered=new Promise(r=>enteredA=r); const signals={};
  const f=await fixture(async req=>{const path=new URL(req.url).pathname;signals[path]=req.signal;if(path==='/a'){enteredA();await gate;return new Response('late');}return new Response(JSON.stringify({error:'controlled-502',payload:'b'.repeat(2048)}),{status:502,headers:{'content-type':'application/json','x-origin':'fixture'}});},{compress:true});
  const a=request({host:'127.0.0.1',port:f.port,path:'/a',headers:{'accept-encoding':'gzip'}});a.on('error',()=>{});a.end();await entered;
  let closed;const close=new Promise(r=>closed=r);server.prependListener('request',()=>{}); signals['/a'].addEventListener('abort',closed,{once:true});a.destroy();await close;
  try {
    const b=await new Promise((resolve,reject)=>{const req=request({host:'127.0.0.1',port:f.port,path:'/b',headers:{'accept-encoding':'gzip'}},res=>{let chunks=[];res.on('data',x=>chunks.push(x));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));});req.on('error',reject);req.end();});
    const {gunzipSync}=await import('node:zlib');expect(b.status).toBe(502);expect(b.headers['x-origin']).toBe('fixture');expect(b.headers['content-encoding']).toBe('gzip');expect(JSON.parse(gunzipSync(b.body).toString()).error).toBe('controlled-502');expect(signals['/a'].aborted).toBe(true);expect(signals['/b'].aborted).toBe(false);
  } finally {releaseA();}
});

test('compressed stream after first received chunk stops producer on disconnect',async()=>{
  let timer,signal,stopped,abortSeen;const cancelled=new Promise(r=>stopped=r), aborted=new Promise(r=>abortSeen=r);let tickCount=0;
  const f=await fixture(async req=>{signal=req.signal;signal.addEventListener('abort',abortSeen,{once:true});return new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('a'.repeat(32768)));timer=setInterval(()=>{tickCount++;c.enqueue(new TextEncoder().encode('a'.repeat(32768)));},10);},cancel(){clearInterval(timer);stopped();}}),{headers:{'content-type':'application/json'}});},{compress:true});
  try{
    await new Promise((resolve,reject)=>{const req=request({host:'127.0.0.1',port:f.port,path:'/stream-compressed',headers:{'accept-encoding':'gzip'}},res=>{expect(res.headers['content-encoding']).toBe('gzip');res.once('data',()=>{res.destroy();resolve();});});req.on('error',reject);req.end();});
    await aborted;await cancelled;expect(signal.aborted).toBe(true);const n=tickCount;await new Promise(r=>setTimeout(r,40));expect(tickCount).toBe(n);
  }finally{clearInterval(timer)}
});

for(const mode of ['reject','never']) test(`disconnected body cancel ${mode} does not block sender and rejection is observable`,async()=>{
  let enter,release,close,ended,cancelCalls=0;const entered=new Promise(r=>enter=r),gate=new Promise(r=>release=r),closed=new Promise(r=>close=r),senderEnded=new Promise(r=>ended=r);const errors=[];const old=console.error;
  console.error=(...args)=>{errors.push(args.map(String).join(' '));old(...args)};
  try{
    const f=await fixture(async ()=>{enter();await gate;return new Response(new ReadableStream({cancel(){cancelCalls++;return mode==='reject'?Promise.reject(new Error('cancel-fixture-error')):new Promise(()=>{});}}),{headers:{'content-type':'application/json'}});},{compress:true});
    server.prependListener('request',(_req,res)=>{res.once('close',close);const end=res.end;res.end=function(...args){const result=end.apply(this,args);ended();return result;};});
    const req=request({host:'127.0.0.1',port:f.port,path:'/cancel',headers:{'accept-encoding':'gzip'}});req.on('error',()=>{});req.end();await entered;req.destroy();await closed;release();await senderEnded;await new Promise(r=>setImmediate(r));
    expect(cancelCalls).toBe(1);if(mode==='reject')expect(errors.join('\n')).toContain('Server error: failed to cancel disconnected response body Error: cancel-fixture-error');else expect(errors).toEqual([]);
  }finally{release();console.error=old;}
});

for(const mode of ['handler-throw','locked']) test(`disconnected ${mode} error remains visible`,async()=>{
  let enter,release,close,reported,reader;const entered=new Promise(r=>enter=r),gate=new Promise(r=>release=r),closed=new Promise(r=>close=r),logged=new Promise(r=>reported=r);const errors=[];const old=console.error;
  console.error=(...args)=>{errors.push(args.map(x=>x?.stack||String(x)).join(' '));reported();old(...args)};
  try{
    const f=await fixture(async()=>{enter();await gate;if(mode==='handler-throw')throw new Error('handler-fixture-error');const response=new Response(new ReadableStream());reader=response.body.getReader();return response;},{compress:true});
    server.prependListener('request',(_req,res)=>res.once('close',close));const req=request({host:'127.0.0.1',port:f.port,path:'/fault',headers:{'accept-encoding':'gzip'}});req.on('error',()=>{});req.end();await entered;req.destroy();await closed;release();await logged;
    expect(errors.join('\n')).toContain(mode==='handler-throw'?'handler-fixture-error':'Cannot cancel locked disconnected response body');
  }finally{release();if(reader)reader.releaseLock();console.error=old;}
});

test('streaming handler retains signal across garbage collection until disconnect',async()=>{
  const {execFile}=await import('node:child_process');
  const {promisify}=await import('node:util');
  const childSource=`
    import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
    import {join} from 'node:path';
    import {pathToFileURL} from 'node:url';
    import {request} from 'node:http';
    import {tmpdir} from 'node:os';
    import {startProdServer} from 'vinext/server/prod-server';
    const {startAbortableProductionServer}=await import(process.argv[1]);
    let dir,server,client,response,timer,watchdog;
    try {
      dir=await mkdtemp(join(process.env.TRADEREVIEW_TEST_RESOURCE_ROOT ?? tmpdir(),'tradereview-cancel-gc-'));
      await mkdir(join(dir,'server')); await mkdir(join(dir,'client'));
      const entry=join(dir,'server/index.js'); await writeFile(entry,'export default globalThis.__gcHandler;');
      let signal,resolveAbort,resolveCancel;
      const aborted=new Promise(r=>resolveAbort=r),cancelled=new Promise(r=>resolveCancel=r);
      globalThis.__gcHandler={fetch(req){signal=req.signal;signal.addEventListener('abort',resolveAbort,{once:true});return new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('first'));timer=setInterval(()=>c.enqueue(new TextEncoder().encode('next')),30)},cancel(){clearInterval(timer);resolveCancel()}}))}};
      const handler=(await import(pathToFileURL(entry).href)).default;
      const result=await startAbortableProductionServer(handler,()=>startProdServer({port:0,host:'127.0.0.1',outDir:dir,noCompression:true}));server=result.server;
      await new Promise((resolve,reject)=>{client=request({host:'127.0.0.1',port:result.port,path:'/gc'},res=>{response=res;res.once('data',resolve)});client.on('error',reject);client.end()});
      for(let i=0;i<10;i++){await new Promise(r=>setImmediate(r));global.gc();await new Promise(r=>setImmediate(r));}
      response.destroy();client.destroy();
      await Promise.race([Promise.all([aborted,cancelled]),new Promise((_,reject)=>{watchdog=setTimeout(()=>reject(Error('signal/cancel timeout')),3000)})]);
      if(!signal.aborted)throw Error('signal not aborted');
    } finally {
      clearTimeout(watchdog);clearInterval(timer);response?.destroy();client?.destroy();
      if(server)await new Promise(r=>server.close(r));
      delete globalThis.__gcHandler;if(dir)await rm(dir,{recursive:true,force:true});
    }
  `;
  await promisify(execFile)(process.execPath,['--expose-gc','--input-type=module','-e',childSource,pathToFileURL(resolve('scripts/production-request-cancellation.mjs')).href],{cwd:process.cwd(),env:process.env,timeout:8000,maxBuffer:65536});
},10000);
