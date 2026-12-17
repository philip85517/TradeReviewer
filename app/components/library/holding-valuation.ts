import { useEffect, useState } from "react";

import { CalendarOutOfRangeError } from "../../lib/market/calendar";
import { latestCompletedSession } from "../../lib/market/sync-range";
import type { LibraryPerformanceOpenGroup } from "../../lib/reviews/library-performance";

const markets = ["CN-SH", "CN-SZ", "HK", "US"] as const;
type ClosingDates = ReadonlyMap<string, string>;

export function completedClosingDates(now: Date): ClosingDates {
  const dates = new Map<string, string>();
  for (const market of markets) {
    try {
      dates.set(market, latestCompletedSession(market, now));
    } catch (error) {
      if (!(error instanceof CalendarOutOfRangeError)) throw error;
    }
  }
  return dates;
}

// Re-evaluate a stationary page across market closes, without refreshing the
// quote or re-rendering every row every minute.
export function useCompletedClosingDates() {
  const [dates, setDates] = useState(() => completedClosingDates(new Date()));
  useEffect(() => {
    function refresh() {
      const next = completedClosingDates(new Date());
      setDates(old => markets.every(key => old.get(key) === next.get(key)) ? old : next);
    }
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return dates;
}

export function holdingValuation(groups: readonly LibraryPerformanceOpenGroup[], dates: ClosingDates) {
  const valued = groups.filter(group => group.tradeNature !== "simulation" &&
    group.unrealizedPnl !== null && (group.tradeNature === "live" || group.holdingQuotes?.length));
  if (valued.length === 0) return null;
  const quotes = valued.flatMap(group => group.holdingQuotes ?? []);
  const incomplete = !quotes.length || valued.some(group => (group.holdingQuotes?.length ?? 0) !== group.withUnrealizedPnl);
  const unverified = incomplete || quotes.some(q => {
    const latest = dates.get(q.market);
    return !latest || q.tradingDate > latest;
  });
  const pending = quotes.some(q => q.tradingDate !== dates.get(q.market));
  const days = [...new Set(quotes.map(q => q.tradingDate))].sort();
  let label = "收盘日待核实";
  if (!incomplete) {
    label = days.length > 1
      ? `${days[0]} 至 ${days.at(-1)} · 不同收盘日参考`
      : `${days[0]} ${pending ? "收盘参考" : "收盘"}`;
  }
  return {
    label: `${label} · 未扣费`,
    warning: unverified ? "估值日期待核实" : pending ? "现价待更新" : null,
    quote: quotes.length === 1 && !incomplete ? quotes[0] : null,
  };
}
