import { expect, it } from 'vitest';
import { compactAmount, isRunComplete, packageKey } from './observe-display';
it('distinguishes the same package id across combinations and versions', () => {
  expect(packageKey('a','p','1')).not.toBe(packageKey('b','p','1'));
  expect(packageKey('a','p','1')).not.toBe(packageKey('a','p','2'));
});
it('requires all combinations to be valid and complete', () => {
  expect(isRunComplete('2','2',[{valid:false,executionThrough:'1',valuationThrough:'1'}])).toBe(false);
  expect(isRunComplete('2','2',[{valid:true,executionThrough:'2',valuationThrough:'2'}])).toBe(true);
});
it('compacts large amounts without losing the full accessible value', () => {
  expect(compactAmount(123456789)).toBe('1.23亿');
  expect(compactAmount(12000)).toBe('1.2万');
});
