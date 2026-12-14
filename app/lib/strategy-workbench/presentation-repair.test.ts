import { describe, it, expect } from 'vitest';
import { sampleLabel, eventLabel } from './presentation';
describe('sample presentation', () => {
  it('maps only known sample text and preserves numeric details and custom text', () => {
    expect(eventLabel('合成示例买入 12.50 股，价格 3.20，费用 0.04；不代表真实撮合。')).toBe('买入 12.50 股，价格 3.20，费用 0.04。');
    expect(eventLabel('用户自定义成交')).toBe('用户自定义成交');
    expect(sampleLabel('示例不计算真实策略、平仓损益与基准')).toBe('平仓损益与基准未提供');
    expect(sampleLabel('合成预热样本，不代表真实行情')).toBe('预热使用示例数据');
    expect(sampleLabel('仅日线；盘中顺序未知，数据缺口须阻断')).toBe('仅提供日线数据，无法判断盘中价格顺序；数据缺失时无法运行。');
    expect(sampleLabel('用户自定义限制')).toBe('用户自定义限制');
    expect(sampleLabel('用户自定义预热说明')).toBe('用户自定义预热说明');
    expect(sampleLabel('用户自定义原因')).toBe('用户自定义原因');
  });
});

it('labels known interface types and preserves unknown and missing distinctions', async () => {
  const { interfaceLabel } = await import('./presentation');
  expect(['universe', 'candidates', 'intent', 'orders'].map(interfaceLabel)).toEqual(['证券范围', '候选标的', '买入意向', '交易指令']);
  expect(interfaceLabel(undefined)).toBe('未提供');
  expect(interfaceLabel('custom')).toBe('未知类型（custom）');
});
