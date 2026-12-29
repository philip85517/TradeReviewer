import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HoldingDetailPanel } from './holding-detail';
import { money } from './holdings';
import type { Holding, HoldingDetail } from './display-contract';

afterEach(cleanup);

const amount = (value: string | null, reasons = value === null ? ['已完成交易日行情缺失'] : []) => ({
  value,
  currency: 'CNY',
  reasons,
  coverage: { available: value === null ? 0 : 1, total: 1 },
  originals: {},
  fxSource: 'native',
});

const holding = (overrides: Partial<Holding> = {}): Holding => ({
  id: 'holding-1',
  name: '测试 ETF',
  code: '518880',
  exchange: 'SSE',
  market: 'CN',
  accountId: 'account-1',
  currency: 'CNY',
  holdingDays: 10,
  quantity: '15500',
  cost: '9.34',
  price: null,
  marketValue: amount(null),
  unrealized: amount(null),
  ...overrides,
});

const detail = (overrides: Partial<HoldingDetail> = {}): HoldingDetail => ({
  stamp: { version: 'v1', scope: 'all', asOf: '2026-12-15', reportCurrency: 'CNY' },
  holding: holding(),
  description: '测试 ETF · 已完成交易日行情缺失',
  ...overrides,
});

const props = () => ({
  trades: null,
  onClose: () => {},
  onTrades: () => {},
  onBack: () => {},
  onCancel: () => {},
  pending: false,
  error: null,
});

describe('holding detail valuation notes', () => {
  it('keeps the title and close action in the modal header', () => {
    const onClose = vi.fn();
    render(<HoldingDetailPanel {...props()} onClose={onClose} detail={detail()} />);

    const dialog = screen.getByRole('dialog', { name: '测试 ETF · 持仓详情' });
    const header = within(dialog).getByRole('heading', { name: '测试 ETF · 持仓详情' }).closest<HTMLElement>('.hp-detail-header');
    expect(header).not.toBeNull();
    expect(within(header!).getByRole('button', { name: '关闭持仓详情' })).toBeInTheDocument();
    fireEvent.click(within(header!).getByRole('button', { name: '关闭持仓详情' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps tiny non-zero amounts visible and preserves the raw value on demand', () => {
    expect(money('-0.004')).toBe('>−0.01');
    expect(money('0.004')).toBe('<0.01');
    expect(money('0')).toBe('0.00');
    expect(money(null)).toBe('—');
    expect(money('12345.678')).toBe('1.23 万');

    render(<HoldingDetailPanel {...props()} detail={detail({ holding: holding({
      marketValue: amount('-0.004'),
      unrealized: amount('0.004'),
    }) })} />);

    const dialog = screen.getByRole('dialog', { name: '测试 ETF · 持仓详情' });
    expect(within(dialog).getByRole('heading', { name: '市值(CNY)' }).parentElement).toHaveTextContent('>−0.01');
    expect(within(dialog).getByRole('heading', { name: '当前浮盈(CNY)' }).parentElement).toHaveTextContent('<0.01');
    const marketValue = within(dialog).getByRole('heading', { name: '市值(CNY)' }).nextElementSibling as HTMLElement;
    act(() => marketValue.focus());
    expect(screen.getByRole('tooltip')).toHaveTextContent('>−0.01');
    fireEvent.keyDown(marketValue, { key: 'Enter' });
    expect(screen.getByRole('tooltip')).toHaveTextContent('-0.004');
  });

  it('explains the missing completed-session close only for a real open holding', () => {
    render(<HoldingDetailPanel {...props()} real detail={detail()} />);

    const dialog = screen.getByRole('dialog', { name: '测试 ETF · 持仓详情' });
    expect(within(dialog).getByText('当前价格 待更新')).toBeInTheDocument();
    expect(within(dialog).getByText('缺少最近已完成交易日的收盘价')).toBeInTheDocument();
    expect(within(dialog).getByText('当前浮盈按扣除持仓费用后的金额计算')).toBeInTheDocument();
    expect(within(dialog).queryByText(/测试 ETF · 已完成交易日行情缺失/)).not.toBeInTheDocument();
  });

  it('keeps a known price date and does not infer the missing-close note', () => {
    render(<HoldingDetailPanel {...props()} real detail={detail({
      holding: holding({ price: '9.50', priceAsOf: '2026-12-14', marketValue: amount('147250'), unrealized: amount('2480') }),
      description: '测试 ETF · 暂停估值',
    })} />);

    const dialog = screen.getByRole('dialog', { name: '测试 ETF · 持仓详情' });
    expect(within(dialog).getByText('当前价格 9.50 CNY · 行情日期 2026-12-14')).toBeInTheDocument();
    expect(within(dialog).queryByText('缺少最近已完成交易日的收盘价')).not.toBeInTheDocument();
    expect(within(dialog).getByText('当前浮盈按扣除持仓费用后的金额计算')).toBeInTheDocument();
  });

  it('does not turn paused valuation or IPO allocation into a missing-close claim', () => {
    const paused = render(<HoldingDetailPanel {...props()} real detail={detail({
      holding: holding({ marketValue: amount(null, ['暂停估值']), unrealized: amount(null, ['暂停估值']) }),
      description: '测试 ETF · 暂停估值',
    })} />);
    expect(within(screen.getByRole('dialog')).getByText('当前价格 待更新')).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).queryByText('缺少最近已完成交易日的收盘价')).not.toBeInTheDocument();
    paused.unmount();

    render(<HoldingDetailPanel {...props()} real detail={detail({ description: '测试 ETF · 上市前获配，暂不纳入业绩' })} />);
    expect(within(screen.getByRole('dialog')).queryByText('缺少最近已完成交易日的收盘价')).not.toBeInTheDocument();
  });

  it('does not add real-only notes to simulated or cleared holdings', () => {
    const simulated = render(<HoldingDetailPanel {...props()} detail={detail()} />);
    expect(within(screen.getByRole('dialog')).queryByText('缺少最近已完成交易日的收盘价')).not.toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).queryByText('当前浮盈按扣除持仓费用后的金额计算')).not.toBeInTheDocument();
    simulated.unmount();

    render(<HoldingDetailPanel {...props()} real detail={detail({ holding: holding({ quantity: '0' }) })} />);
    expect(within(screen.getByRole('dialog')).queryByText('缺少最近已完成交易日的收盘价')).not.toBeInTheDocument();
  });
});
