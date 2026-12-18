import { describe, expect, it } from 'vitest';
import { summarizePracticeAmounts } from './practice-amounts';

const known = <T>(value: T) => ({ state: 'known' as const, value });

describe('practice amount aggregation', () => {
 it('reports unknown net in the complete-scope aggregate helper', () => {
  const result=summarizePracticeAmounts([{net_amount:'5',net_currency:'CNY'},{net_amount:null,net_currency:null}]);
  expect(result.calculableCount).toBe(1); expect(result.unknownCount).toBe(1); expect(result.scopeNet.state).toBe('unknown'); expect(result.scopeWinRate).toEqual(known('1'));
 });
 it('counts known zero in win denominator without inventing FX in aggregate helper', () => {
  const result=summarizePracticeAmounts([{net_amount:'0',net_currency:'CNY'},{net_amount:'2',net_currency:'USD'}]);
  expect(result.calculableCount).toBe(2); expect(result.unknownCount).toBe(0); expect(result.scopeWinRate).toEqual(known('0.5')); expect(result.scopeNet).toMatchObject({state:'unknown',reasonCode:'missing-fx'});
 });
});
