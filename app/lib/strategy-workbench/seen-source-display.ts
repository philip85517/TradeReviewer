import type { SeenSource } from './domain';
type Experiment = { id: string; name: string; combinations: { id: string; strategy: { name: string; version: string } }[] };
export function freezeSeenSources(sources: SeenSource[], experiments: Experiment[]): SeenSource[] {
  return sources.map(source => {
    if (source.origin) return source;
    const origin = experiments.find(item => item.id === source.experimentId);
    return origin ? { ...source, origin: { name: origin.name, combinations: origin.combinations.map(c => ({ id: c.id, name: c.strategy.name, version: c.strategy.version })) } } : source;
  });
}
export function seenSourceLabel(source: SeenSource, experiment: Experiment, experiments: Experiment[] = []): string {
  source = freezeSeenSources([source], [experiment, ...experiments])[0];
  const actions: Record<SeenSource['action'], string> = { advance: '逐日观察', reveal: '指定展开', result: '阶段结果', compare: '组合比较' };
  const action = actions[source.action] ?? '历史记录';
  const current = source.experimentId === experiment.id;
  const origin = source.origin?.name ?? (current ? experiment.name : '历史实验（名称未保留）');
  const nameFor = (id: string) => { const c = source.origin?.combinations.find(item => item.id === id); return c ? `${c.name} v${c.version}` : undefined; };
  let detail = '';
  if (source.comparisonRange?.kind === 'no-common') {
    const names = source.comparisonRange.selectedIds.map(id => { return nameFor(id) ?? '历史组合'; });
    return `${action} · ${origin} · ${names.join('、')} · 无共同区间 · 检查至 ${source.comparisonRange.inspectionThrough}`;
  }
  if (source.action === 'compare') {
    const parts = source.origin && /^\d{4}-\d{2}-\d{2}:/.test(source.sourceId) ? source.sourceId.slice(11).split(',').filter(Boolean) : [];
    const names = parts.map(id => { return nameFor(id) ?? '未知组合'; });
    detail = ` · ${names.length ? names.join('、') : '组合名称无法确认'}`;
  }
  return `${action} · ${origin}${detail} · 截至 ${source.through}`;
}
