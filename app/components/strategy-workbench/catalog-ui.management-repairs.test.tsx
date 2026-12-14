import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CatalogUI } from './catalog-ui';
import { createCatalog } from '../../lib/strategy-workbench/catalog';
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); });
it('retains invalid order position and clears its error on correction', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const input = screen.getAllByLabelText(/组内位置/)[0] as HTMLInputElement;
  const original = input.value;
  fireEvent.change(input, { target: { value: '0' } }); fireEvent.blur(input);
  expect(input.value).toBe('0');
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByRole('alert')).toHaveTextContent('请输入本组有效位置');
  fireEvent.change(input, { target: { value: original } }); fireEvent.blur(input);
  expect(screen.queryByText(/请输入本组有效位置/)).not.toBeInTheDocument();
});
it('keeps invalid Enter feedback and input focus until correction or selection change', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const input = screen.getByRole('spinbutton');
  input.focus();
  fireEvent.change(input, { target: { value: '1' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.change(input, { target: { value: '4' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(input).toHaveFocus();
  expect(input).toHaveValue(4);
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByRole('alert')).toHaveTextContent('请输入本组有效位置');
  expect(screen.getByRole('button', { name: '保存顺序' })).toBeDisabled();
  await new Promise(resolve => requestAnimationFrame(resolve));
  expect(input).toHaveFocus();
  expect(screen.getByRole('alert')).toBeVisible();
  fireEvent.change(input, { target: { value: '1' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(input).toHaveFocus();
  expect(input).not.toHaveAttribute('aria-invalid');
  expect(screen.getByRole('button', { name: '保存顺序' })).toBeEnabled();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  fireEvent.change(input, { target: { value: '4' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.click(screen.getAllByRole('checkbox')[1]);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
it('retains an empty position as an error and blocks saving until corrected', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const input = screen.getByRole('spinbutton');
  fireEvent.change(input, { target: { value: '' } });
  fireEvent.blur(input);
  expect(input).toHaveValue(null);
  expect(screen.getByRole('alert')).toHaveTextContent('请输入本组有效位置');
  expect(screen.getByRole('button', { name: '保存顺序' })).toBeDisabled();
  fireEvent.change(input, { target: { value: '1' } });
  fireEvent.blur(input);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '保存顺序' })).toBeEnabled();
});
it('explicit reread replaces stale ordering with the latest server order', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, fn => fn()); const initial = await repo.read();
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' })); fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const rows = () => Array.from(document.querySelectorAll('.catalog-order-row'));
  const before = rows().map(row => row.textContent);
  const kind = initial.packages.find(p => before[0]?.includes(p.name))!.kind;
  const ids = initial.packages.filter(p => p.kind === kind && !p.archived).sort((a,b) => Number(b.pinned)-Number(a.pinned) || a.order-b.order).map(p => p.id).reverse();
  await repo.reorder(kind, ids, initial.revision);
  fireEvent.click(screen.getByRole('button', { name: '保存顺序' }));
  fireEvent.click(await screen.findByRole('button', { name: '重新读取' }));
  await screen.findByText(new RegExp(initial.packages.find(p => p.id === ids[0])!.name));
  expect(rows()[0].textContent).toContain(initial.packages.find(p => p.id === ids[0])!.name);
});
it('explains archive scope and recovery and names the confirmation', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getAllByRole('button', { name: '归档' })[0]);
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(/已归档筛选中恢复/)).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: '确认归档' })).toBeInTheDocument();
});

it.each([['归档', 'Escape'], ['归档', '取消'], ['恢复', 'Escape'], ['恢复', '取消']] as const)(
  'returns focus synchronously after %s %s without writing', async (operation, cancellation) => {
    const repo = createCatalog(localStorage, fn => fn()); let db = await repo.read();
    const item = db.packages.find(p => p.kind === 'screen' && !p.archived)!;
    if (operation === '恢复') db = await repo.archive(item.id, true, db.revision, item.kind);
    const write = vi.spyOn(repo, 'archive');
    render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
    fireEvent.click(await screen.findByRole('button', {name: '标的筛选'}));
    if (operation === '恢复') fireEvent.change(screen.getByLabelText('生命周期'), {target: {value: 'archived'}});
    const trigger = document.getElementById(`package-archive-${item.id}`)!;
    trigger.focus(); fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog');
    const cancel = within(dialog).getByRole('button', {name: '取消'}); cancel.focus();
    if (cancellation === 'Escape') fireEvent.keyDown(window, {key: 'Escape'});
    else fireEvent.click(cancel);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(write).not.toHaveBeenCalled();
  },
);

it('returns archive cancellation to the lifecycle filter if its trigger is disabled', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', {name: '标的筛选'}));
  const trigger = screen.getAllByRole('button', {name: '归档'})[0] as HTMLButtonElement;
  trigger.focus(); fireEvent.click(trigger); trigger.disabled = true;
  const cancel = within(screen.getByRole('dialog')).getByRole('button', {name: '取消'}); cancel.focus(); fireEvent.click(cancel);
  expect(screen.getByLabelText('生命周期')).toHaveFocus();
});

it('rereads latest pin and archive changes before saving order', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, fn => fn()); let db = await repo.read();
  const [pinned, archived] = db.packages.filter(p => p.kind === 'screen' && !p.archived);
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  db = await repo.manage(pinned.id, { pinned: true, note: pinned.note, tags: pinned.tags }, db.revision, pinned.kind);
  db = await repo.archive(archived.id, true, db.revision, archived.kind);
  fireEvent.click(screen.getByRole('button', { name: '保存顺序' }));
  await screen.findByText(/版本冲突/);
  fireEvent.click(screen.getByRole('button', { name: '重新读取' }));
  await waitFor(() => expect(document.querySelectorAll('.catalog-order-row')).toHaveLength(1));
  expect(document.querySelector('.catalog-order-row')).toHaveTextContent(pinned.name);
  expect(screen.queryByLabelText(`${archived.name} 组内位置`)).not.toBeInTheDocument();
  expect(screen.getByLabelText(`${pinned.name} 组内位置`)).toHaveValue(1);
  fireEvent.click(screen.getByRole('button', { name: '保存顺序' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '保存顺序' })).not.toBeInTheDocument());
  const saved = await repo.read();
  expect(saved.packages.find(p => p.id === pinned.id)).toMatchObject({ pinned: true, archived: false });
  expect(saved.packages.find(p => p.id === archived.id)).toMatchObject({ archived: true });
});
it('normalizes a valid equivalent position on blur without moving the row', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const input = screen.getAllByLabelText(/组内位置/)[0] as HTMLInputElement;
  fireEvent.change(input, { target: { value: '1e0' } });
  fireEvent.blur(input);
  expect(input.value).toBe('1');
});
it('updates a position whose global index is unchanged when its pin group changes', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, fn => fn()); let db = await repo.read();
  const [first, second] = db.packages.filter(p => p.kind === 'screen' && !p.archived);
  db = await repo.manage(first.id, { pinned: true, tags: first.tags, note: first.note }, db.revision, first.kind);
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' })); fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  fireEvent.click(screen.getByRole('checkbox', { name: `选择${second.name}` }));
  expect(screen.getByLabelText(`${second.name} 组内位置`)).toHaveValue(1);
  await repo.manage(second.id, { pinned: true, tags: second.tags, note: second.note }, db.revision, second.kind);
  fireEvent.click(screen.getByRole('button', { name: '保存顺序' })); await screen.findByText(/版本冲突/);
  fireEvent.click(screen.getByRole('button', { name: '重新读取' }));
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  expect(screen.getByLabelText(`${second.name} 组内位置`)).toHaveValue(2);
});
it('blocks ordering edits and save while explicit reread is pending', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, fn => fn()); const db = await repo.read();
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' })); fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const p = db.packages[0]; await repo.manage(p.id, { pinned: p.pinned, tags: p.tags, note: '另一窗口' }, db.revision, p.kind);
  fireEvent.click(screen.getByRole('button', { name: '保存顺序' })); await screen.findByText(/版本冲突/);
  let release!: () => void; const gate = new Promise<void>(r => { release = r; });
  const read = repo.read.bind(repo); vi.spyOn(repo, 'read').mockImplementationOnce(async () => { await gate; return read(); });
  const reread = screen.getByRole('button', { name: '重新读取' }); reread.focus(); fireEvent.click(reread);
  expect(screen.getByRole('alert')).toHaveFocus();
  expect(screen.getByRole('alert')).toHaveClass('catalog-order-waiting');
  expect(within(screen.getByRole('alert')).getByText('正在重新读取顺序…')).toBeVisible();
  expect(screen.getByText(/版本冲突/).closest('[aria-hidden="true"]')).toBeInTheDocument();
  expect(reread).toBeDisabled();
  expect(screen.getByRole('button', { name: '保存顺序' })).toBeDisabled();
  expect(screen.getAllByRole('spinbutton')[0]).toBeDisabled();
  expect(screen.getAllByRole('button', { name: '下移' })[0]).toBeDisabled();
  release(); await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
});
it.each([false, true])('locks a pending reorder and settles safely (failure=%s)', async failure => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, fn => fn()); let release!: () => void; const gate = new Promise<void>(r => { release = r; });
  const reorder = repo.reorder.bind(repo); const spy = vi.spyOn(repo, 'reorder').mockImplementationOnce(async (...args) => { await gate; if (failure) throw new Error('保存失败'); return reorder(...args); });
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' })); fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  fireEvent.click(screen.getAllByRole('button', { name: '下移' })[0]);
  const order = screen.getAllByRole('spinbutton').map(input => input.getAttribute('aria-label'));
  fireEvent.click(screen.getByRole('button', { name: '保存顺序' }));
  expect(within(screen.getByRole('button', { name: '保存顺序' }).parentElement!).getByRole('status')).toHaveTextContent('正在保存顺序…');
  expect(screen.getByRole('button', { name: '保存顺序' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '取消' })).toBeDisabled();
  expect(screen.getAllByRole('spinbutton')[0]).toBeDisabled();
  expect(screen.getByRole('button', { name: '上移' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '保存顺序' })); expect(spy).toHaveBeenCalledTimes(1);
  release();
  if (failure) { await screen.findByText(/保存失败/); expect(screen.getByRole('button', { name: '保存顺序' })).toBeEnabled(); expect(screen.getAllByRole('spinbutton').map(input => input.getAttribute('aria-label'))).toEqual(order); }
  else await waitFor(() => expect(screen.queryByRole('button', { name: '保存顺序' })).not.toBeInTheDocument());
});

it('shows a pending save at the footer after an earlier save failure', async () => {
  const repo = createCatalog(localStorage, fn => fn());
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(repo, 'reorder').mockRejectedValueOnce(new Error('保存失败，请稍后重试')).mockImplementationOnce(async () => { await gate; throw new Error('保存失败，请稍后重试'); });
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const save = screen.getByRole('button', { name: '保存顺序' });
  fireEvent.click(save);
  await screen.findByRole('button', { name: '重试保存' });
  save.focus(); fireEvent.click(save);
  const footer = save.parentElement!;
  expect(within(footer).getByRole('status')).toHaveTextContent('正在保存顺序…');
  expect(footer).toHaveFocus();
  const parkedError = document.querySelector<HTMLElement>('.catalog-order-header [role="alert"]')!;
  expect(parkedError).toHaveAttribute('aria-hidden', 'true');
  expect(parkedError).not.toBeVisible();
  expect(screen.getAllByText('正在保存顺序…')).toHaveLength(2);
  expect(within(parkedError).getByText('正在保存顺序…')).not.toBeVisible();
  expect(within(footer).getByText('正在保存顺序…')).toBeVisible();
  release();
  await waitFor(() => expect(save).toBeEnabled());
  expect(within(footer).getByRole('status')).toBeEmptyDOMElement();
  expect(screen.getByRole('alert')).not.toHaveClass('catalog-order-waiting');
});

it('keeps focus on a usable action after a manual Tab move disables the original target', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const input = screen.getAllByLabelText(/组内位置/)[0] as HTMLInputElement;
  const label = input.getAttribute('aria-label')!;
  const target = screen.getByRole('button', { name: '取消' });
  input.focus();
  fireEvent.change(input, { target: { value: '2' } });
  fireEvent.keyDown(input, { key: 'Tab' });
  fireEvent.blur(input, { relatedTarget: target }); target.focus();
  await waitFor(() => expect(target).toHaveFocus());
  expect(screen.getByLabelText(label)).toHaveValue(2);
});

it('keeps focus on the position input after Enter moves the selected package', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const input = screen.getByRole('spinbutton');
  const label = input.getAttribute('aria-label')!;
  input.focus(); fireEvent.change(input, { target: { value: '2' } }); fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(screen.getByLabelText(label)).toHaveFocus());
  expect(screen.getByLabelText(label)).toHaveValue(2);
});

it('keeps the user’s chosen focus after a manual position change', async () => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const input = screen.getAllByLabelText(/组内位置/)[0] as HTMLInputElement;
  const target = screen.getByRole('button', { name: '取消' });
  input.focus(); fireEvent.change(input, { target: { value: '2' } });
  fireEvent.blur(input, { relatedTarget: target }); target.focus();
  await new Promise(resolve => requestAnimationFrame(resolve));
  expect(target).toHaveFocus();
});

it.each(['下移', '上移'])('keeps focus on the moved package after %s reaches a boundary', async direction => {
  render(<CatalogUI onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const rows = document.querySelectorAll<HTMLElement>('.catalog-order-row');
  const row = rows[direction === '下移' ? 0 : rows.length - 1];
  const checkbox = within(row).getByRole('checkbox') as HTMLInputElement;
  if (!checkbox.checked) fireEvent.click(checkbox);
  const trigger = screen.getByRole('button', { name: direction });
  trigger.focus(); fireEvent.click(trigger);
  await waitFor(() => expect(screen.getByRole('button', { name: direction === '下移' ? '上移' : '下移' })).toHaveFocus());
  expect(checkbox).toBeChecked();
});

it('restores a usable order target when reread succeeds after focus was lost', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, fn => fn());
  const db = await repo.read();
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const p = db.packages.find(item => item.kind === 'screen')!;
  await repo.manage(p.id, { pinned: p.pinned, tags: p.tags, note: '另一窗口' }, db.revision, p.kind);
  fireEvent.click(screen.getByRole('button', { name: '保存顺序' }));
  const reread = await screen.findByRole('button', { name: '重新读取' });
  reread.focus(); fireEvent.click(reread);
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  await waitFor(() => expect(document.querySelector('.catalog-order-row input')).toHaveFocus());
});

it('explains an empty order after reread and returns to the order command on cancel', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, fn: () => Promise<unknown>) => fn() } });
  const repo = createCatalog(localStorage, fn => fn()); let db = await repo.read();
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  for (const p of db.packages.filter(item => item.kind === 'screen' && !item.archived)) db = await repo.archive(p.id, true, db.revision, p.kind);
  fireEvent.click(screen.getByRole('button', { name: '保存顺序' }));
  fireEvent.click(await screen.findByRole('button', { name: '重新读取' }));
  await screen.findByText('暂无可整理的标的筛选');
  expect(screen.getByRole('button', { name: '保存顺序' })).toBeDisabled();
  const cancel = screen.getByRole('button', { name: '取消' });
  expect(cancel).toBeEnabled(); cancel.focus(); fireEvent.click(cancel);
  await waitFor(() => expect(screen.getByRole('button', { name: '整理顺序' })).toHaveFocus());
});

it('retries a failed order without losing the draft and persists it on success', async () => {
  Element.prototype.scrollIntoView = vi.fn();
  const repo = createCatalog(localStorage, fn => fn());
  const initial = await repo.read();
  const reorder = repo.reorder.bind(repo);
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  const spy = vi.spyOn(repo, 'reorder').mockRejectedValueOnce(new Error('保存失败，请稍后重试')).mockImplementationOnce(async () => { await gate; throw new Error('保存结果暂时无法确认，请重试'); }).mockImplementation(reorder);
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  fireEvent.click(screen.getAllByRole('button', { name: '下移' })[0]);
  const order = Array.from(document.querySelectorAll<HTMLElement>('.catalog-order-row')).map(row => row.dataset.orderId!);
  fireEvent.click(screen.getByRole('button', { name: '保存顺序' }));
  const retry = await screen.findByRole('button', { name: '重试保存' });
  expect(screen.getByRole('alert')).toHaveTextContent('保存失败 · 草稿保留');
  expect(screen.getByRole('alert')).not.toHaveClass('catalog-order-waiting');
  expect(retry).toHaveClass('primary');
  expect(screen.queryByRole('button', { name: '重新读取' })).not.toBeInTheDocument();
  retry.focus(); fireEvent.click(retry);
  expect(screen.getByRole('alert')).toHaveFocus();
  expect(screen.getByRole('alert')).toHaveClass('catalog-order-waiting');
  expect(within(screen.getByRole('alert')).getByText('正在保存顺序…')).toBeVisible();
  expect(screen.getByText(/保存失败/).closest('[aria-hidden="true"]')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '保存顺序' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '重试保存' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '保存顺序' }));
  expect(spy).toHaveBeenCalledTimes(2);
  const search = screen.getByRole('textbox', { name: '搜索策略库' }); search.focus(); release();
  await waitFor(() => expect(screen.getByRole('button', { name: '重试保存' })).toBeEnabled());
  await new Promise(resolve => requestAnimationFrame(resolve));
  expect(search).toHaveFocus();
  expect(screen.getByRole('alert')).toHaveTextContent('保存结果待确认 · 草稿保留');
  expect(screen.getByRole('alert')).not.toHaveClass('catalog-order-waiting');
  fireEvent.click(screen.getByRole('button', { name: '重试保存' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '保存顺序' })).not.toBeInTheDocument());
  expect(spy).toHaveBeenCalledTimes(3);
  expect(spy.mock.calls.map(call => [call[1], call[2]])).toEqual([[order, initial.revision], [order, initial.revision], [order, initial.revision]]);
  const saved = await repo.read();
  expect(saved.packages.filter(p => p.kind === 'screen' && !p.archived).sort((a, b) => a.order - b.order).map(p => p.id)).toEqual(order);
});

it('keeps conflict reread available after a reread failure, without offering retry save', async () => {
  Element.prototype.scrollIntoView = vi.fn();
  const repo = createCatalog(localStorage, fn => fn());
  const db = await repo.read();
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const p = db.packages.find(item => item.kind === 'screen')!;
  await repo.manage(p.id, { pinned: p.pinned, tags: p.tags, note: '另一窗口' }, db.revision, p.kind);
  fireEvent.click(screen.getByRole('button', { name: '保存顺序' }));
  const reread = await screen.findByRole('button', { name: '重新读取' });
  expect(screen.queryByRole('button', { name: '重试保存' })).not.toBeInTheDocument();
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(repo, 'read').mockImplementationOnce(async () => { await gate; throw new Error('读取失败，请稍后重试'); });
  reread.focus(); fireEvent.click(reread);
  expect(screen.getByRole('alert')).toHaveFocus();
  const search = screen.getByRole('textbox', { name: '搜索策略库' }); search.focus(); release();
  await screen.findByText(/重新读取失败/);
  await new Promise(resolve => requestAnimationFrame(resolve));
  expect(search).toHaveFocus();
  expect(screen.getByRole('button', { name: '重新读取' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: '重试保存' })).not.toBeInTheDocument();
});

 it('preserves a specific ordering failure reason', async () => {
  Element.prototype.scrollIntoView = vi.fn();
  const repo = createCatalog(localStorage, fn => fn());
  vi.spyOn(repo, 'reorder').mockRejectedValueOnce(new Error('浏览器存储空间不足'));
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  fireEvent.click(screen.getByRole('button', { name: '保存顺序' }));
  await screen.findByRole('button', { name: '重试保存' });
  expect(screen.getByRole('alert')).toHaveTextContent('浏览器存储空间不足 · 草稿保留');
});

it('keeps focus near pending order save and respects a later search focus on failure', async () => {
  Element.prototype.scrollIntoView = vi.fn();
  const repo = createCatalog(localStorage, fn => fn());
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(repo, 'reorder').mockImplementationOnce(async () => { await gate; throw new Error('保存失败'); });
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const save = screen.getByRole('button', { name: '保存顺序' }); save.focus(); fireEvent.click(save);
  expect(save).toBeDisabled();
  expect(save.closest('.catalog-order-footer')).toHaveFocus();
  const search = screen.getByRole('textbox', { name: '搜索策略库' }); search.focus(); release();
  await screen.findByRole('button', { name: '重试保存' });
  await new Promise(resolve => requestAnimationFrame(resolve));
  expect(search).toHaveFocus();
});

 it('respects search focus when a pending order save succeeds', async () => {
  const repo = createCatalog(localStorage, fn => fn());
  const reorder = repo.reorder.bind(repo);
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(repo, 'reorder').mockImplementationOnce(async (...args) => { await gate; return reorder(...args); });
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '整理顺序' }));
  const save = screen.getByRole('button', { name: '保存顺序' }); save.focus(); fireEvent.click(save);
  expect(save.closest('.catalog-order-footer')).toHaveFocus();
  const search = screen.getByRole('textbox', { name: '搜索策略库' }); search.focus(); release();
  await waitFor(() => expect(screen.queryByRole('button', { name: '保存顺序' })).not.toBeInTheDocument());
  expect(search).toHaveFocus();
});

it('returns focus to the visible neighbor when a saved package leaves the filter', async () => {
  const repo = createCatalog(localStorage, fn => fn()); let db = await repo.read();
  const items = db.packages.filter(p => p.kind === 'screen' && !p.archived);
  for (const p of items) db = await repo.manage(p.id, { pinned: false, tags: ['共同标签'], note: p.note }, db.revision, p.kind);
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  fireEvent.change(screen.getByLabelText('标签'), { target: { value: '共同标签' } });
  const buttons = screen.getAllByRole('button', { name: '管理' }); const neighbor = buttons[1];
  buttons[0].focus(); fireEvent.click(buttons[0]);
  fireEvent.change(screen.getByLabelText('标签（逗号分隔）'), { target: { value: '其他' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(neighbor).toHaveFocus());
});

it('returns to the active tag filter when the last result leaves it', async () => {
  const repo = createCatalog(localStorage, fn => fn()); let db = await repo.read();
  const item = db.packages.find(p => p.kind === 'screen' && !p.archived)!;
  db = await repo.manage(item.id, { pinned: item.pinned, tags: ['唯一标签'], note: item.note }, db.revision, item.kind);
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', { name: '标的筛选' }));
  const filter = screen.getByLabelText('标签'); fireEvent.change(filter, {target:{value:'唯一标签'}});
  fireEvent.click(screen.getByRole('button', {name:'管理'}));
  fireEvent.change(screen.getByLabelText('标签（逗号分隔）'), {target:{value:'更改'}});
  fireEvent.click(screen.getByRole('button', {name:'保存'}));
  await waitFor(() => expect(filter).toHaveFocus());
});

it('preserves the management draft after a failed save and retries it', async () => {
  const repo = createCatalog(localStorage, fn => fn()); const manage = repo.manage.bind(repo);
  vi.spyOn(repo, 'manage').mockRejectedValueOnce(new Error('保存失败，请稍后重试')).mockImplementation(manage);
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', {name:'标的筛选'}));
  fireEvent.click(screen.getAllByRole('button', {name:'管理'})[0]);
  const note = screen.getByLabelText('备注'); fireEvent.change(note, {target:{value:'保留草稿'}});
  fireEvent.click(screen.getByRole('button', {name:'保存'}));
  await screen.findByRole('alert'); expect(note).toHaveValue('保留草稿');
  expect(screen.getByRole('alert').parentElement).toHaveClass('catalog-management-feedback');
  fireEvent.click(screen.getByRole('button', {name:'保存'}));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect((await repo.read()).packages.some(p => p.note === '保留草稿')).toBe(true);
});

it('follows the same package to its new page after pinning', async () => {
  const repo = createCatalog(localStorage, fn => fn()); const db = await repo.read();
  const template = db.packages.find(p => p.kind === 'screen' && !p.archived)!;
  db.packages = [...db.packages.filter(p => p.kind !== 'screen'), ...Array.from({length: 9}, (_, i) => ({...template, id:`test-screen-${i}`, name:`测试包${i}`, pinned:false, publishedAt:`2024-06-${String(20-i).padStart(2,'0')}`}))];
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', {name:'标的筛选'}));
  fireEvent.click(screen.getByRole('button', {name:'下一页'}));
  const original = screen.getByRole('button', {name:'管理'}); const id = original.id;
  original.focus(); fireEvent.click(original);
  fireEvent.click(screen.getByLabelText('置顶'));
  fireEvent.click(screen.getByRole('button', {name:'保存'}));
  await waitFor(() => expect(document.getElementById(id)).toHaveFocus());
  expect(screen.getByText('第 1 页', {exact:false})).toBeInTheDocument();
});

it('parks focus inside the dialog during save and reread without losing the draft', async () => {
  const repo = createCatalog(localStorage, fn => fn());
  let releaseSave!: () => void; const saveGate = new Promise<void>(r => { releaseSave = r; });
  vi.spyOn(repo, 'manage').mockImplementationOnce(async () => { await saveGate; throw new Error('保存失败'); });
  render(<CatalogUI catalog={repo} onBack={vi.fn()} onOpenExperiment={vi.fn()} initialSection="library" />);
  fireEvent.click(await screen.findByRole('button', {name:'标的筛选'}));
  fireEvent.click(screen.getAllByRole('button', {name:'管理'})[0]);
  const dialog = screen.getByRole('dialog'); const note = within(dialog).getByLabelText('备注');
  fireEvent.change(note, {target:{value:'草稿'}});
  const save = within(dialog).getByRole('button', {name:'保存'}); save.focus(); fireEvent.click(save);
  expect(dialog).toHaveFocus(); expect(within(dialog).getByRole('status')).toHaveTextContent('正在保存');
  expect(fireEvent.keyDown(dialog, {key:'Tab'})).toBe(false); expect(dialog).toHaveFocus();
  releaseSave(); const reread = await within(dialog).findByRole('button', {name:'重新读取'});
  expect(note).toHaveValue('草稿');
  let releaseRead!: () => void; const readGate = new Promise<void>(r => { releaseRead = r; }); const read = repo.read.bind(repo);
  vi.spyOn(repo, 'read').mockImplementationOnce(async () => { await readGate; return read(); });
  reread.focus(); fireEvent.click(reread); expect(dialog).toHaveFocus();
  expect(within(dialog).getByRole('status')).toHaveTextContent('正在重新读取');
  releaseRead(); await waitFor(() => expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument());
  expect(dialog).toHaveFocus();
});
