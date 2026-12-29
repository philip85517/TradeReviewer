import Decimal from 'decimal.js';

const D = Decimal.clone({ precision: 48 });

export const nextDay = (day: string, offset = 1) => new Date(Date.parse(`${day}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);

export function validDay(day: string) {
  return /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
}

export function decimal(value: string) {
  const valueAsDecimal = new D(value);
  if (!valueAsDecimal.isFinite()) throw new Error('invalid decimal');
  return valueAsDecimal;
}
