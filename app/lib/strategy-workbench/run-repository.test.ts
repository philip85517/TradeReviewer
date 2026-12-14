import { expect, it } from 'vitest';
import { createRunRepository } from './run-repository';
import { createCatalog, strategyKey } from './catalog';
const serial = <T>(f: () => Promise<T>) => f();
it('isolates runs and combinations, restores paused state, and does not project unrevealed days', async () => {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  const catalog = createCatalog(storage, serial);
  let db = await catalog.read();
  const keys = db.strategies.map(strategyKey);
  const funds = Object.fromEntries(keys.map(k => [k, { capital: '100000', currency: 'CNY', feePercent: '0.03', slippagePercent: '0.1', shareRule: 'whole' as const }]));
  db = await catalog.saveDraft({ id: 'd', submissionKey: 's', name: 'run', step: 4, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: keys, funds, partial: false }, db.revision);
  db = await catalog.confirm('d', db.revision);
  const experiment = db.experiments[0];
  const repo = createRunRepository(storage, experiment, serial);
  let run = await repo.get();
  expect(run.market).toBe(experiment.t0);
  expect(run.combinations.map(x => x.executionThrough)).toEqual([experiment.t0, experiment.t0]);
  expect(repo.project(run).combinations[0].bars).toHaveLength(1);
  run = await repo.advance(run.revision);
  expect(run.market).toBe('2024-06-17');
  expect(run.combinations.map(x => x.executionThrough)).toEqual(['2024-06-17', '2024-06-17']);
  expect(repo.project(run).combinations[0].bars).toHaveLength(2);
  run = await repo.lookback('2024-06-14', run.revision);
  expect(run.seenSources[0].through).toBe('2024-06-17');
  expect(repo.project(run).combinations[0].bars).toHaveLength(1);
  expect((await createRunRepository(storage, experiment, serial).get()).paused).toBe(true);
});
it('does not invent valuations or an intersection when a combination has no available point', async () => {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
  const catalog = createCatalog(storage, serial); let db = await catalog.read();
  const key = strategyKey(db.strategies[0]);
  db = await catalog.saveDraft({ id:'missing', submissionKey:'missing', name:'missing', step:4, date:'2024-06-14', time:'15:00', timezone:'Asia/Shanghai', market:'A股', universe:'沪深300', duration:'1周', selected:[key], funds:{[key]:{capital:'10000',currency:'CNY',feePercent:'0',slippagePercent:'0',shareRule:'whole'}}, partial:false },db.revision);
  db = await catalog.confirm('missing',db.revision);
  const repo = createRunRepository(storage, db.experiments[0], serial); const state = await repo.get();
  state.combinations[0].valuationThrough = '2024-06-13';
  const result = repo.project(state);
  expect(result.intersection).toBeNull();
  expect(result.combinations[0].metrics.netAsset).toBeNull();
  expect(result.combinations[0].metrics.cash).toBeNull();
  expect(result.combinations[0].metrics.returnPercent).toBeNull();
});
it('keeps missing valuation days as gaps and does not substitute a previous close', async () => {
  const data = new Map<string, string>(); const storage = { getItem: (k:string) => data.get(k) ?? null, setItem: (k:string,v:string) => { data.set(k,v); } };
  const catalog = createCatalog(storage,serial); let db = await catalog.read(); const key = strategyKey(db.strategies[0]);
  db = await catalog.saveDraft({id:'gap',submissionKey:'gap',name:'gap',step:4,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:[key],funds:{[key]:{capital:'10000',currency:'CNY',feePercent:'0',slippagePercent:'0',shareRule:'whole'}},partial:false},db.revision); db = await catalog.confirm('gap',db.revision);
  const repo = createRunRepository(storage,db.experiments[0],serial); let run = await repo.get(); run = await repo.advance(run.revision); run.combinations[0].missingDays = ['2024-06-17'];
  const projection = repo.project(run); expect(projection.combinations[0].bars.at(-1)?.value).toBeNull(); expect(projection.combinations[0].metrics.netAsset).toBeNull(); expect(projection.intersection?.end).toBe('2024-06-14');
  run = await repo.advance(run.revision); run.combinations[0].missingDays = ['2024-06-17']; const recovered = repo.project(run).combinations[0]; expect(recovered.metrics.netAsset).not.toBeNull(); expect(recovered.metrics.drawdownPercent).toBeNull(); expect(recovered.drawdownHistory.at(-1)?.value).toBeNull();
});
it('serializes comparison provenance and result-date updates without losing either', async () => {
  let queue = Promise.resolve(); const locked = <T>(fn:()=>Promise<T>) => { const next = queue.then(fn); queue = next.then(()=>{},()=>{}); return next; };
  const data = new Map<string,string>(); const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v)}};
  const catalog=createCatalog(storage,locked); let db=await catalog.read(); const key=strategyKey(db.strategies[0]);
  db=await catalog.saveDraft({id:'race',submissionKey:'race',name:'race',step:4,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:[key],funds:{[key]:{capital:'10000',currency:'CNY',feePercent:'0',slippagePercent:'0',shareRule:'whole'}},partial:false},db.revision); db=await catalog.confirm('race',db.revision);
  const repo=createRunRepository(storage,db.experiments[0],locked); let run=await repo.get(); run=await repo.advance(run.revision);
  await Promise.all([repo.markSeen('compare','selected-1','2024-06-17',run.revision),repo.selectResult('2024-06-14',run.revision)]);
  const saved=await repo.get(); expect(saved.result).toBe('2024-06-14'); expect(saved.seenSources.some(s=>s.action==='compare'&&s.sourceId==='selected-1'&&s.through==='2024-06-17')).toBe(true);
});
it('preserves a failed combination cutoff and retries it through the current market day', async () => {
  const data=new Map<string,string>(); const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v)}}; const catalog=createCatalog(storage,serial); let db=await catalog.read(); const keys=db.strategies.map(strategyKey);
  db=await catalog.saveDraft({id:'partial',submissionKey:'partial',name:'partial',step:4,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:keys,funds:Object.fromEntries(keys.map(k=>[k,{capital:'10000',currency:'CNY',feePercent:'0',slippagePercent:'0',shareRule:'whole'}])),partial:false},db.revision); db=await catalog.confirm('partial',db.revision);
  const repo=createRunRepository(storage,db.experiments[0],serial); let run=await repo.get(); repo.failNextCombination(run.combinations[1].id); run=await repo.advance(run.revision);
  expect(run.market).toBe('2024-06-17'); expect(run.combinations[0].executionThrough).toBe('2024-06-17'); expect(run.combinations[1].executionThrough).toBe('2024-06-14'); expect(run.combinations[1].invalidReason).toContain('失败');
  run=await repo.advance(run.revision);
  expect(run.market).toBe('2024-06-18');
  const lagging = repo.project(run).combinations[1];
  expect(lagging.bars.at(-1)?.day).toBe('2024-06-14');
  expect(lagging.metrics.netAsset).toBeNull();
  expect(lagging.metrics.cash).toBeNull();
  expect(lagging.metrics.exposurePercent).toBeNull();
  expect(lagging.metrics.unknownReason).toContain('模拟执行失败');
  expect(lagging.holdings).toEqual([]);
  const beforeRetryRevision = run.revision;
  run=await repo.retryCombination(run.combinations[1].id,run.revision); expect(run.combinations[1].executionThrough).toBe('2024-06-18'); expect(run.revision - beforeRetryRevision).toBe(2); expect(run.combinations[1].valid).toBe(true);
});
it('does not commit a queued advance after its abort signal fires', async () => {
  const data=new Map<string,string>(); const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v)}}; const catalog=createCatalog(storage,serial); let db=await catalog.read();const key=strategyKey(db.strategies[0]);
  db=await catalog.saveDraft({id:'abort',submissionKey:'abort',name:'abort',step:4,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:[key],funds:{[key]:{capital:'10000',currency:'CNY',feePercent:'0',slippagePercent:'0',shareRule:'whole'}},partial:false},db.revision);db=await catalog.confirm('abort',db.revision);
  let release!:()=>void; const gate=new Promise<void>(resolve=>{release=resolve}); const blocked=<T>(fn:()=>Promise<T>)=>gate.then(fn); const repo=createRunRepository(storage,db.experiments[0],blocked);const initial=await repo.get();const controller=new AbortController();const pending=repo.advance(initial.revision,'advance',controller.signal);controller.abort();release();await expect(pending).rejects.toThrow('已暂停');expect((await repo.get()).market).toBe('2024-06-14');
});

it('rejects a stale result selection while allowing unrelated seen updates', async () => {
 const data=new Map<string,string>(); const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v)}}; const catalog=createCatalog(storage,serial); let db=await catalog.read(); const key=strategyKey(db.strategies[0]);
 db=await catalog.saveDraft({id:'cas',submissionKey:'cas',name:'cas',step:4,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:[key],funds:{[key]:{capital:'10000',currency:'CNY',feePercent:'0',slippagePercent:'0',shareRule:'whole'}},partial:false},db.revision); db=await catalog.confirm('cas',db.revision);
 const repo=createRunRepository(storage,db.experiments[0],serial); let run=await repo.get(); run=await repo.advance(run.revision); const stale=run.revision; await repo.selectResult('2024-06-14',stale); await expect(repo.selectResult('2024-06-17',stale)).rejects.toThrow('版本冲突'); expect((await repo.get()).result).toBe('2024-06-14');
});

it('aborts a queued retry after its last completed day', async () => {
 const data=new Map<string,string>(); const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v)}}; const catalog=createCatalog(storage,serial); let db=await catalog.read(); const keys=db.strategies.map(strategyKey);
 db=await catalog.saveDraft({id:'retryabort',submissionKey:'retryabort',name:'retryabort',step:4,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:keys,funds:Object.fromEntries(keys.map(k=>[k,{capital:'10000',currency:'CNY',feePercent:'0',slippagePercent:'0',shareRule:'whole'}])),partial:false},db.revision); db=await catalog.confirm('retryabort',db.revision);
 const normal=createRunRepository(storage,db.experiments[0],serial); let run=await normal.get(); normal.failNextCombination(run.combinations[1].id); run=await normal.advance(run.revision); run=await normal.advance(run.revision);
 let release!:()=>void; const gate=new Promise<void>(resolve=>{release=resolve}); let entered!:()=>void; const waiting=new Promise<void>(resolve=>{entered=resolve}); let calls=0; const blocked=<T>(fn:()=>Promise<T>)=>++calls===2?(entered(),gate.then(fn)):fn(); const repo=createRunRepository(storage,db.experiments[0],blocked); const abort=new AbortController(); const pending=repo.retryCombination(run.combinations[1].id,run.revision,abort.signal); await waiting; abort.abort(); release(); await expect(pending).rejects.toThrow('已暂停'); const saved=await normal.get(); expect(saved.combinations[1].executionThrough).toBe('2024-06-17'); expect(saved.combinations[1].valid).toBe(false);
});

it('keeps an empty-candidate strategy entirely in cash across trading days', async () => {
  const data = new Map<string,string>(); const storage = { getItem:(k:string)=>data.get(k)??null, setItem:(k:string,v:string)=>{data.set(k,v)} }; const catalog = createCatalog(storage,serial); let db = await catalog.read(); const key = strategyKey(db.strategies[0]);
  db = await catalog.saveDraft({id:'empty',submissionKey:'empty',name:'empty',step:4,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:[key],funds:{[key]:{capital:'10000',currency:'CNY',feePercent:'0',slippagePercent:'0',shareRule:'whole'}},partial:false},db.revision); db = await catalog.confirm('empty',db.revision);
  const experiment = db.experiments[0]; experiment.combinations[0].strategy.previewStatus = 'empty'; const repo = createRunRepository(storage,experiment,serial); let run=await repo.get(); run=await repo.advance(run.revision); run=await repo.advance(run.revision);
  const result=repo.project(run).combinations[0]; expect(result.metrics.cash).toBe(10000); expect(result.metrics.netAsset).toBe(10000); expect(result.metrics.exposurePercent).toBe(0); expect(result.events).toEqual([]); expect(result.holdings).toEqual([]); expect(result.plans).toEqual([]);
});
it.each(['missing-data','failed'] as const)('blocks a locked strategy with %s preview state', async status => {
  const data=new Map<string,string>(); const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v)}}; const catalog=createCatalog(storage,serial); let db=await catalog.read(); const key=strategyKey(db.strategies[0]);
  db=await catalog.saveDraft({id:'blocked',submissionKey:'blocked',name:'blocked',step:4,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:[key],funds:{[key]:{capital:'10000',currency:'CNY',feePercent:'0',slippagePercent:'0',shareRule:'whole'}},partial:false},db.revision); db=await catalog.confirm('blocked',db.revision);
  const experiment=db.experiments[0]; experiment.combinations[0].strategy.previewStatus=status; const repo=createRunRepository(storage,experiment,serial); await expect(repo.get()).rejects.toThrow('不可运行'); await expect(repo.advance(0)).rejects.toThrow('不可运行');
});
it('validates versioned input and refuses replacement after advancing', async () => {
 const data=new Map<string,string>(); const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v)}}; const catalog=createCatalog(storage,serial); let db=await catalog.read(); const key=strategyKey(db.strategies[0]);
 db=await catalog.saveDraft({id:'ledger',submissionKey:'ledger',name:'ledger',step:4,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:[key],funds:{[key]:{capital:'10000',currency:'CNY',feePercent:'0.1',slippagePercent:'0',shareRule:'whole'}},partial:false},db.revision); db=await catalog.confirm('ledger',db.revision); const experiment=db.experiments[0], c=experiment.combinations[0];
 const input={inputVersion:1,experimentId:experiment.id,dataVersion:experiment.dataVersion,books:[{combinationId:c.id,configuration:{capital:c.capital,currency:c.currency,feePercent:c.feePercent,slippagePercent:c.slippagePercent,shareRule:c.shareRule,strategyId:c.strategy.id,strategyVersion:c.strategy.version},assets:[{id:'a',name:'甲',currency:'CNY'}],trades:[{id:'t',assetId:'a',day:'2024-06-17',side:'buy',quantity:10,price:100,fee:1}],quotes:[{assetId:'a',day:'2024-06-14',close:100},{assetId:'a',day:'2024-06-17',close:100}]}]}; const ik=`tradereview.strategy-workbench.v12.input.${experiment.id}`; storage.setItem(ik,JSON.stringify(input));
 const repo=createRunRepository(storage,experiment,serial); let run=await repo.get();run=await repo.advance(run.revision); expect(repo.project(run).combinations[0].metrics.cash).toBe(8999); expect((await createRunRepository(storage,experiment,serial).get()).market).toBe('2024-06-17');
 input.books[0].trades[0].fee=2;storage.setItem(ik,JSON.stringify(input));await expect(repo.get()).rejects.toThrow('实验数据'); input.books[0].trades[0].fee=1; input.books[0].quotes[1].close=101;storage.setItem(ik,JSON.stringify(input));await expect(repo.get()).rejects.toThrow('实验数据已变更');
});
it('persists a no-common comparison without inventing a result date', async () => {
 const data=new Map<string,string>();const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v)}};const catalog=createCatalog(storage,serial);let db=await catalog.read();const keys=db.strategies.map(strategyKey);
 db=await catalog.saveDraft({id:'none',submissionKey:'none',name:'none',step:4,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:keys,funds:Object.fromEntries(keys.map(k=>[k,{capital:'10000',currency:'CNY',feePercent:'0',slippagePercent:'0',shareRule:'whole'}])),partial:false},db.revision);db=await catalog.confirm('none',db.revision);const experiment=db.experiments[0];const repo=createRunRepository(storage,experiment,serial);let run=await repo.get();run=await repo.advance(run.revision);run=await repo.advance(run.revision);
 run.combinations[0].valuationThrough='2024-06-17';run.combinations[0].missingDays=['2024-06-18'];run.combinations[1].missingDays=['2024-06-14','2024-06-17'];storage.setItem(`tradereview.strategy-workbench.v12.run.${experiment.id}`,JSON.stringify(run));const range={kind:'no-common' as const,inspectionThrough:'2024-06-18',commonResult:null,selectedIds:run.combinations.map(c=>c.id),ranges:[{id:run.combinations[0].id,days:['2024-06-14','2024-06-17']},{id:run.combinations[1].id,days:['2024-06-18']}]};await expect(repo.markNoCommon({...range,selectedIds:[run.combinations[0].id]})).rejects.toThrow(); const before=structuredClone(run.combinations); run=await repo.selectResult('2024-06-17',run.revision,[run.combinations[0].id]); expect(run.combinations).toEqual(before); await expect(repo.selectResult('2024-06-17',run.revision,range.selectedIds)).rejects.toThrow(); run=await repo.markNoCommon(range);expect(run.result).toBe('2024-06-17');expect(run.market).toBe('2024-06-18');expect(run.seenSources.at(-1)?.comparisonRange).toEqual(range);expect((await repo.get()).seenSources.at(-1)?.comparisonRange).toEqual(range);
});
it('does not project ledger valuations beyond completed cutoffs or across missing valuation days', async () => {
 const data=new Map<string,string>(); const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v)}}; const catalog=createCatalog(storage,serial); let db=await catalog.read(); const key=strategyKey(db.strategies[0]);
 db=await catalog.saveDraft({id:'ledger-boundary',submissionKey:'ledger-boundary',name:'ledger',step:4,date:'2024-06-14',time:'15:00',timezone:'Asia/Shanghai',market:'A股',universe:'沪深300',duration:'1周',selected:[key],funds:{[key]:{capital:'10000',currency:'CNY',feePercent:'0',slippagePercent:'0',shareRule:'whole'}},partial:false},db.revision); db=await catalog.confirm('ledger-boundary',db.revision); const experiment=db.experiments[0], c=experiment.combinations[0];
 const input={inputVersion:1,experimentId:experiment.id,dataVersion:experiment.dataVersion,books:[{combinationId:c.id,configuration:{capital:c.capital,currency:c.currency,feePercent:c.feePercent,slippagePercent:c.slippagePercent,shareRule:c.shareRule,strategyId:c.strategy.id,strategyVersion:c.strategy.version},assets:[{id:'a',name:'甲',currency:'CNY'}],trades:[{id:'t',assetId:'a',day:'2024-06-17',side:'buy',quantity:10,price:100,fee:0}],quotes:[{assetId:'a',day:'2024-06-14',close:100},{assetId:'a',day:'2024-06-17',close:110},{assetId:'a',day:'2024-06-18',close:105}]}]}; storage.setItem(`tradereview.strategy-workbench.v12.input.${experiment.id}`,JSON.stringify(input));
 const repo=createRunRepository(storage,experiment,serial); let run=await repo.get(); run=await repo.advance(run.revision);
 expect(repo.project(run).combinations[0].metrics.netAsset).toBe(10100);
 run.combinations[0].valuationThrough='2024-06-14'; let item=repo.project(run).combinations[0]; expect(item.bars.at(-1)?.day).toBe('2024-06-14'); expect(item.metrics.netAsset).toBeNull(); expect(item.metrics.returnPercent).toBeNull(); expect(item.events).toEqual([]);
 run.combinations[0].valuationThrough='2024-06-17'; run.combinations[0].missingDays=['2024-06-17']; item=repo.project(run).combinations[0]; expect(item.bars.at(-1)?.value).toBeNull(); expect(item.metrics.netAsset).toBeNull(); expect(item.metrics.exposurePercent).toBeNull();
 const earlier=repo.project(run,'2024-06-14').combinations[0]; expect(earlier.metrics.netAsset).toBe(10000); expect(earlier.events).toEqual([]);
 run.combinations[0].missingDays=[]; run.combinations[0].executionThrough='2024-06-14'; item=repo.project(run).combinations[0]; expect(item.metrics.netAsset).toBeNull(); expect(item.bars.at(-1)?.day).toBe('2024-06-14'); expect(item.events).toEqual([]);
 run.combinations[0].executionThrough='2024-06-17'; expect(repo.project(run,'2024-06-18').combinations[0].bars.at(-1)?.day).toBe('2024-06-17');
 run=await repo.advance(run.revision); run.combinations[0].missingDays=['2024-06-17']; item=repo.project(run).combinations[0]; expect(item.metrics.netAsset).toBe(10050); expect(item.metrics.drawdownPercent).toBeNull(); expect(item.drawdownHistory.at(-1)?.value).toBeNull();
});
