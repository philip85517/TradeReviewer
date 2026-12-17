import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FullContributionPanel } from './full-contribution';
import { fullHomeRequest } from './full-state';
import { defaultFullRequest, type FullContribution } from '../../lib/home/full-contracts';

afterEach(cleanup);

const money = (value: string) => ({ value, currency: 'CNY', reasons: [] as string[] });
const coverage = { universeComplete: true, confirmedClosedCount: 2, closedCount: 2, knownNetCount: 2, unknownNetCount: 0, reasons: [], sourceRefsKey: 'fixture' };

it('keeps same-code contribution rows distinct by account in two compact identity lines', () => {
  const request = defaultFullRequest('2026-12-15');
  request.selection.market = 'CN';
  request.contribution.mode = 'historical';
  const data = {
    mode: 'historical', category: 'all', rows: [
      { id: 'row-9001', name: '示例ETF', code: '900001', accountId: 'account-9001', instrumentId: 'instrument-demo-9001', market: 'CN', net: money('12'), realized: money('12'), unrealizedChange: money('0'), fees: money('0'), open: false, roundCount: 1 },
      { id: 'row-9002', name: '示例ETF', code: '900001', accountId: 'account-9002', instrumentId: 'instrument-demo-9002', market: 'CN', net: money('24'), realized: money('24'), unrealizedChange: money('0'), fees: money('0'), open: false, roundCount: 1 },
    ], total: 2, page: 1, pages: 1, net: money('36'), fees: money('0'), coverage,
    categories: [{ category: 'all', net: money('36'), realized: money('36'), unrealizedChange: money('0'), fees: money('0'), count: 2, coverage }],
    markets: [{ market: 'CN', net: money('36'), realized: money('36'), unrealizedChange: money('0'), fees: money('0'), count: 2, coverage }],
  } satisfies FullContribution;

  const panelProps = {
    request: fullHomeRequest(request),
    selection: { ...request.contribution, drillMarket: 'CN' }, data,
    accountOptions: [{ id: 'account-9001', name: '示例券商 · 尾号9001' }, { id: 'account-9002', name: '示例券商 · 尾号9002' }],
    historyRange: request.historyRange, reading: false, retrySelection: null, currentNet: null,
    onSelection: vi.fn(), onMarketChange: vi.fn(), onOpenInstrument: vi.fn(),
  } satisfies Parameters<typeof FullContributionPanel>[0];
  render(<FullContributionPanel {...panelProps} />);

  const rows = screen.getAllByRole('button', { name: /查看示例ETF贡献详情/ });
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveTextContent('示例ETF');
  expect(rows[0]).toHaveTextContent('尾号9001');
  expect(rows[0]).toHaveTextContent('CN:900001');
  expect(rows[1]).toHaveTextContent('尾号9002');
  expect(rows[1]).toHaveTextContent('CN:900001');
  expect(rows[0]).toHaveAttribute('title', expect.stringContaining('示例券商 · 尾号9001'));
  expect(screen.getByRole('button',{name:/示例ETF 已实现.*尾号9001 · CN:900001/})).toBeInTheDocument();
  expect(rows[0].querySelectorAll('small')).toHaveLength(2);
});
