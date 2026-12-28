import type { Replay, ReplayDay } from "../../lib/contracts/strategy-replay";
import { centerRunRange, revealRunIndex, type RunLogicalRange } from "./run-chart-viewport";

type ChartDay = Pick<ReplayDay, "date" | "revision"> & {
  book: { netAsset: string; fills: Pick<ReplayDay["book"]["fills"][number], "instrumentId" | "side">[] };
};
type Input = Pick<Replay, "bars"> & { days: ChartDay[] };
export type ReplayMarker = {
  time: string;
  side: "buy" | "sell";
  fills: { revision: number; event: number }[];
};

export type ReplayView = { date: string; range: RunLogicalRange; automatic?: boolean };
export function rangeForReplay(view: ReplayView | undefined, count: number, date: string, locate: boolean) {
  if (!view || view.automatic) {
    // An integral left boundary reserves half a bar for the first visible label.
    // Keep an extra slot at the right for the newest trade marker.
    return count >= 17 ? { from: count - 17, to: count } : centerRunRange(count);
  }
  return locate || view.date !== date ? revealRunIndex(view.range, count - 1) : view.range;
}

// Exchange-local session dates are ISO dates. UTC arithmetic avoids DST and browser locale shifts.
function monday(day: string) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.getTime();
}

export function isPartialWeek(data: Input, symbol: string): boolean {
  const cutoff = data.days.at(-1)?.date;
  if (!cutoff) return false;
  if (symbol) {
    const last = data.bars[symbol]?.findLast((b) => b.date <= cutoff);
    return !!last && !last.weekEnd;
  }
  // Only the locked exchange calendar can confirm the last session, including short weeks.
  return !Object.values(data.bars).some((series) => series.some((b) => b.date === cutoff && b.weekEnd));
}

export function projectReplay(data: Input, symbol: string, weekly = false) {
  const cutoff = data.days.at(-1)?.date ?? "";
  const capital = Number(data.days[0]?.book.netAsset);
  const prices = (data.bars[symbol] ?? []).filter((b) => b.date <= cutoff);
  const candles: { time: string; open: number; high: number; low: number; close: number }[] = [];
  const line: { time: string; value: number }[] = [];
  // Use the last visible session as the label, never the future calendar end.
  for (const b of prices) {
    const last = candles.at(-1);
    if (weekly && last && monday(last.time) === monday(b.date)) {
      last.high = Math.max(last.high, +b.high);
      last.low = Math.min(last.low, +b.low);
      last.close = +b.close;
      last.time = b.date;
    } else {
      candles.push({ time: b.date, open: +b.open, high: +b.high, low: +b.low, close: +b.close });
    }
  }
  if (!symbol && capital > 0) {
    for (const day of data.days) {
      const last = line.at(-1);
      if (weekly && last && monday(last.time) === monday(day.date)) line.pop();
      line.push({ time: day.date, value: Number(day.book.netAsset) / capital });
    }
  }
  const points = symbol ? candles : line;
  const dates = new Set((symbol ? prices : data.days).map((row) => row.date));
  const weekLabels = new Map(weekly ? points.map((p) => [monday(p.time), p.time]) : []);
  const revisions = new Map<string, number>();
  const markers = new Map<string, ReplayMarker>();
  for (const { date, revision, book } of data.days) {
    if (!dates.has(date)) continue;
    const time = weekly ? weekLabels.get(monday(date)) : date;
    if (!time) continue;
    revisions.set(time, revision);
    book.fills.forEach(({ instrumentId, side }, event) => {
      if (symbol && instrumentId !== symbol) return;
      const key = time + side;
      const marker = markers.get(key) ?? { time, side, fills: [] };
      marker.fills.push({ revision, event });
      markers.set(key, marker);
    });
  }
  return { cutoff, points, line, candles, trades: [...markers.values()], revisions };
}
