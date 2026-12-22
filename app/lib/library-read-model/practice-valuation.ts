import type { DatabaseSync } from "node:sqlite";
import Decimal from "decimal.js";
import type { Fact, Money } from "../simulation-library/contracts";
import { marketTradingDate } from "../market/trading-date";
import type { Model, Raw } from "./business-practice-builder";

const D = Decimal.clone({ precision: 100 });
const known = <T>(value: T): Fact<T> => ({ state: "known", value });
const missing = () => ({
  state: "unknown" as const,
  reasonCode: "missing-end-price",
  reason: "存在未平仓持仓，缺少期末行情",
});
const money = (amount: Decimal.Value, currency: string): Money =>
  known({ amount: new D(amount).toString(), currency });

function sourceCalendarDate(timestamp: string, timeZone: string) {
  const values = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

function validCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function missingValuation(model: Model, endTradingDate: string): Model {
  return {
    ...model,
    row: {
      ...model.row,
      net: missing(),
    },
    endTradingDate,
    endValuation: missing(),
    unrealizedGross: missing(),
  };
}

function endingDate(last: Raw, market: string): string {
  const bareCalendarDate = /^\d{4}-\d{2}-\d{2}$/.test(last.executed_at);
  const source = JSON.parse(last.evidence_json).source;
  if (!bareCalendarDate && source.timePrecision !== "date-only") return marketTradingDate(last.executed_at, market);
  const calendarDates: string[] = [];
  if (bareCalendarDate) {
    if (!validCalendarDate(last.executed_at)) throw new RangeError("Date-only timestamp has an invalid calendar date");
    calendarDates.push(last.executed_at);
  }
  for (const value of [source.tradingDate, source.marketCalendarDate]) {
    if (value === undefined) continue;
    if (!validCalendarDate(value)) throw new RangeError("Date-only timestamp has an invalid source calendar date");
    calendarDates.push(value);
  }
  if (typeof source.sourceTimestampText === "string" && /^\d{4}-\d{2}-\d{2}$/.test(source.sourceTimestampText)) {
    if (!validCalendarDate(source.sourceTimestampText)) throw new RangeError("Date-only timestamp has an invalid source calendar date");
    calendarDates.push(source.sourceTimestampText);
  }
  // TradingView stores a date-only fill as midnight in the source timezone.
  if (!bareCalendarDate && source.sourceTimezone) calendarDates.push(sourceCalendarDate(last.executed_at, source.sourceTimezone));
  if (!calendarDates.length) throw new RangeError("Date-only timestamp has no source calendar date");
  const calendarDate = calendarDates[0]!;
  if (calendarDates.some((value) => value !== calendarDate)) {
    throw new RangeError("Date-only timestamp has conflicting source calendar dates");
  }
  return calendarDate;
}

export function readEndingClose(
  db: DatabaseSync,
  instrumentId: string,
  tradingDate: string,
  currency: string,
) {
  const candle = db.prepare(`SELECT close FROM daily_candles
    WHERE instrument_id=? AND date=? AND adjustment_mode='raw' AND currency=?
    LIMIT 1`).get(instrumentId, tradingDate, currency) as { close: string } | undefined;
  if (!candle) return null;
  try {
    const close = new D(candle.close);
    return close.isFinite() && close.gt(0) ? close.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Apply the historical end-of-practice close to an open-tail model.
 *
 * The candle lookup is intentionally exact: instrument, market date, raw
 * adjustment mode, and settlement currency all participate in the key.  No
 * latest-price fallback is allowed here because the practice result must not
 * change with present-day quotes.
 */
export function applyPracticeEndingValuation(
  db: DatabaseSync,
  model: Model,
  rows: readonly Raw[],
): Model {
  const quantity = model.row.openQuantity;
  const currency = rows[0]?.currency;
  if (quantity.state === "unknown" || !currency) {
    const unavailable = { state: "unknown", reasonCode: "missing-open-quantity", reason: "持仓信息不完整，无法判断估值需求" } as const;
    return { ...model, endValuation: unavailable, unrealizedGross: unavailable };
  }
  if (new D(quantity.value).isZero()) {
    return {
      ...model,
      endValuation: { state: "unknown", reasonCode: "no-open-position", reason: "无未平仓持仓，无需估值" },
      unrealizedGross: money(0, currency),
    };
  }

  const last = rows.reduce((a, b) => Date.parse(a.executed_at) > Date.parse(b.executed_at) ? a : b);
  let endTradingDate: string;
  try {
    endTradingDate = endingDate(last, model.row.instrument.market);
  } catch {
    // A malformed timezone cannot establish which historical close to use.
    return missingValuation(model, "");
  }
  const closeValue = readEndingClose(db, model.row.instrument.id, endTradingDate, currency);
  if (closeValue === null) {
    return missingValuation(model, endTradingDate);
  }
  const close = new D(closeValue);
  // Only validated, unmatched entries reach this stage. Pair fees and
  // retained entry fees are disjoint and must each be deducted once.
  let gross = new D(0);
  for (const entry of model.openEntries ?? []) {
    const change = close.minus(entry.price).mul(entry.quantity);
    gross = entry.side === "buy" ? gross.plus(change) : gross.minus(change);
  }
  const closedNet = model.gross.state === "known" && model.fees.state === "known"
    ? new D(model.gross.value.amount).minus(model.fees.value.amount)
    : null;
  const retainedFees = model.openFees.state === "known" ? new D(model.openFees.value.amount) : null;
  const practiceNet = closedNet && retainedFees ? closedNet.plus(gross).minus(retainedFees) : null;
  const row = practiceNet
    ? {
        ...model.row,
        net: money(practiceNet, currency),
      }
    : model.row;
  return {
    ...model,
    row,
    endTradingDate,
    endValuation: known({ price: close.toString(), currency, barEnd: endTradingDate }),
    unrealizedGross: money(gross, currency),
  };
}
