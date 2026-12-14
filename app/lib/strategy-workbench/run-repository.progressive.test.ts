import { expect, it } from 'vitest';
import { createRunRepository } from './run-repository';
import { validateRevealedLedger, type ProgressiveLedgerSource } from './revealed-ledger';
import { dynamicJourney } from './progressive-ledger-test-fixtures';

async function journey() {
  const data = await dynamicJourney();
  return { ...data, t0: validateRevealedLedger(data.t0, data.experiment), first: validateRevealedLedger(data.first, data.experiment) };
}

it('persists the externally sourced T0 prefix in the run record', async () => {
  const { experiment, t0 } = await journey();
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  let reads = 0;
  const source: ProgressiveLedgerSource = { read: async () => { reads++; return t0; }, revealNext: async () => { throw new Error('unexpected'); } };
  const repo = createRunRepository(storage, experiment, async fn => fn(), { ledgerSource: source });
  const run = await repo.get();
  expect(reads).toBe(1);
  expect(run.progressive?.snapshot).toEqual(t0);
  expect(values.has(`tradereview.strategy-workbench.v12.run.${experiment.id}`)).toBe(true);
  expect(values.has(`tradereview.strategy-workbench.v12.input.${experiment.id}`)).toBe(false);
});

function sharedStorage() {
  const values = new Map<string, string>(); let writes = 0;
  return { values, storage: { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { writes++; values.set(k, v); } }, count: () => writes };
}
function lock() { let queue = Promise.resolve(); return <T>(f: () => Promise<T>) => { const next = queue.then(f); queue = next.then(() => {}, () => {}); return next; }; }
it('re-reads without writes, detaches snapshots, and merges a remote advance preserving view and result', async () => {
  const { experiment, t0, first } = await journey(); const s = sharedStorage(); const serial = lock(); let remote = t0;
  const source: ProgressiveLedgerSource = { read: async () => remote, revealNext: async () => { throw Error(); } };
  const repo = createRunRepository(s.storage, experiment, serial, { ledgerSource: source });
  const firstRun = await repo.get(); firstRun.progressive!.snapshot.marketThrough = 'bad';
  expect((await repo.get()).market).toBe(experiment.t0); expect(s.count()).toBe(1);
  remote = first; const next = await createRunRepository(s.storage, experiment, serial, { ledgerSource: source }).get();
  expect(next.market).toBe(first.marketThrough); expect(next.view).toBe(experiment.t0); expect(next.result).toBeNull();
  expect(next.combinations.every(c => c.executionThrough === first.marketThrough && c.valuationThrough === first.marketThrough)).toBe(true);
  expect(next.seenSources.some(x => x.action === 'advance' && x.through === first.marketThrough)).toBe(true);
  expect(s.count()).toBe(2); await repo.get(); expect(s.count()).toBe(2);
});
it('rejects a delayed older read without overwriting the newer prefix', async () => {
  const { experiment, t0, first } = await journey(); const s = sharedStorage(); const serial = lock();
  let resolve!: (v: typeof t0) => void; const delayed = new Promise<typeof t0>(r => { resolve = r; });
  const a: ProgressiveLedgerSource = { read: () => delayed, revealNext: async () => { throw Error(); } };
  const b: ProgressiveLedgerSource = { read: async () => first, revealNext: async () => { throw Error(); } };
  const slow = createRunRepository(s.storage, experiment, serial, { ledgerSource: a }).get();
  await createRunRepository(s.storage, experiment, serial, { ledgerSource: b }).get(); const saved = [...s.values];
  resolve(t0); await expect(slow).rejects.toThrow(); expect([...s.values]).toEqual(saved);
});
it('rejects legacy mixing, corruption, rollback, network errors and external operations without writes', async () => {
  const { experiment, t0, first } = await journey(); const s = sharedStorage(); const serial = lock(); let remote = first;
  const source: ProgressiveLedgerSource = { read: async () => remote, revealNext: async () => { throw Error(); } };
  const repo = createRunRepository(s.storage, experiment, serial, { ledgerSource: source });
  const run = await repo.get(); const saved = [...s.values];
  expect(repo.project(run).resultThrough).toBe(run.view); expect([...s.values]).toEqual(saved); expect(() => repo.failNextCombination(run.combinations[0].id)).toThrow();
  const publicStorage = sharedStorage(); for (const [key, value] of s.values) publicStorage.values.set(key, value);
  const publicRepo = createRunRepository(publicStorage.storage, experiment, serial, { ledgerSource: source });
  expect((await publicRepo.lookback(experiment.t0, run.revision)).view).toBe(experiment.t0);
  expect((await publicRepo.markSeen('compare','x',experiment.t0,run.revision)).seenSources.some(item => item.sourceId === 'x')).toBe(true);
  expect((await publicRepo.selectResult(experiment.t0,run.revision)).result).toBe(experiment.t0);
  await expect(repo.retryCombination(run.combinations[0].id,run.revision)).rejects.toThrow();
  await expect(createRunRepository(s.storage, experiment, serial).get()).rejects.toThrow();
  remote = t0; await expect(repo.get()).rejects.toThrow(); expect([...s.values]).toEqual(saved);
  const broken: ProgressiveLedgerSource = { read: async () => { throw Error('network'); }, revealNext: async () => { throw Error(); } };
  await expect(createRunRepository(s.storage, experiment, serial, { ledgerSource: broken }).get()).rejects.toThrow(); expect([...s.values]).toEqual(saved);
  const key = `tradereview.strategy-workbench.v12.run.${experiment.id}`; const original = s.values.get(key)!;
  for (const mutation of [(r: any) => { r.revision = -1; }, (r: any) => { r.progressive.pending = {}; }, (r: any) => { r.combinations[0].executionThrough = experiment.t0; }, (r: any) => { r.progressive.snapshot.datasetId = ''; }]) {
    const r = JSON.parse(original); mutation(r); s.values.set(key, JSON.stringify(r)); const corrupt = [...s.values]; await expect(repo.get()).rejects.toThrow(); expect([...s.values]).toEqual(corrupt);
  }
  s.values.set(key, JSON.stringify({ revision: 0 })); await expect(repo.get()).rejects.toThrow();
  s.values.delete(key); s.values.set(`tradereview.strategy-workbench.v12.input.${experiment.id}`, '{}'); await expect(repo.get()).rejects.toThrow();
});
it('preserves a saved result and rejects dataset changes and pending before any read', async () => {
  const { experiment, t0, first } = await journey(); const s = sharedStorage(); const serial = lock(); let remote = t0; let reads = 0;
  const source: ProgressiveLedgerSource = { read: async () => { reads++; return remote; }, revealNext: async () => { throw Error(); } };
  const repo = createRunRepository(s.storage, experiment, serial, { ledgerSource: source }); await repo.get();
  const key = `tradereview.strategy-workbench.v12.run.${experiment.id}`; const r = JSON.parse(s.values.get(key)!); r.result = experiment.t0; r.resultRevision = 1; r.revision = 1; s.values.set(key, JSON.stringify(r));
  remote = first; const next = await repo.get(); expect(next.result).toBe(experiment.t0); expect(next.view).toBe(experiment.t0);
  const saved = s.values.get(key)!; remote = { ...first, datasetId: 'switched' }; await expect(repo.get()).rejects.toThrow(); expect(s.values.get(key)).toBe(saved);
  const pending = JSON.parse(saved); pending.progressive.pending = { request: { expectedRevealRevision: 1, operationId: 'op', action: 'advance' }, baseView: experiment.t0, baseRevision: pending.revision }; s.values.set(key, JSON.stringify(pending));
  const before = reads; await expect(repo.get()).rejects.toThrow(); expect(reads).toBe(before); expect(s.values.get(key)).toBe(JSON.stringify(pending));
});
it('refuses a persisted local T0 run before reading an external source', async () => {
  const { experiment, t0 } = await journey(); const s = sharedStorage(); const serial = lock();
  const local = createRunRepository(s.storage, experiment, serial); const run = await local.get(); await local.lookback(experiment.t0, run.revision);
  const saved = [...s.values]; let reads = 0; const source: ProgressiveLedgerSource = { read: async () => { reads++; return t0; }, revealNext: async () => { throw Error(); } };
  await expect(createRunRepository(s.storage, experiment, serial, { ledgerSource: source }).get()).rejects.toThrow(); expect(reads).toBe(0); expect([...s.values]).toEqual(saved);
});

it('rejects same-experiment provenance before T0 without reading or rewriting, while preserving inherited provenance', async () => {
  const catalogStore = sharedStorage(); const serial = lock();
  const { createCatalog, strategyKey } = await import('./catalog');
  const { buildMockLedger, revealedLedger } = await import('../../../scripts/strategy-mock-ledger.mjs');
  const catalog = createCatalog(catalogStore.storage, serial); let state = await catalog.read();
  const selected = state.strategies.map(strategyKey);
  const funds = Object.fromEntries(selected.map(key => [key, { capital: '100000', currency: 'CNY', feePercent: '0.03', slippagePercent: '0.1', shareRule: 'whole' as const }]));
  state = await catalog.saveDraft({ id: 'later', submissionKey: 'later', name: 'later', step: 4, date: '2024-06-17', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected, funds, partial: false }, state.revision);
  const experiment = (await catalog.confirm('later', state.revision)).experiments[0];
  const full = buildMockLedger(experiment);
  const t0 = validateRevealedLedger({ datasetId: 'later-dataset', experimentId: experiment.id, dataVersion: experiment.dataVersion, revealRevision: 0, marketThrough: experiment.t0, ledger: revealedLedger(full, experiment, experiment.t0), reveals: [] }, experiment);
  const s = sharedStorage(); let reads = 0; const source: ProgressiveLedgerSource = { read: async () => { reads++; return t0; }, revealNext: async () => { throw Error(); } };
  const repo = createRunRepository(s.storage, experiment, serial, { ledgerSource: source }); await repo.get();
  const key = `tradereview.strategy-workbench.v12.run.${experiment.id}`; const original = s.values.get(key)!;
  const comparison = { kind: 'no-common', inspectionThrough: experiment.t0, commonResult: null, selectedIds: [experiment.combinations[0].id], ranges: [{ id: experiment.combinations[0].id, days: [experiment.t0] }] };
  const forms = [
    { action: 'result', experimentId: experiment.id, sourceId: 'result', through: '2024-06-14' },
    { action: 'compare', experimentId: experiment.id, sourceId: 'compare-inspection', through: experiment.t0, comparisonRange: { ...comparison, inspectionThrough: '2024-06-14' } },
    { action: 'compare', experimentId: experiment.id, sourceId: 'compare-range', through: experiment.t0, comparisonRange: { ...comparison, ranges: [{ id: experiment.combinations[0].id, days: ['2024-06-14'] }] } },
  ];
  const observations = [];
  for (const form of forms) {
    const r = JSON.parse(original); r.seenSources.push(form); const corrupt = JSON.stringify(r); s.values.set(key, corrupt); const before = reads; const writes = s.count();
    let rejected = false; try { await repo.get(); } catch { rejected = true; }
    observations.push({ rejected, noRead: reads === before, noWrite: s.count() === writes, unchanged: s.values.get(key) === corrupt });
  }
  expect(observations).toEqual(forms.map(() => ({ rejected: true, noRead: true, noWrite: true, unchanged: true })));
  const inherited = JSON.parse(original); inherited.seenSources.push({ action: 'compare', experimentId: 'prior', sourceId: 'prior', through: '2024-06-14', comparisonRange: { ...comparison, inspectionThrough: '2024-06-14', ranges: [{ id: 'prior-book', days: ['2024-06-14'] }] } }); s.values.set(key, JSON.stringify(inherited));
  expect((await repo.get()).seenSources).toEqual(inherited.seenSources);
});
it('projects only the viewed OHLC while preserving legacy close-only records and values', async () => {
 const {experiment,t0,first}=await journey(); const upgraded=structuredClone(first);
 for(const book of upgraded.ledger.books) for(const q of book.quotes) if(q.close!==null) Object.assign(q,{open:q.close*.99,high:q.close*1.02,low:q.close*.98});
 const s=sharedStorage(); let remote=t0;
 const source: ProgressiveLedgerSource={read:async()=>remote,revealNext:async()=>upgraded};
 const repo=createRunRepository(s.storage,experiment,lock(),{ledgerSource:source});
 const start=await repo.get(); const old=repo.project(start).combinations[0].assetSeries![0].bars[0]; expect(old.open).toBeUndefined();
 remote=upgraded; const latest=await repo.get(); const lookback=repo.project(latest,experiment.t0).combinations[0].assetSeries![0].bars;
 expect(lookback).toHaveLength(1); expect(lookback[0].value).toBe(old.value); expect(lookback[0].open).toBe(old.value!*.99);
 const now=repo.project(latest,upgraded.marketThrough).combinations[0].assetSeries![0].bars;
 expect(now).toHaveLength(2); expect(now[1].high).toBe(upgraded.ledger.books[0].quotes[1].high);
 expect((await createRunRepository(s.storage,experiment,lock(),{ledgerSource:source}).get()).progressive!.snapshot).toEqual(upgraded);
});
