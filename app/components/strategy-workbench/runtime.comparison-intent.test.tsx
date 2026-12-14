import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dynamicJourney } from '../../lib/strategy-workbench/progressive-ledger-test-fixtures';
import { validateRevealedLedger, type ProgressiveLedgerSource } from '../../lib/strategy-workbench/revealed-ledger';
import { buildMockLedger, revealedLedger } from '../../../scripts/strategy-mock-ledger.mjs';

const control = vi.hoisted(() => ({ modes: [] as ('before' | 'after')[], calls: [] as string[], failView: false, lookbacks: 0, conflictSecond: false, holdLookback: false, releaseLookback: null as null | (() => void), pending: [] as {source: string, resolve: () => void, reject: (e: Error) => void, committed: boolean}[] }));
vi.mock('../../lib/strategy-workbench/run-repository', async importOriginal => {
  const actual = await importOriginal<typeof import('../../lib/strategy-workbench/run-repository')>();
  return { ...actual, createRunRepository: (...args: Parameters<typeof actual.createRunRepository>) => {
    const repo = actual.createRunRepository(...args);
    return { ...repo, lookback: (...p: Parameters<typeof repo.lookback>) => { control.lookbacks++; if (control.failView) return Promise.reject(Error('新观察失败')); if (control.conflictSecond && control.lookbacks === 2) return Promise.reject(Error('版本冲突，请重新读取')); if (control.holdLookback) return repo.lookback(...p).then(value => new Promise<typeof value>(resolve => { control.releaseLookback = () => resolve(value); })); return repo.lookback(...p); }, markSeen: (...p: Parameters<typeof repo.markSeen>) => {
      control.calls.push(p[1]); const mode = control.modes.shift();
      if (!mode) return repo.markSeen(...p);
      return new Promise<Awaited<ReturnType<typeof repo.markSeen>>>((resolve, reject) => {
        if (mode === 'before') { control.pending.push({ source:p[1], committed:false, resolve: () => { void repo.markSeen(...p).then(resolve, reject); }, reject }); return; }
        void repo.markSeen(...p).then(run => { control.pending.push({ source:p[1], committed:true, resolve: () => resolve(run), reject }); }, reject);
      });
    } };
  } };
});
vi.mock('./chart', () => ({ Chart: () => <div data-testid="chart" /> }));
import { RunWorkbench } from './run-workbench';
beforeEach(() => { let tail = Promise.resolve(); Object.defineProperty(navigator, 'locks', { configurable:true, value:{ request:(_:string, fn:()=>Promise<unknown>) => { const p=tail.then(fn); tail=p.then(()=>undefined,()=>undefined); return p; } } }); });
afterEach(() => { cleanup(); localStorage.clear(); control.modes.length=0; control.calls.length=0; control.pending.length=0; control.failView=false; control.lookbacks=0; control.conflictSecond=false; control.holdLookback=false; control.releaseLookback=null; });
async function setup() {
  const {experiment,t0,first}=await dynamicJourney(); let remote=validateRevealedLedger(t0,experiment); let advances=0;
  const source: ProgressiveLedgerSource = {read:async()=>remote, revealNext:async(_e,request)=>{ advances++; const day=advances===1?first.marketThrough:'2024-06-18'; const ledger=advances===1?first.ledger:revealedLedger(buildMockLedger(experiment),experiment,day); remote=validateRevealedLedger({...first,marketThrough:day,revealRevision:advances,ledger,reveals:[...remote.reveals,{revision:advances,day,action:request.action,operationId:request.operationId}]},experiment,remote); return remote; }};
  const saved=()=>JSON.parse(localStorage.getItem(`tradereview.strategy-workbench.v12.run.${experiment.id}`)!);
  const props={experiment,ledgerSource:source,onCatalog:vi.fn(),onSectionChange:vi.fn()}; const mounted=render(<RunWorkbench {...props}/>);
  await screen.findByTestId('chart'); fireEvent.click(screen.getByRole('button',{name:'查看结果 / 比较'})); await screen.findByRole('heading',{name:'阶段结果'});
  return {experiment,source,saved,props,mounted};
}
async function compare(mode?:'before'|'after') { if(mode) control.modes.push(mode); fireEvent.click(screen.getByRole('button',{name:'组合对比'})); if(mode) await waitFor(()=>expect(control.pending.length).toBeGreaterThan(0)); }
async function rejectAt(i:number, message='旧比较失败') { await act(async()=>control.pending[i].reject(Error(message))); }
async function resolveAt(i:number) { await act(async()=>control.pending[i].resolve()); }

it('normally records compare source once and keeps it on real storage reopen', async()=>{
 const s=await setup(); await compare(); await waitFor(()=>expect(s.saved().seenSources.some((x:any)=>x.action==='compare')).toBe(true));
 const count=control.calls.length; fireEvent.click(screen.getAllByRole('checkbox',{name:/^高亮/})[0]); expect(control.calls).toHaveLength(count);
 s.mounted.unmount(); render(<RunWorkbench {...s.props} initialStage="result"/>); await screen.findByRole('heading',{name:'组合对比'}); expect(s.saved().seenSources.some((x:any)=>x.action==='compare')).toBe(true);
});
it('does not display a precommit A failure after switching to result',async()=>{
 await setup(); await compare('before'); fireEvent.click(screen.getByRole('button',{name:'阶段结果'})); await rejectAt(0);
 expect(screen.queryByText('旧比较失败')).not.toBeInTheDocument(); expect(screen.getByRole('heading',{name:'阶段结果'})).toBeInTheDocument();
});
it('does not let old A failure clear new A ownership after A → B → A',async()=>{
 await setup(); await compare('before'); const checkbox=screen.getAllByRole('checkbox',{name:/^选择比较/})[1];
 fireEvent.click(checkbox); await waitFor(()=>expect(control.calls.length).toBe(2));
 control.modes.push('before'); fireEvent.click(checkbox); await waitFor(()=>expect(control.pending.length).toBe(2));
 expect(control.pending[0].source).toBe(control.pending[1].source); await rejectAt(0); await resolveAt(1);
 const count=control.calls.length; fireEvent.click(screen.getAllByRole('checkbox',{name:/^高亮/})[0]); expect(control.calls).toHaveLength(count);
 expect(screen.queryByText('旧比较失败')).not.toBeInTheDocument();
});
it('retains committed seen and allows observation plus next advance when response is delayed',async()=>{
 const s=await setup(); await compare('after'); expect(s.saved().seenSources.some((x:any)=>x.action==='compare')).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'回放观察'}));
 await waitFor(()=>expect(control.lookbacks).toBe(1));
 console.log('COMPARISON_COMMIT_TRACE',JSON.stringify({pending:control.pending[0].committed,revision:s.saved().revision,alert:screen.queryByRole('alert')?.textContent,stage:screen.queryByRole('heading',{name:'组合对比'})?'compare':'other'}));
 await resolveAt(0); await waitFor(()=>expect(screen.getByTestId('chart')).toBeInTheDocument());
 expect(screen.queryByText('版本冲突，请重新读取')).not.toBeInTheDocument(); fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(()=>expect(s.saved().market).toBe('2024-06-17'));
 s.mounted.unmount(); render(<RunWorkbench {...s.props}/>); await screen.findByTestId('chart'); expect(s.saved().seenSources.some((x:any)=>x.action==='compare')).toBe(true);
});
it('coordinates real queued compare commit before newer observation and subsequent progress',async()=>{
 const s=await setup(); let tail=Promise.resolve(); const trace:string[]=[]; let n=0; let release!:()=>void; let acquired!:()=>void;
 const hold=new Promise<void>(r=>{release=r;}); const ready=new Promise<void>(r=>{acquired=r;});
 Object.defineProperty(navigator,'locks',{configurable:true,value:{request:(_:string,fn:()=>Promise<unknown>)=>{
   const id=++n; trace.push(`queue ${id}`); const p=tail.then(async()=>{trace.push(`start ${id}`); try{return await fn();}finally{trace.push(`end ${id}`);}}); tail=p.then(()=>undefined,()=>undefined); return p;
 }}});
 const blocker=navigator.locks.request('tradereview.strategy-workbench.v12.runs',async()=>{acquired();await hold;}); await ready;
 await compare(); await waitFor(()=>expect(trace).toContain('queue 2'));
 fireEvent.click(screen.getByRole('button',{name:'回放观察'})); await waitFor(()=>expect(trace).toContain('queue 3'));
 await act(async()=>{release();await blocker;}); await waitFor(()=>expect(trace).toContain('end 3'));
 console.log('COMPARISON_QUEUE_TRACE',JSON.stringify({trace,revision:s.saved().revision,seen:s.saved().seenSources.filter((x:any)=>x.action==='compare').length,alert:screen.queryByRole('alert')?.textContent}));
 await waitFor(()=>expect(screen.getByTestId('chart')).toBeInTheDocument());
 expect(screen.queryByRole('alert')).not.toBeInTheDocument(); fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(()=>expect(s.saved().market).toBe('2024-06-17'));
 s.mounted.unmount();render(<RunWorkbench {...s.props}/>);await screen.findByTestId('chart');expect(s.saved().seenSources.some((x:any)=>x.action==='compare')).toBe(true);
});
async function queueTwoComparisons(s:Awaited<ReturnType<typeof setup>>, external:boolean) {
 let tail=Promise.resolve(); const trace:string[]=[]; let n=0; let release!:()=>void; let acquired!:()=>void;
 const hold=new Promise<void>(r=>{release=r;}); const ready=new Promise<void>(r=>{acquired=r;});
 Object.defineProperty(navigator,'locks',{configurable:true,value:{request:(_:string,fn:()=>Promise<unknown>)=>{
   const id=++n; trace.push(`queue ${id}`); const p=tail.then(async()=>{trace.push(`start ${id}`);try{return await fn();}finally{trace.push(`end ${id}`);}}); tail=p.then(()=>undefined,()=>undefined);return p;
 }}});
 const blocker=navigator.locks.request('tradereview.strategy-workbench.v12.runs',async()=>{acquired();await hold;}); await ready;
 await compare(); await waitFor(()=>expect(trace).toContain('queue 2'));
 let foreign:Promise<unknown>|undefined;
 if (external) {
   const real=await vi.importActual<typeof import('../../lib/strategy-workbench/run-repository')>('../../lib/strategy-workbench/run-repository');
   const repo=real.createRunRepository(localStorage,s.experiment,undefined,{ledgerSource:s.source});
   foreign=repo.markSeen('compare','external-writer',s.experiment.t0,s.saved().revision); await waitFor(()=>expect(trace).toContain('queue 3'));
 }
 fireEvent.click(screen.getAllByRole('checkbox',{name:/^选择比较/})[1]);
 const lastMark=external?4:3; await waitFor(()=>expect(trace).toContain(`queue ${lastMark}`));
 fireEvent.click(screen.getByRole('button',{name:'回放观察'})); await waitFor(()=>expect(trace).toContain(`queue ${lastMark+1}`));
 await act(async()=>{release();await blocker;await foreign;}); await waitFor(()=>expect(trace).toContain(`end ${lastMark+1}`));
 console.log('MULTI_COMPARISON_TRACE',JSON.stringify({external,trace,revision:s.saved().revision,seen:s.saved().seenSources.filter((x:any)=>x.action==='compare').map((x:any)=>x.sourceId),lookbacks:control.lookbacks,alert:screen.queryByRole('alert')?.textContent}));
}
it('continues after two overlapping own compare commits with contiguous revisions',async()=>{
 const s=await setup(); await queueTwoComparisons(s,false);
 await waitFor(()=>expect(screen.getByTestId('chart')).toBeInTheDocument()); expect(screen.queryByRole('alert')).not.toBeInTheDocument();
 expect(control.lookbacks).toBe(2); expect(s.saved().seenSources.filter((x:any)=>x.action==='compare')).toHaveLength(2);
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(()=>expect(s.saved().market).toBe('2024-06-17'));
 s.mounted.unmount();render(<RunWorkbench {...s.props}/>);await screen.findByTestId('chart');expect(s.saved().seenSources.filter((x:any)=>x.action==='compare')).toHaveLength(2);
});
it('coordinates two committed comparisons whose responses arrive in reverse order',async()=>{
 const s=await setup(); await compare('after'); control.modes.push('after');
 fireEvent.click(screen.getAllByRole('checkbox',{name:/^选择比较/})[1]); await waitFor(()=>expect(control.pending).toHaveLength(2));
 expect(control.pending.every(p=>p.committed)).toBe(true); expect(s.saved().seenSources.filter((x:any)=>x.action==='compare')).toHaveLength(2);
 fireEvent.click(screen.getByRole('button',{name:'回放观察'})); await waitFor(()=>expect(control.lookbacks).toBe(1));
 await resolveAt(1); await resolveAt(0);
 await waitFor(()=>expect(screen.getByTestId('chart')).toBeInTheDocument()); expect(screen.queryByRole('alert')).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(()=>expect(s.saved().market).toBe('2024-06-17'));
 s.mounted.unmount(); render(<RunWorkbench {...s.props}/>); await screen.findByTestId('chart'); expect(s.saved().seenSources.filter((x:any)=>x.action==='compare')).toHaveLength(2);
});
it('does not retry across a real external write between own compare commits',async()=>{
 const s=await setup(); await queueTwoComparisons(s,true);
 expect(await screen.findByText('版本冲突，请重新读取')).toBeInTheDocument(); expect(control.lookbacks).toBe(1);
 expect(s.saved().seenSources.filter((x:any)=>x.action==='compare')).toHaveLength(3); expect(screen.queryByTestId('chart')).not.toBeInTheDocument();
});
it('does not use a comparison started after the observation request to retry',async()=>{
 const s=await setup(); let tail=Promise.resolve(); const trace:string[]=[]; let n=0; let release!:()=>void; let acquired!:()=>void;
 const hold=new Promise<void>(r=>{release=r;}); const ready=new Promise<void>(r=>{acquired=r;});
 Object.defineProperty(navigator,'locks',{configurable:true,value:{request:(_:string,fn:()=>Promise<unknown>)=>{ const id=++n; trace.push(`queue ${id}`); const p=tail.then(async()=>{try{return await fn();}finally{trace.push(`end ${id}`);}}); tail=p.then(()=>undefined,()=>undefined); return p; }}});
 const blocker=navigator.locks.request('tradereview.strategy-workbench.v12.runs',async()=>{acquired();await hold;}); await ready;
 await compare(); await waitFor(()=>expect(trace).toContain('queue 2'));
 fireEvent.click(screen.getByRole('button',{name:'回放观察'})); await waitFor(()=>expect(trace).toContain('queue 3'));
 fireEvent.click(screen.getAllByRole('checkbox',{name:/^选择比较/})[1]); await waitFor(()=>expect(trace).toContain('queue 4'));
 await act(async()=>{release();await blocker;}); await waitFor(()=>expect(trace).toContain('end 4'));
 expect(await screen.findByText('版本冲突，请重新读取')).toBeInTheDocument(); expect(control.lookbacks).toBe(1);
 expect(s.saved().seenSources.filter((x:any)=>x.action==='compare')).toHaveLength(2);
});
it('stops after a second lookback conflict rather than retrying indefinitely',async()=>{
 const s=await setup(); control.conflictSecond=true; await queueTwoComparisons(s,false);
 expect(await screen.findByText('版本冲突，请重新读取')).toBeInTheDocument(); await waitFor(()=>expect(control.lookbacks).toBe(2));
 expect(s.saved().seenSources.filter((x:any)=>x.action==='compare')).toHaveLength(2); expect(screen.queryByTestId('chart')).not.toBeInTheDocument();
});
it('preserves a newer comparison failure while an older view waits on a committed comparison',async()=>{
 const s=await setup(); await compare('after'); fireEvent.click(screen.getByRole('button',{name:'回放观察'})); await waitFor(()=>expect(control.lookbacks).toBe(1));
 control.modes.push('before'); fireEvent.click(screen.getAllByRole('checkbox',{name:/^选择比较/})[1]); await waitFor(()=>expect(control.pending).toHaveLength(2));
 await rejectAt(1,'新比较失败'); expect(screen.getByText('新比较失败')).toBeInTheDocument(); await resolveAt(0);
 await waitFor(()=>expect(screen.getByText('新比较失败')).toBeInTheDocument()); expect(screen.queryByText('版本冲突，请重新读取')).not.toBeInTheDocument();
 expect(s.saved().seenSources.filter((x:any)=>x.action==='compare')).toHaveLength(1); expect(control.lookbacks).toBe(1);
});
it('preserves a newer comparison failure when an older successful view returns',async()=>{
 const s=await setup(); await compare(); await waitFor(()=>expect(s.saved().seenSources.some((x:any)=>x.action==='compare')).toBe(true));
 control.holdLookback=true; fireEvent.click(screen.getByRole('button',{name:'回放观察'})); await waitFor(()=>expect(control.releaseLookback).not.toBeNull());
 control.modes.push('before'); fireEvent.click(screen.getAllByRole('checkbox',{name:/^选择比较/})[1]); await waitFor(()=>expect(control.pending).toHaveLength(1));
 await rejectAt(0,'新比较失败'); expect(screen.getByText('新比较失败')).toBeInTheDocument(); await act(async()=>control.releaseLookback!());
 await screen.findByTestId('chart'); expect(screen.getByText('新比较失败')).toBeInTheDocument(); expect(s.saved().seenSources.filter((x:any)=>x.action==='compare')).toHaveLength(1);
});
it('does not display old compare failure after selecting B',async()=>{
 await setup(); await compare('before'); fireEvent.click(screen.getAllByRole('checkbox',{name:/^选择比较/})[1]);
 await waitFor(()=>expect(control.calls).toHaveLength(2)); await rejectAt(0);
 expect(screen.queryByText('旧比较失败')).not.toBeInTheDocument();
});
it('does not replace a newer observation error with old compare failure',async()=>{
 await setup(); await compare('before'); control.failView=true; fireEvent.click(screen.getByRole('button',{name:'回放观察'}));
 expect(await screen.findByText('新观察失败')).toBeInTheDocument(); await rejectAt(0);
 expect(screen.getByText('新观察失败')).toBeInTheDocument(); expect(screen.queryByText('旧比较失败')).not.toBeInTheDocument();
});
it('does not publish an old failure after the ledger source is replaced',async()=>{
 const s=await setup(); await compare('before'); s.mounted.rerender(<RunWorkbench {...s.props} ledgerSource={{...s.source}}/>);
 await screen.findByTestId('chart'); await rejectAt(0); expect(screen.queryByText('旧比较失败')).not.toBeInTheDocument();
});
it('reports current failure and retries the same source on a subsequent legal change',async()=>{
 const s=await setup(); await compare('before'); await rejectAt(0,'当前比较失败'); expect(screen.getByText('当前比较失败')).toBeInTheDocument();
 fireEvent.click(screen.getAllByRole('checkbox',{name:/^高亮/})[0]); await waitFor(()=>expect(control.calls).toHaveLength(2));
 await waitFor(()=>expect(s.saved().seenSources.some((x:any)=>x.action==='compare')).toBe(true));
});
it('does not display old compare failure after leave while still mounted',async()=>{
 const s=await setup(); await compare('before'); fireEvent.click(screen.getByRole('button',{name:'展开导航'})); fireEvent.click(screen.getByRole('button',{name:'策略库'})); await rejectAt(0);
 expect(s.props.onSectionChange).toHaveBeenCalledWith('library'); expect(screen.queryByText('旧比较失败')).not.toBeInTheDocument();
});
