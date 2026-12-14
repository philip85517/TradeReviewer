import { expect, it, vi } from 'vitest';
import { scheduleRange } from './range-timers';
it('coalesces each mode independently even when a refreshed ref holds the old timer number', () => {
  vi.useFakeTimers();
  const timers = { current: 32 as unknown };
  const save = vi.fn();
  scheduleRange(timers, 'value', () => save('old'));
  scheduleRange(timers, 'value', () => save('new'));
  scheduleRange(timers, 'candle', () => save('candle'));
  vi.advanceTimersByTime(300);
  expect(save.mock.calls.map(call => call[0])).toEqual(['new', 'candle']);
  vi.useRealTimers();
});
