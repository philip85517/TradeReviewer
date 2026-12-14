import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { createCatalog } from '../../lib/strategy-workbench/catalog';
import { dynamicJourney } from '../../lib/strategy-workbench/progressive-ledger-test-fixtures';
import { validateRevealedLedger, type ProgressiveLedgerSource } from '../../lib/strategy-workbench/revealed-ledger';
const state = vi.hoisted(() => ({ mode: '' as '' | 'select' | 'noCommon', pending: null as null | ((value: any) => void), started: false, chart: null as any }));
vi.mock('../../lib/strategy-workbench/run-repository', async importOriginal => {
 const actual = await importOriginal<typeof import('../../lib/strategy-workbench/run-repository')>();
 return { ...actual, createRunRepository: (...args: Parameters<typeof actual.createRunRepository>) => {
  const repo = actual.createRunRepository(...args); const project = repo.project;
  return { ...repo, project: (...p: Parameters<typeof project>) => { const value = project(...p); return state.mode === 'noCommon' ? { ...value, intersection: null, combinations: value.combinations.map(c => ({...c, bars: c.bars.map(b => ({...b, value: null}))})) } : value; },
   selectResult: (...p: Parameters<typeof repo.selectResult>) => state.mode === 'select' ? (state.started = true, new Promise(resolve => { state.pending = resolve; })) : repo.selectResult(...p),
   markNoCommon: (...p: Parameters<typeof repo.markNoCommon>) => state.mode === 'noCommon' ? (state.started = true, new Promise(resolve => { state.pending = resolve; })) : repo.markNoCommon(...p) };
 } };
});
vi.mock('./chart', () => ({ Chart: (props: any) => { state.chart = props; return <div data-testid="chart" />; } }));
import { createRunRepository } from '../../lib/strategy-workbench/run-repository';
import { RunWorkbench } from './run-workbench';
beforeEach(() => { let tail = Promise.resolve(); Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_name: string, fn: () => Promise<unknown>) => { const result = tail.then(fn); tail = result.then(() => undefined, () => undefined); return result; } } }); });
afterEach(() => { cleanup(); localStorage.clear(); state.mode = ''; state.started = false; state.pending = null; state.chart = null; });
it('immediately replaces the old graph with loading when the same experiment gets a new source', async () => {
 const { experiment, t0 } = await dynamicJourney();
 const valid = validateRevealedLedger(t0, experiment);
 const source: ProgressiveLedgerSource = { read: async () => valid, revealNext: async () => { throw Error('unexpected'); } };
 let resolve!: (value: typeof valid) => void;
 const delayed: ProgressiveLedgerSource = { ...source, read: () => new Promise(r => { resolve = r; }) };
 const view = render(<RunWorkbench experiment={experiment} ledgerSource={source} onCatalog={vi.fn()} />);
 await screen.findByTestId('chart');
 view.rerender(<RunWorkbench experiment={experiment} ledgerSource={delayed} onCatalog={vi.fn()} />);
 expect(screen.queryByTestId('chart')).not.toBeInTheDocument();
 expect(screen.getByText('正在读取实验…')).toBeInTheDocument();
 await act(async () => { await Promise.resolve(); });
 await act(async () => { resolve(valid); });
 expect(await screen.findByTestId('chart')).toBeInTheDocument();
});
it.each(['resolve', 'reject'] as const)('ignores an old source read that later %ss after source replacement', async outcome => {
 const { experiment, t0, first } = await dynamicJourney();
 const valid = validateRevealedLedger(t0, experiment); const advanced = validateRevealedLedger(first, experiment);
 let finish!: (v: typeof valid) => void; let fail!: (e: Error) => void;
 const old: ProgressiveLedgerSource = { read: () => new Promise((resolve, reject) => { finish = resolve; fail = reject; }), revealNext: async () => { throw Error('unexpected'); } };
 const replacement: ProgressiveLedgerSource = { read: vi.fn(async () => advanced), revealNext: old.revealNext };
 const view = render(<RunWorkbench experiment={experiment} ledgerSource={old} onCatalog={vi.fn()} />);
 await act(async () => { await Promise.resolve(); await Promise.resolve(); });
 view.rerender(<RunWorkbench experiment={experiment} ledgerSource={replacement} onCatalog={vi.fn()} />);
 await act(async () => { if (outcome === 'resolve') finish(valid); else fail(Error('old failure')); });
 expect(await screen.findByTestId('chart')).toBeInTheDocument();
 expect(replacement.read).toHaveBeenCalled(); expect(screen.getAllByText(new RegExp(experiment.name)).length).toBeGreaterThan(0);
 expect(screen.getByText(new RegExp(`行情已展开至 ${first.marketThrough}`))).toBeInTheDocument();
 expect(state.chart.visibleThrough).toBe(outcome === 'resolve' ? experiment.t0 : first.marketThrough);
 expect(state.chart.assetName).toBe(t0.ledger.books[0].assets[0].name);
 const book = first.ledger.books[0]; expect(state.chart.assetBars).toEqual(book.quotes.filter(q => q.assetId === book.assets[0].id && q.day <= state.chart.visibleThrough).map(q => ({ day: q.day, value: q.close })));
 expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
it.each(['resolve', 'reject'] as const)('ignores old read %s after changing experiment', async outcome => {
 const { experiment, t0 } = await dynamicJourney();
 const next = { ...experiment, id: `${experiment.id}-next`, name: '新实验' };
 const nextSnapshot = structuredClone(t0); nextSnapshot.experimentId = next.id; nextSnapshot.ledger.experimentId = next.id; nextSnapshot.ledger.books[0].assets[0].name = '新来源资产';
 const oldValue = validateRevealedLedger(t0, experiment); const nextValue = validateRevealedLedger(nextSnapshot, next);
 let finish!: (v: typeof oldValue) => void; let fail!: (e: Error) => void;
 const old: ProgressiveLedgerSource = { read: () => new Promise((resolve, reject) => { finish = resolve; fail = reject; }), revealNext: async () => { throw Error('unexpected'); } };
 const replacement: ProgressiveLedgerSource = { read: vi.fn(async () => nextValue), revealNext: old.revealNext };
 const ui = render(<RunWorkbench experiment={experiment} ledgerSource={old} onCatalog={vi.fn()} />);
 await act(async () => { await Promise.resolve(); await Promise.resolve(); });
 ui.rerender(<RunWorkbench experiment={next} ledgerSource={replacement} onCatalog={vi.fn()} />);
 expect(screen.getByText('正在读取实验…')).toBeInTheDocument();
 await act(async () => { if (outcome === 'resolve') finish(oldValue); else fail(Error('old failure')); });
 expect(await screen.findByTestId('chart')).toBeInTheDocument();
 expect(replacement.read).toHaveBeenCalled(); expect(screen.getAllByText(/新实验/).length).toBeGreaterThan(0);
 expect(state.chart.assetName).toBe('新来源资产'); expect(state.chart.visibleThrough).toBe(next.t0);
 expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
it('does not call the parent after unmount during initial read', async () => {
 const { experiment, t0 } = await dynamicJourney(); const value = validateRevealedLedger(t0, experiment);
 let finish!: (v: typeof value) => void; const callback = vi.fn(); const base = createCatalog(localStorage, fn => fn()); const read = vi.fn(() => base.read()); const catalog = { ...base, read };
 const source: ProgressiveLedgerSource = { read: () => new Promise(resolve => { finish = resolve; }), revealNext: async () => { throw Error('unexpected'); } };
 const ui = render(<RunWorkbench experiment={experiment} ledgerSource={source} catalog={catalog} onCatalog={callback} />);
 await act(async () => { await Promise.resolve(); await Promise.resolve(); }); ui.unmount();
 await act(async () => { finish(value); }); expect(callback).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled(); expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it.each(['resolve', 'reject'] as const)('ignores a delayed catalog read %s after replacing the catalog', async outcome => {
 const journey = await dynamicJourney(); const experiment = { ...journey.experiment, seenSources: [{ action: 'advance' as const, experimentId: 'origin', sourceId: 'origin', through: '2024-06-17' }] }; const value = validateRevealedLedger(journey.t0, experiment);
 const base = createCatalog(localStorage, fn => fn()); const data = await base.read();
 const oldData = { ...data, experiments: [{ ...experiment, id: 'origin', name: '旧来源实验' }] }; const newData = { ...data, experiments: [{ ...experiment, id: 'origin', name: '新来源实验' }] };
 let finish!: (v: typeof data) => void; let fail!: (e: Error) => void; let started = false;
 const old = { ...base, read: () => { started = true; return new Promise<typeof data>((resolve, reject) => { finish = resolve; fail = reject; }); } };
 const replacement = { ...base, read: vi.fn(async () => newData) };
 const source: ProgressiveLedgerSource = { read: async () => value, revealNext: async () => { throw Error('unexpected'); } };
 const ui = render(<RunWorkbench experiment={experiment} catalog={old} ledgerSource={source} onCatalog={vi.fn()} />);
 await act(async () => { while (!started) await new Promise(resolve => setTimeout(resolve, 0)); });
 ui.rerender(<RunWorkbench experiment={experiment} catalog={replacement} ledgerSource={source} onCatalog={vi.fn()} />);
 expect(screen.getByText('正在读取实验…')).toBeInTheDocument();
 expect(await screen.findByTestId('chart')).toBeInTheDocument();
 await act(async () => { if (outcome === 'resolve') finish(oldData); else fail(Error('old catalog failure')); });
 expect(screen.getByTestId('chart')).toBeInTheDocument(); expect(replacement.read).toHaveBeenCalled();
 expect(screen.getAllByText(new RegExp(experiment.name)).length).toBeGreaterThan(0); expect(screen.getByText(/新来源实验/)).toBeInTheDocument();
 expect(screen.queryByText(/旧来源实验/)).not.toBeInTheDocument(); expect(state.chart.visibleThrough).toBe(experiment.t0);
 expect(state.chart.assetName).toBe(journey.t0.ledger.books[0].assets[0].name); expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
it.each(['select', 'noCommon'] as const)('ignores delayed initial %s restore after replacing the source', async mode => {
 const { experiment, t0 } = await dynamicJourney(); const value = validateRevealedLedger(t0, experiment);
 const source: ProgressiveLedgerSource = { read: async () => value, revealNext: async () => { throw Error('unexpected'); } };
 const nextSource = { ...source }; const stage = vi.fn(); state.mode = mode;
 const ui = render(<RunWorkbench experiment={experiment} ledgerSource={source} onCatalog={vi.fn()} onStageChange={stage} initialStage="result" />);
 await waitFor(() => expect(state.started).toBe(true));
 const pending = state.pending!; state.mode = '';
 ui.rerender(<RunWorkbench experiment={experiment} ledgerSource={nextSource} onCatalog={vi.fn()} onStageChange={stage} initialStage="observe" />);
 expect(await screen.findByTestId('chart')).toBeInTheDocument();
 const run = await createRunRepository(localStorage, experiment, undefined, { ledgerSource: nextSource }).get();
 await act(async () => { pending(run); });
 expect(screen.getByTestId('chart')).toBeInTheDocument(); expect(screen.queryByText('无共同有效区间')).not.toBeInTheDocument();
 expect(screen.queryByRole('alert')).not.toBeInTheDocument(); expect(stage).not.toHaveBeenCalled();
});
it('does not save old chart ranges or preferences to the replacement experiment', async () => {
 const { experiment, t0 } = await dynamicJourney(); const next = { ...experiment, id: `${experiment.id}-next`, name: '新实验' };
 const snapshot = structuredClone(t0); snapshot.experimentId = next.id; snapshot.ledger.experimentId = next.id;
 const source: ProgressiveLedgerSource = { read: async () => validateRevealedLedger(t0, experiment), revealNext: async () => { throw Error('unexpected'); } };
 const nextSource: ProgressiveLedgerSource = { ...source, read: async () => validateRevealedLedger(snapshot, next) };
 const ui = render(<RunWorkbench experiment={experiment} ledgerSource={source} onCatalog={vi.fn()} />);
 await screen.findByTestId('chart');
 act(() => { state.chart.onPeriodRange('day', { from: 123, to: 456 }); });
 ui.rerender(<RunWorkbench experiment={next} ledgerSource={nextSource} onCatalog={vi.fn()} />);
 expect(screen.getByText('正在读取实验…')).toBeInTheDocument(); await screen.findByTestId('chart');
 await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
 const saved = JSON.parse(localStorage.getItem(`tradereview.strategy-workbench.v12.view.${next.id}`)!);
 expect(saved.ranges).toEqual({}); expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('prevents old get from starting catalog read when it settles at replacement commit', async () => {
 const { experiment, t0 } = await dynamicJourney(); const value = validateRevealedLedger(t0, experiment);
 let finish!: (v: typeof value) => void; let started = false;
 const oldSource: ProgressiveLedgerSource = { read: () => { started = true; return new Promise(resolve => { finish = resolve; }); }, revealNext: async () => { throw Error('unexpected'); } };
 const newSource = { ...oldSource, read: vi.fn(async () => value) };
 const base = createCatalog(localStorage, fn => fn()); const oldRead = vi.fn(() => base.read()); const oldCatalog = { ...base, read: oldRead }; const newCatalog = { ...base };
 function App({ replace }: { replace: boolean }) {
  useLayoutEffect(() => { if (replace) finish(value); }, [replace]);
  return <RunWorkbench experiment={experiment} ledgerSource={replace ? newSource : oldSource} catalog={replace ? newCatalog : oldCatalog} onCatalog={vi.fn()} />;
 }
 const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
 flushSync(() => root.render(<App replace={false} />));
 await waitFor(() => expect(started).toBe(true));
 root.render(<App replace />);
 await waitFor(() => expect(newSource.read).toHaveBeenCalled());
 expect(oldRead).not.toHaveBeenCalled(); expect(container.querySelector('[data-testid="chart"]')).not.toBeNull();
 flushSync(() => root.unmount()); container.remove();
});
