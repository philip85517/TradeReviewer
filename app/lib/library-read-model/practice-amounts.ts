import Decimal from 'decimal.js';
import type { Fact, Money } from '../library-preview/contracts';

const D = Decimal.clone({ precision: 100 });
const known = <T>(value: T): Fact<T> => ({ state: 'known', value });
const unknown = (reasonCode: string, reason: string): Fact<never> => ({ state: 'unknown', reasonCode, reason });

/** Aggregate all matching practices, independently of visible page rows. */
export function summarizePracticeAmounts(amounts: readonly { net_amount: string | null; net_currency: string | null }[]) {
  let sum = new D(0), wins = 0, calculableCount = 0, missingFx = false;
  for (const amount of amounts) {
    if (amount.net_amount === null || amount.net_currency === null) continue;
    const value = new D(amount.net_amount);
    calculableCount++; if (value.gt(0)) wins++;
    if (amount.net_currency !== 'CNY') missingFx = true; else sum = sum.plus(value);
  }
  const unknownCount = amounts.length - calculableCount;
  const scopeNet: Money = unknownCount ? unknown('incomplete-net', '范围内存在未知净盈亏') : missingFx ? unknown('missing-fx', '缺少折算为 CNY 的汇率') : known({ amount: sum.toString(), currency: 'CNY' });
  return { calculableCount, unknownCount, scopeNet, scopeWinRate: calculableCount ? known(new D(wins).div(calculableCount).toString()) : unknown('no-calculable-practices', '没有可计算的练习') };
}
