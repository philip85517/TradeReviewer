import Decimal from "decimal.js";
import type { PracticeKey } from "./simulation-library/contracts";

export type StatisticsMode = "live" | "simulation";
export type StatisticsSelection = { metric: "rate" | "amount"; bucket: number | null; page: number };
export type StatisticsMember = {
  id: string; name: string; symbol: string; date: string; net: string; currency: string;
  rate: string | null; practiceKey?: PracticeKey; instrumentId?: string; account?: string;
};
export type StatisticsSample = Omit<StatisticsMember, "net"> & {
  net: string | null; fee: string | null;
  /** Full ordered, flow-adjusted equity series with initial equity and fees included. */
  equity?: readonly string[];
};
export type StatisticsReport = {
  mode: StatisticsMode; currency: string | null; total: number; open: number;
  computed: number; rated: number; wins: number; net: string | null; fees: string | null;
  averageWin: string | null; averageLoss: string | null; drawdown: string | null; riskCount: number;
  grain: "日" | "月" | "年"; trend: { date: string; value: string | null; unknown: number }[];
  selection: StatisticsSelection; counts: number[]; members: StatisticsMember[]; pageCount: number;
};

const number = (value: string | null) =>
  value !== null && /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(value)
    ? new Decimal(value) : null;

function drawdown(path?: readonly string[]) {
  if (!path || path.length < 2) return null;
  let peak = number(path[0]);
  if (!peak?.gt(0)) return null;
  let worst = new Decimal(0);
  for (const raw of path.slice(1)) {
    const equity = number(raw);
    if (equity === null) return null;
    peak = Decimal.max(peak, equity);
    worst = Decimal.max(worst, peak.minus(equity).div(peak));
  }
  return worst.times(100);
}

function grainFor(from: string, to: string) {
  if (!from || !to || Date.parse(to) - Date.parse(from) < 31 * 86400000) return "日";
  const anniversary = new Date(from);
  anniversary.setUTCFullYear(anniversary.getUTCFullYear() + 2);
  // The selected dates include both endpoints.
  return Date.parse(to) < anniversary.getTime() ? "月" : "年";
}

function bin(value: Decimal, limit: number) {
  if (value.isZero()) return 2;
  const offset = value.abs().gt(limit) ? 2 : 1;
  return value.isNegative() ? 2 - offset : 2 + offset;
}

/** Input has one row per selected practice/closed round, in the requested member order.
 * Aggregates never depend on the selected distribution bucket or detail page. */
export function buildStatistics(samples: StatisticsSample[], mode: StatisticsMode,
  selection: StatisticsSelection, range: {from: string; to: string}, open = 0): StatisticsReport {
  const periods = new Map<string, { sum: Decimal; known: number; unknown: number }>();
  const currencies = new Set(samples.map(s => s.currency).filter(Boolean));
  const currency = currencies.size === 1 ? [...currencies][0] : null;
  let first = "", last = "";
  for (const {date} of samples) {
    if (!date) continue;
    if (!first || date < first) first = date;
    if (!last || date > last) last = date;
  }
  const grain = grainFor(range.from || first, range.to || last);
  const counts = [0, 0, 0, 0, 0];
  const selected: StatisticsMember[] = [];
  let wins = 0, losses = 0, computed = 0, rated = 0, riskCount = 0;
  let gain = new Decimal(0), loss = new Decimal(0), worst = new Decimal(0);
  let fees: Decimal | null = currency && samples.length ? new Decimal(0) : null;
  for (const sample of samples) {
    const { equity, fee, ...member } = sample;
    const risk = drawdown(equity);
    if (risk !== null) {
      riskCount++;
      worst = Decimal.max(worst, risk);
    }
    const cost = number(fee);
    fees = fees && cost && sample.currency === currency ? fees.plus(cost) : null;
    if (!sample.date) continue;
    const date = sample.date.slice(0, grain === "日" ? 10 : grain === "月" ? 7 : 4);
    const bucket = periods.get(date) ?? {sum: new Decimal(0), known: 0, unknown: 0};
    periods.set(date, bucket);
    const amount = number(sample.net);
    if (!amount || !sample.currency) {
      bucket.unknown++;
      continue;
    }
    if (currency) bucket.sum = bucket.sum.plus(amount);
    bucket.known++;
    computed++;
    if (amount.gt(0)) { wins++; gain = gain.plus(amount); }
    if (amount.lt(0)) { losses++; loss = loss.plus(amount); }
    const rate = number(sample.rate);
    if (rate) rated++;
    // A dimensionless return can be compared across currencies. Raw amounts cannot.
    const value = selection.metric === "rate" ? rate : currency && amount;
    if (!value) continue;
    const index = bin(value, selection.metric === "rate" ? 5 : 100);
    counts[index]++;
    if (index === selection.bucket) selected.push({ ...member, net: amount.toString(), rate: rate?.toString() ?? null });
  }
  let cumulative = new Decimal(0);
  const trend = currency && computed ? [...periods.keys()].sort().map(date => {
    const { sum, known, unknown } = periods.get(date)!;
    cumulative = cumulative.plus(sum);
    return { date, value: known ? cumulative.toString() : null, unknown };
  }) : [];
  const pageCount = Math.max(1, Math.ceil(selected.length / 6));
  const page = Math.min(selection.page, pageCount);
  return {
    mode, currency, total: samples.length, open, computed, rated, wins,
    net: currency && computed ? gain.plus(loss).toString() : null,
    fees: fees?.toString() ?? null, averageWin: currency && wins ? gain.div(wins).toString() : null,
    averageLoss: currency && losses ? loss.div(losses).toString() : null,
    drawdown: riskCount && riskCount === samples.length ? worst.toString() : null, riskCount,
    grain, trend, selection: {...selection, page}, counts, pageCount,
    members: selected.slice((page - 1) * 6, page * 6),
  };
}
