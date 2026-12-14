import { expect, it } from 'vitest';
import { comparisonSource } from './provenance';
it('restores older comparison state without a selectedIds field', () => {
  expect(comparisonSource('2024-06-21',undefined,['one','two'])).toBe('2024-06-21:one,two');
});
