import Decimal from "decimal.js";
import type { StrategyCandidate, StrategyInput, StrategyPlan } from "./strategy-registry";

const ALPHA = new Decimal(2).div(21);
const MIN_CAP = new Decimal("20000000000");
const MIN_TURNOVER = new Decimal("20000000");
const MAX_CANDIDATES = 10;
const TOTAL_WEIGHT = new Decimal("0.9");

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error("EMA20 evaluation was aborted");
}

function decimal(value: string, field: string): Decimal {
  try {
    const result = new Decimal(value);
    if (!result.isFinite() || result.lte(0)) throw new Error();
    return result;
  } catch {
    throw new Error(`EMA20 ${field} must be a positive decimal`);
  }
}

function nonNegative(value: string, field: string): Decimal {
  try {
    const result = new Decimal(value);
    if (!result.isFinite() || result.lt(0)) throw new Error();
    return result;
  } catch {
    throw new Error(`EMA20 ${field} must be a non-negative decimal`);
  }
}

function ema20(closes: readonly Decimal[]): { current: Decimal; previous: Decimal } {
  if (closes.length < 60) throw new Error("EMA20 requires at least 60 complete weekly closes");
  let ema = closes
    .slice(0, 20)
    .reduce((sum, close) => sum.plus(close), new Decimal(0))
    .div(20);
  let previous = ema;
  for (let index = 20; index < closes.length; index += 1) {
    previous = ema;
    ema = closes[index].minus(ema).mul(ALPHA).plus(ema);
  }
  return { current: ema, previous };
}

function exclusion(instrumentId: string, reason: string): StrategyCandidate {
  return { instrumentId, reason };
}

export function evaluateEma20(input: StrategyInput, hold: boolean, signal?: AbortSignal): StrategyPlan {
  checkAbort(signal);
  if (input.market !== "CN-SH" && input.market !== "CN-SZ")
    throw new Error("EMA20 only supports China A-share markets");
  if (input.currency.toUpperCase() !== "CNY") throw new Error("EMA20 requires CNY");
  const visiblePoints = Object.values(input.series).flatMap((points) =>
    points.filter((point) => point.date <= input.asOf),
  );
  const latestDate = visiblePoints
    .map((point) => point.date)
    .sort()
    .at(-1);
  const latestPoint = latestDate ? visiblePoints.find((point) => point.date === latestDate) : undefined;
  if (input.state.initialized === true && (hold || !latestPoint?.weekEnd)) {
    return { targets: null, candidates: [], state: { initialized: true } };
  }

  const candidates: Array<StrategyCandidate & { distance: Decimal }> = [];
  for (const [instrumentId, points] of Object.entries(input.series)) {
    checkAbort(signal);
    const visible = points.filter((point) => point.date <= input.asOf);
    const weeks = visible.filter((point) => point.weekEnd);
    const latestDay = visible.at(-1);
    if (weeks.length < 60) throw new Error(`EMA20 ${instrumentId} has fewer than 60 complete weekly closes`);
    if (!latestDay?.turnover) throw new Error(`EMA20 ${instrumentId} is missing latest complete-day turnover`);
    if (!latestDay.totalCap) throw new Error(`EMA20 ${instrumentId} is missing historical totalCap`);
    const turnover = nonNegative(latestDay.turnover, "turnover");
    const totalCap = nonNegative(latestDay.totalCap, "totalCap");
    if (!totalCap.gt(MIN_CAP)) {
      candidates.push({
        ...exclusion(instrumentId, "excluded: totalCap must be strictly greater than 20000000000 CNY"),
        distance: new Decimal(1e9),
      });
      continue;
    }
    if (!turnover.gt(MIN_TURNOVER)) {
      candidates.push({
        ...exclusion(instrumentId, "excluded: turnover must be strictly greater than 20000000 CNY"),
        distance: new Decimal(1e9),
      });
      continue;
    }
    const closes = weeks.map((point) => decimal(point.close, "weekly close"));
    const latestWeekEnd = visible.findIndex((point) => point.date === weeks.at(-1)!.date);
    const previousWeekEnd = visible.map((point) => point.date).lastIndexOf(weeks.at(-2)!.date);
    const latestWeekPoints = visible.slice(previousWeekEnd + 1, latestWeekEnd + 1);
    const low = latestWeekPoints.reduce(
      (minimum, point) => Decimal.min(minimum, decimal(point.low, "daily low")),
      new Decimal(Infinity),
    );
    const { current, previous } = ema20(closes);
    const close = closes.at(-1)!;
    if (!close.gt(current)) {
      candidates.push({
        ...exclusion(instrumentId, "excluded: latest weekly close is not above EMA20"),
        distance: new Decimal(1e9),
      });
      continue;
    }
    if (!current.gt(previous)) {
      candidates.push({
        ...exclusion(instrumentId, "excluded: EMA20 trend is not rising"),
        distance: new Decimal(1e9),
      });
      continue;
    }
    if (low.gt(current.mul("1.02")) || low.lt(current.mul("0.98"))) {
      candidates.push({
        ...exclusion(instrumentId, "excluded: latest weekly low is outside the inclusive EMA20 pullback band"),
        distance: new Decimal(1e9),
      });
      continue;
    }
    const distance = close.minus(current).abs().div(current);
    candidates.push({
      instrumentId,
      score: distance.toString(),
      reason: `selected: close ${close.toString()} above EMA20 ${current.toString()}, low within 98%-102% band`,
      distance,
    });
  }
  const selected = candidates
    .filter((candidate) => candidate.score !== undefined)
    .sort(
      (a, b) =>
        a.distance.comparedTo(b.distance) ||
        (a.instrumentId < b.instrumentId ? -1 : a.instrumentId > b.instrumentId ? 1 : 0),
    )
    .slice(0, MAX_CANDIDATES);
  const selectedIds = new Set(selected.map((candidate) => candidate.instrumentId));
  const ranked = candidates.map((candidate) =>
    selectedIds.has(candidate.instrumentId)
      ? {
          instrumentId: candidate.instrumentId,
          score: candidate.score,
          reason: candidate.reason,
          rank: selected.indexOf(candidate) + 1,
        }
      : {
          instrumentId: candidate.instrumentId,
          reason:
            candidate.score !== undefined ? "excluded: ranked below the top 10 candidates" : candidate.reason,
        },
  );
  // Distribute the indivisible remainder in rank order, preserving the total.
  const unit = new Decimal("0.000000000001");
  const base = selected.length
    ? TOTAL_WEIGHT.div(selected.length).toDecimalPlaces(12, Decimal.ROUND_DOWN)
    : new Decimal(0);
  const remainder = TOTAL_WEIGHT.minus(base.mul(selected.length)).div(unit).toNumber();
  const plan: StrategyPlan = {
    targets: selected.map((candidate, i) => ({
      instrumentId: candidate.instrumentId,
      weight: (i < remainder ? base.plus(unit) : base).toFixed(12),
    })),
    candidates: ranked,
    state: { initialized: true },
  };
  checkAbort(signal);
  return plan;
}
