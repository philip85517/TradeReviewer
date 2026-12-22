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

it('converts only a mixed list, using the snapshot date and all matching rows', () => {
  const usd = { net_amount: '2.25', net_currency: 'USD' };
  const rows = [{ net_amount: '1.5', net_currency: 'CNY' }, usd, { net_amount: '-1', net_currency: 'HKD' }];
  const fx = { rates: { CNY: 1, USD: 7.2, HKD: 0.91 }, rateDate: '2026-12-18', cacheStatus: 'cached' as const };
  expect(summarizePracticeAmounts(rows, fx)).toMatchObject({
    scopeNet: known({ amount: '16.79', currency: 'CNY' }),
    scopeFx: { rateDate: fx.rateDate, cacheStatus: 'cached' },
  });
  expect(summarizePracticeAmounts([usd], fx).scopeNet).toEqual(known({ amount: '2.25', currency: 'USD' }));
  expect(summarizePracticeAmounts([...rows, { ...usd, net_currency: 'USDT' }], fx).scopeNet)
    .toMatchObject({ state: 'unknown', reasonCode: 'missing-fx' });
  expect(summarizePracticeAmounts([...rows, { net_amount: null, net_currency: null }], fx).scopeNet)
    .toMatchObject({ state: 'unknown', reasonCode: 'incomplete-net' });
});
