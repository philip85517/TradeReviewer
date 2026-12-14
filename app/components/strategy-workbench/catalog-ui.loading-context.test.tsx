import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { CatalogUI } from './catalog-ui';
import { createCatalog } from '../../lib/strategy-workbench/catalog';

const serial = <T,>(fn: () => Promise<T>) => fn();
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); });

it.each(['library', 'experiments'] as const)('keeps pending, failure and retry aligned with the current section, starting in %s', async initialSection => {
  localStorage.setItem('tradereview.strategy-workbench.v12.demo.nav', 'expanded');
  const real = createCatalog(localStorage, serial);
  const db = await real.read();
  const first = deferred<typeof db>();
  const second = deferred<typeof db>();
  const read = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const catalog = { ...real, read };
  render(<CatalogUI catalog={catalog} initialSection={initialSection} onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  const nav = within(screen.getByRole('navigation', { name: '策略台目录' }));
  const check = (section: 'library' | 'experiments', state: 'pending' | 'error') => {
    const name = section === 'library' ? '策略库' : '我的实验';
    const subject = section === 'library' ? '策略库' : '实验';
    expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    expect(nav.getByRole('button', { name })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText(state === 'pending' ? `正在读取${subject}…` : `读取${subject}失败，请稍后重试。`)).toBeInTheDocument();
  };
  const other = initialSection === 'library' ? 'experiments' : 'library';
  const change = (section: 'library' | 'experiments') => fireEvent.click(nav.getByRole('button', { name: section === 'library' ? '策略库' : '我的实验' }));
  check(initialSection, 'pending');
  change(other); check(other, 'pending');
  change(initialSection); check(initialSection, 'pending');
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => first.reject(new Error('read failed')));
  check(initialSection, 'error');
  expect(screen.getByRole('link', { name: '返回首页' })).toHaveAttribute('href', '/');
  change(other); check(other, 'error');
  change(initialSection); check(initialSection, 'error');
  expect(read).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '重新读取' }));
  check(initialSection, 'pending');
  change(other); check(other, 'pending');
  expect(read).toHaveBeenCalledTimes(2);
  await act(async () => second.resolve(db));
  expect(await screen.findByRole('heading', { name: other === 'library' ? '策略库' : '我的实验' })).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: other === 'library' ? '完整策略' : '新建实验' })).toBeInTheDocument();
  expect(read).toHaveBeenCalledTimes(2);
});

it('keeps the return-to-experiment action during a failed initial read', async () => {
  const real = createCatalog(localStorage, serial);
  const read = vi.fn().mockRejectedValue(new Error('read failed'));
  const onBack = vi.fn();
  render(<CatalogUI catalog={{ ...real, read }} onBack={onBack} onOpenExperiment={vi.fn()} hasCurrentExperiment />);
  expect(await screen.findByText('读取实验失败，请稍后重试。')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '返回实验' }));
  expect(onBack).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledTimes(1);
});

it('returns focus after an initial retry succeeds, unless the user moved it during the read', async () => {
  const real = createCatalog(localStorage, serial);
  const db = await real.read();
  const pending = deferred<typeof db>();
  const read = vi.fn().mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(pending.promise);
  render(<CatalogUI catalog={{ ...real, read }} onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  const retry = await screen.findByRole('button', { name: '重新读取' });
  retry.focus(); fireEvent.click(retry);
  await act(async () => pending.resolve(db));
  expect(await screen.findByRole('heading', { name: '我的实验' })).toHaveFocus();
  cleanup();
  const pending2 = deferred<typeof db>();
  const read2 = vi.fn().mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(pending2.promise);
  render(<CatalogUI catalog={{ ...real, read: read2 }} onBack={vi.fn()} onOpenExperiment={vi.fn()} />);
  const retry2 = await screen.findByRole('button', { name: '重新读取' });
  retry2.focus(); fireEvent.click(retry2);
  const nav = screen.getByRole('link', { name: '首页' }); nav.focus();
  await act(async () => pending2.resolve(db));
  expect(nav).toHaveFocus();
});
