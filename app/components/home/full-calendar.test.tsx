import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {useState} from 'react';
import {FullCalendarPanel} from './full-calendar';
import type {FullCalendar} from '../../lib/home/full-calendar-contract';
import type {Period} from './display-contract';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const data: FullCalendar = {
  releaseId: 'calendar-test',
  level: 'day',
  buckets: [],
  reasons: [],
};

function CalendarHarness({
  initial,
  level,
  allRange,
  fail = false,
}: {
  initial: Period;
  level: 'day' | 'month';
  allRange: {from: string; to: string};
  fail?: boolean;
}) {
  const [period, setPeriod] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [calls, setCalls] = useState(0);
  const nextData = {...data, level};
  const onPeriod = (next: Period) => {
    setCalls(value => value + 1);
    setPending(true);
    setTimeout(() => {
      if (fail) {
        setError('受控日历读取失败');
      } else {
        setError(null);
        setPeriod(next);
      }
      setPending(false);
    }, 20);
  };
  return <>
    <FullCalendarPanel active onActive={vi.fn()} period={period} today="2026-12-31" allRange={allRange}
      level={level} data={nextData} pending={pending} error={error} onRetry={vi.fn()} onPeriod={onPeriod}>
      {null}
    </FullCalendarPanel>
    <output data-testid="calls">{calls}</output>
    <output data-testid="period">{period.preset}:{period.from}:{period.to}</output>
  </>;
}

it.each([
  {
    name: 'month', level: 'day' as const, previous: '上一个月',
    initial: {preset: 'month' as const, from: '2026-03-01', to: '2026-03-31'},
    range: {from: '2026-01-01', to: '2026-12-31'},
  },
  {
    name: 'year', level: 'month' as const, previous: '上一年',
    initial: {preset: 'ytd' as const, from: '2026-01-01', to: '2026-12-31'},
    range: {from: '2024-01-01', to: '2026-12-31'},
  },
])('keeps the $name navigation focus after a successful request', ({level, previous, initial, range}) => {
  vi.useFakeTimers();
  render(<CalendarHarness initial={initial} level={level} allRange={range} />);
  const button = screen.getByRole('button', {name: previous});
  button.focus();
  fireEvent.click(button);
  expect(screen.getByTestId('calls')).toHaveTextContent('1');
  expect(button).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(button);
  expect(screen.getByTestId('calls')).toHaveTextContent('1');
  act(() => { vi.advanceTimersByTime(20); });
  expect(button).toHaveFocus();
});

it.each([
  {
    name: 'month', level: 'day' as const, previous: '上一个月', next: '下一个月',
    initial: {preset: 'month' as const, from: '2026-02-01', to: '2026-02-28'},
    range: {from: '2026-01-01', to: '2026-12-31'},
  },
  {
    name: 'year', level: 'month' as const, previous: '上一年', next: '下一年',
    initial: {preset: 'ytd' as const, from: '2026-01-01', to: '2026-12-31'},
    range: {from: '2025-01-01', to: '2026-12-31'},
  },
])('moves focus to the available direction at the $name endpoint', ({level, previous, next, initial, range}) => {
  vi.useFakeTimers();
  render(<CalendarHarness initial={initial} level={level} allRange={range} />);
  const button = screen.getByRole('button', {name: previous});
  const nextButton = screen.getByRole('button', {name: next});
  button.focus();
  fireEvent.click(button);
  act(() => { vi.advanceTimersByTime(20); });
  expect(button).toHaveAttribute('aria-disabled', 'true');
  expect(nextButton).toHaveFocus();
  expect(fireEvent.keyDown(nextButton, {key: 'Enter', repeat: true})).toBe(false);
  expect(fireEvent.keyDown(nextButton, {key: 'Enter', repeat: false})).toBe(true);
  fireEvent.click(button);
  expect(screen.getByTestId('calls')).toHaveTextContent('1');
});

it('keeps the navigation trigger focused after a failed request', () => {
  vi.useFakeTimers();
  render(<CalendarHarness fail initial={{preset: 'month', from: '2026-03-01', to: '2026-03-31'}} level="day" allRange={{from: '2026-01-01', to: '2026-12-31'}} />);
  const button = screen.getByRole('button', {name: '上一个月'});
  button.focus();
  fireEvent.click(button);
  act(() => { vi.advanceTimersByTime(20); });
  expect(screen.getByRole('alert')).toHaveTextContent('受控日历读取失败');
  expect(button).toHaveFocus();
  const retry = screen.getByRole('button', {name: '重试'});
  retry.focus();
  fireEvent.click(retry);
  expect(screen.getByText('2026 年 3 月')).toHaveFocus();
});

it('does not reclaim focus after the user leaves during a request', () => {
  vi.useFakeTimers();
  render(<CalendarHarness initial={{preset: 'month', from: '2026-03-01', to: '2026-03-31'}} level="day" allRange={{from: '2026-01-01', to: '2026-12-31'}} />);
  const button = screen.getByRole('button', {name: '上一个月'});
  const nextButton = screen.getByRole('button', {name: '下一个月'});
  button.focus();
  fireEvent.click(button);
  nextButton.focus();
  act(() => { vi.advanceTimersByTime(20); });
  expect(nextButton).toHaveFocus();
  expect(fireEvent.keyDown(nextButton, {key: 'Enter', repeat: true})).toBe(false);
  expect(fireEvent.keyDown(nextButton, {key: 'Enter', repeat: false})).toBe(true);
});

const monthBucket = {
  key: '2026-01', from: '2026-01-01', to: '2026-01-31', state: 'value' as const,
  net: {value: '10', currency: 'CNY', reasons: []}, count: 1,
};

function DrillHarness({fail = false}: {fail?: boolean}) {
  const [period, setPeriod] = useState<Period>({preset: 'ytd', from: '2026-01-01', to: '2026-12-31'});
  const [level, setLevel] = useState<'month' | 'day'>('month');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onPeriod = (next: Period) => {
    setPending(true);
    setTimeout(() => {
      if (fail) setError('受控日历读取失败');
      else {
        setError(null);
        setPeriod(next);
        setLevel('day');
      }
      setPending(false);
    }, 20);
  };
  return <FullCalendarPanel active onActive={vi.fn()} period={period} today="2026-12-31"
    allRange={{from: '2026-01-01', to: '2026-12-31'}} level={level}
    data={{...data, level, buckets: level === 'month' ? [monthBucket] : []}}
    pending={pending} error={error} onRetry={vi.fn()} onPeriod={onPeriod}>
    {null}
  </FullCalendarPanel>;
}

it('returns focus to the stable calendar title when a drill-down removes its trigger', () => {
  vi.useFakeTimers();
  render(<DrillHarness />);
  const month = screen.getByRole('button', {name: /2026-01/});
  month.focus();
  fireEvent.click(month);
  act(() => { vi.advanceTimersByTime(20); });
  expect(screen.getByText('2026 年 1 月')).toHaveFocus();
});

it('moves calendar errors to a stable title so retry remains reachable', () => {
  vi.useFakeTimers();
  render(<DrillHarness fail />);
  const month = screen.getByRole('button', {name: /2026-01/});
  month.focus();
  fireEvent.click(month);
  act(() => { vi.advanceTimersByTime(20); });
  expect(screen.getByRole('alert')).toHaveTextContent('受控日历读取失败');
  expect(screen.getByText('2026 年')).toHaveFocus();
  expect(screen.getByRole('button', {name: '重试'})).toBeEnabled();
});

it.each([
  {month: '2026-05', to: '2026-05-31', weeks: 5},
  {month: '2026-06', to: '2026-06-30', weeks: 5},
  {month: '2026-03', to: '2026-03-31', weeks: 6},
])('reserves the actual $month calendar rows while loading', ({month, to, weeks}) => {
  const period: Period = {preset: 'month', from: `${month}-01`, to};
  render(<FullCalendarPanel active onActive={vi.fn()} period={period} today="2026-12-31"
    allRange={{from: '2026-01-01', to: '2026-12-31'}} level="day" data={null} pending
    error={null} onRetry={vi.fn()} onPeriod={vi.fn()}>{null}</FullCalendarPanel>);
  expect(screen.getByRole('status').parentElement?.style.getPropertyValue('--calendar-weeks')).toBe(String(weeks));
});

it('warns about the linked homepage year and restores the exact prior period', () => {
  vi.useFakeTimers();
  render(<CalendarHarness initial={{preset: 'last-3-months', from: '2026-10-01', to: '2026-12-20'}} level="day" allRange={{from: '2024-01-01', to: '2026-12-20'}} />);

  const year = screen.getByRole('button', {name: '年'});
  expect(screen.getByText('选择“年”会将首页期间切换至 2026 年。')).toBeVisible();
  fireEvent.click(year);
  expect(screen.getByRole('button', {name: '恢复原期间'})).toBeDisabled();
  expect(screen.getByText('正在更新首页期间…')).toBeVisible();

  act(() => { vi.advanceTimersByTime(20); });
  expect(screen.getByTestId('period')).toHaveTextContent('ytd:2026-01-01:2026-12-31');
  expect(screen.getByText('日历已切换至 2026 年，首页期间已更新。')).toBeVisible();
  const restore = screen.getByRole('button', {name: '恢复原期间'});
  expect(restore).toBeEnabled();
  fireEvent.click(restore);
  expect(restore).toBeDisabled();
  act(() => { vi.advanceTimersByTime(20); });
  expect(screen.getByTestId('period')).toHaveTextContent('last-3-months:2026-10-01:2026-12-20');
  expect(screen.queryByRole('button', {name: '恢复原期间'})).toBeNull();
  expect(screen.getByText('2026-10-01 至 2026-12-20')).toHaveFocus();
});

it('names the target year from the end of a past cross-year custom period', () => {
  render(<FullCalendarPanel active onActive={vi.fn()}
    period={{preset: 'custom', from: '2024-11-01', to: '2025-02-01'}} today="2026-12-31"
    allRange={{from: '2024-01-01', to: '2026-12-31'}} level="day" data={data} pending={false}
    error={null} onRetry={vi.fn()} onPeriod={vi.fn()}>{null}</FullCalendarPanel>);

  expect(screen.getByRole('button', {name: '年'})).toHaveAccessibleDescription('选择“年”会将首页期间切换至 2025 年。');
  expect(screen.getByText('选择“年”会将首页期间切换至 2025 年。')).toBeVisible();
});

it('does not announce success or offer a redundant restore when the year request fails', () => {
  vi.useFakeTimers();
  render(<CalendarHarness initial={{preset: 'last-3-months', from: '2026-10-01', to: '2026-12-20'}} level="day" allRange={{from: '2024-01-01', to: '2026-12-20'}} fail />);
  fireEvent.click(screen.getByRole('button', {name: '年'}));
  act(() => { vi.advanceTimersByTime(20); });
  expect(screen.getByTestId('period')).toHaveTextContent('last-3-months:2026-10-01:2026-12-20');
  expect(screen.queryByText(/首页期间已更新/)).toBeNull();
  expect(screen.queryByRole('button', {name: '恢复原期间'})).toBeNull();
});
