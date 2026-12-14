import { expect, it } from 'vitest';
import { seenSourceLabel } from './seen-source-display';
const experiment = {id:'current',name:'我的实验',combinations:[{id:'a',strategy:{name:'策略甲',version:'1.2'}}]};
it('renders known actions without exposing internal identity', () => {
  expect(seenSourceLabel({action:'advance',experimentId:'current',sourceId:'current',through:'2024-06-17'}, experiment)).toBe('逐日观察 · 我的实验 · 截至 2024-06-17');
  expect(seenSourceLabel({action:'reveal',experimentId:'old',sourceId:'old',through:'2024-06-21'}, experiment)).toBe('指定展开 · 历史实验（名称未保留） · 截至 2024-06-21');
  expect(seenSourceLabel({action:'result',experimentId:'current',sourceId:'current',through:'2024-06-21'}, experiment)).toContain('阶段结果');
  expect(seenSourceLabel({action:'compare',experimentId:'current',sourceId:'2024-06-21:a,missing',through:'2024-06-21'}, experiment)).toContain('策略甲 v1.2、未知组合');
});
it('does not invent historical comparison names or expose malformed legacy IDs', () => {
  expect(seenSourceLabel({action:'compare',experimentId:'old',sourceId:'opaque-id',through:'2024-06-21'}, experiment)).toBe('组合比较 · 历史实验（名称未保留） · 组合名称无法确认 · 截至 2024-06-21');
});

it('resolves a legacy comparison using its frozen original experiment', () => {
  const old = {id:'old',name:'原研究',combinations:[{id:'x',strategy:{name:'原策略',version:'1.4'}}]};
  const source = {action:'compare' as const,experimentId:'old',sourceId:'2024-06-21:x',through:'2024-06-21'};
  expect(seenSourceLabel(source, experiment, [old])).toBe('组合比较 · 原研究 · 原策略 v1.4 · 截至 2024-06-21');
});

it('retains frozen names when inherited again and does not invent missing origins', async () => {
  const { freezeSeenSources } = await import('./seen-source-display');
  const old = {id:'old',name:'原研究',combinations:[{id:'x',strategy:{name:'原策略',version:'1.4'}}]};
  const source = {action:'compare' as const,experimentId:'old',sourceId:'2024-06-21:x',through:'2024-06-21'};
  const frozen = freezeSeenSources([source], [old]);
  const changed = {...old,name:'新名称',combinations:[{id:'x',strategy:{name:'新策略',version:'2.0'}}]};
  expect(seenSourceLabel(freezeSeenSources(frozen, [changed])[0], experiment)).toBe('组合比较 · 原研究 · 原策略 v1.4 · 截至 2024-06-21');
  expect(seenSourceLabel(freezeSeenSources([source], [])[0], experiment)).toBe('组合比较 · 历史实验（名称未保留） · 组合名称无法确认 · 截至 2024-06-21');
  expect(frozen[0].through).toBe(source.through);
});

it('resolves no-common selected identities without exposing missing ids', () => {
  const old = {id:'old',name:'原研究',combinations:[{id:'x',strategy:{name:'原策略',version:'1.4'}}]};
  const source = {action:'compare' as const, experimentId:'old',sourceId:'opaque',through:'2024-06-21', comparisonRange:{kind:'no-common' as const,inspectionThrough:'2024-06-21',commonResult:null,selectedIds:['x','private-id'],ranges:[]}};
  expect(seenSourceLabel(source, experiment, [old])).toBe('组合比较 · 原研究 · 原策略 v1.4、历史组合 · 无共同区间 · 检查至 2024-06-21');
});
