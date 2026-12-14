import http from 'node:http';
import { readFile, rename, open, realpath, mkdir, rmdir, lstat, unlink } from 'node:fs/promises';
import { isAbsolute, extname, dirname, basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { buildMockLedger, validateServerLedger, revealedLedger } from './strategy-mock-ledger.mjs';
import { tradingDays } from '../app/lib/strategy-workbench/repository.ts';
import { registerHooks } from 'node:module';
// The catalog's extensionless local import predates native Node type stripping.
// Resolve only that dependency without changing the shared domain source.
registerHooks({resolve(specifier, context, nextResolve) {
 if (context.parentURL?.endsWith('/app/lib/strategy-workbench/catalog.ts') && specifier === './repository') return nextResolve(new URL('./repository.ts', context.parentURL).href, context);
 return nextResolve(specifier, context);
}});
const { coverage, startSupportError, previewState, acceptedPartial } = await import('../app/lib/strategy-workbench/catalog.ts');

const key = 'tradereview.strategy-workbench.v12.catalog';
const actions = new Set(['saveDraft','archive','manage','reorder','saveStrategy','confirm']);
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const exact = (v, keys) => object(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
const validSnapshot = s => exact(s,['version','values']) && Number.isSafeInteger(s.version) && s.version >= 0 && object(s.values) && Object.keys(s.values).every(k => k === key && typeof s.values[k] === 'string');
const safeFile = p => typeof p === 'string' && isAbsolute(p) && extname(p).toLowerCase() === '.json';
const validBody = b => exact(b,['expectedVersion','operationId','action','changes']) && Number.isSafeInteger(b.expectedVersion) && b.expectedVersion >= 0 && typeof b.operationId === 'string' && b.operationId.length > 0 && b.operationId.length <= 256 && actions.has(b.action) && exact(b.changes,[key]) && typeof b.changes[key] === 'string';

export async function startStrategyMockCatalog({port,dataFile,allowedOrigin,faultFile,testResponseGates=false,responseGateTimeoutMs=60000} = {}) {
 if (!Number.isInteger(port) || port < 0 || port > 65535 || !safeFile(dataFile) || (faultFile !== undefined && (!safeFile(faultFile) || faultFile === dataFile)) || typeof testResponseGates !== 'boolean' || !Number.isInteger(responseGateTimeoutMs) || responseGateTimeoutMs < 1 || responseGateTimeoutMs > 60000) throw new Error('Invalid configuration');
 let origin; try { origin = new URL(allowedOrigin); } catch { throw new Error('Invalid origin'); }
 if (origin.origin !== allowedOrigin || origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || !origin.port) throw new Error('Invalid origin');
 const directory = await realpath(dirname(dataFile));
 dataFile = join(directory, basename(dataFile));
 try { const stat = await lstat(dataFile); if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1) throw new Error('Data file must be an unlinked regular file'); dataFile = await realpath(dataFile); } catch (e) { if (e.code !== 'ENOENT') throw e; }
 const lockPath = `${dataFile}.lock`;
 await mkdir(lockPath); // Never remove an existing lock: ownership must be explicit after a crash.
 try {
 let state = {snapshot:{version:0,values:{}},receipts:{},consumedFaultIds:[]};
 try { state = JSON.parse(await readFile(dataFile,'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
 if (!(exact(state,['snapshot','receipts','consumedFaultIds']) || exact(state,['snapshot','receipts','consumedFaultIds','ledgers'])) || !validSnapshot(state.snapshot) || !object(state.receipts) || !Array.isArray(state.consumedFaultIds) || !state.consumedFaultIds.every(x => typeof x === 'string') || !Object.values(state.receipts).every(r => exact(r,['request','result']) && typeof r.request === 'string' && validSnapshot(r.result))) throw new Error('Invalid data file');
 if (!Object.hasOwn(state,'ledgers')) state.ledgers = {};
 const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
 function validateExperiment(e) {
  const text = v => typeof v === 'string' && v.trim().length > 0;
  if (!object(e) || ![e.id,e.name,e.t0,e.time,e.timezone,e.duration,e.nominalEnd,e.actualEnd].every(text) || ![e.submissionKey,e.market,e.universe].every(v=>typeof v==='string') || e.dataVersion!=='mock-1' || (e.partial!==undefined && typeof e.partial!=='boolean') || !Array.isArray(e.seenSources) || !Array.isArray(e.combinations) || !e.combinations.length) throw new Error('Invalid experiment');
  if(startSupportError({date:e.t0,time:e.time,timezone:e.timezone,duration:e.duration,partial:e.partial})) throw new Error('Invalid experiment');
  const range=coverage(e.t0,e.duration);
  if(range.nominalEnd!==e.nominalEnd || range.actualEnd!==e.actualEnd) throw new Error('Invalid experiment');
  const ids=new Set();
  for(const c of e.combinations) {
   if(!object(c) || !text(c.id) || ids.has(c.id) || !text(c.currency) || !Number.isFinite(c.capital) || c.capital<=0 || !Number.isFinite(c.feePercent) || c.feePercent<0 || c.feePercent>100 || !Number.isFinite(c.slippagePercent) || c.slippagePercent<0 || c.slippagePercent>100 || !['whole','fractional'].includes(c.shareRule)) throw new Error('Invalid experiment');
   ids.add(c.id);
   const st=c.strategy;
   if(!object(st) || !text(st.id) || !text(st.version) || !st.executable || !Array.isArray(st.packages) || !object(st.configuration) || Object.values(st.configuration).some(v=>!text(v)) || st.packages.some(p=>!object(p) || !text(p.execution))) throw new Error('Invalid experiment');
   const status=previewState(st).status;
   if(status==='failed' || (status==='missing-data' && !acceptedPartial(st,e.t0,e.actualEnd,c.coverageBias?.remaining))) throw new Error('Invalid experiment');
  }
 }
 const experimentSignature = e => JSON.stringify({id:e.id,t0:e.t0,actualEnd:e.actualEnd,nominalEnd:e.nominalEnd,duration:e.duration,time:e.time,timezone:e.timezone,market:e.market,universe:e.universe,dataVersion:e.dataVersion,combinations:e.combinations});
 function experiment(id) {
  const raw=state.snapshot.values[key];
  if (!raw) return null;
  const catalog=JSON.parse(raw);
  if (!object(catalog) || !Array.isArray(catalog.experiments)) throw new Error('Invalid catalog');
  const found=catalog.experiments.filter(e=>e?.id===id);
  if(found.length>1) throw new Error('Invalid experiment');
  return found[0] ?? null;
 }
 function result(record, through, reveals) {
  return {datasetId:record.datasetId,experimentId:record.experiment.id,dataVersion:record.experiment.dataVersion,revealRevision:reveals.length,marketThrough:through,ledger:revealedLedger(record.full,record.experiment,through),reveals};
 }
 // Disk records and receipts remain in their original format. Only project the
 // deterministic simulation fields after the strict stored-record validation.
 function responseWithCandles(response) {
  const ledger=structuredClone(response.ledger);
  for (const b of ledger.books) for (const q of b.quotes) {
   if (q.close !== null) Object.assign(q,{open:q.close*0.995,high:q.close*1.01,low:q.close*0.99});
  }
  return {...response,ledger};
 }
 function validateRecord(id,r) {
  if(!exact(r,['datasetId','experiment','signature','full','reveals','receipts']) || typeof r.datasetId!=='string' || !r.datasetId || r.experiment?.id!==id || r.signature!==experimentSignature(r.experiment) || !Array.isArray(r.reveals) || !object(r.receipts)) throw new Error('Invalid ledger');
  validateExperiment(r.experiment);
  validateServerLedger(r.full,r.experiment);
  if(!equal(r.full,buildMockLedger(r.experiment))) throw new Error('Invalid ledger');
  const start=tradingDays.indexOf(r.experiment.t0), end=tradingDays.indexOf(r.experiment.actualEnd);
  if(start<0 || end<start || r.reveals.length>end-start) throw new Error('Invalid ledger');
  const ids=new Set();
  for(let i=0;i<r.reveals.length;i++) {
   const x=r.reveals[i];
   if(!exact(x,['revision','day','action','operationId']) || x.revision!==i+1 || x.day!==tradingDays[start+i+1] || !['advance','reveal'].includes(x.action) || typeof x.operationId!=='string' || !x.operationId || x.operationId.length>256 || ids.has(x.operationId)) throw new Error('Invalid ledger');
   ids.add(x.operationId);
   const receipt=r.receipts[x.operationId];
   const request=JSON.stringify([i,x.operationId,x.action]);
   if(!exact(receipt,['request','result']) || receipt.request!==request || !equal(receipt.result,result(r,x.day,r.reveals.slice(0,i+1)))) throw new Error('Invalid receipt');
  }
  if(Object.keys(r.receipts).length!==ids.size) throw new Error('Invalid receipt');
 }
 if(!object(state.ledgers)) throw new Error('Invalid ledger state');
 for(const [id,r] of Object.entries(state.ledgers)) {
  validateRecord(id,r);
  const current=experiment(id);
  if(!current) throw new Error('Invalid ledger experiment');
  validateExperiment(current);
  if(experimentSignature(current)!==r.signature) throw new Error('Invalid ledger experiment');
 }
 // Acknowledgement follows syncing both the temporary file and its renamed directory entry.
 // This is the OS/filesystem durability boundary, not a claim about hardware power-loss behavior.
 let failed = false;
 async function persist(next) {
  const tmp = `${dataFile}.${randomUUID()}.tmp`;
  let handle;
  try {
   handle = await open(tmp,'wx',0o600);
   await handle.writeFile(JSON.stringify(next));
   await handle.sync();
   await handle.close(); handle = undefined;
   await rename(tmp,dataFile);
   state = next;
   const dir = await open(directory,'r');
   try { await dir.sync(); } finally { await dir.close(); }
  } catch(e) {
   failed = true; // An uncertain commit must not be followed by further operations.
   if (handle) await handle.close().catch(()=>{});
   await unlink(tmp).catch(()=>{});
   throw e;
  }
 }
 async function fault(method,action) {
  if (!faultFile) return null;
  let f; try { f = JSON.parse(await readFile(faultFile,'utf8')); } catch(e) { if(e.code === 'ENOENT') return null; throw e; }
  if (!exact(f,['rules']) || !Array.isArray(f.rules) || !f.rules.every(r => object(r) && Object.keys(r).every(k => ['id','method','action','effect','delayMs'].includes(k)) && typeof r.id === 'string' && r.id.length > 0 && ['GET','POST'].includes(r.method) && (r.action === undefined || actions.has(r.action) || ['readLedger','revealNext'].includes(r.action)) && ['reject','drop-after-commit','delay','hold-after-commit'].includes(r.effect) && (r.effect !== 'drop-after-commit' || r.method === 'POST') && (r.effect !== 'hold-after-commit' || (testResponseGates && r.method === 'POST' && r.action === 'saveDraft' && /^[A-Za-z0-9_-]{1,128}$/.test(r.id) && r.delayMs === undefined)) && (r.delayMs === undefined || (Number.isInteger(r.delayMs) && r.delayMs >= 0 && r.delayMs <= 5000)))) throw new Error('Invalid fault file');
  return f.rules.find(r => r.method === method && (r.action === undefined || r.action === action) && !state.consumedFaultIds.includes(r.id));
 }
 let queue = Promise.resolve();
 const gates = new Map();
 function trimGates() {
  const terminal=[...gates.values()].filter(g=>g.status!=='pending');
  for(const g of terminal.slice(0,Math.max(0,terminal.length-100))) gates.delete(g.id);
 }
 function holdResponse(id,operationId,snapshot,res,reply) {
  const gate={id,operationId,committedVersion:snapshot.version,status:'pending'};
  gates.set(id,gate);
  const finish=status=>{
   if(gate.status!=='pending') return;
   gate.status=status; clearTimeout(timer); res.off('close',onClose);
   if(status!=='aborted' && !res.destroyed) reply(200,snapshot);
   trimGates();
  };
  const onClose=()=>finish('aborted');
  const timer=setTimeout(()=>finish('expired'),responseGateTimeoutMs);
  gate.finish=finish;
  res.once('close',onClose);
  if(res.destroyed) finish('aborted');
 }
 const server = http.createServer((req,res) => {
  const reply = (status,body) => { res.writeHead(status,{'Content-Type':'application/json', ...(req.headers.origin === allowedOrigin ? {'Access-Control-Allow-Origin':allowedOrigin,'Vary':'Origin'} : {})}); res.end(JSON.stringify(body)); };
  if (req.headers.origin !== allowedOrigin || !/^127\.0\.0\.1:\d+$/.test(req.headers.host || '')) return reply(403,{error:'禁止访问'});
  const gateMatch=testResponseGates && /^\/__test\/response-gates\/([A-Za-z0-9_-]{1,128})(\/release)?$/.exec(req.url);
  if(gateMatch) {
   if(req.method==='OPTIONS') { res.writeHead(204,{'Access-Control-Allow-Origin':allowedOrigin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Vary':'Origin'}); return res.end(); }
   if((gateMatch[2] && req.method!=='POST') || (!gateMatch[2] && req.method!=='GET')) return reply(405,{error:'方法不支持'});
   const gate=gates.get(gateMatch[1]);
   if(!gate) return reply(404,{error:'路径不存在'});
   if(gateMatch[2]) {
    if(gate.status==='pending') gate.finish('released');
    else if(gate.status!=='released') return reply(409,{error:'等待已结束',status:gate.status});
   }
   return reply(200,{id:gate.id,operationId:gate.operationId,committedVersion:gate.committedVersion,status:gate.status});
  }
  const match = /^\/experiments\/([^/]+)\/(revealed-ledger|reveal-next)$/.exec(req.url);
  if (req.url !== '/snapshot' && req.url !== '/run-statuses' && !match) return reply(404,{error:'路径不存在'});
  let experimentId; try { if(match) experimentId=decodeURIComponent(match[1]); } catch { return reply(404,{error:'路径不存在'}); }
  if(req.url === '/run-statuses' && req.method !== 'GET' && req.method !== 'OPTIONS') return reply(405,{error:'方法不支持'});
  if(match && ((match[2]==='revealed-ledger' && req.method==='POST') || (match[2]==='reveal-next' && req.method==='GET'))) return reply(405,{error:'方法不支持'});
  if (req.method === 'OPTIONS') { res.writeHead(204,{'Access-Control-Allow-Origin':allowedOrigin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Vary':'Origin'}); return res.end(); }
  if (!['GET','POST'].includes(req.method)) return reply(405,{error:'方法不支持'});
  let chunks = [], size = 0, tooLarge = false;
  req.on('data',c => { size += c.length; if (size > 1048576) tooLarge = true; else chunks.push(c); });
  req.on('end',() => {
   const run = async () => {
    if (failed) return reply(503,{error:'服务存储不可用'});
    if (tooLarge) return reply(413,{error:'请求过大'});
    if (req.url === '/run-statuses') {
     const raw=state.snapshot.values[key];
     const catalog=raw ? JSON.parse(raw) : {experiments:[]};
     if(!object(catalog) || !Array.isArray(catalog.experiments)) throw new Error('Invalid catalog');
     const statuses=Object.create(null);
     for(const e of catalog.experiments) {
      if(!object(e) || typeof e.id !== 'string' || !e.id || Object.hasOwn(statuses,e.id)) throw new Error('Invalid experiment');
      const record=Object.hasOwn(state.ledgers,e.id) ? state.ledgers[e.id] : undefined;
      if(record && record.signature !== experimentSignature(e)) throw new Error('Invalid ledger experiment');
      statuses[e.id]=record ? ((record.reveals.at(-1)?.day ?? e.t0) === e.actualEnd ? '完成' : record.reveals.length ? '暂停' : '未开始') : '未开始';
     }
     return reply(200,{statuses});
    }
    if (match) {
     let body;
     if(req.method==='POST') {
      try { body=JSON.parse(Buffer.concat(chunks).toString()); } catch { return reply(400,{error:'请求格式错误'}); }
      if(!exact(body,['expectedRevealRevision','operationId','action']) || !Number.isSafeInteger(body.expectedRevealRevision) || body.expectedRevealRevision<0 || typeof body.operationId!=='string' || !body.operationId || body.operationId.length>256 || !['advance','reveal'].includes(body.action)) return reply(400,{error:'请求格式错误'});
     }
     let record=Object.hasOwn(state.ledgers,experimentId) ? state.ledgers[experimentId] : undefined;
     const request=body && JSON.stringify([body.expectedRevealRevision,body.operationId,body.action]);
     if(body && record && Object.hasOwn(record.receipts,body.operationId)) {
      const receipt=record.receipts[body.operationId];
      return receipt.request===request ? reply(200,responseWithCandles(receipt.result)) : reply(409,{error:'操作编号冲突'});
     }
     const e=experiment(experimentId);
     if(!e) return reply(404,{error:'实验不存在'});
     validateExperiment(e);
     if(record && experimentSignature(e)!==record.signature) return reply(409,{error:'实验配置已更改'});
     if(body && !record) return reply(409,{error:'实验尚未初始化'});
     const rule=await fault(req.method,body?'revealNext':'readLedger');
     if(rule && rule.effect!=='drop-after-commit') { await persist({...state,consumedFaultIds:[...state.consumedFaultIds,rule.id]}); if(rule.effect==='reject') return reply(503,{error:'模拟服务暂时不可用'}); await new Promise(resolve=>setTimeout(resolve,rule.delayMs ?? 0)); }
     if(!record) {
      record={datasetId:randomUUID(),experiment:e,signature:experimentSignature(e),full:buildMockLedger(e),reveals:[],receipts:{}};
      validateRecord(experimentId,record);
      await persist({...state,ledgers:{...state.ledgers,[experimentId]:record}});
     }
     if(!body) return reply(200,responseWithCandles(result(record,record.reveals.at(-1)?.day ?? e.t0,record.reveals)));
     if(body.expectedRevealRevision!==record.reveals.length) return reply(409,{error:'版本冲突'});
     const index=tradingDays.indexOf(e.t0)+record.reveals.length+1;
     const day=tradingDays[index];
     if(!day || day>e.actualEnd) return reply(409,{error:'已到达结束日期'});
     const reveals=[...record.reveals,{revision:record.reveals.length+1,day,action:body.action,operationId:body.operationId}];
     const response=result(record,day,reveals);
     record={...record,reveals,receipts:{...record.receipts,[body.operationId]:{request,result:response}}};
     await persist({...state,ledgers:{...state.ledgers,[experimentId]:record},consumedFaultIds:rule?.effect==='drop-after-commit'?[...state.consumedFaultIds,rule.id]:state.consumedFaultIds});
     if(rule?.effect==='drop-after-commit') return req.socket.destroy();
     return reply(200,responseWithCandles(response));
    }
    let body;
    if(req.method === 'POST') { try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { return reply(400,{error:'请求格式错误'}); } if(!validBody(body)) return reply(400,{error:'请求格式错误'}); }
    const signature = body && JSON.stringify([body.expectedVersion,body.operationId,body.action,body.changes[key]]);
    if (body && Object.hasOwn(state.receipts,body.operationId)) { const receipt = state.receipts[body.operationId]; return receipt.request === signature ? reply(200,receipt.result) : reply(409,{error:'操作编号冲突'}); }
    const rule = await fault(req.method,body?.action);
    if (rule && !['drop-after-commit','hold-after-commit'].includes(rule.effect)) { await persist({...state,consumedFaultIds:[...state.consumedFaultIds,rule.id]}); if(rule.effect === 'reject') return reply(503,{error:'模拟服务暂时不可用'}); await new Promise(resolve => setTimeout(resolve,rule.delayMs ?? 0)); }
    if (!body) return reply(200,state.snapshot);
    if (body.expectedVersion !== state.snapshot.version) return reply(409,{error:'版本冲突'});
    if (state.snapshot.values[key]) {
     let baseline; try { baseline = JSON.parse(state.snapshot.values[key]); } catch { /* Legacy opaque snapshots remain supported. */ }
     if (object(baseline) && Object.hasOwn(baseline, 'referenceCoverage')) {
      const coverage = baseline.referenceCoverage;
      if (!exact(coverage, ['strategies','experiments']) || !['complete','unknown'].includes(coverage.strategies) || !['complete','unknown'].includes(coverage.experiments) || coverage.strategies === 'unknown' || coverage.experiments === 'unknown') return reply(409,{error:'部分引用统计暂不可用，重新读取后可保存。'});
     }
    }
    const snapshot = {version:state.snapshot.version+1,values:{...state.snapshot.values,...body.changes}};
    await persist({...state,snapshot,receipts:{...state.receipts,[body.operationId]:{request:signature,result:snapshot}},consumedFaultIds:['drop-after-commit','hold-after-commit'].includes(rule?.effect) ? [...state.consumedFaultIds,rule.id] : state.consumedFaultIds});
    if (rule?.effect === 'drop-after-commit') return req.socket.destroy();
    if (rule?.effect === 'hold-after-commit') { holdResponse(rule.id,body.operationId,snapshot,res,reply); return; }
    return reply(200,snapshot);
   };
   queue = queue.then(run).catch(() => { if (!res.destroyed) reply(500,{error:'服务数据错误'}); });
  });
 });
 await new Promise((resolve,reject) => { server.once('error',reject); server.listen(port,'127.0.0.1',resolve); });
 return {url:`http://127.0.0.1:${server.address().port}`,close:async () => { const closed=new Promise((resolve,reject) => server.close(e => e ? reject(e) : resolve())); await queue; for(const gate of gates.values()) if(gate.status==='pending') gate.finish('aborted'); server.closeAllConnections(); await closed; await queue; await rmdir(lockPath); }};
 } catch (e) { await rmdir(lockPath); throw e; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const args = process.argv.slice(2); const opts = {}; for(let i=0;i<args.length;i+=2) { if(!['--port','--data-file','--allowed-origin','--fault-file','--test-response-gates'].includes(args[i]) || !args[i+1] || Object.hasOwn(opts,args[i])) throw new Error('Invalid arguments'); opts[args[i]]=args[i+1]; }
 if(opts['--test-response-gates'] !== undefined && !['true','false'].includes(opts['--test-response-gates'])) throw new Error('Invalid arguments');
 const port = Number(opts['--port']); if (!opts['--port'] || !Number.isInteger(port) || port <= 0) throw new Error('Explicit port required');
 const server = await startStrategyMockCatalog({port,dataFile:opts['--data-file'],allowedOrigin:opts['--allowed-origin'],faultFile:opts['--fault-file'],testResponseGates:opts['--test-response-gates']==='true'}); console.log(server.url);
}
