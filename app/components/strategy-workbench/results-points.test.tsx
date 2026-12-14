import fixtureSnapshot from '../../../tests/fixtures/strategy-workbench/five-comparison.json';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ResultsView } from './results';
import type { ExperimentSnapshot, ResultProjection } from '../../lib/strategy-workbench/domain';
import { createRunRepository } from '../../lib/strategy-workbench/run-repository';
afterEach(cleanup);
async function fixture(mode: 'result' | 'compare', values: (number | null)[], beforeRender?: (experiment: ExperimentSnapshot, projection: ResultProjection) => void) {
  const snapshot = structuredClone(fixtureSnapshot) as Record<string, string>;
  const experiment = JSON.parse(snapshot['tradereview.strategy-workbench.v12.catalog']).experiments.find((e: {name:string}) => e.name === '独立验收 五组比较');
  const repo = createRunRepository({getItem: key => snapshot[key] ?? null, setItem: vi.fn()}, experiment, async fn => fn());
  const run = await repo.get(); const projection = repo.project(run, run.result!);
  const days=['2024-06-14','2024-06-17','2024-06-18']; projection.resultThrough=days[values.length-1];
  projection.combinations.forEach(c => {c.executionThrough=projection.resultThrough; c.valuationThrough=projection.resultThrough; c.bars=values.map((value,i)=>({day:days[i],value,cash:null,exposure:null,drawdown:null}));});
  beforeRender?.(experiment, projection);
  const ids=projection.combinations.map(c=>c.id); const changed=vi.fn();
  const view=render(<ResultsView experiment={experiment} projection={projection} initialUiState={{mode,combinationId:ids[0],highlighted:ids.slice(0,2),selectedIds:ids.slice(0,2),filter:'',scrollY:0}} onUiStateChange={changed} onSelectResultDate={vi.fn()} onReturnObserve={vi.fn()} onDeriveDraft={vi.fn()}/>);
  return {view,changed,ids,experiment,projection};
}
it('keeps the cutoff reset notice in the status and clears it after changing the range', async () => {
  const { view, changed, ids, experiment, projection } = await fixture('result', [100000, 101000, 102000]);
  fireEvent.change(screen.getByLabelText('事件起始'), {target:{value:'2024-06-18'}});
  const earlier = {...projection, resultThrough:'2024-06-17'};
  view.rerender(<ResultsView experiment={experiment} projection={earlier} initialUiState={{mode:'result',combinationId:ids[0],highlighted:ids.slice(0,2),filter:'',scrollY:0}} onUiStateChange={changed} onSelectResultDate={vi.fn()} onReturnObserve={vi.fn()} onDeriveDraft={vi.fn()} />);
  const notice = screen.getByRole('status', {name:''});
  expect(notice).toHaveTextContent('结果已生成 · 事件区间已重置');
  expect(notice.closest('.sw-result-status')).not.toBeNull();
  expect(screen.getByLabelText('事件起始')).toHaveValue('2024-06-14');
  fireEvent.change(screen.getByLabelText('事件起始'), {target:{value:'2024-06-17'}});
  expect(screen.queryByText('结果已生成 · 事件区间已重置')).not.toBeInTheDocument();
});
it('shows a focusable non-action result point on a one-day chart', async()=>{const {view}=await fixture('result',[100000]);const points=view.container.querySelectorAll('svg.sw-result-chart circle');expect(points).toHaveLength(1);expect(points[0]).toHaveAttribute('role','img');expect(points[0]).toHaveAttribute('tabindex','0');});
it('shows selectable, distinct series points on a one-day comparison', async()=>{const {view,changed,ids}=await fixture('compare',[100000]);const points=view.container.querySelectorAll('svg.sw-result-chart circle');expect(points).toHaveLength(2);fireEvent.click(points[0]);expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({combinationId:ids[1]}));fireEvent.keyDown(view.container.querySelectorAll('svg.sw-result-chart circle')[0],{key:'Enter'});expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({combinationId:ids[0]}));});
it('shows isolated points without connecting across missing values', async()=>{const {view}=await fixture('result',[100000,null,101000]);expect(view.container.querySelectorAll('svg.sw-result-chart circle')).toHaveLength(2);expect(view.container.querySelector('svg.sw-result-chart path')?.getAttribute('d')).not.toContain('L');});
it('keeps a continuous multi-day line and a real empty state', async()=>{const {view}=await fixture('result',[100000,101000]);expect(view.container.querySelector('svg.sw-result-chart path')?.getAttribute('d')).toContain('L');cleanup();await fixture('result',[null]);expect(screen.getByText('此区间没有可用数据')).toBeInTheDocument();});
it('places a constant single value at the matching vertical tick', async()=>{const {view}=await fixture('result',[100000]);const point=view.container.querySelector('svg.sw-result-chart circle')!;expect(Number(point.getAttribute('cy'))).toBe(170);});
it('shows a date and exact point value on hover and keyboard focus', async()=>{const {view}=await fixture('result',[100000]);const point=view.container.querySelector('svg.sw-result-chart circle')!;fireEvent.mouseEnter(point);expect(screen.getByRole('status').textContent).toContain('2024-06-14');expect(screen.getByRole('status').textContent).toContain('1.0000');fireEvent.mouseLeave(point);fireEvent.focus(point);expect(screen.getByRole('status').textContent).toContain('1.0000');});
it('presents comparison as metric rows with each combination retaining its controls', async()=>{await fixture('compare',[100000,101000]);const table=screen.getByRole('table');expect(table.querySelector('thead th')?.textContent).toBe('指标');expect(screen.getByRole('rowheader',{name:'累计收益'})).toBeInTheDocument();expect(screen.getByRole('rowheader',{name:/最大回撤/})).toBeInTheDocument();expect(screen.getByRole('rowheader',{name:/费用（截至/})).toBeInTheDocument();expect(screen.getAllByRole('checkbox',{name:/选择比较/})).toHaveLength(5);});

const cells = (name: string | RegExp) => Array.from(screen.getByRole('rowheader', {name}).closest('tr')!.querySelectorAll('td')).map(cell => cell.textContent);
it('keeps the dashed comparison visible over a coincident solid line when either is selected', async () => {
  const {view, changed, ids} = await fixture('compare', [100000, 101000]);
  const curves = () => view.container.querySelectorAll('svg.sw-result-chart path');
  const [solid, dashed] = curves();
  expect(solid.getAttribute('d')).toBe(dashed.getAttribute('d'));
  expect(solid).not.toHaveAttribute('stroke-dasharray');
  expect(dashed).toHaveAttribute('stroke-dasharray');
  fireEvent.click(dashed);
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({combinationId: ids[1]}));
  expect(curves()[1]).toHaveAttribute('aria-pressed', 'true');
  fireEvent.keyDown(curves()[0], {key: 'Enter'});
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({combinationId: ids[0]}));
  expect(curves()[1]).toHaveAttribute('stroke-dasharray');
});
it('shows ordered two-combination return difference and retains an unselected invalid combination', async () => {
  await fixture('compare', [100000, 101000], (experiment, projection) => {
    experiment.combinations[0].strategy.name = '甲'; experiment.combinations[1].strategy.name = '乙'; experiment.combinations[2].strategy.name = '丙';
    projection.combinations[1].bars[1].value = 103000;
    projection.combinations[2].valid = false; projection.combinations[2].invalidReason = '行情缺失';
  });
  expect(screen.getByRole('columnheader', {name:'差值（甲 − 乙）'})).toBeInTheDocument();
  const returns = cells('累计收益');
  expect(returns[0]).toBe('1%'); expect(returns[1]).toBe('3%'); expect(returns.at(-1)).toBe('-2 百分点');
  expect(screen.getByRole('columnheader', {name:/丙/})).toBeInTheDocument();
  expect(cells('有效范围 / 状态')[2]).toContain('行情缺失');
  expect(screen.getByRole('checkbox', {name:'选择比较 丙'})).not.toBeChecked();
  fireEvent.click(screen.getByRole('checkbox', {name:'选择比较 乙'}));
  expect(screen.getByRole('columnheader', {name:'差值（需选择两个组合）'})).toBeInTheDocument();
  expect(cells('累计收益')).toHaveLength(returns.length);
  expect(cells('累计收益').at(-1)).toBe('—');
  fireEvent.click(screen.getByRole('checkbox', {name:'选择比较 乙'}));
  expect(cells('累计收益').at(-1)).toBe('-2 百分点');
});
it('shows unknown return and difference when one baseline is zero', async () => {
  await fixture('compare', [100000, 101000], (_experiment, projection) => { projection.combinations[1].bars[0].value = 0; });
  const returns = cells('累计收益'); expect(returns[0]).toBe('1%'); expect(returns[1]).toBe('—'); expect(returns.at(-1)).toBe('—');
});
it('does not compare fees in different currencies or replace unknown values with zero', async () => {
  await fixture('compare', [100000, 101000], (experiment, projection) => {
    experiment.combinations[0].currency = 'CNY'; experiment.combinations[1].currency = 'USD';
    projection.combinations[0].metrics.fee = 10; projection.combinations[1].metrics.fee = 5;
    projection.combinations[0].metrics.drawdownPercent = null; projection.combinations[1].metrics.drawdownPercent = -2;
  });
  const fees = cells(/费用（截至/); expect(fees[0]).toBe('10.00 CNY'); expect(fees[1]).toBe('5.00 USD'); expect(fees.at(-1)).toBe('—');
  const drawdown = cells(/最大回撤（截至/); expect(drawdown[0]).toBe('—'); expect(drawdown[1]).toBe('-2%'); expect(drawdown.at(-1)).toBe('—');
});
it('selects a combination from its matrix column and updates its legend', async () => {
  await fixture('compare', [100000, 101000], (experiment) => { experiment.combinations[0].strategy.name = '甲'; experiment.combinations[1].strategy.name = '乙'; });
  const row = screen.getByRole('rowheader', {name:'操作'}).closest('tr')!;
  const second = row.querySelectorAll('td')[1];
  const button = Array.from(second.querySelectorAll('button')).find(item => item.textContent === '选择组合')!;
  expect(button).toBeDefined(); fireEvent.click(button);
  expect(button).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', {name:'乙', pressed:true})).toBeInTheDocument();
});
it('marks the current combination column throughout the matrix when selection changes', async () => {
  const {view} = await fixture('compare', [100000, 101000], experiment => { experiment.combinations[0].strategy.name = '甲'; experiment.combinations[1].strategy.name = '乙'; });
  const table = screen.getByRole('table');
  expect(screen.getByRole('columnheader', {name:'甲 v1.4'})).toHaveAttribute('aria-current', 'true');
  const operation = screen.getByRole('rowheader', {name:'操作'}).closest('tr')!;
  fireEvent.click(operation.querySelectorAll('td')[1].querySelector('button')!);
  expect(screen.getByRole('columnheader', {name:'乙 v2.1'})).toHaveAttribute('aria-current', 'true');
  expect(screen.getByRole('columnheader', {name:'甲 v1.4'})).not.toHaveAttribute('aria-current');
  for (const row of Array.from(table.querySelectorAll('tbody tr'))) {
    expect(row.querySelectorAll('td')[1]).toHaveAttribute('data-selected', 'true');
    expect(row.querySelectorAll('td')[0]).not.toHaveAttribute('data-selected', 'true');
  }
  expect(view.container.querySelector('.sw-chart-legend button[aria-pressed="true"]')).toHaveTextContent('乙');
});

it('renders result amounts with currency and two decimals while preserving unknown', async () => {
  await fixture('result', [100000], (experiment, projection) => {
    experiment.combinations[0].currency = 'CNY';
    Object.assign(projection.combinations[0].metrics, {fee:3, cash:90000, holdingsValue:null, unknownReason:'估值缺失'});
  });
  expect(screen.getAllByText('3.00 CNY').length).toBeGreaterThan(0);
  expect(screen.getByText('90,000.00 CNY')).toBeInTheDocument();
  expect(screen.getAllByText(/估值缺失/).length).toBeGreaterThan(0);
});
it('restores position and focus only when return context requests it', async()=>{
  const snapshot = structuredClone(fixtureSnapshot) as Record<string, string>;
  const experiment = JSON.parse(snapshot['tradereview.strategy-workbench.v12.catalog']).experiments.find((e: {name:string}) => e.name === '独立验收 五组比较');
  const repo = createRunRepository({getItem: key => snapshot[key] ?? null, setItem: vi.fn()}, experiment, async fn => fn());
  const run = await repo.get(); const projection = repo.project(run, run.result!);
  const container = document.createElement('div'); container.dataset.strategyScroll = ''; document.body.appendChild(container);
  const initialUiState = {mode:'result' as const, combinationId:projection.combinations[0].id, highlighted:[], filter:'', scrollY:115, focusId:'result-observe'};
  const props = {experiment, projection, initialUiState, onUiStateChange:vi.fn(), onSelectResultDate:vi.fn(), onReturnObserve:vi.fn(), onDeriveDraft:vi.fn()};
  let scrollPosition = 50; const writes = vi.fn((value: number) => { scrollPosition = value; });
  Object.defineProperty(container, 'scrollTop', {configurable:true, get: () => scrollPosition, set: writes});
  const focus = vi.spyOn(HTMLElement.prototype, 'focus');
  const first = render(<ResultsView {...props} restorePosition={false}/>);
  expect(container.scrollTop).toBe(50); expect(writes).not.toHaveBeenCalled(); expect(focus).not.toHaveBeenCalled(); first.unmount();
  render(<ResultsView {...props} restorePosition />);
  expect(container.scrollTop).toBe(115); expect(writes).toHaveBeenCalledWith(115); expect(focus).toHaveBeenCalledWith({preventScroll:true});
  focus.mockRestore(); container.remove();
});
it('formats point readouts consistently for hover, focus and accessible labels', async()=>{
  const {view}=await fixture('result',[100000], (_experiment, projection) => {
    projection.combinations[0].bars[0].value = 100092.933937;
  });
  const point=view.container.querySelector('svg.sw-result-chart circle')!;
  fireEvent.mouseEnter(point);
  expect(screen.getByRole('status').textContent).not.toContain('1.00092933937');
  expect(point.getAttribute('aria-label')).toBe(screen.getByRole('status').textContent);
  fireEvent.focus(point);
  expect(point.querySelector('title')?.textContent).toBe(screen.getByRole('status').textContent);
});

it.each(['result', 'compare'] as const)('places a single date under the point in %s', async mode => {
  const {view} = await fixture(mode, [100000]);
  const svg = view.container.querySelector('svg.sw-result-chart')!;
  const labels = Array.from(svg.querySelectorAll('text')).filter(x => x.textContent === '2024-06-14');
  expect(labels).toHaveLength(1);
  expect(labels[0].getAttribute('x')).toBe(svg.querySelector('circle')!.getAttribute('cx'));
});
it('keeps small signed values and exact fee configuration in comparison', async () => {
  await fixture('compare', [100000, 101000], (experiment, projection) => {
    experiment.combinations[0].feePercent = 0.00123;
    projection.combinations[0].metrics.drawdownPercent = -0.00123;
    projection.combinations[1].metrics.drawdownPercent = 0;
  });
  const row = screen.getByRole('rowheader', {name:/最大回撤（截至/}).closest('tr')!;
  expect(row.querySelector('td span')).toHaveTextContent('-<0.01%');
  expect(row.querySelector('td span')).toHaveClass('sw-negative');
  expect(row.querySelector('td span')).toHaveAttribute('title', '约 -0.00123%');
  expect(cells('费用 / 滑点配置')[0]).toContain('<0.01%');
  const details = screen.getByText('资金与收益口径说明').closest('details')!;
  expect(details).toHaveTextContent('费用 0.00123%');
});
