import { expect, it } from 'vitest';
import { createRunRepository } from './run-repository';
import { validateRevealedLedger } from './revealed-ledger';
import { dynamicJourney } from './progressive-ledger-test-fixtures';

it('saves a public lookback without contacting the source', async () => {
  const { experiment, t0 } = await dynamicJourney();
  const values = new Map<string, string>(); let reads = 0;
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); } };
  const source = { read: async () => { reads++; return validateRevealedLedger(t0, experiment); }, revealNext: async () => { throw Error('unexpected'); } };
  const repo = createRunRepository(storage, experiment, async f => f(), { ledgerSource: source });
  const run = await repo.get();
  const result = await repo.lookback(experiment.t0, run.revision);
  expect(result.view).toBe(experiment.t0); expect(reads).toBe(1);
});

it('preserves a held pre-POST view choice and merged result and provenance when the receipt arrives', async () => {
  const { experiment, t0, first } = await dynamicJourney();
  const values = new Map<string, string>(); let calls = 0; let release!: () => void; let started!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }); const entered = new Promise<void>(resolve => { started = resolve; });
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); } };
  let queue = Promise.resolve(); const serial = <T>(f: () => Promise<T>) => { const next = queue.then(f); queue = next.then(() => {}, () => {}); return next; };
  let remote = validateRevealedLedger(t0, experiment);
  const source = { read: async () => { calls++; return remote; }, revealNext: async (_e: typeof experiment, request: { operationId: string }) => { calls++; started(); await gate; remote = validateRevealedLedger({ ...first, reveals: [{ ...first.reveals[0], operationId: request.operationId }] }, experiment); return remote; } };
  const repo = createRunRepository(storage, experiment, serial, { ledgerSource: source }); const base = await repo.get();
  const advancing = repo.advance(base.revision); await entered;
  const viewed = await repo.lookback(experiment.t0, base.revision); expect(viewed.viewRevision).toBe(viewed.revision);
  const snapshot = [...values]; await expect(repo.lookback(experiment.t0, base.revision)).rejects.toThrow(); expect([...values]).toEqual(snapshot);
  await repo.selectResult(experiment.t0, base.revision); await repo.markSeen('compare', 'x', experiment.t0, base.revision);
  expect(calls).toBe(2); release(); const result = await advancing;
  expect(result.view).toBe(experiment.t0); expect(result.market).toBe(first.marketThrough); expect(result.result).toBe(experiment.t0);
  expect(result.seenSources.some(s => s.sourceId === 'x')).toBe(true); expect(result.progressive?.pending).toBeUndefined();
  const selected = await repo.selectResult(result.market, result.revision); const viewedAgain = await repo.lookback(experiment.t0, selected.revision);
  expect(repo.project(viewedAgain).resultThrough).toBe(experiment.t0); expect(repo.project(viewedAgain, selected.result!).resultThrough).toBe(result.market);
  expect(values.size).toBe(1); const restored = await createRunRepository(storage, experiment, serial, { ledgerSource: source }).get(); expect(restored.result).toBe(result.market);
});

it('reports saved status without writing and rejects invalid public operations', async () => {
  const { experiment, t0 } = await dynamicJourney(); const values = new Map<string, string>(); let writes = 0; let calls = 0;
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { writes++; values.set(k, v); } };
  const source = { read: async () => { calls++; return validateRevealedLedger(t0, experiment); }, revealNext: async () => { throw Error('unexpected'); } };
  const { readSavedRunStatus } = await import('./run-repository');
  expect(readSavedRunStatus(storage, experiment, { external: true })).toBe('未开始'); expect(writes).toBe(0); expect(calls).toBe(0);
  const repo = createRunRepository(storage, experiment, async f => f(), { ledgerSource: source }); const run = await repo.get(); const before = [...values]; const count = writes;
  expect(readSavedRunStatus(storage, experiment, { external: true })).toBe('未开始'); expect(readSavedRunStatus(storage, experiment)).toBe('未知');
  await expect(repo.lookback('2024-06-15', run.revision)).rejects.toThrow(); await expect(repo.lookback(experiment.t0, run.revision, 'missing')).rejects.toThrow();
  await expect(repo.markSeen('compare', '', experiment.t0, run.revision)).rejects.toThrow(); await expect(repo.selectResult('2024-06-17', run.revision)).rejects.toThrow();
  await expect(repo.retryCombination(run.combinations[0].id, run.revision)).rejects.toThrow(); expect(() => repo.failNextCombination(run.combinations[0].id)).toThrow();
  await expect(repo.markNoCommon({ kind:'no-common', inspectionThrough: experiment.t0, commonResult:null, selectedIds:[run.combinations[0].id], ranges:[] })).rejects.toThrow();
  expect([...values]).toEqual(before); expect(writes).toBe(count); expect(calls).toBe(1);
  values.set(`tradereview.strategy-workbench.v12.run.${experiment.id}`, '{'); expect(readSavedRunStatus(storage, experiment, { external: true })).toBe('未知');
  expect(readSavedRunStatus({ getItem: () => { throw Error(); }, setItem: () => {} }, experiment, { external: true })).toBe('未知');
});

it('recovers a lost reply with the held view and independent result and seen choices', async () => {
  const { experiment, t0, first } = await dynamicJourney(); const values = new Map<string, string>();
  const storage = { getItem: (k:string) => values.get(k) ?? null, setItem: (k:string,v:string) => { values.set(k,v); } };
  let queue = Promise.resolve(); const serial = <T>(f:()=>Promise<T>) => { const n = queue.then(f); queue = n.then(() => {}, () => {}); return n; };
  let remote = validateRevealedLedger(t0, experiment); let entered!:()=>void; let release!:()=>void; const started = new Promise<void>(r => {entered=r;}); const gate = new Promise<void>(r => {release=r;}); let firstCall = true;
  const source = { read: async () => remote, revealNext: async (_e:typeof experiment, request:{operationId:string}) => { if (firstCall) { firstCall=false; entered(); await gate; remote=validateRevealedLedger({...first,reveals:[{...first.reveals[0],operationId:request.operationId}]},experiment); throw Error('lost'); } return remote; } };
  const repo = createRunRepository(storage,experiment,serial,{ledgerSource:source}); const base=await repo.get(); const pending=repo.advance(base.revision); await started;
  await repo.markSeen('compare','early',experiment.t0,base.revision); await repo.selectResult(experiment.t0,base.revision); await repo.lookback(experiment.t0,base.revision); release(); await expect(pending).rejects.toThrow('lost');
  const recovered=await createRunRepository(storage,experiment,serial,{ledgerSource:source}).get(); expect(recovered.view).toBe(experiment.t0); expect(recovered.result).toBe(experiment.t0); expect(recovered.market).toBe(first.marketThrough); expect(recovered.seenSources.some(s=>s.sourceId==='early')).toBe(true); expect(recovered.progressive?.pending).toBeUndefined();
});

it('reads the complete saved status matrix without writes, locks or source calls', async () => {
  const { experiment, t0, first } = await dynamicJourney();
  const { readSavedRunStatus } = await import('./run-repository'); const { tradingDays } = await import('./repository');
  const { buildMockLedger, revealedLedger } = await import('../../../scripts/strategy-mock-ledger.mjs');
  const values = new Map<string,string>(); let writes=0, calls=0, locks=0;
  const storage = { getItem:(k:string)=>values.get(k)??null, setItem:(k:string,v:string)=>{writes++;values.set(k,v);} };
  const serial = async <T>(fn:()=>Promise<T>)=>{locks++;return fn();};
  const key=`tradereview.strategy-workbench.v12.run.${experiment.id}`, inputKey=`tradereview.strategy-workbench.v12.input.${experiment.id}`;
  const status = (expected:string, external=false) => { const before=[...values], w=writes, c=calls, l=locks; expect(readSavedRunStatus(storage,experiment,{external})).toBe(expected); expect([...values]).toEqual(before); expect(writes).toBe(w); expect(calls).toBe(c); expect(locks).toBe(l); };
  status('未开始',true); status('未开始');
  let remote=validateRevealedLedger(t0,experiment); const source={read:async()=>{calls++;return remote;},revealNext:async (_e:typeof experiment,request:{operationId:string})=>{calls++;remote=validateRevealedLedger({...first,reveals:[{...first.reveals[0],operationId:request.operationId}]},experiment);return remote;}};
  const repo=createRunRepository(storage,experiment,serial,{ledgerSource:source}); let external=await repo.get(); status('未开始',true); status('未知');
  external=await repo.advance(external.revision); status('暂停',true);
  const full=buildMockLedger(experiment); const days=tradingDays.filter(d=>d>=experiment.t0&&d<=experiment.actualEnd);
  remote=validateRevealedLedger({datasetId:remote.datasetId,experimentId:experiment.id,dataVersion:experiment.dataVersion,revealRevision:days.length-1,marketThrough:experiment.actualEnd,ledger:revealedLedger(full,experiment,experiment.actualEnd),reveals:days.slice(1).map((day,i)=>i===0?remote.reveals[0]:{revision:i+1,day,action:'advance',operationId:`op-${i}`})},experiment);
  external=await repo.get(); status('完成',true); const externalBytes=values.get(key)!;
  values.clear(); const local=createRunRepository(storage,experiment,serial); let run=await local.get(); status('未开始'); run=await local.lookback(experiment.t0,run.revision); status('未开始'); const localT0=values.get(key)!;
  run=await local.advance(run.revision); status('暂停'); while(run.market<experiment.actualEnd) run=await local.advance(run.revision); status('完成');
  values.clear(); run=await local.get(); local.failNextCombination(run.combinations[0].id); await local.advance(run.revision); status('失败');
  values.clear(); values.set(key,localT0); status('未知',true); const input=JSON.stringify(full); values.set(inputKey,input); status('未知',true); status('未开始');
  run=await local.lookback(experiment.t0,JSON.parse(localT0).revision); status('未开始'); values.set(inputKey,JSON.stringify(full, null, 2)); status('未知');
  values.clear(); values.set(inputKey,input); status('未知',true); status('未开始'); values.set(key,externalBytes); status('未知',true); status('未知');
  expect(readSavedRunStatus({getItem:()=>{throw Error('storage unavailable');},setItem:()=>{throw Error('write');}},experiment,{external:true})).toBe('未知');
});

it('reports corrupt external and local histories as unknown without changing any bytes', async () => {
  const {experiment,t0}=await dynamicJourney(); const {readSavedRunStatus}=await import('./run-repository'); const values=new Map<string,string>(); let writes=0,calls=0,locks=0;
  const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{writes++;values.set(k,v);}}; const serial=async <T>(f:()=>Promise<T>)=>{locks++;return f();};
  const source={read:async()=>{calls++;return validateRevealedLedger(t0,experiment);},revealNext:async()=>{throw Error();}}; const key=`tradereview.strategy-workbench.v12.run.${experiment.id}`;
  const repo=createRunRepository(storage,experiment,serial,{ledgerSource:source}); await repo.get(); const valid=values.get(key)!;
  const mutations=[(r:any)=>{r.progressive.snapshot.experimentId='wrong';},(r:any)=>{r.progressive.snapshot.dataVersion='wrong';},(r:any)=>{r.progressive.snapshot.ledger.books[0].combinationId='wrong';},(r:any)=>{r.combinations[0].executionThrough='2024-06-17';},(r:any)=>{r.seenSources.push({action:'compare',experimentId:experiment.id,sourceId:'x',through:'2024-06-17'});},(r:any)=>{r.progressive.pending={};}];
  for(const mutate of mutations){const r=JSON.parse(valid);mutate(r);values.set(key,JSON.stringify(r));const before=[...values],w=writes,c=calls,l=locks;expect(readSavedRunStatus(storage,experiment,{external:true})).toBe('未知');expect([...values]).toEqual(before);expect([writes,calls,locks]).toEqual([w,c,l]);}
  values.set(key,'{'); const malformed=[...values]; expect(readSavedRunStatus(storage,experiment,{external:true})).toBe('未知'); expect([...values]).toEqual(malformed);
  values.clear(); const local=createRunRepository(storage,experiment,serial); const run=await local.get(); await local.lookback(experiment.t0,run.revision); const localValid=values.get(key)!;
  for(const mutate of [(r:any)=>{r.seenSources=[{}];},(r:any)=>{r.combinations[0].id='wrong';},(r:any)=>{r.view='2024-06-17';},(r:any)=>{r.result='bad';},(r:any)=>{r.viewRevision=999;},(r:any)=>{r.extra='bad';},(r:any)=>{r.combinations[0].missingDays=['bad'];},(r:any)=>{r.combinations[0].invalidReason=12;}]){const r=JSON.parse(localValid);mutate(r);values.set(key,JSON.stringify(r));const before=[...values],w=writes,c=calls,l=locks;expect(readSavedRunStatus(storage,experiment)).toBe('未知');expect([...values]).toEqual(before);expect([writes,calls,locks]).toEqual([w,c,l]);}
});

it('persists the whole public journey once and returns fully detached state', async () => {
  const {experiment,t0,first}=await dynamicJourney(); const values=new Map<string,string>(); let reads=0,reveals=0;
  const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);}};
  let remote=validateRevealedLedger(t0,experiment);
  const source={read:async()=>{reads++;return structuredClone(remote);},revealNext:async (_e:typeof experiment,request:{operationId:string})=>{reveals++;remote=validateRevealedLedger({...first,reveals:[{...first.reveals[0],operationId:request.operationId}]},experiment);return structuredClone(remote);}};
  const serial=async <T>(f:()=>Promise<T>)=>f(); const repo=createRunRepository(storage,experiment,serial,{ledgerSource:source}); const start=await repo.get(); const startCopy=structuredClone(start);
  let run=await repo.advance(start.revision); const accepted=structuredClone(remote); expect(start).toEqual(startCopy);
  const calls=[reads,reveals]; run=await repo.lookback(experiment.t0,run.revision); run=await repo.selectResult(run.market,run.revision); run=await repo.markSeen('compare','comparison',run.result!,run.revision); expect([reads,reveals]).toEqual(calls);
  expect(run.view).toBe(experiment.t0); expect(run.result).toBe(accepted.marketThrough); expect(run.market).toBe(accepted.marketThrough); expect(run.combinations.every(c=>c.executionThrough===accepted.marketThrough&&c.valuationThrough===accepted.marketThrough)).toBe(true);
  expect(run.progressive!.snapshot).toEqual(accepted); for(const book of run.progressive!.snapshot.ledger.books) expect(book.trades).toEqual(accepted.ledger.books.find(b=>b.combinationId===book.combinationId)!.trades);
  expect(run.seenSources.some(s=>s.sourceId==='comparison'&&s.through===accepted.marketThrough)).toBe(true); expect(repo.project(run).resultThrough).toBe(experiment.t0); expect(repo.project(run,run.result!).resultThrough).toBe(accepted.marketThrough);
  expect([...values.keys()]).toEqual([`tradereview.strategy-workbench.v12.run.${experiment.id}`]); const saved=[...values]; const earlier=structuredClone(run);
  const detached=await repo.lookback(experiment.t0,run.revision); const savedAfter=[...values]; detached.progressive!.snapshot.ledger.books[0].trades.length=0; detached.progressive!.snapshot.ledger.books[0].quotes.length=0; detached.combinations[0].id='mutated'; detached.seenSources.length=0;
  expect([...values]).toEqual(savedAfter); expect(run).toEqual(earlier); expect(saved).not.toEqual(savedAfter); remote.ledger.books[0].trades.length=0; expect(run.progressive!.snapshot).toEqual(accepted); remote=accepted;
  const restored=await createRunRepository(storage,experiment,serial,{ledgerSource:source}).get(); expect(restored.view).toBe(experiment.t0); expect(restored.result).toBe(accepted.marketThrough); expect(restored.progressive!.snapshot).toEqual(accepted); expect(restored.seenSources).toEqual(earlier.seenSources);
});

it('enforces result and view CAS while merging distinct seen records monotonically', async () => {
  const {experiment,t0,first}=await dynamicJourney(); const values=new Map<string,string>(); let calls=0; const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);}};
  let remote=validateRevealedLedger(t0,experiment); const source={read:async()=>{calls++;return remote;},revealNext:async (_e:typeof experiment,request:{operationId:string})=>{calls++;return remote=validateRevealedLedger({...first,reveals:[{...first.reveals[0],operationId:request.operationId}]},experiment);}};
  const repo=createRunRepository(storage,experiment,async f=>f(),{ledgerSource:source}); const base=await repo.get(); let run=await repo.advance(base.revision);
  run=await repo.markSeen('compare','a',run.market,base.revision); run=await repo.markSeen('compare','a',experiment.t0,base.revision); run=await repo.markSeen('compare','b',experiment.t0,base.revision);
  expect(run.seenSources.find(s=>s.sourceId==='a')?.through).toBe(run.market); expect(run.seenSources.find(s=>s.sourceId==='b')?.through).toBe(experiment.t0);
  const prior=structuredClone(run); run=await repo.selectResult(run.market,base.revision); expect(run.view).toBe(prior.view); expect(run.market).toBe(prior.market); expect(run.combinations).toEqual(prior.combinations); expect(run.progressive).toEqual(prior.progressive);
  let before=[...values], count=calls; await expect(repo.selectResult(experiment.t0,base.revision)).rejects.toThrow(); expect([...values]).toEqual(before); expect(calls).toBe(count);
  const selected=run; run=await repo.lookback(experiment.t0,run.revision); before=[...values]; await expect(repo.lookback(selected.market,selected.revision)).rejects.toThrow(); expect([...values]).toEqual(before);
  for(const [sourceId,day] of [['','2024-06-14'],['x','2024-06-13'],['x','2024-06-15'],['x','2024-06-18']]) { before=[...values]; count=calls; await expect(repo.markSeen('compare',sourceId,day,run.revision)).rejects.toThrow(); expect([...values]).toEqual(before); expect(calls).toBe(count); }
  before=[...values]; await expect(repo.lookback(experiment.t0,run.revision,'')).rejects.toThrow(); expect([...values]).toEqual(before);
});

it('rejects bad stored modes and damaged histories without network or writes', async () => {
  const {experiment,t0}=await dynamicJourney(); const {buildMockLedger}=await import('../../../scripts/strategy-mock-ledger.mjs'); const values=new Map<string,string>(); let writes=0,calls=0; const key=`tradereview.strategy-workbench.v12.run.${experiment.id}`, inputKey=`tradereview.strategy-workbench.v12.input.${experiment.id}`;
  const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{writes++;values.set(k,v);}}; const serial=async <T>(f:()=>Promise<T>)=>f(); const source={read:async()=>{calls++;return validateRevealedLedger(t0,experiment);},revealNext:async()=>{calls++;throw Error();}};
  const repo=createRunRepository(storage,experiment,serial,{ledgerSource:source}); const run=await repo.get(), valid=values.get(key)!;
  const localValues=new Map<string,string>(); const localStorage={getItem:(k:string)=>localValues.get(k)??null,setItem:(k:string,v:string)=>{localValues.set(k,v);}}; const local=createRunRepository(localStorage,experiment,serial); const localRun=await local.get(); await local.lookback(experiment.t0,localRun.revision); const localBytes=localValues.get(key)!;
  const corrupt=JSON.parse(valid); corrupt.combinations[0].executionThrough='2024-06-17';
  const modes=[new Map([[key,'{']]),new Map([[key,JSON.stringify(corrupt)]]),new Map([[key,localBytes]]),new Map([[inputKey,JSON.stringify(buildMockLedger(experiment))]]),new Map([[key,valid],[inputKey,JSON.stringify(buildMockLedger(experiment))]])];
  for(const mode of modes) {values.clear();for(const [k,v] of mode) values.set(k,v);const before=[...values],w=writes,c=calls;
    await expect(repo.lookback(experiment.t0,run.revision)).rejects.toThrow(); await expect(repo.selectResult(experiment.t0,run.revision)).rejects.toThrow(); await expect(repo.markSeen('compare','x',experiment.t0,run.revision)).rejects.toThrow();
    await expect(repo.markNoCommon({kind:'no-common',inspectionThrough:experiment.t0,commonResult:null,selectedIds:[experiment.combinations[0].id],ranges:[]})).rejects.toThrow(); await expect(repo.retryCombination(experiment.combinations[0].id,run.revision)).rejects.toThrow('操作暂不可用'); expect(()=>repo.failNextCombination(experiment.combinations[0].id)).toThrow('操作暂不可用');
    expect([...values]).toEqual(before);expect(writes).toBe(w);expect(calls).toBe(c);
  }
  values.clear(); values.set(key,valid); const before=[...values]; const localMode=createRunRepository(storage,experiment,serial); await expect(localMode.lookback(experiment.t0,run.revision)).rejects.toThrow(); expect([...values]).toEqual(before);
  const broken=createRunRepository({getItem:()=>{throw Error('storage unavailable');},setItem:()=>{throw Error('unexpected write');}},experiment,serial,{ledgerSource:source}); await expect(broken.lookback(experiment.t0,0)).rejects.toThrow('storage unavailable');
  const writeFail=createRunRepository({getItem:(k:string)=>values.get(k)??null,setItem:()=>{throw Error('write failed');}},experiment,serial,{ledgerSource:source}); await expect(writeFail.lookback(experiment.t0,run.revision)).rejects.toThrow('write failed'); expect([...values]).toEqual(before); expect(calls).toBe(1);
});

it('refuses stale, invalid and nonempty-intersection no-common requests without writes', async () => {
  const {experiment,t0}=await dynamicJourney(); const values=new Map<string,string>(); let writes=0,calls=0; const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{writes++;values.set(k,v);}};
  const source={read:async()=>{calls++;return validateRevealedLedger(t0,experiment);},revealNext:async()=>{calls++;throw Error();}}; const repo=createRunRepository(storage,experiment,async f=>f(),{ledgerSource:source}); const run=await repo.get();
  const ranges=repo.project(run,run.market).combinations.map(c=>({id:c.id,days:c.bars.filter(b=>b.value!==null).map(b=>b.day)})); const valid={kind:'no-common' as const,inspectionThrough:run.market,commonResult:null,selectedIds:[run.combinations[0].id],ranges};
  const cases=[valid,{...valid,inspectionThrough:'2024-06-17'},{...valid,ranges:[]},{...valid,selectedIds:['unknown']},{...valid,selectedIds:[run.combinations[0].id,run.combinations[0].id]}];
  for(const range of cases){const before=[...values],w=writes,c=calls;await expect(repo.markNoCommon(range)).rejects.toThrow();expect([...values]).toEqual(before);expect(writes).toBe(w);expect(calls).toBe(c);}
});

it('preserves local preview validation for untouched and saved statuses without side effects', async () => {
  const { experiment } = await dynamicJourney(); const { readSavedRunStatus } = await import('./run-repository'); const { acceptedPartial } = await import('./catalog');
  const values = new Map<string,string>(); let writes=0, locks=0, calls=0;
  const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{writes++;values.set(k,v);}};
  const serial=async <T>(f:()=>Promise<T>)=>{locks++;return f();}; const source={read:async()=>{calls++;throw Error();},revealNext:async()=>{calls++;throw Error();}}; void source;
  const local=createRunRepository(storage,experiment,serial); let run=await local.get(); run=await local.advance(run.revision); const saved=[...values];
  const failed=structuredClone(experiment); failed.combinations[0].strategy.previewStatus='failed';
  const missing=structuredClone(experiment); missing.combinations[0].strategy.previewStatus='missing-data'; missing.combinations[0].strategy.partialData=true;
  const accepted=structuredClone(missing); const c=accepted.combinations[0]; c.coverageBias=acceptedPartial(c.strategy,accepted.t0,accepted.actualEnd,['Mock 示例标的 A']); expect(c.coverageBias).toBeDefined();
  for (const state of [[],saved] as [string,string][][]) {
    values.clear(); for(const [k,v] of state) values.set(k,v);
    for(const blocked of [failed,missing]) {const before=[...values],w=writes,l=locks,n=calls; expect(readSavedRunStatus(storage,blocked)).toBe('未知'); expect([...values]).toEqual(before); expect([writes,locks,calls]).toEqual([w,l,n]); await expect(createRunRepository(storage,blocked,serial).get()).rejects.toThrow();}
    const before=[...values],w=writes,l=locks,n=calls; expect(readSavedRunStatus(storage,accepted)).toBe(state.length?'暂停':'未开始'); expect([...values]).toEqual(before); expect([writes,locks,calls]).toEqual([w,l,n]);
  }
});
