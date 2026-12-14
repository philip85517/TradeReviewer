import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../../lib/strategy-workbench/catalog', () => ({ createCatalog: () => ({ read: mock.read }) }));
vi.mock('./catalog-ui', () => ({ CatalogUI: ({ initialSection, hasCurrentExperiment, onBack }: { initialSection: string; hasCurrentExperiment: boolean; onBack: () => void }) => <div>目录 {initialSection}{hasCurrentExperiment && <button onClick={onBack}>返回实验</button>}</div> }));
vi.mock('./run-workbench', () => ({ RunWorkbench: ({ experiment }: {experiment:{id:string}}) => <div>运行 {experiment.id}</div> }));
import { StrategyApp } from './strategy-app';
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); mock.read.mockReset(); });
it('restores a saved catalog without reading the last experiment and resolves it only on return', async () => {
 localStorage.setItem('tradereview.strategy-workbench.v12.current','run-1');
 localStorage.setItem('tradereview.strategy-workbench.v12.screen','catalog');
 sessionStorage.setItem('strategy-business-section','library');
 mock.read.mockResolvedValue({experiments:[{id:'run-1'}]});
 render(<StrategyApp/>);
 expect(await screen.findByText(/目录 library/)).toBeInTheDocument();
 expect(mock.read).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'返回实验'}));
 await waitFor(()=>expect(screen.getByText('运行 run-1')).toBeInTheDocument());
 expect(mock.read).toHaveBeenCalledOnce();
});
it('explains a missing saved experiment when the user returns from the catalog', async () => {
 localStorage.setItem('tradereview.strategy-workbench.v12.current','missing');
 localStorage.setItem('tradereview.strategy-workbench.v12.screen','catalog');
 mock.read.mockResolvedValue({experiments:[]});
 render(<StrategyApp/>);
 fireEvent.click(await screen.findByRole('button',{name:'返回实验'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('当前列表里没有上次打开的实验');
 expect(screen.getByRole('button',{name:'返回实验列表'})).toBeInTheDocument();
});
