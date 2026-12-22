import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SimulationShell } from './simulation-shell';
import { decodePreviewLocation } from '../../lib/simulation-library/preview-url';
import type { LibraryOptions } from '../../lib/simulation-library/contracts';

afterEach(cleanup);
const query = { ...decodePreviewLocation('').query, search: 'abc', sort: 'date-desc' as const, pageIndex: 3 };
const options: LibraryOptions = { snapshotVersion: 'v', defaultScope: { from: '', to: '', market: 'all', accountId: 'all', search: '' }, markets: [{ id: 'CN', label: 'A股' }], accounts: [{ id: 'sim', label: '模拟身份' }] };
function setup() { const onQueryChange = vi.fn(); render(<SimulationShell query={query} options={options} onQueryChange={onQueryChange}>内容</SimulationShell>); return onQueryChange; }
it('applies market and account selections and resets the page', () => {
  const change = setup();
  fireEvent.change(screen.getByLabelText('市场'), { target: { value: 'CN' } });
  expect(change).toHaveBeenLastCalledWith({ ...query, market: 'CN', pageIndex: 1 });
  fireEvent.change(screen.getByLabelText('账户 / 身份'), { target: { value: 'sim' } });
  expect(change).toHaveBeenLastCalledWith({ ...query, accountId: 'sim', pageIndex: 1 });
});
it('clears scope while preserving search and sort', () => {
  const change = setup(); fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
  expect(change).toHaveBeenCalledWith({ ...query, from: '', to: '', market: 'all', accountId: 'all', pageIndex: 1 });
});
it('passes a date range applied in the real date control', () => {
  const change = setup(); fireEvent.click(screen.getByRole('button', { name: /练习日期：/ }));
  fireEvent.change(screen.getByLabelText('开始日期'), { target: { value: '2026-10-01' } });
  fireEvent.change(screen.getByLabelText('结束日期'), { target: { value: '2026-10-02' } });
  fireEvent.click(screen.getByRole('button', { name: '应用' }));
  expect(change).toHaveBeenCalledWith({ ...query, from: '2026-10-01', to: '2026-10-02', pageIndex: 1 });
});
it('retains readonly filter context and navigation in detail', () => {
  const change = vi.fn();
  render(<SimulationShell isDetail query={query} options={options} onQueryChange={change}>内容</SimulationShell>);
  const date = screen.getByRole('button', { name: /练习日期/ });
  expect(date).toHaveAttribute('aria-disabled', 'true');
  expect(date).toHaveAccessibleDescription('返回列表后修改筛选');
  expect(screen.getByLabelText('市场')).toBeDisabled();
  expect(screen.getByLabelText('账户 / 身份')).toBeDisabled();
  const clear = screen.getByRole('button', { name: '清除筛选' });
  expect(clear).toBeDisabled();
  expect(screen.getByRole('navigation', { name: '交易库视图' })).toBeInTheDocument();
  fireEvent.click(date); fireEvent.click(clear);
  expect(screen.queryByLabelText('开始日期')).toBeNull();
  fireEvent.change(screen.getByLabelText('市场'), { target: { value: 'CN' } });
  fireEvent.change(screen.getByLabelText('账户 / 身份'), { target: { value: 'sim' } });
  expect(change).not.toHaveBeenCalled();
});
it('supports the existing host without a callback', () => {
  render(<SimulationShell>内容</SimulationShell>);
  expect(screen.getByLabelText('市场')).toBeDisabled(); expect(screen.getByRole('button', { name: /练习日期/ })).toHaveAttribute('aria-disabled', 'true');
});
it('uses the matched detail identity label and never exposes an unmatched id', () => {
  const query = { ...decodePreviewLocation('?market=CN-SH&account=tradingview:simulation:de').query };
  render(<SimulationShell isDetail query={query} detailIdentity={{ market: 'CN-SH', account: { id: 'tradingview:simulation:de', label: 'TradingView · 模拟盘' } }}>内容</SimulationShell>);
  expect(screen.getByLabelText('市场')).toHaveDisplayValue('沪市');
  expect(screen.getByLabelText('账户 / 身份')).toHaveDisplayValue('TradingView · 模拟盘');
  expect(screen.queryByText('CN-SH')).not.toBeInTheDocument();
  expect(screen.queryByText('tradingview:simulation:de')).not.toBeInTheDocument();
});
it('does not borrow a label from a different practice account', () => {
  const query = decodePreviewLocation('?market=CN-SZ&account=unmatched').query;
  render(<SimulationShell isDetail query={query} detailIdentity={{ market: 'CN-SH', account: { id: 'other', label: '其他账户' } }}>内容</SimulationShell>);
  expect(screen.getByLabelText('市场')).toHaveDisplayValue('深市');
  expect(screen.getByLabelText('账户 / 身份')).toHaveDisplayValue('未知账户（未提供中文名称）');
});
it('does not keep a loading label after detail failure', () => {
  const query = { ...decodePreviewLocation('?market=CN-SH&account=tradingview:simulation:de').query };
  render(<SimulationShell isDetail detailState="error" query={query}>内容</SimulationShell>);
  expect(screen.getByLabelText('市场')).toHaveDisplayValue('沪市');
  expect(screen.getByLabelText('账户 / 身份')).toHaveDisplayValue('未知账户（未提供中文名称）');
  expect(screen.queryByText('正在读取详情…')).not.toBeInTheDocument();
  expect(screen.queryByText('tradingview:simulation:de')).not.toBeInTheDocument();
});
it('uses stable loading placeholders before detail identity arrives', () => {
  const query = { ...decodePreviewLocation('?market=CN-SH&account=tradingview:simulation:de').query };
  render(<SimulationShell isDetail detailState="loading" query={query}>内容</SimulationShell>);
  expect(screen.getByLabelText('市场')).toHaveDisplayValue('正在读取详情…');
  expect(screen.getByLabelText('账户 / 身份')).toHaveDisplayValue('正在读取详情…');
  expect(screen.queryByText('CN-SH')).not.toBeInTheDocument();
  expect(screen.queryByText('tradingview:simulation:de')).not.toBeInTheDocument();
});
it('uses the injected Shanghai clock for the month preset', () => {
  const change = vi.fn();
  render(<SimulationShell query={query} onQueryChange={change} dateNow={() => new Date('2026-11-25T16:30:00Z')}>内容</SimulationShell>);
  fireEvent.click(screen.getByRole('button', {name:/练习日期：/}));
  fireEvent.click(screen.getByRole('button', {name:'本月'}));
  expect(change).toHaveBeenCalledWith({...query, from:'2026-11-01', to:'2026-11-26', pageIndex:1});
});
it.each([
  ['', '', '全部日期'],
  ['2026-10-01', '', '2026-10-01 至 —'],
  ['', '2026-10-02', '— 至 2026-10-02'],
  ['2026-10-01', '2026-10-02', '2026-10-01 至 2026-10-02'],
])('shows read-only detail date context for %s to %s', (from, to, text) => {
  const change = vi.fn();
  render(<SimulationShell isDetail query={{...query, from, to}} options={options} onQueryChange={change}>内容</SimulationShell>);
  const date = screen.getByRole('button', {name: /练习日期/});
  expect(date).toHaveTextContent(text);
  expect(date).toHaveAttribute('aria-disabled', 'true');
  expect(date).toHaveAccessibleDescription('返回列表后修改筛选');
  fireEvent.click(date);
  expect(screen.queryByLabelText('开始日期')).toBeNull();
  expect(change).not.toHaveBeenCalled();
});
