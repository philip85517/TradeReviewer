import { describe, expect, it } from 'vitest';
import { detailAmount, detailPercent } from './metric-format';
describe('metric detail formatting', () => {
  it('formats amounts without shortening and handles missing values', () => {
    expect(detailAmount(1234567890123.456, 'CNY')).toBe('1,234,567,890,123.46 CNY');
    expect(detailAmount(-12, 'USD')).toBe('-12.00 USD');
    expect(detailAmount(null, 'CNY')).toBe('—');
  });
  it('preserves the sign of tiny nonzero percentages', () => {
    expect(detailPercent(12.3456)).toBe('12.35%');
    expect(detailPercent(0)).toBe('0%');
    expect(detailPercent(0.0001)).toBe('<0.01%');
    expect(detailPercent(-0.0001)).toBe('-<0.01%');
    expect(detailPercent(null)).toBe('—');
  });
});
