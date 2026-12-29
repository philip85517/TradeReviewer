import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockReadPort } from '../../lib/simulation-library/mock-read-port';
import { decodePreviewLocation, encodePreviewLocation } from '../../lib/simulation-library/preview-url';
import { libraryModeHref } from '../../lib/navigation/library-mode';
import { LibraryReadError, type LibraryOptions, type PracticePage } from '../../lib/simulation-library/contracts';
import { buildStatistics } from '../../lib/library-statistics';
import { useSimulationLibrary } from './use-simulation-library';

beforeEach(() => { window.history.replaceState({}, '', '/library-preview'); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
describe('library request state', () => {
  it('loads the initial page', async () => {
    const port = createMockReadPort('reference');
    const { result } = renderHook(() => useSimulationLibrary(port));
    await waitFor(() => expect(result.current.page).not.toBeNull());
    expect(result.current.options).not.toBeNull();
    expect(result.current.appliedLocation.query).toEqual(result.current.page?.query);
  });

  it('preserves the applied result on failure and retries the target', async () => {
    const port = createMockReadPort('reference');
    const original = port.readPracticePage;
    let fail = true;
    port.readPracticePage = vi.fn(async (query, context) => {
      if (query.search === 'new' && fail) { fail = false; throw new Error('offline'); }
      return original(query, context);
    });
    const { result } = renderHook(() => useSimulationLibrary(port));
    await waitFor(() => expect(result.current.page).not.toBeNull());
    const old = result.current.page;
    act(() => result.current.changeQuery({ ...result.current.appliedLocation.query, search: 'new' }));
    await waitFor(() => expect(result.current.error).toContain('offline'));
    expect(result.current.error).toContain('新范围未应用');
    expect(result.current.page).toBe(old);
    expect(result.current.appliedLocation.query.search).toBe('');
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.appliedLocation.query.search).toBe('new'));
  });

  it('reuses matching options when returning from statistics to the list', async () => {
    const port = createMockReadPort('reference');
    port.readOptions = vi.fn(port.readOptions);
    port.readPracticePage = vi.fn(port.readPracticePage);
    const selection = { metric: 'rate' as const, bucket: null, page: 1 };
    port.readStatistics = vi.fn(async (query, chosen) => ({
      ...buildStatistics([], 'simulation', chosen, { from: query.from, to: query.to }),
      snapshotVersion: 'mock-2026-10',
    }));
    const { result } = renderHook(() => useSimulationLibrary(port));
    await waitFor(() => expect(result.current.page).not.toBeNull());
    act(() => result.current.changeStatistics(selection));
    await waitFor(() => expect(result.current.statistics).not.toBeUndefined());
    act(() => result.current.changeStatistics());
    await waitFor(() => expect(result.current.appliedLocation.statistics).toBeUndefined());
    expect(port.readOptions).toHaveBeenCalledTimes(1);
    expect(port.readPracticePage).toHaveBeenCalledTimes(2);
  });

  it('refreshes options once after a reused snapshot expires', async () => {
    const port = createMockReadPort('reference');
    port.readOptions = vi.fn(port.readOptions);
    const originalPage = port.readPracticePage;
    const selection = { metric: 'rate' as const, bucket: null, page: 1 };
    port.readStatistics = vi.fn(async (query, chosen) => ({
      ...buildStatistics([], 'simulation', chosen, { from: query.from, to: query.to }),
      snapshotVersion: 'mock-2026-10',
    }));
    let pageCalls = 0;
    port.readPracticePage = vi.fn(async (query, context) => {
      if (++pageCalls === 2) throw new LibraryReadError('version-expired', '快照已过期', false);
      return originalPage(query, context);
    });
    const { result } = renderHook(() => useSimulationLibrary(port));
    await waitFor(() => expect(result.current.page).not.toBeNull());
    act(() => result.current.changeStatistics(selection));
    await waitFor(() => expect(result.current.statistics).not.toBeUndefined());
    act(() => result.current.changeStatistics());
    await waitFor(() => expect(result.current.appliedLocation.statistics).toBeUndefined());
    expect(port.readOptions).toHaveBeenCalledTimes(2);
    expect(port.readPracticePage).toHaveBeenCalledTimes(3);
    expect(result.current.error).toBe('');
  });

  it('does not loop on a 503 during a reused list read', async () => {
    const port = createMockReadPort('reference');
    port.readOptions = vi.fn(port.readOptions);
    const originalPage = port.readPracticePage;
    const selection = { metric: 'rate' as const, bucket: null, page: 1 };
    port.readStatistics = vi.fn(async (query, chosen) => ({
      ...buildStatistics([], 'simulation', chosen, { from: query.from, to: query.to }),
      snapshotVersion: 'mock-2026-10',
    }));
    let pageCalls = 0;
    port.readPracticePage = vi.fn(async (query, context) => {
      if (++pageCalls === 2) throw new LibraryReadError('network', '503 Service Unavailable', true);
      return originalPage(query, context);
    });
    const { result } = renderHook(() => useSimulationLibrary(port));
    await waitFor(() => expect(result.current.page).not.toBeNull());
    act(() => result.current.changeStatistics(selection));
    await waitFor(() => expect(result.current.statistics).not.toBeUndefined());
    act(() => result.current.changeStatistics());
    await waitFor(() => expect(result.current.error).toContain('503 Service Unavailable'));
    expect(port.readOptions).toHaveBeenCalledTimes(1);
    expect(port.readPracticePage).toHaveBeenCalledTimes(2);
  });

  it('ignores a late noncooperative page', async () => {
    const port = createMockReadPort('reference');
    const original = port.readPracticePage;
    let resolveOld!: (page: PracticePage) => void;
    port.readPracticePage = vi.fn(async (query, context) => {
      const page = await original(query, context);
      if (query.search === 'old') return new Promise<PracticePage>(resolve => { resolveOld = resolve; });
      return page;
    });
    const { result } = renderHook(() => useSimulationLibrary(port));
    await waitFor(() => expect(result.current.page).not.toBeNull());
    act(() => result.current.changeQuery({ ...result.current.appliedLocation.query, search: 'old' }));
    await waitFor(() => expect(resolveOld).toBeDefined());
    act(() => result.current.changeQuery({ ...result.current.appliedLocation.query, search: 'new' }));
    await waitFor(() => expect(result.current.appliedLocation.query.search).toBe('new'));
    const current = result.current.page!;
    const currentUrl = window.location.href;
    await act(async () => { resolveOld({ ...current, query: { ...current.query, search: 'old' } }); });
    expect(result.current.appliedLocation.query.search).toBe('new');
    expect(window.location.href).toBe(currentUrl);
  });

  it('does not request a page after stale options resolve', async () => {
    const port = createMockReadPort('reference');
    const originalOptions = port.readOptions;
    const originalPage = port.readPracticePage;
    let resolveOld!: (options: LibraryOptions) => void;
    let oldOptions!: LibraryOptions;
    port.readOptions = vi.fn(async (input, context) => {
      const options = await originalOptions(input, context);
      if (input.from === '2026-10-16') {
        oldOptions = options;
        return new Promise<LibraryOptions>(resolve => { resolveOld = resolve; });
      }
      return options;
    });
    port.readPracticePage = vi.fn(originalPage);
    const { result } = renderHook(() => useSimulationLibrary(port));
    await waitFor(() => expect(result.current.page).not.toBeNull());
    act(() => result.current.changeQuery({ ...result.current.appliedLocation.query, from: '2026-10-16' }));
    await waitFor(() => expect(resolveOld).toBeDefined());
    act(() => result.current.changeQuery({ ...result.current.appliedLocation.query, search: 'new' }));
    await waitFor(() => expect(result.current.appliedLocation.query.search).toBe('new'));
    const committed = { options: result.current.options, page: result.current.page, location: result.current.appliedLocation };
    const calls = vi.mocked(port.readPracticePage).mock.calls.length;
    await act(async () => { resolveOld(oldOptions); });
    expect(port.readPracticePage).toHaveBeenCalledTimes(calls);
    expect(result.current.options).toBe(committed.options);
    expect(result.current.page).toBe(committed.page);
    expect(result.current.appliedLocation).toBe(committed.location);
  });

  it('rejects invalid dates without calls and normalizes unknown options', async () => {
    const port = createMockReadPort('reference');
    port.readOptions = vi.fn(port.readOptions);
    const { result } = renderHook(() => useSimulationLibrary(port));
    await waitFor(() => expect(result.current.page).not.toBeNull());
    const count = vi.mocked(port.readOptions).mock.calls.length;
    act(() => result.current.changeQuery({ ...result.current.appliedLocation.query, from: 'bad' }));
    expect(result.current.error).toBeTruthy();
    expect(port.readOptions).toHaveBeenCalledTimes(count);
    act(() => result.current.changeQuery({ ...decodePreviewLocation('').query, market: 'missing', accountId: 'missing' }));
    await waitFor(() => expect(result.current.notice).toBeTruthy());
    expect(result.current.appliedLocation.query.market).toBe('all');
    expect(result.current.appliedLocation.query.accountId).toBe('all');
  });
  it('normalizes initial URL and pushes a retried change only on success', async () => {
    const initial = decodePreviewLocation('?market=missing');
    const port = createMockReadPort('reference');
    const original = port.readPracticePage;
    let fail = true;
    port.readPracticePage = vi.fn(async (query, context) => {
      if (query.search === 'failed' && fail) { fail = false; throw new Error('offline'); }
      return original(query, context);
    });
    const push = vi.spyOn(window.history, 'pushState');
    const replace = vi.spyOn(window.history, 'replaceState');
    const { result } = renderHook(() => useSimulationLibrary(port, initial));
    await waitFor(() => expect(result.current.page).not.toBeNull());
    expect(decodePreviewLocation(window.location.search).query.market).toBe('all');
    expect(replace).toHaveBeenCalled();
    const oldUrl = window.location.href;
    act(() => result.current.changeQuery({ ...result.current.appliedLocation.query, search: 'failed' }));
    await waitFor(() => expect(result.current.error).toContain('offline'));
    expect(window.location.href).toBe(oldUrl);
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.appliedLocation.query.search).toBe('failed'));
    expect(decodePreviewLocation(window.location.search).query.search).toBe('failed');
    expect(push).toHaveBeenCalledTimes(1);
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('handles pop without pushing and replaces a clamped page', async () => {
    const port = createMockReadPort('reference');
    const push = vi.spyOn(window.history, 'pushState');
    const { result } = renderHook(() => useSimulationLibrary(port));
    await waitFor(() => expect(result.current.page).not.toBeNull());
    const target = { ...result.current.appliedLocation, query: { ...result.current.appliedLocation.query, pageIndex: 99 } };
    act(() => {
      window.history.replaceState({}, '', encodePreviewLocation(target));
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(push).not.toHaveBeenCalled();
    expect(decodePreviewLocation(window.location.search).query.pageIndex).toBe(result.current.page!.query.pageIndex);
    expect(result.current.page!.query.pageIndex).not.toBe(99);
  });

  it('restores the applied URL and page when pop fails', async () => {
    const port = createMockReadPort('reference');
    const original = port.readPracticePage;
    port.readPracticePage = vi.fn(async (query, context) => {
      if (query.search === 'failed') throw new Error('offline');
      return original(query, context);
    });
    const { result } = renderHook(() => useSimulationLibrary(port));
    await waitFor(() => expect(result.current.page).not.toBeNull());
    const oldPage = result.current.page;
    const oldUrl = window.location.href;
    const target = { ...result.current.appliedLocation, query: { ...result.current.appliedLocation.query, search: 'failed' } };
    act(() => {
      window.history.replaceState({}, '', encodePreviewLocation(target));
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(result.current.error).toContain('新范围未应用'));
    expect(result.current.page).toBe(oldPage);
    expect(window.location.href).toBe(oldUrl);
  });

});

describe('detail request state', () => {
  it('loads a direct detail without options, list or pair requests', async () => {
    const port = createMockReadPort('reference');
    port.readPracticeDetail = vi.fn(port.readPracticeDetail);
    port.readOptions = vi.fn(port.readOptions);
    port.readPracticePage = vi.fn(port.readPracticePage);
    port.readPairPage = vi.fn(port.readPairPage);
    const initial = decodePreviewLocation('?practice=A');
    window.history.replaceState({}, '', encodePreviewLocation(initial));
    const { result } = renderHook(() => useSimulationLibrary(port, initial));
    await waitFor(() => expect(result.current.detail?.practice.key.practiceId).toBe('A'));
    expect(port.readPracticeDetail).toHaveBeenCalledTimes(1);
    expect(port.readOptions).not.toHaveBeenCalled();
    expect(port.readPracticePage).not.toHaveBeenCalled();
    expect(port.readPairPage).not.toHaveBeenCalled();
  });

  it('keeps a matching account only while returning from direct detail to a pending list', async () => {
    const port = createMockReadPort('reference');
    const { practice } = await port.readPracticeDetail({ practiceId: 'A' }, { signal: new AbortController().signal });
    const initial = decodePreviewLocation('?practice=A');
    initial.query.accountId = practice.account.id;
    initial.query.market = practice.instrument.market;
    const { result } = renderHook(() => useSimulationLibrary(port, initial));
    await waitFor(() => expect(result.current.detailStatus).toBe('ready'));
    act(() => result.current.backToList());
    expect(result.current.detail).toBeNull();
    expect(result.current.returningIdentity?.account).toEqual(practice.account);
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(result.current.returningIdentity).toBeUndefined();
  });

  it('ignores an old noncooperative detail response after opening B', async () => {
    const port = createMockReadPort('reference');
    const original = port.readPracticeDetail;
    let resolveA!: (value: Awaited<ReturnType<typeof original>>) => void;
    const a = await original({ practiceId: 'A' }, { signal: new AbortController().signal });
    port.readPracticeDetail = vi.fn((key, context) => key.practiceId === 'A'
      ? new Promise<Awaited<ReturnType<typeof original>>>(resolve => { resolveA = resolve; }) : original(key, context));
    const { result } = renderHook(() => useSimulationLibrary(port));
    await waitFor(() => expect(result.current.page).not.toBeNull());
    act(() => result.current.openDetail(a.practice.key));
    await waitFor(() => expect(resolveA).toBeDefined());
    const b = await original({ practiceId: 'B' }, { signal: new AbortController().signal });
    act(() => result.current.openDetail(b.practice.key));
    await waitFor(() => expect(result.current.detail?.practice.key.practiceId).toBe('B'));
    await act(async () => { resolveA(a); });
    expect(result.current.detail?.practice.key.practiceId).toBe('B');
  });
});

it('retains the applied list and URL when page snapshot differs from options', async () => {
  const port = createMockReadPort('reference');
  const original = port.readPracticePage;
  port.readPracticePage = vi.fn(async (query, context) => {
    const page = await original(query, context);
    return query.search === 'mismatch' ? { ...page, snapshotVersion: 'other' } : page;
  });
  const { result } = renderHook(() => useSimulationLibrary(port));
  await waitFor(() => expect(result.current.page).not.toBeNull());
  const old = result.current.page; const url = window.location.href;
  act(() => result.current.changeQuery({ ...result.current.appliedLocation.query, search: 'mismatch' }));
  await waitFor(() => expect(result.current.error).toBeTruthy());
  expect(result.current.page).toBe(old);
  expect(result.current.appliedLocation.query.search).toBe('');
  expect(window.location.href).toBe(url);
});

it('opens exact A and E identities and clears the previous detail immediately', async () => {
  const port = createMockReadPort('reference');
  const a = await port.readPracticeDetail({ practiceId: 'A' }, { signal: new AbortController().signal });
  const e = await port.readPracticeDetail({ practiceId: 'E' }, { signal: new AbortController().signal });
  const { result } = renderHook(() => useSimulationLibrary(port));
  await waitFor(() => expect(result.current.page).not.toBeNull());
  act(() => result.current.openDetail(a.practice.key));
  await waitFor(() => expect(result.current.detail?.practice.key).toEqual(a.practice.key));
  act(() => result.current.openDetail(e.practice.key));
  expect(result.current.detail).toBeNull();
  expect(result.current.desiredLocation.detail).toEqual(e.practice.key);
  await waitFor(() => expect(result.current.detail?.practice.key).toEqual(e.practice.key));
});

it.each(['practice', 'pair-key', 'pair-row', 'snapshot'] as const)('rejects mismatched detail %s', async mismatch => {
  const port = createMockReadPort('reference'); const original = port.readPracticeDetail;
  port.readPracticeDetail = vi.fn(async (key, context) => {
    const detail = await original(key, context);
    const badKey = { ...detail.practice.key, practiceVersion: 'bad' };
    if (mismatch === 'practice') return { ...detail, practice: { ...detail.practice, key: badKey } };
    if (mismatch === 'pair-key') return { ...detail, pairs: { ...detail.pairs, key: badKey } };
    if (mismatch === 'pair-row') return { ...detail, pairs: { ...detail.pairs, rows: detail.pairs.rows.map(row => ({ ...row, key: badKey })) } };
    return { ...detail, pairs: { ...detail.pairs, snapshotVersion: 'bad' } };
  });
  const key = (await original({ practiceId: 'A' }, { signal: new AbortController().signal })).practice.key;
  const initial = { ...decodePreviewLocation(''), detail: key };
  const { result } = renderHook(() => useSimulationLibrary(port, initial));
  await waitFor(() => expect(result.current.detailStatus).toBe('error'));
  expect(result.current.detail).toBeNull(); expect(result.current.detailError).toBeTruthy();
});

it('retries the failed pair target with the detail key and snapshot', async () => {
  const port = createMockReadPort('pagination'); const original = port.readPairPage; let fail = true;
  port.readPairPage = vi.fn(async (key, page, context) => { if (fail) { fail = false; throw new Error('offline'); } return original(key, page, context); });
  const initial = { ...decodePreviewLocation('?scenario=pagination'), detail: { practiceId: 'P1' } };
  const { result } = renderHook(() => useSimulationLibrary(port, initial));
  await waitFor(() => expect(result.current.detailStatus).toBe('ready'));
  const old = result.current.pairs;
  act(() => { void result.current.changePairPage(2); });
  await waitFor(() => expect(result.current.pairError).toBeTruthy());
  expect(result.current.pairs).toBe(old);
  act(() => result.current.retryPairs());
  await waitFor(() => expect(result.current.pairs?.pageIndex).toBe(2));
  expect(vi.mocked(port.readPairPage).mock.calls[1][0]).toEqual(result.current.detail!.practice.key);
  expect(vi.mocked(port.readPairPage).mock.calls[1][1]).toEqual({ pageIndex: 2, pageSize: 6 });
  expect(vi.mocked(port.readPairPage).mock.calls[1][2].snapshotVersion).toBe(result.current.detail!.snapshotVersion);
});

it('returns from a directly opened missing detail to a canonical list', async () => {
  const port = createMockReadPort('reference'); const initial = decodePreviewLocation('?practice=missing&search=abc');
  window.history.replaceState({}, '', encodePreviewLocation(initial));
  const { result } = renderHook(() => useSimulationLibrary(port, initial));
  await waitFor(() => expect(result.current.detailError?.code).toBe('not-found'));
  act(() => result.current.backToList());
  await waitFor(() => expect(result.current.page).not.toBeNull());
  expect(decodePreviewLocation(window.location.search).detail).toBeUndefined();
  expect(result.current.appliedLocation.query.search).toBe('abc');
});

it('ignores a late pair response after opening another detail', async () => {
  const port = createMockReadPort('pagination'); const originalPair = port.readPairPage;
  let resolveOld!: (value: Awaited<ReturnType<typeof originalPair>>) => void;
  let old!: Awaited<ReturnType<typeof originalPair>>;
  port.readPairPage = vi.fn(async (key, page, context) => {
    old = await originalPair(key, page, context);
    return new Promise<Awaited<ReturnType<typeof originalPair>>>(resolve => { resolveOld = resolve; });
  });
  const initial = { ...decodePreviewLocation('?scenario=pagination'), detail: { practiceId: 'P1' } };
  const { result } = renderHook(() => useSimulationLibrary(port, initial));
  await waitFor(() => expect(result.current.detailStatus).toBe('ready'));
  act(() => { void result.current.changePairPage(2); });
  await waitFor(() => expect(resolveOld).toBeDefined());
  const next = await port.readPracticeDetail({ practiceId: 'P2' }, { signal: new AbortController().signal });
  act(() => result.current.openDetail(next.practice.key));
  await waitFor(() => expect(result.current.detail?.practice.key.practiceId).toBe('P2'));
  await act(async () => { resolveOld(old); });
  expect(result.current.pairs?.key).toEqual(next.practice.key);
});

it.each(['key', 'row', 'snapshot'] as const)('rejects pair page with mismatched %s', async mismatch => {
  const port = createMockReadPort('pagination'); const original = port.readPairPage;
  port.readPairPage = vi.fn(async (key, page, context) => {
    const pairs = await original(key, page, context); const badKey = { ...key, revisionId: 'bad' };
    if (mismatch === 'key') return { ...pairs, key: badKey };
    if (mismatch === 'row') return { ...pairs, rows: pairs.rows.map(row => ({ ...row, key: badKey })) };
    return { ...pairs, snapshotVersion: 'bad' };
  });
  const initial = { ...decodePreviewLocation('?scenario=pagination'), detail: { practiceId: 'P1' } };
  const { result } = renderHook(() => useSimulationLibrary(port, initial));
  await waitFor(() => expect(result.current.detailStatus).toBe('ready'));
  const old = result.current.pairs;
  act(() => { void result.current.changePairPage(2); });
  await waitFor(() => expect(result.current.pairError).toBeTruthy());
  expect(result.current.pairError?.retryable).toBe(false); expect(result.current.pairs).toBe(old);
});

it('returns directly to the list after detail-to-detail navigation', async () => {
  window.history.replaceState({ preserved: 'yes' }, '', '/library-preview');
  const port = createMockReadPort('reference');
  const a = await port.readPracticeDetail({ practiceId: 'A' }, { signal: new AbortController().signal });
  const b = await port.readPracticeDetail({ practiceId: 'B' }, { signal: new AbortController().signal });
  const { result } = renderHook(() => useSimulationLibrary(port));
  await waitFor(() => expect(result.current.page).not.toBeNull());
  act(() => result.current.openDetail(a.practice.key));
  await waitFor(() => expect(result.current.detailStatus).toBe('ready'));
  act(() => result.current.openDetail(b.practice.key));
  await waitFor(() => expect(result.current.detail?.practice.key.practiceId).toBe('B'));
  act(() => result.current.backToList());
  await waitFor(() => expect(result.current.desiredLocation.detail).toBeUndefined());
  expect(decodePreviewLocation(window.location.search).detail).toBeUndefined();
  expect(window.history.state.preserved).toBe('yes');
});

it('leaves detail on an invalid list pop and restores the accepted list URL', async () => {
  window.history.replaceState({}, '', '/library-preview');
  const port = createMockReadPort('reference');
  const { result } = renderHook(() => useSimulationLibrary(port));
  await waitFor(() => expect(result.current.page).not.toBeNull());
  const page = result.current.page;
  const listUrl = window.location.href;
  const key = page!.rows[0].key;
  act(() => result.current.openDetail(key));
  await waitFor(() => expect(result.current.detailStatus).toBe('ready'));
  const invalid = { ...result.current.appliedLocation, query: { ...result.current.appliedLocation.query, from: 'invalid' } };
  act(() => {
    window.history.replaceState({}, '', encodePreviewLocation(invalid));
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(result.current.desiredLocation.detail).toBeUndefined();
  expect(result.current.detail).toBeNull();
  expect(result.current.pairs).toBeNull();
  expect(result.current.detailStatus).toBe('idle');
  expect(result.current.page).toBe(page);
  expect(result.current.error).toBeTruthy();
  expect(window.location.href).toBe(listUrl);
});

it.each(['revision=old', 'version=old', 'revision=', 'version='])('rejects direct detail with stale or empty %s and returns to the filtered list', async constraint => {
  const url = `?practice=A&search=abc&${constraint}`;
  window.history.replaceState({}, '', url);
  const port = createMockReadPort('reference');
  const { result } = renderHook(() => useSimulationLibrary(port, decodePreviewLocation(url)));
  await waitFor(() => expect(result.current.detailStatus).toBe('error'));
  expect(result.current.detailError?.code).toBe('version-expired');
  expect(result.current.detail).toBeNull(); expect(result.current.pairs).toBeNull();
  expect(window.location.search).toBe(url);
  act(() => result.current.backToList());
  await waitFor(() => expect(result.current.page).not.toBeNull());
  expect(result.current.appliedLocation.query.search).toBe('abc');
  expect(decodePreviewLocation(window.location.search).detail).toBeUndefined();
});

it.each(['revision', 'version'])('normalizes a matching %s-only direct detail', async field => {
  const port = createMockReadPort('reference');
  const key = (await port.readPracticeDetail({ practiceId: 'A' }, { signal: new AbortController().signal })).practice.key;
  const value = field === 'revision' ? key.revisionId : key.practiceVersion;
  const url = `?practice=A&${field}=${encodeURIComponent(value)}`;
  window.history.replaceState({}, '', url);
  const { result } = renderHook(() => useSimulationLibrary(port, decodePreviewLocation(url)));
  await waitFor(() => expect(result.current.detailStatus).toBe('ready'));
  expect(result.current.detail?.practice.key).toEqual(key);
  expect(decodePreviewLocation(window.location.search).detail).toEqual(key);
});

it.each(['revision', 'version'])('independently rejects a provider ignoring the requested %s', async field => {
  const port = createMockReadPort('reference'); const original = port.readPracticeDetail;
  port.readPracticeDetail = vi.fn((_key, context) => original({ practiceId: 'A' }, context));
  const url = `?practice=A&${field}=old`;
  window.history.replaceState({}, '', url);
  const { result } = renderHook(() => useSimulationLibrary(port, decodePreviewLocation(url)));
  await waitFor(() => expect(result.current.detailStatus).toBe('error'));
  expect(result.current.detailError?.code).toBe('version-expired');
  expect(result.current.detail).toBeNull(); expect(result.current.pairs).toBeNull();
  expect(window.location.search).toBe(url);
});

it('uses formal defaults and retains simulation view through navigation', async () => {
 window.history.replaceState({}, '', '/trades?view=simulation');
 const port = createMockReadPort('reference');
 const original = port.readOptions;
 port.readOptions = async (...args) => ({ ...await original(...args), defaultScope: { from:'2026-10-16', to:'2026-10-18', market:'all', accountId:'all', search:'' } });
 const initial = decodePreviewLocation('?view=simulation&from=&to=');
 const { result } = renderHook(() => useSimulationLibrary(port, initial));
 await waitFor(() => expect(result.current.page).not.toBeNull());
 expect(result.current.appliedLocation.query.from).toBe('2026-10-16');
 expect(new URLSearchParams(window.location.search).get('view')).toBe('simulation');
 expect(new URL(libraryModeHref('simulation'), window.location.origin).searchParams.get('view')).toBe('simulation');
 act(() => result.current.changeQuery({ ...result.current.appliedLocation.query, search:'test' }));
 await waitFor(() => expect(result.current.appliedLocation.query.search).toBe('test'));
 expect(new URLSearchParams(window.location.search).get('view')).toBe('simulation');
 expect(libraryModeHref('simulation')).toContain('search=test');
});

it('aborts hidden reads and restores the unapplied desired filter once with popstate', async () => {
  const port = createMockReadPort('reference'); const original = port.readOptions;
  let oldSignal!: AbortSignal; let release!: (value: LibraryOptions) => void;
  port.readOptions = vi.fn((query, context) => {
    if (vi.mocked(port.readOptions).mock.calls.length === 2) { oldSignal = context.signal; return new Promise<LibraryOptions>(resolve => { release = resolve; }); }
    return original(query, context);
  });
  const { result, unmount } = renderHook(() => useSimulationLibrary(port));
  await waitFor(() => expect(result.current.page).not.toBeNull());
  act(() => result.current.changeQuery({ ...result.current.appliedLocation.query, search: 'pending' }));
  await waitFor(() => expect(release).toBeDefined());
  act(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  expect(oldSignal.aborted).toBe(true);
  act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); window.dispatchEvent(new PopStateEvent('popstate')); });
  await waitFor(() => expect(result.current.appliedLocation.query.search).toBe('pending'));
  expect(port.readOptions).toHaveBeenCalledTimes(3);
  const old = await original({ mode: 'simulation', from: '', to: '' }, { signal: new AbortController().signal });
  await act(async () => release(old)); expect(result.current.appliedLocation.query.search).toBe('pending');
  unmount(); act(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  expect(port.readOptions).toHaveBeenCalledTimes(3);
});

it('restores the full desired detail identity and ignores ordinary pageshow', async () => {
  const port = createMockReadPort('reference'); const original = port.readPracticeDetail;
  const key = (await original({ practiceId: 'A' }, { signal: new AbortController().signal })).practice.key;
  port.readPracticeDetail = vi.fn(original);
  const initial = { ...decodePreviewLocation(''), detail: key };
  const { result } = renderHook(() => useSimulationLibrary(port, initial));
  await waitFor(() => expect(result.current.detailStatus).toBe('ready'));
  act(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false })));
  expect(port.readPracticeDetail).toHaveBeenCalledTimes(1);
  act(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
  await waitFor(() => expect(port.readPracticeDetail).toHaveBeenCalledTimes(2));
  expect(vi.mocked(port.readPracticeDetail).mock.calls[1][0]).toEqual(key);
});

it('cancels scheduled restoration on unmount', async () => {
  const port = createMockReadPort('reference'); port.readOptions = vi.fn(port.readOptions);
  const { result, unmount } = renderHook(() => useSimulationLibrary(port));
  await waitFor(() => expect(result.current.page).not.toBeNull());
  act(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); unmount(); });
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(port.readOptions).toHaveBeenCalledTimes(1);
});

it('keeps default dates when the initial trades read is interrupted', async () => {
  window.history.replaceState({}, '', '/trades?view=simulation');
  const port = createMockReadPort('reference'); const original = port.readOptions;
  let firstSignal!: AbortSignal;
  port.readOptions = vi.fn(async (query, context) => {
    if (vi.mocked(port.readOptions).mock.calls.length === 1) { firstSignal = context.signal; return new Promise<LibraryOptions>(() => {}); }
    return { ...await original(query, context), defaultScope: { from: '2026-10-16', to: '2026-10-18', market: 'all', accountId: 'all', search: '' } };
  });
  const { result } = renderHook(() => useSimulationLibrary(port, decodePreviewLocation('?view=simulation')));
  await waitFor(() => expect(firstSignal).toBeDefined());
  act(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
  await waitFor(() => expect(result.current.page).not.toBeNull());
  expect(firstSignal.aborted).toBe(true); expect(result.current.appliedLocation.query.from).toBe('2026-10-16'); expect(result.current.appliedLocation.query.to).toBe('2026-10-18');
});

it('uses the changed URL when popstate accompanies restoration', async () => {
  const port = createMockReadPort('reference'); port.readOptions = vi.fn(port.readOptions);
  const { result } = renderHook(() => useSimulationLibrary(port));
  await waitFor(() => expect(result.current.page).not.toBeNull());
  const target = { ...result.current.appliedLocation, query: { ...result.current.appliedLocation.query, search: 'new-url' } };
  act(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); window.history.replaceState({}, '', encodePreviewLocation(target)); window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); window.dispatchEvent(new PopStateEvent('popstate')); });
  await waitFor(() => expect(result.current.appliedLocation.query.search).toBe('new-url'));
  expect(port.readOptions).toHaveBeenCalledTimes(2);
});
