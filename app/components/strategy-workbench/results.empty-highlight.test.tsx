import fixtureSnapshot from '../../../tests/fixtures/strategy-workbench/five-comparison.json';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createRunRepository } from '../../lib/strategy-workbench/run-repository';
import type { ResultProjection } from '../../lib/strategy-workbench/domain';
import { ResultsView } from './results';

afterEach(cleanup);
async function fixture(mode: 'result' | 'compare', values: (number | null)[], edit?: (projection: ResultProjection, experiment: any) => void) {
  const snapshot = structuredClone(fixtureSnapshot) as Record<string, string>;
  const experiment = JSON.parse(snapshot['tradereview.strategy-workbench.v12.catalog']).experiments.find((e: {name: string}) => e.name === '独立验收 五组比较');
  experiment.combinations[0].strategy.name = '甲';
  experiment.combinations[1].strategy.name = '乙';
  const repo = createRunRepository({getItem: key => snapshot[key] ?? null, setItem: vi.fn()}, experiment, async fn => fn());
  const run = await repo.get();
  const projection = repo.project(run, run.result!);
  const days = ['2024-06-14', '2024-06-17'];
  projection.resultThrough = days[values.length - 1];
  projection.combinations.forEach(c => {
    c.executionThrough = projection.resultThrough;
    c.valuationThrough = projection.resultThrough;
    c.bars = values.map((value, i) => ({day: days[i], value, cash: null, exposure: null, drawdown: null}));
  });
  edit?.(projection, experiment);
  const ids = projection.combinations.map(c => c.id);
  const changed = vi.fn();
  const view = render(<ResultsView experiment={experiment} projection={projection} initialUiState={{mode, combinationId: ids[0], highlighted: ids.slice(0, 2), selectedIds: ids.slice(0, 2), filter: '', scrollY: 0}} onUiStateChange={changed} onSelectResultDate={vi.fn()} onReturnObserve={vi.fn()} onDeriveDraft={vi.fn()} />);
  return {view, changed, ids};
}
const removeHighlights = () => {
  fireEvent.click(screen.getByRole('checkbox', {name: '高亮 甲'}));
  fireEvent.click(screen.getByRole('checkbox', {name: '高亮 乙'}));
};
it('offers highlighting when selected combinations have data, preserving selection and date through restoration', async () => {
  const {view, changed, ids} = await fixture('compare', [100000, 101000]);
  expect(view.container.querySelectorAll('svg.sw-result-chart circle')).toHaveLength(4);
  const date = screen.getByLabelText('结果截止');
  const originalDate = (date as HTMLInputElement).value;
  removeHighlights();
  expect(screen.getByText('选择高亮组合以显示曲线')).toBeInTheDocument();
  expect(screen.getByRole('checkbox', {name:'选择比较 甲'})).toBeChecked();
  expect(screen.getByRole('checkbox', {name:'选择比较 乙'})).toBeChecked();
  expect((date as HTMLInputElement).value).toBe(originalDate);
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({selectedIds: ids.slice(0, 2), highlighted: []}));
  fireEvent.click(screen.getByRole('checkbox', {name:'高亮 甲'}));
  expect(screen.queryByText('选择高亮组合以显示曲线')).not.toBeInTheDocument();
  expect(view.container.querySelectorAll('svg.sw-result-chart circle')).toHaveLength(2);
  expect((date as HTMLInputElement).value).toBe(originalDate);
});
it('keeps the no-data message when common dates have no drawable values', async () => {
  await fixture('compare', [null]);
  removeHighlights();
  expect(screen.getByText('此区间没有可用数据')).toBeInTheDocument();
  expect(screen.queryByText('选择高亮组合以显示曲线')).not.toBeInTheDocument();
});
it('keeps the no-common-range message and no-data chart when selected dates do not intersect', async () => {
  await fixture('compare', [100000], projection => { projection.combinations[1].bars[0].day = '2024-06-17'; });
  removeHighlights();
  expect(screen.getByText('未选择组合或没有共同有效估值日期，无法比较')).toBeInTheDocument();
  expect(screen.getByText('此区间没有可用数据')).toBeInTheDocument();
  expect(screen.queryByText('选择高亮组合以显示曲线')).not.toBeInTheDocument();
});
it('keeps ordinary result empty values distinct', async () => {
  await fixture('result', [null]);
  expect(screen.getByText('此区间没有可用数据')).toBeInTheDocument();
  expect(screen.queryByText('选择高亮组合以显示曲线')).not.toBeInTheDocument();
});
it('keeps no-data feedback when the highlighted selection itself has no drawable baseline', async () => {
  await fixture('compare', [100000, 101000], projection => { projection.combinations[0].bars[0].value = 0; });
  fireEvent.click(screen.getByRole('checkbox', {name: '高亮 乙'}));
  expect(screen.getByRole('checkbox', {name: '高亮 甲'})).toBeChecked();
  expect(screen.getByText('此区间没有可用数据')).toBeInTheDocument();
  expect(screen.queryByText('选择高亮组合以显示曲线')).not.toBeInTheDocument();
});
it('does not suggest highlighting when every selected baseline is zero', async () => {
  await fixture('compare', [0, 101000]);
  removeHighlights();
  expect(screen.getByText('此区间没有可用数据')).toBeInTheDocument();
  expect(screen.queryByText('选择高亮组合以显示曲线')).not.toBeInTheDocument();
});

it('shows expandable exact capital in comparison identity and table', async () => {
  await fixture('compare', [100, 101], (_projection, experiment) => { experiment.combinations[0].capital = 0.005; experiment.combinations[1].capital = 123.456789; });
  for (const [value, summary] of [['0.005', '<0.01'], ['123.456789', '123.46']]) {
    const buttons = screen.getAllByRole('button', {name: new RegExp(`本金 ${value} .*查看完整值`)});
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons[0]).toHaveTextContent(summary);
    fireEvent.click(buttons[0]);
    expect(screen.getByRole('dialog', {name:'本金完整值'})).toHaveTextContent(value);
    fireEvent.keyDown(document, {key:'Escape'});
    expect(screen.queryByRole('dialog', {name:'本金完整值'})).toBeNull();
  }
});

it('selects a result combination through the shared menu and cancels without changing the result', async () => {
  const {changed, ids} = await fixture('result', [100000, 101000]);
  const trigger = screen.getByRole('combobox', {name: '组合'});
  fireEvent.click(trigger);
  const options = within(screen.getByRole('listbox', {name: '组合'})).getAllByRole('option');
  expect(options[0]).toHaveAttribute('aria-selected', 'true');
  fireEvent.keyDown(trigger, {key: 'ArrowDown'});
  fireEvent.keyDown(trigger, {key: 'Escape'});
  expect(changed).not.toHaveBeenCalledWith(expect.objectContaining({combinationId: ids[1]}));
  fireEvent.click(trigger);
  fireEvent.click(within(screen.getByRole('listbox', {name: '组合'})).getAllByRole('option')[1]);
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({combinationId: ids[1], filter: ''}));
  expect(trigger).toHaveFocus();
});
