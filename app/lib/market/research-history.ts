import "server-only";
import Decimal from "decimal.js";
import type { DailyCandleRecord, SupportedMarket } from "./contracts";
import { strictInstant, type ResearchCalendar } from "./research-calendar";
import { marketTimeZone } from "./trading-date";

// Publication evidence belongs to each revision, not to the import batch.
type Evidence = { publicAt: string; fetchedAt: string; revision: string; evidence: string };
type Identity = Evidence & { effective: string; symbol: string; listed: boolean; member: boolean };
type Report = Evidence & { period: string; field: string; value: string };
type Bar = Evidence &
  Pick<DailyCandleRecord, "tradingDate" | "currency" | "low" | "close" | "adjustmentMode"> & {
    high?: string;
    turnover?: string;
    totalCap?: string;
    historicalShareBasis?: string;
  };
type Opening = Evidence & {
  date: string;
  open?: string;
  lot: number;
  maxVolume: number;
  status: "trading" | "suspended" | "limit-up" | "limit-down" | "delisted";
  actions: Array<
    { type: "split"; factor: number } | { type: "dividend"; amount: string; eligibleQuantity: number }
  >;
};
type History = { id: string; membership: Identity[]; reports: Report[]; bars: Bar[]; openings: Opening[] };

// No provider currently supplies the required point-in-time proof. A raw cache
// row is deliberately NOT an admissible source, even with complete coverage.
export type ResearchSource = {
  kind: "fixture";
  source: string;
  version: string;
  authorization: "test-only";
  market: SupportedMarket;
  currency: string;
  universe: "historical" | "imported";
  calendarVersion: string;
  calendar: ResearchCalendar;
  executionVersion: string;
  instruments: History[];
};

function requireDate(value: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value) || new Date(value).toISOString().slice(0, 10) !== value)
    throw new Error("Invalid observation date");
}
function amount(value: string, zero = false) {
  if (typeof value !== "string" || !/^\d+(\.\d+)?$/.test(value) || (!zero && new Decimal(value).isZero()))
    throw new Error("Invalid raw price or amount");
}
function index<T extends Evidence>(rows: T[], key: (row: T) => string, instant: (value: string) => number) {
  const groups = new Map<string, Array<{ at: number; row: T }>>();
  for (const row of rows) {
    const at = instant(row.publicAt);
    if (!row.evidence?.trim() || !row.revision?.trim() || instant(row.fetchedAt) < at)
      throw new Error("Unproven historical revision");
    const id = key(row);
    const group = groups.get(id) ?? [];
    if (group.some((v) => v.at === at || v.row.revision === row.revision)) throw new Error("Ambiguous revision");
    group.push({ at, row });
    groups.set(id, group);
  }
  for (const group of groups.values()) group.sort((a, b) => b.at - a.at);
  return {
    get: (id: string, t: number) => groups.get(id)?.find((v) => v.at <= t)?.row,
    keys: [...groups.keys()].sort(),
  };
}

export function historyIndex(source: ResearchSource) {
  if (
    source.kind !== "fixture" ||
    source.authorization !== "test-only" ||
    ![source.source, source.version, source.calendarVersion, source.executionVersion].every((v) => v?.trim()) ||
    !["historical", "imported"].includes(source.universe) ||
    { "CN-SH": "CNY", "CN-SZ": "CNY", US: "USD", HK: "HKD" }[source.market] !== source.currency
  )
    throw new Error("No authorized historical source or currency");
  if (source.calendar.timeZone !== marketTimeZone(source.market))
    throw new Error("Calendar time zone does not match market");
  const times = new Map<string, number>();
  function instant(value: string) {
    let t = times.get(value);
    if (t === undefined) {
      t = strictInstant(value);
      times.set(value, t);
    }
    return t;
  }
  const sessions = source.calendar.sessions.map((s) => ({
    ...s,
    open: instant(s.openAt),
    close: instant(s.closeAt),
  }));
  const dates = new Map(sessions.map((s, i) => [s.date, i]));
  const histories = new Map<string, ReturnType<typeof build>>();
  function build(h: History) {
    if (
      !/^[A-Za-z0-9:._-]+$/.test(h.id) ||
      h.id in Object.prototype ||
      histories.has(h.id) ||
      !h.membership.length
    )
      throw new Error("Invalid or duplicate instrument identity");
    const members = index(
      h.membership,
      (m) => {
        requireDate(m.effective);
        if (!m.symbol.trim() || typeof m.listed !== "boolean" || typeof m.member !== "boolean")
          throw new Error("Unknown listing status");
        return m.effective;
      },
      instant,
    );
    members.keys.reverse();
    const reports = index(
      h.reports,
      (r) => {
        requireDate(r.period);
        if (!r.field.trim() || !r.value.trim()) throw new Error("Invalid disclosure");
        return JSON.stringify([r.period, r.field]);
      },
      instant,
    );
    const bars = index(
      h.bars,
      (b) => {
        const i = dates.get(b.tradingDate);
        if (
          i === undefined ||
          instant(b.publicAt) < sessions[i].close ||
          b.currency !== source.currency ||
          b.adjustmentMode !== "raw"
        )
          throw new Error("Unverified bar basis or close time");
        amount(b.close);
        amount(b.low);
        if (new Decimal(b.low).gt(b.close)) throw new Error("Invalid low");
        if (b.high !== undefined) {
          amount(b.high);
          if (new Decimal(b.high).lt(b.close)) throw new Error("Invalid high");
        }
        if (b.turnover !== undefined) amount(b.turnover, true);
        if (b.totalCap !== undefined) {
          amount(b.totalCap, true);
          if (!b.historicalShareBasis?.trim()) throw new Error("Missing historical share basis");
        }
        return b.tradingDate;
      },
      instant,
    );
    const openings = index(
      h.openings,
      (o) => {
        const i = dates.get(o.date);
        if (i === undefined) throw new Error("Opening outside calendar");
        // The sample clock treats openAt as the price event. Restrictions
        // without a price (e.g. a suspension notice) can be known earlier.
        if (o.open !== undefined && instant(o.publicAt) < sessions[i].open)
          throw new Error("Opening price precedes the modeled price event");
        return o.date;
      },
      instant,
    );
    function identity(date: string, t: number) {
      for (const key of members.keys) {
        if (key > date) continue;
        const m = members.get(key, t);
        if (m) return m;
      }
    }
    return { identity, bars, reports, openings };
  }
  for (const h of source.instruments) histories.set(h.id, build(h));
  const ids = [...histories.keys()].sort();

  function visible(id: string, t: number, limit: number, last: number, localDate: string) {
    const h = histories.get(id)!;
    const identity = h.identity(localDate, t);
    if (!identity?.listed || !identity.member) return;
    const series = [];
    let suspended = 0;
    // Earlier raw prices stay intact. Only signals use splits that actually
    // took effect by this cutoff. Dividend cash belongs to the ledger.
    let factor = 1;
    for (let i = last; i >= Math.max(0, last - limit + 1); i--) {
      const { date, weekEnd, open } = sessions[i];
      if (!h.identity(date, t)?.listed) continue;
      const opening = h.openings.get(date, open);
      const bar = h.bars.get(date, t);
      if (!bar && opening?.status !== "suspended") continue;
      if (!Array.isArray(opening?.actions)) throw new Error("Unknown corporate actions for " + id + " " + date);
      if (opening.status === "suspended") suspended++;
      else if (bar) {
        const { close, high, low, turnover, totalCap } = bar;
        if (opening.open !== undefined && high !== undefined) {
          amount(opening.open);
          if (new Decimal(opening.open).gt(high) || new Decimal(opening.open).lt(low))
            throw new Error("Open outside reported range");
        }
        const adjusted = (price: string) => (factor === 1 ? price : new Decimal(price).div(factor).toFixed());
        series.push({
          date,
          weekEnd,
          close,
          low,
          open: opening.open,
          high,
          signalClose: adjusted(close),
          signalLow: adjusted(low),
          turnover,
          totalCap,
        });
      }
      for (const action of opening.actions) {
        if (action.type === "split") {
          factor *= action.factor;
          if (!Number.isSafeInteger(factor) || factor < 1) throw new Error("Unverified split");
        } else if (action.type !== "dividend") throw new Error("Unknown action");
      }
    }
    series.reverse();
    const reports = h.reports.keys.flatMap((key) => {
      const r = h.reports.get(key, t);
      return r
        ? [{ period: r.period, field: r.field, value: r.value, publicAt: r.publicAt, revision: r.revision }]
        : [];
    });
    return { symbol: identity.symbol, series, reports, suspended };
  }
  function projection(
    at: string,
    exclude: string[],
    limit = sessions.length,
    gaps?: Array<{ id: string; reason: string }>,
  ) {
    const t = strictInstant(at);
    const last = sessions.findLastIndex((s) => s.close <= t);
    const localDate = new Date(t).toLocaleDateString("sv-SE", { timeZone: source.calendar.timeZone });
    const result: Record<string, NonNullable<ReturnType<typeof visible>>> = {};
    for (const id of ids) {
      if (exclude.includes(id)) continue;
      try {
        const row = visible(id, t, limit, last, localDate);
        if (row) result[id] = row;
      } catch (error) {
        if (!gaps || !(error instanceof Error)) throw error;
        gaps.push({ id, reason: error.message });
      }
    }
    return result;
  }
  function tradingDay(id: string, date: string) {
    const h = histories.get(id)!;
    const s = sessions[dates.get(date)!];
    const opening = h.openings.get(date, s.open);
    const close = h.bars.get(date, s.close)?.close;
    if (
      !h.identity(date, s.open)?.listed ||
      !opening ||
      !Array.isArray(opening.actions) ||
      !["trading", "suspended", "limit-up", "limit-down"].includes(opening.status) ||
      (opening.status !== "suspended" && (!opening.open || !close))
    )
      throw new Error("Missing tradability, action or raw quote evidence: " + id + " " + date);
    return { opening, close };
  }
  function hasMarketData(date: string, eligible: string[]) {
    const s = sessions[dates.get(date)!];
    return eligible.some((id) => {
      const h = histories.get(id)!;
      const o = h.openings.get(date, s.open);
      return o && (o.status === "suspended" || h.bars.get(date, s.close));
    });
  }
  return { sessions, projection, tradingDay, hasMarketData };
}

// Preflight the current shared daily cache. Never infer missing historical
// metadata from an adjustment flag, OHLCV, or the wall clock of an import.
export function inspectDailyCache(rows: readonly DailyCandleRecord[]) {
  const dates = rows.map((row) => row.tradingDate).sort();
  return {
    runnable: false as const,
    providers: [...new Set(rows.map((row) => row.provider))].sort(),
    instruments: new Set(rows.map((row) => row.instrumentId)).size,
    range: [dates[0], dates.at(-1)],
    count: rows.length,
    quality: {
      reproducible: "mutable",
      knowledge: "no-publication-revisions",
      universe: "no-dated-membership",
      execution: "no-opening-evidence",
    },
    missing: [
      "authorization",
      "session-calendar",
      "publication-history",
      "historical-identity",
      "reported-turnover",
      "historical-total-cap",
      "corporate-actions",
      "opening-status",
      "lot",
      "liquidity",
    ],
  };
}
