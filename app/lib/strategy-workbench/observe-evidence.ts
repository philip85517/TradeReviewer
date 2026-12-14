import type { CombinationSnapshot } from './domain';
// Frozen, date-specific synthetic observation for the original mock-1 EMA sample.
// It is not applicable to a different data version or edited package parameters.
export function frozenRuleEvidence(dataVersion:string, combination:CombinationSnapshot, day:string):string|null {
  const packages=combination.strategy.packages;
  if(dataVersion!=='mock-1'||combination.strategy.id!=='strategy-ema'||combination.strategy.version!=='1.4'||day!=='2024-06-19'||!packages.some(p=>p.id==='screen-quality'&&p.version==='2.0'&&p.parameters==='市值 > ¥200亿；日成交额 > ¥2000万')||!packages.some(p=>p.id==='entry-ema'&&p.version==='1.3'&&p.parameters==='EMA20 ±2%')) return null;
  return '2024-06-19 示例证券：市值 ¥2,140 亿（阈值大于 ¥200 亿）；日成交额 ¥4,280 万（阈值大于 ¥2,000 万）；前周 EMA20 ¥113.12，本周 EMA20 ¥113.79；收盘 ¥114.50，较 EMA20 高 0.62%，处于 ±2% 范围。数据截至当日收盘。';
}
