import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PracticeList, PracticeSearch } from './practice-list';
import { createMockReadPort } from '../../lib/simulation-library/mock-read-port';
import type { PracticeQuery } from '../../lib/simulation-library/contracts';

const query: PracticeQuery = { from: '2026-10-15', to: '2026-10-19', market: 'all', accountId: 'all', search: '', sort: 'date-asc', pageIndex: 1, pageSize: 6 };
const load = () => createMockReadPort('reference').readPracticePage(query, { signal: new AbortController().signal });
afterEach(cleanup);

describe('practice list controls', () => {
  it('distinguishes an in-flight submitted query from a newer unsubmitted draft', () => {
    const change = vi.fn();
    const { rerender } = render(<PracticeSearch query={query} onQueryChange={change} onRefresh={() => {}} pending error="" />);
    const input = screen.getByLabelText('搜索');
    input.focus();
    fireEvent.change(input, { target: { value: 'ZZZZNONE' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByText('查询中…')).toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'ZZZZNEW' } });
    expect(screen.getByText('待查询 · 回车提交')).toBeInTheDocument();
    rerender(<PracticeSearch query={{ ...query, search: 'ZZZZNONE' }} onQueryChange={change} onRefresh={() => {}} pending error="" />);
    expect(input).toHaveValue('ZZZZNEW');
    expect(screen.getByText('待查询 · 回车提交')).toBeInTheDocument();
  });

  it('exposes a failed submitted query as retryable without losing focus or text', () => {
    const change = vi.fn();
    const { rerender } = render(<PracticeSearch query={query} onQueryChange={change} onRefresh={() => {}} pending error="" />);
    const input = screen.getByLabelText('搜索');
    input.focus();
    fireEvent.change(input, { target: { value: 'ZZZZNONE' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    rerender(<PracticeSearch query={query} onQueryChange={change} onRefresh={() => {}} error="读取失败" />);
    expect(screen.getByText('查询失败 · 可重试')).toBeInTheDocument();
    expect(input).toHaveValue('ZZZZNONE');
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(change).toHaveBeenCalledTimes(2);
  });
  it('discloses the full long identity and still opens its exact key', async () => {
    const page = await load(); const row = page.rows[0]; const name = '超长证券名称用于验证完整身份和标的显示';
    const longRow = { ...row, instrument: { ...row.instrument, name } }; const open = vi.fn();
    render(<PracticeList page={{ ...page, rows: [longRow] }} error="" onRefresh={() => {}} onOpen={open} />);
    const disclosure = screen.getByRole('button', { name: '查看完整练习身份' });
    fireEvent.focus(disclosure);
    expect(screen.getByRole('tooltip')).toHaveTextContent(`${name} · ${row.practiceDate} #${String(row.sequence).padStart(2, '0')}`);
    expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    const trigger = document.getElementById(`practice-row-${row.key.practiceId}`)!;
    fireEvent.click(trigger); expect(open).toHaveBeenCalledWith(row.key, trigger);
  });
  it('describes unavailable search and pagination controls', async () => {
    const page = { ...(await load()), pageCount: 3 };
    render(<PracticeList page={page} error="" onRefresh={() => {}} />);
    for (const name of ['清除搜索', '上一页', '1', '2', '下一页']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-describedby', 'practice-query-reason');
    }
  });
  it('waits for IME composition to finish before submitting search', async () => {
    const page = await load(); const change = vi.fn();
    render(<PracticeList page={page} error="" onRefresh={() => {}} appliedQuery={query} onQueryChange={change} />);
    const input = screen.getByLabelText('搜索');
    fireEvent.compositionStart(input); fireEvent.change(input, { target: { value: '茅台' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(change).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input); fireEvent.keyDown(input, { key: 'Enter' });
    expect(change).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledWith({ ...query, search: '茅台', pageIndex: 1 });
  });
  it('exposes an explicit query action and marks an unsubmitted draft', async () => {
    const page = await load(); const change = vi.fn();
    render(<PracticeList page={page} error="" onRefresh={() => {}} appliedQuery={query} onQueryChange={change} />);
    const input = screen.getByLabelText('搜索');
    fireEvent.change(input, { target: { value: 'ZZZZNONE' } });
    expect(screen.getByText('待查询 · 回车提交')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查询' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查询' }));
    expect(change).toHaveBeenCalledWith({ ...query, search: 'ZZZZNONE', pageIndex: 1 });
  });
  it('clears only search while retaining scope and sorting', async () => {
    const page = await load(); const change = vi.fn(); const applied = { ...query, search: '茅台', sort: 'date-desc' as const, pageIndex: 2 };
    render(<PracticeList page={page} error="" onRefresh={() => {}} appliedQuery={applied} onQueryChange={change} />);
    fireEvent.click(screen.getByRole('button', { name: /清.*搜索/ }));
    expect(change).toHaveBeenCalledWith({ ...applied, search: '', pageIndex: 1 });
  });
  it('sorts by date and navigates pages with native boundary disabling', async () => {
    const page = { ...(await load()), pageCount: 3, totalCount: 13 }; const change = vi.fn();
    const { rerender } = render(<PracticeList page={page} error="" onRefresh={() => {}} appliedQuery={query} onQueryChange={change} />);
    fireEvent.click(screen.getByRole('button', { name: /练习日期/ }));
    expect(change).toHaveBeenCalledWith({ ...query, sort: 'date-desc', pageIndex: 1 });
    expect(screen.getByRole('button', { name: /上一页/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    expect(change).toHaveBeenLastCalledWith({ ...query, pageIndex: 2 });
    const last = { ...query, pageIndex: 3 };
    rerender(<PracticeList page={{ ...page, query: last }} error="" onRefresh={() => {}} appliedQuery={last} onQueryChange={change} />);
    expect(screen.getByRole('button', { name: /下一页/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: '3' })).toHaveAttribute('aria-current', 'page');
  });
  it('opens the exact row identity and passes its trigger element', async () => {
    const page = await load(); const open = vi.fn();
    render(<PracticeList page={page} error="" onRefresh={() => {}} onOpen={open} />);
    const row = page.rows[0]; const trigger = document.getElementById(`practice-row-${row.key.practiceId}`)!;
    fireEvent.click(trigger);
    expect(open).toHaveBeenCalledWith(row.key, trigger);
  });
  it('distinguishes unknown count, empty result and error while preserving old rows', async () => {
    const page = await load(); const retry = vi.fn();
    const { rerender } = render(<PracticeList page={null} error="" onRefresh={() => {}} />);
    expect(screen.getByText(/— 次练习/)).toBeInTheDocument();
    rerender(<PracticeList page={{ ...page, rows: [], totalCount: 0 }} error="" onRefresh={() => {}} />);
    expect(screen.getByText(/0 次练习/)).toBeInTheDocument();
    expect(screen.getByText(/暂无练习/)).toBeInTheDocument();
    rerender(<PracticeList page={page} error="读取失败" onRefresh={() => {}} onRetry={retry} />);
    expect(screen.getByText(/读取失败/)).toBeInTheDocument();
    expect(screen.getByText('上次结果 · 更新未生效')).toBeInTheDocument();
    expect(screen.getAllByText(new RegExp(page.rows[0].instrument.name)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /重试/ })); expect(retry).toHaveBeenCalledOnce();
  });

  it('keeps confirmed import visible when the following list read fails', async () => {
    const page = await load(); const retry = vi.fn();
    render(<PracticeList page={page} error="暂时无法读取" onRefresh={() => {}} onRetry={retry} confirmedImportReadFailure />);
    expect(screen.getByText('仍显示上次结果')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('导入已确认，列表读取失败：暂时无法读取');
    fireEvent.click(screen.getByRole('button', { name: '重试读取' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('retains ordinary read failure wording without the import confirmation', async () => {
    const page = await load();
    render(<PracticeList page={page} error="暂时无法读取" onRefresh={() => {}} onRetry={() => {}} />);
    expect(screen.getByText('上次结果 · 更新未生效')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('暂时无法读取');
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重试读取' })).toBeNull();
  });
});

it('shows the scope total and stale state', async () => {
  const page = await load();
  const full = { ...page, rows: page.rows.slice(0, 1), scopeNet: { state: 'known' as const, value: { amount: '30680.40', currency: 'CNY' } } };
  const { rerender } = render(<PracticeList page={full} error="" pending onRefresh={() => {}} />);
  expect(screen.getByText('+3.07万')).toBeInTheDocument();
  expect(screen.getByText('上次结果 · 更新中')).toBeInTheDocument();
  rerender(<PracticeList page={full} error="读取失败" onRefresh={() => {}} />);
  expect(screen.getByText('上次结果 · 更新未生效')).toBeInTheDocument();
});

it('renders first loading and error without a fabricated zero, and an empty known zero', async () => {
  const page = await load();
  const { rerender, container } = render(<PracticeList page={null} error="" pending onRefresh={() => {}} />);
  expect(screen.getByText('加载中…')).toBeInTheDocument();
  expect(container.querySelector('.practice-list-total')).toHaveTextContent('—');
  expect(container.querySelector('.practice-list-total')).not.toHaveTextContent('0.00');
  rerender(<PracticeList page={null} error="读取失败" onRefresh={() => {}} />);
  expect(screen.getByText('读取失败')).toBeInTheDocument();
  expect(container.querySelector('.practice-list-total')).not.toHaveTextContent('0.00');
  rerender(<PracticeList page={{ ...page, rows: [], totalCount: 0, scopeNet: { state: 'known', value: { amount: '0', currency: 'CNY' } } }} error="" onRefresh={() => {}} />);
  expect(container.querySelector('.practice-list-total')).toHaveTextContent('0.00');
  expect(screen.getByText('暂无练习')).toBeInTheDocument();
});

it.each([['incomplete-net', '范围内存在未知净盈亏'], ['missing-fx', '缺少折算为 CNY 的汇率']])('discloses %s reason', async (reasonCode, reason) => {
  const page = await load();
  const { container } = render(<PracticeList page={{ ...page, scopeNet: { state: 'unknown', reasonCode, reason } }} error="" onRefresh={() => {}} />);
  expect(container.querySelector('.practice-list-total')).toHaveTextContent('—');
  fireEvent.focus(screen.getByRole('button', { name: '查看未知原因' }));
  expect(screen.getByRole('tooltip')).toHaveTextContent(reason);
});

it('keeps server scope total through sorting and paging, then switches amount and applied scope together', async () => {
  const page = await load(); const change = vi.fn();
  const full = { ...page, rows: page.rows.slice(0, 1), pageCount: 2, scopeNet: { state: 'known' as const, value: { amount: '30680.40', currency: 'CNY' } } };
  const { rerender, container } = render(<PracticeList page={full} appliedQuery={query} error="" onRefresh={() => {}} onQueryChange={change} />);
  fireEvent.click(screen.getByRole('button', { name: /练习日期/ }));
  expect(change).toHaveBeenCalledWith({ ...query, sort: 'date-desc', pageIndex: 1 });
  fireEvent.click(screen.getByRole('button', { name: '2' }));
  expect(change).toHaveBeenLastCalledWith({ ...query, pageIndex: 2 });
  rerender(<PracticeList page={{ ...full, query: { ...query, sort: 'date-desc', pageIndex: 2 } }} appliedQuery={{ ...query, sort: 'date-desc', pageIndex: 2 }} error="" onRefresh={() => {}} onQueryChange={change} />);
  expect(container.querySelector('.practice-list-total')).toHaveTextContent('+3.07万');
  const switched = { ...query, market: 'SZ' };
  rerender(<PracticeList page={{ ...full, query: switched, scopeNet: { state: 'known', value: { amount: '-10500', currency: 'CNY' } } }} appliedQuery={switched} error="" onRefresh={() => {}} />);
  expect(container.querySelector('.practice-list-total')).toHaveTextContent('-1.05万');
  expect(container.querySelector('.scope-summary')).toHaveTextContent('SZ');
});
