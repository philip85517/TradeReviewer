import { expect, it } from 'vitest';
import { createCatalog, packageVersions, resolvePackage } from './catalog';
const serial = <T,>(fn: () => Promise<T>) => fn();
it('keeps per-strategy overrides separate from historical presets', async () => {
  const store = new Map<string,string>();
  const repo = createCatalog({getItem: k => store.get(k) ?? null, setItem: (k,v) => { store.set(k,v); }}, serial);
  const db = await repo.read(); const original = db.strategies[0].packages[0];
  db.packages[0] = {...db.packages[0], version: '9.0', parameters: 'new'};
  const override = {...original, parameters: 'override A', presetParameters: original.parameters};
  db.strategies.push({...db.strategies[0], id:'other', packages:[{...override, parameters:'override B'}, ...db.strategies[0].packages.slice(1)]});
  expect(packageVersions(db, original).map(p => p.version)).toEqual(['9.0', original.version]);
  expect(packageVersions(db, original)[1].parameters).toBe(original.parameters);
  expect(resolvePackage(db, override)?.parameters).toBe('override A');
  expect(resolvePackage(db, {...original, version:'0.0'})).toBeUndefined();
  expect(packageVersions(db, {...original, id:'unknown'})).toEqual([]);
});
it('rejects blank parameters on every save path', async () => {
  const store = new Map<string,string>(); const repo = createCatalog({getItem:k=>store.get(k) ?? null,setItem:(k,v)=>{store.set(k,v);}}, serial);
  const db = await repo.read(); const s = db.strategies[0];
  await expect(repo.saveStrategy({...s, id:'copy', packages:s.packages.map((p,i)=>i ? p : {...p, parameters:'  '})}, db.revision)).rejects.toThrow();
});
