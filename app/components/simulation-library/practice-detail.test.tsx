import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PracticeDetailView } from './practice-detail';
import { createMockReadPort } from '../../lib/simulation-library/mock-read-port';

const load = (scenario: 'reference' | 'pagination' | 'extreme' = 'reference', practiceId = 'A') => createMockReadPort(scenario).readPracticeDetail({ practiceId }, { signal: new AbortController().signal });
const callbacks = () => ({ onBack: vi.fn(), onPairPage: vi.fn(), onRetry: vi.fn() });
afterEach(cleanup);

describe('practice detail', () => {
  it('keeps business identity readable while reserving IDs for diagnostics', async () => {
    const detail = await load();
    render(<PracticeDetailView detail={detail} pairs={detail.pairs} status="ready" error="" {...callbacks()} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('贵州茅台 · 2026-10-15 #01');
    expect(screen.getAllByText('A股 · 600519').length).toBeGreaterThan(0);
    expect(screen.getByText(/模拟账户 · #01$/)).toBeInTheDocument();
    expect(screen.queryByText(detail.practice.instrument.id, { selector: 'dd' })).not.toBeInTheDocument();
    fireEvent.focus(screen.getByRole('button', { name: '查看练习身份与版本' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(detail.practice.instrument.market);
  });

  it('shows complete identity on demand and resets it on identity or status changes', async () => {
    const detail = await load();
    const key = { practiceId: 'practice-' + 'a'.repeat(80), revisionId: 'revision-' + 'b'.repeat(80), practiceVersion: 'version-' + 'c'.repeat(80) };
    const value = { ...detail, practice: { ...detail.practice, key }, snapshotVersion: 'snapshot-' + 'd'.repeat(80) };
    const props = callbacks();
    const view = (item = value, status: 'ready' | 'loading' = 'ready') => <PracticeDetailView detail={item} pairs={item.pairs} status={status} error="" {...props} />;
    const { rerender } = render(view());
    expect(screen.queryByText(key.practiceId)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看练习身份与版本' }));
    const tip = screen.getByRole('tooltip');
    for (const text of [key.practiceId, key.revisionId, key.practiceVersion, value.snapshotVersion]) expect(tip).toHaveTextContent(text);
    for (const label of ['练习ID', '修订ID', '练习版本', '读取快照']) expect(tip).toHaveTextContent(label);
    rerender(view({ ...value, snapshotVersion: 'new-snapshot' }));
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看练习身份与版本' }));
    rerender(view(value, 'loading'));
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('retains pair rows through pending and error and retries the failed request', async () => {
    const detail = await load('pagination', 'P1'); const retry = vi.fn();
    const props = { detail, pairs: detail.pairs, status: 'ready' as const, error: '', ...callbacks(), onPairRetry: retry };
    const { rerender } = render(<PracticeDetailView {...props} />);
    const table = screen.getByRole('table', { name: '内部配对' });
    const row = table.querySelector('tbody tr');
    const slot = screen.getByTestId('pair-status');
    rerender(<PracticeDetailView {...props} pairPending />);
    expect(screen.getByTestId('pair-status')).toBe(slot);
    expect(table.querySelector('tbody tr')).toBe(row);
    expect(slot).toHaveTextContent('正在读取内部配对');
    rerender(<PracticeDetailView {...props} pairError="配对读取失败" />);
    expect(table.querySelector('tbody tr')).toBe(row);
    fireEvent.click(screen.getByRole('button', { name: '重试配对' }));
    expect(retry).toHaveBeenCalledOnce();
  });
  it('keeps the activated pagination button focusable and guarded while pending', async () => {
    const detail = await load('pagination', 'P1'); const props = callbacks();
    const { rerender } = render(<PracticeDetailView detail={detail} pairs={detail.pairs} status="ready" error="" {...props} />);
    const next = screen.getByRole('button', { name: '下一页' });
    next.focus(); fireEvent.click(next);
    rerender(<PracticeDetailView detail={detail} pairs={detail.pairs} status="ready" error="" {...props} pairPending />);
    expect(next).not.toBeDisabled();
    expect(next).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(next);
    expect(props.onPairPage).toHaveBeenCalledTimes(1);
  });
  it('falls back to current page when the focused next button reaches a boundary', async () => {
    const detail = await load('pagination', 'P1'); const props = callbacks();
    const renderView = (pairs = detail.pairs, pairPending = false) => <PracticeDetailView detail={detail} pairs={pairs} status="ready" error="" {...props} pairPending={pairPending} />;
    const { rerender } = render(renderView());
    props.onPairPage.mockImplementation(() => rerender(renderView(detail.pairs, true)));
    const next = screen.getByRole('button', { name: '下一页' }); next.focus(); fireEvent.click(next);
    rerender(renderView(detail.pairs, true));
    rerender(renderView({ ...detail.pairs, pageIndex: 2 }));
    expect(screen.getByRole('button', { name: '2' })).toHaveFocus();
  });
  it('does not reclaim focus after the user leaves during a request', async () => {
    const detail = await load('pagination', 'P1'); const props = callbacks();
    const renderView = (pairs = detail.pairs, pairPending = false) => <PracticeDetailView detail={detail} pairs={pairs} status="ready" error="" {...props} pairPending={pairPending} />;
    const { rerender } = render(renderView());
    props.onPairPage.mockImplementation(() => rerender(renderView(detail.pairs, true)));
    const next = screen.getByRole('button', { name: '下一页' }); next.focus(); fireEvent.click(next);
    rerender(renderView(detail.pairs, true));
    const back = screen.getByRole('button', { name: /返回/ }); back.focus();
    rerender(renderView({ ...detail.pairs, pageIndex: 2 }));
    expect(back).toHaveFocus();
  });
  it('restores the current page after retry only while retry owns focus', async () => {
    const detail = await load('pagination', 'P1'); const props = { ...callbacks(), onPairRetry: vi.fn() };
    const view = (pairs = detail.pairs, pairPending = false, pairError = '') => <PracticeDetailView detail={detail} pairs={pairs} status="ready" error="" {...props} pairPending={pairPending} pairError={pairError} />;
    const { rerender } = render(view());
    props.onPairPage.mockImplementation(() => rerender(view(detail.pairs, true)));
    props.onPairRetry.mockImplementation(() => rerender(view(detail.pairs, true)));
    const next = screen.getByRole('button', { name: '下一页' }); next.focus(); fireEvent.click(next);
    rerender(view(detail.pairs, true)); rerender(view(detail.pairs, false, '失败'));
    expect(next).toHaveFocus();
    const retry = screen.getByRole('button', { name: '重试配对' }); retry.focus(); fireEvent.click(retry);
    rerender(view(detail.pairs, true)); rerender(view({ ...detail.pairs, pageIndex: 2 }));
    expect(screen.getByRole('button', { name: '2' })).toHaveFocus();
  });
  it('does not reclaim focus after identity changes and later returns', async () => {
    const detail = await load('pagination', 'P1'); const props = callbacks();
    const view = (value = detail, pairs = detail.pairs, pairPending = false) => <PracticeDetailView detail={value} pairs={pairs} status="ready" error="" {...props} pairPending={pairPending} />;
    const { rerender } = render(view());
    props.onPairPage.mockImplementation(() => rerender(view(detail, detail.pairs, true)));
    const next = screen.getByRole('button', { name: '下一页' }); next.focus(); fireEvent.click(next);
    const other = { ...detail, snapshotVersion: detail.snapshotVersion + '-other' };
    rerender(view(other, { ...detail.pairs, snapshotVersion: other.snapshotVersion }, true));
    const current = screen.getByRole('button', { name: '2' }); const focus = vi.spyOn(current, 'focus');
    rerender(view(detail, { ...detail.pairs, pageIndex: 2 }));
    expect(focus).not.toHaveBeenCalled();
  });
  it('falls back when the activated number leaves the window', async () => {
    const detail = await load('pagination', 'P1'); const props = callbacks();
    const first = { ...detail.pairs, pageCount: 20, pageIndex: 2 };
    const view = (pairs = first, pairPending = false) => <PracticeDetailView detail={detail} pairs={pairs} status="ready" error="" {...props} pairPending={pairPending} />;
    const { rerender } = render(view());
    props.onPairPage.mockImplementation(() => rerender(view(first, true)));
    const last = screen.getByRole('button', { name: '20' }); last.focus(); fireEvent.click(last);
    rerender(view(first, true)); rerender(view({ ...first, pageIndex: 20 }));
    expect(last).toHaveFocus();
    props.onPairPage.mockImplementation(() => rerender(view({ ...first, pageIndex: 20 }, true)));
    const two = screen.getByRole('button', { name: '17' }); two.focus(); fireEvent.click(two);
    rerender(view({ ...first, pageIndex: 20 }, true)); rerender(view({ ...first, pageIndex: 2 }));
    expect(screen.getByRole('button', { name: '2' })).toHaveFocus();
  });
  it('keeps the trigger after success and never focuses on an ordinary rerender', async () => {
    const detail = await load('pagination', 'P1'); const props = callbacks();
    const first = { ...detail.pairs, pageCount: 8, pageIndex: 2 };
    const view = (pairs = first, pairPending = false) => <PracticeDetailView detail={detail} pairs={pairs} status="ready" error="" {...props} pairPending={pairPending} />;
    const { rerender } = render(view());
    const next = screen.getByRole('button', { name: '下一页' }); next.focus(); fireEvent.click(next);
    rerender(view(first, true)); rerender(view({ ...first, pageIndex: 3 })); expect(next).toHaveFocus();
    const back = screen.getByRole('button', { name: /返回/ }); back.focus(); rerender(view({ ...first, pageIndex: 3 })); expect(back).toHaveFocus();
  });
  it('does not reclaim focus when retry is abandoned', async () => {
    const detail = await load('pagination', 'P1'); const props = { ...callbacks(), onPairRetry: vi.fn() };
    const view = (pairs = detail.pairs, pairPending = false, pairError = '失败') => <PracticeDetailView detail={detail} pairs={pairs} status="ready" error="" {...props} pairPending={pairPending} pairError={pairError} />;
    const { rerender } = render(view());
    props.onPairRetry.mockImplementation(() => rerender(view(detail.pairs, true, '')));
    const retry = screen.getByRole('button', { name: '重试配对' }); retry.focus(); fireEvent.click(retry);
    rerender(view(detail.pairs, true, ''));
    const back = screen.getByRole('button', { name: /返回/ }); back.focus();
    rerender(view({ ...detail.pairs, pageIndex: 2 }, false, '')); expect(back).toHaveFocus();
  });
  it('allows another activation when the callback completes without a pending render', async () => {
    const detail = await load('pagination', 'P1'); const props = callbacks();
    render(<PracticeDetailView detail={detail} pairs={detail.pairs} status="ready" error="" {...props} />);
    const current = screen.getByRole('button', { name: '1' }); current.focus(); fireEvent.click(current); fireEvent.click(current);
    expect(props.onPairPage).toHaveBeenCalledTimes(2);
  });
  it('does not reclaim focus after window blur', async () => {
    const detail = await load('pagination', 'P1'); const props = callbacks();
    const view = (pairs = detail.pairs, pairPending = false) => <PracticeDetailView detail={detail} pairs={pairs} status="ready" error="" {...props} pairPending={pairPending} />;
    const { rerender } = render(view()); props.onPairPage.mockImplementation(() => rerender(view(detail.pairs, true))); const next = screen.getByRole('button', { name: '下一页' }); next.focus(); fireEvent.click(next);
    rerender(view(detail.pairs, true)); fireEvent.blur(window);
    const current = screen.getByRole('button', { name: '2' }); const focus = vi.spyOn(current, 'focus');
    rerender(view({ ...detail.pairs, pageIndex: 2 })); expect(focus).not.toHaveBeenCalled();
  });
  it('permits retry again after a fast failure with the same message', async () => {
    const detail = await load('pagination', 'P1'); const retry = vi.fn();
    const view = (pending = false) => <PracticeDetailView detail={detail} pairs={detail.pairs} status="ready" error="" {...callbacks()} onPairRetry={retry} pairPending={pending} pairError="失败" />;
    const { rerender } = render(view());
    retry.mockImplementation(() => rerender(view(true)));
    const button = screen.getByRole('button', { name: '重试配对' }); button.focus(); fireEvent.click(button);
    rerender(view(false));
    fireEvent.click(screen.getByRole('button', { name: '重试配对' }));
    expect(retry).toHaveBeenCalledTimes(2);
  });
  it('clears the operation when retry pending and same failure are batched together', async () => {
    const detail = await load('pagination', 'P1'); const retry = vi.fn();
    const view = (pending = false) => <PracticeDetailView detail={detail} pairs={detail.pairs} status="ready" error="" {...callbacks()} onPairRetry={retry} pairPending={pending} pairError="失败" />;
    const { rerender } = render(view());
    retry.mockImplementation(() => { rerender(view(true)); rerender(view(false)); });
    const button = screen.getByRole('button', { name: '重试配对' }); button.focus(); fireEvent.click(button); fireEvent.click(button);
    expect(retry).toHaveBeenCalledTimes(2);
  });
  it('retains and guards the focused retry button throughout pending', async () => {
    const detail = await load('pagination', 'P1'); const retry = vi.fn();
    const view = (pending = false, error = '失败') => <PracticeDetailView detail={detail} pairs={detail.pairs} status="ready" error="" {...callbacks()} onPairRetry={pending ? undefined : retry} pairPending={pending} pairError={error} />;
    const { rerender } = render(view()); retry.mockImplementation(() => rerender(view(true, '')));
    const button = screen.getByRole('button', { name: '重试配对' }); button.focus(); fireEvent.click(button);
    expect(screen.getByRole('button', { name: '重试配对' })).toBe(button);
    expect(button).toHaveFocus(); expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByTestId('pair-status')).toHaveTextContent('正在读取内部配对');
    fireEvent.click(button); expect(retry).toHaveBeenCalledTimes(1);
  });
  it('exposes the full extreme amount through a focusable disclosure', async () => {
    const detail = await load('extreme', 'B');
    render(<PracticeDetailView detail={detail} pairs={detail.pairs} status="ready" error="" {...callbacks()} />);
    const trigger = screen.getAllByRole('button', { name: '查看完整数值' })[0];
    fireEvent.focus(trigger);
    expect(screen.getByRole('tooltip')).toHaveTextContent(detail.financial.closedNet.state === 'known' ? detail.financial.closedNet.value.amount : '');
  });
  it('keeps closed metrics distinct from the unknown whole practice net', async () => {
    const detail = await load();
    render(<PracticeDetailView detail={detail} pairs={detail.pairs} status="ready" error="" {...callbacks()} />);
    expect(screen.getByText(/1884\.00/)).toBeInTheDocument();
    expect(screen.getByText(/16\.00/)).toBeInTheDocument();
    expect(screen.getByText('70')).toBeInTheDocument();
    expect(screen.getByText(/7\.00/)).toBeInTheDocument();
    expect(screen.getAllByText(/缺少结束时点价格/).length).toBeGreaterThan(0);
    expect(screen.getByText('待期末行情')).toBeInTheDocument();
  });
  it('does not request an ending quote for a fully closed practice', async () => {
    const detail = await load('reference', 'B');
    render(<PracticeDetailView detail={detail} pairs={detail.pairs} status="ready" error="" {...callbacks()} />);
    expect(screen.getByText(/无需估值/)).toBeInTheDocument();
    expect(screen.queryByText('待期末行情')).not.toBeInTheDocument();
  });
  it('shows full source and independently sourced practice, historical and import times', async () => {
    const detail = await load();
    render(<PracticeDetailView detail={detail} pairs={detail.pairs} status="ready" error="" {...callbacks()} />);
    for (const value of [detail.source.name, detail.practice.practiceDate, detail.practice.historicalFrom, detail.practice.historicalTo]) expect(screen.getAllByText(new RegExp(value)).length).toBeGreaterThan(0);
    expect(screen.getByText(/2026-10-31/)).toBeInTheDocument();
  });
  it('navigates a seven-pair result with the supplied callback', async () => {
    const detail = await load('pagination', 'P1'); const props = callbacks();
    render(<PracticeDetailView detail={detail} pairs={detail.pairs} status="ready" error="" {...props} />);
    expect(screen.getByRole('button', { name: /上一页/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    expect(props.onPairPage).toHaveBeenCalledWith(2);
  });
  it.each([
    [1, 1, []], [2, 1, [1, 2]], [7, 4, [1, 2, 3, 4, 5, 6, 7]],
    [8, 1, [1, 2, 3, 4, 8]], [8, 4, [1, 3, 4, 5, 8]], [8, 8, [1, 5, 6, 7, 8]],
    [1667, 1, [1, 2, 3, 4, 1667]], [1667, 833, [1, 832, 833, 834, 1667]], [1667, 1667, [1, 1664, 1665, 1666, 1667]],
  ])('bounds pagination for %i pages at page %i', async (pageCount, pageIndex, expected) => {
    const detail = await load('pagination', 'P1'); const props = callbacks();
    const pairs = { ...detail.pairs, pageCount, pageIndex };
    const { rerender } = render(<PracticeDetailView detail={detail} pairs={pairs} status="ready" error="" {...props} />);
    const nav = screen.queryByRole('navigation', { name: '内部配对分页' });
    if (pageCount === 1) { expect(nav).not.toBeInTheDocument(); return; }
    expect(nav).not.toBeNull();
    const buttons = within(nav!).getAllByRole('button');
    expect(buttons.slice(1, -1).map(button => Number(button.textContent))).toEqual(expected);
    expect(buttons.length).toBeLessThanOrEqual(9);
    expect(within(nav!).getByRole('button', { name: String(pageIndex) })).toHaveAttribute('aria-current', 'page');
    expect(buttons[0].hasAttribute('disabled')).toBe(pageIndex === 1);
    expect(buttons.at(-1)!.hasAttribute('disabled')).toBe(pageIndex === pageCount);
    const target = expected.find(page => page !== pageIndex)!;
    fireEvent.click(within(nav!).getByRole('button', { name: String(target) }));
    expect(props.onPairPage).toHaveBeenCalledWith(target);
    rerender(<PracticeDetailView detail={detail} pairs={pairs} status="ready" error="" {...props} pairPending />);
    expect(within(nav!).getAllByRole('button').every(button => button.hasAttribute('disabled') || button.getAttribute('aria-disabled') === 'true')).toBe(true);
  });
  it('clears stale detail during loading and error while retaining back and retry', async () => {
    const detail = await load(); const props = callbacks();
    const { rerender } = render(<PracticeDetailView detail={detail} pairs={detail.pairs} status="loading" error="" {...props} />);
    expect(screen.queryByText(detail.source.name)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /返回/ })); expect(props.onBack).toHaveBeenCalledOnce();
    rerender(<PracticeDetailView detail={detail} pairs={detail.pairs} status="error" error="读取失败" {...props} />);
    expect(screen.queryByText(detail.source.name)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /重试/ })); expect(props.onRetry).toHaveBeenCalledOnce();
  });
  it('explains disabled replay without making it unfocusable', async () => {
    const detail = await load();
    render(<PracticeDetailView detail={detail} pairs={detail.pairs} status="ready" error="" {...callbacks()} />);
    const replay = screen.getAllByRole('button', { name: /回放/ })[0];
    expect(replay).toHaveAttribute('aria-disabled', 'true');
    expect(replay).not.toBeDisabled();
    expect(replay).toHaveAccessibleDescription();
  });
  it('distinguishes a known zero from missing pairs', async () => {
    const detail = await load();
    const missing = { state: 'unknown' as const, reasonCode: 'missing-pairs', reason: '配对数据缺失' };
    const pairs = { ...detail.pairs, rows: [], totalCount: 0, completeness: missing };
    const modified = { ...detail, financial: { ...detail.financial, closedFees: { state: 'known' as const, value: { amount: '0', currency: 'CNY' } } } };
    render(<PracticeDetailView detail={modified} pairs={pairs} status="ready" error="" {...callbacks()} />);
    expect(screen.getByText(/^0\.00$/)).toBeInTheDocument();
    expect(screen.getByText('配对数据缺失')).toBeInTheDocument();
    expect(screen.queryByText('无内部配对')).not.toBeInTheDocument();
  });

  it('formats known return ratios as percentages and preserves unknown reasons', async () => {
    const detail = await load(); const props = callbacks();
    const withRate = (returnRate: typeof detail.financial.returnRate) => ({ ...detail, financial: { ...detail.financial, returnRate } });
    const { rerender } = render(<PracticeDetailView detail={withRate({ state: 'known', value: '0.125' })} pairs={detail.pairs} status="ready" error="" {...props} />);
    expect(screen.getByText('12.5%')).toBeInTheDocument();
    rerender(<PracticeDetailView detail={withRate({ state: 'known', value: '0' })} pairs={detail.pairs} status="ready" error="" {...props} />);
    expect(screen.getByText('0%')).toBeInTheDocument();
    rerender(<PracticeDetailView detail={withRate({ state: 'unknown', reasonCode: 'missing', reason: '收益率缺失' })} pairs={detail.pairs} status="ready" error="" {...props} />);
    expect(screen.getByText('收益率缺失')).toBeInTheDocument();
  });

  it('uses the Shanghai trading date for date-only evidence and retains actual midnight', async () => {
    const detail = await load();
    const openedAt = '2021-02-18T16:00:00Z', closedAt = '2021-03-01T00:00:00+08:00';
    const practice = { ...detail.practice, displayTimezone: 'Asia/Shanghai', historicalFrom: openedAt, historicalTo: closedAt,
      historicalFromDateOnly: true as const, historicalToDateOnly: true as const };
    const pairs = { ...detail.pairs, rows: [
      { ...detail.pairs.rows[0], openedAt, closedAt, openedAtDateOnly: true as const },
      { ...detail.pairs.rows[1], openedAt, closedAt, closedAtDateOnly: true as const },
    ] };
    const { container } = render(<PracticeDetailView detail={{ ...detail, practice, pairs }} pairs={pairs} status="ready" error="" {...callbacks()} />);
    const times = Array.from(container.querySelectorAll('time'), time => [time.textContent, time.dateTime, time.title]);
    const day = (value: string) => [value, value, value + ' · Asia/Shanghai'];
    expect(times).toEqual([
      day('2021-02-19'), ['2021-03-01 00:00', closedAt, closedAt + ' · Asia/Shanghai'],
      ['2021-02-19 00:00', openedAt, openedAt + ' · Asia/Shanghai'], day('2021-03-01'),
      day('2021-02-19'), day('2021-03-01'),
    ]);
  });

  it('keeps long identity intact and formats ISO pair and history times in the display timezone', async () => {
    const detail = await load();
    const identity = 'revision-' + 'abcdef'.repeat(24);
    const key = { ...detail.practice.key, revisionId: identity };
    const practice = { ...detail.practice, key, displayTimezone: 'Asia/Shanghai', historicalFrom: '2026-10-15T00:30:00Z', historicalTo: '2026-10-19' };
    const pairs = { ...detail.pairs, key, rows: detail.pairs.rows.map(row => ({ ...row, key, openedAt: '2026-10-15T00:30:00Z', closedAt: '2026-10-19' })) };
    render(<PracticeDetailView detail={{...detail, practice, pairs}} pairs={pairs} status="ready" error="" {...callbacks()} />);
    fireEvent.click(screen.getByRole('button', { name: '查看练习身份与版本' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(identity);
    expect(screen.getAllByText('2026-10-15 08:30').length).toBeGreaterThan(0);
    expect(screen.getAllByText('2026-10-19').length).toBeGreaterThan(0);
    expect(screen.getAllByTitle('2026-10-15T00:30:00Z · Asia/Shanghai')[0]).toHaveAttribute('datetime', '2026-10-15T00:30:00Z');
  });

});
