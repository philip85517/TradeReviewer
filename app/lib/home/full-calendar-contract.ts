import type {FullMoney} from './full-contracts';

export type CalendarLevel = 'day' | 'month' | 'year';
export type CalendarRound = {
  id: string;
  accountId: string;
  code: string;
  name: string;
  net: FullMoney;
};
export type CalendarBucket = {
  key: string;
  from: string;
  to: string;
  state: 'value' | 'empty' | 'unknown' | 'future';
  net: FullMoney;
  count: number;
  rounds?: CalendarRound[];
};
export type FullCalendar = {
  releaseId: string;
  level: CalendarLevel;
  buckets: CalendarBucket[];
  reasons: string[];
};
