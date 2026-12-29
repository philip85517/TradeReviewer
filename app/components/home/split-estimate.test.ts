import { describe, expect, it } from 'vitest';
import { missingDetailText, missingReasonLabels } from './missing-reasons';

describe('split estimation evidence', () => {
  it('excludes estimates from missing inputs while retaining real gaps', () => {
    expect(missingReasonLabels(['拆股推算：SNDK 已公告 1 拆 8', '行情缺失'])).toEqual(['收盘报价']);
    expect(missingReasonLabels(['拆股后的持仓数量与成本缺失'])).toEqual(['拆股后的持仓数量与成本']);
  });

  it('reports quote coverage separately from manual history or trade checks', () => {
    expect(missingDetailText([
      { reasons: ['已完成交易日行情缺失', '累计历史起点尚未获得完整性证明'] },
      { reasons: ['成交回合尚未完成配对'] },
    ], 2)).toBe('仍缺收盘报价 1 项。历史、成交依据需核对');
  });

  it('counts only confirmed quote gaps in a truncated list', () => {
    expect(missingDetailText([{ reasons: ['已完成交易日行情缺失'] }], 5)).toBe('5 项待核，已知 1 项缺收盘报价');
  });
});
