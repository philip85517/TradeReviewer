import { isFxCurrency, type FxSnapshot } from '../fx/contracts';
import Decimal from 'decimal.js';
import type { Fact, Money } from '../simulation-library/contracts';

const D = Decimal.clone({ precision: 100 });
const known = <T>(value: T): Fact<T> => ({ state: 'known', value });
const unknown = (reasonCode: string, reason: string): Fact<never> => ({ state: 'unknown', reasonCode, reason });

/** Aggregate all matching practices, independently of visible page rows. */
export function summarizePracticeAmounts(
  amounts: readonly { net_amount: string | null; net_currency: string | null }[],
  fx?: Pick<FxSnapshot, 'rates' | 'rateDate' | 'cacheStatus'> | null,
) {
  const currencies = new Set(amounts.map(row => row.net_currency).filter(currency => currency !== null));
  const mixed = currencies.size > 1;
  const currency = mixed ? 'CNY' : currencies.values().next().value ?? 'CNY';
  let sum = new D(0), wins = 0, calculableCount = 0, missingFx = false;
  for (const { net_amount, net_currency } of amounts) {
    if (net_amount === null || net_currency === null) continue;
    const value = new D(net_amount);
    calculableCount++;
    if (value.gt(0)) wins++;
    if (!mixed || net_currency === 'CNY') sum = sum.plus(value);
    else if (fx && isFxCurrency(net_currency)) sum = sum.plus(value.times(fx.rates[net_currency]));
    else missingFx = true;
  }
  const unknownCount = amounts.length - calculableCount;
  const scopeNet: Money = unknownCount
    ? unknown('incomplete-net', '范围内存在未知净盈亏')
    : missingFx
      ? unknown('missing-fx', '缺少折算为 CNY 的汇率')
      : known({ amount: sum.toString(), currency });
  return {
    calculableCount, unknownCount, scopeNet,
    ...(mixed && fx && scopeNet.state === 'known' && {
      scopeFx: { rateDate: fx.rateDate, cacheStatus: fx.cacheStatus },
    }),
    scopeWinRate: calculableCount ? known(new D(wins).div(calculableCount).toString()) : unknown('no-calculable-practices', '没有可计算的练习'),
  };
}
