import type { PracticeKey, Money, PracticeRow } from '../library-preview/contracts';
import type { Candle } from '../market/types';
import type { TradeExecution } from '../trades/types';

export type PairReplayTarget = PracticeKey & { snapshotVersion: string; pairId: string };
export type PairReplayAction = 'start' | 'bar' | 'trade' | 'restore';
export type PairReplayFrame = {
  target: PairReplayTarget;
  step: number;
  candles: Candle[];
  executions: TradeExecution[];
  canBar: boolean;
  canTrade: boolean;
  net: Money | null;
};

export type PairReplaySelection = {
  target: PairReplayTarget;
  instrument: PracticeRow['instrument'];
  displayTimezone: string;
  practiceLabel: string;
  pairNumber: number;
};
