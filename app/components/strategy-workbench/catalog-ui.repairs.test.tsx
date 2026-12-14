import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CatalogUI } from './catalog-ui';
import { createCatalog } from '../../lib/strategy-workbench/catalog';

const serial = <T,>(fn: () => Promise<T>) => fn();
const scrollIntoView = vi.fn();
const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
beforeEach(() => {
  // jsdom has no layout or native scrolling; browser acceptance checks actual visibility.
  scrollIntoView.mockClear();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
});
afterEach(() => {
  cleanup(); localStorage.clear(); sessionStorage.clear();
  if (originalScrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView);
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});
it('reloads the latest strategy after a conflict and saves its full configuration', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, serial);
  const initial = await repo.read();
  const base = initial.strategies[0];
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  await screen.findByRole('button', { name: '完整策略' });
  fireEvent.click(screen.getAllByRole('button', { name: '编辑' })[0]);
  fireEvent.change(screen.getByLabelText('排序'), { target: { value: '本地排序' } });
  await repo.saveStrategy({ ...base, name: '最新名称', version: '1.9', packages: [initial.packages[3], ...base.packages.slice(1)], configuration: { ...base.configuration!, allocation: '最新仓位', rebalance: '最新再平衡' } }, initial.revision);
  fireEvent.click(screen.getByRole('button', { name: '保存新版本' }));
  await screen.findByText('最新仓位');
  fireEvent.click(document.getElementById('choose-package-screen')!);
  fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: '使用此包' })[0]);
  expect(screen.getByRole('region', { name: '版本差异对照' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '重新读取' }));
  await waitFor(() => expect(screen.getByLabelText('仓位分配')).toHaveValue('最新仓位'));
  expect(screen.getByLabelText('再平衡')).toHaveValue('最新再平衡');
  expect(screen.getByLabelText('排序')).toHaveValue(base.configuration!.ranking);
  expect(screen.getByDisplayValue('最新名称')).toBeInTheDocument();
  expect(screen.getAllByText(initial.packages[3].name).length).toBeGreaterThan(0);
  expect(screen.getByText(/来源 最新名称 · v1.9 保持不变/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '保存新版本' }));
  await waitFor(async () => {
    const saved = (await repo.read()).strategies.find(s => s.id === base.id && s.version === '1.10');
    expect(saved?.configuration?.allocation).toBe('最新仓位');
    expect(saved?.configuration?.rebalance).toBe('最新再平衡');
  });
});

it('retains unsaved input when the latest strategy no longer exists', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, serial);
  const initial = await repo.read();
  const base = initial.strategies[0];
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  await screen.findByRole('button', { name: '完整策略' });
  fireEvent.click(screen.getAllByRole('button', { name: '编辑' })[0]);
  fireEvent.change(screen.getByLabelText('排序'), { target: { value: '保留输入' } });
  await repo.saveStrategy({ ...base, version: '1.9' }, initial.revision);
  fireEvent.click(screen.getByRole('button', { name: '保存新版本' }));
  await screen.findByRole('region', { name: '版本差异对照' });
  const latest = await repo.read();
  latest.strategies = latest.strategies.filter(s => s.id !== base.id);
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(latest));
  fireEvent.click(screen.getByRole('button', { name: '重新读取' }));
  await screen.findByText(/重新读取失败：策略已不存在/);
  expect(screen.getByLabelText('排序')).toHaveValue('保留输入');
});

it('retains unsaved input and reports a read failure', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, serial);
  const initial = await repo.read();
  const base = initial.strategies[0];
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  await screen.findByRole('button', { name: '完整策略' });
  fireEvent.click(screen.getAllByRole('button', { name: '编辑' })[0]);
  fireEvent.change(screen.getByLabelText('排序'), { target: { value: '保留输入' } });
  await repo.saveStrategy({ ...base, version: '1.9' }, initial.revision);
  fireEvent.click(screen.getByRole('button', { name: '保存新版本' }));
  await screen.findByRole('region', { name: '版本差异对照' });
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', '{invalid json');
  fireEvent.click(screen.getByRole('button', { name: '重新读取' }));
  await screen.findByText(/重新读取失败：/);
  expect(screen.getByLabelText('排序')).toHaveValue('保留输入');
});

it('shows exact draft versions and explains missing versions without changing keys', async () => {
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  const base = db.strategies[0];
  db.strategies.push({ ...base, name: '新版策略', version: '9.0' });
  db.drafts.push({ id: 'd', submissionKey: 'd', name: '版本草稿', step: 2, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [`${base.id}@${base.version}`, `${base.id}@0.1`], funds: {}, partial: false });
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  expect(await screen.findByText(new RegExp(`${base.name} v${base.version}`))).toBeInTheDocument();
  expect(screen.getByText(/锁定版本缺失.*0.1/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
  expect(screen.getAllByText(/锁定版本缺失.*0.1/).length).toBeGreaterThan(0);
  expect((await repo.read()).drafts[0].selected).toEqual([`${base.id}@${base.version}`, `${base.id}@0.1`]);
});

it('clears experiment search while retaining the status filter', async () => {
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  await repo.saveDraft({ id: 'filter', submissionKey: 'filter', name: '筛选草稿', step: 1, date: '', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [], funds: {}, partial: false }, db.revision);
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  await screen.findByText('筛选草稿');
  fireEvent.change(screen.getByLabelText('实验状态'), { target: { value: 'draft' } });
  fireEvent.change(screen.getByLabelText('搜索实验'), { target: { value: '没有匹配' } });
  expect(screen.getByText('没有匹配的实验')).toBeInTheDocument();
  expect(screen.getByText('0 条记录')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '清空搜索' }));
  expect(screen.getByText('1 条记录')).toBeInTheDocument();
  expect(screen.getByText('筛选草稿')).toBeInTheDocument();
  expect(screen.getByLabelText('实验状态')).toHaveValue('draft');
});

it('reopens a step four draft with a missing lock and preserves its funds during recovery', async () => {
  const repo = createCatalog(localStorage, serial);
  let db = await repo.read();
  const key = `${db.strategies[0].id}@0.1`;
  const funds = { capital: '100000', currency: 'CNY', feePercent: '0.03', slippagePercent: '0.1', shareRule: 'whole' as const };
  db = await repo.saveDraft({ id: 'missing-step4', submissionKey: 'missing-step4', name: '缺失版本草稿', step: 4, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [key], funds: { [key]: funds }, partial: false }, db.revision);
  const onOpenExperiment = vi.fn();
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={onOpenExperiment} />);
  await screen.findByText('缺失版本草稿');
  fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
  expect(screen.getAllByText(/锁定版本缺失.*0.1/).length).toBeGreaterThan(0);
  expect(screen.getByRole('button', { name: '确认创建' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '上一步' }));
  fireEvent.click(screen.getByRole('button', { name: '上一步' }));
  expect(screen.getByDisplayValue('100000')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: `移除 ${key}` })).toBeInTheDocument();
  expect((await repo.read()).drafts[0]).toMatchObject({ selected: [key], funds: { [key]: funds } });
  expect(onOpenExperiment).not.toHaveBeenCalled();
});

it('moves wizard navigation focus away from confirmation and keeps chip removal focus nearby', async () => {
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  const first = db.strategies[0];
  const second = { ...first, name: '相邻策略', version: '9.0' };
  db.strategies.push(second);
  const keys = [first, second].map(s => `${s.id}@${s.version}`);
  const funds = { capital: '100000', currency: 'CNY', feePercent: '0.03', slippagePercent: '0.1', shareRule: 'whole' as const };
  db.drafts.push({ id: 'focus-draft', submissionKey: 'focus-draft', name: '焦点草稿', step: 2, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: keys, funds: { [keys[0]]: funds, [keys[1]]: funds }, partial: false });
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  await screen.findByText('焦点草稿');
  fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
  const heading = screen.getByRole('heading', { name: '我的实验 · 选择策略', level: 1 });
  expect(heading).toHaveFocus();
  const next = screen.getByRole('button', { name: '下一步' });
  next.focus();
  fireEvent.click(next);
  expect(heading).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: '下一步' }));
  expect(heading).toHaveFocus();
  expect(screen.getByRole('button', { name: '确认创建' })).not.toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: '上一步' }));
  fireEvent.click(screen.getByRole('button', { name: '上一步' }));
  expect(heading).toHaveFocus();
  fireEvent.change(screen.getByLabelText('搜索完整策略'), { target: { value: '无匹配' } });
  fireEvent.click(screen.getByRole('button', { name: `移除 ${first.name} v${first.version}` }));
  expect(screen.getByRole('button', { name: `移除 ${second.name} v${second.version}` })).toHaveFocus();
  expect(screen.getByDisplayValue('100000')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: `移除 ${second.name} v${second.version}` }));
  expect(screen.getByLabelText('搜索完整策略')).toHaveFocus();
});

it('reveals the current wizard step within its own horizontal scroller', async () => {
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  await repo.saveDraft({ id: 'step-scroll', submissionKey: 'step-scroll', name: '步骤草稿', step: 4, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [], funds: {}, partial: false }, db.revision);
  const original = HTMLElement.prototype.getBoundingClientRect;
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('wizard-steps')) return { left: 0, right: 200 } as DOMRect;
    if (this.parentElement?.classList.contains('wizard-steps')) {
      const nav = this.parentElement;
      const left = [...nav.children].indexOf(this) * 100 - nav.scrollLeft;
      return { left, right: left + 100 } as DOMRect;
    }
    return original.call(this);
  });
  try {
    render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
    await screen.findByText('步骤草稿');
    fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
    const nav = document.querySelector<HTMLElement>('.wizard-steps')!;
    await waitFor(() => expect(nav.scrollLeft).toBe(200));
    fireEvent.click(screen.getByRole('button', { name: '上一步' }));
    fireEvent.click(screen.getByRole('button', { name: '上一步' }));
    await waitFor(() => expect(nav.scrollLeft).toBe(100));
  } finally { rect.mockRestore(); }
});

it('retains directory queries and guards ordering on a category change', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  await screen.findByRole('button', { name: '完整策略' });
  fireEvent.change(screen.getByLabelText('搜索策略库'), { target: { value: 'alpha' } });
  fireEvent.click(screen.getByRole('button', { name: '标的筛选' }));
  fireEvent.change(screen.getByLabelText('搜索策略库'), { target: { value: 'beta' } });
  fireEvent.click(screen.getByRole('button', { name: '完整策略' }));
  expect(screen.getByLabelText('搜索策略库')).toHaveValue('alpha');
  fireEvent.click(screen.getByRole('button', { name: '标的筛选' }));
  expect(screen.getByLabelText('搜索策略库')).toHaveValue('beta');
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  fireEvent.click(screen.getByRole('button', { name: '完整策略' }));
  expect(screen.getByText('放弃顺序修改？')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
  expect(screen.queryByText('放弃顺序修改？')).not.toBeInTheDocument();
});

it('restores directory query and sort after remount', async () => {
  const first = render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  await screen.findByRole('button', { name: '标的筛选' });
  fireEvent.click(screen.getByRole('button', { name: '标的筛选' }));
  fireEvent.change(screen.getByLabelText('搜索策略库'), { target: { value: '保留查询' } });
  fireEvent.click(screen.getByRole('button', { name: /发布时间/ }));
  first.unmount();
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  await screen.findByLabelText('搜索策略库');
  expect(screen.getByLabelText('搜索策略库')).toHaveValue('保留查询');
  expect(screen.getByRole('button', { name: /发布时间/ })).toHaveTextContent('↑');
});

it('protects library composition without offering to save an unrelated draft', async () => {
  const repo = createCatalog(localStorage, serial);
  const before = await repo.read();
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '新建策略' }));
  fireEvent.change(screen.getByLabelText('策略名称'), { target: { value: '未保存的策略' } });
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.getByText('离开策略组装？')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '保存草稿' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
  expect(screen.getByLabelText('策略名称')).toHaveValue('未保存的策略');
  expect((await repo.read()).drafts).toEqual(before.drafts);
});

it('protects a wizard and preserves input when continuing', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '新建实验' }));
  fireEvent.click(screen.getByRole('button', { name: '展开导航' }));
  fireEvent.click(screen.getByRole('button', { name: '策略库' }));
  expect(screen.getByText('离开创建实验？')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: '保存草稿' }).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
  expect(screen.queryByText('离开创建实验？')).not.toBeInTheDocument();
});

it('keeps the current scroll and tab focus across directory tabs', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  await screen.findByLabelText('搜索策略库');
  await act(async () => { await new Promise(requestAnimationFrame); });
  const scroll = document.querySelector<HTMLElement>('[data-strategy-scroll]')!;
  scroll.scrollTop = 123; fireEvent.scroll(scroll);
  const tab = screen.getByRole('button', { name: '标的筛选' });
  tab.focus(); fireEvent.click(tab);
  await act(async () => { await new Promise(requestAnimationFrame); });
  expect(scroll.scrollTop).toBe(123);
  expect(screen.getByRole('button', { name: '标的筛选' })).toHaveFocus();
  scroll.scrollTop = 80; fireEvent.scroll(scroll);
  const back = screen.getByRole('button', { name: '完整策略' });
  back.focus(); fireEvent.click(back);
  await act(async () => { await new Promise(requestAnimationFrame); });
  expect(scroll.scrollTop).toBe(80);
  expect(screen.getByRole('button', { name: '完整策略' })).toHaveFocus();
});

it('retains the visible order entry position and releases its temporary height', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  const scroll = document.querySelector<HTMLElement>('[data-strategy-scroll]')!;
  const page = document.querySelector<HTMLElement>('.catalog-library-overview')!;
  const tabs = page.querySelector<HTMLElement>('.catalog-tabs')!;
  const entry = screen.getByRole('button', { name: '整理顺序' });
  Object.defineProperty(scroll, 'clientHeight', { configurable: true, value: 600 });
  const rect = (top: number, height = 36) => ({ top, bottom: top + height, left: 0, right: 100, width: 100, height, x: 0, y: top, toJSON() {} }) as DOMRect;
  vi.spyOn(scroll, 'getBoundingClientRect').mockImplementation(() => rect(0, 600));
  vi.spyOn(page, 'getBoundingClientRect').mockImplementation(() => rect(-scroll.scrollTop, 1000));
  vi.spyOn(tabs, 'getBoundingClientRect').mockImplementation(() => rect(192 - scroll.scrollTop));
  vi.spyOn(entry, 'getBoundingClientRect').mockImplementation(() => rect(330 - scroll.scrollTop));
  scroll.scrollTop = 275;
  fireEvent.click(entry);
  const retainedHeight = 600 + 275;
  const retainedOffset = `${retainedHeight - window.innerHeight}px`;
  expect(page.style.minHeight).toContain(retainedOffset);
  scroll.scrollTop = 0;
  fireEvent.scroll(scroll);
  expect(page.style.minHeight).toBe('');
  scroll.scrollTop = 275;
  fireEvent.scroll(scroll);
  const search = screen.getByLabelText('搜索策略库');
  search.focus();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(search).toHaveFocus();
  expect(scroll.scrollTop).toBe(275);
  expect(page.style.minHeight).toContain(retainedOffset);
  const getStyle = window.getComputedStyle.bind(window);
  const computed = vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const style = getStyle(element, pseudo);
    if (element === page && page.style.minHeight) Object.defineProperty(style, 'minHeight', { configurable: true, value: `${retainedHeight}px` });
    return style;
  });
  try {
    fireEvent.scroll(scroll);
    expect(page.style.minHeight).toContain(retainedOffset);
    scroll.scrollTop = 0;
    fireEvent.scroll(scroll);
    expect(page.style.minHeight).toBe('');
  } finally { computed.mockRestore(); }
});

it('retains saved contexts through StrictMode hydration and uses the same directory header structure', async () => {
  sessionStorage.setItem('strategy-library-context', JSON.stringify({ tab: 'screen', contexts: {}, current: { query: '保留', lifecycle: 'active', source: 'all', tag: '', direction: 'asc', page: 2, publishSort: true }, versionFilter: 'all' }));
  render(<StrictMode><CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" /></StrictMode>);
  await screen.findByLabelText('搜索策略库');
  expect(screen.getByLabelText('搜索策略库')).toHaveValue('保留');
  expect(JSON.parse(sessionStorage.getItem('strategy-library-context')!).current.page).toBe(2);
  expect(screen.getByRole('navigation', { name: '策略库目录' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '策略库' }).parentElement).toHaveClass('catalog-library-heading');
  expect(screen.getByRole('button', { name: '新建策略' }).parentElement).toHaveClass('catalog-library-actions');
  fireEvent.click(screen.getByRole('button', { name: '完整策略' }));
  expect(screen.getByRole('heading', { name: '策略库' }).parentElement).toHaveClass('catalog-library-heading');
  expect(screen.getByRole('button', { name: '新建策略' }).parentElement).toHaveClass('catalog-library-actions');
});

it('guards wizard-origin assembly without presenting wizard draft save as assembly save', async () => {
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  await repo.saveDraft({ id: 'compose-origin', submissionKey: 'compose-origin', name: '保留向导', step: 2, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [], funds: {}, partial: false }, db.revision);
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  await screen.findByText('保留向导');
  fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
  fireEvent.change(screen.getByLabelText('搜索完整策略'), { target: { value: '保留查询' } });
  fireEvent.click(screen.getByRole('button', { name: '＋ 新建策略' }));
  fireEvent.change(screen.getByLabelText('策略名称'), { target: { value: '未保存组装' } });
  fireEvent.click(screen.getByRole('button', { name: '展开导航' }));
  fireEvent.click(screen.getByRole('button', { name: '策略库' }));
  const dialog = screen.getByRole('dialog', { name: '离开策略组装？' });
  expect(within(dialog).queryByRole('button', { name: '保存草稿' })).not.toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: '继续编辑' }));
  expect(screen.getByLabelText('策略名称')).toHaveValue('未保存组装');
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: '离开策略组装？' })).getByRole('button', { name: '放弃本次修改' }));
  expect(screen.getByLabelText('搜索完整策略')).toHaveValue('保留查询');
  expect(screen.getByRole('button', { name: '保存草稿' })).toBeInTheDocument();
});

it.each(['wizard-compose', 'wizard-compose-bottom'])('returns to the actual creation entry %s with the query and selection intact', async id => {
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  const strategy = db.strategies[0];
  const key = `${strategy.id}@${strategy.version}`;
  await repo.saveDraft({ id: 'entry-return', submissionKey: 'entry-return', name: '入口返回', step: 2, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [key], funds: { [key]: { capital: '321000', currency: 'CNY', feePercent: '0.03', slippagePercent: '0.1', shareRule: 'whole' } }, partial: false }, db.revision);
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  expect(screen.getByRole('heading', { name: '我的实验 · 选择策略' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '第 2 步 · 选择完整策略' })).toBeInTheDocument();
  expect(screen.getByLabelText(`选择 ${strategy.name} v${strategy.version}`).parentElement).toHaveTextContent('已选');
  fireEvent.change(screen.getByLabelText('搜索完整策略'), { target: { value: '无匹配' } });
  const scroll = document.querySelector<HTMLElement>('[data-strategy-scroll]')!;
  scroll.scrollTop = 241;
  fireEvent.click(document.getElementById(id)!);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: '离开策略组装？' })).getByRole('button', { name: '放弃本次修改' }));
  await waitFor(() => expect(document.getElementById(id)).toHaveFocus());
  expect(scroll.scrollTop).toBe(241);
  expect(screen.getByLabelText('搜索完整策略')).toHaveValue('无匹配');
  expect(screen.getByLabelText('独立本金')).toHaveValue(321000);
});

it('restores the directory trigger and scroll after returning from detail', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  await screen.findByLabelText('搜索策略库');
  await act(async () => { await new Promise(requestAnimationFrame); });
  const scroll = document.querySelector<HTMLElement>('[data-strategy-scroll]')!;
  scroll.scrollTop = 123; fireEvent.scroll(scroll);
  const trigger = screen.getAllByRole('button', { name: /EMA20/ })[0];
  trigger.focus(); fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }));
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(scroll.scrollTop).toBe(123);
});

it('keeps a failed ordering until cancelled and clears its conflict before a new task', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, serial);
  const initial = await repo.read();
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '止盈止损' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const item = initial.packages[0];
  await repo.manage(item.id, { pinned: item.pinned, tags: item.tags, note: '另一窗口修改' }, initial.revision);
  fireEvent.click(screen.getByRole('button', { name: '保存顺序' }));
  await screen.findByText(/冲突/);
  expect(screen.getByRole('button', { name: '保存顺序' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '止盈止损' }));
  expect(screen.getByRole('button', { name: '保存顺序' })).toBeInTheDocument();
  expect(screen.getByText(/冲突/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.queryByText(/冲突/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '展开导航' }));
  fireEvent.click(screen.getByRole('button', { name: '我的实验' }));
  fireEvent.click(screen.getByRole('button', { name: '新建实验' }));
  fireEvent.click(screen.getByRole('button', { name: '策略库' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: '离开创建实验？' })).getByRole('button', { name: '放弃本次修改' }));
  fireEvent.click(screen.getByRole('button', { name: '新建策略' }));
  expect(screen.queryByText(/版本冲突/)).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: '版本差异对照' })).not.toBeInTheDocument();
});

it('does not surface a delayed ordering failure after cancellation and starting composition', async () => {
  let rejectWrite!: (error: Error) => void;
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: () => new Promise((_resolve, reject) => { rejectWrite = reject; }) } });
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '止盈止损' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  fireEvent.click(screen.getByRole('button', { name: '保存顺序' }));
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  fireEvent.click(screen.getByRole('button', { name: '新建策略' }));
  await act(async () => { rejectWrite(new Error('延迟冲突')); await Promise.resolve(); });
  expect(screen.queryByText('延迟冲突')).not.toBeInTheDocument();
  expect(screen.getByLabelText('策略名称')).toBeInTheDocument();
});

it('retains the local order on failure and refreshes it on explicit reread', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, serial);
  const initial = await repo.read();
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '止盈止损' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  fireEvent.click(screen.getAllByRole('button', { name: '下移' })[0]);
  const localOrder = screen.getAllByRole('spinbutton').map(input => input.getAttribute('aria-label'));
  const other = initial.packages[0];
  await repo.manage(other.id, { pinned: other.pinned, tags: other.tags, note: '另一窗口修改' }, initial.revision);

  const save = screen.getByRole('button', { name: '保存顺序' });
  save.focus(); fireEvent.click(save);
  const alert = await screen.findByRole('alert');
  await waitFor(() => expect(alert).toHaveFocus());
  expect(alert).toHaveTextContent('止盈止损');
  expect(within(alert).getByRole('button', { name: '重新读取' })).toBeEnabled();
  expect(scrollIntoView.mock.contexts.at(-1)).toBe(alert);
  expect(screen.getAllByRole('spinbutton').map(input => input.getAttribute('aria-label'))).toEqual(localOrder);

  const edit = screen.getByRole('button', { name: '上移' });
  edit.focus(); fireEvent.click(screen.getByRole('button', { name: '止盈止损' }));
  await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
  expect(edit).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: '标的筛选' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: '放弃顺序修改？' })).getByRole('button', { name: '继续编辑' }));
  await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
  expect(edit).toHaveFocus();
  const previousReveals = scrollIntoView.mock.calls.length;

  save.focus(); fireEvent.click(save);
  await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus());
  expect(scrollIntoView.mock.calls.length).toBeGreaterThan(previousReveals);
  expect(screen.getAllByRole('spinbutton').map(input => input.getAttribute('aria-label'))).toEqual(localOrder);
  const reload = within(screen.getByRole('alert')).getByRole('button', { name: '重新读取' });
  reload.focus(); fireEvent.click(reload);
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  await waitFor(() => expect(save).toHaveFocus());
  const latest = await repo.read();
  const latestOrder = latest.packages.filter(p => p.kind === 'exit' && !p.archived).sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.order - b.order).map(p => `${p.name} 组内位置`);
  expect(Array.from(document.querySelectorAll<HTMLElement>('.catalog-order-row')).map(row => `${row.querySelector('label span')?.textContent} 组内位置`)).toEqual(latestOrder);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('keeps a missing locked-package error inside the strategy detail that raised it', async () => {
  const repo = createCatalog(localStorage, serial);
  const initial = await repo.read();
  const strategy = initial.strategies[0];
  initial.packages = initial.packages.filter(p => p.id !== strategy.packages[0].id);
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(initial));
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  await screen.findByRole('button', { name: '完整策略' });
  fireEvent.click(document.getElementById(`strategy-detail-${strategy.id}@${strategy.version}`)!);
  const dialog = screen.getByRole('dialog', { name: `${strategy.name}详情` });
  expect(within(dialog).getByRole('heading', { level: 2 }).textContent).toBe(`${strategy.name} · v${strategy.version}`);
  const kindLabels = { screen: '标的筛选', entry: '买入信号', exit: '止盈止损' };
  expect(Array.from(dialog.querySelectorAll('.catalog-slot strong'), node => node.textContent)).toEqual(
    strategy.packages.map(p => `${kindLabels[p.kind]} · ${p.name} v${p.version}`),
  );
  const openPackage = within(dialog).getAllByRole('button', { name: '查看包说明' })[0];
  openPackage.focus(); fireEvent.click(openPackage);
  const alert = await within(dialog).findByRole('alert');
  await waitFor(() => expect(alert).toHaveFocus());
  expect(alert).toHaveTextContent('锁定包版本缺失');
  expect(alert).toHaveTextContent(strategy.name);
  expect(screen.getAllByRole('alert')).toHaveLength(1);
});

it.each(['manage', 'archive'] as const)('keeps %s failure feedback and recovery inside its modal', async task => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, serial);
  const initial = await repo.read();
  const item = initial.packages.find(p => p.kind === 'exit')!;
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '止盈止损' }));
  fireEvent.click(document.getElementById(`package-${task}-${item.id}`)!);
  const dialog = screen.getByRole('dialog');
  if (task === 'manage') {
    fireEvent.click(within(dialog).getByLabelText('置顶'));
    fireEvent.change(within(dialog).getByLabelText('标签（逗号分隔）'), { target: { value: '本地标签,待保存' } });
    fireEvent.change(within(dialog).getByLabelText('备注'), { target: { value: '尚未保存的备注' } });
  }
  const latestValues = { pinned: item.pinned, tags: ['远端标签'], note: '另一窗口备注' };
  await repo.manage(item.id, task === 'manage' ? latestValues : { pinned: item.pinned, tags: item.tags, note: '另一窗口备注' }, initial.revision);
  const submit = within(dialog).getByRole('button', { name: task === 'manage' ? '保存' : '确认归档' });
  submit.focus(); fireEvent.click(submit);
  const alert = await within(dialog).findByRole('alert');
  await waitFor(() => expect(alert).toHaveFocus());
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  const reload = within(alert).getByRole('button', { name: '重新读取' });
  if (task === 'manage') {
    expect(dialog).toHaveAccessibleName(`管理${item.name}`);
    expect(within(dialog).getByRole('heading', { level: 2 })).toHaveTextContent(`管理${item.name}`);
    expect(alert).toHaveTextContent('版本冲突，请重新读取');
    expect(within(dialog).getByLabelText('置顶')).toHaveProperty('checked', !item.pinned);
    expect(within(dialog).getByLabelText('标签（逗号分隔）')).toHaveValue('本地标签,待保存');
    expect(within(dialog).getByLabelText('备注')).toHaveValue('尚未保存的备注');
    expect((await repo.read()).packages.find(p => p.id === item.id)).toMatchObject(latestValues);
    reload.focus();
    await userEvent.tab({ shift: true });
    expect(within(alert).getByText('版本冲突，请重新读取')).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(submit).toHaveFocus();
    await userEvent.tab();
    await userEvent.tab();
    expect(reload).toHaveFocus();
  } else {
    expect(alert).toHaveTextContent(item.name);
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(alert);
    reload.focus(); fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(submit).toHaveFocus();
    reload.focus();
  }
  fireEvent.click(reload);
  await waitFor(() => expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument());
  expect(dialog).toContainElement(document.activeElement as HTMLElement);
  if (task === 'manage') {
    expect(within(dialog).getByLabelText('置顶')).toHaveProperty('checked', latestValues.pinned);
    expect(within(dialog).getByLabelText('标签（逗号分隔）')).toHaveValue(latestValues.tags.join(','));
    expect(within(dialog).getByLabelText('备注')).toHaveValue(latestValues.note);
    expect(dialog).toHaveFocus();
  }
  expect((await repo.read()).packages.find(p => p.id === item.id)?.note).toBe('另一窗口备注');
  fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it.each(['new-strategy', 'new-screen-strategy', 'new-entry-strategy', 'new-exit-strategy', 'edit-strategy', 'new-experiment', 'reopen-draft'] as const)('opens %s at the task start and restores the source directory and triggering control on cancellation', async entry => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  await repo.saveDraft({ id: 'scroll-entry', submissionKey: 'scroll-entry', name: '目录返回草稿', step: 1, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [], funds: {}, partial: false }, db.revision);
  const packageKind = entry === 'new-screen-strategy' ? 'screen' : entry === 'new-entry-strategy' ? 'entry' : entry === 'new-exit-strategy' ? 'exit' : null;
  const library = entry !== 'new-experiment' && entry !== 'reopen-draft';
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection={library ? 'library' : 'experiments'} />);
  let search = await screen.findByLabelText(library ? '搜索策略库' : '搜索实验');
  if (packageKind) {
    fireEvent.click(screen.getByRole('button', { name: { screen: '标的筛选', entry: '买入信号', exit: '止盈止损' }[packageKind] }));
    search = screen.getByLabelText('搜索策略库');
  }
  await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
  const query = packageKind ? db.packages.find(p => p.kind === packageKind)!.name : library ? db.strategies[0].name : '目录返回';
  fireEvent.change(search, { target: { value: query } });
  search.focus();
  const scroll = document.querySelector<HTMLElement>('[data-strategy-scroll]')!;
  scroll.scrollTop = 123; fireEvent.scroll(scroll);

  const triggerName = entry === 'edit-strategy' ? '编辑' : library ? '新建策略' : entry === 'new-experiment' ? '新建实验' : '继续编辑';
  const trigger = screen.getByRole('button', { name: triggerName });
  trigger.focus(); fireEvent.click(trigger);
  await waitFor(() => expect(scroll.scrollTop).toBe(0));
  const name = screen.getByLabelText(library ? '策略名称' : '实验名称');
  name.focus(); scroll.scrollTop = 67;
  fireEvent.change(name, { target: { value: '尚未保存的任务输入' } });
  await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
  expect(scroll.scrollTop).toBe(67);
  expect(name).toHaveFocus();

  fireEvent.click(screen.getByRole('button', { name: library ? '取消' : '离开' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '放弃本次修改' }));
  await waitFor(() => {
    expect(scroll.scrollTop).toBe(123);
    expect(screen.getByLabelText(library ? '搜索策略库' : '搜索实验')).toHaveValue(query);
    expect(screen.getByRole('button', { name: triggerName })).toHaveFocus();
  });
  expect((await repo.read()).drafts[0].name).toBe('目录返回草稿');
});

it('starts inline assembly and its saved wizard return at the top while retaining the draft and exact selections', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  const base = db.strategies[0];
  const key = `${base.id}@${base.version}`;
  const original = { id: 'scroll-inline', submissionKey: 'scroll-inline', name: '保留组装前草稿', step: 2, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [key], funds: { [key]: { capital: '321000', currency: 'CNY', feePercent: '0.03', slippagePercent: '0.1', shareRule: 'whole' as const } }, partial: false };
  const savedOriginal = (await repo.saveDraft(original, db.revision)).drafts[0];
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
  fireEvent.change(screen.getByLabelText('搜索完整策略'), { target: { value: 'EMA20' } });
  const scroll = document.querySelector<HTMLElement>('[data-strategy-scroll]')!;
  scroll.scrollTop = 241;
  fireEvent.click(screen.getByRole('button', { name: '＋ 新建策略' }));
  await waitFor(() => expect(scroll.scrollTop).toBe(0));
  fireEvent.change(screen.getByLabelText('策略名称'), { target: { value: 'EMA20 页首组装' } });
  for (const kind of ['screen', 'entry', 'exit']) {
    fireEvent.click(document.getElementById(`choose-package-${kind}`)!);
    fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: '使用此包' })[0]);
  }
  for (const [field, label] of [['ranking', '排序'], ['allocation', '仓位分配'], ['rebalance', '再平衡'], ['priority', '冲突优先级'], ['execution', '执行口径'], ['feeSource', '费用来源']] as const) {
    fireEvent.change(screen.getByLabelText(label), { target: { value: base.configuration![field] } });
  }
  scroll.scrollTop = 345;
  fireEvent.click(screen.getByRole('button', { name: '保存策略' }));
  await screen.findByLabelText('搜索完整策略');
  await waitFor(() => expect(scroll.scrollTop).toBe(0));
  const afterAssembly = await repo.read();
  const created = afterAssembly.strategies.find(s => s.name === 'EMA20 页首组装')!;
  expect(created.version).toBe('1.0');
  expect(screen.getByLabelText('搜索完整策略')).toHaveValue('EMA20');
  expect(screen.getByRole('button', { name: `移除 ${base.name} v${base.version}` })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: `移除 ${created.name} v${created.version}` })).toBeInTheDocument();
  expect(screen.getAllByLabelText('独立本金')[0]).toHaveValue(321000);
  expect(afterAssembly.drafts[0]).toEqual(savedOriginal);
  scroll.scrollTop = 173;
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
  await waitFor(async () => expect((await repo.read()).drafts[0].selected).toEqual([key, `${created.id}@${created.version}`]));
  expect((await repo.read()).drafts[0].funds[key]).toEqual(original.funds[key]);
  expect(scroll.scrollTop).toBe(173);
});

it('keeps entry validation feedback focused after task scroll restoration and leaves later input in place', async () => {
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  const strategy = db.strategies[0];
  db.packages = db.packages.filter(p => !strategy.packages.slice(0, 2).some(locked => locked.id === p.id));
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  await screen.findByLabelText('搜索策略库');
  await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
  const scroll = document.querySelector<HTMLElement>('[data-strategy-scroll]')!;
  scroll.scrollTop = 81;
  // Emulate only the error reveal's scroll effect; real geometry remains a browser gate.
  scrollIntoView.mockImplementationOnce(() => { scroll.scrollTop = 147; });
  fireEvent.click(document.getElementById(`strategy-edit-${strategy.id}@${strategy.version}`)!);
  const alert = (await screen.findByText(/锁定包版本缺失，请替换后保存/)).parentElement!;
  await waitFor(() => expect(alert).toHaveFocus());
  await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
  expect(scroll.scrollTop).toBe(147);
  const name = screen.getByLabelText('策略名称');
  name.focus(); scroll.scrollTop = 175;
  fireEvent.change(name, { target: { value: '继续填写缺包策略' } });
  await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
  expect(scroll.scrollTop).toBe(175);
  expect(name).toHaveFocus();
  expect(screen.getByRole('button', { name: '保存新版本' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '创建副本' })).toBeDisabled();
  fireEvent.click(document.getElementById('choose-package-screen')!);
  fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: '使用此包' })[0]);
  expect(screen.getByText(/锁定包版本缺失，请替换后保存/)).toBeInTheDocument();
  fireEvent.click(document.getElementById('choose-package-entry')!);
  fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: '使用此包' })[0]);
  expect(screen.queryByText(/锁定包版本缺失，请替换后保存/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '重新读取' })).not.toBeInTheDocument();
  expect(name).toHaveValue('继续填写缺包策略');
  expect(screen.getAllByText(new RegExp(strategy.packages[2].name)).length).toBeGreaterThan(0);
  expect(screen.getByRole('button', { name: '保存新版本' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '创建副本' })).toBeEnabled();
});

it('requires confirmation only while the selected package is archived for both compose saves', async () => {
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  const strategy = db.strategies[0];
  db.packages.find(p => p.id === strategy.packages[0].id)!.archived = true;
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  await screen.findByLabelText('搜索策略库');
  fireEvent.change(screen.getByLabelText('生命周期'), { target: { value: 'all' } });
  fireEvent.click(document.getElementById(`strategy-edit-${strategy.id}@${strategy.version}`)!);
  const save = screen.getByRole('button', { name: '保存新版本' });
  const copy = screen.getByRole('button', { name: '创建副本' });
  const confirm = screen.getByRole('checkbox', { name: /明确沿用原归档包/ });
  expect(save).toBeDisabled(); expect(copy).toBeDisabled();
  fireEvent.click(confirm);
  expect(save).toBeEnabled(); expect(copy).toBeEnabled();
  fireEvent.change(screen.getByLabelText('排序'), { target: { value: '' } });
  expect(save).toBeDisabled(); expect(copy).toBeDisabled();
  fireEvent.change(screen.getByLabelText('排序'), { target: { value: strategy.configuration!.ranking } });
  fireEvent.click(document.getElementById('choose-package-screen')!);
  fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: '使用此包' })[0]);
  expect(screen.queryByRole('checkbox', { name: /明确沿用原归档包/ })).not.toBeInTheDocument();
  expect(save).toBeEnabled(); expect(copy).toBeEnabled();
});

it('saves an explicitly retained archived historical package', async () => {
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  const strategy = db.strategies[0];
  db.packages.find(p => p.id === strategy.packages[0].id)!.archived = true;
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  await screen.findByLabelText('搜索策略库');
  fireEvent.change(screen.getByLabelText('生命周期'), { target: { value: 'all' } });
  fireEvent.click(document.getElementById(`strategy-edit-${strategy.id}@${strategy.version}`)!);
  fireEvent.click(screen.getByRole('checkbox', { name: /明确沿用原归档包/ }));
  fireEvent.click(screen.getByRole('button', { name: '保存新版本' }));
  await waitFor(async () => expect((await repo.read()).strategies.some(s => s.id === strategy.id && s.version !== strategy.version && s.packages[0].id === strategy.packages[0].id)).toBe(true));
});

it.each([
  ['screen', { interfaceOutput: 'other' }, 'entry', '标的筛选与买入信号不能配合', '策略包接口不兼容'],
  ['entry', { interfaceOutput: 'other' }, 'exit', '买入信号与止盈止损不能配合', '策略包接口不兼容'],
  ['screen', { interfaceInput: 'other' }, 'screen', '此包不能用于当前标的范围', '策略包接口不兼容'],
  ['exit', { interfaceOutput: 'other' }, 'exit', '此包不能完成交易处理', '策略包接口不兼容'],
  ['entry', { dataRequirements: [] }, 'entry', '此包的运行信息不完整', '包能力、数据或执行语义未声明'],
  ['exit', { marketScope: '美股' }, 'exit', '此包不适用于当前市场', '策略包市场不兼容'],
] as const)('locates a %s package compatibility problem and clears it after replacement', async (changedKind, patch, warningKind, warning, reason) => {
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  const strategy = db.strategies[0];
  const locked = strategy.packages.find(p => p.kind === changedKind)!;
  Object.assign(locked, patch);
  Object.assign(db.packages.find(p => p.id === locked.id)!, patch);
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  await screen.findByLabelText('搜索策略库');
  fireEvent.click(document.getElementById(`strategy-edit-${strategy.id}@${strategy.version}`)!);
  const slot = document.querySelector<HTMLElement>(`.compose-slot--${warningKind}`)!;
  expect(within(slot).getByText(new RegExp(warning))).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent(reason);
  expect(screen.getByRole('button', { name: '保存新版本' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '创建副本' })).toBeDisabled();
  fireEvent.click(document.getElementById(`choose-package-${changedKind}`)!);
  const dialog = screen.getByRole('dialog');
  const replacement = db.packages.find(p => p.kind === changedKind && p.id !== locked.id)!;
  const row = within(dialog).getByText(new RegExp(replacement.name)).closest('.catalog-row') as HTMLElement;
  fireEvent.click(within(row).getByRole('button', { name: '使用此包' }));
  expect(screen.queryByText(new RegExp(warning))).not.toBeInTheDocument();
  expect(screen.queryByText(reason)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '保存新版本' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '创建副本' })).toBeEnabled();
});

it('retains the long-directory snapshot and triggering draft control when the task DOM clamps scroll', async () => {
  const repo = createCatalog(localStorage, serial);
  const db = await repo.read();
  db.drafts = Array.from({ length: 8 }, (_, i) => ({ id: `long-draft-${i}`, submissionKey: `long-draft-${i}`, name: `长目录草稿 ${i + 1}`, step: 1, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [], funds: {}, partial: false }));
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  const first = render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  const search = await screen.findByLabelText('搜索实验');
  await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
  fireEvent.change(search, { target: { value: '长目录草稿' } });
  const scroll = document.querySelector<HTMLElement>('[data-strategy-scroll]')!;
  let offset = 0;
  // jsdom has no layout: a committed shorter task DOM reduces the browser's scroll range.
  Object.defineProperty(scroll, 'scrollTop', { configurable: true, get: () => {
    if (document.querySelector('.wizard-steps')) offset = Math.min(offset, 174);
    return offset;
  }, set: (value: number) => { offset = value; } });
  const resume = screen.getAllByRole('button', { name: '继续编辑' }).at(-1)!;
  resume.focus(); scroll.scrollTop = 193; fireEvent.scroll(scroll);
  expect(JSON.parse(sessionStorage.getItem('strategy-directory-views')!).experiments.scroll).toBe(193);

  fireEvent.click(resume);
  await waitFor(() => expect(scroll.scrollTop).toBe(0));
  expect(JSON.parse(sessionStorage.getItem('strategy-directory-views')!).experiments.scroll).toBe(193);
  expect(screen.getByLabelText('实验名称')).toHaveValue('长目录草稿 8');
  fireEvent.click(screen.getByRole('button', { name: '离开' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '放弃本次修改' }));
  await waitFor(() => {
    expect(scroll.scrollTop).toBe(193);
    expect(screen.getByLabelText('搜索实验')).toHaveValue('长目录草稿');
    expect(screen.getAllByRole('button', { name: '继续编辑' }).at(-1)).toHaveFocus();
  });
  expect((await repo.read()).drafts).toEqual(db.drafts);

  first.unmount();
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  await screen.findByLabelText('搜索实验');
  await waitFor(() => {
    expect(document.querySelector<HTMLElement>('[data-strategy-scroll]')!.scrollTop).toBe(193);
    expect(screen.getByLabelText('搜索实验')).toHaveValue('长目录草稿');
    expect(screen.getAllByRole('button', { name: '继续编辑' }).at(-1)).toHaveFocus();
  });
});

it.each([
  ['2024-06-14', '09:30', 'Asia/Shanghai', 1],
  ['2024-06-14', '10:00', 'Asia/Shanghai', 1],
  ['2024-06-14', '14:59', 'Asia/Shanghai', 1],
  ['2024-06-15', '15:00', 'Asia/Shanghai', 1],
  ['2024-06-14', '', 'Asia/Shanghai', 1],
  ['2024-06-14', '15:00', 'UTC', 1],
  ['2024-06-14', '10:00', 'Asia/Shanghai', 2],
  ['2024-06-14', '10:00', 'Asia/Shanghai', 3],
  ['2024-06-14', '10:00', 'Asia/Shanghai', 4],
])('blocks unsupported start %s %s %s at saved step %i before showing candidates', async (date, time, timezone, step) => {
  const repo = createCatalog(localStorage, serial); const db = await repo.read(); const s = db.strategies[0]; const key = `${s.id}@${s.version}`;
  db.drafts.push({ id: 'start', submissionKey: 'start', name: '保留名称', step, date, time, timezone, market: 'A股', universe: '沪深300', duration: '1周', selected: [key], funds: { [key]: { capital: '100000', currency: 'CNY', feePercent: '0.03', slippagePercent: '0.1', shareRule: 'whole' } }, partial: false });
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  expect(screen.getByRole('alert')).toHaveTextContent(/起点/);
  expect(screen.queryByText('示例标的 A')).not.toBeInTheDocument();
  if (step === 1 || step === 2 || step === 3) expect(screen.getByRole('button', { name: '下一步' })).toBeDisabled();
  else expect(screen.getByRole('button', { name: '确认创建' })).toBeDisabled();
});

it('explains archived dependencies for every locked version while retaining edit access', async () => {
  const repo = createCatalog(localStorage, serial); const db = await repo.read(); const base = db.strategies[0];
  db.strategies.push({ ...base, version: '1.3', packages: base.packages.map((p, i) => i === 0 ? { ...p, version: '1.0' } : p) });
  db.packages[0].archived = true;
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.change(await screen.findByLabelText('生命周期'), { target: { value: 'all' } });
  fireEvent.click(screen.getByRole('combobox', { name: '版本范围' }));
  fireEvent.click(screen.getByRole('option', { name: '全部版本' }));
  for (const version of ['1.4', '1.3']) {
    const row = document.getElementById(`strategy-detail-${base.id}@${version}`)!.closest('.catalog-strategy-row')!;
    expect(within(row as HTMLElement).getByText(/已归档.*恢复或替换/)).toBeInTheDocument();
    expect(within(row as HTMLElement).getByRole('button', { name: '编辑' })).toBeEnabled();
  }
});

it('explains a missing locked package version rather than offering it for new experiments', async () => {
  const repo = createCatalog(localStorage, serial); const db = await repo.read(); const base = db.strategies[0];
  db.packages = db.packages.filter(p => p.id !== base.packages[0].id);
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  const button = await screen.findByRole('button', { name: base.name });
  expect(within(button.closest('.catalog-strategy-row') as HTMLElement).getByText(/锁定版本缺失.*替换/)).toBeInTheDocument();
});

it('recovers the catalog after an initial storage read failure', async () => {
  const original = window.localStorage.getItem.bind(window.localStorage);
  let failing = true;
  const spy = vi.spyOn(window.localStorage, 'getItem').mockImplementation(function (key: string) {
    if (key === 'tradereview.strategy-workbench.v12.catalog' && failing) throw new Error('storage unavailable');
    return original(key);
  });
  try {
    render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
    await screen.findByText(/读取策略库失败/);
    expect(screen.getByRole('complementary', { name: '主导航' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '返回首页' })).toHaveAttribute('href', '/');
    failing = false;
    fireEvent.click(screen.getByRole('button', { name: '重新读取' }));
    await screen.findByRole('button', { name: '完整策略' });
  } finally { spy.mockRestore(); }
});

it('returns to the current experiment when catalog reading fails', async () => {
  const original = window.localStorage.getItem.bind(window.localStorage);
  const spy = vi.spyOn(window.localStorage, 'getItem').mockImplementation(key => {
    if (key === 'tradereview.strategy-workbench.v12.catalog') throw new Error('storage unavailable');
    return original(key);
  });
  const onBack = vi.fn();
  try {
    render(<CatalogUI onBack={onBack} onOpenExperiment={vi.fn()} hasCurrentExperiment />);
    await screen.findByText(/读取实验失败/);
    fireEvent.click(screen.getByRole('button', { name: '返回实验' }));
    expect(onBack).toHaveBeenCalledOnce();
  } finally { spy.mockRestore(); }
});

it('signals navigation completion after confirming departure from a draft', async () => {
  localStorage.setItem('tradereview.strategy-workbench.v12.demo.nav', 'expanded');
  const completed = vi.fn();
  window.addEventListener('strategy-navigation-complete', completed);
  try {
    render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: '新建实验' }));
    fireEvent.click(screen.getByRole('button', { name: '策略库' }));
    fireEvent.click(screen.getByRole('button', { name: '放弃本次修改' }));
    expect(await screen.findByRole('heading', { name: '策略库' })).toBeInTheDocument();
    expect(completed).toHaveBeenCalledOnce();
  } finally { window.removeEventListener('strategy-navigation-complete', completed); }
});

it('explains the different consequences of archiving and restoring a rule', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getAllByRole('button', { name: '归档' })[0]);
  expect(screen.getByText(/新选择不可使用归档包/)).toBeInTheDocument();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认归档' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  fireEvent.change(screen.getByLabelText('生命周期'), { target: { value: 'archived' } });
  fireEvent.click(screen.getByRole('button', { name: '恢复' }));
  expect(screen.getByText(/恢复后可再次用于新选择/)).toBeInTheDocument();
  expect(screen.queryByText(/新选择不可使用归档包/)).not.toBeInTheDocument();
});

it('returns focus to the lifecycle filter when restoring empties the filtered list', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getAllByRole('button', { name: '归档' })[0]);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认归档' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  fireEvent.change(screen.getByLabelText('生命周期'), { target: { value: 'archived' } });
  fireEvent.click(screen.getByRole('button', { name: '恢复' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认恢复' }));
  await waitFor(() => expect(screen.getByLabelText('生命周期')).toHaveFocus());
});

it('keeps focus on the selected catalog tab when switching between strategy and rules', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  const screenTab = await screen.findByRole('button', { name: '标的筛选' });
  screenTab.focus();
  fireEvent.click(screenTab);
  await waitFor(() => expect(screen.getByRole('button', { name: '标的筛选' })).toHaveFocus());
  screen.getByRole('button', { name: '完整策略' }).focus();
  fireEvent.click(screen.getByRole('button', { name: '完整策略' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '完整策略' })).toHaveFocus());
});

it('requires renewed partial-range consent after the research range changes', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '新建实验' }));
  fireEvent.change(screen.getByLabelText('实验名称'), { target: { value: '范围验收' } });
  fireEvent.change(screen.getByLabelText('起始日期'), { target: { value: '2024-07-10' } });
  fireEvent.change(screen.getByLabelText('起始时间'), { target: { value: '15:00' } });
  fireEvent.change(screen.getByLabelText('期限'), { target: { value: '1周' } });
  const partial = screen.getByRole('checkbox', { name: /数据不足，明确选择部分区间/ });
  expect(screen.getByRole('button', { name: '下一步' })).toBeDisabled();
  fireEvent.click(partial);
  expect(screen.getByRole('button', { name: '下一步' })).toBeEnabled();
  fireEvent.change(screen.getByLabelText('起始日期'), { target: { value: '2024-07-09' } });
  expect(screen.getByRole('checkbox', { name: /数据不足，明确选择部分区间/ })).not.toBeChecked();
  expect(screen.getByRole('button', { name: '下一步' })).toBeDisabled();
});

it('shows version and referencing strategy count when arranging rules', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const row = screen.getByText('质量筛选', { exact: false }).closest('.catalog-order-row')!;
  expect(within(row as HTMLElement).getByText(/v2\.0/)).toBeInTheDocument();
  expect(within(row as HTMLElement).getByText('1')).toHaveClass('catalog-order-count');
  const selection = within(row as HTMLElement).getByRole('checkbox', { name: '选择质量筛选' });
  expect(selection).toBeChecked();
  expect(screen.getByRole('button', { name: '下移' })).toBeInTheDocument();
  fireEvent.click(selection);
  expect(selection).not.toBeChecked();
  expect(screen.getByRole('button', { name: '下移' })).toBeDisabled();
  fireEvent.click(selection);
  expect(selection).toBeChecked();
});

it('discloses each package execution and separates strategy-wide trading limits', async () => {
  const repo = createCatalog(localStorage, serial); const db = await repo.read();
  for (const p of db.packages) p.execution = p.kind === 'screen' ? '' : `原始执行说明 ${p.id}`;
  vi.spyOn(repo, 'read').mockResolvedValue(db);
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  for (const [kind, label] of [['screen', '标的筛选'], ['entry', '买入信号'], ['exit', '止盈止损']] as const) {
    fireEvent.click(await screen.findByRole('button', { name: label }));
    fireEvent.click(screen.getAllByRole('button', { name: '查看详情' })[0]);
    const dialog = screen.getByRole('dialog');
    const pkg = db.packages.find(p => p.kind === kind && dialog.getAttribute('aria-label') === `${p.name}详情`)!;
    expect(pkg).toBeDefined();
    const execution = within(dialog).getByRole('heading', { name: '该包的执行说明' });
    expect(execution.nextElementSibling).toHaveTextContent(pkg.execution || '未提供');
    expect(within(dialog).getByText('执行口径')).toBeInTheDocument();
    const limits = within(dialog).getByRole('heading', { name: '完整策略的成交限制' });
    expect(limits.nextElementSibling).toHaveTextContent('跳空、未成交、再入场和止损成交价格均未单独提供');
    expect(limits.nextElementSibling).toHaveTextContent('日线不能推断盘中先后，不保证以止损价成交');
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }));
  }
});

it('does not select or consent to a new strategy version when replacing a package in the wizard', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, serial); const db = await repo.read();
  const base = db.strategies[0]; base.previewStatus = 'missing-data'; base.partialData = true;
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  await repo.saveDraft({ id: 'version-wizard', submissionKey: 'version-wizard', name: '版本验收', step: 2, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [`${base.id}@${base.version}`], funds: {}, partial: false }, db.revision);
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  fireEvent.click(screen.getByRole('button', { name: '更换包' }));
  fireEvent.click(screen.getByRole('button', { name: '保存新版本' }));
  await waitFor(() => expect(Array.from(document.querySelectorAll('.wizard-strategy-row')).some(row => row.textContent?.includes('v1.5'))).toBe(true));
  const rows = document.querySelectorAll('.wizard-strategy-row');
  const newRow = Array.from(rows).find(row => row.textContent?.includes('v1.5'))!;
  expect(within(newRow as HTMLElement).getByRole('checkbox', { name: /选择 .* v1.5/ })).not.toBeChecked();
});
