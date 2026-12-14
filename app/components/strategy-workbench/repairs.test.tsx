import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CatalogUI } from './catalog-ui';
import { RunWorkbench } from './run-workbench';
import { createCatalog, strategyKey } from '../../lib/strategy-workbench/catalog';
vi.mock('./chart', () => ({ Chart: () => <div>图表</div> }));
const serial = <T,>(fn: () => Promise<T>) => fn();
afterEach(() => { cleanup();
  localStorage.clear();
  sessionStorage.clear();

});
function locks() { Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() }
});
  }
async function draft(step: number) { locks();
  const repo = createCatalog(localStorage, serial);
  let db = await repo.read();
  const keys = db.strategies.slice(0, 2).map(strategyKey);
  db = await repo.saveDraft({ id: 'd', submissionKey: 'd', name: '测试草稿', step, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: keys, funds: Object.fromEntries(keys.map((k, i) => [k, { capital: String(1000 + i), currency: 'CNY', feePercent: '0.1', slippagePercent: '0.2', shareRule: 'whole' as const }])), partial: false }, db.revision);
  return { repo, db, keys };
  }
it('edits independent funds in selection and previews them read-only', async () => {
  Element.prototype.scrollIntoView = vi.fn();
  const { repo } = await draft(2);
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()}/>);
  fireEvent.click(await screen.findByText('继续编辑'));
  const inputs = screen.getAllByLabelText('独立本金');
  expect(inputs).toHaveLength(2);
  fireEvent.change(inputs[0], { target: { value: '' }
});
  expect(screen.getByText('下一步')).toBeDisabled();
  fireEvent.change(inputs[0], { target: { value: '5000' }
});
  const fees = screen.getAllByLabelText('费用 %');
  fireEvent.change(fees[0], { target: { value: '' }
});
  expect(screen.getByText('下一步')).toBeDisabled();
  fireEvent.change(fees[0], { target: { value: '0.1' }
});
  expect(inputs[1]).toHaveValue(1001);
  fireEvent.click(screen.getByText('下一步'));
  expect(screen.queryByLabelText('独立本金')).not.toBeInTheDocument();
  expect(screen.getByText(/5000/)).toBeInTheDocument();
  const previewTables = screen.getAllByRole('region', { name: /候选与持仓预览/ });
  expect(previewTables).toHaveLength(2);
  expect(previewTables.every(region => region.tabIndex === 0)).toBe(true);
  fireEvent.click(screen.getByText('保存草稿'));
  expect(await screen.findByText('草稿已保存')).toBeInTheDocument();
  const save = vi.spyOn(repo, 'saveDraft').mockRejectedValueOnce(new Error('保存失败'));
  fireEvent.click(screen.getByText('保存草稿'));
  expect(await screen.findByRole('alert')).toHaveTextContent('保存失败');
  expect(screen.queryByText('草稿已保存')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('保存草稿'));
  expect(await screen.findByText('草稿已保存')).toBeInTheDocument();
  save.mockRestore();
  fireEvent.click(screen.getByText('上一步'));
  fireEvent.change(screen.getAllByLabelText('独立本金')[0], { target: { value: '5001' } });
  fireEvent.click(screen.getByText('下一步'));
  expect(screen.queryByText('草稿已保存')).not.toBeInTheDocument();
  await waitFor(async () => {
  const saved = (await createCatalog(localStorage, serial).read()).drafts[0];
  expect(saved.funds[saved.selected[0]].capital).toBe('5000');
  expect(saved.funds[saved.selected[1]].capital).toBe('1001');

});

});
it('shows actual locked package capabilities', async () => {
  const { repo, db } = await draft(4);
  const saved = await repo.confirm('d', db.revision);
  const e = saved.experiments[0];
  e.combinations[0].strategy.packages[0].interfaceInput = '锁定输入';
  e.combinations[0].strategy.packages[0].warmup = undefined;
  const latest = await repo.read();
  latest.packages[0].interfaceInput = '库的新输入';
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(latest));
  render(<RunWorkbench experiment={e} onCatalog={vi.fn()}/>);
  fireEvent.click(await screen.findByRole('button', { name: '更多' }));
  fireEvent.click(screen.getByRole('button', { name: '锁定配置' }));
  fireEvent.click(screen.getAllByText('查看说明')[0]);
  expect(screen.getByText(/锁定输入/)).toBeInTheDocument();
  expect(screen.queryByText(/库的新输入/)).not.toBeInTheDocument();
  expect(screen.getByText(/预热：未提供/)).toBeInTheDocument();

});
it('compares concurrent configuration changes while retaining local input', async () => {
  locks();
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()}/>);
  fireEvent.click(await screen.findByRole('button', { name: '展开导航' }));
  fireEvent.click(screen.getByRole('button', { name: '策略库' }));
  fireEvent.click(screen.getAllByText('编辑')[0]);
  const input = screen.getByLabelText('排序');
  fireEvent.change(input, { target: { value: '本地排序' }
});
  await repo.saveStrategy({ ...db.strategies[0], version: '1.9', configuration: { ...db.strategies[0].configuration!, allocation: '远端仓位', rebalance: '远端再平衡' } }, db.revision);
  fireEvent.click(screen.getByRole('button', { name: '保存新版本' }));
  await waitFor(() => expect(screen.getByText(/远端仓位/)).toBeInTheDocument());
  expect(screen.getByText(/远端再平衡/)).toBeInTheDocument();
  expect(screen.getByRole('columnheader', {name:'编辑起始'})).toBeInTheDocument();
  expect(screen.getByRole('columnheader', {name:'当前输入'})).toBeInTheDocument();
  expect(screen.getByRole('columnheader', {name:'最新版本'})).toBeInTheDocument();
  expect(input).toHaveValue('本地排序');
  fireEvent.click(screen.getByRole('button', { name: '读取最新版本后保存同身份新版本' }));
  await waitFor(async () => {
  const latest = await repo.read();
  const saved = latest.strategies.find(s => s.version === '1.10');
  expect(saved?.configuration?.ranking).toBe('本地排序');

});

});

it('preserves capital detail keyboard handling and restores locked configuration scroll', async () => {
  const { repo, db, keys } = await draft(4);
  const amounts = ['1000.123456', '1001.987654'];
  const updated = await repo.saveDraft({ ...db.drafts[0], funds: Object.fromEntries(keys.map((key, i) => [key, { ...db.drafts[0].funds[key], capital: amounts[i] }])) }, db.revision);
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()}/>);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  const capital = screen.getByRole('button', { name: /本金 1000.123456 CNY，查看完整值/ });
  expect(capital).toHaveTextContent('1000.12');
  fireEvent.click(capital);
  const popup = screen.getByRole('dialog', { name: '本金完整值' });
  expect(popup).toHaveTextContent(amounts[0]);
  const close = popup.querySelector<HTMLButtonElement>('[aria-label=关闭本金详情]')!;
  const copy = popup.querySelector<HTMLButtonElement>('.wizard-capital-copy')!;
  expect(popup).toHaveFocus();
  fireEvent.keyDown(popup, { key: 'Tab', shiftKey: true });
  expect(copy).toHaveFocus();
  popup.focus(); fireEvent.keyDown(popup, { key: 'Tab' });
  expect(close).toHaveFocus();
  close.focus(); fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
  expect(copy).toHaveFocus();
  fireEvent.keyDown(copy, { key: 'Tab' });
  expect(close).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(capital).toHaveFocus();
  expect(screen.queryByRole('dialog', { name: '本金完整值' })).not.toBeInTheDocument();
  cleanup();
  const saved = await repo.confirm('d', updated.revision);
  const experiment = saved.experiments[0];
  render(<RunWorkbench experiment={experiment} onCatalog={vi.fn()}/>);
  fireEvent.click(await screen.findByRole('button', { name: '更多' }));
  fireEvent.click(screen.getByRole('button', { name: '锁定配置' }));
  const dialog = screen.getByRole('dialog', { name: '锁定配置' });
  const body = dialog.querySelector<HTMLElement>('.sw-overlay-body')!;
  for (const [i, combination] of experiment.combinations.entries()) {
    expect(within(dialog).getByRole('heading', { name: `${combination.strategy.name} v${combination.strategy.version}` })).toBeInTheDocument();
    expect(within(dialog).getByText(`本金 ${amounts[i]} CNY`, { exact: false })).toBeVisible();
  }
  body.scrollTop = 193;
  const trigger = within(dialog).getAllByText('查看说明')[1];
  fireEvent.click(trigger);
  expect(body.scrollTop).toBe(0);
  body.scrollTop = 80;
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(body.scrollTop).toBe(193);
  expect(within(dialog).getAllByText('查看说明')[1]).toHaveFocus();
});

it('returns to the saved locked configuration position', async () => {
  const { repo, db } = await draft(4);
  const saved = await repo.confirm('d', db.revision);
  render(<RunWorkbench experiment={saved.experiments[0]} onCatalog={vi.fn()}/>);
  fireEvent.click(await screen.findByRole('button', { name: '更多' }));
  fireEvent.click(screen.getByRole('button', { name: '锁定配置' }));
  const body = screen.getByRole('dialog', { name: '锁定配置' }).querySelector<HTMLElement>('.sw-overlay-body')!;
  body.scrollTop = 193;
  fireEvent.click(screen.getAllByText('查看说明')[1]);
  expect(body.scrollTop).toBe(0);
  body.scrollTop = 80;
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(body.scrollTop).toBe(193);
});
