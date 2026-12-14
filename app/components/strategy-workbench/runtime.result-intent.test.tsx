import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildMockLedger, revealedLedger } from '../../../scripts/strategy-mock-ledger.mjs';
import { dynamicJourney } from '../../lib/strategy-workbench/progressive-ledger-test-fixtures';
import { validateRevealedLedger, type ProgressiveLedgerSource } from '../../lib/strategy-workbench/revealed-ledger';

// Hold the response after the real repository commits, or reject before invoking it.
const control = vi.hoisted(() => ({ hold: false, noCommon: false, beforeCommit: false, failView: false, conflictView: 0, lookbackCalls: 0, release: null as null | (() => void), reject: null as null | ((e: Error) => void), chart: null as any }));
vi.mock('../../lib/strategy-workbench/run-repository', async importOriginal => {
 const actual = await importOriginal<typeof import('../../lib/strategy-workbench/run-repository')>();
 return { ...actual, createRunRepository: (...args: Parameters<typeof actual.createRunRepository>) => {
  const repo = actual.createRunRepository(...args);
  return { ...repo, project: (...p: Parameters<typeof repo.project>) => { const value=repo.project(...p); return control.noCommon ? {...value,intersection:null,combinations:value.combinations.map(c=>({...c,bars:c.bars.map(b=>({...b,value:null}))}))} : value; }, markNoCommon: (...p: Parameters<typeof repo.markNoCommon>) => {
   if (!control.noCommon || !control.hold) return repo.markNoCommon(...p);
   control.hold=false; return new Promise<Awaited<ReturnType<typeof repo.markNoCommon>>>((resolve,reject)=>{control.reject=reject; control.release=()=>{void repo.get().then(resolve,reject);};});
  }, lookback: (...p: Parameters<typeof repo.lookback>) => { control.lookbackCalls++; if (control.conflictView > 0) { control.conflictView--; return Promise.reject(Error('版本冲突，请重新读取')); } return control.failView ? Promise.reject(Error('新观察失败')) : repo.lookback(...p); }, selectResult: (...p: Parameters<typeof repo.selectResult>) => {
   if (!control.hold) return repo.selectResult(...p);
   control.hold = false;
   return new Promise<Awaited<ReturnType<typeof repo.selectResult>>>((resolve, reject) => {
    control.reject = reject;
    if (control.beforeCommit) { control.release = () => { void repo.selectResult(...p).then(resolve, reject); }; return; }
    void repo.selectResult(...p).then(value => { control.release = () => resolve(value); }, reject);
   });
  } };
 } };
});
vi.mock('./chart', () => ({ Chart: (props: any) => { control.chart = props; return <div data-testid="chart" />; } }));
import { RunWorkbench } from './run-workbench';
beforeEach(() => { let tail = Promise.resolve(); Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => { const next = tail.then(fn); tail = next.then(() => undefined, () => undefined); return next; } } }); });
afterEach(() => { cleanup(); localStorage.clear(); control.hold = false; control.noCommon = false; control.beforeCommit = false; control.failView = false; control.conflictView = 0; control.lookbackCalls = 0; control.release = null; control.reject = null; control.chart = null; });
async function setup() {
 const { experiment, t0 } = await dynamicJourney(); const snapshot = validateRevealedLedger(t0, experiment);
 const source: ProgressiveLedgerSource = { read: async () => snapshot, revealNext: async () => { throw Error('unexpected'); } };
 const saved = () => JSON.parse(localStorage.getItem(`tradereview.strategy-workbench.v12.run.${experiment.id}`)!);
 return { experiment, source, saved };
}
async function startHeld() { control.hold = true; fireEvent.click(screen.getByRole('button', {name: '查看结果 / 比较'})); await waitFor(() => expect(control.release).not.toBeNull()); }
async function finish(outcome: 'success' | 'failure') { await act(async () => { if (outcome === 'success') control.release!(); else control.reject!(Error('旧结果失败')); }); }

it('normally enters results, returns to observation and enters again', async () => {
 const s = await setup(); const stage = vi.fn(); const props = {experiment:s.experiment, ledgerSource:s.source, onCatalog:vi.fn(), onStageChange:stage}; const ui = render(<RunWorkbench {...props} />);
 await screen.findByTestId('chart'); expect(within(document.querySelector<HTMLElement>('.sw-status')!).getByText('未开始')).toBeInTheDocument(); fireEvent.click(screen.getByRole('button', {name: '查看结果 / 比较'}));
 await screen.findByRole('heading', {name: '阶段结果'}); expect(screen.getByText('未开始')).toBeInTheDocument(); expect(s.saved().result).toBe(s.experiment.t0); expect(s.saved().seenSources.some((x: any) => x.action === 'result')).toBe(true);
 fireEvent.click(screen.getByRole('button', {name: '回放观察'})); await screen.findByTestId('chart');
 fireEvent.click(screen.getByRole('button', {name: '返回结果'})); await screen.findByRole('heading', {name: '阶段结果'}); expect(stage.mock.calls.map(c => c[0])).toEqual(['result', 'observe', 'result']); ui.unmount(); render(<RunWorkbench {...props} initialStage="result" />); await screen.findByRole('heading', {name:'阶段结果'}); expect(s.saved().result).toBe(s.experiment.t0); expect(s.saved().seenSources.some((x: any) => x.action === 'result')).toBe(true);
});
it.each(['success', 'failure'] as const)('keeps an explicit same-day observation after old result %s', async outcome => {
 const s = await setup(); const stage = vi.fn(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} onStageChange={stage} />);
 await screen.findByTestId('chart'); control.beforeCommit = true; await startHeld();
 fireEvent.change(screen.getByLabelText('正在查看'), {target: {value: s.experiment.t0}}); await waitFor(() => expect(s.saved().viewRevision).toBeGreaterThan(0));
 await finish(outcome); expect(screen.getByTestId('chart')).toBeInTheDocument(); expect(stage).not.toHaveBeenCalledWith('result'); expect(screen.queryByText('旧结果失败')).not.toBeInTheDocument();
});
it.each(['success', 'failure'] as const)('does not publish old result %s after leave while parent remains mounted', async outcome => {
 const s = await setup(); const stage = vi.fn(), leave = vi.fn(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={leave} onStageChange={stage} />);
 await screen.findByTestId('chart'); await startHeld(); expect(s.saved().seenSources.some((x: any) => x.action === 'result')).toBe(true); fireEvent.click(screen.getByRole('button', {name:'实验列表'})); await finish(outcome); expect(s.saved().seenSources.some((x: any) => x.action === 'result')).toBe(true);
 expect(leave).toHaveBeenCalledTimes(1); expect(stage).not.toHaveBeenCalledWith('result'); expect(screen.queryByText('旧结果失败')).not.toBeInTheDocument(); expect(s.saved().result).toBe(s.experiment.t0);
});
it.each(['success', 'failure'] as const)('does not publish old result %s after source replacement', async outcome => {
 const s = await setup(); const oldStage = vi.fn(), newStage = vi.fn(); const props = {experiment:s.experiment, ledgerSource:s.source, onCatalog:vi.fn()};
 const ui = render(<RunWorkbench {...props} onStageChange={oldStage} />); await screen.findByTestId('chart'); await startHeld(); expect(s.saved().seenSources.some((x: any) => x.action === 'result')).toBe(true);
 ui.rerender(<RunWorkbench {...props} ledgerSource={{...s.source}} onStageChange={newStage} />); await screen.findByTestId('chart'); await finish(outcome); expect(s.saved().seenSources.some((x: any) => x.action === 'result')).toBe(true);
 expect(screen.getByTestId('chart')).toBeInTheDocument(); expect(oldStage).not.toHaveBeenCalled(); expect(newStage).not.toHaveBeenCalled(); expect(screen.queryByText('旧结果失败')).not.toBeInTheDocument(); expect(s.saved().result).toBe(s.experiment.t0);
});

it.each(['success', 'failure'] as const)('preserves a newer observation error after old result %s', async outcome => {
 const s = await setup(); const stage = vi.fn(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} onStageChange={stage} />);
 await screen.findByTestId('chart'); control.beforeCommit = true; await startHeld(); control.failView = true;
 fireEvent.change(screen.getByLabelText('正在查看'), {target:{value:s.experiment.t0}}); expect(await screen.findByText('新观察失败')).toBeInTheDocument();
 await finish(outcome); expect(screen.getByText('新观察失败')).toBeInTheDocument(); expect(screen.queryByText('旧结果失败')).not.toBeInTheDocument(); expect(stage).not.toHaveBeenCalledWith('result');
});
it.each(['success', 'failure'] as const)('keeps a different legal observed date after old result %s', async outcome => {
 const {experiment,t0,first} = await dynamicJourney(); let remote = validateRevealedLedger(t0,experiment);
 const source: ProgressiveLedgerSource = { read: async () => remote, revealNext: async (_e, request) => { remote = validateRevealedLedger({...first, reveals:[{...first.reveals[0],operationId:request.operationId,action:request.action}]},experiment,remote); return remote; } };
 const saved = () => JSON.parse(localStorage.getItem(`tradereview.strategy-workbench.v12.run.${experiment.id}`)!); const stage = vi.fn();
 render(<RunWorkbench experiment={experiment} ledgerSource={source} onCatalog={vi.fn()} onStageChange={stage} />); await screen.findByTestId('chart'); fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(() => expect(saved().market).toBe(first.marketThrough));
 control.beforeCommit = true; await startHeld(); fireEvent.change(screen.getByLabelText('正在查看'),{target:{value:experiment.t0}}); await waitFor(() => expect(saved().view).toBe(experiment.t0));
 await finish(outcome); expect(screen.getByTestId('chart')).toBeInTheDocument(); expect(screen.getByLabelText('正在查看')).toHaveValue(experiment.t0); expect(stage).not.toHaveBeenCalledWith('result'); expect(screen.queryByText('旧结果失败')).not.toBeInTheDocument();
});
it.each([[0,'success'],[0,'failure'],[1,'success'],[1,'failure']] as const)('keeps combination entry %i after old result %s', async (index, outcome) => {
 const s = await setup(); const stage = vi.fn(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} onStageChange={stage} />); await screen.findByTestId('chart'); control.beforeCommit = true; await startHeld();
 const choice = screen.getByRole('button',{name:new RegExp(s.experiment.combinations[index].strategy.name)}); fireEvent.click(choice); expect(choice).toHaveClass('sw-selected'); await finish(outcome);
 expect(screen.getByTestId('chart')).toBeInTheDocument(); expect(choice).toHaveClass('sw-selected'); expect(stage).not.toHaveBeenCalledWith('result'); expect(screen.queryByText('旧结果失败')).not.toBeInTheDocument();
});
it.each(['success', 'failure'] as const)('does not publish old result %s after experiment replacement', async outcome => {
 const s = await setup(); const journey = await dynamicJourney(); const next = {...journey.experiment,id:journey.experiment.id+'-replacement',name:'替换实验'}; const snapshot = structuredClone(journey.t0); snapshot.experimentId=next.id; snapshot.ledger.experimentId=next.id;
 const source: ProgressiveLedgerSource = {read:async()=>validateRevealedLedger(snapshot,next),revealNext:async()=>{throw Error('unexpected');}}; const oldStage=vi.fn(), newStage=vi.fn();
 const ui=render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} onStageChange={oldStage} />); await screen.findByTestId('chart'); await startHeld(); expect(s.saved().seenSources.some((x:any)=>x.action==='result')).toBe(true);
 ui.rerender(<RunWorkbench experiment={next} ledgerSource={source} onCatalog={vi.fn()} onStageChange={newStage} />); await screen.findByTestId('chart'); await finish(outcome); expect(s.saved().seenSources.some((x: any) => x.action === 'result')).toBe(true);
 expect(screen.getByTestId('chart')).toBeInTheDocument(); expect(oldStage).not.toHaveBeenCalled(); expect(newStage).not.toHaveBeenCalled(); expect(screen.queryByText('旧结果失败')).not.toBeInTheDocument(); expect(s.saved().result).toBe(s.experiment.t0); expect(s.saved().seenSources.some((x:any)=>x.action==='result')).toBe(true);
});


it('uses real lock ordering for queued result before a newer view and subsequent progress', async () => {
 const trace:string[]=[]; let tail=Promise.resolve(); let release!:()=>void; let acquired!:()=>void; let index=0;
 const held=new Promise<void>(resolve=>{release=resolve;}); const ready=new Promise<void>(resolve=>{acquired=resolve;});
 Object.defineProperty(navigator,'locks',{configurable:true,value:{request:(_:string,fn:()=>Promise<unknown>)=>{const n=++index; trace.push(`queued ${n}`); const p=tail.then(async()=>{trace.push(`start ${n}`);try{return await fn();}finally{trace.push(`end ${n}`);}});tail=p.then(()=>undefined,()=>undefined);return p;}}});
 const {experiment,t0,first}=await dynamicJourney(); let remote=validateRevealedLedger(t0,experiment); let calls=0;
 const source:ProgressiveLedgerSource={read:async()=>remote,revealNext:async (_e,request)=>{calls++; const day=calls===1?first.marketThrough:'2024-06-18'; const ledger=calls===1?first.ledger:revealedLedger(buildMockLedger(experiment),experiment,day); const reveals=[...remote.reveals,{revision:calls,day,action:request.action,operationId:request.operationId}]; remote=validateRevealedLedger({...first,marketThrough:day,revealRevision:calls,ledger,reveals},experiment,remote);return remote;}};
 const saved=()=>JSON.parse(localStorage.getItem(`tradereview.strategy-workbench.v12.run.${experiment.id}`)!); const stage=vi.fn(); const props={experiment,ledgerSource:source,onCatalog:vi.fn(),onStageChange:stage};
 const ui=render(<RunWorkbench {...props}/>); await screen.findByTestId('chart'); fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(()=>expect(saved().market).toBe(first.marketThrough));
 const blocker=navigator.locks.request('tradereview.strategy-workbench.v12.runs',async()=>{acquired();await held;}); await ready; const base=index;
 fireEvent.click(screen.getByRole('button',{name:'查看结果 / 比较'})); await waitFor(()=>expect(index).toBe(base+1));
 fireEvent.change(screen.getByLabelText('正在查看'),{target:{value:experiment.t0}}); await waitFor(()=>expect(index).toBe(base+2));
 await act(async()=>{release();await blocker;}); await waitFor(()=>expect(trace).toContain(`end ${base+2}`));
 const after={saved:saved(),alert:screen.queryByRole('alert')?.textContent,stage:stage.mock.calls,visible:control.chart?.visibleThrough};
 console.log('RESULT_LOCK_TRACE',JSON.stringify({trace,after,calls}));
 expect(after.saved.result).toBe(first.marketThrough); expect(after.saved.seenSources.some((x:any)=>x.action==='result')).toBe(true);
 await waitFor(()=>expect(saved().view).toBe(experiment.t0)); expect(screen.queryByRole('alert')).not.toBeInTheDocument(); expect(stage).not.toHaveBeenCalledWith('result');
 const next = screen.getByRole('button',{name:'下一交易日'}); expect(next).toBeDisabled(); expect(screen.getByRole('button',{name:'播放'})).toBeDisabled();
 fireEvent.click(next); fireEvent.click(screen.getByRole('button',{name:'播放'})); expect(calls).toBe(1); expect(saved().market).toBe(first.marketThrough);
 fireEvent.click(screen.getByRole('button',{name:'返回最新日期'})); await waitFor(()=>expect(saved().view).toBe(first.marketThrough)); await waitFor(()=>expect(screen.getByRole('button',{name:'下一交易日'})).toBeEnabled()); expect(calls).toBe(1); expect(saved().market).toBe(first.marketThrough);
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(()=>expect(saved().market).toBe('2024-06-18'));
 ui.unmount();render(<RunWorkbench {...props}/>);await screen.findByTestId('chart');expect(saved().market).toBe('2024-06-18');expect(saved().seenSources.some((x:any)=>x.action==='result')).toBe(true);
});

it.each(['success','failure'] as const)('preserves more-combination selection after old result %s', async outcome => {
 const {experiment}=await dynamicJourney(); experiment.combinations.push({...structuredClone(experiment.combinations[1]),id:'third',strategy:{...experiment.combinations[1].strategy,name:'第三策略'}});
 const ledger=buildMockLedger(experiment); const t0={datasetId:'dynamic-dataset',experimentId:experiment.id,dataVersion:experiment.dataVersion,revealRevision:0,marketThrough:experiment.t0,ledger:revealedLedger(ledger,experiment,experiment.t0),reveals:[]};
 const snapshot=validateRevealedLedger(t0,experiment); const source:ProgressiveLedgerSource={read:async()=>snapshot,revealNext:async()=>{throw Error('unexpected');}}; const stage=vi.fn();
 render(<RunWorkbench experiment={experiment} ledgerSource={source} onCatalog={vi.fn()} onStageChange={stage}/>);await screen.findByTestId('chart');control.beforeCommit=true;await startHeld();
 fireEvent.click(screen.getByRole('combobox',{name:'更多组合'}));fireEvent.click(screen.getByRole('option',{name:/第三策略/}));
 await finish(outcome); expect(screen.getByTestId('chart')).toBeInTheDocument();expect(screen.getByRole('combobox',{name:'更多组合'})).toHaveTextContent('第三策略');expect(stage).not.toHaveBeenCalledWith('result');expect(screen.queryByText('旧结果失败')).not.toBeInTheDocument();
});

it('keeps a new view when result has committed but its response is held, then advances and reopens', async () => {
 const {experiment,t0,first}=await dynamicJourney(); let remote=validateRevealedLedger(t0,experiment); let calls=0;
 const source:ProgressiveLedgerSource={read:async()=>remote,revealNext:async(_e,request)=>{calls++; const day=calls===1?first.marketThrough:'2024-06-18'; const ledger=calls===1?first.ledger:revealedLedger(buildMockLedger(experiment),experiment,day); remote=validateRevealedLedger({...first,marketThrough:day,revealRevision:calls,ledger,reveals:[...remote.reveals,{revision:calls,day,action:request.action,operationId:request.operationId}]},experiment,remote);return remote;}};
 const saved=()=>JSON.parse(localStorage.getItem(`tradereview.strategy-workbench.v12.run.${experiment.id}`)!);const stage=vi.fn();const props={experiment,ledgerSource:source,onCatalog:vi.fn(),onStageChange:stage};
 const ui=render(<RunWorkbench {...props}/>);await screen.findByTestId('chart');fireEvent.click(screen.getByRole('button',{name:'下一交易日'}));await waitFor(()=>expect(saved().market).toBe(first.marketThrough));
 await startHeld(); expect(saved().result).toBe(first.marketThrough);fireEvent.change(screen.getByLabelText('正在查看'),{target:{value:experiment.t0}});
 await act(async()=>{for(let i=0;i<30;i++) await Promise.resolve();});
 console.log('COMMITTED_RESPONSE_TRACE',JSON.stringify({view:saved().view,result:saved().result,revision:saved().revision,alert:screen.queryByRole('alert')?.textContent,calls}));
 await finish('success');await waitFor(()=>expect(saved().view).toBe(experiment.t0));expect(stage).not.toHaveBeenCalledWith('result');expect(screen.queryByRole('alert')).not.toBeInTheDocument();
 const next = screen.getByRole('button',{name:'下一交易日'}); expect(next).toBeDisabled(); expect(screen.getByRole('button',{name:'播放'})).toBeDisabled();
 fireEvent.click(next); fireEvent.click(screen.getByRole('button',{name:'播放'})); expect(calls).toBe(1); expect(saved().market).toBe(first.marketThrough);
 fireEvent.click(screen.getByRole('button',{name:'返回最新日期'})); await waitFor(()=>expect(saved().view).toBe(first.marketThrough)); await waitFor(()=>expect(screen.getByRole('button',{name:'下一交易日'})).toBeEnabled()); expect(calls).toBe(1); expect(saved().market).toBe(first.marketThrough);
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'}));await waitFor(()=>expect(saved().market).toBe('2024-06-18'));ui.unmount();render(<RunWorkbench {...props}/>);await screen.findByTestId('chart');expect(saved().market).toBe('2024-06-18');expect(saved().seenSources.some((x:any)=>x.action==='result')).toBe(true);
});


it('does not retry a view conflict if the overlapping result fails', async () => {
 const s=await setup();render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()}/>);await screen.findByTestId('chart');control.beforeCommit=true;await startHeld();control.conflictView=1;
 fireEvent.change(screen.getByLabelText('正在查看'),{target:{value:s.experiment.t0}});await waitFor(()=>expect(control.lookbackCalls).toBe(1));await finish('failure');
 expect(await screen.findByText('版本冲突，请重新读取')).toBeInTheDocument();expect(control.lookbackCalls).toBe(1);
});
it('does not retry more than once if a view conflicts again after its result commit', async () => {
 const s=await setup();render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()}/>);await screen.findByTestId('chart');await startHeld();control.conflictView=2;
 fireEvent.change(screen.getByLabelText('正在查看'),{target:{value:s.experiment.t0}});await waitFor(()=>expect(control.lookbackCalls).toBe(1));await finish('success');
 expect(await screen.findByText('版本冲突，请重新读取')).toBeInTheDocument();expect(control.lookbackCalls).toBe(2);expect(s.saved().result).toBe(s.experiment.t0);
});
it('does not replace a newer advance error when the result request fails', async () => {
 const s=await setup();render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()}/>);await screen.findByTestId('chart');control.beforeCommit=true;await startHeld();
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'}));const alert=await screen.findByRole('alert');const message=alert.textContent;console.log('NEWER_ADVANCE_ERROR',JSON.stringify(message));expect(message).toContain('推进失败，请重试。');await finish('failure');
 expect(screen.getByRole('alert')).toHaveTextContent(message!);expect(screen.queryByText('旧结果失败')).not.toBeInTheDocument();
});


it.each(['success','failure'] as const)('keeps a newer view after no-common result %s at the mocked contract boundary', async outcome => {
 const s=await setup();const stage=vi.fn();render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} onStageChange={stage}/>);await screen.findByTestId('chart');control.noCommon=true;await startHeld();
 fireEvent.change(screen.getByLabelText('正在查看'),{target:{value:s.experiment.t0}});await waitFor(()=>expect(s.saved().viewRevision).toBeGreaterThan(0));await finish(outcome);
 expect(screen.getByTestId('chart')).toBeInTheDocument();expect(stage).not.toHaveBeenCalledWith('result');expect(screen.queryByText('旧结果失败')).not.toBeInTheDocument();
});
it('still saves a chart range after failed result entry', async () => {
 const s=await setup();render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()}/>);await screen.findByTestId('chart');control.beforeCommit=true;await startHeld();await finish('failure');expect(screen.getByText('旧结果失败')).toBeInTheDocument();
 vi.useFakeTimers();try {act(()=>{control.chart.onPeriodRange('value:day',{from:2,to:8});vi.advanceTimersByTime(250);});}finally{vi.useRealTimers();}
 const prefs=JSON.parse(localStorage.getItem(`tradereview.strategy-workbench.v12.view.${s.experiment.id}`)!);expect(prefs.ranges[s.experiment.combinations[0].id]['value:day']).toEqual({from:2,to:8});
});

it('keeps paused progress when opening results and comparison after looking back', async () => {
 const {experiment,t0,first}=await dynamicJourney(); let remote=validateRevealedLedger(t0,experiment);
 const source:ProgressiveLedgerSource={read:async()=>remote,revealNext:async(_e,request)=>{remote=validateRevealedLedger({...first,reveals:[{revision:1,day:first.marketThrough,action:request.action,operationId:request.operationId}]},experiment,remote);return remote;}};
 render(<RunWorkbench experiment={experiment} ledgerSource={source} onCatalog={vi.fn()}/>); await screen.findByTestId('chart');
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await within(document.querySelector<HTMLElement>('.sw-status')!).findByText('运行已暂停');
 fireEvent.change(screen.getByLabelText('正在查看'),{target:{value:experiment.t0}}); await waitFor(()=>expect(screen.getByLabelText('正在查看')).toHaveValue(experiment.t0));
 fireEvent.click(screen.getByRole('button',{name:'查看结果 / 比较'})); await screen.findByRole('heading',{name:'阶段结果'});
 expect(screen.getByText('运行已暂停')).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'组合对比'})); expect(screen.getByText('运行已暂停')).toBeInTheDocument();
});
