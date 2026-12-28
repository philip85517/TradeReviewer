import Decimal from "decimal.js";
import { amountDecimal } from "./research-amount";
import type { Replay, ReplayDay } from "../contracts/strategy-replay";

// All Pct values are percentage points (10 means 10%). A drawdown is non-positive.
type Value = string | null;
export type ResultWeight = {
  instrumentId: string;
  actualPct: Value;
  targetPct: Value;
  deviationPct: Value;
  staleDays: number;
};
export type ResultDay = {
  date: string;
  revision: number;
  cash: string;
  marketValue: Value;
  netAsset: Value;
  nav: Value;
  returnPct: Value;
  drawdownPct: Value;
  turnoverPct: Value;
  positionPct: Value;
  cashPct: Value;
  weights: ResultWeight[];
};
export type StrategyResults = {
  principal: string;
  baseAsset: Value;
  days: ResultDay[];
  returnPct: Value;
  maxDrawdownPct: Value;
  turnoverPct: Value;
  fees: string;
  slippage: string;
  realized: string;
  baseUnrealized: Value;
  unrealized: Value;
  closedPnl: string;
  closedRounds: number;
  winRatePct: Value;
  rebalanceCount: number;
  fillCount: number;
  contributions: {
    instrumentId: string;
    gross: Value;
    fees: string;
    net: Value;
    pct: Value;
    grossPct: Value;
  }[];
  cashContribution: string;
  pnl: Value;
};

type Amount = Decimal | null;

const value = (n: Amount): Value => n?.toFixed() ?? null;
function percent(n: Amount, d: Amount): Amount {
  return n && d?.gt(0) ? n.times(100).div(d) : null;
}
function difference(a: Amount, b: Amount): Amount {
  return a && b ? a.minus(b) : null;
}

function market(day: ReplayDay, id: string): Amount {
  const h = day.book.holdings[id];
  const Money = amountDecimal(day.amountPrecision);
  if (!h) return new Money(0);
  const mark = h.mark ? new Money(h.mark) : null;
  return mark?.gt(0) ? mark.times(h.quantity) : null;
}

function cost(day: ReplayDay, id: string) {
  const h = day.book.holdings[id];
  const Money = amountDecimal(day.amountPrecision);
  return h ? new Money(h.cost).times(h.quantity) : new Money(0);
}

function valuation(day: ReplayDay) {
  const Money = amountDecimal(day.amountPrecision);
  const zero = new Money(0);
  let marketValue = zero,
    basis = zero;
  for (const id of Object.keys(day.book.holdings)) {
    const amount = market(day, id);
    if (amount === null) return { asset: null, marketValue: null, unrealized: null };
    marketValue = marketValue.plus(amount);
    basis = basis.plus(cost(day, id));
  }
  return { asset: marketValue.plus(day.book.cash), marketValue, unrealized: marketValue.minus(basis) };
}

// Match observation: price a quantity instruction at the decision close. A null
// plan retains today's shares, whereas an empty target list liquidates them.
function weights(
  ids: string[],
  day: ReplayDay,
  asset: Amount,
  prior: ReplayDay | undefined,
  priorAsset: Amount,
  bars: Replay["bars"],
): ResultWeight[] {
  const Money = amountDecimal(day.amountPrecision);
  const zero = new Money(0);
  const targets = new Map(prior?.plan.targets?.map((t) => [t.instrumentId, t]));
  return ids.map((instrumentId) => {
    const actual = percent(market(day, instrumentId), asset);
    const target = targets.get(instrumentId);
    let intended: Amount = null;
    if (prior) {
      const h = prior.book.holdings[instrumentId];
      if (target?.weight !== undefined) intended = new Money(target.weight).times(100);
      else {
        const quantity = prior.plan.targets === null ? h?.quantity : target?.quantity;
        if (!quantity) intended = zero;
        else {
          const price = h?.mark ?? bars[instrumentId]?.findLast((bar) => bar.date <= prior.date)?.close;
          if (price) intended = percent(new Money(price).times(quantity), priorAsset);
        }
      }
    }
    return {
      instrumentId,
      actualPct: value(actual),
      targetPct: value(intended),
      deviationPct: value(difference(actual, intended)),
      staleDays: day.book.holdings[instrumentId]?.staleDays ?? 0,
    };
  });
}

// A round spans zero shares -> positive shares -> zero shares. Carry its net
// cash flows across the left boundary, but accrue interval fees only after it.
function attribution(days: readonly ReplayDay[], start: number, ids: string[], baseAsset: Amount) {
  const first = days[start],
    last = days[days.length - 1];
  const Money = amountDecimal(first.amountPrecision);
  const zero = new Money(0);
  const rounds = new Map<string, Decimal>();
  const flows = new Map<string, { gross: Decimal; fees: Decimal }>();
  let fees = zero,
    slippage = zero,
    realized = zero,
    closedPnl = zero,
    dividends = zero;
  let closedRounds = 0,
    wins = 0,
    rebalanceCount = 0,
    fillCount = 0;
  for (const day of days) {
    const included = day.revision > start;
    const { fills, events, holdings } = day.book;
    if (included) {
      if (fills.length) rebalanceCount++;
      fillCount += fills.length;
      for (const event of events) {
        if (event.type === "dividend") {
          dividends = dividends.plus(new Money(String(event.amount)).times(String(event.eligibleQuantity)));
        }
      }
    }
    for (const fill of fills) {
      const id = fill.instrumentId;
      const gross = new Money(fill.amount).times(fill.side === "sell" ? 1 : -1);
      const charges = new Money(fill.fee).plus(fill.tax);
      const net = gross.minus(charges);
      const round = (rounds.get(id) ?? zero).plus(net);
      if (holdings[id]) rounds.set(id, round);
      else {
        // Execution creates at most one fill per instrument per session.
        if (included && rounds.has(id)) {
          closedPnl = closedPnl.plus(round);
          closedRounds++;
          if (round.gt(0)) wins++;
        }
        rounds.delete(id);
      }
      if (!included) continue;
      fees = fees.plus(charges);
      slippage = slippage.plus(fill.slippageCost);
      const flow = flows.get(id) ?? { gross: zero, fees: zero };
      flows.set(id, { gross: flow.gross.plus(gross), fees: flow.fees.plus(charges) });
      if (fill.side === "sell") {
        // The ledger's average cost includes buy fees. The total basis change
        // also handles a split immediately before a (possibly partial) sale.
        const released = cost(days[day.revision - 1], id).minus(cost(day, id));
        realized = realized.plus(net.minus(released));
      }
    }
  }
  const contributions = ids.map((instrumentId) => {
    const flow = flows.get(instrumentId);
    const delta = difference(market(last, instrumentId), market(first, instrumentId));
    const gross = delta?.plus(flow?.gross ?? zero) ?? null;
    const fees = flow?.fees ?? zero;
    const net = gross?.minus(fees) ?? null;
    return {
      instrumentId,
      gross: value(gross),
      fees: fees.toFixed(),
      net: value(net),
      pct: value(percent(net, baseAsset)),
      grossPct: value(percent(gross, baseAsset)),
    };
  });
  return {
    contributions,
    fees: fees.toFixed(),
    slippage: slippage.toFixed(),
    realized: realized.toFixed(),
    closedPnl: closedPnl.toFixed(),
    cashContribution: dividends.toFixed(),
    closedRounds,
    winRatePct: value(percent(new Money(wins), new Money(closedRounds))),
    rebalanceCount,
    fillCount,
  };
}

export function buildStrategyResults(
  days: readonly ReplayDay[],
  startRevision = 0,
  bars: Replay["bars"] = {},
): StrategyResults {
  if (
    !Number.isSafeInteger(startRevision) ||
    !days[startRevision] ||
    days.some((day, i) => day.revision !== i || (i > 0 && days[i - 1].date >= day.date))
  ) {
    throw new Error("Expected consecutive committed days from T0 and a valid result start");
  }
  const Money = amountDecimal(days[0].amountPrecision);
  const zero = new Money(0);
  const principal = new Money(days[0].book.cash);
  const marks = days.map(valuation);
  const base = marks[startRevision],
    end = marks[marks.length - 1];
  const ids = new Set<string>();
  const cutoff = days[days.length - 1].date;
  for (const [id, series] of Object.entries(bars)) {
    if (series.some((bar) => bar.date <= cutoff)) ids.add(id);
  }
  for (const day of days.slice(Math.max(startRevision - 1, 0))) {
    for (const id of Object.keys(day.book.holdings)) ids.add(id);
    for (const t of day.plan.targets ?? []) ids.add(t.instrumentId);
  }
  const symbols = [...ids].sort();
  let peak: Amount = principal,
    worst: Amount = zero,
    turnover: Amount = zero;
  const series: ResultDay[] = [];
  for (const day of days) {
    const { date, revision, book } = day;
    const { asset, marketValue } = marks[revision];
    peak = peak && asset ? Money.max(peak, asset) : null;
    if (revision < startRevision) continue;
    const previous = revision ? marks[revision - 1].asset : principal;
    const drawdown = percent(difference(asset, peak), peak);
    worst = worst && drawdown ? Money.min(worst, drawdown) : null;
    const volume = book.fills.reduce((sum, f) => sum.plus(f.amount), zero);
    const daily = revision === startRevision ? zero : percent(volume, previous?.times(2) ?? null);
    turnover = turnover && daily ? turnover.plus(daily) : null;
    series.push({
      date,
      revision,
      cash: book.cash,
      marketValue: value(marketValue),
      netAsset: value(asset),
      nav: value(principal.gt(0) && asset ? asset.div(principal) : null),
      returnPct: value(percent(difference(asset, base.asset), base.asset)),
      drawdownPct: value(drawdown),
      turnoverPct: value(daily),
      positionPct: value(percent(marketValue, asset)),
      cashPct: value(percent(new Money(book.cash), asset)),
      weights: weights(symbols, day, asset, days[revision - 1], previous, bars),
    });
  }
  return {
    principal: principal.toFixed(),
    baseAsset: value(base.asset),
    days: series,
    returnPct: series[series.length - 1].returnPct,
    maxDrawdownPct: value(worst),
    turnoverPct: value(turnover),
    baseUnrealized: value(base.unrealized),
    unrealized: value(end.unrealized),
    pnl: value(difference(end.asset, base.asset)),
    ...attribution(days, startRevision, symbols, base.asset),
  };
}
