import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createCatalog, strategyKey } from '../../lib/strategy-workbench/catalog';
import { RunWorkbench } from './run-workbench';
vi.mock('./chart', () => ({ Chart: () => <div>图表</div> }));
afterEach(() => { cleanup(); localStorage.clear(); });
it('formats each summary while retaining complete capital and returning focus', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, fn => fn());
  let db = await repo.read();
  const keys = db.strategies.slice(0, 3).map(strategyKey);
  const amounts = ['99999999.999', '1500.127890123', '0.005'];
  db = await repo.saveDraft({ id:'capital', submissionKey:'capital', name:'测试', step:4, date:'2024-06-14', time:'15:00', timezone:'Asia/Shanghai', market:'A股', universe:'沪深300', duration:'1周', selected:keys, funds:Object.fromEntries(keys.map((k,i) => [k,{capital:amounts[i],currency:'CNY',feePercent:'0.12345678901',slippagePercent:'0.00000001987',shareRule:'whole' as const}])), partial:false }, db.revision);
  const experiment = (await repo.confirm('capital', db.revision)).experiments[0];
  const persisted = experiment.combinations.map(c => c.capital);
  experiment.combinations.push({ ...structuredClone(experiment.combinations[1]), id: 'third-capital', capital: 0.00000001987, strategy: { ...structuredClone(experiment.combinations[1].strategy), name: '第三组合' } });
  const original = experiment.combinations.map(c => c.capital);
  render(<RunWorkbench experiment={experiment} onCatalog={vi.fn()}/>);
  expect(await screen.findByRole('button', {name:/独立本金 10000.00万 CNY/})).toBeInTheDocument();
  expect(screen.getByRole('button', {name:/独立本金 1500.13 CNY/})).toBeInTheDocument();
  fireEvent.click(screen.getByRole('combobox',{name:'更多组合'}));
  expect(screen.getByRole('option',{name:/<0.01 CNY/})).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'统计指标'}));
  expect(screen.getByText('单组独立本金 10000.00万 CNY')).toBeInTheDocument();
  const trigger = screen.getByRole('button',{name:'查看完整本金'});
  fireEvent.click(trigger);
  const dialog = await screen.findByRole('dialog',{name:'锁定配置'});
  for (const [index, c] of experiment.combinations.entries()) {
    expect(within(dialog).getByRole('heading',{name:`${c.strategy.name} v${c.strategy.version}`})).toBeInTheDocument();
    const line = within(dialog).getByText(`本金 ${index === 2 ? '0.00000001987' : String(c.capital)} ${c.currency}`, { exact: false });
    expect(line).toBeVisible();
    expect(line).toHaveTextContent('费用 0.12345678901% · 滑点 0.00000001987%');
  }
  fireEvent.click(within(dialog).getByRole('button',{name:'返回'}));
  expect(trigger).toHaveFocus();
  expect(experiment.combinations.map(c => c.capital)).toEqual(original);
  expect((await repo.read()).experiments[0].combinations.map(c => c.capital)).toEqual(persisted);
  expect((await repo.read()).experiments[0].combinations.map(c => [c.feePercent, c.slippagePercent])).toEqual(persisted.map(() => [0.12345678901, 0.00000001987]));
});
