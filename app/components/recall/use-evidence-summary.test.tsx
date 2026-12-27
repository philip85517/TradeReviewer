import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useEvidenceSummary } from './use-evidence-summary';
it('reports unavailable without a publication member', () => {
 const client={getRecallEvidence:vi.fn(),retryRecallEvidence:vi.fn()};
 const {result}=renderHook(() => useEvidenceSummary(undefined,undefined,client,()=>{}));
 expect(result.current.status).toBe('unavailable');
 expect(client.getRecallEvidence).not.toHaveBeenCalled();
});

it('drops an old response when a new publication selects the same episode id', async () => {
 const {act, waitFor}=await import('@testing-library/react');
 const {buildTradeEpisodes}=await import('../../lib/trades/episodes');
 const {createScopedRecallEvidencePublication}=await import('../../lib/recall/evidence-publication');
 const fill=(fee:string): import('../../lib/trades/types').TradeExecution=>({id:'x',accountId:'a',accountLabel:'A',instrument:{id:'raw',symbol:'A',market:'US',name:'A',currency:'USD'},side:'buy',executedAt:'2025-01-01T00:00:00Z',quantity:'1',price:'2',fee,source:{platform:'fixture',row:1}});
 const a=fill('0'), b=fill('1'), ea=buildTradeEpisodes([a])[0], eb=buildTradeEpisodes([b])[0];
 const token={account:'a',instrument:'raw',instance:'i',rule:'r',version:1};
 const pa=createScopedRecallEvidencePublication({effectiveExecutions:[a],evidenceEpisodes:[ea],tokens:[token]});
 const pb=createScopedRecallEvidencePublication({effectiveExecutions:[b],evidenceEpisodes:[eb],tokens:[{...token,version:2}]});
 let resolve!: (value: import('../../lib/recall/evidence-contracts').RecallEvidenceSummary)=>void;
 const pending=new Promise<import('../../lib/recall/evidence-contracts').RecallEvidenceSummary>(r=>resolve=r);
 const client={getRecallEvidence:vi.fn().mockReturnValueOnce(pending).mockResolvedValue({status:'ready',token:{...token,version:2},episodeId:eb.id,digest:'new',executionCount:1}),retryRecallEvidence:vi.fn()};
 const {result,rerender}=renderHook(({pub,ep})=>useEvidenceSummary(pub,ep,client,()=>{}),{initialProps:{pub:pa,ep:ea}});
 rerender({pub:pb,ep:eb});
 await waitFor(()=>expect(result.current.status).toBe('ready'));
 await act(async()=>resolve({status:'ready',token,episodeId:ea.id,digest:'old',executionCount:1}));
 expect(result.current).toMatchObject({status:'ready',digest:'new'});
});

it('times out preparation and retries via POST then GET', async () => {
 const {act}=await import('@testing-library/react');
 const {buildTradeEpisodes}=await import('../../lib/trades/episodes');
 const {createScopedRecallEvidencePublication}=await import('../../lib/recall/evidence-publication');
 const fill:import('../../lib/trades/types').TradeExecution={id:'x',accountId:'a',accountLabel:'A',instrument:{id:'raw',symbol:'A',market:'US',name:'A',currency:'USD'},side:'buy',executedAt:'2025-01-01T00:00:00Z',quantity:'1',price:'2',fee:'0',source:{platform:'fixture',row:1}};
 const episode=buildTradeEpisodes([fill])[0], token={account:'a',instrument:'raw',instance:'i',rule:'r',version:1};
 const pub=createScopedRecallEvidencePublication({effectiveExecutions:[fill],evidenceEpisodes:[episode],tokens:[token]});
 const client={getRecallEvidence:vi.fn().mockResolvedValue({status:'updating',reason:'preparing',token}),retryRecallEvidence:vi.fn().mockResolvedValue({retried:true})};
 vi.useFakeTimers();
 try {
  const {result,unmount}=renderHook(()=>useEvidenceSummary(pub,episode,client,()=>{}));
  await act(async()=>{await vi.advanceTimersByTimeAsync(10250);});
  expect(result.current).toMatchObject({status:'failed',reason:'background-not-ready'});
  client.getRecallEvidence.mockResolvedValue({status:'ready',token,episodeId:episode.id,digest:'ok',executionCount:1});
  await act(async()=>{result.current.retry();});
  expect(client.retryRecallEvidence).toHaveBeenCalledOnce();
  expect(result.current).toMatchObject({status:'ready',digest:'ok'});
  unmount(); expect(vi.getTimerCount()).toBe(0);
 } finally {vi.useRealTimers();}
});

it('reloads stale facts once and reports callback failures', async () => {
 const {waitFor}=await import('@testing-library/react');
 const {buildTradeEpisodes}=await import('../../lib/trades/episodes');
 const {createScopedRecallEvidencePublication}=await import('../../lib/recall/evidence-publication');
 const fill:import('../../lib/trades/types').TradeExecution={id:'x',accountId:'a',accountLabel:'A',instrument:{id:'raw',symbol:'A',market:'US',name:'A',currency:'USD'},side:'buy',executedAt:'2025-01-01T00:00:00Z',quantity:'1',price:'2',fee:'0',source:{platform:'fixture',row:1}};
 const episode=buildTradeEpisodes([fill])[0], token={account:'a',instrument:'raw',instance:'i',rule:'r',version:1};
 const pub=createScopedRecallEvidencePublication({effectiveExecutions:[fill],evidenceEpisodes:[episode],tokens:[token]});
 const client={getRecallEvidence:vi.fn().mockResolvedValue({status:'updating',reason:'stale-facts',token:{...token,version:2}}),retryRecallEvidence:vi.fn()};
 const reload=vi.fn().mockRejectedValue(new Error('reload failed'));
 const {result,rerender}=renderHook(source=>useEvidenceSummary(source,episode,client,reload),{initialProps:pub});
 await waitFor(()=>expect(result.current).toMatchObject({status:'failed',reason:'Error: reload failed'}));
 expect(reload).toHaveBeenCalledOnce(); expect(client.getRecallEvidence).toHaveBeenCalledOnce();
 rerender(createScopedRecallEvidencePublication({effectiveExecutions:[fill],evidenceEpisodes:[episode],tokens:[token]}));
 await waitFor(()=>expect(result.current).toMatchObject({status:'failed',reason:'stale-facts'}));
 expect(reload).toHaveBeenCalledOnce();
});

it('ignores a pending response after revocation and unmount even if abort is ignored', async () => {
 const {act}=await import('@testing-library/react');
 const {buildTradeEpisodes}=await import('../../lib/trades/episodes');
 const {createScopedRecallEvidencePublication}=await import('../../lib/recall/evidence-publication');
 const fill:import('../../lib/trades/types').TradeExecution={id:'x',accountId:'a',accountLabel:'A',instrument:{id:'raw',symbol:'A',market:'US',name:'A',currency:'USD'},side:'buy',executedAt:'2025-01-01T00:00:00Z',quantity:'1',price:'2',fee:'0',source:{platform:'fixture',row:1}};
 const episode=buildTradeEpisodes([fill])[0],token={account:'a',instrument:'raw',instance:'i',rule:'r',version:1};
 const pub=createScopedRecallEvidencePublication({effectiveExecutions:[fill],evidenceEpisodes:[episode],tokens:[token]});
 let resolve!: (value:import('../../lib/recall/evidence-contracts').RecallEvidenceSummary)=>void;
 const pending=new Promise<import('../../lib/recall/evidence-contracts').RecallEvidenceSummary>(r=>resolve=r);
 const client={getRecallEvidence:vi.fn().mockReturnValue(pending),retryRecallEvidence:vi.fn()};
 const {result,rerender,unmount}=renderHook(()=>useEvidenceSummary(pub,episode,client,()=>{}));
 pub.revoke(); rerender(); expect(result.current.status).toBe('unavailable');
 unmount(); await act(async()=>resolve({status:'ready',token,episodeId:episode.id,digest:'old',executionCount:1}));
 expect(result.current.status).toBe('unavailable');
});

it('guards stale responses during a new render before old passive cleanup and guards late manual reload rejection', async () => {
 const React=await import('react'); const {act,render,waitFor}=await import('@testing-library/react');
 const {buildTradeEpisodes}=await import('../../lib/trades/episodes'); const {createScopedRecallEvidencePublication}=await import('../../lib/recall/evidence-publication');
 const fill=(fee:string):import('../../lib/trades/types').TradeExecution=>({id:'x',accountId:'a',accountLabel:'A',instrument:{id:'raw',symbol:'A',market:'US',name:'A',currency:'USD'},side:'buy',executedAt:'2025-01-01T00:00:00Z',quantity:'1',price:'2',fee,source:{platform:'fixture',row:1}});
 const a=fill('0'),b=fill('1'),ea=buildTradeEpisodes([a])[0],eb=buildTradeEpisodes([b])[0];
 const token={account:'a',instrument:'raw',instance:'i',rule:'r',version:1};
 const pa=createScopedRecallEvidencePublication({effectiveExecutions:[a],evidenceEpisodes:[ea],tokens:[token]}); const pb=createScopedRecallEvidencePublication({effectiveExecutions:[b],evidenceEpisodes:[eb],tokens:[{...token,version:2}]});
 let resolveOld!:(v:import('../../lib/recall/evidence-contracts').RecallEvidenceSummary)=>void; let rejectReload!:(e:Error)=>void;
 const old=new Promise<import('../../lib/recall/evidence-contracts').RecallEvidenceSummary>(r=>resolveOld=r); const reloadPromise=new Promise<void>((_,r)=>rejectReload=r);
 const reloadA=vi.fn(()=>reloadPromise),reloadB=vi.fn();
 const client={getRecallEvidence:vi.fn().mockResolvedValue({status:'ready',token:{...token,version:2},episodeId:eb.id,digest:'new',executionCount:1}),retryRecallEvidence:vi.fn()};
 let latest!:ReturnType<typeof useEvidenceSummary>; let oldSignal:AbortSignal|undefined; let resolveInLayout=false;
 client.getRecallEvidence.mockImplementationOnce((_scope,_id,_token,signal)=>{oldSignal=signal;return old;});
 function View({next}:{next:boolean}) {latest=useEvidenceSummary(next?pb:pa,next?eb:ea,client,next?reloadB:reloadA); React.useLayoutEffect(()=>{if(next && resolveInLayout){expect(oldSignal?.aborted).toBe(false);resolveOld({status:'updating',reason:'stale-facts',token});}},[next]);return <div>{latest.status}</div>;}
 const view=render(<View next={false}/>);
 await act(async()=>{latest.reload();await Promise.resolve();}); expect(reloadA).toHaveBeenCalledOnce();
 resolveInLayout=true; view.rerender(<View next={true}/>);
 await waitFor(()=>expect(latest).toMatchObject({status:'ready',digest:'new'}));
 await act(async()=>{rejectReload(new Error('late'));await Promise.resolve();});
 expect(latest).toMatchObject({status:'ready',digest:'new'});expect(reloadB).not.toHaveBeenCalled();
 let rejectAfterUnmount!:(e:Error)=>void;
 const later=new Promise<void>((_,reject)=>{rejectAfterUnmount=reject;});
 reloadB.mockImplementation(()=>later);
 await act(async()=>{latest.reload();await Promise.resolve();});
 view.unmount(); await act(async()=>{rejectAfterUnmount(new Error('unmounted'));await Promise.resolve();});
});
