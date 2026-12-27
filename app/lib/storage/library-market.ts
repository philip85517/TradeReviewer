import { verifiedSessionExclusion } from "../market/verified-nontrading";
import type { DatabaseSync } from "node:sqlite";
import type { CoverageStatus, DailyCandleRecord, SupportedMarket } from "../market/contracts";
import { normalizeProviderLatestTails, reconcileDailyCoverage } from "../market/coverage-tail";
import { coverageStatusForDateRange } from "../market/sync-status";
import { selectTradeLibraryMarket } from "../trades/library";
import { getSqliteStore } from "./sqlite-store";

export type LibraryMarketRequest = {
  id: string;
  market: string;
  currency: string;
  startDate: string;
  endDate: string;
};

export type LibraryMarketResult = LibraryMarketRequest & {
  dailyStatus: CoverageStatus;
  hasDaily: boolean;
  hasCoverage: boolean;
  latest: DailyCandleRecord | null;
  holding: DailyCandleRecord | null;
};

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
function validDate(value: unknown): value is string {
  return typeof value === "string" && datePattern.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

export function parseLibraryMarketRequest(body: unknown): LibraryMarketRequest[] | undefined {
  if (!body || typeof body !== "object" || !("items" in body)) return;
  const { items } = body;
  if (!Array.isArray(items) || items.length < 1 || items.length > 8) return;
  const seen = new Set<string>();
  const requests: LibraryMarketRequest[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return;
    const { id, market, currency, startDate, endDate } = item;
    if (typeof id !== "string" || !id.trim() || seen.has(id) ||
        typeof market !== "string" || !market.trim() ||
        typeof currency !== "string" || !currency.trim() ||
        !validDate(startDate) || !validDate(endDate) || startDate > endDate) return;
    seen.add(id);
    requests.push({ id, market, currency, startDate, endDate });
  }
  return requests;
}

// Preserve failures from the original daily DTO mapper even for older, unselected
// bars. Volume alone has a non-string fallback in mapDailyCandleRow.
const dateProjection = `
  SELECT CASE WHEN typeof(instrument_id)='text' AND typeof(date)='text'
    AND typeof(adjustment_mode)='text' AND typeof(open)='text' AND typeof(high)='text'
    AND typeof(low)='text' AND typeof(close)='text' AND typeof(currency)='text'
    AND typeof(provider)='text' AND typeof(provider_symbol)='text' AND typeof(fetched_at)='text'
    THEN date END AS tradingDate
  FROM daily_candles WHERE instrument_id=? AND date>=? AND date<=? ORDER BY instrument_id,date`;

export function readLibraryMarket(db: DatabaseSync, items: readonly LibraryMarketRequest[]): (LibraryMarketResult | null)[] {
  const store = getSqliteStore(db);
  const dates = db.prepare(dateProjection);
  const owned = !db.isTransaction;
  if (owned) db.exec("BEGIN");
  try {
    return items.map(request => {
      try {
        const { id, market, currency, startDate, endDate } = request;
        const exchange = market.toUpperCase() as SupportedMarket;
        if (!["CN-SH", "CN-SZ", "HK", "US"].includes(exchange)) return null;
        const stored = store.getInstrumentMetadata([id])[0];
        if (stored?.id !== id) return null;
        // The canonical summary takes its currency from the first execution.
        const instrument = { ...stored, market, currency };
        // The original 1D endpoint also reads this, even for dailyOnly.
        store.getIntervalCoverage(id, "1D");
        const coverage = store.getCoverageSegments(id);
        const rows = dates.all(id, startDate, endDate) as { tradingDate: string }[];
        const day = rows.at(-1)?.tradingDate;
        const uniqueDates = rows.every(({ tradingDate }, i) =>
          typeof tradingDate === "string" && datePattern.test(tradingDate) && tradingDate !== rows[i - 1]?.tradingDate);
        const last = day && uniqueDates ? store.getDailyCandles(id, day, day) : [];
        let picked = selectTradeLibraryMarket(instrument, last);
        let calendar: Pick<DailyCandleRecord, "tradingDate">[] = rows;
        if (rows.length && (last.length !== 1 || !picked.holdingCandle)) {
          // Multiple adjustment modes, malformed dates or an unusable last
          // price require the original ordered scan for both independent marks.
          const daily = store.getDailyCandles(id, startDate, endDate);
          calendar = daily;
          picked = selectTradeLibraryMarket(instrument, daily);
        }
        const exclude = verifiedSessionExclusion(instrument, request);
        const normalized = normalizeProviderLatestTails(exchange,
          reconcileDailyCoverage(exchange, request, coverage, calendar, exclude), calendar, exclude);
        return {
          ...request,
          dailyStatus: coverageStatusForDateRange(request, normalized),
          hasDaily: calendar.length > 0,
          hasCoverage: normalized.length > 0,
          latest: picked.latestCandle ?? null,
          holding: picked.holdingCandle ?? null,
        };
      } catch {
        // Keep the original per-instrument read and its error semantics available.
        return null;
      }
    });
  } finally {
    if (owned) db.exec("ROLLBACK");
  }
}
