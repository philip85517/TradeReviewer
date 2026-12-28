import Decimal from "decimal.js";

type Group = {
  selected: boolean;
  failure?: string;
  partial: boolean;
  days: { date: string; netAsset: string | null; market?: boolean; execution?: boolean }[];
};
type Row = {
  reason: string;
  rank: number | null;
  returnPct: string | null;
  nav: (string | null)[];
};

const Amount = Decimal.clone({ precision: 40 });

// Callers clip trading dates to the requested interval and visible result cutoff.
// Unknown closes must retain a date when every group is missing the same session.
export function compareGroups(groups: Group[]) {
  const sessions = new Set<string>();
  const series = groups.map(group => {
    if (!group.selected || group.failure) return null;
    const closes = new Map<string, Decimal>();
    for (const day of group.days) {
      sessions.add(day.date);
      if (day.market === false || day.execution === false || day.netAsset === null) continue;
      const value = new Amount(day.netAsset);
      if (value.isFinite()) closes.set(day.date, value);
    }
    return closes;
  });

  const active = series.filter(s => s !== null);
  const calendar = [...sessions].sort();
  const valid = calendar.map(date => active.every(s => s.has(date)));
  const first = valid.indexOf(true);
  const dates = first < 0 ? [] : calendar.slice(first, valid.lastIndexOf(true) + 1);
  const gap = dates.some((_, i) => !valid[first + i]);
  const invalidBase = dates.length > 0 && active.some(s => !s.get(dates[0])!.gt(0));
  const eligible = groups.filter((group, i) => series[i] && !group.partial).length;
  let message = "";
  if (!active.length) message = "请选择可用组合";
  else if (!dates.length) message = "所选组合没有共同有效交易日";
  else if (invalidBase) message = "共同首日净资产非正，无法重定基";
  else if (dates.length === 1) message = "仅一个共同有效交易日，无法计算区间收益";
  else if (gap) message = "共同区间存在缺口，不计算跨缺口收益或排名";
  else if (eligible < 2) message = "完整覆盖的组合不足两组，不排名";

  const rows: Row[] = groups.map((group, index) => {
    const closes = series[index];
    const reason = group.failure || (!group.selected ? "未选择" : group.partial ? "部分覆盖，不排名" : message);
    const row: Row = { reason, rank: null, returnPct: null, nav: dates.map(() => null) };
    if (!closes || !dates.length || invalidBase) return row;

    const base = closes.get(dates[0])!;
    row.nav = dates.map((date, i) => valid[first + i] ? closes.get(date)!.div(base).toFixed() : null);
    if (!gap && dates.length > 1) {
      const last = closes.get(dates[dates.length - 1])!;
      row.returnPct = last.minus(base).times(100).div(base).toFixed();
    }
    return row;
  });

  const ranked = rows.filter((row, i) => row.returnPct !== null && !groups[i].partial);
  if (ranked.length >= 2) {
    ranked.sort((a, b) => new Amount(b.returnPct!).cmp(a.returnPct!));
    ranked.forEach((row, i) => {
      const previous = ranked[i - 1];
      row.rank = previous?.returnPct === row.returnPct ? previous.rank : i + 1;
    });
  }
  return { dates, rows, message };
}
