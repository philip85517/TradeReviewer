import { flushSync } from 'react-dom';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { SimulationLibrary } from './simulation-library';
import { createMockReadPort } from '../../lib/simulation-library/mock-read-port';
import { LibraryReadError, type PracticePage } from '../../lib/simulation-library/contracts';
import { buildStatistics } from '../../lib/library-statistics';
import { defaultStatistics } from '../../lib/navigation/statistics-selection';

const mockStatistics = (selection = defaultStatistics) => ({
  ...buildStatistics([], 'simulation', selection, { from: '2026-10-15', to: '2026-10-19' }),
  snapshotVersion: 'mock-2026-10',
});

afterEach(cleanup);
describe('preview port wiring', () => {
  it('renders the injected page and refreshes through the same port', async () => {
    const port = createMockReadPort('reference');
    const original = port.readPracticePage;
    port.readPracticePage = vi.fn(async (query, context) => {
      const page = await original(query, context);
      return { ...page, rows: [{ ...page.rows[0], instrument: { ...page.rows[0].instrument, name: '独特标的' } }] };
    });
    render(<SimulationLibrary port={port} initialLocation="" />);
    expect(await screen.findAllByText(/独特标的/)).toHaveLength(2);
    fireEvent.click(screen.getByLabelText('刷新'));
    await waitFor(() => expect(port.readPracticePage).toHaveBeenCalledTimes(2));
  });
  it('does not let a stale response overwrite a newer refresh', async () => {
    const port = createMockReadPort('reference');
    const original = port.readPracticePage;
    let resolveOld!: (page: PracticePage) => void;
    let oldPage!: PracticePage;
    let calls = 0;
    port.readPracticePage = vi.fn(async (query, context) => {
      const page = await original(query, context);
      calls++;
      if (calls === 1) { oldPage = page; return new Promise<PracticePage>(resolve => { resolveOld = resolve; }); }
      return { ...page, rows: [{ ...page.rows[0], instrument: { ...page.rows[0].instrument, name: '新结果' } }] };
    });
    render(<SimulationLibrary port={port} initialLocation="" />);
    await waitFor(() => expect(resolveOld).toBeDefined());
    fireEvent.click(screen.getByLabelText('刷新'));
    expect(await screen.findAllByText(/新结果/)).toHaveLength(2);
    resolveOld(oldPage);
    await waitFor(() => expect(screen.getAllByText(/新结果/)).toHaveLength(2));
  });

  it('shows the pending list target while leaving the applied statistics recoverable', async () => {
    const port = createMockReadPort('reference');
    const originalPage = port.readPracticePage;
    const originalStats = port.readStatistics;
    let pageCalls = 0;
    let resolveList!: (page: PracticePage) => void;
    port.readStatistics = vi.fn(async (query, selection, context) => {
      if (originalStats) return originalStats(query, selection, context);
      return mockStatistics(selection);
    });
    port.readPracticePage = vi.fn(async (query, context) => {
      const page = await originalPage(query, context);
      if (++pageCalls === 2) return new Promise<PracticePage>(resolve => { resolveList = resolve; });
      return page;
    });
    render(<SimulationLibrary port={port} initialLocation="" />);
    await waitFor(() => expect(screen.getByRole('button', { name: '统计' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '统计' }));
    await screen.findByLabelText('当前统计');

    fireEvent.click(screen.getByRole('button', { name: '列表' }));
    expect(screen.getByRole('button', { name: '列表' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('status')).toHaveTextContent('加载中');
    expect(window.location.search).not.toContain('stats=rate');

    await waitFor(() => expect(resolveList).toBeDefined());
    const page = await originalPage(vi.mocked(port.readPracticePage).mock.calls[1][0], { signal: new AbortController().signal });
    resolveList(page);
    await waitFor(() => expect(document.getElementById('practice-row-A')).toBeTruthy());
    expect(screen.getByRole('button', { name: '列表' })).toHaveAttribute('aria-current', 'page');
  });

  it('ignores a stale list response after a rapid return to statistics', async () => {
    const port = createMockReadPort('reference');
    const originalPage = port.readPracticePage;
    const originalStats = port.readStatistics;
    let pageCalls = 0;
    let resolveList!: (page: PracticePage) => void;
    port.readStatistics = vi.fn(async (query, selection, context) => {
      if (originalStats) return originalStats(query, selection, context);
      return mockStatistics(selection);
    });
    port.readPracticePage = vi.fn(async (query, context) => {
      const page = await originalPage(query, context);
      if (++pageCalls === 2) return new Promise<PracticePage>(resolve => { resolveList = resolve; });
      return page;
    });
    render(<SimulationLibrary port={port} initialLocation="" />);
    await waitFor(() => expect(screen.getByRole('button', { name: '统计' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '统计' }));
    await screen.findByLabelText('当前统计');
    fireEvent.click(screen.getByRole('button', { name: '列表' }));
    await waitFor(() => expect(resolveList).toBeDefined());
    fireEvent.click(screen.getByRole('button', { name: '统计' }));
    expect(window.location.search).toContain('stats=rate');
    await screen.findByLabelText('当前统计');

    const stale = await originalPage(vi.mocked(port.readPracticePage).mock.calls[1][0], { signal: new AbortController().signal });
    await act(async () => { resolveList(stale); });
    expect(screen.getByLabelText('当前统计')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '统计' })).toHaveAttribute('aria-current', 'page');
  });

  it('keeps statistics on a list failure and retries the failed list target', async () => {
    const port = createMockReadPort('reference');
    const originalPage = port.readPracticePage;
    const originalStats = port.readStatistics;
    let pageCalls = 0;
    port.readStatistics = vi.fn(async (query, selection, context) => {
      if (originalStats) return originalStats(query, selection, context);
      return mockStatistics(selection);
    });
    port.readPracticePage = vi.fn(async (query, context) => {
      if (++pageCalls === 2) throw new Error('列表读取失败');
      return originalPage(query, context);
    });
    render(<SimulationLibrary port={port} initialLocation="" />);
    await waitFor(() => expect(screen.getByRole('button', { name: '统计' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '统计' }));
    await screen.findByLabelText('当前统计');
    fireEvent.click(screen.getByRole('button', { name: '列表' }));
    expect(await screen.findByText(/列表读取失败/)).toBeInTheDocument();
    expect(screen.getByLabelText('当前统计')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重新打开列表' }));
    await waitFor(() => expect(document.getElementById('practice-row-A')).toBeTruthy());
    expect(screen.queryByLabelText('当前统计')).not.toBeInTheDocument();
  });

  it('offers an explicit reopen-list action for a non-retryable mode failure', async () => {
    const port = createMockReadPort('reference');
    const originalPage = port.readPracticePage;
    const originalStats = port.readStatistics;
    let pageCalls = 0;
    port.readStatistics = vi.fn(async (query, selection, context) => {
      if (originalStats) return originalStats(query, selection, context);
      return mockStatistics(selection);
    });
    port.readPracticePage = vi.fn(async (query, context) => {
      if (++pageCalls === 2) throw new LibraryReadError('contract', '错误响应格式无效', false);
      return originalPage(query, context);
    });
    render(<SimulationLibrary port={port} initialLocation="" />);
    await waitFor(() => expect(screen.getByRole('button', { name: '统计' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '统计' }));
    await screen.findByLabelText('当前统计');
    fireEvent.click(screen.getByRole('button', { name: '列表' }));
    expect(await screen.findByText(/暂时无法读取数据，请重新打开/)).toBeInTheDocument();
    expect(screen.getByText(/列表未打开，仍保留上次统计结果/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重新打开列表' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument();
    expect(window.location.search).toContain('stats=rate');
    fireEvent.click(screen.getByRole('button', { name: '重新打开列表' }));
    await waitFor(() => expect(document.getElementById('practice-row-A')).toBeTruthy());
    expect(screen.queryByLabelText('当前统计')).not.toBeInTheDocument();
  });

  it('offers an explicit reopen-statistics action for a non-retryable mode failure', async () => {
    const port = createMockReadPort('reference');
    let statsCalls = 0;
    let rejectFirst!: (error: Error) => void;
    port.readStatistics = vi.fn(async (_query, selection) => {
      statsCalls++;
      if (statsCalls === 1) {
        await new Promise<never>((_resolve, reject) => { rejectFirst = reject; });
      }
      return mockStatistics(selection);
    });
    render(<SimulationLibrary port={port} initialLocation="" />);
    await waitFor(() => expect(document.getElementById('practice-row-A')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '统计' }));
    await waitFor(() => expect(rejectFirst).toBeDefined());
    rejectFirst(new LibraryReadError('contract', '错误响应格式无效', false));
    expect(await screen.findByText(/暂时无法读取数据，请重新打开/)).toBeInTheDocument();
    expect(screen.getByText(/统计未打开，仍保留上次列表结果/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重新打开统计' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重新打开统计' }));
    await screen.findByLabelText('当前统计');
    expect(statsCalls).toBe(2);
  });
});

import { beforeEach } from 'vitest';
import { decodePreviewLocation, encodePreviewLocation } from '../../lib/simulation-library/preview-url';

beforeEach(() => { window.history.replaceState(null, '', '/'); window.sessionStorage.clear(); });

it('consumes the complete initial location in the real port', async () => {
  const port = createMockReadPort('pagination');
  port.readPracticePage = vi.fn(port.readPracticePage);
  const location = decodePreviewLocation('?scenario=pagination&page=3&from=2026-10-15&to=2026-10-19&search=abc&sort=date-desc');
  render(<SimulationLibrary port={port} initialLocation={location} />);
  await waitFor(() => expect(port.readPracticePage).toHaveBeenCalledWith(location.query, expect.anything()));
});

it('submits search once after composition and clears it without losing market', async () => {
  const port = createMockReadPort('reference');
  port.readPracticePage = vi.fn(port.readPracticePage);
  render(<SimulationLibrary port={port} initialLocation="" />);
  await waitFor(() => expect(port.readPracticePage).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByLabelText('市场'), { target: { value: 'CN' } });
  await waitFor(() => expect(port.readPracticePage).toHaveBeenCalledTimes(2));
  const input = screen.getByLabelText('搜索');
  fireEvent.compositionStart(input); fireEvent.change(input, { target: { value: '茅台' } });
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  expect(port.readPracticePage).toHaveBeenCalledTimes(2);
  fireEvent.compositionEnd(input); fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(port.readPracticePage).toHaveBeenCalledTimes(3));
  fireEvent.click(screen.getByRole('button', { name: /清.*搜索/ }));
  await waitFor(() => expect(port.readPracticePage).toHaveBeenCalledTimes(4));
  expect(vi.mocked(port.readPracticePage).mock.calls[3][0]).toMatchObject({ search: '', market: 'CN' });
});

it('resets page three to page one on market change', async () => {
  const port = createMockReadPort('pagination'); port.readPracticePage = vi.fn(port.readPracticePage);
  const location = decodePreviewLocation('?scenario=pagination&page=3');
  render(<SimulationLibrary port={port} initialLocation={location} />);
  await waitFor(() => expect(port.readPracticePage).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByLabelText('市场'), { target: { value: 'CN' } });
  await waitFor(() => expect(port.readPracticePage).toHaveBeenCalledTimes(2));
  expect(vi.mocked(port.readPracticePage).mock.calls[1][0]).toMatchObject({ market: 'CN', pageIndex: 1 });
});

it('keeps rows on refresh failure and retries the same target', async () => {
  const port = createMockReadPort('reference'); const original = port.readPracticePage;
  let calls = 0;
  port.readPracticePage = vi.fn(async (query, context) => {
    if (++calls === 2) throw new Error('读取失败');
    return original(query, context);
  });
  render(<SimulationLibrary port={port} initialLocation="" />);
  await waitFor(() => expect(port.readPracticePage).toHaveBeenCalledTimes(1));
  const page = await original(vi.mocked(port.readPracticePage).mock.calls[0][0], { signal: new AbortController().signal });
  expect(await screen.findAllByText(new RegExp(page.rows[0].instrument.name))).not.toHaveLength(0);
  fireEvent.click(screen.getByLabelText('刷新'));
  expect(await screen.findByText(/读取失败/)).toBeInTheDocument();
  expect(screen.getAllByText(new RegExp(page.rows[0].instrument.name))).not.toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: /重试/ }));
  await waitFor(() => expect(port.readPracticePage).toHaveBeenCalledTimes(3));
  expect(vi.mocked(port.readPracticePage).mock.calls[2][0]).toEqual(vi.mocked(port.readPracticePage).mock.calls[1][0]);
});

it('clears nondefault filters while retaining search and sort', async () => {
  const port = createMockReadPort('pagination'); port.readPracticePage = vi.fn(port.readPracticePage);
  const location = decodePreviewLocation('?scenario=pagination&from=2026-10-16&to=2026-10-18&market=CN&account=simulation&search=abc&sort=date-desc');
  render(<SimulationLibrary port={port} initialLocation={location} />);
  await waitFor(() => expect(port.readPracticePage).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
  await waitFor(() => expect(port.readPracticePage).toHaveBeenCalledTimes(2));
  expect(vi.mocked(port.readPracticePage).mock.calls[1][0]).toMatchObject({ from: '2026-10-15', to: '2026-10-19', market: 'all', accountId: 'all', search: 'abc', sort: 'date-desc' });
});

it('restores scroll and row focus on history navigation, falling back for missing rows and malformed storage', async () => {
  const port = createMockReadPort('pagination'); port.readPracticePage = vi.fn(port.readPracticePage);
  const location = decodePreviewLocation('?scenario=pagination&page=2');
  window.history.replaceState(null, '', '/?scenario=pagination&page=2');
  const { container } = render(<SimulationLibrary port={port} initialLocation={location} />);
  await waitFor(() => { expect(screen.getByRole('button', { name: '2' })).toHaveAttribute('aria-current', 'page'); expect(screen.getByRole('status')).not.toHaveTextContent('加载中'); });
  const scroller = container.querySelector<HTMLElement>('.library-preview')!;
  const row = container.querySelector<HTMLButtonElement>('[id^="practice-row-"]')!;
  row.focus(); scroller.scrollTop = 123; fireEvent.scroll(scroller);
  fireEvent.click(screen.getByRole('button', { name: '1' }));
  await waitFor(() => { expect(screen.getByRole('button', { name: '1' })).toHaveAttribute('aria-current', 'page'); expect(screen.getByRole('status')).not.toHaveTextContent('加载中'); });
  window.history.replaceState(null, '', '/?scenario=pagination&page=2'); act(() => window.dispatchEvent(new PopStateEvent('popstate')));
  await waitFor(() => { expect(screen.getByRole('button', { name: '2' })).toHaveAttribute('aria-current', 'page'); expect(screen.getByRole('status')).not.toHaveTextContent('加载中'); });
  expect(scroller.scrollTop).toBe(123); expect(document.activeElement?.id).toBe(row.id);
  const storageKey = 'library-preview:return:' + encodePreviewLocation(location);
  window.history.replaceState(null, '', '/?scenario=pagination&page=1'); act(() => window.dispatchEvent(new PopStateEvent('popstate')));
  await waitFor(() => { expect(screen.getByRole('button', { name: '1' })).toHaveAttribute('aria-current', 'page'); expect(screen.getByRole('status')).not.toHaveTextContent('加载中'); });
  sessionStorage.setItem(storageKey, JSON.stringify({ scrollTop: 45, focusId: 'practice-row-missing' }));
  window.history.replaceState(null, '', '/?scenario=pagination&page=2'); act(() => window.dispatchEvent(new PopStateEvent('popstate')));
  await waitFor(() => { expect(screen.getByRole('button', { name: '2' })).toHaveAttribute('aria-current', 'page'); expect(screen.getByRole('status')).not.toHaveTextContent('加载中'); });
  expect(document.activeElement?.id).toBe('practice-list-heading'); expect(scroller.scrollTop).toBe(45);
  window.history.replaceState(null, '', '/?scenario=pagination&page=1'); act(() => window.dispatchEvent(new PopStateEvent('popstate')));
  await waitFor(() => { expect(screen.getByRole('button', { name: '1' })).toHaveAttribute('aria-current', 'page'); expect(screen.getByRole('status')).not.toHaveTextContent('加载中'); });
  sessionStorage.setItem(storageKey, '{bad');
  window.history.replaceState(null, '', '/?scenario=pagination&page=2'); act(() => window.dispatchEvent(new PopStateEvent('popstate')));
  await waitFor(() => { expect(screen.getByRole('button', { name: '2' })).toHaveAttribute('aria-current', 'page'); expect(screen.getByRole('status')).not.toHaveTextContent('加载中'); });
  expect(document.activeElement?.id).toBe('practice-list-heading');
});

async function expectDetailIdentity(id: string) {
  const identity = await screen.findByRole('button', { name: '查看练习身份与版本' });
  fireEvent.click(identity);
  expect(screen.getByText(`练习ID：${id}`)).toBeVisible();
  expect(screen.getByText(`修订ID：revision-${id}`)).toBeVisible();
  expect(screen.getByText('练习版本：1')).toBeVisible();
  fireEvent.keyDown(identity, { key: 'Escape' });
}

it('opens a list row into its detail and returns to the list', async () => {
  const port = createMockReadPort('reference');
  render(<SimulationLibrary port={port} initialLocation="" />);
  await waitFor(() => expect(document.getElementById('practice-row-A')).toBeTruthy());
  const row = document.getElementById('practice-row-A')!;
  fireEvent.click(row);
  expect(await screen.findByRole('button', { name: '返回模拟练习列表' })).toBeTruthy();
  await expectDetailIdentity('A');
  fireEvent.click(screen.getByRole('button', { name: '返回模拟练习列表' }));
  await waitFor(() => expect(document.getElementById('practice-row-A')).toBeTruthy());
});

it('restores the most recently opened row across consecutive returns', async () => {
  const add = window.addEventListener.bind(window);
  const remove = window.removeEventListener.bind(window);
  const wrapped = new Map<EventListenerOrEventListenerObject, EventListener>();
  const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation(((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
    if (type !== 'popstate') return add(type, listener, options);
    const invoke = (event: Event) => flushSync(() => { if (typeof listener === 'function') listener.call(window, event); else listener.handleEvent(event); });
    const wrapper: EventListener = event => invoke(event);
    wrapped.set(listener, wrapper); add(type, wrapper, options);
  }) as typeof window.addEventListener);
  const removeSpy = vi.spyOn(window, 'removeEventListener').mockImplementation(((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => remove(type, wrapped.get(listener) ?? listener, options)) as typeof window.removeEventListener);
  try {
  window.history.replaceState({}, '', '/library-preview');
  const port = createMockReadPort('reference');
  render(<SimulationLibrary port={port} initialLocation="" />);
  const openAndReturn = async (id: string) => {
    await waitFor(() => expect(document.getElementById(`practice-row-${id}`)).toBeTruthy());
    fireEvent.click(document.getElementById(`practice-row-${id}`)!);
    await screen.findByRole('button', { name: '返回模拟练习列表' });
    await expectDetailIdentity(id);
    fireEvent.click(screen.getByRole('button', { name: '返回模拟练习列表' }));
    await waitFor(() => expect(document.activeElement?.id).toBe(`practice-row-${id}`));
  };
  await openAndReturn('A');
  await openAndReturn('E');
  } finally { cleanup(); addSpy.mockRestore(); removeSpy.mockRestore(); }
});


it('restores distinct page contexts after detail round trips', async () => {
  sessionStorage.clear();
  window.history.replaceState({}, '', '/library-preview?scenario=pagination&page=1');
  const port = createMockReadPort('pagination');
  const { container } = render(<SimulationLibrary port={port} initialLocation="?scenario=pagination&page=1" />);
  const scroller = container.querySelector<HTMLElement>('.library-preview')!;
  const roundTrip = async (id: string, scroll: number) => {
    await waitFor(() => expect(document.getElementById(`practice-row-${id}`)).toBeTruthy());
    scroller.scrollTop = scroll; fireEvent.scroll(scroller);
    fireEvent.click(document.getElementById(`practice-row-${id}`)!);
    await expectDetailIdentity(id);
    fireEvent.click(screen.getByRole('button', { name: '返回模拟练习列表' }));
    await waitFor(() => expect(document.activeElement?.id).toBe(`practice-row-${id}`));
    expect(scroller.scrollTop).toBe(scroll);
  };
  await roundTrip('A', 73);
  fireEvent.click(screen.getByRole('button', { name: '2' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '2' })).toHaveAttribute('aria-current', 'page'));
  const pageTwoRow = container.querySelector<HTMLButtonElement>('[id^="practice-row-"]')!;
  const pageTwoId = pageTwoRow.id.replace('practice-row-', '');
  await roundTrip(pageTwoId, 150);
  window.history.replaceState({}, '', '/library-preview?scenario=pagination&page=1');
  act(() => window.dispatchEvent(new PopStateEvent('popstate')));
  await waitFor(() => expect(document.activeElement?.id).toBe('practice-row-A'));
  expect(scroller.scrollTop).toBe(73);
});

it('includes the opened detail identity in the home return link', async () => {
 window.history.replaceState({}, '', '/library-preview');
 render(<SimulationLibrary port={createMockReadPort('reference')} initialLocation="" />);
 await waitFor(() => expect(document.getElementById('practice-row-A')).toBeTruthy());
 fireEvent.click(document.getElementById('practice-row-A')!);
 await expectDetailIdentity('A');
 const href = screen.getByRole('link', {name:'首页'}).getAttribute('href')!;
 const destination = new URLSearchParams(href.split('?')[1]).get('returnTo')!;
 expect(destination).toContain('practice=A');
 expect(destination).toContain('revision=');
 expect(destination).toContain('version=');
});
