import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createCatalog, strategyKey } from '../../lib/strategy-workbench/catalog';
const control = vi.hoisted(() => ({ mode: 'select' as 'select' | 'noCommon', pending: null as null | ((run: any) => void), started: false }));
vi.mock('../../lib/strategy-workbench/run-repository', async importOriginal => {
 const actual = await importOriginal<typeof import('../../lib/strategy-workbench/run-repository')>();
 return { ...actual, createRunRepository: (...args: Parameters<typeof actual.createRunRepository>) => {
   const repo = actual.createRunRepository(...args); const project = repo.project;
   return { ...repo, project: (...p: Parameters<typeof project>) => { const value = project(...p); return control.mode === 'noCommon' ? { ...value, intersection: null, combinations: value.combinations.map(c => ({...c, bars: c.bars.map(b => ({...b, value: null}))})) } : value; },
     selectResult: async () => { control.started = true; return new Promise(resolve => { control.pending = resolve; }); },
     markNoCommon: async () => { control.started = true; return new Promise(resolve => { control.pending = resolve; }); } };
 } };
});
vi.mock('./chart', () => ({ Chart: () => <div>图表</div> }));
vi.mock('./results', () => ({ ResultsView: () => <div>STALE RESULTS</div> }));
import { createRunRepository } from '../../lib/strategy-workbench/run-repository';
import { RunWorkbench } from './run-workbench';
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); control.started = false; control.pending = null; });
it.each(['select', 'noCommon'] as const)('ignores delayed %s result initialization after a newer observation load', async mode => {
 control.mode = mode;
 const catalog = createCatalog(localStorage, fn => fn()); let db = await catalog.read(); const key = strategyKey(db.strategies[0]);
 db = await catalog.saveDraft({ id: 'd', submissionKey: 's', name: '测试', step: 4, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [key], funds: { [key]: { capital: '1000', currency: 'CNY', feePercent: '0.1', slippagePercent: '0.2', shareRule: 'whole' } }, partial: false }, db.revision);
 const experiment = (await catalog.confirm('d', db.revision)).experiments[0];
 const view = render(<RunWorkbench experiment={experiment} catalog={catalog} onCatalog={vi.fn()} initialStage="result" />);
 await waitFor(() => expect(control.started).toBe(true));
 control.mode = 'select';
 view.rerender(<RunWorkbench experiment={experiment} catalog={catalog} onCatalog={vi.fn()} initialStage="observe" />);
 await screen.findByRole('button', { name: '更多' });
 const run = await createRunRepository(localStorage, experiment).get();
 await act(async () => { control.pending!(run); await Promise.resolve(); });
 expect(screen.queryByText('STALE RESULTS')).not.toBeInTheDocument();
 expect(screen.queryByText('无共同有效区间')).not.toBeInTheDocument();
 expect(screen.getByRole('button', { name: '更多' })).toBeInTheDocument();
});
