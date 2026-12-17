import { resolvedTradeNatureOf } from './nature-resolution';
import type { TradeExecution, TradeNature } from './types';

export type TradingNature = 'simulated' | 'live' | 'unknown';

export function tradingNature(execution: TradeExecution): TradingNature {
  const nature = resolvedTradeNatureOf(execution);
  return nature === 'simulation' ? 'simulated' : nature;
}

export function tradingNatureLabel(execution: TradeExecution): string {
  const nature = displayTradeNature(execution);
  return nature === 'simulation' ? 'TradingView · 模拟盘' : nature === 'live' ? '实盘' : '交易性质未知';
}

/** Canonical read-side nature for filters and labels; source identity remains untouched. */
export function displayTradeNature(execution: TradeExecution): TradeNature {
  return resolvedTradeNatureOf(execution);
}

/** Empty for existing records so historical reconciliation/episode IDs stay stable. */
export function simulationScope(execution: TradeExecution): string {
  return resolvedTradeNatureOf(execution) === 'simulation'
    ? `simulation:${execution.source.simulationRunId ?? execution.id}`
    : '';
}

/** Read-side scope key; the persisted tradeScopeKey remains unchanged. */
export function resolvedTradeScopeKey(execution: TradeExecution): string {
  const nature = resolvedTradeNatureOf(execution);
  return nature === 'simulation'
    ? `simulation:${execution.source.simulationRunId ?? 'unknown'}`
    : nature;
}
