export type Candle = { day: string; open: number; high: number; low: number; close: number };
export type WeeklyCandle = Candle & { complete: boolean };
export function weekStart(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}
export function weeklyBars(bars: Candle[], calendar: readonly string[], visibleThrough: string): WeeklyCandle[] {
  const groups = new Map<string, Candle[]>();
  for (const bar of bars) {
    if (bar.day > visibleThrough) continue;
    const week = weekStart(bar.day);
    groups.set(week, [...(groups.get(week) ?? []), bar]);
  }
  return [...groups.entries()].map(([week, group]) => {
    group.sort((a, b) => a.day.localeCompare(b.day));
    const sessions = calendar.filter(day => weekStart(day) === week);
    const nextWeekKnown = calendar.some(day => weekStart(day) > week);
    const complete = nextWeekKnown && sessions.length > 0 && sessions.every(day => day <= visibleThrough && group.some(bar => bar.day === day));
    return {day: group[0].day, open:group[0].open, high:Math.max(...group.map(bar => bar.high)), low:Math.min(...group.map(bar => bar.low)), close:group[group.length - 1].close, complete};
  });
}

export function mapDateRange(previous: string[], next: string[], range: {from:number;to:number}, period: 'day' | 'week') {
  if (!previous.length || !next.length) return null;
  // Identical time axes need no remapping: retain the exact user zoom and pan.
  if (previous.length === next.length && previous.every((day, index) => day === next[index])) return { ...range };
  const at = (index: number) => previous[Math.max(0, Math.min(previous.length - 1, index))];
  const locate = (day: string) => {
    const index = next.findIndex(date => (period === 'week' && weekStart(date) === weekStart(day)) || date >= day);
    return index < 0 ? next.length - 1 : index;
  };
  const from = locate(at(Math.floor(range.from))), to = locate(at(Math.ceil(range.to)));
  // Integer bounds keep each endpoint half a bar inside the time axis.
  return from === to ? {from: from - 1, to: to + 1} : {from, to};
}
