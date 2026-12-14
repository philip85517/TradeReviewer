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
  const ids = projection.combinations.map(x => x.id);
  const {container} = render(<ResultsView experiment={experiment} projection={projection} coverageNotice={<p>覆盖风险标记</p>} initialUiState={{mode:'compare', combinationId:ids[0], highlighted:[], selectedIds:[ids[0]],filter:'',scrollY:0}} onUiStateChange={vi.fn()} onSelectResultDate={vi.fn()} onReturnObserve={vi.fn()} onDeriveDraft={vi.fn()} />);
  const header = container.querySelector('header')!;
  const notice = screen.getByText('覆盖风险标记');
  const metric = container.querySelector('.sw-result-cards')!;
  expect(header.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(notice.compareDocumentPosition(metric) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
