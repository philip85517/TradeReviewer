import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dynamicJourney } from '../../lib/strategy-workbench/progressive-ledger-test-fixtures';
import { validateRevealedLedger, type ProgressiveLedgerSource } from '../../lib/strategy-workbench/revealed-ledger';
const chart = vi.hoisted(() => ({ props: null as any }));
vi.mock('./chart', () => ({ Chart: (props: any) => { chart.props = props; return <div data-testid="chart" />; } }));
import { RunWorkbench } from './run-workbench';
beforeEach(() => { let tail = Promise.resolve(); Object.defineProperty(navigator, 'locks', {configurable:true, value:{request: (_name:string, fn:() => Promise<unknown>) => {const result = tail.then(fn); tail = result.then(() => undefined, () => undefined); return result;}}}); });
afterEach(() => {cleanup(); localStorage.clear(); chart.props = null;});
async function setup() {
 const {experiment,t0} = await dynamicJourney(); const source: ProgressiveLedgerSource = {read:async () => validateRevealedLedger(t0,experiment), revealNext:async () => {throw Error('unexpected reveal');}};
 const viewKey = `tradereview.strategy-workbench.v12.view.${experiment.id}`; const runKey = `tradereview.strategy-workbench.v12.run.${experiment.id}`;
 const props = {experiment,ledgerSource:source,onCatalog:vi.fn(),onStageChange:vi.fn()}; return {experiment,t0,props,viewKey,runKey};
}
const sleep = () => new Promise(resolve => setTimeout(resolve, 320));
const range = {from:3,to:9};
it.each(['result','list'] as const)('does not persist pending or late chart ranges after %s', async destination => {
 const s = await setup(); render(<RunWorkbench {...s.props} />); await screen.findByTestId('chart');
 const key = s.experiment.combinations[0].id; const handler = chart.props.onPeriodRange; const beforeRun = JSON.parse(localStorage.getItem(s.runKey)!);
 await waitFor(() => expect(localStorage.getItem(s.viewKey)).not.toBeNull()); const beforePrefs = JSON.parse(localStorage.getItem(s.viewKey)!); localStorage.setItem('range-test-unrelated', 'keep'); vi.useFakeTimers();
 const started = performance.now(); act(() => {handler('value:day',range);});
 if (destination === 'list') {fireEvent.click(screen.getByRole('button',{name:'实验列表'})); expect(s.props.onCatalog).toHaveBeenCalled();}
 else {await act(async () => {fireEvent.click(screen.getByRole('button',{name:'查看结果 / 比较'})); for(let i=0;i<20;i++) await Promise.resolve();}); expect(s.props.onStageChange).toHaveBeenCalledWith('result');}
 console.log('STAGE_BEFORE_LATE', JSON.stringify({destination,elapsedMs:Math.round(performance.now()-started),saved:JSON.parse(localStorage.getItem(s.viewKey)!)}));
 act(() => {handler('value:week',{from:30,to:40}); vi.advanceTimersByTime(320);}); vi.useRealTimers();
 const saved = JSON.parse(localStorage.getItem(s.viewKey)!); const afterRun = JSON.parse(localStorage.getItem(s.runKey)!);
 console.log('RANGE_TRACE',JSON.stringify({destination,saved,afterRun:{view:afterRun.view,market:afterRun.market,combinations:afterRun.combinations,seenSources:afterRun.seenSources}}));
 expect(saved.ranges?.[key]?.['value:day']).toBeUndefined(); expect(saved.ranges?.[key]?.['value:week']).toBeUndefined();
 expect(saved.mode).toBe(beforePrefs.mode); expect(saved.period).toBe(beforePrefs.period); expect(saved.tab).toBe(beforePrefs.tab); expect(localStorage.getItem('range-test-unrelated')).toBe('keep'); expect(afterRun.view).toBe(beforeRun.view); expect(afterRun.market).toBe(beforeRun.market); expect(afterRun.combinations).toEqual(beforeRun.combinations); expect(afterRun.seenSources.filter((v: any) => v.action !== 'result')).toEqual(beforeRun.seenSources);
});
it('persists a normal range after 250 ms', async () => {
 const s = await setup(); render(<RunWorkbench {...s.props} />); await screen.findByTestId('chart'); const key=s.experiment.combinations[0].id;
 act(() => {chart.props.onPeriodRange('value:day',range);}); await act(async () => {await sleep();});
 expect(JSON.parse(localStorage.getItem(s.viewKey)!).ranges[key]['value:day']).toEqual(range);
});

it('ignores old chart handler after experiment replacement', async () => {
 const s = await setup(); const other = {...s.experiment,id:`${s.experiment.id}-other`}; const snapshot=structuredClone(s.t0); snapshot.experimentId=other.id; snapshot.ledger.experimentId=other.id;
 const source: ProgressiveLedgerSource = {read: async () => validateRevealedLedger(snapshot,other),revealNext:async () => {throw Error('unexpected');}};
 const ui=render(<RunWorkbench {...s.props} />); await screen.findByTestId('chart'); const old = chart.props.onPeriodRange;
 ui.rerender(<RunWorkbench {...s.props} experiment={other} ledgerSource={source} />); await screen.findByTestId('chart'); await act(async () => {old('value:day',range); await sleep();});
 const saved = JSON.parse(localStorage.getItem(s.viewKey) ?? '{}'); console.log('REPLACEMENT_TRACE',JSON.stringify(saved)); expect(saved.ranges?.[s.experiment.combinations[0].id]?.['value:day']).toBeUndefined();
});
it('does not indirectly persist pending range during result transition before timer', async () => {
 const s = await setup(); render(<RunWorkbench {...s.props} />); await screen.findByTestId('chart'); const key=s.experiment.combinations[0].id;
 vi.useFakeTimers();
 try {
  act(() => {chart.props.onPeriodRange('value:day', range);});
  await act(async () => {fireEvent.click(screen.getByRole('button',{name:'查看结果 / 比较'})); for(let i=0;i<20;i++) await Promise.resolve();});
  expect(s.props.onStageChange).toHaveBeenCalledWith('result'); const saved=JSON.parse(localStorage.getItem(s.viewKey)!);
  console.log('EFFECT_BEFORE_TIMER',JSON.stringify(saved)); expect(saved.ranges?.[key]?.['value:day']).toBeUndefined();
 } finally {vi.useRealTimers();}
});

it('commits a normal range at 250 ms and restores it on remount', async () => {
 const s = await setup(); const ui=render(<RunWorkbench {...s.props} />); await screen.findByTestId('chart'); const id=s.experiment.combinations[0].id; await waitFor(() => expect(localStorage.getItem(s.viewKey)).not.toBeNull());
 vi.useFakeTimers();
 try {
  act(() => chart.props.onPeriodRange('value:day',range));
  expect(JSON.parse(localStorage.getItem(s.viewKey)!).ranges[id]?.['value:day']).toBeUndefined();
  act(() => vi.advanceTimersByTime(249)); expect(JSON.parse(localStorage.getItem(s.viewKey)!).ranges[id]?.['value:day']).toBeUndefined();
  act(() => vi.advanceTimersByTime(1)); expect(JSON.parse(localStorage.getItem(s.viewKey)!).ranges[id]['value:day']).toEqual(range);
 } finally {vi.useRealTimers();}
 ui.unmount(); render(<RunWorkbench {...s.props} />); await screen.findByTestId('chart');
 expect(chart.props.initialRanges['value:day']).toEqual(range);
});

it('retains distinct ranges for combinations, modes and periods', async () => {
 const s=await setup(); render(<RunWorkbench {...s.props} />); await screen.findByTestId('chart');
 const ids=s.experiment.combinations.map(c=>c.id); const first={from:1,to:8}, second={from:2,to:7}, third={from:4,to:6};
 vi.useFakeTimers();
 try {
  act(() => {chart.props.onPeriodRange('value:day',first); vi.advanceTimersByTime(250);});
  fireEvent.change(screen.getByLabelText('图表周期'),{target:{value:'week'}});
  act(() => {chart.props.onPeriodRange('value:week',second); vi.advanceTimersByTime(250);});
  fireEvent.click(screen.getByRole('button',{name:'标的 K 线'}));
  act(() => {chart.props.onPeriodRange('candle:week',third); vi.advanceTimersByTime(250);});
  fireEvent.click(screen.getByRole('button',{name:new RegExp(s.experiment.combinations[1].strategy.name)}));
  act(() => {chart.props.onPeriodRange('candle:week',range); vi.advanceTimersByTime(250);});
  const saved=JSON.parse(localStorage.getItem(s.viewKey)!);
  expect(saved.ranges[ids[0]]).toMatchObject({'value:day':first,'value:week':second,'candle:week':third});
  expect(saved.ranges[ids[1]]['candle:week']).toEqual(range);
 } finally {vi.useRealTimers();}
});

it('continues to save ranges after result navigation fails', async () => {
 const s=await setup(); render(<RunWorkbench {...s.props} />); await screen.findByTestId('chart');
 const storageProto=localStorage; const original=storageProto.setItem; const spy=vi.spyOn(storageProto,'setItem').mockImplementation(function(this: Storage,k,v) {if(k===s.runKey) throw Error('result storage failure'); return original.call(this,k,v);});
 try {fireEvent.click(screen.getByRole('button',{name:'查看结果 / 比较'})); await screen.findByText(/result storage failure|结果读取失败/); expect(s.props.onStageChange).not.toHaveBeenCalledWith('result');} finally {spy.mockRestore();}
 vi.useFakeTimers(); try {act(() => {chart.props.onPeriodRange('value:day',range); vi.advanceTimersByTime(250);});} finally {vi.useRealTimers();}
 expect(JSON.parse(localStorage.getItem(s.viewKey)!).ranges[s.experiment.combinations[0].id]['value:day']).toEqual(range);
});

it.each(['corrupt','getItem','setItem'] as const)('handles %s preference storage failure in delayed save', async failure => {
 const s=await setup(); render(<RunWorkbench {...s.props} />); await screen.findByTestId('chart');
 await waitFor(() => expect(localStorage.getItem(s.viewKey)).not.toBeNull());
 if(failure==='corrupt') localStorage.setItem(s.viewKey,'{'); const before=localStorage.getItem(s.viewKey);
 const method=failure==='getItem'?'getItem':'setItem'; const storageProto=localStorage; const original=storageProto[method];
 const spy=failure==='corrupt'?null:vi.spyOn(storageProto,method).mockImplementation(function(this: Storage,...args: any[]) {if(args[0]===s.viewKey) throw Error('preference storage failure'); return (original as any).apply(this,args);});
 vi.useFakeTimers(); try {act(() => chart.props.onPeriodRange('value:day',range)); expect(() => act(() => vi.advanceTimersByTime(250))).not.toThrow();} finally {vi.useRealTimers(); spy?.mockRestore();}
 expect(localStorage.getItem(s.viewKey)).toBe(before); expect(screen.getByRole('alert')).toBeTruthy();
});

it('saves using the new chart handler after returning to observation', async () => {
 const s=await setup(); render(<RunWorkbench {...s.props} />); await screen.findByTestId('chart'); const old=chart.props.onPeriodRange;
 fireEvent.click(screen.getByRole('button',{name:'查看结果 / 比较'})); await screen.findByRole('button',{name:'回放观察'});
 fireEvent.click(screen.getByRole('button',{name:'回放观察'})); await waitFor(() => expect(s.props.onStageChange).toHaveBeenCalledWith('observe')); await screen.findByTestId('chart');
 vi.useFakeTimers(); try {act(() => {old('value:week',{from:10,to:20}); chart.props.onPeriodRange('value:day',range); vi.advanceTimersByTime(250);});} finally {vi.useRealTimers();}
 const saved=JSON.parse(localStorage.getItem(s.viewKey)!); const values=saved.ranges[s.experiment.combinations[0].id]; expect(values['value:day']).toEqual(range); expect(values['value:week']).toBeUndefined();
});

it('retains a committed range while discarding a later pending range on result', async () => {
 const s=await setup(); render(<RunWorkbench {...s.props} />); await screen.findByTestId('chart'); const id=s.experiment.combinations[0].id; await waitFor(() => expect(localStorage.getItem(s.viewKey)).not.toBeNull());
 vi.useFakeTimers(); try {
  act(() => {chart.props.onPeriodRange('value:day',range); vi.advanceTimersByTime(250); chart.props.onPeriodRange('value:day',{from:20,to:30});});
  await act(async () => {fireEvent.click(screen.getByRole('button',{name:'查看结果 / 比较'})); for(let i=0;i<20;i++) await Promise.resolve();});
  expect(s.props.onStageChange).toHaveBeenCalledWith('result'); act(() => vi.advanceTimersByTime(250));
  expect(JSON.parse(localStorage.getItem(s.viewKey)!).ranges[id]['value:day']).toEqual(range);
 } finally {vi.useRealTimers();}
});

async function setupRecovery() {
 const journey=await dynamicJourney(); const {experiment,t0,first}=journey;
 let remote=validateRevealedLedger(t0,experiment); let request: any; let reject!: (error:Error)=>void; let resolve!: (value:typeof remote)=>void;
 const revealNext=vi.fn((_experiment: typeof experiment,r: any)=>{request=r; return new Promise<typeof remote>((yes,no)=>{resolve=yes; reject=no;});});
 const source: ProgressiveLedgerSource={read:async()=>remote,revealNext};
 const success=()=>{remote=validateRevealedLedger({...first,reveals:[{...first.reveals[0],operationId:request.operationId,action:request.action}]},experiment,remote); resolve(remote);};
 const viewKey=`tradereview.strategy-workbench.v12.view.${experiment.id}`;
 return {experiment,source,revealNext,success,reject:(e:Error)=>reject(e),viewKey};
}
async function failAdvance(s: Awaited<ReturnType<typeof setupRecovery>>) {
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(()=>expect(s.revealNext).toHaveBeenCalledTimes(1)); await act(async()=>s.reject(Error('推进失败')));
 await screen.findByText('推进失败');
}
function failRange(key:string) {
 const original=localStorage.getItem(key)!; localStorage.setItem(key,'{');
 vi.useFakeTimers(); try {act(()=>{chart.props.onPeriodRange('value:day',range); vi.advanceTimersByTime(250);});} finally {vi.useRealTimers(); localStorage.setItem(key,original);}
}
it('keeps service error and range error independently, then clears only the recovered range', async () => {
 const s=await setupRecovery(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart'); await failAdvance(s); failRange(s.viewKey);
 expect(screen.getByText('推进失败')).toBeInTheDocument(); expect(screen.getByText(/图表范围保存失败/)).toBeInTheDocument();
 vi.useFakeTimers(); try {act(()=>{chart.props.onPeriodRange('value:day',range);vi.advanceTimersByTime(250);});} finally {vi.useRealTimers();}
 expect(screen.getByText('推进失败')).toBeInTheDocument(); expect(screen.queryByText(/图表范围保存失败/)).not.toBeInTheDocument();
 expect(JSON.parse(localStorage.getItem(s.viewKey)!).ranges[s.experiment.combinations[0].id]['value:day']).toEqual(range);
});
it('successful service reread does not clear an unresolved range error', async () => {
 const s=await setupRecovery(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart'); await failAdvance(s); failRange(s.viewKey);
 fireEvent.click(screen.getByRole('button',{name:'重新读取'})); await waitFor(()=>expect(s.revealNext).toHaveBeenCalledTimes(2)); await act(async()=>s.success());
 await waitFor(()=>expect(screen.queryByText('推进失败')).not.toBeInTheDocument()); expect(screen.getByText(/图表范围保存失败/)).toBeInTheDocument();
});
it('an old session cannot publish a range storage error', async () => {
 const s=await setup(); render(<RunWorkbench {...s.props} />); await screen.findByTestId('chart'); const old=chart.props.onPeriodRange;
 fireEvent.click(screen.getByRole('button',{name:'实验列表'})); const saved=localStorage.getItem(s.viewKey)!; localStorage.setItem(s.viewKey,'{');
 vi.useFakeTimers(); try {act(()=>{old('value:day',range);vi.advanceTimersByTime(250);});} finally {vi.useRealTimers();localStorage.setItem(s.viewKey,saved);}
 expect(screen.queryByText(/图表范围保存失败/)).not.toBeInTheDocument();
});

it('keeps an earlier range error when a newer advance error arrives', async () => {
 const s=await setupRecovery(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart'); failRange(s.viewKey); await failAdvance(s);
 expect(screen.getByText(/图表范围保存失败/)).toBeInTheDocument(); expect(screen.getByText('推进失败')).toBeInTheDocument();
 vi.useFakeTimers(); try {act(()=>{chart.props.onPeriodRange('value:day',range);vi.advanceTimersByTime(250);});} finally {vi.useRealTimers();}
 expect(screen.queryByText(/图表范围保存失败/)).not.toBeInTheDocument(); expect(screen.getByText('推进失败')).toBeInTheDocument();
});

it('keeps a newer failed reread error when range saving fails', async () => {
 const s=await setupRecovery(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart'); await failAdvance(s);
 fireEvent.click(screen.getByRole('button',{name:'重新读取'})); await waitFor(()=>expect(s.revealNext).toHaveBeenCalledTimes(2)); await act(async()=>s.reject(Error('读取失败')));
 const service=screen.getByRole('alert').textContent; expect(service).toContain('推进结果尚未确定'); failRange(s.viewKey);
 expect(screen.getAllByRole('alert').some(alert=>alert.textContent===service)).toBe(true); expect(screen.getByText(/图表范围保存失败/)).toBeInTheDocument();
});


it('saves and restores an observation range under React StrictMode while invalidating an unmounted handler', async () => {
 const s=await setup(); const ui=render(<StrictMode><RunWorkbench {...s.props} /></StrictMode>); await screen.findByTestId('chart'); await waitFor(()=>expect(localStorage.getItem(s.viewKey)).not.toBeNull());
 const old=chart.props.onPeriodRange; const id=s.experiment.combinations[0].id;
 vi.useFakeTimers(); try {act(()=>{old('value:day',range);vi.advanceTimersByTime(250);});} finally {vi.useRealTimers();}
 expect(JSON.parse(localStorage.getItem(s.viewKey)!).ranges[id]?.['value:day']).toEqual(range);
 ui.unmount(); vi.useFakeTimers(); try {act(()=>{old('value:week',{from:10,to:20});vi.advanceTimersByTime(250);});} finally {vi.useRealTimers();}
 expect(JSON.parse(localStorage.getItem(s.viewKey)!).ranges[id]?.['value:week']).toBeUndefined();
 render(<StrictMode><RunWorkbench {...s.props} /></StrictMode>); await screen.findByTestId('chart'); expect(chart.props.initialRanges['value:day']).toEqual(range);
});
it('does not enable observation callbacks for an initial result under StrictMode', async () => {
 const s=await setup(); const ui=render(<StrictMode><RunWorkbench {...s.props} /></StrictMode>); await screen.findByTestId('chart'); const old=chart.props.onPeriodRange; ui.unmount();
 render(<StrictMode><RunWorkbench {...s.props} initialStage="result" /></StrictMode>); await screen.findByRole('button',{name:'回放观察'}); const before=localStorage.getItem(s.viewKey);
 vi.useFakeTimers(); try {act(()=>{old('value:day',range);vi.advanceTimersByTime(250);});} finally {vi.useRealTimers();}
 expect(localStorage.getItem(s.viewKey)).toBe(before);
 fireEvent.click(screen.getByRole('button',{name:'回放观察'})); await waitFor(()=>expect(s.props.onStageChange).toHaveBeenCalledWith('observe')); await screen.findByTestId('chart');
 vi.useFakeTimers(); try {act(()=>{chart.props.onPeriodRange('value:day',range);vi.advanceTimersByTime(250);});} finally {vi.useRealTimers();}
 expect(JSON.parse(localStorage.getItem(s.viewKey)!).ranges[s.experiment.combinations[0].id]['value:day']).toEqual(range);
});
