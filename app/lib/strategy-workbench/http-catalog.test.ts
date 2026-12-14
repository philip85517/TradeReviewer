import { describe, expect, it } from 'vitest';
import { createHttpCatalog } from './http-catalog';

const endpoint = 'http://127.0.0.1:3333';
function server() {
  let version = 0;
  let values: Record<string, string> = {};
  let posts = 0;
  const receipts = new Map<string, string>();
  let losses = 0; let rejects = 0; let malformed = 0;
  const fetch = async (_url: string | URL | Request, init?: RequestInit) => {
    if (!init?.method) return Response.json({ version, values });
    posts++;
    const body = JSON.parse(String(init.body));
    if (rejects > 0) { rejects--; return new Response('', { status: 503 }); }
    if (losses > 0 && receipts.has(body.operationId)) { losses--; throw new Error('lost'); }
    if (receipts.has(body.operationId)) return new Response(receipts.get(body.operationId));
    if (body.expectedVersion !== version) return new Response('', { status: 409 });
    values = body.changes; version++;
    const receipt = JSON.stringify({ version, values }); receipts.set(body.operationId, receipt);
    if (losses > 0) { losses--; throw new Error('lost'); }
    if (malformed > 0) { malformed--; return new Response('{}'); }
    return new Response(receipt);
  };
  return { fetch: fetch as typeof globalThis.fetch, get posts() { return posts; }, lose(n = 1) { losses = n; }, reject() { rejects = 1; }, corrupt() { malformed = 1; }, get version() { return version; } };
}
describe('HTTP catalog', () => {
  it('persists domain changes and detects stale independent writers', async () => {
    const s = server(); const a = createHttpCatalog(endpoint, s); const b = createHttpCatalog(endpoint, s);
    const initial = await a.read(); await b.read();
    await a.manage(initial.packages[0].id, { pinned: true, note: 'note', tags: ['tag'] }, initial.revision);
    await expect(b.manage(initial.packages[0].id, { pinned: false, note: '', tags: [] }, initial.revision)).rejects.toThrow('版本冲突');
    expect((await b.read()).packages[0].note).toBe('note');
  });
  it('replays a lost committed response without another version', async () => {
    const s = server(); const a = createHttpCatalog(endpoint, s); const initial = await a.read(); s.lose();
    const result = await a.manage(initial.packages[0].id, { pinned: true, note: 'kept', tags: [] }, initial.revision);
    expect(result.packages[0].note).toBe('kept'); expect(s.version).toBe(1); expect(s.posts).toBe(2);
  });
  it('does not seed after failed reads and rejects unsafe endpoints', async () => {
    const a = createHttpCatalog(endpoint, { fetch: async () => new Response('', { status: 500 }) });
    await expect(a.read()).rejects.toThrow('读取失败');
    expect(() => createHttpCatalog('http://localhost:3333')).toThrow('服务地址无效');
  });
});

it('rejects a corrupted domain snapshot rather than returning incomplete data', async () => {
  const key = 'tradereview.strategy-workbench.v12.catalog';
  const fetch = async () => Response.json({ version: 1, values: { [key]: JSON.stringify({ revision: 1, packages: [{}], strategies: [], drafts: [], experiments: [] }) } });
  await expect(createHttpCatalog(endpoint, { fetch }).read()).rejects.toThrow();
});

async function setup() {
  const s = server(); const a = createHttpCatalog(endpoint, s); const initial = await a.read();
  const key = `${initial.strategies[0].id}@${initial.strategies[0].version}`;
  const draft = { id: 'draft', submissionKey: 'submit', name: '测试', step: 4, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [key], funds: { [key]: { capital: '120000', currency: 'CNY', feePercent: '0.03', slippagePercent: '0.1', shareRule: 'whole' as const } }, partial: true };
  const saved = await a.saveDraft(draft, initial.revision);
  return { s, a, saved, draft };
}
it('saves and confirms all inputs; repeat confirmation is a no-op', async () => {
  const { s, a, saved, draft } = await setup();
  const confirmed = await a.confirm(draft.id, saved.revision);
  const e = confirmed.experiments[0];
  expect(Number.isFinite(Date.parse(saved.drafts[0].updatedAt!))).toBe(true);
  expect(Number.isFinite(Date.parse(e.updatedAt!))).toBe(true);
  expect((await a.read()).experiments[0].updatedAt).toBe(e.updatedAt);
  expect(e.submissionKey).toBe(draft.submissionKey);
  expect(e.combinations[0]).toMatchObject({ capital: 120000, currency: 'CNY', feePercent: 0.03, slippagePercent: 0.1, shareRule: 'whole', strategy: { version: '1.4' } });
  expect(confirmed.drafts[0]).toMatchObject(draft);
  const posts = s.posts; expect(await a.confirm(draft.id, saved.revision)).toEqual(confirmed); expect(s.posts).toBe(posts);
});
it('does not post invalid domain commands', async () => {
  const { s, a, saved } = await setup(); const posts = s.posts;
  await expect(a.confirm('missing', saved.revision)).rejects.toThrow(); expect(s.posts).toBe(posts);
});
it('retries a rejected command only on user request', async () => {
  const { s, a, saved, draft } = await setup(); s.reject();
  await expect(a.confirm(draft.id, saved.revision)).rejects.toThrow('保存失败，请稍后重试');
  expect((await a.read()).drafts[0]).toMatchObject(draft); expect(s.version).toBe(1);
  expect((await a.confirm(draft.id, saved.revision)).experiments).toHaveLength(1); expect(s.version).toBe(2);
});
it('settles repeated response loss using the same operation and preserves experiment identity', async () => {
  const { s, a, saved, draft } = await setup(); s.lose(2);
  await expect(a.confirm(draft.id, saved.revision)).rejects.toThrow();
  const canonical = await a.read(); const result = await a.confirm(draft.id, saved.revision);
  expect(result.experiments).toEqual(canonical.experiments); expect(result.experiments).toHaveLength(1); expect(s.version).toBe(2);
});
it('settles pending before a different command and enforces its original revision', async () => {
  const { s, a, saved, draft } = await setup(); s.lose(2);
  await expect(a.confirm(draft.id, saved.revision)).rejects.toThrow();
  await expect(a.saveDraft({ ...draft, name: 'new' }, saved.revision)).rejects.toThrow('版本冲突');
  expect((await a.read()).experiments).toHaveLength(1); expect(s.version).toBe(2);
});
it('returns original receipt on retry and current canonical data on a fresh read', async () => {
  const { s, a, saved, draft } = await setup(); s.lose(2);
  await expect(a.confirm(draft.id, saved.revision)).rejects.toThrow();
  const b = createHttpCatalog(endpoint, s); const current = await b.read();
  await b.manage(current.packages[0].id, { pinned: true, note: 'later', tags: [] }, current.revision);
  const receipt = await a.confirm(draft.id, saved.revision); expect(receipt.packages[0].note).not.toBe('later');
  expect((await a.read()).packages[0].note).toBe('later');
});
it('treats malformed committed receipt as uncertain and replays it', async () => {
  const { s, a, saved, draft } = await setup(); s.corrupt();
  const result = await a.confirm(draft.id, saved.revision);
  expect(result.experiments).toHaveLength(1); expect(s.version).toBe(2);
});
it('rejects malformed snapshots and unsafe origins', async () => {
  for (const payload of [{ version: -1, values: {} }, { version: 0, values: { unexpected: 'x' } }, { version: 0, values: { 'tradereview.strategy-workbench.v12.catalog': '{' } }]) {
    await expect(createHttpCatalog(endpoint, { fetch: async () => Response.json(payload) }).read()).rejects.toThrow();
  }
  for (const url of ['http://127.0.0.1', 'https://127.0.0.1:3333', 'http://user@127.0.0.1:3333', 'http://127.0.0.1:3333/path', 'http://127.0.0.1:3333/?x=1', 'http://127.0.0.1:3333/#x', 'http://127.0.0.1:0']) expect(() => createHttpCatalog(url)).toThrow();
});
it('handles an actual server CAS race and succeeds after explicit reload', async () => {
  const s = server(); const b = createHttpCatalog(endpoint, s); const first = await b.read(); let race = true;
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const response = await s.fetch(url, init);
    if (!init?.method && race) { race = false; await b.manage(first.packages[0].id, { pinned: true, note: 'other', tags: [] }, first.revision); }
    return response;
  };
  const a = createHttpCatalog(endpoint, { fetch });
  await expect(a.manage(first.packages[0].id, { pinned: false, note: 'mine', tags: [] }, first.revision)).rejects.toThrow('版本冲突');
  expect(s.posts).toBe(2);
  const reloaded = await a.read(); expect(reloaded.packages[0].note).toBe('other');
  expect((await a.manage(first.packages[0].id, { pinned: false, note: 'mine', tags: [] }, reloaded.revision)).packages[0].note).toBe('mine');
});
it('retains uncertain operation through a service failure guard before receipt lookup', async () => {
  const s = server(); let count = 0;
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (init?.method && ++count === 2) s.reject();
    return s.fetch(url, init);
  };
  const a = createHttpCatalog(endpoint, { fetch }); const initial = await a.read();
  const args: Parameters<typeof a.manage> = [initial.packages[0].id, { pinned: true, note: 'persisted', tags: [] }, initial.revision];
  s.lose(); await expect(a.manage(...args)).rejects.toThrow('保存结果暂时无法确认，请重试');
  const result = await a.manage(...args);
  expect(result.packages[0].note).toBe('persisted'); expect(s.version).toBe(1);
});
it('rejects corrupt nested configuration and experiment fields', async () => {
  const { s, a, saved, draft } = await setup(); await a.confirm(draft.id, saved.revision);
  const snapshot = await (await s.fetch(endpoint)).json() as { version: number; values: Record<string, string> }; const key = 'tradereview.strategy-workbench.v12.catalog';
  for (const mutate of [
    (d: any) => { d.strategies[0].configuration = { x: 1 }; },
    (d: any) => { d.experiments[0].coverage = { warmup: 1 }; },
    (d: any) => { d.experiments[0].duration = 42; },
    (d: any) => { d.experiments[0].partial = 'false'; },
    (d: any) => { d.experiments[0].combinations[0].shareRule = 'bad'; },
    (d: any) => { d.drafts[0].funds[Object.keys(d.drafts[0].funds)[0]].shareRule = 'bad'; },
    (d: any) => { d.packages[0].dataRequirements = [1]; },
    (d: any) => { d.experiments[0].seenSources = [{}]; },
  ]) {
    const broken = JSON.parse(snapshot.values[key]); mutate(broken);
    const fetch = async () => Response.json({ ...snapshot, values: { [key]: JSON.stringify(broken) } });
    await expect(createHttpCatalog(endpoint, { fetch }).read()).rejects.toThrow();
  }
});
it('settles the original operation after a 503 before a different command', async () => {
  const s = server(); let count = 0;
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (init?.method && ++count === 2) s.reject();
    return s.fetch(url, init);
  };
  const a = createHttpCatalog(endpoint, { fetch }); const initial = await a.read(); s.lose();
  await expect(a.manage(initial.packages[0].id, { pinned: true, note: 'first', tags: [] }, initial.revision)).rejects.toThrow();
  await expect(a.manage(initial.packages[0].id, { pinned: false, note: 'second', tags: [] }, initial.revision)).rejects.toThrow('版本冲突');
  expect((await a.read()).packages[0].note).toBe('first'); expect(s.version).toBe(1);
});
it('reads and writes legacy experiments missing optional fields', async () => {
  const { s, a, saved, draft } = await setup(); await a.confirm(draft.id, saved.revision);
  const snapshot = await (await s.fetch(endpoint)).json() as { version: number; values: Record<string, string> };
  const key = 'tradereview.strategy-workbench.v12.catalog';
  for (const fields of [['duration'], ['partial'], ['coverage'], ['duration', 'partial', 'coverage']]) {
    const data = JSON.parse(snapshot.values[key]); for (const field of fields) delete data.experiments[0][field];
    let current = { ...snapshot, values: { [key]: JSON.stringify(data) } };
    const fetch: typeof globalThis.fetch = async (_url, init) => {
      if (!init?.method) return Response.json(current);
      const body = JSON.parse(String(init.body)); current = { version: current.version + 1, values: body.changes }; return Response.json(current);
    };
    const legacy = createHttpCatalog(endpoint, { fetch }); const read = await legacy.read();
    expect(read.experiments).toHaveLength(1);
    const changed = await legacy.manage(read.packages[0].id, { pinned: true, note: 'legacy', tags: [] }, read.revision);
    expect(changed.packages[0].note).toBe('legacy'); expect(changed.experiments).toEqual(read.experiments);
  }
});
it('rejects malformed coverage and never posts an unknown snapshot', async () => {
  const { createCatalog } = await import('./catalog');
  const storage = {getItem: () => null, setItem: () => {}};
  const db = await createCatalog(storage, f => f()).read(); const key = 'tradereview.strategy-workbench.v12.catalog'; let posts = 0;
  let payload: unknown = {strategies:'unknown',experiments:'complete'};
  const fetch: typeof globalThis.fetch = async (_url, init) => { if (init?.method) posts++; return Response.json({version:1,values:{[key]:JSON.stringify({...db,referenceCoverage:payload})}}); };
  const repo = createHttpCatalog(endpoint,{fetch});
  expect((await repo.read()).referenceCoverage).toEqual(payload);
  await expect(repo.archive(db.packages[0].id,true,db.revision)).rejects.toThrow('部分引用统计暂不可用'); expect(posts).toBe(0);
  for (const bad of [null,{strategies:'complete'}, {strategies:'complete',experiments:'wrong'}, {strategies:'complete',experiments:'complete',extra:true}]) { payload=bad; await expect(repo.read()).rejects.toThrow('读取失败'); }
});
