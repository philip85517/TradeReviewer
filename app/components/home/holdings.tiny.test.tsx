import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Holdings, holdingPrice } from './holdings';
import { createMockSource, DEFAULT_REQUEST } from './mock-source';

afterEach(cleanup);

describe('tiny holding amount readouts', () => {
  it('preserves sub-cent prices without changing the default column precision', () => {
    expect(holdingPrice('0.00000001')).toBe('<0.0001');
    expect(holdingPrice('-0.004')).toBe('-0.004');
    expect(holdingPrice('0')).toBe('0.00');
    expect(holdingPrice('9.34087')).toBe('9.34');
  });
  it('keeps row and summary amounts non-zero while retaining compact normal amounts', async () => {
    const source = createMockSource({ scenario: 'normal', delayMs: 0 });
    const original = await source.readHome(DEFAULT_REQUEST, new AbortController().signal);
    const rows = original.holdings.rows.map((row, index) => index === 0
      ? { ...row, marketValue: { ...row.marketValue, value: '-0.004' }, unrealized: { ...row.unrealized, value: '0.004' } }
      : index === 1
        ? { ...row, marketValue: { ...row.marketValue, value: '12345.678' } }
        : row);
    const view = {
      ...original,
      holdings: {
        ...original.holdings,
        rows,
        marketValue: { ...original.holdings.marketValue, value: '-0.004' },
        unrealized: { ...original.holdings.unrealized, value: '0.004' },
      },
    };

    render(<Holdings view={view} query="" onQuery={() => {}} onComposition={() => {}} onChange={() => {}}
      onDetail={() => {}} onExport={() => {}} pending={false} />);

    const holdings = screen.getByRole('region', { name: '当前持仓（最新）' });
    expect(within(holdings).getAllByText('>−0.01')).toHaveLength(2);
    expect(within(holdings).getAllByText('<0.01')).toHaveLength(2);
    expect(within(holdings).getByText('1.23 万')).toBeInTheDocument();
  });
});
