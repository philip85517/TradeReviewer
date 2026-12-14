import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../../lib/strategy-workbench/catalog', () => ({ createCatalog: () => ({ read: mock.read }) }));
vi.mock('./catalog-ui', () => ({ CatalogUI: ({ initialSection }: { initialSection: string }) => <div>目录 {initialSection}</div> }));
vi.mock('./run-workbench', () => ({ RunWorkbench: ({ experiment, initialStage }: { experiment: {id:string}, initialStage:string }) => <div>{experiment.id} {initialStage}</div> }));
import { StrategyApp } from './strategy-app';
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); mock.read.mockReset(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
it('retains context through repeated failure and restores it on retry', async () => {
 localStorage.setItem('tradereview.strategy-workbench.v12.current', 'run-1');
 localStorage.setItem('tradereview.strategy-workbench.v12.stage.run-1', 'result');
 let resolve!: (value: unknown) => void;
 mock.read.mockRejectedValueOnce(new Error('private stack')).mockRejectedValueOnce(new Error('private stack')).mockImplementationOnce(() => new Promise(r => { resolve = r; }));
 render(<StrategyApp />);
 expect(await screen.findByRole('alert')).toBeInTheDocument();
 expect(screen.queryByText(/private stack/)).toBeNull();
 fireEvent.click(screen.getByRole('button', {name: /重试/}));
 await screen.findByRole('alert');
 fireEvent.click(screen.getByRole('button', {name: /重试/}));
 expect(await screen.findByRole('status')).toBeInTheDocument();
 expect(mock.read).toHaveBeenCalledTimes(3);
 resolve({experiments: [{id:'run-1'}]});
 expect(await screen.findByText('run-1 result')).toBeInTheDocument();
 expect(localStorage.getItem('tradereview.strategy-workbench.v12.current')).toBe('run-1');
});
it('handles synchronous storage failure and allows retry', async () => {
 const original = window.localStorage;
 Object.defineProperty(window, 'localStorage', { configurable: true, value: { getItem: () => { throw new Error('secret'); } } });
 render(<StrategyApp />);
 expect(await screen.findByRole('alert')).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', {name: '展开导航'}));
 expect(screen.getByRole('button', {name: '收起导航'})).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', {name: '收起导航'}));
 expect(screen.getByRole('button', {name: '展开导航'})).toBeInTheDocument();
 Object.defineProperty(window, 'localStorage', { configurable: true, value: original });
 fireEvent.click(screen.getByRole('button', {name: /重试/}));
 await waitFor(() => expect(screen.getByText('目录 experiments')).toBeInTheDocument());
});
it('ignores a delayed read after unmount', async () => {
 localStorage.setItem('tradereview.strategy-workbench.v12.current', 'run-1');
 let resolve!: (value: unknown) => void;
 mock.read.mockImplementation(() => new Promise(r => { resolve = r; }));
 const view = render(<StrategyApp />);
 expect(screen.getByRole('status')).toBeInTheDocument();
 view.unmount();
 resolve({experiments: [{id:'run-1'}]});
 await Promise.resolve();
 expect(screen.queryByText('run-1 observe')).toBeNull();
});
it('restores the saved catalog section when the saved screen is catalog', async () => {
 localStorage.setItem('tradereview.strategy-workbench.v12.current', 'run-1');
 localStorage.setItem('tradereview.strategy-workbench.v12.screen', 'catalog');
 sessionStorage.setItem('strategy-business-section', 'library');
 mock.read.mockResolvedValue({experiments: [{id:'run-1'}]});
 render(<StrategyApp />);
 expect(await screen.findByText('目录 library')).toBeInTheDocument();
});

it('does not read the catalog when there is no saved experiment', async () => {
 render(<StrategyApp />);
 expect(await screen.findByText('目录 experiments')).toBeInTheDocument();
 expect(mock.read).not.toHaveBeenCalled();
});
it('keeps a missing experiment ID and retries without concurrent reads', async () => {
 localStorage.setItem('tradereview.strategy-workbench.v12.current', 'missing');
 let resolve!: (value: unknown) => void;
 mock.read.mockResolvedValueOnce({experiments: []}).mockImplementationOnce(() => new Promise(r => { resolve = r; }));
 render(<StrategyApp />);
 const retry = await screen.findByRole('button', {name: /重试/});
 fireEvent.click(retry);
 fireEvent.click(retry);
 expect(screen.getByRole('status')).toBeInTheDocument();
 expect(mock.read).toHaveBeenCalledTimes(2);
 expect(localStorage.getItem('tradereview.strategy-workbench.v12.current')).toBe('missing');
 resolve({experiments: [{id:'missing'}]});
 expect(await screen.findByText('missing observe')).toBeInTheDocument();
});
it('shows retry when session storage fails with the real shell', async () => {
 const original = window.sessionStorage;
 Object.defineProperty(window, 'sessionStorage', { configurable: true, value: { getItem: () => { throw new Error('secret'); } } });
 render(<StrategyApp />);
 expect(await screen.findByRole('alert')).toBeInTheDocument();
 Object.defineProperty(window, 'sessionStorage', { configurable: true, value: original });
 fireEvent.click(screen.getByRole('button', {name: /重试/}));
 expect(await screen.findByText('目录 experiments')).toBeInTheDocument();
});

it('lets a missing experiment return to the active catalog without clearing its saved ID', async () => {
  const key = 'tradereview.strategy-workbench.v12.current';
  localStorage.setItem(key, 'old-id');
  mock.read.mockResolvedValue({ experiments: [] });
  const view = render(<StrategyApp />);
  fireEvent.click(await screen.findByRole('button', { name: '返回实验列表' }));
  expect(await screen.findByText('目录 experiments')).toBeInTheDocument();
  view.unmount();
  render(<StrategyApp />);
  expect(await screen.findByText('目录 experiments')).toBeInTheDocument();
  expect(localStorage.getItem(key)).toBe('old-id');
});
