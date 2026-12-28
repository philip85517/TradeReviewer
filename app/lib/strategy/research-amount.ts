import Decimal from "decimal.js";

// 14 whole digits plus 20 ledger decimal places, with guard digits.
// Runs created before this policy retain the original Decimal arithmetic.
const WideAmount = Decimal.clone({ precision: 40 });
export function amountDecimal(precision?: 40) {
  return precision === 40 ? WideAmount : Decimal;
}
