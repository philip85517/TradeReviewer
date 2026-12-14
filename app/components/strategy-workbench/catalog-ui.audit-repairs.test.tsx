import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CatalogUI } from './catalog-ui';
import { createCatalog } from '../../lib/strategy-workbench/catalog';
beforeEach(() => { Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } }); Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() }); });
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); });
it('shows the actual strategy reference count in the package list', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  const row = screen.getByRole('button', { name: '质量筛选' }).closest('.catalog-package-row')!;
  expect(within(row as HTMLElement).getByText(/引用策略 1/)).toBeInTheDocument();
});
it('gives a local correction instruction for a missing start date', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: /新建实验/ }));
  expect(screen.queryByRole('alert')).toBeNull();
  const date = screen.getByLabelText('起始日期');
  expect(date).toHaveAccessibleDescription('请选择起始日期。');
  expect(screen.getByRole('button', {name: /下一步/})).toBeDisabled();
  fireEvent.change(date, {target: {value: '2024-06-15'}});
  expect(screen.getByRole('alert')).toHaveTextContent('起点须为可用交易日');
  fireEvent.change(date, {target: {value: '2024-06-14'}});
  expect(screen.getByRole('alert')).toHaveTextContent('数据不足');
});

it('keeps start guidance by the fields and explains both range cards', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: /新建实验/ }));
  const date = screen.getByLabelText('起始日期');
  expect(date.closest('.wizard-start-field')).toContainElement(document.getElementById('wizard-start-help'));
  expect(screen.getByLabelText('起始时间').closest('.wizard-start-field')).toContainElement(document.getElementById('wizard-time-help'));
  expect(screen.getByText(/按期限计算名义终点/)).toBeInTheDocument();
  expect(screen.getByText(/未完成日线不会进入信号/)).toBeInTheDocument();
  expect(screen.getByText(/资金和费率在选择策略后按组合设定/)).toBeInTheDocument();
  expect(screen.getByText(/示例数据覆盖 2024-06-14 至 2024-07-11/)).toBeInTheDocument();
});

it('withholds range results and partial consent for invalid dates or times', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: /新建实验/ }));
  const date = screen.getByLabelText('起始日期');
  const time = screen.getByLabelText('起始时间');
  for (const value of ['2024-06-15', '2024-07-12']) {
    fireEvent.change(date, { target: { value } });
    expect(date).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getAllByText('待确定')).toHaveLength(3);
    expect(screen.queryByLabelText(/明确选择部分区间/)).not.toBeInTheDocument();
  }
  fireEvent.change(date, { target: { value: '2024-06-14' } });
  fireEvent.change(time, { target: { value: '14:59' } });
  expect(time).toHaveAttribute('aria-invalid', 'true');
  expect(time).toHaveAccessibleDescription('起点时间须为 15:00 或之后。');
  expect(date).not.toHaveAccessibleDescription(/时间/);
  expect(screen.getAllByText('待确定')).toHaveLength(3);
  expect(screen.queryByLabelText(/明确选择部分区间/)).not.toBeInTheDocument();
  fireEvent.change(time, { target: { value: '' } });
  expect(time).toHaveAccessibleDescription('起点时间须为 15:00 或之后。');
  fireEvent.change(time, { target: { value: '15:00' } });
  expect(screen.getByLabelText(/明确选择部分区间/)).toBeInTheDocument();
});

it('shows an unsupported saved timezone and lets the user correct it', async () => {
  const repo = createCatalog(localStorage, fn => fn());
  const db = await repo.read();
  db.drafts.push({ id: 'timezone-test', submissionKey: 'timezone-test', name: '时区测试', step: 1, date: '2024-06-14', time: '15:00', timezone: 'UTC', market: 'A股', universe: '沪深300', duration: '1周', selected: [], funds: {}, partial: false });
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  const timezone = screen.getByLabelText('业务时区');
  expect(timezone).toHaveValue('UTC');
  expect(timezone).toHaveAccessibleDescription('起点须使用上海时区。');
  expect(screen.getAllByText('待确定')).toHaveLength(3);
  fireEvent.change(timezone, { target: { value: 'Asia/Shanghai' } });
  expect(timezone).toHaveValue('Asia/Shanghai');
  expect(screen.getAllByText('2024-06-21', { selector: 'dd' })).toHaveLength(2);
});

it('resolves the exact source version and reports a missing version without exposing its identity', async () => {
  const repo = createCatalog(localStorage, fn => fn());
  let db = await repo.read();
  const base = db.strategies[0];
  db = await repo.saveStrategy({ ...base, id: 'source-test', name: '旧来源名称', version: '1.0' }, db.revision);
  db = await repo.saveStrategy({ ...base, id: 'source-test', name: '新来源名称', version: '2.0' }, db.revision);
  db = await repo.saveStrategy({ ...base, id: 'copy-exact', name: '精确副本', sourceStrategyId: 'source-test', sourceStrategyVersion: '1.0' }, db.revision);
  await repo.saveStrategy({ ...base, id: 'copy-missing', name: '缺失副本', sourceStrategyId: 'source-test', sourceStrategyVersion: '3.0' }, db.revision);
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '精确副本' }));
  expect(screen.getByText('来源策略：旧来源名称 · v1.0')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '关闭' }));
  fireEvent.click(screen.getByRole('button', { name: '缺失副本' }));
  expect(screen.getByText('来源策略：未知来源策略 · v3.0')).toBeInTheDocument();
  expect(screen.queryByText(/source-test/)).not.toBeInTheDocument();
});

it('persists manual order, switches to descending then ascending publication order, and cancels edits', async () => {
  const repo = createCatalog(localStorage, fn => fn());
  const first = render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const row = screen.getByText('质量筛选', { exact: false }).closest('.catalog-order-row')!;
  expect(within(row as HTMLElement).getByRole('checkbox')).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: '下移' }));
  fireEvent.click(screen.getByRole('button', { name: '保存顺序' }));
  await screen.findByRole('button', { name: '手动顺序' });
  const saved = (await repo.read()).packages.filter(p => p.kind === 'screen').map(p => [p.id, p.order]);
  first.unmount();
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  await screen.findByRole('button', { name: '手动顺序' });
  fireEvent.click(screen.getByRole('button', { name: '手动顺序' }));
  expect(screen.getByRole('button', { name: /发布时间/ })).toHaveTextContent('↓');
  const listNames = () => Array.from(document.querySelectorAll('.catalog-package-row .link')).map(e => e.textContent);
  const expected = (await repo.read()).packages.filter(p => p.kind === 'screen' && !p.archived);
  expect(listNames()).toEqual([...expected].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.publishedAt.localeCompare(a.publishedAt)).map(p => p.name));
  fireEvent.click(screen.getByRole('button', { name: /发布时间/ }));
  expect(screen.getByRole('button', { name: /发布时间/ })).toHaveTextContent('↑');
  expect(listNames()).toEqual([...expected].sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.publishedAt.localeCompare(b.publishedAt)).map(p => p.name));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const changedRow = screen.getByText('质量筛选', { exact: false }).closest('.catalog-order-row')!;
  fireEvent.click(within(changedRow as HTMLElement).getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '上移' }));
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.getByRole('button', { name: /发布时间/ })).toHaveTextContent('↑');
  expect((await repo.read()).packages.filter(p => p.kind === 'screen').map(p => [p.id, p.order])).toEqual(saved);
});

it('counts package references by kind and identity in list, ordering, detail and archive impact', async () => {
  const repo = createCatalog(localStorage, fn => fn());
  const db = await repo.read();
  const screenPackage = db.packages.find(p => p.kind === 'screen')!;
  db.packages.unshift({ ...screenPackage, kind: 'entry', name: '同标识买入包', pinned: !screenPackage.pinned });
  const other = db.strategies[1];
  const collision = { ...other.packages.find(p => p.kind === 'entry')!, id: screenPackage.id, version: screenPackage.version };
  db.strategies[1] = { ...other, packages: other.packages.map(p => p.kind === 'entry' ? collision : p) };
  db.strategies.push({ ...db.strategies[1], version: '1.0', publishedAt: '2020-01-01' });
  db.experiments = [{ id: 'collision-experiment', combinations: [{ strategy: { packages: [collision] } }] } as typeof db.experiments[number]];
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  const row = screen.getByRole('button', { name: screenPackage.name }).closest('.catalog-package-row')!;
  expect(within(row as HTMLElement).getByText(/引用策略 1/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const orderRow = screen.getByText(screenPackage.name, { exact: false }).closest('.catalog-order-row')!;
  expect(within(orderRow as HTMLElement).getByText('1')).toHaveClass('catalog-order-count');
  expect(within(orderRow as HTMLElement).getByRole('checkbox', { name: `选择${screenPackage.name}` })).toBeChecked();
  expect(within(orderRow as HTMLElement).getByText(screenPackage.pinned ? '置顶' : '普通')).toBeInTheDocument();
  expect(screen.queryByText('同标识买入包')).not.toBeInTheDocument();
  expect(screen.getByText(/2 个完整策略引用 · 0 个锁定实验/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  fireEvent.click(screen.getByRole('button', { name: screenPackage.name }));
  expect(screen.getByText('最新策略引用 1')).toBeInTheDocument();
  expect(screen.getByText('当前包版本引用 1')).toBeInTheDocument();
  expect(screen.getByText('历史版本引用 0')).toBeInTheDocument();
  expect(screen.getByText('锁定实验引用 0')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '关闭' }));
  fireEvent.click(within(screen.getByRole('button', { name: screenPackage.name }).closest('.catalog-package-row') as HTMLElement).getByRole('button', { name: '归档' }));
  expect(within(screen.getByRole('dialog', { name: `归档${screenPackage.name}` })).getByText(/引用策略/)).toHaveTextContent('引用策略 1 · 锁定实验 0');
});


it('manages and archives only the chosen package kind when ids collide', async () => {
  const repo = createCatalog(localStorage, fn => fn());
  const db = await repo.read();
  const first = db.packages.find(p => p.kind === 'screen')!;
  const target = db.packages.find(p => p.kind === 'entry')!;
  target.id = first.id;
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  const view = render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '买入信号' }));
  const targetRow = () => screen.getByRole('button', { name: target.name }).closest('.catalog-package-row') as HTMLElement;
  fireEvent.click(within(targetRow()).getByRole('button', { name: '管理' }));
  const dialog = screen.getByRole('dialog', { name: `管理${target.name}` });
  fireEvent.click(within(dialog).getByRole('checkbox', { name: '置顶' }));
  fireEvent.change(within(dialog).getByLabelText('备注'), { target: { value: '买入备注' } });
  fireEvent.change(within(dialog).getByLabelText('标签（逗号分隔）'), { target: { value: '买入标签' } });
  fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: `管理${target.name}` })).not.toBeInTheDocument());
  let saved = await repo.read();
  expect(saved.packages.find(p => p.kind === 'entry' && p.id === first.id)).toMatchObject({ pinned: true, note: '买入备注', tags: ['买入标签'] });
  expect(saved.packages.find(p => p.kind === 'screen' && p.id === first.id)).toEqual(first);
  view.unmount();
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  await screen.findByRole('button', { name: target.name });
  fireEvent.click(within(targetRow()).getByRole('button', { name: '管理' }));
  expect(within(screen.getByRole('dialog', { name: `管理${target.name}` })).getByLabelText('备注')).toHaveValue('买入备注');
  fireEvent.click(within(screen.getByRole('dialog', { name: `管理${target.name}` })).getByRole('button', { name: '取消' }));
  fireEvent.click(within(targetRow()).getByRole('button', { name: '归档' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: `归档${target.name}` })).getByRole('button', { name: '确认归档' }));
  await waitFor(async () => expect((await repo.read()).packages.find(p => p.kind === 'entry' && p.id === first.id)?.archived).toBe(true));
  saved = await repo.read();
  expect(saved.packages.find(p => p.kind === 'screen' && p.id === first.id)).toEqual(first);
  fireEvent.change(screen.getByLabelText('生命周期'), { target: { value: 'archived' } });
  fireEvent.click(within(targetRow()).getByRole('button', { name: '恢复' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: `恢复${target.name}` })).getByRole('button', { name: '确认恢复' }));
  await waitFor(async () => expect((await repo.read()).packages.find(p => p.kind === 'entry' && p.id === first.id)?.archived).toBe(false));
  expect((await repo.read()).packages.find(p => p.kind === 'screen' && p.id === first.id)).toEqual(first);
});

it('offers experiment ordering and keeps it after a query', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  const sort = await screen.findByRole('combobox', { name: '实验排序' });
  fireEvent.click(sort);
  fireEvent.click(screen.getByRole('option', { name: '最早更新' }));
  fireEvent.change(screen.getByRole('textbox', { name: '搜索实验' }), { target: { value: 'x' } });
  expect(sort).toHaveTextContent('最早更新');
});

it('keeps all strategy table headings on the same explicit grid row', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync('app/components/strategy-workbench/catalog-ui.css', 'utf8');
  for (const position of ['first-child', 'nth-child(2)', 'last-child']) {
    const rule = css.match(new RegExp(`\\.wizard-strategy-head > span:${position.replace(/[()]/g, '\\$&')}\\s*\\{([^}]*)\\}`));
    expect(rule?.[1]).toMatch(/grid-row:\s*1\s*;/);
  }
});
