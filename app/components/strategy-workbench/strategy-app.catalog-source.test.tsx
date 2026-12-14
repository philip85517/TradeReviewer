import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ local: vi.fn(), http: vi.fn(), ledger: vi.fn(), ledgerValue: {}, repo: { read: vi.fn() } }));
vi.mock('../../lib/strategy-workbench/catalog', () => ({ createCatalog: mocks.local }));
vi.mock('../../lib/strategy-workbench/http-catalog', () => ({ createHttpCatalog: mocks.http }));
vi.mock('../../lib/strategy-workbench/http-ledger', () => ({ createHttpLedgerSource: mocks.ledger }));
vi.mock('./catalog-ui', () => ({ CatalogUI: ({ catalog, onOpenExperiment, externalRunStatus }: any) => <div><span>external {String(externalRunStatus)}</span><span>catalog {catalog === mocks.repo ? 'selected' : 'wrong'}</span><button onClick={() => onOpenExperiment({ id: 'one' })}>open</button></div> }));
vi.mock('./run-workbench', () => ({ RunWorkbench: ({ catalog, onCatalog, ledgerSource }: any) => <div><span>ledger {ledgerSource === mocks.ledgerValue ? "selected" : "wrong"}</span><span>run {catalog === mocks.repo ? 'selected' : 'wrong'}</span><button onClick={onCatalog}>back</button></div> }));
import { StrategyApp } from './strategy-app';
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); vi.clearAllMocks(); mocks.repo.read.mockResolvedValue({ experiments: [{ id: 'one' }] }); mocks.ledger.mockReturnValue(mocks.ledgerValue); mocks.local.mockReturnValue(mocks.repo); mocks.http.mockReturnValue(mocks.repo); });
afterEach(cleanup);
it('shares the selected source through restoration, list, run and return', async () => {
 localStorage.setItem('tradereview.strategy-workbench.v12.current', 'one'); localStorage.setItem('tradereview.strategy-workbench.v12.screen', 'catalog');
 render(<StrategyApp catalogUrl="http://127.0.0.1:9999" />);
 expect(await screen.findByText('catalog selected')).toBeInTheDocument(); expect(screen.getByText('external true')).toBeInTheDocument();
 fireEvent.click(screen.getByText('open')); expect(screen.getByText('run selected')).toBeInTheDocument(); expect(screen.getByText('ledger selected')).toBeInTheDocument();
 fireEvent.click(screen.getByText('back')); expect(screen.getByText('catalog selected')).toBeInTheDocument();
 expect(mocks.repo.read).toHaveBeenCalled(); expect(mocks.http).toHaveBeenCalledTimes(1); expect(mocks.local).not.toHaveBeenCalled();
});
it('selects local source by default and does not construct it during SSR', async () => {
 renderToString(<StrategyApp />); expect(mocks.local).not.toHaveBeenCalled();
 render(<StrategyApp />); expect(await screen.findByText('catalog selected')).toBeInTheDocument(); expect(mocks.local).toHaveBeenCalledTimes(1);
});
it('shows a recoverable error when explicit configuration is invalid', async () => {
 mocks.http.mockImplementation(() => { throw new Error('invalid'); });
 render(<StrategyApp catalogUrl="bad" />); expect(await screen.findByRole('alert')).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: '重试' })); expect(await screen.findByRole('alert')).toBeInTheDocument(); expect(mocks.local).not.toHaveBeenCalled();
});
