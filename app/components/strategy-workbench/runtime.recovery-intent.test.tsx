import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dynamicJourney } from '../../lib/strategy-workbench/progressive-ledger-test-fixtures';
import { buildMockLedger, revealedLedger } from '../../../scripts/strategy-mock-ledger.mjs';
import { validateRevealedLedger, type ProgressiveLedgerSource, type RevealRequest } from '../../lib/strategy-workbench/revealed-ledger';
const lookbackControl = vi.hoisted(() => ({ wrap: null as null | ((call: () => Promise<any>) => Promise<any>) }));
vi.mock('../../lib/strategy-workbench/run-repository', async importOriginal => {
 const actual = await importOriginal<typeof import('../../lib/strategy-workbench/run-repository')>();
 return { ...actual, createRunRepository: (...args: Parameters<typeof actual.createRunRepository>) => { const repo = actual.createRunRepository(...args); return { ...repo, lookback: (...p: Parameters<typeof repo.lookback>) => { const call = () => repo.lookback(...p); return lookbackControl.wrap ? lookbackControl.wrap(call) : call(); } }; } };
});
const chart = vi.hoisted(() => ({ props: null as any }));
vi.mock('./chart', () => ({ Chart: (props: any) => { chart.props = props; return <div data-testid="chart" />; } }));
import { RunWorkbench } from './run-workbench';
beforeEach(() => { let tail = Promise.resolve(); Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_name: string, fn: () => Promise<unknown>) => { const result = tail.then(fn); tail = result.then(() => undefined, () => undefined); return result; } } }); });
afterEach(() => { cleanup(); localStorage.clear(); chart.props = null; lookbackControl.wrap = null; });
async function setup(triple = false) {
 const journey = await dynamicJourney();
 const experiment = journey.experiment;
 if (triple) experiment.combinations.push({...structuredClone(experiment.combinations[1]), id: 'third', strategy: {...experiment.combinations[1].strategy, name:'第三策略'}});
 const full = triple ? buildMockLedger(experiment) : null;
 const response = (day: string, revision: number) => ({datasetId:'dynamic-dataset', experimentId:experiment.id, dataVersion:experiment.dataVersion, revealRevision:revision, marketThrough:day, ledger:revealedLedger(full, experiment, day), reveals: revision ? [{revision:1,day,action:'advance',operationId:'first'}] : []});
 const t0 = triple ? response(experiment.t0, 0) : journey.t0;
 const first = triple ? response('2024-06-17', 1) : journey.first;
 let remote = validateRevealedLedger(t0, experiment); let request!: RevealRequest;
 let resolve!: (value: typeof remote) => void; let reject!: (error: Error) => void;
 const revealNext = vi.fn((_experiment: typeof experiment, r: RevealRequest) => { request = r; return new Promise<typeof remote>((yes, no) => { resolve = yes; reject = no; }); });
 const source: ProgressiveLedgerSource = { read: async () => remote, revealNext };
 const success = () => { remote = validateRevealedLedger({ ...first, reveals: [{ ...first.reveals[0], operationId: request.operationId, action: request.action }] }, experiment, remote); resolve(remote); };
 const successNext = () => { const day = '2024-06-18'; const ledger = revealedLedger(buildMockLedger(experiment), experiment, day); remote = validateRevealedLedger({ ...remote, marketThrough:day, revealRevision:2, ledger, reveals:[...remote.reveals, {revision:2, day, action:request.action, operationId:request.operationId}] }, experiment, remote); resolve(remote); };
 const saved = () => JSON.parse(localStorage.getItem(`tradereview.strategy-workbench.v12.run.${experiment.id}`)!);
 return { experiment, first, source, revealNext, success, successNext, reject: (e: Error) => reject(e), saved };
}
it('clears the old error after successful reread', async () => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />);
 await screen.findByRole('button', {name:'下一交易日'}); fireEvent.click(screen.getByRole('button', {name:'下一交易日'}));
 await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); await act(async () => {s.reject(Error('推进失败'));});
 expect(screen.getByRole('alert')).toHaveTextContent('推进失败'); fireEvent.click(screen.getByRole('button',{name:'重新读取'}));
 await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(2)); await act(async () => {s.success();});
 await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
});
it('keeps the chart and allows retry after reread fails, blocking duplicate actions while pending', async () => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />);
 await screen.findByTestId('chart'); fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1));
 await act(async () => {s.reject(Error('推进失败'));}); const before = chart.props.visibleThrough;
 fireEvent.click(screen.getByRole('button',{name:'重新读取'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(2));
 expect(screen.getByRole('button',{name:'正在读取…'})).toBeDisabled(); expect(screen.getByRole('button',{name:'下一交易日'})).toBeDisabled();
 await act(async () => {s.reject(Error('读取失败原因'));}); expect(screen.getByRole('alert')).toHaveTextContent('推进结果尚未确定'); expect(chart.props.visibleThrough).toBe(before);
 fireEvent.click(screen.getByRole('button',{name:'重新读取'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(3)); await act(async () => {s.success();});
 await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
});
it('discards a late reread after leaving', async () => {
 const s = await setup(); const leave = vi.fn(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={leave} />);
 await screen.findByTestId('chart'); fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1));
 await act(async () => {s.reject(Error('原错误'));}); fireEvent.click(screen.getByRole('button',{name:'重新读取'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(2));
 fireEvent.click(screen.getByRole('button',{name:'实验列表'})); await act(async () => {s.reject(Error('迟到错误'));});
 expect(leave).toHaveBeenCalled(); expect(screen.getByRole('alert')).toHaveTextContent('原错误'); expect(screen.getByRole('button',{name:'重新读取'})).toBeEnabled();
});

it.each(['primary','more'] as const)('ignores old reread success after selecting %s combination while preserving durable receipt', async entry => {
 const s = await setup(entry === 'more'); const props = {experiment:s.experiment, ledgerSource:s.source, onCatalog:vi.fn()}; const ui = render(<RunWorkbench {...props} />);
 await screen.findByTestId('chart'); fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); await act(async () => {s.reject(Error('原错误'));});
 fireEvent.click(screen.getByRole('button',{name:'重新读取'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(2));
 if (entry === 'primary') fireEvent.click(screen.getByRole('button',{name:new RegExp(s.experiment.combinations[1].strategy.name)}));
 else { fireEvent.click(screen.getByRole('combobox',{name:'更多组合'})); fireEvent.click(screen.getByRole('option',{name:/第三策略/})); }
 const selected = s.experiment.combinations[entry === 'primary' ? 1 : 2];
 await act(async () => {s.success();}); await waitFor(() => expect(s.saved().market).toBe(s.first.marketThrough));
 expect(screen.queryByRole('alert')).not.toBeInTheDocument(); expect(screen.getAllByText(selected.strategy.name, {exact:false}).length).toBeGreaterThan(0);
 expect(screen.getByRole('button',{name:'下一交易日'})).toBeEnabled();
 expect(s.revealNext.mock.calls[0][1].operationId).toBe(s.revealNext.mock.calls[1][1].operationId);
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(3));
 expect(s.revealNext.mock.calls[2][1].operationId).not.toBe(s.revealNext.mock.calls[1][1].operationId); await act(async () => {s.successNext();}); await waitFor(() => expect(s.saved().market).toBe('2024-06-18'));
 expect(screen.getAllByText(selected.strategy.name, {exact:false}).length).toBeGreaterThan(0);
 ui.unmount(); render(<RunWorkbench {...props} />); await screen.findByTestId('chart'); expect(s.saved().market).toBe('2024-06-18');
});
it.each(['primary','more'] as const)('ignores old reread failure after selecting %s combination', async entry => {
 const s = await setup(entry === 'more'); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />);
 await screen.findByTestId('chart'); fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); await act(async () => {s.reject(Error('原错误'));});
 fireEvent.click(screen.getByRole('button',{name:'重新读取'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(2));
 if (entry === 'primary') fireEvent.click(screen.getByRole('button',{name:new RegExp(s.experiment.combinations[1].strategy.name)}));
 else { fireEvent.click(screen.getByRole('combobox',{name:'更多组合'})); fireEvent.click(screen.getByRole('option',{name:/第三策略/})); }
 await act(async () => {s.reject(Error('迟到错误'));}); expect(screen.getByRole('alert')).toHaveTextContent('原错误'); expect(screen.getByRole('button',{name:'重新读取'})).toBeEnabled();
});

it('ignores reread success after a newer viewing choice while preserving the receipt', async () => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart');
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); await act(async () => {s.reject(Error('原错误'));});
 fireEvent.click(screen.getByRole('button',{name:'重新读取'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(2));
 fireEvent.change(screen.getByLabelText('正在查看'),{target:{value:s.experiment.t0}}); await waitFor(() => expect(s.saved().viewRevision).toBeGreaterThan(0));
 await act(async () => {s.success();}); await waitFor(() => expect(s.saved().market).toBe(s.first.marketThrough)); expect(chart.props.visibleThrough).toBe(s.experiment.t0); expect(screen.getByRole('button',{name:'下一交易日'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'返回最新日期'})); await waitFor(() => expect(s.saved().view).toBe(s.first.marketThrough));
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(3)); await act(async () => {s.successNext();}); await waitFor(() => expect(s.saved().market).toBe('2024-06-18'));
});

it('persists late success after leave and restores it on reopen', async () => {
 const s = await setup(); const props = {experiment:s.experiment, ledgerSource:s.source, onCatalog:vi.fn()}; const ui = render(<RunWorkbench {...props} />); await screen.findByTestId('chart');
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); await act(async () => {s.reject(Error('原错误'));});
 fireEvent.click(screen.getByRole('button',{name:'重新读取'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(2)); fireEvent.click(screen.getByRole('button',{name:'实验列表'}));
 await act(async () => {s.success();}); await waitFor(() => expect(s.saved().market).toBe(s.first.marketThrough)); expect(screen.getByRole('alert')).toHaveTextContent('原错误');
 ui.unmount(); render(<RunWorkbench {...props} />); await screen.findByTestId('chart'); expect(s.saved().market).toBe(s.first.marketThrough); expect(chart.props.visibleThrough).toBe(s.first.marketThrough);
});

it.each(['新错误','原错误'])('preserves newer error with message %s after reread succeeds', async message => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart');
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); await act(async () => {s.reject(Error('原错误'));});
 fireEvent.click(screen.getByRole('button',{name:'重新读取'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(2));
 const failure = vi.fn(() => Promise.reject(Error(message))); lookbackControl.wrap = failure; await act(async () => { fireEvent.change(screen.getByLabelText('正在查看'),{target:{value:s.experiment.t0}}); }); await waitFor(() => expect(failure).toHaveBeenCalled()); await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(message));
 await act(async () => {s.success();}); await waitFor(() => expect(s.saved().market).toBe(s.first.marketThrough)); expect(screen.getByRole('alert')).toHaveTextContent(message);
});

it('clears the resolved old error after a newer pending viewing choice', async () => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart');
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); await act(async () => {s.reject(Error('原错误'));});
 fireEvent.click(screen.getByRole('button',{name:'重新读取'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(2));
 let release!: () => void; const delayed = vi.fn((call: () => Promise<any>) => delayed.mock.calls.length === 1 ? new Promise<any>(resolve => {release = () => resolve(call());}) : call()); lookbackControl.wrap = delayed;
 fireEvent.change(screen.getByLabelText('正在查看'),{target:{value:s.experiment.t0}}); await waitFor(() => expect(delayed).toHaveBeenCalled());
 await act(async () => {s.success();}); await waitFor(() => expect(s.saved().market).toBe(s.first.marketThrough)); expect(screen.queryByRole('alert')).not.toBeInTheDocument(); await act(async () => {release();}); await waitFor(() => expect(s.saved().viewRevision).toBeGreaterThan(0)); expect(s.saved().view).toBe(s.experiment.t0); expect(chart.props.visibleThrough).toBe(s.experiment.t0); expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
it('serializes recovery commit ahead of a viewing choice queued on the real lock', async () => {
 const trace: string[] = []; let tail = Promise.resolve(); let held!: () => void; let acquired!: () => void;
 const acquiredPromise = new Promise<void>(resolve => {acquired = resolve;}); const hold = new Promise<void>(resolve => {held = resolve;});
 let index = 0;
 Object.defineProperty(navigator, 'locks', {configurable:true, value:{request: (_name:string, fn:() => Promise<unknown>) => {
   const id = ++index; trace.push(`queued ${id}`); const result = tail.then(async () => {trace.push(`start ${id}`); try { return await fn(); } finally {trace.push(`end ${id}`);} }); tail = result.then(() => undefined, () => undefined); return result;
 }}});
 const s = await setup(); const props = {experiment:s.experiment, ledgerSource:s.source, onCatalog:vi.fn()}; const ui = render(<RunWorkbench {...props} />); await screen.findByTestId('chart');
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); await act(async () => {s.reject(Error('原错误'));});
 fireEvent.click(screen.getByRole('button',{name:'重新读取'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(2));
 const blocker = navigator.locks.request('tradereview.strategy-workbench.v12.runs', async () => {acquired(); await hold;}); await acquiredPromise;
 const base = index; await act(async () => {s.success();}); await waitFor(() => expect(index).toBe(base + 1));
 fireEvent.change(screen.getByLabelText('正在查看'),{target:{value:s.experiment.t0}}); await waitFor(() => expect(index).toBe(base + 2));
 await act(async () => {held(); await blocker;}); await waitFor(() => expect(trace).toContain(`end ${base + 2}`));
 await waitFor(() => expect(s.saved().market).toBe(s.first.marketThrough)); await waitFor(() => expect(s.saved().view).toBe(s.experiment.t0));
 const after = {view:s.saved().view, market:s.saved().market, alert:screen.queryByRole('alert')?.textContent, visible:chart.props.visibleThrough, revision:s.saved().revision};
 expect(screen.getByRole('button',{name:'下一交易日'})).toBeDisabled(); fireEvent.click(screen.getByRole('button',{name:'返回最新日期'})); await waitFor(() => expect(s.saved().view).toBe(s.first.marketThrough));
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(3)); await act(async () => {s.successNext();}); await waitFor(() => expect(s.saved().market).toBe('2024-06-18'));
 ui.unmount(); render(<RunWorkbench {...props} />); await screen.findByTestId('chart');
 console.log('LOCK_RACE_TRACE', JSON.stringify({trace, after, reopened:{view:s.saved().view, market:s.saved().market, visible:chart.props.visibleThrough}}));
 expect(after.view).toBe(s.experiment.t0); expect(after.visible).toBe(s.experiment.t0); expect(after.alert).toBeUndefined();
});

it('does not retry a view conflict when overlapping reread fails', async () => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart');
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); await act(async () => {s.reject(Error('原错误'));});
 fireEvent.click(screen.getByRole('button',{name:'重新读取'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(2));
 const conflict = vi.fn(() => Promise.reject(Error('版本冲突，请重新读取'))); lookbackControl.wrap = conflict; fireEvent.change(screen.getByLabelText('正在查看'),{target:{value:s.experiment.t0}}); await waitFor(() => expect(conflict).toHaveBeenCalledTimes(1));
 await act(async () => {s.reject(Error('读取失败'));}); await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('版本冲突')); expect(conflict).toHaveBeenCalledTimes(1); expect(s.saved().market).toBe(s.experiment.t0);
});
it('reports a second view conflict without further retries', async () => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart');
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); await act(async () => {s.reject(Error('原错误'));});
 fireEvent.click(screen.getByRole('button',{name:'重新读取'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(2));
 const conflict = vi.fn(() => Promise.reject(Error('版本冲突，请重新读取'))); lookbackControl.wrap = conflict; fireEvent.change(screen.getByLabelText('正在查看'),{target:{value:s.experiment.t0}}); await waitFor(() => expect(conflict).toHaveBeenCalledTimes(1));
 await act(async () => {s.success();}); await waitFor(() => expect(conflict).toHaveBeenCalledTimes(2)); await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('版本冲突')); expect(conflict).toHaveBeenCalledTimes(2); expect(s.saved().market).toBe(s.first.marketThrough);
});

it('does not retry a conflicting view after leaving', async () => {
 const s = await setup(); const leave = vi.fn(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={leave} />); await screen.findByTestId('chart');
 fireEvent.click(screen.getByRole('button',{name:'下一交易日'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); await act(async () => {s.reject(Error('原错误'));});
 fireEvent.click(screen.getByRole('button',{name:'重新读取'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(2)); const conflict = vi.fn(() => Promise.reject(Error('版本冲突，请重新读取'))); lookbackControl.wrap = conflict;
 fireEvent.change(screen.getByLabelText('正在查看'),{target:{value:s.experiment.t0}}); await waitFor(() => expect(conflict).toHaveBeenCalledTimes(1)); fireEvent.click(screen.getByRole('button',{name:'实验列表'})); await act(async () => {s.success();});
 await waitFor(() => expect(s.saved().market).toBe(s.first.marketThrough)); expect(conflict).toHaveBeenCalledTimes(1); expect(screen.getByRole('alert')).toHaveTextContent('原错误');
});
