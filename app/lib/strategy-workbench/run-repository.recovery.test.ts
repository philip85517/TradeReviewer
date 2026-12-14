import { expect, it } from 'vitest';
import { createRunRepository } from './run-repository';
import { dynamicJourney } from './progressive-ledger-test-fixtures';
import { validateRevealedLedger, type ProgressiveLedgerSource } from './revealed-ledger';

async function journey() { const data = await dynamicJourney(); return { ...data, t0: validateRevealedLedger(data.t0, data.experiment), first: validateRevealedLedger(data.first, data.experiment) }; }

it('persists the intent before sending and commits one complete day', async () => {
  const { experiment, t0, first } = await journey();
  const values = new Map<string,string>();
  const storage = { getItem: (k:string) => values.get(k) ?? null, setItem: (k:string,v:string) => { values.set(k,v); } };
  let queue = Promise.resolve();
  const serial = <T>(fn:()=>Promise<T>) => { const next = queue.then(fn); queue = next.then(()=>{},()=>{}); return next; };
  let remote = t0; let calls = 0;
  const source: ProgressiveLedgerSource = { read: async () => remote, revealNext: async (_experiment, request) => {
    calls++;
    const saved = JSON.parse(values.get(`tradereview.strategy-workbench.v12.run.${experiment.id}`)!);
    expect(saved.progressive.pending.request).toEqual(request);
    remote = { ...first, reveals: [{ ...first.reveals[0], operationId: request.operationId, action: request.action }] };
    return remote;
  } };
  const repo = createRunRepository(storage, experiment, serial, { ledgerSource: source });
  const start = await repo.get(); const advanced = await repo.advance(start.revision);
  expect(advanced.market).toBe(first.marketThrough);
  expect(advanced.view).toBe(first.marketThrough);
  expect(advanced.combinations.every(c => c.executionThrough === first.marketThrough)).toBe(true);
  expect(advanced.progressive?.pending).toBeUndefined();
  await repo.get(); expect(calls).toBe(1);
});

it('retains the pending intent after a lost response and prevents a second factory from advancing', async () => {
  const { experiment, t0, first } = await journey();
  const values = new Map<string,string>(); const key = `tradereview.strategy-workbench.v12.run.${experiment.id}`;
  const storage = { getItem: (k:string) => values.get(k) ?? null, setItem: (k:string,v:string) => { values.set(k,v); } };
  let queue = Promise.resolve(); const serial = <T>(fn:()=>Promise<T>) => { const n = queue.then(fn); queue = n.then(()=>{},()=>{}); return n; };
  let release!: () => void; let entered!: () => void; const started = new Promise<void>(r => { entered = r; }); const wait = new Promise<void>(r => { release = r; }); let calls = 0;
  let remote = t0;
  const source: ProgressiveLedgerSource = { read: async () => remote, revealNext: async (_e, request) => { calls++; await serial(async () => {}); remote = { ...first, reveals: [{ ...first.reveals[0], operationId: request.operationId, action: request.action }] }; entered(); await wait; throw new Error('response lost after commit'); } };
  const a = createRunRepository(storage, experiment, serial, { ledgerSource: source }); const b = createRunRepository(storage, experiment, serial, { ledgerSource: source });
  const start = await a.get(); const advancing = a.advance(start.revision); await started;
  const pending = JSON.parse(values.get(key)!); expect(pending.progressive.snapshot).toEqual(t0);
  await expect(b.advance(pending.revision)).rejects.toThrow(); expect(calls).toBe(1);
  release(); await expect(advancing).rejects.toThrow('response lost');
  expect(JSON.parse(values.get(key)!)).toEqual(pending);
  expect((await b.get()).market).toBe(first.marketThrough); expect(calls).toBe(2);
  expect(first.marketThrough).not.toBe(pending.market);
});

it('does not write intent for pre-aborted or queued-aborted requests', async () => {
  const { experiment, t0 } = await journey(); const values = new Map<string,string>();
  const storage = { getItem: (k:string) => values.get(k) ?? null, setItem: (k:string,v:string) => { values.set(k,v); } };
  let queue = Promise.resolve(); const serial = <T>(fn:()=>Promise<T>) => { const n = queue.then(fn); queue = n.then(()=>{},()=>{}); return n; };
  let calls = 0; const source: ProgressiveLedgerSource = { read: async () => t0, revealNext: async () => { calls++; throw Error(); } };
  const repo = createRunRepository(storage, experiment, serial, { ledgerSource: source }); const run = await repo.get(); const saved = [...values];
  const controller = new AbortController(); controller.abort(); await expect(repo.advance(run.revision, 'advance', controller.signal)).rejects.toThrow();
  let release!: () => void; let entered!: () => void; const started = new Promise<void>(r => { entered = r; }); const wait = new Promise<void>(r => { release = r; });
  const held = serial(async () => { entered(); await wait; }); await started;
  const queuedController = new AbortController(); const queued = repo.advance(run.revision, 'advance', queuedController.signal); queuedController.abort(); release(); await held;
  await expect(queued).rejects.toThrow(); expect([...values]).toEqual(saved); expect(calls).toBe(0);
});

it('retains the intent when a receipt is malformed or names a different operation', async () => {
  const { experiment, t0, first } = await journey();
  for (const receipt of [{ ...first, datasetId: '' }, first]) {
    const values = new Map<string,string>(); const key = `tradereview.strategy-workbench.v12.run.${experiment.id}`;
    const storage = { getItem: (k:string) => values.get(k) ?? null, setItem: (k:string,v:string) => { values.set(k,v); } };
    const source: ProgressiveLedgerSource = { read: async () => t0, revealNext: async () => receipt };
    const repo = createRunRepository(storage, experiment, async fn => fn(), { ledgerSource: source }); const start = await repo.get();
    await expect(repo.advance(start.revision)).rejects.toThrow(); const saved = JSON.parse(values.get(key)!);
    expect(saved.progressive.snapshot).toEqual(t0); expect(saved.progressive.pending.request.operationId).toBeTruthy();
  }
});

it('preserves an explicit same-view intent and result while the network is in flight', async () => {
  const { experiment, t0, first } = await journey(); const values = new Map<string,string>(); const key = `tradereview.strategy-workbench.v12.run.${experiment.id}`;
  const storage = { getItem: (k:string) => values.get(k) ?? null, setItem: (k:string,v:string) => { values.set(k,v); } };
  let queue = Promise.resolve(); const serial = <T>(fn:()=>Promise<T>) => { const n = queue.then(fn); queue = n.then(()=>{},()=>{}); return n; };
  const source: ProgressiveLedgerSource = { read: async () => t0, revealNext: async (_e, request) => {
    await serial(async () => { const r = JSON.parse(values.get(key)!); r.revision++; r.viewRevision = r.revision; r.result = experiment.t0; r.resultRevision = r.revision; r.seenSources.push({ action: 'result', experimentId: experiment.id, sourceId: experiment.id, through: experiment.t0 }); values.set(key, JSON.stringify(r)); });
    return { ...first, reveals: [{ ...first.reveals[0], operationId: request.operationId, action: request.action }] };
  } };
  const repo = createRunRepository(storage, experiment, serial, { ledgerSource: source }); const start = await repo.get(); const end = await repo.advance(start.revision);
  expect(end.view).toBe(experiment.t0); expect(end.result).toBe(experiment.t0); expect(end.resultRevision).toBe(2); expect(end.seenSources.some(s => s.action === 'result')).toBe(true);
});

it('recovers a lost committed response with the same operation and a fresh read', async () => {
  const { experiment, t0, first } = await journey(); const values = new Map<string,string>();
  const storage = { getItem: (k:string) => values.get(k) ?? null, setItem: (k:string,v:string) => { values.set(k,v); } };
  let queue = Promise.resolve(); const serial = <T>(fn:()=>Promise<T>) => { const n = queue.then(fn); queue = n.then(()=>{},()=>{}); return n; };
  let remote = t0; const requests: string[] = []; let reads = 0;
  const source: ProgressiveLedgerSource = { read: async () => { reads++; return remote; }, revealNext: async (_e, request) => { requests.push(JSON.stringify(request)); if (requests.length === 1) { remote = { ...first, reveals: [{ ...first.reveals[0], operationId: request.operationId, action: request.action }] }; throw Error('lost'); } return remote; } };
  const repo = createRunRepository(storage, experiment, serial, { ledgerSource: source }); const start = await repo.get(); await expect(repo.advance(start.revision)).rejects.toThrow('lost');
  const recovered = await createRunRepository(storage, experiment, serial, { ledgerSource: source }).get();
  expect(requests).toHaveLength(2); expect(requests[1]).toBe(requests[0]); expect(reads).toBe(2); expect(recovered.market).toBe(first.marketThrough); expect(recovered.progressive?.pending).toBeUndefined();
  expect(recovered.progressive!.snapshot.reveals.map(e => e.day)).toEqual([first.marketThrough]);
  expect(new Set(recovered.progressive!.snapshot.reveals.map(e => e.operationId)).size).toBe(1);
  const books = recovered.progressive!.snapshot.ledger.books;
  expect(books.map(b => b.trades.length)).toEqual([1, 1]);
  for (const book of books) { expect(new Set(book.trades.map(t => t.id)).size).toBe(1); expect(book.trades.map(t => t.day)).toEqual([first.marketThrough]); }
  const again = await repo.get(); expect(requests).toHaveLength(2); expect(again.progressive!.snapshot.ledger.books.map(b => b.trades.length)).toEqual([1, 1]);
});

it('resolves occupied slots, but retains uncertainty for unresolved or invalid reads', async () => {
  const { experiment, t0, first } = await journey();
  for (const mode of ['other', 'missing', 'switch', 'read-error', 'wrong-action'] as const) {
    const values = new Map<string,string>(); const key = `tradereview.strategy-workbench.v12.run.${experiment.id}`;
    const storage = { getItem: (k:string) => values.get(k) ?? null, setItem: (k:string,v:string) => { values.set(k,v); } };
    let queue = Promise.resolve(); const serial = <T>(fn:()=>Promise<T>) => { const n=queue.then(fn); queue=n.then(()=>{},()=>{}); return n; };
    let remote = t0; let id = ''; let phase = false;
    const source: ProgressiveLedgerSource = { read: async () => { if (phase && mode === 'read-error') throw Error('read'); return remote; }, revealNext: async (_e, req) => { id=req.operationId; throw Error('post'); } };
    const repo = createRunRepository(storage, experiment, serial, { ledgerSource: source }); const start=await repo.get(); await expect(repo.advance(start.revision)).rejects.toThrow(); const saved=values.get(key); phase=true;
    if (mode === 'other') remote = { ...first, reveals: [{ ...first.reveals[0], operationId:'other' }] };
    if (mode === 'switch') remote = { ...first, datasetId:'changed' };
    if (mode === 'wrong-action') remote = { ...first, reveals: [{ ...first.reveals[0], operationId:id, action:'reveal' }] };
    if (mode === 'other') { const result=await repo.get(); expect(result.market).toBe(first.marketThrough); expect(result.progressive?.pending).toBeUndefined(); }
    else { await expect(repo.get()).rejects.toThrow(); expect(values.get(key)).toBe(saved); }
  }
});

it('rejects malformed persisted pending and view markers before any network or write', async () => {
  const { experiment, t0 } = await journey(); const values=new Map<string,string>(); const key=`tradereview.strategy-workbench.v12.run.${experiment.id}`; let calls=0; let writes=0;
  const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{writes++;values.set(k,v);}};
  const source: ProgressiveLedgerSource={read:async()=>{calls++;return t0;},revealNext:async()=>{calls++;throw Error();}};
  const repo=createRunRepository(storage,experiment,async fn=>fn(),{ledgerSource:source}); const run=await repo.get(); await expect(repo.advance(run.revision)).rejects.toThrow(); const original=JSON.parse(values.get(key)!);
  const mutations: ((r:any)=>void)[]=[r=>{r.progressive.pending.request.expectedRevealRevision++;},r=>{r.progressive.pending.request.action='bad';},r=>{r.progressive.pending.request.operationId='';},r=>{r.progressive.pending.baseView='bad';},r=>{r.progressive.pending.baseRevision=r.revision;},r=>{r.progressive.pending.extra=true;},r=>{r.progressive.pending.request.extra=true;},r=>{r.viewRevision=Number.MAX_SAFE_INTEGER+1;}];
  for(const mutate of mutations){const r=structuredClone(original);mutate(r);const raw=JSON.stringify(r);values.set(key,raw);const beforeCalls=calls,beforeWrites=writes;await expect(repo.get()).rejects.toThrow();expect(calls).toBe(beforeCalls);expect(writes).toBe(beforeWrites);expect(values.get(key)).toBe(raw);}
});

it('adopts a remote-ahead prefix when replay returns an older receipt', async () => {
  const { experiment, t0, first }=await journey(); const {buildMockLedger,revealedLedger}=await import('../../../scripts/strategy-mock-ledger.mjs');
  for (const returnAhead of [false, true]) {
  const values=new Map<string,string>(); const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);}};
  let queue=Promise.resolve(); const serial=<T>(fn:()=>Promise<T>)=>{const n=queue.then(fn);queue=n.then(()=>{},()=>{});return n;}; let remote=t0; let receipt=first; let count=0;
  const source:ProgressiveLedgerSource={read:async()=>remote,revealNext:async(_e,req)=>{count++;if(count===1){receipt={...first,reveals:[{...first.reveals[0],operationId:req.operationId,action:req.action}]};remote=validateRevealedLedger({...receipt,revealRevision:2,marketThrough:'2024-06-18',ledger:revealedLedger(buildMockLedger(experiment),experiment,'2024-06-18'),reveals:[...receipt.reveals,{revision:2,day:'2024-06-18',action:'reveal',operationId:'other'}]},experiment);throw Error('lost');}return returnAhead ? remote : receipt;}};
  const repo=createRunRepository(storage,experiment,serial,{ledgerSource:source});const run=await repo.get();await expect(repo.advance(run.revision)).rejects.toThrow();const recovered=await repo.get();expect(recovered.market).toBe('2024-06-18');expect(recovered.progressive!.snapshot).toEqual(remote);expect(recovered.seenSources.some(s=>s.action==='reveal'&&s.through==='2024-06-18')).toBe(true);
  }
});

it('concurrent recovery retries the same operation and publishes once', async () => {
  const {experiment,t0,first}=await journey();const values=new Map<string,string>();const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);}};
  let queue=Promise.resolve();const serial=<T>(fn:()=>Promise<T>)=>{const n=queue.then(fn);queue=n.then(()=>{},()=>{});return n;};let remote=t0;let requests:string[]=[];let release!:()=>void;let entered!:()=>void;const gate=new Promise<void>(r=>{release=r;});const started=new Promise<void>(r=>{entered=r;});
  const source:ProgressiveLedgerSource={read:async()=>remote,revealNext:async(_e,req)=>{requests.push(JSON.stringify(req));if(requests.length===1){remote={...first,reveals:[{...first.reveals[0],operationId:req.operationId,action:req.action}]};throw Error('lost');}if(requests.length===2){entered();await gate;}return remote;}};
  const a=createRunRepository(storage,experiment,serial,{ledgerSource:source});const b=createRunRepository(storage,experiment,serial,{ledgerSource:source});const run=await a.get();await expect(a.advance(run.revision)).rejects.toThrow();const slow=a.get();await started;const fast=await b.get();release();const late=await slow;expect(requests).toHaveLength(3);expect(new Set(requests).size).toBe(1);expect(late).toEqual(fast);
});

it('retries a precommit failure with the same request', async () => {
 const {experiment,t0,first}=await journey();const values=new Map<string,string>();const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);}};let remote=t0;const requests:string[]=[];
 const source:ProgressiveLedgerSource={read:async()=>remote,revealNext:async(_e,req)=>{requests.push(JSON.stringify(req));if(requests.length===1)throw Error('precommit');remote={...first,reveals:[{...first.reveals[0],operationId:req.operationId,action:req.action}]};return remote;}};
 const repo=createRunRepository(storage,experiment,async fn=>fn(),{ledgerSource:source});const run=await repo.get();await expect(repo.advance(run.revision)).rejects.toThrow();expect((await repo.get()).market).toBe(first.marketThrough);expect(requests[0]).toBe(requests[1]);
});

it('a delayed original response cannot clear a later pending operation', async () => {
 const {experiment,t0,first}=await journey();const values=new Map<string,string>();const key=`tradereview.strategy-workbench.v12.run.${experiment.id}`;const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);}};
 let queue=Promise.resolve();const serial=<T>(fn:()=>Promise<T>)=>{const n=queue.then(fn);queue=n.then(()=>{},()=>{});return n;};let remote=t0;let count=0;let release!:()=>void;let entered!:()=>void;const gate=new Promise<void>(r=>{release=r;});const started=new Promise<void>(r=>{entered=r;});
 const source:ProgressiveLedgerSource={read:async()=>remote,revealNext:async(_e,req)=>{count++;if(count===1){remote={...first,reveals:[{...first.reveals[0],operationId:req.operationId,action:req.action}]};entered();await gate;return remote;}if(count===2)return remote;throw Error('later pending');}};
 const repo=createRunRepository(storage,experiment,serial,{ledgerSource:source});const run=await repo.get();const old=repo.advance(run.revision);await started;const recovered=await repo.get();await expect(repo.advance(recovered.revision)).rejects.toThrow();const saved=values.get(key);release();await expect(old).rejects.toThrow();expect(values.get(key)).toBe(saved);
});

it('recovers an abort after commit while preserving an interleaved explicit view and result', async () => {
 const {experiment,t0,first}=await journey();const values=new Map<string,string>();const key=`tradereview.strategy-workbench.v12.run.${experiment.id}`;const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);}};let remote=t0;let count=0;
 const source:ProgressiveLedgerSource={read:async()=>remote,revealNext:async(_e,req)=>{count++;if(count===1){remote={...first,reveals:[{...first.reveals[0],operationId:req.operationId,action:req.action}]};throw new DOMException('aborted','AbortError');}throw Error('retry lost');}};
 const repo=createRunRepository(storage,experiment,async fn=>fn(),{ledgerSource:source});const run=await repo.get();await expect(repo.advance(run.revision)).rejects.toThrow();const saved=JSON.parse(values.get(key)!);saved.revision++;saved.viewRevision=saved.revision;saved.result=experiment.t0;saved.resultRevision=saved.revision;saved.seenSources.push({action:'result',experimentId:experiment.id,sourceId:experiment.id,through:experiment.t0});values.set(key,JSON.stringify(saved));const result=await repo.get();expect(result.view).toBe(experiment.t0);expect(result.result).toBe(experiment.t0);expect(result.seenSources.some(s=>s.action==='result')).toBe(true);expect(result.market).toBe(first.marketThrough);
});

it('rejects rollback or rewritten completed history during second-day recovery without any write', async () => {
 const {experiment,t0,first}=await journey();
 for(const mode of ['rollback','rewrite'] as const){
  const values=new Map<string,string>();const key=`tradereview.strategy-workbench.v12.run.${experiment.id}`;const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);}};
  let queue=Promise.resolve();const serial=<T>(fn:()=>Promise<T>)=>{const n=queue.then(fn);queue=n.then(()=>{},()=>{});return n;};let remote=t0;let calls=0;
  const source:ProgressiveLedgerSource={read:async()=>remote,revealNext:async(_e,req)=>{calls++;if(calls===1){remote={...first,reveals:[{...first.reveals[0],operationId:req.operationId,action:req.action}]};return remote;}throw Error('lost');}};
  const repo=createRunRepository(storage,experiment,serial,{ledgerSource:source});const initial=await repo.get();const completed=await repo.advance(initial.revision);await expect(repo.advance(completed.revision)).rejects.toThrow();const saved=values.get(key)!;
  remote=mode==='rollback'?t0:{...remote,reveals:[{...remote.reveals[0],operationId:'rewritten'}]};
  await expect(createRunRepository(storage,experiment,serial,{ledgerSource:source}).get()).rejects.toThrow();expect(values.get(key)).toBe(saved);expect(JSON.parse(values.get(key)!).progressive.pending).toEqual(JSON.parse(saved).progressive.pending);
 }
});

it('preserves non-T0 view, result and seen choices made while second-day recovery is in flight', async () => {
 const {experiment,t0,first}=await journey();const {buildMockLedger,revealedLedger}=await import('../../../scripts/strategy-mock-ledger.mjs');
 const values=new Map<string,string>();const key=`tradereview.strategy-workbench.v12.run.${experiment.id}`;const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);}};
 let queue=Promise.resolve();const serial=<T>(fn:()=>Promise<T>)=>{const n=queue.then(fn);queue=n.then(()=>{},()=>{});return n;};let remote=t0;let calls=0;let release!:()=>void;let entered!:()=>void;const gate=new Promise<void>(r=>{release=r;});const started=new Promise<void>(r=>{entered=r;});
 const source:ProgressiveLedgerSource={read:async()=>remote,revealNext:async(_e,req)=>{calls++;if(calls===1){remote={...first,reveals:[{...first.reveals[0],operationId:req.operationId,action:req.action}]};return remote;}if(calls===2){remote=validateRevealedLedger({...remote,revealRevision:2,marketThrough:'2024-06-18',ledger:revealedLedger(buildMockLedger(experiment),experiment,'2024-06-18'),reveals:[...remote.reveals,{revision:2,day:'2024-06-18',action:req.action,operationId:req.operationId}]},experiment);throw Error('lost');}entered();await gate;return remote;}};
 const repo=createRunRepository(storage,experiment,serial,{ledgerSource:source});const start=await repo.get();const completed=await repo.advance(start.revision);await expect(repo.advance(completed.revision)).rejects.toThrow();const recovery=createRunRepository(storage,experiment,serial,{ledgerSource:source}).get();await started;
 await serial(async()=>{const r=JSON.parse(values.get(key)!);r.revision++;r.view=first.marketThrough;r.viewRevision=r.revision;r.result=first.marketThrough;r.resultRevision=r.revision;r.seenSources.push({action:'result',experimentId:experiment.id,sourceId:experiment.id,through:first.marketThrough});values.set(key,JSON.stringify(r));});
 release();const result=await recovery;expect(result.market).toBe('2024-06-18');expect(result.view).toBe(first.marketThrough);expect(result.result).toBe(first.marketThrough);expect(result.resultRevision).toBe(completed.revision+2);expect(result.seenSources.some(s=>s.action==='result'&&s.through===first.marketThrough)).toBe(true);
});
