import { describe, expect, it } from 'vitest';
import { expectedTradingDates } from '../market/calendar';
import { weeklyBars, mapDateRange } from './chart-period';

describe('weekly chart projection', () => {
  const calendar = ['2024-06-14','2024-06-17','2024-06-18','2024-06-19','2024-06-20','2024-06-21','2024-06-24'];
  const bars = [
    {day:'2024-06-17', open:10, high:12, low:9, close:11},
    {day:'2024-06-18', open:11, high:15, low:10, close:14},
    {day:'2024-06-21', open:14, high:99, low:1, close:90},
  ];
  it('never includes bars beyond the visible cutoff', () => {
    expect(weeklyBars(bars, calendar, '2024-06-18')).toEqual([{day:'2024-06-17',open:10,high:15,low:9,close:14,complete:false}]);
  });
  it('requires all calendar sessions and the known end of week', () => {
    expect(weeklyBars(bars, calendar, '2024-06-21')[0].complete).toBe(false);
    const full = calendar.slice(1,6).map((day, i) => ({day,open:i,high:i+1,low:i-1,close:i}));
    expect(weeklyBars(full, calendar, '2024-06-21')[0].complete).toBe(true);
  });
  it('recognizes an exchange holiday shortened week', () => {
    const sessions = expectedTradingDates('CN-SH', '2024-04-29', '2024-05-10');
    const candles = sessions.filter(day => day < '2024-05-06').map(day => ({day,open:1,high:2,low:0,close:1}));
    expect(weeklyBars(candles, sessions, '2024-04-30')[0].complete).toBe(true);
  });
  it('does not declare the trailing unknown calendar week complete', () => {
    expect(weeklyBars([{day:'2024-06-24',open:1,high:2,low:0,close:1}], calendar, '2024-06-24')[0].complete).toBe(false);
  });
});

it('maps viewport dates across day and week instead of reusing indexes', () => {
  const daily = ['2024-06-14','2024-06-17','2024-06-18','2024-06-21','2024-06-24'];
  const weekly = ['2024-06-14','2024-06-17','2024-06-24'];
  expect(mapDateRange(daily, weekly, {from:1,to:3}, 'week')).toEqual({from:0,to:2});
  expect(mapDateRange(weekly, daily, {from:1,to:2}, 'day')).toEqual({from:1,to:4});
  expect(mapDateRange([], daily, {from:0,to:1}, 'day')).toBeNull();
});

it('preserves the exact zoom when switching between identical date axes', () => {
  const dates = ['2024-06-14', '2024-06-17'];
  expect(mapDateRange(dates, [...dates], {from:-0.75,to:1.75}, 'day')).toEqual({from:-0.75,to:1.75});
  expect(mapDateRange(dates, [...dates], {from:0.2,to:0.8}, 'day')).toEqual({from:0.2,to:0.8});
});

it('uses readable spacing when two days map to two weeks and keeps the endpoints in long views', () => {
  const twoDays = ['2024-06-14', '2024-06-17'];
  expect(mapDateRange(twoDays, ['2024-06-10', '2024-06-17'], {from:0,to:3}, 'week')).toEqual({from:0,to:1});
  const daily = Array.from({length:40}, (_, i) => new Date(Date.UTC(2024, 0, i + 1)).toISOString().slice(0, 10));
  const weekly = daily.filter(day => new Date(`${day}T00:00:00Z`).getUTCDay() === 1);
  const mapped = mapDateRange(daily, weekly, {from:8.2,to:29.1}, 'week')!;
  expect(mapped.from).toBe(1);
  expect(mapped.to).toBe(4);
});
