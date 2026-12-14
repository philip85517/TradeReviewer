import { createCatalog } from './catalog';

const KEY = 'tradereview.strategy-workbench.v12.catalog';
type Snapshot = { version: number; values: Record<string, string> };
type Method = Exclude<keyof ReturnType<typeof createCatalog>, 'read'>;

export function createHttpCatalog(endpoint: string, options?: { fetch?: typeof globalThis.fetch }): ReturnType<typeof createCatalog> {
  let url: URL;
  try { url = new URL(endpoint); } catch { throw new Error('服务地址无效'); }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || (!url.port || Number(url.port) === 0) || url.username || url.password || url.pathname !== '/' || url.search || url.hash || !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(endpoint)) throw new Error('服务地址无效');
  const request = options?.fetch ?? globalThis.fetch;
  const snapshotUrl = `${url.origin}/snapshot`;
  let tail: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => { const result = tail.then(fn, fn); tail = result.catch(() => {}); return result; };
  let pending: { body: string; signature: string; uncertain: boolean } | undefined;
  function validate(value: unknown): Snapshot {
    if (!value || typeof value !== 'object') throw new Error('数据格式无效');
    const s = value as Snapshot;
    if (!Number.isSafeInteger(s.version) || s.version < 0 || !s.values || typeof s.values !== 'object' || Array.isArray(s.values) || Object.keys(s.values).some(k => k !== KEY || typeof s.values[k] !== 'string')) throw new Error('数据格式无效');
    if (!(KEY in s.values) && s.version !== 0) throw new Error('数据格式无效');
    if (KEY in s.values) {
      try {
        const d = JSON.parse(s.values[KEY]);
        type Obj = Record<string, unknown>;
        const obj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
        const strings = (v: unknown, keys: string[]) => obj(v) && keys.every(k => typeof v[k] === 'string');
        const stringArray = (v: unknown) => Array.isArray(v) && v.every(x => typeof x === 'string');
        const optional = (v: unknown, check: (x: any) => boolean) => v === undefined || check(v);
        const str = (v: unknown) => typeof v === 'string';
        const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
        const share = (v: unknown) => v === 'whole' || v === 'fractional';
        const kind = (v: unknown) => v === 'screen' || v === 'entry' || v === 'exit';
        const bias = (p: unknown) => strings(p, ['packageName', 'capability', 'start', 'end', 'historical', 'universe', 'trading']) && obj(p) && stringArray(p.remaining) && stringArray(p.missing);
        const seen = (p: unknown) => obj(p) && strings(p, ['experimentId', 'sourceId', 'through']) && ['advance', 'reveal', 'result', 'compare'].includes(p.action as string) && optional(p.comparisonRange, r => obj(r) && r.kind === 'no-common' && str(r.inspectionThrough) && r.commonResult === null && stringArray(r.selectedIds) && Array.isArray(r.ranges) && r.ranges.every((x: unknown) => obj(x) && str(x.id) && stringArray(x.days))) && optional(p.origin, o => obj(o) && str(o.name) && Array.isArray(o.combinations) && o.combinations.every((c: unknown) => strings(c, ['id', 'name', 'version'])));
        const pkg = (p: unknown) => obj(p) && strings(p, ['id', 'name', 'kind', 'version', 'preset', 'parameters', 'source', 'execution']) && kind(p.kind) && ['interfaceInput', 'interfaceOutput', 'warmup', 'marketScope', 'executionSemantics'].every(k => optional(p[k], str)) && optional(p.dataRequirements, stringArray);
        const strategy = (p: unknown) => obj(p) && strings(p, ['id', 'name', 'version', 'publishedAt']) && typeof p.executable === 'boolean' && Array.isArray(p.packages) && p.packages.every(pkg) && optional(p.sourceStrategyId, str) && optional(p.sourceStrategyVersion, str) && optional(p.previewReason, str) && optional(p.partialData, x => typeof x === 'boolean') && optional(p.previewStatus, x => ['ready', 'empty', 'missing-data', 'failed'].includes(x)) && optional(p.configuration, c => strings(c, ['ranking', 'allocation', 'rebalance', 'priority', 'execution', 'feeSource']) && Object.values(c).every(str));
        const draft = (p: unknown) => obj(p) && strings(p, ['id', 'submissionKey', 'name', 'date', 'time', 'timezone', 'market', 'universe', 'duration']) && finite(p.step) && typeof p.partial === 'boolean' && stringArray(p.selected) && obj(p.funds) && Object.values(p.funds).every(f => obj(f) && strings(f, ['capital', 'currency', 'feePercent', 'slippagePercent']) && share(f.shareRule)) && optional(p.acceptedCoverage, c => obj(c) && Object.values(c).every(stringArray)) && optional(p.sourceCoverageBias, x => Array.isArray(x) && x.every(bias)) && optional(p.seenSources, x => Array.isArray(x) && x.every(seen)) && ['createdExperimentId', 'sourceExperimentId'].every(k => optional(p[k], str)) && optional(p.sourceCombinationIds, stringArray);
        const experiment = (p: unknown) => obj(p) && strings(p, ['id', 'submissionKey', 'name', 't0', 'time', 'timezone', 'market', 'universe', 'nominalEnd', 'actualEnd', 'dataVersion']) && optional(p.duration, str) && optional(p.partial, x => typeof x === 'boolean') && optional(p.coverage, x => strings(x, ['warmup', 'decisionCutoff', 'limitation'])) && optional(p.sourceExperimentId, str) && optional(p.sourceCombinationIds, stringArray) && optional(p.sourceCoverageBias, x => Array.isArray(x) && x.every(bias)) && Array.isArray(p.seenSources) && p.seenSources.every(seen) && Array.isArray(p.combinations) && p.combinations.every((c: unknown) => obj(c) && strings(c, ['id', 'currency']) && share(c.shareRule) && finite(c.capital) && finite(c.feePercent) && finite(c.slippagePercent) && strategy(c.strategy) && optional(c.coverageBias, bias));
        const managed = (p: unknown) => obj(p) && pkg(p) && strings(p, ['description', 'note', 'publishedAt', 'firstDevelopedAt']) && stringArray(p.tags) && typeof p.pinned === 'boolean' && typeof p.archived === 'boolean' && finite(p.order) && (p.importedAt === null || str(p.importedAt));
        if (!obj(d) || !optional(d.referenceCoverage, c => obj(c) && Object.keys(c).length === 2 && ['complete', 'unknown'].includes(c.strategies as string) && ['complete', 'unknown'].includes(c.experiments as string)) || !Number.isSafeInteger(d.revision) || (d.revision as number) < 0 || !optional(d.manualOrderKinds, x => Array.isArray(x) && x.every(kind)) || !Array.isArray(d.packages) || !d.packages.every(managed) || !Array.isArray(d.strategies) || !d.strategies.every(strategy) || !Array.isArray(d.drafts) || !d.drafts.every(draft) || !Array.isArray(d.experiments) || !d.experiments.every(experiment)) throw new Error();
      } catch { throw new Error('数据格式无效'); }
    }
    return s;
  }
  async function get(): Promise<Snapshot> {
    try { const response = await request(snapshotUrl); if (!response.ok) throw new Error(); return validate(await response.json()); } catch { throw new Error('读取失败，请稍后重试'); }
  }
  function repository(s: Snapshot) {
    let raw = s.values[KEY] ?? null;
    let wrote = false;
    const catalog = createCatalog({ getItem: () => raw, setItem: (_key, value) => { raw = value; wrote = true; } }, async fn => fn());
    return { catalog, changes: () => wrote ? { [KEY]: raw! } : undefined };
  }
  async function settle(): Promise<Snapshot> {
    const current = pending!;
    for (let attempt = 0; attempt < 2; attempt++) {
      let response: Response;
      try { response = await request(snapshotUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: current.body }); } catch { current.uncertain = true; continue; }
      if (response.status === 409) { pending = undefined; throw new Error('版本冲突，请重新读取'); }
      if (response.status === 503) { if (current.uncertain) throw new Error('保存结果暂时无法确认，请重试'); pending = undefined; throw new Error('保存失败，请稍后重试'); }
      if (!response.ok) { current.uncertain = true; continue; }
      try { const result = validate(await response.json()); const sent = JSON.parse(current.body); if (result.version !== sent.expectedVersion + 1 || result.values[KEY] !== sent.changes[KEY]) throw new Error(); pending = undefined; return result; } catch { current.uncertain = true; }
    }
    throw new Error('保存结果暂时无法确认，请重试');
  }
  const api = { read: () => serial(async () => repository(await get()).catalog.read()) } as ReturnType<typeof createCatalog>;
  for (const action of ['saveDraft', 'archive', 'manage', 'reorder', 'saveStrategy', 'confirm'] as Method[]) {
    // Each public method retains the domain interface; arguments are forwarded unchanged.
    (api as unknown as Record<string, unknown>)[action] = (...args: unknown[]) => serial(async () => {
      const signature = JSON.stringify([action, args]);
      if (pending) {
        const same = pending.signature === signature;
        const settled = await settle();
        if (same) return repository(settled).catalog.read();
      }
      const snapshot = await get();
      const repo = repository(snapshot);
      const method = repo.catalog[action] as (...args: never[]) => Promise<unknown>;
      const result = await method(...args as never[]);
      const changes = repo.changes();
      if (!changes) return result;
      pending = { signature, uncertain: false, body: JSON.stringify({ expectedVersion: snapshot.version, operationId: crypto.randomUUID(), action, changes }) };
      return repository(await settle()).catalog.read();
    });
  }
  return api;
}
