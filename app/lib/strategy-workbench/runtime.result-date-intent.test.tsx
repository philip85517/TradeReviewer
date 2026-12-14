import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dynamicJourney } from './progressive-ledger-test-fixtures';
import { validateRevealedLedger, type ProgressiveLedgerSource } from './revealed-ledger';
import { buildMockLedger, revealedLedger } from '../../../scripts/strategy-mock-ledger.mjs';

const control = vi.hoisted(() => ({ hold: false, fail: false, release: null as null | (() => void), calls: [] as string[] }));
vi.mock('./run-repository', async importOriginal => {
 const actual = await importOriginal<typeof import('./run-repository')>();
 return { ...actual, createRunRepository: (...args: Parameters<typeof actual.createRunRepository>) => {
  const repo=actual.createRunRepository(...args);
  return {...repo, selectResult: (...p: Parameters<typeof repo.selectResult>) => {
   control.calls.push(p[0]);
   if (control.fail) { control.fail=false; return Promise.reject(Error('日期保存失败')); }
   if (!control.hold) return repo.selectResult(...p);
   control.hold=false;
   return repo.selectResult(...p).then(value => new Promise<typeof value>(resolve => {control.release=()=>resolve(value);}));
  }};
 }};
});
vi.mock('../../components/strategy-workbench/chart', () => ({Chart:()=> <div data-testid="chart"/>}));
import { RunWorkbench } from '../../components/strategy-workbench/run-workbench';
beforeEach(()=>{let tail=Promise.resolve();Object.defineProperty(navigator,'locks',{configurable:true,value:{request:(_:string,fn:()=>Promise<unknown>)=>{const p=tail.then(fn);tail=p.then(()=>undefined,()=>undefined);return p;}}});});
afterEach(()=>{cleanup();localStorage.clear();control.hold=false;control.fail=false;control.release=null;control.calls.length=0;});
async function setup(strict=false){
 const {experiment,t0,first}=await dynamicJourney(); let remote=validateRevealedLedger(t0,experiment); let advances=0;
 const source:ProgressiveLedgerSource={read:async()=>remote,revealNext:async(_e,request)=>{advances++; const day=advances===1?first.marketThrough:'2024-06-18'; const ledger=advances===1?first.ledger:revealedLedger(buildMockLedger(experiment),experiment,day); remote=validateRevealedLedger({...first,marketThrough:day,revealRevision:advances,ledger,reveals:[...remote.reveals,{revision:advances,day,operationId:request.operationId,action:request.action}]},experiment,remote);return remote;}};
 const saved=()=>JSON.parse(localStorage.getItem(`tradereview.strategy-workbench.v12.run.${experiment.id}`)!);
 const props={experiment,ledgerSource:source,onCatalog:vi.fn()};const ui=render(strict ? <StrictMode><RunWorkbench {...props}/></StrictMode> : <RunWorkbench {...props}/>);
 await screen.findByTestId('chart');fireEvent.click(screen.getByRole('button',{name:'下一交易日'}));await waitFor(()=>expect(saved().market).toBe(first.marketThrough));
 fireEvent.click(screen.getByRole('button',{name:'查看结果 / 比较'}));await screen.findByRole('heading',{name:'阶段结果'});fireEvent.click(screen.getByRole('button',{name:'组合对比'}));
 await waitFor(()=>expect(saved().seenSources.some((x:any)=>x.action==='compare')).toBe(true));control.calls.length=0;
 return {experiment,first,saved,props,ui};
}
function enterDate(day:string){const input=screen.getByLabelText('结果截止');fireEvent.focus(input);fireEvent.change(input,{target:{value:day}});fireEvent.keyDown(input,{key:'Enter'});}
it('keeps committed cutoff after synthetic change, Enter, blur and comparison selection',async()=>{
 const s=await setup();enterDate(s.experiment.t0);await waitFor(()=>expect(s.saved().result).toBe(s.experiment.t0));fireEvent.blur(screen.getByLabelText('结果截止'));
 fireEvent.click(screen.getAllByRole('checkbox',{name:/^选择比较/})[1]);await waitFor(()=>expect(screen.getByLabelText('结果截止')).toHaveValue(s.experiment.t0));
 expect(screen.getByText(new RegExp(`摘要截至.*${s.experiment.t0}`))).toBeInTheDocument();expect(control.calls).toEqual([s.experiment.t0]);
 s.ui.unmount();render(<RunWorkbench {...s.props} initialStage="result"/>);await screen.findByRole('heading',{name:'组合对比'});expect(screen.getByLabelText('结果截止')).toHaveValue(s.experiment.t0);
 fireEvent.click(screen.getByRole('button',{name:'回放观察'}));await screen.findByTestId('chart');fireEvent.click(screen.getByRole('button',{name:'下一交易日'}));await waitFor(()=>expect(s.saved().market).not.toBe(s.first.marketThrough));
});
it.each([false,true])('does not start a queued second date after result view unmounts (StrictMode %s)',async strict=>{
 const s=await setup(strict); const seenBefore=structuredClone(s.saved().seenSources); control.hold=true;enterDate(s.experiment.t0);await waitFor(()=>expect(control.release).not.toBeNull());expect(s.saved().result).toBe(s.experiment.t0);
 expect(s.saved().seenSources).toEqual(expect.arrayContaining(seenBefore));
 enterDate(s.first.marketThrough);expect(control.calls).toEqual([s.experiment.t0]);s.ui.unmount();await act(async()=>control.release!());
 expect(control.calls).toEqual([s.experiment.t0]);expect(s.saved().result).toBe(s.experiment.t0);
 render(<RunWorkbench {...s.props} initialStage="result"/>);await screen.findByRole('heading',{name:'组合对比'});expect(screen.getByLabelText('结果截止')).toHaveValue(s.experiment.t0);
});
it('keeps the latest of two legal dates submitted while remaining on the results page',async()=>{
 const s=await setup(); control.hold=true; enterDate(s.experiment.t0); await waitFor(()=>expect(control.release).not.toBeNull());
 enterDate(s.first.marketThrough); expect(control.calls).toEqual([s.experiment.t0]); await act(async()=>control.release!());
 await waitFor(()=>expect(s.saved().result).toBe(s.first.marketThrough)); expect(screen.getByLabelText('结果截止')).toHaveValue(s.first.marketThrough);
 expect(control.calls).toEqual([s.experiment.t0,s.first.marketThrough]);
});
it('accepts normal queued date submissions under React StrictMode',async()=>{
 const s=await setup(true); control.hold=true; enterDate(s.experiment.t0); await waitFor(()=>expect(control.release).not.toBeNull());
 enterDate(s.first.marketThrough); await act(async()=>control.release!()); await waitFor(()=>expect(s.saved().result).toBe(s.first.marketThrough));
 expect(control.calls).toEqual([s.experiment.t0,s.first.marketThrough]);
});
it('reports a failed date and allows a legal retry',async()=>{
 const s=await setup(); control.fail=true; enterDate(s.experiment.t0); expect(await screen.findByText('日期保存失败')).toBeInTheDocument();
 expect(s.saved().result).toBe(s.first.marketThrough); fireEvent.keyDown(screen.getByLabelText('结果截止'),{key:'Enter'});
 await waitFor(()=>expect(s.saved().result).toBe(s.experiment.t0)); expect(screen.queryByText('日期保存失败')).not.toBeInTheDocument();
});
it('keeps a real conflict visible when returning to observation during a committed held date',async()=>{
 const s=await setup(); control.hold=true;enterDate(s.experiment.t0);await waitFor(()=>expect(control.release).not.toBeNull());
 fireEvent.click(screen.getByRole('button',{name:'回放观察'})); expect(await screen.findByText('版本冲突，请重新读取')).toBeInTheDocument();
 expect(screen.getByRole('heading',{name:'组合对比'})).toBeInTheDocument(); await act(async()=>control.release!()); expect(s.saved().result).toBe(s.experiment.t0);
});
it('keeps a native date input and a subsequent selection on the committed cutoff',async()=>{
 const s=await setup(); const input=screen.getByLabelText('结果截止') as HTMLInputElement;
 control.hold=true; fireEvent.focus(input); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,s.experiment.t0); fireEvent.keyDown(input,{key:'Enter'});
 await waitFor(()=>expect(control.release).not.toBeNull()); expect(input.value).toBe(s.experiment.t0);
 fireEvent.click(screen.getAllByRole('checkbox',{name:/^选择比较/})[1]); await act(async()=>control.release!());
 await waitFor(()=>expect(s.saved().result).toBe(s.experiment.t0)); await waitFor(()=>expect(screen.getByLabelText('结果截止')).toHaveValue(s.experiment.t0));
 expect(screen.getByText(new RegExp(`摘要截至.*${s.experiment.t0}`))).toBeInTheDocument();
});
