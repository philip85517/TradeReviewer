import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CatalogUI } from './catalog-ui';
import { createCatalog } from '../../lib/strategy-workbench/catalog';

const serial = <T,>(fn: () => Promise<T>) => fn();
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); });

it('selects and removes three strategies independently, retaining funds through an empty search', async () => {
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  const base = db.strategies[0];
  db.strategies = [0, 1, 2].map(i => ({ ...base, id: `layer2-${i}`, name: `测试策略${i}`, version: '1.0' }));
  db.strategies[2].previewStatus = 'empty';
  db.drafts.push({ id: 'layer2', submissionKey: 'layer2', name: '选择测试', step: 2, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [], funds: {}, partial: false });
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  expect(screen.getAllByText('示例日线 · 可运行')).toHaveLength(2);
  expect(screen.getByText('示例日线 · 可运行，暂无候选，保留现金')).toBeInTheDocument();
  for (let i = 0; i < 3; i++) {
    const box = screen.getByRole('checkbox', { name: `选择 测试策略${i} v1.0` });
    fireEvent.click(box);
    expect(box).toBeChecked();
    expect(screen.getByRole('button', { name: `移除 测试策略${i} v1.0` })).toBeInTheDocument();
  }
  fireEvent.change(screen.getAllByLabelText('独立本金')[0], { target: { value: '123456' } });
  fireEvent.change(screen.getByLabelText('搜索完整策略'), { target: { value: '无匹配的名称' } });
  expect(screen.getByText(/没有匹配的策略，请调整/)).toBeInTheDocument();
  expect(screen.getAllByLabelText('独立本金')[0]).toHaveValue(123456);
  fireEvent.click(screen.getByRole('button', { name: '清空搜索' }));
  expect(screen.getByLabelText('搜索完整策略')).toHaveFocus();
  fireEvent.change(screen.getByLabelText('搜索完整策略'), { target: { value: '无匹配的名称' } });
  fireEvent.click(screen.getByRole('button', { name: '清空策略搜索' }));
  expect(screen.getByRole('checkbox', { name: '选择 测试策略0 v1.0' })).toBeChecked();
  fireEvent.click(screen.getByRole('checkbox', { name: '选择 测试策略1 v1.0' }));
  expect(screen.queryByRole('button', { name: '移除 测试策略1 v1.0' })).not.toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: '选择 测试策略2 v1.0' })).toBeChecked();
  expect(screen.getAllByLabelText('独立本金')[0]).toHaveValue(123456);
});

it('hides pagination for empty results in each directory and restores it after clearing', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  await screen.findByRole('button', { name: '完整策略' });
  for (const name of ['完整策略', '标的筛选', '买入信号', '止盈止损']) {
    fireEvent.click(within(screen.getByRole('navigation', { name: '策略库目录' })).getByRole('button', { name }));
    fireEvent.change(screen.getByLabelText('搜索策略库'), { target: { value: '不存在的搜索结果' } });
    expect(screen.queryByRole('button', { name: '下一页' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '清空搜索' }));
    expect(screen.getByRole('button', { name: '下一页' })).toBeInTheDocument();
  }
});

it('keeps the library pager in place and retains usable focus across page boundaries', async () => {
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  const base = db.strategies[0];
  db.strategies = Array.from({ length: 17 }, (_, i) => ({ ...base, id: `pager-${i}`, name: `分页策略${i}` }));
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  const next = await screen.findByRole('button', { name: '下一页' });
  const previous = screen.getByRole('button', { name: '上一页' });
  const container = document.querySelector<HTMLElement>('[data-strategy-scroll]')!;
  container.scrollTop = 800;
  const rect = () => {
    const top = next.parentElement?.textContent?.includes('第 3 页') ? 36 : 540;
    return { top, bottom: top + 36, left: 0, right: 80, width: 80, height: 36, x: 0, y: top, toJSON() {} };
  };
  vi.spyOn(next, 'getBoundingClientRect').mockImplementation(rect);
  vi.spyOn(previous, 'getBoundingClientRect').mockImplementation(rect);
  next.focus();
  fireEvent.click(next);
  expect(next).toHaveFocus();
  fireEvent.click(next);
  expect(container.scrollTop).toBe(296);
  expect(previous).toHaveFocus();
  fireEvent.click(previous);
  expect(container.scrollTop).toBe(800);
  expect(previous).toHaveFocus();
  fireEvent.click(previous);
  expect(next).toHaveFocus();
});

it('shows each package row’s own version date and an explicit unknown date', async () => {
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  const entries = db.packages.filter(p => p.kind === 'entry');
  entries[0].publishedAt = '2021-02-03';
  entries[1].publishedAt = '';
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(within(await screen.findByRole('navigation', { name: '策略库目录' })).getByRole('button', { name: '买入信号' }));
  for (const [item, date] of [[entries[0], '2021-02-03'], [entries[1], '未知']] as const) {
    const button = screen.getByRole('button', { name: item.name });
    const row = button.closest('.catalog-row');
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText(`发布于 ${date}`)).toBeInTheDocument();
    expect(row).toHaveTextContent(`v${item.version}`);
  }
});


it.each(['experiments', 'library', 'wizard'] as const)('returns focus to the %s search after mouse and keyboard clearing', async section => {
  const user = userEvent.setup();
  if (section === 'wizard') {
    const repo = createCatalog(localStorage, serial);
    const db = await repo.read();
    await repo.saveDraft({ id: 'search-focus', submissionKey: 'search-focus', name: '焦点测试', step: 2, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [], funds: {}, partial: false }, db.revision);
  }
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection={section === 'library' ? 'library' : 'experiments'} />);
  if (section === 'wizard') await user.click(await screen.findByRole('button', { name: '继续编辑' }));
  const input = await screen.findByLabelText(section === 'wizard' ? '搜索完整策略' : section === 'library' ? '搜索策略库' : '搜索实验');
  const clearName = section === 'wizard' ? '清空策略搜索' : '清空搜索';
  for (const method of ['mouse', 'keyboard']) {
    await user.click(input);
    await user.clear(input);
    await user.type(input, 'BADGE');
    const clear = screen.getByRole('button', { name: clearName });
    const focus = vi.spyOn(input, 'focus');
    if (method === 'mouse') await user.click(clear);
    else { await user.tab(); expect(clear).toHaveFocus(); await user.keyboard('{Enter}'); }
    expect(input).toHaveFocus();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    focus.mockRestore();
    await user.keyboard('EMA');
    expect(input).toHaveValue('EMA');
    await user.tab();
    expect(screen.getByRole('button', { name: clearName })).toHaveFocus();
  }
});

it.each([
  { name: 'above the viewport', top: -89, bottom: -53, expectedScroll: 307 },
  { name: 'already visible', top: 100, bottom: 136, expectedScroll: 400 },
  { name: 'below the viewport', top: 590, bottom: 626, expectedScroll: 430 },
])('reveals the wizard search only when $name after clearing the empty result', async ({ top, bottom, expectedScroll }) => {
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  await repo.saveDraft({ id: 'search-scroll', submissionKey: 'search-scroll', name: '滚动测试', step: 2, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [], funds: {}, partial: false }, db.revision);
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  const input = screen.getByLabelText('搜索完整策略');
  const container = document.querySelector<HTMLElement>('[data-strategy-scroll]')!;
  container.scrollTop = 400;
  vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 600, left: 0, right: 1024, width: 1024, height: 600, x: 0, y: 0, toJSON() {} });
  vi.spyOn(input, 'getBoundingClientRect').mockReturnValue({ top, bottom, left: 50, right: 250, width: 200, height: 36, x: 50, y: top, toJSON() {} });
  fireEvent.change(input, { target: { value: '无匹配的名称' } });
  fireEvent.click(screen.getByRole('button', { name: '清空搜索' }));
  expect(input).toHaveFocus();
  expect(container.scrollTop).toBe(expectedScroll);
});
