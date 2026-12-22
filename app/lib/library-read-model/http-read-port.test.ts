import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHttpLibraryReadPort } from './http-read-port';
import { createMockReadPort } from '../simulation-library/mock-read-port';
import { buildStatistics } from '../library-statistics';

const signal = new AbortController().signal;
const context = { signal, snapshotVersion: 'mock-2026-10' };
const query = { from: '2026-10-15', to: '2026-10-19', market: 'all', accountId: 'all', search: '', sort: 'date-asc' as const, pageIndex: 1, pageSize: 6 as const };
const key = { practiceId: 'A', revisionId: 'revision-A', practiceVersion: '1' };
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
afterEach(() => vi.unstubAllGlobals());
describe('HTTP read port', () => {
 it('serializes four inputs and passes signal', async () => {
  const mock = createMockReadPort('reference');
  const results = await Promise.all([mock.readOptions({mode:'simulation',from:query.from,to:query.to},context), mock.readPracticePage(query,context), mock.readPracticeDetail(key,context), mock.readPairPage(key,{pageIndex:1,pageSize:6},context)]);
  const fetcher = vi.fn().mockImplementation(() => Promise.resolve(json(results.shift()))); vi.stubGlobal('fetch', fetcher);
  const port = createHttpLibraryReadPort('/x');
  await port.readOptions({mode:'simulation',from:query.from,to:query.to},context); await port.readPracticePage(query,context); await port.readPracticeDetail(key,context); await port.readPairPage(key,{pageIndex:1,pageSize:6},context);
  for (const [i, path] of ['options','practices','detail','pairs'].entries()) { const [url, init] = fetcher.mock.calls[i]; expect(url).toContain(`/x/${path}?`); expect(new URL(url,'http://localhost').searchParams.get('snapshotVersion')).toBe(context.snapshotVersion); expect(init.signal).toBe(signal); }
  expect(new URL(fetcher.mock.calls[0][0], 'http://localhost').searchParams.get('mode')).toBe('simulation');
  expect(new URL(fetcher.mock.calls[1][0], 'http://localhost').searchParams.get('sort')).toBe(query.sort);
  expect(new URL(fetcher.mock.calls[2][0], 'http://localhost').searchParams.get('revisionId')).toBe(key.revisionId);
  expect(new URL(fetcher.mock.calls[3][0], 'http://localhost').searchParams.get('pageSize')).toBe('6');
 });
 it('maps network errors and preserves aborts', async () => { const fetcher = vi.fn().mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new DOMException('Aborted','AbortError')); vi.stubGlobal('fetch',fetcher); const port=createHttpLibraryReadPort(); const call=()=>port.readOptions({mode:'simulation',from:'',to:''},{signal}); await expect(call()).rejects.toMatchObject({code:'network',retryable:true}); await expect(call()).rejects.toMatchObject({name:'AbortError'}); });
 it('maps typed server errors', async () => { vi.stubGlobal('fetch',vi.fn().mockResolvedValue(json({error:{code:'not-found',message:'missing',retryable:false}},404))); await expect(createHttpLibraryReadPort().readPracticeDetail(key,{signal})).rejects.toMatchObject({code:'not-found',message:'missing',retryable:false}); });
 it('rejects malformed success and half keys', async () => { vi.stubGlobal('fetch',vi.fn().mockResolvedValue(json({snapshotVersion:'v',rows:[]}))); const port=createHttpLibraryReadPort(); await expect(port.readPracticePage(query,{signal})).rejects.toMatchObject({code:'contract'}); await expect(port.readPracticeDetail({practiceId:'A',revisionId:'r'},{signal})).rejects.toMatchObject({code:'contract'}); });
 it('accepts optional date-only flags in detail and pages, rejecting malformed flags', async () => {
  const detail = await createMockReadPort('reference').readPracticeDetail(key, context);
  const pairs = { ...detail.pairs, rows: detail.pairs.rows.map(row => ({ ...row, openedAtDateOnly: true })) };
  const value = { ...detail, practice: { ...detail.practice, historicalToDateOnly: true }, pairs };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json(value)).mockResolvedValueOnce(json(pairs))
    .mockResolvedValueOnce(json({ ...value, practice: { ...value.practice, historicalFromDateOnly: 'false' } }))
    .mockResolvedValueOnce(json({ ...pairs, rows: pairs.rows.map(row => ({ ...row, closedAtDateOnly: 1 })) })));
  const port = createHttpLibraryReadPort();
  const page = () => port.readPairPage(key, { pageIndex: 1, pageSize: 6 }, context);
  await expect(port.readPracticeDetail(key, context)).resolves.toEqual(value);
  await expect(page()).resolves.toEqual(pairs);
  await expect(port.readPracticeDetail(key, context)).rejects.toMatchObject({ code: 'contract' });
  await expect(page()).rejects.toMatchObject({ code: 'contract' });
 });
 it('rejects wrong detail and embedded pair identities', async () => { const mock=createMockReadPort('reference'); const d=await mock.readPracticeDetail(key,context); const p=await mock.readPairPage(key,{pageIndex:1,pageSize:6},context); const fetcher=vi.fn().mockResolvedValueOnce(json(d)).mockResolvedValueOnce(json({...p,rows:p.rows.map(r=>({...r,key:{...r.key,revisionId:'wrong'}}))})); vi.stubGlobal('fetch',fetcher); const port=createHttpLibraryReadPort(); await expect(port.readPracticeDetail({...key,practiceId:'wrong'},context)).rejects.toMatchObject({code:'contract'}); await expect(port.readPairPage(key,{pageIndex:1,pageSize:6},context)).rejects.toMatchObject({code:'contract'}); });
 it('validates statistics selection, page, and five distribution counts', async () => {
  const selection = { metric: 'amount' as const, bucket: 3, page: 1 };
  const report = { ...buildStatistics([{ id: 'A', practiceKey: { practiceId: 'A', revisionId: 'r', practiceVersion: 'v' }, name: 'Fixture', symbol: 'F', date: '2026-10-15', currency: 'CNY', net: '1', fee: '0', rate: '5' }], 'simulation', selection, { from: '', to: '' }), snapshotVersion: context.snapshotVersion };
  const fetcher = vi.fn().mockResolvedValueOnce(json(report)).mockResolvedValueOnce(json({ ...report, counts: [1] }));
  vi.stubGlobal('fetch', fetcher);
  const port = createHttpLibraryReadPort();
  await expect(port.readStatistics!(query, selection, context)).resolves.toEqual(report);
  await expect(port.readStatistics!(query, selection, context)).rejects.toMatchObject({ code: 'contract' });
 });
 it('accepts clamped pages and normalized search while rejecting mismatched echoes', async () => {
  const mock = createMockReadPort('reference');
  const requested = { ...query, search: '  贵州  ', pageIndex: 9 };
  const expected = await mock.readPracticePage({ ...requested, search: requested.search.trim() }, context);
  const pairs = await mock.readPairPage(key, {pageIndex: 9, pageSize: 6}, context);
  const fetcher = vi.fn().mockResolvedValueOnce(json(expected)).mockResolvedValueOnce(json(pairs)).mockResolvedValueOnce(json({...expected, query: {...expected.query, market:'wrong'}})).mockResolvedValueOnce(json({...expected, query: {...expected.query, pageIndex: 2}})).mockResolvedValueOnce(json({...pairs, pageIndex: 2}));
  vi.stubGlobal('fetch', fetcher); const port = createHttpLibraryReadPort();
  await expect(port.readPracticePage(requested,context)).resolves.toEqual(expected);
  await expect(port.readPairPage(key,{pageIndex:9,pageSize:6},context)).resolves.toEqual(pairs);
  await expect(port.readPracticePage(requested,context)).rejects.toMatchObject({code:'contract'});
  await expect(port.readPracticePage(requested,context)).rejects.toMatchObject({code:'contract'});
  await expect(port.readPairPage(key,{pageIndex:9,pageSize:6},context)).rejects.toMatchObject({code:'contract'});
 });

});
