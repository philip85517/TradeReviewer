import { expect, it } from 'vitest';
import { createCatalog } from './catalog';
import { createReferenceStatistics } from './reference-statistics';
const serial = <T>(f: () => Promise<T>) => f();
const key = 'tradereview.strategy-workbench.v12.catalog';
function memory() { const data = new Map<string,string>(); return { getItem: (k:string) => data.get(k) ?? null, setItem: (k:string,v:string) => { data.set(k,v); } }; }
it('distinguishes complete zero and independently unknown sources', async () => {
  const db = await createCatalog(memory(), serial).read(); const pkg = db.packages[0];
  db.strategies = []; db.experiments = [];
  expect(createReferenceStatistics(db)(pkg)).toEqual({latest:0,current:0,historical:0,experiments:0});
  db.referenceCoverage = { strategies:'unknown', experiments:'complete' };
  expect(createReferenceStatistics(db)(pkg)).toEqual({latest:'—',current:'—',historical:'—',experiments:0});
  db.referenceCoverage = { strategies:'complete', experiments:'unknown' };
  expect(createReferenceStatistics(db)(pkg)).toEqual({latest:0,current:0,historical:0,experiments:'—'});
  db.referenceCoverage = { strategies:'complete', experiments:'complete' };
  expect(createReferenceStatistics(db)(pkg)).toEqual({latest:0,current:0,historical:0,experiments:0});
});
it('rejects malformed coverage and every write including idempotent confirmation without mutation', async () => {
  const storage = memory(); const repo = createCatalog(storage, serial); const db = await repo.read();
  for (const bad of [{strategies:'complete'}, {strategies:'complete',experiments:'bad'}, null, {strategies:'complete',experiments:'complete',extra:true}]) {
    storage.setItem(key, JSON.stringify({...db,referenceCoverage:bad}));
    await expect(repo.read()).rejects.toThrow();
  }
  const draft = {id:'done', submissionKey:'done', createdExperimentId:'created'};
  storage.setItem(key, JSON.stringify({...db,drafts:[draft],referenceCoverage:{strategies:'unknown',experiments:'complete'}}));
  const before = storage.getItem(key); const p = db.packages[0];
  for (const operation of [() => repo.saveDraft(draft as never, db.revision), () => repo.archive(p.id,true,db.revision), () => repo.manage(p.id,{pinned:true,note:'',tags:[]},db.revision), () => repo.reorder(p.kind,[],db.revision), () => repo.saveStrategy(db.strategies[0],db.revision), () => repo.confirm('done',db.revision)]) await expect(operation()).rejects.toThrow('部分引用统计暂不可用');
  expect(storage.getItem(key)).toBe(before);
});
it('counts 1000 latest strategy identities and one experiment with two combinations', async () => {
 const db = await createCatalog(memory(), serial).read(); const pkg = db.packages[0]; const source = db.strategies[0];
 db.strategies = Array.from({length:1000},(_,i) => ({...structuredClone(source),id:`s${i}`,packages:source.packages.map(p => p.id === pkg.id && i === 999 ? {...p,version:'1.9'} : p)}));
 db.strategies.push({...structuredClone(source),id:'s0',version:'1.0',publishedAt:'2000-01-01'});
 db.experiments = [{id:'e',combinations:[{strategy:db.strategies[0]},{strategy:db.strategies[999]}]} as never];
 const stats = createReferenceStatistics(db);
 expect(stats(pkg)).toEqual({latest:1000,current:999,historical:1,experiments:1});
 expect(stats(db.packages.find(p => p.id === 'screen-lowvol')!)).toEqual({latest:0,current:0,historical:0,experiments:0});
});
