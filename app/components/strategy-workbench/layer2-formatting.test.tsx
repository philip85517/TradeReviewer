import { describe, expect, it } from 'vitest';
import { displayEvent } from '../../lib/strategy-workbench/presentation';
import type { ResultEvent } from '../../lib/strategy-workbench/domain';

const event: ResultEvent = { id:'e', combinationId:'c', day:'2024-01-01', type:'trade', description:'原始文本', side:'buy', quantity:100, tradeDisplay:{assetName:'标的', price:12345.6, fee:0} };
describe('structured trade display', () => {
  it('groups amounts and uses the selected currency including zero', () => {
    expect(displayEvent(event, 'USD')).toBe('标的 买入 100 股，价格 12,345.60 USD，费用 0.00 USD。');
    expect(displayEvent(event, 'CNY')).toContain('12,345.60 CNY');
  });
  it('states an unknown currency and leaves arbitrary descriptions untouched', () => {
    expect(displayEvent(event)).toContain('12,345.60 币种未知');
    expect(displayEvent({...event, tradeDisplay:undefined}, 'USD')).toBe('原始文本');
  });
});
