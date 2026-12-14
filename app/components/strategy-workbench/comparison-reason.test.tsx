import fixtureSnapshot from '../../../tests/fixtures/strategy-workbench/five-comparison.json';
import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ResultsView } from './results';
import { createRunRepository } from '../../lib/strategy-workbench/run-repository';

afterEach(cleanup);
it('shows unselected valid combinations separately from invalid and insufficient comparisons', async () => {
  const snapshot = structuredClone(fixtureSnapshot) as Record<string, string>;
  const experiment = JSON.parse(snapshot['tradereview.strategy-workbench.v12.catalog']).experiments.find((e: {name:string}) => e.name === '独立验收 五组比较');
  const repo = createRunRepository({ getItem: key => snapshot[key] ?? null, setItem: vi.fn() }, experiment, async fn => fn());
  const run = await repo.get();
  const projection = repo.project(run, run.result!);
  projection.combinations[2].valid = false;
  projection.combinations[2].invalidReason = '真实失败原因';
  const ids = projection.combinations.map(x => x.id);
  render(<ResultsView experiment={experiment} projection={projection} initialUiState={{mode:'compare', combinationId:ids[0], highlighted:[], selectedIds:[ids[0],ids[1]],filter:'',scrollY:0}} onUiStateChange={vi.fn()} onSelectResultDate={vi.fn()} onReturnObserve={vi.fn()} onDeriveDraft={vi.fn()} />);
  expect(screen.getAllByText(/未选择比较/)).toHaveLength(2);
  expect(screen.getByText(/真实失败原因/, {selector:'.sw-compare-summary-detail'})).toBeInTheDocument();
  expect(screen.queryByText(/共同区间估值不足/, {selector:'.sw-compare-summary-detail'})).not.toBeInTheDocument();
});
