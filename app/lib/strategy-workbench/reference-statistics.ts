import type { Catalog, ManagedPackage } from './catalog';
export function createReferenceStatistics(db: Catalog) {
  const latest = [...new Map([...db.strategies].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.version.localeCompare(a.version, undefined, { numeric: true })).map(s => [s.id, s] as const).reverse()).values()];
  const latestSet = new Set(latest);
  const cache = new Map<string, {latest: number | string; current: number | string; historical: number | string; experiments: number | string}>();
  return (pkg: ManagedPackage) => {
    const key = JSON.stringify([pkg.kind, pkg.id, pkg.version]); const cached = cache.get(key); if (cached) return cached;
    const matches = (p: {id:string; kind:string}) => p.id === pkg.id && p.kind === pkg.kind;
    const unknownStrategies = db.referenceCoverage?.strategies === 'unknown';
    const result = {
      latest: unknownStrategies ? '—' : latest.filter(s => s.packages.some(matches)).length,
      current: unknownStrategies ? '—' : latest.filter(s => s.packages.some(p => matches(p) && p.version === pkg.version)).length,
      historical: unknownStrategies ? '—' : db.strategies.filter(s => !latestSet.has(s) && s.packages.some(matches)).length,
      experiments: db.referenceCoverage?.experiments === 'unknown' ? '—' : db.experiments.filter(e => e.combinations.some(c => c.strategy.packages.some(matches))).length,
    };
    cache.set(key, result); return result;
  };
}
