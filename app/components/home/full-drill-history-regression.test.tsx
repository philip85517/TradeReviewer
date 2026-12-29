import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createMockSource, DEFAULT_REQUEST } from './mock-source';
import { FullHomepage } from './full-homepage';
import type { FullRequestV1, FullResultV1 } from '../../lib/home/full-contracts';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/home');
});

const coverage = {
  universeComplete: true,
  confirmedClosedCount: 0,
  closedCount: 0,
  knownNetCount: 0,
  unknownNetCount: 0,
  reasons: [],
  sourceRefsKey: 'full-drill-history-fixture',
};
const amount = (value: string) => ({ value, currency: 'CNY', reasons: [] as string[] });

async function fullResult(request: FullRequestV1, mode: FullRequestV1['contribution']['mode'], drilled: boolean): Promise<FullResultV1> {
  const core = await createMockSource({ scenario: 'normal', delayMs: 0 }).readHome(DEFAULT_REQUEST, new AbortController().signal);
  const item = {
    id: 'position-cn-chip',
    instrumentId: 'CN:159813',
    accountId: core.accounts[1]?.id ?? 'account-1',
    market: 'CN' as const,
    name: '芯片',
    code: '159813',
    exchange: 'CN-SZ',
    currency: 'CNY',
    assetType: 'stock',
    positionKey: 'position-cn-chip',
    tradeSetId: 'trades-cn-chip',
    open: mode === 'current',
  };
  const market = (marketName: 'CN' | 'HK' | 'US', value: string) => ({
    market: marketName,
    net: amount(value),
    realized: amount(value),
    unrealizedChange: amount('0'),
    fees: amount('0'),
    count: 1,
    coverage,
  });
  const symbol = {
    ...item,
    net: amount('60'),
    realized: amount('80'),
    unrealizedChange: amount('-20'),
    fees: amount('0'),
    roundCount: 1,
  };
  const contribution = {
    mode,
    category: 'all' as const,
    rows: drilled ? [symbol] : [],
    total: drilled ? 1 : 3,
    page: 1,
    pages: 1,
    net: amount(drilled ? '60' : '60'),
    fees: amount('0'),
    coverage,
    categories: [{ category: 'all' as const, net: amount('60'), realized: amount('60'), unrealizedChange: amount('0'), fees: amount('0'), count: 3, coverage }],
    markets: [market('CN', '60'), market('HK', '0'), market('US', '0')],
  };
  return {
    schema: 'full-home-v1',
    releaseId: 'full-drill-history-release',
    evidenceTransport: 'release-key-v2',
    manifest: {
      schema: 'full-home-v1',
      releaseId: 'full-drill-history-release',
      sourceSequence: 1,
      asOf: '2026-11-18T01:00:00Z',
      businessDate: '2026-11-18',
      timezone: 'Asia/Shanghai',
      fx: {},
      fxVersion: 'fixture',
      capabilities: [],
      moduleComplete: true,
      modules: {},
    },
    request,
    selectionKey: `${mode}-${drilled ? 'CN' : 'all'}`,
    queryArtifactId: `${mode}-${drilled ? 'CN' : 'all'}`,
    core: {
      ...core,
      snapshot: {
        releaseId: 'full-drill-history-release',
        scopeId: request.selection.market,
        scopeVersion: 'one',
        sourceSequence: 1,
        computedAt: '2026-11-18',
        valuationCutoff: '2026-11-18',
        businessDate: '2026-11-18',
      },
    },
    history: {
      coverage,
      net: amount('0'),
      fees: amount('0'),
      confirmedNet: amount('0'),
      confirmedFees: amount('0'),
      winRate: null,
      confirmedWinRate: null,
      years: [],
      buckets: [],
    },
    contribution,
    accountIdsByMarket: { CN: core.accounts.map(account => account.id), HK: core.accounts.map(account => account.id), US: [] },
    historyBounds: { fromYear: 2020, toYear: 2026 },
    capabilities: { globalOpenOnly: true, review: true, assetTypes: false, reasons: [] },
    catalogCount: 3,
  };
}

it('keeps the A-share drill after switching to history and back to current', async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost');
    const request = JSON.parse(url.searchParams.get('request')!) as FullRequestV1;
    const mode = request.contribution.mode;
    const drilled = mode === 'current' && request.contribution.drillMarket === 'CN';
    return Response.json(await fullResult(request, mode, drilled));
  });
  vi.stubGlobal('fetch', fetcher);

  render(<FullHomepage />);
  const contribution = await screen.findByRole('region', { name: '当前期间贡献' });
  const marketRow = contribution.querySelector('[data-contribution-row="CN"]')!;
  fireEvent.click(marketRow.querySelector('button[data-contribution-segment="realized"]')!);
  await screen.findByRole('button', { name: '返回全部市场贡献' });
  expect(screen.getByText('A股 · 标的明细')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /查看芯片贡献详情/ })).toBeInTheDocument();

  const tabs = screen.getByRole('tablist', { name: '贡献模式' });
  fireEvent.click(within(tabs).getByRole('tab', { name: '历史已平仓' }));
  await waitFor(() => expect(screen.getByRole('heading', { name: '历史已平仓贡献' })).toBeInTheDocument());
  expect(screen.queryByRole('button', { name: '返回全部市场贡献' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'A股' })).toBeInTheDocument();

  fireEvent.click(within(tabs).getByRole('tab', { name: '当前期间' }));
  await screen.findByRole('button', { name: '返回全部市场贡献' });
  expect(screen.getByText('A股 · 标的明细')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /查看芯片贡献详情/ })).toBeInTheDocument();
  expect(fetcher.mock.calls.map(([input]) => JSON.parse(new URL(String(input), 'http://localhost').searchParams.get('request')!).contribution.mode)).toEqual(['current', 'current', 'historical', 'current']);
});
