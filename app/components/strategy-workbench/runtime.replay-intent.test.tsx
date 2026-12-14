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
vi.mock('./chart', () => ({ Chart: (props: any) => { chart.props = props; return <><div data-testid="chart" />{props.renderCaption?.([])}</>; } }));
import { RunWorkbench } from './run-workbench';
beforeEach(() => { let tail = Promise.resolve(); Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_name: string, fn: () => Promise<unknown>) => { const result = tail.then(fn); tail = result.then(() => undefined, () => undefined); return result; } } }); });
afterEach(() => { cleanup(); delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView; localStorage.clear(); chart.props = null; lookbackControl.wrap = null; });
async function setup() {
 const { experiment, t0, first } = await dynamicJourney();
 let remote = validateRevealedLedger(t0, experiment); let request!: RevealRequest; let signal: AbortSignal | undefined;
 let resolve!: (value: typeof remote) => void; let reject!: (error: Error) => void;
 const revealNext = vi.fn((_experiment: typeof experiment, r: RevealRequest, sig?: AbortSignal) => { request = r; signal = sig; return new Promise<typeof remote>((yes, no) => { resolve = yes; reject = no; }); });
 const source: ProgressiveLedgerSource = { read: async () => remote, revealNext };
 const commit = () => { remote = validateRevealedLedger({ ...first, reveals: [{ ...first.reveals[0], operationId: request.operationId, action: request.action }] }, experiment, remote); };
 const success = () => { commit(); resolve(remote); };
 const deliver = () => resolve(remote);
 const saved = () => JSON.parse(localStorage.getItem(`tradereview.strategy-workbench.v12.run.${experiment.id}`)!);
 return { experiment, first, source, revealNext, success, commit, deliver, signal: () => signal, remote: () => remote, reject: (e: Error) => reject(e), saved };
}
it('reports a failed advance while preparing a metric without opening stale detail', async () => {
 const scroll = vi.fn(); Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {configurable:true, value:scroll});
 const s=await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'播放'})); await waitFor(()=>expect(s.revealNext).toHaveBeenCalledTimes(1),{timeout:2500});
 fireEvent.click(screen.getByRole('button',{name:/^净资产.*口径详情/})); await waitFor(()=>expect(s.saved().viewRevision).toBeGreaterThan(0));
 await act(async()=>s.reject(Error('推进失败，请重试。')));
 expect(await screen.findByRole('alert')).toHaveTextContent('推进失败，请重试。');
 expect(screen.getByRole('alert')).toHaveClass('sw-run-error');
 expect(scroll).toHaveBeenCalledWith({block:'nearest'});
 expect(screen.getByRole('alert')).toContainElement(screen.getByRole('button',{name:'重新读取'}));
 expect(screen.queryByRole('dialog',{name:/净资产 · 口径详情/})).not.toBeInTheDocument();
 expect(s.saved().market).toBe(s.experiment.t0);
 fireEvent.click(screen.getByRole('button',{name:'关闭错误提示'}));
 expect(screen.queryByRole('alert')).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'播放'})).toBeInTheDocument();
 expect(s.saved().market).toBe(s.experiment.t0);
});
it.each(['escape','repeat','leave','view','combination','unmount'] as const)('does not publish a failed advance after metric preparation is invalidated by %s', async action => {
 const s=await setup(); const ui=render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'播放'})); await waitFor(()=>expect(s.revealNext).toHaveBeenCalledTimes(1),{timeout:2500});
 const trigger=screen.getByRole('button',{name:/^净资产.*口径详情/}); fireEvent.click(trigger); await waitFor(()=>expect(s.saved().viewRevision).toBeGreaterThan(0));
 if(action==='escape') fireEvent.keyDown(document,{key:'Escape'});
 if(action==='repeat') fireEvent.click(trigger);
 if(action==='leave') fireEvent.click(screen.getByRole('button',{name:'实验列表'}));
 if(action==='view') fireEvent.change(screen.getByLabelText('正在查看'),{target:{value:s.experiment.t0}});
 if(action==='combination') fireEvent.click(screen.getByRole('button',{name:new RegExp(s.experiment.combinations[1].strategy.name)}));
 if(action==='unmount') ui.unmount();
 await act(async()=>s.reject(Error('旧推进失败')));
 expect(screen.queryByRole('alert')).not.toBeInTheDocument();
 expect(screen.queryByRole('dialog',{name:/净资产 · 口径详情/})).not.toBeInTheDocument();
});
it('ignores a rejected sent day after blur and keeps one request pending', async () => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />);
 await screen.findByRole('button', { name: '下一交易日' }); fireEvent.click(screen.getByRole('button', { name: '下一交易日' }));
 await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); fireEvent.blur(window);
 fireEvent.click(screen.getByRole('button', { name: '播放' })); fireEvent.click(screen.getByRole('button', { name: '下一交易日' }));
 expect(s.revealNext).toHaveBeenCalledTimes(1);
 await act(async () => { s.reject(Error('旧请求失败')); });
 expect(screen.queryByRole('alert')).not.toBeInTheDocument(); expect(s.revealNext).toHaveBeenCalledTimes(1);
});
it('shows an uncancelled failure', async () => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />);
 await screen.findByRole('button', { name: '下一交易日' }); fireEvent.click(screen.getByRole('button', { name: '下一交易日' }));
 await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); await act(async () => { s.reject(Error('当前请求失败')); });
 expect(screen.getByRole('alert')).toHaveTextContent('当前请求失败');
});
it('retains same-view choice and durable late receipt across reopen', async () => {
 const s = await setup(); const props = { experiment: s.experiment, ledgerSource: s.source, onCatalog: vi.fn() }; const ui = render(<RunWorkbench {...props} />);
 await screen.findByRole('button', { name: '下一交易日' }); fireEvent.click(screen.getByRole('button', { name: '下一交易日' }));
 await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1));
 fireEvent.change(screen.getByLabelText('正在查看'), { target: { value: s.experiment.t0 } });
 await waitFor(() => expect(s.saved().viewRevision).toBeGreaterThan(0)); await act(async () => { s.success(); });
 await waitFor(() => expect(s.saved().market).toBe(s.first.marketThrough));
 expect(s.saved().view).toBe(s.experiment.t0); expect(s.saved().combinations.every((c: any) => c.executionThrough === s.first.marketThrough)).toBe(true); expect(s.saved().seenSources.length).toBeGreaterThan(0);
 expect(chart.props.visibleThrough).toBe(s.experiment.t0); expect(chart.props.fills).toEqual([]);
 ui.unmount(); render(<RunWorkbench {...props} />); await screen.findByTestId('chart'); expect(chart.props.visibleThrough).toBe(s.experiment.t0); expect(s.saved().market).toBe(s.first.marketThrough); expect(s.revealNext).toHaveBeenCalledTimes(1);
});
it('does not surface an old failure after explicit leave before unmount', async () => {
 const s = await setup(); const leave = vi.fn(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={leave} />);
 await screen.findByRole('button', { name: '下一交易日' }); fireEvent.click(screen.getByRole('button', { name: '下一交易日' })); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1));
 fireEvent.click(screen.getByRole('button', { name: '实验列表' })); expect(leave).toHaveBeenCalledTimes(1); await act(async () => { s.reject(Error('旧错误')); });
 expect(screen.queryByRole('alert')).not.toBeInTheDocument(); expect(leave).toHaveBeenCalledTimes(1);
});
it('does not apply old completion after replacement', async () => {
 const s = await setup(); const other = await dynamicJourney(); const replacement = { ...other.experiment, id: `${other.experiment.id}-new`, name: '新实验' }; const snapshot = structuredClone(other.t0); snapshot.experimentId = replacement.id; snapshot.ledger.experimentId = replacement.id; snapshot.ledger.books[0].assets[0].name = '新资产';
 const source: ProgressiveLedgerSource = { read: async () => validateRevealedLedger(snapshot, replacement), revealNext: async () => { throw Error('unexpected'); } };
 const ui = render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart'); fireEvent.click(screen.getByRole('button', { name: '下一交易日' })); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1));
 ui.rerender(<RunWorkbench experiment={replacement} ledgerSource={source} onCatalog={vi.fn()} />); await screen.findByTestId('chart'); await waitFor(() => expect(chart.props.assetName).toBe('新资产')); await act(async () => { s.success(); }); expect(chart.props.assetName).toBe('新资产'); expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('does not schedule another day after a held playback is paused and committed', async () => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />);
 await screen.findByRole('button', { name: '播放' }); fireEvent.click(screen.getByRole('button', { name: '播放' }));
 await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1), { timeout: 2500 }); fireEvent.click(screen.getByRole('button', { name: '暂停' }));
 expect(s.signal()?.aborted).toBe(false);
 expect(screen.getByText('确认进度中')).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: '播放' })); fireEvent.click(screen.getByRole('button', { name: '下一交易日' })); expect(s.revealNext).toHaveBeenCalledTimes(1);
 await act(async () => { s.success(); }); await waitFor(() => expect(s.saved().market).toBe(s.first.marketThrough));
 await act(async () => { await new Promise(resolve => setTimeout(resolve, 1200)); }); expect(s.revealNext).toHaveBeenCalledTimes(1); expect(screen.getByRole('button', { name: '播放' })).toBeInTheDocument();
});

it('serializes rapid view selections with real saved revisions and reopens latest intent', async () => {
 const s = await setup(); const props = { experiment: s.experiment, ledgerSource: s.source, onCatalog: vi.fn() }; const ui = render(<RunWorkbench {...props} />);
 await screen.findByTestId('chart'); fireEvent.click(screen.getByRole('button', { name: '下一交易日' })); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); await act(async () => { s.success(); }); await waitFor(() => expect(chart.props.visibleThrough).toBe(s.first.marketThrough));
 let release!: () => void; let held = false; lookbackControl.wrap = call => { if (held) return call(); held = true; return call().then(value => new Promise(resolve => { release = () => resolve(value); })); };
 fireEvent.change(screen.getByLabelText('正在查看'), { target: { value: s.experiment.t0 } }); await waitFor(() => expect(release).toBeDefined());
 fireEvent.change(screen.getByLabelText('正在查看'), { target: { value: s.first.marketThrough } });
 await act(async () => { release(); }); await waitFor(() => expect(s.saved().view).toBe(s.first.marketThrough));
 expect(chart.props.visibleThrough).toBe(s.first.marketThrough); expect(screen.queryByRole('alert')).not.toBeInTheDocument(); expect(s.revealNext).toHaveBeenCalledTimes(1);
 ui.unmount(); render(<RunWorkbench {...props} />); await screen.findByTestId('chart'); expect(chart.props.visibleThrough).toBe(s.first.marketThrough);
});

it('ignores an older failed view and preserves the newer useful failure', async () => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart');
 let reject!: (e: Error) => void; let count = 0; lookbackControl.wrap = call => { count++; if (count === 1) return new Promise((_resolve, fail) => { reject = fail; }); if (count === 2) return Promise.reject(Error('新回看失败')); return call(); };
 fireEvent.change(screen.getByLabelText('正在查看'), { target: { value: s.experiment.t0 } }); await waitFor(() => expect(reject).toBeDefined());
 fireEvent.change(screen.getByLabelText('正在查看'), { target: { value: s.experiment.t0 } }); await act(async () => { reject(Error('旧回看失败')); });
 expect(await screen.findByRole('alert')).toHaveTextContent('新回看失败'); expect(screen.queryByText('旧回看失败')).not.toBeInTheDocument();
});
it('ignores a completed view after leaving before parent unmounts', async () => {
 const s = await setup(); const leave = vi.fn(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={leave} />); await screen.findByTestId('chart');
 let release!: () => void; lookbackControl.wrap = call => call().then(value => new Promise(resolve => { release = () => resolve(value); }));
 fireEvent.change(screen.getByLabelText('正在查看'), { target: { value: s.experiment.t0 } }); await waitFor(() => expect(release).toBeDefined()); fireEvent.click(screen.getByRole('button', { name: '实验列表' }));
 await act(async () => { release(); }); expect(leave).toHaveBeenCalledTimes(1); expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
it('does not apply a late durable advance after list navigation', async () => {
 const s = await setup(); const leave = vi.fn(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={leave} />); await screen.findByTestId('chart');
 fireEvent.click(screen.getByRole('button', { name: '下一交易日' })); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); fireEvent.click(screen.getByRole('button', { name: '实验列表' })); await act(async () => { s.success(); });
 expect(s.saved().market).toBe(s.first.marketThrough); expect(chart.props.visibleThrough).toBe(s.experiment.t0); expect(leave).toHaveBeenCalledTimes(1);
});
it('does not apply an old view after replacing the experiment', async () => {
 const s = await setup(); const other = await dynamicJourney(); const replacement = { ...other.experiment, id: `${other.experiment.id}-view-new`, name: '回看新实验' }; const snapshot = structuredClone(other.t0); snapshot.experimentId = replacement.id; snapshot.ledger.experimentId = replacement.id; snapshot.ledger.books[0].assets[0].name = '回看新资产';
 const source: ProgressiveLedgerSource = { read: async () => validateRevealedLedger(snapshot, replacement), revealNext: async () => { throw Error('unexpected'); } };
 const ui = render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart');
 let release!: () => void; lookbackControl.wrap = call => call().then(value => new Promise(resolve => { release = () => resolve(value); }));
 fireEvent.change(screen.getByLabelText('正在查看'), { target: { value: s.experiment.t0 } }); await waitFor(() => expect(release).toBeDefined());
 ui.rerender(<RunWorkbench experiment={replacement} ledgerSource={source} onCatalog={vi.fn()} />); await waitFor(() => expect(chart.props.assetName).toBe('回看新资产')); await act(async () => { release(); }); expect(chart.props.assetName).toBe('回看新资产'); expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
it('continues to latest real view after an obsolete rejected view', async () => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart');
 let reject!: (e: Error) => void; let count = 0; lookbackControl.wrap = call => ++count === 1 ? new Promise((_resolve, fail) => { reject = fail; }) : call();
 fireEvent.change(screen.getByLabelText('正在查看'), { target: { value: s.experiment.t0 } }); await waitFor(() => expect(reject).toBeDefined()); fireEvent.change(screen.getByLabelText('正在查看'), { target: { value: s.experiment.t0 } });
 await act(async () => { reject(Error('旧回看失败')); }); await waitFor(() => expect(count).toBe(2)); await waitFor(() => expect(s.saved().viewRevision).toBeGreaterThan(0)); expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
it('disables an obsolete target after that day is committed', async () => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />);
 await screen.findByRole('button', { name: '下一交易日' });
 fireEvent.change(screen.getByLabelText('指定展开至'), { target: { value: s.first.marketThrough } });
 expect(screen.getByRole('button', { name: /^展开$/ })).toBeEnabled();
 fireEvent.click(screen.getByRole('button', { name: '下一交易日' })); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1));
 await act(async () => { s.success(); }); await waitFor(() => expect(s.saved().market).toBe(s.first.marketThrough));
 expect(screen.getByRole('button', { name: /^展开$/ })).toBeDisabled();
 expect(screen.getByLabelText('指定展开至')).toHaveValue('');
});

it('discloses the chosen target and cancels or escapes without a request, restoring focus', async () => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart');
 fireEvent.change(screen.getByLabelText('指定展开至'), { target: { value: s.first.marketThrough } });
 const trigger = screen.getByRole('button', { name: /^展开$/ }); fireEvent.click(trigger);
 expect(screen.getByRole('dialog')).toHaveTextContent(s.first.marketThrough); expect(screen.getByRole('dialog')).toHaveTextContent('将逐个完整交易日推进至'); expect(screen.getByRole('dialog')).toHaveTextContent('记录已看来源，记录不可撤销');
 fireEvent.click(screen.getByRole('button', { name: '取消' })); expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); expect(trigger).toHaveFocus();
 fireEvent.click(trigger); fireEvent.keyDown(document, { key: 'Escape' }); expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); expect(trigger).toHaveFocus(); expect(s.revealNext).not.toHaveBeenCalled();
});

it('stops a target request on pause and preserves its late committed day on reopen', async () => {
 const s = await setup(); const props = { experiment: s.experiment, ledgerSource: s.source, onCatalog: vi.fn() }; const ui = render(<RunWorkbench {...props} />); await screen.findByTestId('chart');
 fireEvent.change(screen.getByLabelText('指定展开至'), { target: { value: '2024-06-19' } }); fireEvent.click(screen.getByRole('button', { name: /^展开$/ })); fireEvent.click(screen.getByRole('button', { name: '确认展开' }));
 await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); fireEvent.click(screen.getByRole('button', { name: '暂停' })); await act(async () => { s.success(); });
 await waitFor(() => expect(s.saved().market).toBe(s.first.marketThrough)); await act(async () => { await new Promise(resolve => setTimeout(resolve, 220)); });
 expect(s.revealNext).toHaveBeenCalledTimes(1); expect(s.saved().progressive.snapshot.reveals).toHaveLength(1); expect(s.saved().combinations.every((c: any) => c.executionThrough === s.first.marketThrough)).toBe(true);
 expect(s.saved().seenSources.length).toBeGreaterThan(0); ui.unmount(); render(<RunWorkbench {...props} />); await screen.findByTestId('chart'); expect(chart.props.visibleThrough).toBe(s.first.marketThrough); expect(s.revealNext).toHaveBeenCalledTimes(1);
});

async function multiSetup() {
 const { experiment, t0 } = await dynamicJourney(); const full = buildMockLedger(experiment);
 let remote = validateRevealedLedger(t0, experiment); const pending: { request: RevealRequest; resolve: (v: typeof remote) => void; reject: (e: Error) => void }[] = [];
 const revealNext = vi.fn((_e: typeof experiment, request: RevealRequest) => new Promise<typeof remote>((resolve, reject) => pending.push({request, resolve, reject})));
 const source: ProgressiveLedgerSource = { read: async () => remote, revealNext };
 const complete = (index: number, day: string) => { const p = pending[index]; remote = validateRevealedLedger({ ...remote, revealRevision: remote.revealRevision + 1, marketThrough: day, ledger: revealedLedger(full, experiment, day), reveals: [...remote.reveals, {revision: remote.revealRevision + 1, day, action: p.request.action, operationId: p.request.operationId}] }, experiment, remote); p.resolve(remote); };
 const saved = () => JSON.parse(localStorage.getItem(`tradereview.strategy-workbench.v12.run.${experiment.id}`)!);
 return {experiment, source, revealNext, pending, complete, saved};
}
it('commits days serially, stops on failure, and reconciles the pending day without duplicating the first', async () => {
 const s = await multiSetup(); const props = {experiment: s.experiment, ledgerSource: s.source, onCatalog: vi.fn()}; const ui = render(<RunWorkbench {...props} />); await screen.findByTestId('chart');
 fireEvent.change(screen.getByLabelText('指定展开至'), {target: {value:'2024-06-19'}}); fireEvent.click(screen.getByRole('button',{name:/^展开$/})); fireEvent.click(screen.getByRole('button',{name:'确认展开'}));
 await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); expect(s.pending).toHaveLength(1); await act(async () => {s.complete(0,'2024-06-17');});
 await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(2)); const committed = structuredClone(s.saved().progressive.snapshot); expect(committed.marketThrough).toBe('2024-06-17'); expect(committed.reveals).toHaveLength(1);
 await act(async () => {s.pending[1].reject(Error('第二日失败'));}); expect(await screen.findByRole('alert')).toHaveTextContent('第二日失败'); expect(s.saved().market).toBe('2024-06-17'); expect(s.saved().progressive.snapshot).toEqual(committed); expect(s.revealNext).toHaveBeenCalledTimes(2);
 ui.unmount(); render(<RunWorkbench {...props} />); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(3)); expect(s.pending[2].request.operationId).toBe(s.pending[1].request.operationId);
 await act(async () => {s.complete(2,'2024-06-18');}); await screen.findByTestId('chart'); expect(s.saved().market).toBe('2024-06-18'); expect(s.saved().progressive.snapshot.reveals).toHaveLength(2); expect(s.saved().progressive.snapshot.reveals[0]).toEqual(committed.reveals[0]); expect(s.revealNext).toHaveBeenCalledTimes(3);
});

it.each(['pause', 'view', 'blur', 'focus', 'composition', 'leave', 'combination'] as const)('stops a sent target day after %s without scheduling another', async action => {
 const s = await setup(); const leave = vi.fn(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={leave} />); await screen.findByTestId('chart');
 fireEvent.change(screen.getByLabelText('指定展开至'), {target: {value:'2024-06-19'}}); fireEvent.click(screen.getByRole('button',{name:/^展开$/})); fireEvent.click(screen.getByRole('button',{name:'确认展开'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1));
 if (action === 'pause') fireEvent.click(screen.getByRole('button',{name:'暂停'}));
 if (action === 'view') { fireEvent.change(screen.getByLabelText('正在查看'), {target: {value:s.experiment.t0}}); await waitFor(() => expect(s.saved().viewRevision).toBeGreaterThan(0)); }
 if (action === 'blur') fireEvent.blur(window);
 if (action === 'focus') fireEvent.focusIn(screen.getByLabelText('指定展开至'));
 if (action === 'composition') fireEvent.compositionStart(screen.getByLabelText('指定展开至'));
 if (action === 'leave') fireEvent.click(screen.getByRole('button',{name:'实验列表'}));
 if (action === 'combination') fireEvent.click(screen.getByRole('button',{name: new RegExp(s.experiment.combinations[1].strategy.name)}));
 await act(async () => {s.success();}); await waitFor(() => expect(s.saved().market).toBe(s.first.marketThrough)); await act(async () => {await new Promise(resolve => setTimeout(resolve, 220));});
 expect(s.revealNext).toHaveBeenCalledTimes(1); if (action === 'view') expect(s.saved().view).toBe(s.experiment.t0); if (action === 'leave') expect(leave).toHaveBeenCalledTimes(1);
});
it('pauses in the interval between target days without dispatching the next day', async () => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart');
 fireEvent.change(screen.getByLabelText('指定展开至'), {target: {value:'2024-06-19'}}); fireEvent.click(screen.getByRole('button',{name:/^展开$/})); fireEvent.click(screen.getByRole('button',{name:'确认展开'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1));
 expect(screen.getByRole('button',{name:'暂停'})).toHaveClass('sw-primary'); expect(screen.getByRole('button',{name:'下一交易日'})).toBeDisabled(); expect(screen.getByLabelText('指定展开至')).toBeDisabled(); expect(screen.getByRole('button',{name:'展开'})).toBeDisabled();
 await act(async () => {s.success();}); await waitFor(() => expect(s.saved().market).toBe(s.first.marketThrough)); fireEvent.click(screen.getByRole('button',{name:'暂停'})); await act(async () => {await new Promise(resolve => setTimeout(resolve, 220));}); expect(s.revealNext).toHaveBeenCalledTimes(1);
});
it.each([0.5,1,2,4])('schedules playback at %sx', async speed => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart'); const timers = vi.spyOn(window,'setTimeout');
 fireEvent.change(screen.getByLabelText('速度'), {target:{value:String(speed)}}); expect(screen.getByLabelText('速度')).toHaveValue(String(speed)); expect(s.revealNext).not.toHaveBeenCalled(); expect(screen.getByRole('button',{name:'播放'})).toHaveClass('sw-primary'); fireEvent.click(screen.getByRole('button',{name:'播放'}));
 expect(screen.getByRole('button',{name:'暂停'})).toHaveClass('sw-primary'); expect(screen.getByRole('button',{name:'下一交易日'})).toBeDisabled(); expect(screen.getByLabelText('指定展开至')).toBeDisabled();
 expect(timers.mock.calls.some(([,delay]) => delay === 1000 / speed)).toBe(true); fireEvent.click(screen.getByRole('button',{name:'暂停'})); timers.mockRestore();
});
it('finishes exactly the selected target in serial full days', async () => {
 const s = await multiSetup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart');
 fireEvent.change(screen.getByLabelText('指定展开至'), {target:{value:'2024-06-18'}}); fireEvent.click(screen.getByRole('button',{name:/^展开$/})); fireEvent.click(screen.getByRole('button',{name:'确认展开'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1));
 await act(async () => {s.complete(0,'2024-06-17');}); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(2)); await act(async () => {s.complete(1,'2024-06-18');}); await waitFor(() => expect(s.saved().market).toBe('2024-06-18')); await act(async () => {await new Promise(resolve => setTimeout(resolve, 220));});
 expect(s.revealNext).toHaveBeenCalledTimes(2); expect(s.saved().progressive.snapshot.reveals.map((r: any) => r.day)).toEqual(['2024-06-17','2024-06-18']); expect(screen.getByRole('button',{name:/^展开$/})).toBeDisabled();
});
it.each(['view','blur','focus','composition','leave','combination'] as const)('stops target between committed days after %s', async action => {
 const s = await setup(); const leave = vi.fn(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={leave} />); await screen.findByTestId('chart');
 fireEvent.change(screen.getByLabelText('指定展开至'), {target:{value:'2024-06-19'}}); fireEvent.click(screen.getByRole('button',{name:/^展开$/})); fireEvent.click(screen.getByRole('button',{name:'确认展开'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); await act(async () => {s.success();}); await waitFor(() => expect(s.saved().market).toBe(s.first.marketThrough));
 if (action === 'view') fireEvent.change(screen.getByLabelText('正在查看'), {target:{value:s.experiment.t0}});
 if (action === 'blur') fireEvent.blur(window);
 if (action === 'focus') fireEvent.focusIn(screen.getByLabelText('指定展开至'));
 if (action === 'composition') fireEvent.compositionStart(screen.getByLabelText('指定展开至'));
 if (action === 'leave') fireEvent.click(screen.getByRole('button',{name:'实验列表'}));
 if (action === 'combination') fireEvent.click(screen.getByRole('button',{name:new RegExp(s.experiment.combinations[1].strategy.name)}));
 await act(async () => {await new Promise(resolve => setTimeout(resolve, 220));}); expect(s.revealNext).toHaveBeenCalledTimes(1); if (action === 'view') await waitFor(() => expect(s.saved().view).toBe(s.experiment.t0));
});

it('keeps a newer view error when an in-flight target day fails later', async () => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart');
 fireEvent.change(screen.getByLabelText('指定展开至'), {target:{value:'2024-06-19'}}); fireEvent.click(screen.getByRole('button',{name:/^展开$/})); fireEvent.click(screen.getByRole('button',{name:'确认展开'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1));
 lookbackControl.wrap = () => Promise.reject(Error('新回看失败')); fireEvent.change(screen.getByLabelText('正在查看'), {target:{value:s.experiment.t0}}); expect(await screen.findByRole('alert')).toHaveTextContent('新回看失败');
 await act(async () => {s.reject(Error('旧展开失败'));}); await act(async () => {await new Promise(resolve => setTimeout(resolve, 220));});
 expect(screen.getByRole('alert')).toHaveTextContent('新回看失败'); expect(screen.queryByText('旧展开失败')).not.toBeInTheDocument(); expect(s.revealNext).toHaveBeenCalledTimes(1); expect(screen.getByRole('button',{name:'播放'})).toBeInTheDocument();
});
it.each(['success','failure'] as const)('ignores old target %s after replacing the experiment', async outcome => {
 const s = await setup(); const other = await dynamicJourney(); const replacement = {...other.experiment, id:`${other.experiment.id}-target-new`, name:'目标新实验'}; const snapshot = structuredClone(other.t0); snapshot.experimentId = replacement.id; snapshot.ledger.experimentId = replacement.id; snapshot.ledger.books[0].assets[0].name = '目标新资产';
 const newReveal = vi.fn(async () => {throw Error('unexpected');}); const source: ProgressiveLedgerSource = {read: async () => validateRevealedLedger(snapshot, replacement), revealNext:newReveal};
 const ui = render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />); await screen.findByTestId('chart'); fireEvent.change(screen.getByLabelText('指定展开至'), {target:{value:'2024-06-19'}}); fireEvent.click(screen.getByRole('button',{name:/^展开$/})); fireEvent.click(screen.getByRole('button',{name:'确认展开'})); await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1));
 ui.rerender(<RunWorkbench experiment={replacement} ledgerSource={source} onCatalog={vi.fn()} />); await waitFor(() => expect(chart.props.assetName).toBe('目标新资产'));
 await act(async () => {if (outcome === 'success') s.success(); else s.reject(Error('旧展开失败'));}); await act(async () => {await new Promise(resolve => setTimeout(resolve, 220));});
 expect(chart.props.assetName).toBe('目标新资产'); expect(chart.props.visibleThrough).toBe(replacement.t0); expect(screen.queryByRole('alert')).not.toBeInTheDocument(); expect(s.revealNext).toHaveBeenCalledTimes(1); expect(newReveal).not.toHaveBeenCalled(); if (outcome === 'success') expect(s.saved().market).toBe(s.first.marketThrough);
});


it.each(['uncommitted', 'committed'] as const)('records opening metric during %s external advance', async mode => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />);
 fireEvent.click(await screen.findByRole('button', {name:'播放'}));
 await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1), {timeout:2500});
 if (mode === 'committed') s.commit();
 expect(s.remote().marketThrough).toBe(mode === 'committed' ? s.first.marketThrough : s.experiment.t0);
 fireEvent.click(screen.getByRole('button', {name:/^净资产.*口径详情/}));
 expect(screen.queryByRole('dialog', {name:/净资产 · 口径详情/})).not.toBeInTheDocument();
 expect(screen.getByText('正在读取口径')).toBeInTheDocument();
 expect(s.signal()?.aborted).toBe(true);
 if (mode === 'committed') {
  await act(async () => s.deliver());
  await waitFor(() => expect(s.saved().market).toBe(s.first.marketThrough));
  await waitFor(() => expect(s.saved().view).toBe(s.experiment.t0));
  expect(s.saved().combinations.every((c:any) => c.executionThrough === s.first.marketThrough && c.valuationThrough === s.first.marketThrough)).toBe(true);
  expect(await screen.findByRole('dialog', {name:/净资产 · 口径详情/})).toBeInTheDocument();
 } else {
  await act(async () => s.reject(new DOMException('aborted', 'AbortError')));
  expect(s.saved().market).toBe(s.experiment.t0);
  expect(s.saved().view).toBe(s.experiment.t0);
  expect(s.saved().progressive.pending).toBeTruthy();
  expect(await screen.findByRole('dialog', {name:/净资产 · 口径详情/})).toBeInTheDocument();
 }
 expect(screen.getByRole('button', {name:'播放'})).toBeInTheDocument();
});


it('cancels a pending metric open with Escape without reopening on receipt', async () => {
 const s=await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'播放'})); await waitFor(()=>expect(s.revealNext).toHaveBeenCalledTimes(1),{timeout:2500});
 s.commit(); fireEvent.click(screen.getByRole('button',{name:/^净资产.*口径详情/})); expect(screen.getByText('正在读取口径')).toBeInTheDocument();
 fireEvent.keyDown(document,{key:'Escape'}); await act(async()=>s.deliver());
 await waitFor(()=>expect(s.saved().market).toBe(s.first.marketThrough));
 expect(screen.queryByRole('dialog',{name:/净资产 · 口径详情/})).not.toBeInTheDocument();
});

it('recovers an aborted pending advance after reopening without moving the reading day', async () => {
 const s=await setup(); const props={experiment:s.experiment,ledgerSource:s.source,onCatalog:vi.fn()}; const ui=render(<RunWorkbench {...props}/>);
 fireEvent.click(await screen.findByRole('button',{name:'播放'})); await waitFor(()=>expect(s.revealNext).toHaveBeenCalledTimes(1),{timeout:2500});
 fireEvent.click(screen.getByRole('button',{name:/^净资产.*口径详情/})); await act(async()=>s.reject(new DOMException('aborted','AbortError')));
 await screen.findByRole('dialog',{name:/净资产 · 口径详情/}); expect(s.saved().viewRevision).toBeGreaterThan(s.saved().progressive.pending.baseRevision);
 ui.unmount(); render(<RunWorkbench {...props}/>); await waitFor(()=>expect(s.revealNext).toHaveBeenCalledTimes(2)); await act(async()=>s.success());
 await waitFor(()=>expect(s.saved().market).toBe(s.first.marketThrough)); expect(s.saved().view).toBe(s.experiment.t0);
});

it.each(['repeat','combination','view','leave'] as const)('invalidates a pending metric open on %s', async action => {
 const s=await setup(); const leave=vi.fn(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={leave}/>);
 fireEvent.click(await screen.findByRole('button',{name:'播放'})); await waitFor(()=>expect(s.revealNext).toHaveBeenCalledTimes(1),{timeout:2500});
 s.commit(); const trigger=screen.getByRole('button',{name:/^净资产.*口径详情/}); fireEvent.click(trigger); expect(screen.getByText('正在读取口径')).toBeInTheDocument();
 if(action==='repeat') fireEvent.click(trigger);
 if(action==='combination') fireEvent.click(screen.getByRole('button',{name:new RegExp(s.experiment.combinations[1].strategy.name)}));
 if(action==='view') fireEvent.change(screen.getByLabelText('正在查看'),{target:{value:s.experiment.t0}});
 if(action==='leave') fireEvent.click(screen.getByRole('button',{name:'实验列表'}));
 await act(async()=>s.deliver()); await waitFor(()=>expect(s.saved().market).toBe(s.first.marketThrough));
 expect(screen.queryByRole('dialog',{name:/净资产 · 口径详情/})).not.toBeInTheDocument();
});

it('does not overwrite a newer viewing intent while metric preparation waits', async () => {
 const s=await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'播放'})); await waitFor(()=>expect(s.revealNext).toHaveBeenCalledTimes(1),{timeout:2500});
 s.commit(); let release!:()=>void; lookbackControl.wrap=call=>new Promise((resolve,reject)=>{release=()=>void call().then(resolve,reject);});
 fireEvent.click(screen.getByRole('button',{name:/^净资产.*口径详情/})); await waitFor(()=>expect(release).toBeDefined());
 const {createRunRepository}=await vi.importActual<typeof import('../../lib/strategy-workbench/run-repository')>('../../lib/strategy-workbench/run-repository');
 const repo=createRunRepository(localStorage,s.experiment,async fn=>fn(),{ledgerSource:s.source}); const saved=s.saved(); await repo.lookback(s.experiment.t0,saved.revision,s.experiment.combinations[0].id);
 const newer=s.saved(); await act(async()=>release()); await act(async()=>s.deliver()); await waitFor(()=>expect(s.saved().market).toBe(s.first.marketThrough));
 expect(s.saved().viewRevision).toBe(newer.viewRevision); expect(screen.queryByRole('dialog',{name:/净资产 · 口径详情/})).not.toBeInTheDocument(); expect(await screen.findByRole('alert')).toBeInTheDocument();
});

it('does not write a stale viewing intent when metric preparation is cancelled during lookback', async () => {
 const s=await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'播放'})); await waitFor(()=>expect(s.revealNext).toHaveBeenCalledTimes(1),{timeout:2500});
 s.commit(); let release!:()=>void; lookbackControl.wrap=call=>new Promise((resolve,reject)=>{release=()=>void call().then(resolve,reject);});
 fireEvent.click(screen.getByRole('button',{name:/^净资产.*口径详情/})); await waitFor(()=>expect(release).toBeDefined()); const before=s.saved();
 fireEvent.keyDown(document,{key:'Escape'}); await act(async()=>release());
 expect(s.saved().viewRevision).toBe(before.viewRevision); expect(screen.queryByRole('dialog',{name:/净资产 · 口径详情/})).not.toBeInTheDocument();
});

it('opens only the latest metric when another card is selected during preparation', async () => {
 const s=await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'播放'})); await waitFor(()=>expect(s.revealNext).toHaveBeenCalledTimes(1),{timeout:2500});
 s.commit(); let release!:()=>void; let calls=0; lookbackControl.wrap=call=>{ if(++calls===1) return new Promise((resolve,reject)=>{release=()=>void call().then(resolve,reject);}); return call(); };
 fireEvent.click(screen.getByRole('button',{name:/^净资产.*口径详情/})); await waitFor(()=>expect(release).toBeDefined());
 fireEvent.click(screen.getByRole('button',{name:/^收益率.*口径详情/})); await act(async()=>release()); await act(async()=>s.deliver());
 expect(await screen.findByRole('dialog',{name:/收益率 · 口径详情/})).toBeInTheDocument(); expect(screen.queryByRole('dialog',{name:/净资产 · 口径详情/})).not.toBeInTheDocument();
});

it.each(['leave','view','combination','unmount'] as const)('cancels queued metric write on %s', async action => {
 const s=await setup(); const ui=render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'播放'})); await waitFor(()=>expect(s.revealNext).toHaveBeenCalledTimes(1),{timeout:2500}); s.commit();
 let release!:()=>void; let count=0; lookbackControl.wrap=call=>++count===1?new Promise((resolve,reject)=>{release=()=>void call().then(resolve,reject);}):call();
 fireEvent.click(screen.getByRole('button',{name:/^净资产.*口径详情/})); await waitFor(()=>expect(release).toBeDefined());
 if(action==='leave') fireEvent.click(screen.getByRole('button',{name:'实验列表'}));
 if(action==='view') { fireEvent.change(screen.getByLabelText('正在查看'),{target:{value:s.experiment.t0}}); await waitFor(()=>expect(count).toBe(2)); }
 if(action==='combination') fireEvent.click(screen.getByRole('button',{name:new RegExp(s.experiment.combinations[1].strategy.name)}));
 if(action==='unmount') ui.unmount();
 const before=s.saved(); await act(async()=>release()); expect(s.saved().viewRevision).toBe(before.viewRevision);
 await act(async()=>s.deliver()); await waitFor(()=>expect(s.saved().market).toBe(s.first.marketThrough));
});

it('disables advancement parameters at the completed boundary while retaining lookback', async () => {
 const s = await setup(); s.experiment.actualEnd = s.first.marketThrough;
 render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />);
 await screen.findByTestId('chart');
 expect(screen.getByLabelText('速度')).toBeEnabled();
 expect(screen.getByLabelText('指定展开至')).toBeEnabled();
 fireEvent.click(screen.getByRole('button', {name:'下一交易日'}));
 await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1));
 await act(async () => { s.success(); });
 await waitFor(() => expect(s.saved().market).toBe(s.first.marketThrough));
 expect(screen.getByLabelText('速度')).toBeDisabled();
 expect(screen.getByRole('button', {name:'播放'})).not.toHaveClass('sw-primary');
 expect(screen.getByLabelText('指定展开至')).toBeDisabled();
 expect(screen.getByRole('button', {name:'回看上一日'})).toBeEnabled();
 fireEvent.click(screen.getByRole('button', {name:'回看上一日'}));
 await waitFor(() => expect(s.saved().view).toBe(s.experiment.t0));
 expect(s.saved().market).toBe(s.first.marketThrough);
 expect(screen.getByLabelText('速度')).toBeDisabled();
});


it.each(['observe', 'result'] as const)('reserves %s regions during an initial read without exposing run values', async stage => {
 const s = await setup(); let release!: () => void;
 const source: ProgressiveLedgerSource = { ...s.source, read: async (...args) => { await new Promise<void>(resolve => { release = resolve; }); return s.source.read(...args); } };
 render(<RunWorkbench experiment={s.experiment} ledgerSource={source} initialStage={stage} onCatalog={vi.fn()} />);
 await screen.findByRole('status', {name: ''});
 expect(screen.getByText('正在读取实验…')).toBeInTheDocument();
 const loading = document.querySelector('.sw-run-loading')!;
 expect(loading).toHaveAttribute('aria-busy', 'true');
 expect(loading.querySelectorAll('.sw-loading-card')).toHaveLength(4);
 expect(loading.querySelector('.sw-loading-status')).toBeInTheDocument();
 expect(loading.querySelector('.sw-loading-main')).toBeInTheDocument();
 expect(loading.querySelector('.sw-loading-aside')).toBeInTheDocument();
 expect(loading.textContent).not.toContain(s.first.marketThrough);
 await waitFor(() => expect(release).toBeTypeOf('function'));
 await act(async () => release());
 await waitFor(() => expect(document.querySelector('.sw-run-loading')).not.toBeInTheDocument());
 expect(screen.getByRole('heading', {name: stage === 'result' ? '阶段结果' : '回测工作台'})).toBeInTheDocument();
});

it('keeps the shared chart date in its own stable caption when switching modes', async () => {
 const s = await setup(); render(<RunWorkbench experiment={s.experiment} ledgerSource={s.source} onCatalog={vi.fn()} />);
 await screen.findByTestId('chart');
 const common = screen.getByText(`当前查看日 ${s.experiment.t0} · 示例数据`);
 fireEvent.click(screen.getByRole('button', {name:'标的 K 线'}));
 expect(screen.getByText(`当前查看日 ${s.experiment.t0} · 示例数据`)).toBe(common);
 expect(common.parentElement?.querySelector('.sw-chart-caption-extra')).toBeInTheDocument();
});

it.each(['observe', 'result'] as const)('offers retry and return after a failed initial %s read', async stage => {
 const s = await setup(); let attempts = 0; const leave = vi.fn();
 const source: ProgressiveLedgerSource = { ...s.source, read: async (...args) => { if (++attempts === 1) throw Error('offline'); return s.source.read(...args); } };
 render(<RunWorkbench experiment={s.experiment} ledgerSource={source} initialStage={stage} onCatalog={leave} />);
 expect(await screen.findByRole('alert')).toHaveTextContent('实验读取失败');
 expect(screen.getByRole('button', {name:'实验列表'})).toBeEnabled();
 fireEvent.click(screen.getByRole('button', {name:'重新读取'}));
 await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
 expect(await screen.findByRole('heading', {name:stage === 'result' ? '阶段结果' : '回测工作台'})).toBeInTheDocument();
 expect(attempts).toBeGreaterThan(1); expect(leave).not.toHaveBeenCalled();
});


it('blocks advancement during and after historical lookback until returning to the selected combination cutoff', async () => {
 const s = await setup(); const props = { experiment: s.experiment, ledgerSource: s.source, onCatalog: vi.fn() };
 const ui = render(<RunWorkbench {...props} />);
 fireEvent.click(await screen.findByRole('button', {name:'下一交易日'}));
 await waitFor(() => expect(s.revealNext).toHaveBeenCalledTimes(1)); await act(async () => s.success());
 await waitFor(() => expect(s.saved().market).toBe(s.first.marketThrough));
 let release!: () => void; lookbackControl.wrap = call => new Promise((resolve, reject) => { release = () => void call().then(resolve, reject); });
 fireEvent.click(screen.getByRole('button', {name:'回看上一日'}));
 await waitFor(() => expect(release).toBeDefined());
 expect(screen.getByRole('button', {name:'下一交易日'})).toBeDisabled();
 expect(screen.getByRole('button', {name:'播放'})).toBeDisabled();
 await act(async () => release()); await waitFor(() => expect(s.saved().view).toBe(s.experiment.t0));
 lookbackControl.wrap = null;
 expect(screen.getByRole('button', {name:'下一交易日'})).toBeDisabled();
 expect(screen.getByRole('button', {name:'播放'})).toBeDisabled(); expect(screen.getByRole('button', {name:'播放'})).not.toHaveClass('sw-primary'); expect(screen.getByRole('button', {name:'返回最新日期'})).toHaveClass('sw-primary');
 expect(screen.getByLabelText('指定展开至')).toBeDisabled();
 expect(screen.getByRole('button', {name:'展开'})).toBeDisabled();
 const history = s.saved(); expect(history.market).toBe(s.first.marketThrough); expect(history.seenSources.length).toBeGreaterThan(0);
 fireEvent.click(screen.getByRole('button', {name:'下一交易日'})); fireEvent.click(screen.getByRole('button', {name:'播放'}));
 expect(s.revealNext).toHaveBeenCalledTimes(1);
 expect(screen.getAllByRole('button', {name:'返回最新日期'})).toHaveLength(1);
 fireEvent.click(screen.getByRole('button', {name:'返回最新日期'}));
 await waitFor(() => expect(s.saved().view).toBe(s.first.marketThrough));
 expect(s.saved().market).toBe(history.market); expect(s.saved().seenSources).toEqual(history.seenSources);
 expect(screen.getByRole('button', {name:'下一交易日'})).toBeEnabled();
 ui.unmount(); render(<RunWorkbench {...props} />); await screen.findByTestId('chart');
 expect(s.saved().market).toBe(history.market); expect(s.saved().view).toBe(s.first.marketThrough);
});
