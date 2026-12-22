import Decimal from 'decimal.js';
import type { Money } from '../../lib/simulation-library/contracts';
import { formatMoney } from '../../lib/simulation-library/format';
import { InfoPopover } from './info-popover';

export function MetricValue({ value }: { value: Money }) {
  const { display, fullValue } = formatMoney(value);
  const number = value.state === 'known' ? new Decimal(value.value.amount) : null;
  const tone = number?.isZero() ? undefined : number?.isPositive() ? 'positive' : number ? 'negative' : undefined;
  return <span className={`metric-value${tone ? ` ${tone}` : ''}`} data-pnl={tone ?? undefined}><span className="metric-value__text">{display}</span><InfoPopover label={value.state === 'unknown' ? '查看未知原因' : '查看完整数值'}>{fullValue}</InfoPopover></span>;
}
