import { expectedTradingDates } from "./calendar";
import type {
  CoverageSegment,
  DailyCandleRecord,
  SupportedMarket,
} from "./contracts";
import type { DateRange } from "./coverage-planner";
import type { SessionExclusion } from "./verified-nontrading";

function expectedSessions(
  market: SupportedMarket,
  startDate: string,
  endDate: string,
  excludeSession?: SessionExclusion,
) {
  return expectedTradingDates(market, startDate, endDate).filter(
    (date) => !excludeSession?.(date),
  );
}

/** Coverage metadata must not claim a session for which no bar is stored. */
export function reconcileDailyCoverage(
  market: SupportedMarket, required: DateRange,
  coverage: CoverageSegment[], candles: readonly Pick<DailyCandleRecord, "tradingDate">[],
  excludeSession?: SessionExclusion,
) {
  const dates = new Set(candles.map(c => c.tradingDate));
  return coverage.map(segment => {
    if (segment.status !== "complete") return segment;
    const start = segment.startDate > required.startDate ? segment.startDate : required.startDate;
    const end = segment.endDate < required.endDate ? segment.endDate : required.endDate;
    if (start > end) return segment;
    try {
      const missing = expectedSessions(market, start, end, excludeSession).filter(date => !dates.has(date));
      return missing.length ? { ...segment, status: "partial" as const, missingTradingDates: missing, reason: undefined } : segment;
    } catch {
      return segment;
    }
  });
}

/** Short missing suffixes get a pending-tail label, never a completeness claim. */
export const MAX_PROVIDER_LATEST_TAIL_DATES = 5;

/**
 * The legacy reason name is retained for persisted records. It means pending
 * tail only: neither these dates nor their count prove provider availability.
 * A missing date is only reclassified when every missing session is after the
 * last candle already stored for that requested segment.
 */
export function normalizeProviderLatestTails(
  market: SupportedMarket,
  coverage: CoverageSegment[],
  candles: readonly Pick<DailyCandleRecord, "tradingDate">[],
  excludeSession?: SessionExclusion,
) {
  return coverage.map((segment) => {
    if (excludeSession && segment.status === "partial") {
      try {
        const calendarDates = expectedTradingDates(
          market,
          segment.startDate,
          segment.endDate,
        );
        if (
          calendarDates.length > 0 &&
          calendarDates.every((date) => excludeSession(date))
        ) {
          return {
            ...segment,
            status: "complete" as const,
            actualEndDate: undefined,
            missingTradingDates: [],
            reason: undefined,
          };
        }
      } catch {
        // Preserve the existing conservative status when the calendar does
        // not cover the persisted segment.
      }
    }
    const excludedMissingDates = excludeSession
      ? segment.missingTradingDates.filter((date) => excludeSession(date))
      : [];
    const sanitized = excludedMissingDates.length > 0
      ? {
          ...segment,
          missingTradingDates: segment.missingTradingDates.filter(
            (date) => !excludeSession!(date),
          ),
        }
      : segment;
    if (
      excludedMissingDates.length > 0 &&
      sanitized.status === "partial" &&
      sanitized.missingTradingDates.length === 0 &&
      (sanitized.reason === undefined || sanitized.reason === "provider-latest-available")
    ) {
      try {
        const expected = expectedSessions(
          market,
          sanitized.startDate,
          sanitized.endDate,
          excludeSession,
        );
        const candleDates = new Set(
          candles
            .filter(
              (candle) =>
                candle.tradingDate >= sanitized.startDate &&
                candle.tradingDate <= sanitized.endDate,
            )
            .map((candle) => candle.tradingDate),
        );
        const actualMissing = expected.filter((date) => !candleDates.has(date));
        if (actualMissing.length > 0) {
          return { ...sanitized, missingTradingDates: actualMissing };
        }
        return {
          ...sanitized,
          status: "complete" as const,
          actualEndDate: undefined,
          reason: undefined,
        };
      } catch {
        return sanitized;
      }
    }
    if (
      sanitized.status !== "partial" ||
      sanitized.reason !== undefined ||
      sanitized.missingTradingDates.length === 0 ||
      sanitized.missingTradingDates.length > MAX_PROVIDER_LATEST_TAIL_DATES
    ) {
      return sanitized;
    }

    let expectedDates: string[];
    try {
      expectedDates = expectedSessions(
        market,
        segment.startDate,
        segment.endDate,
        excludeSession,
      );
    } catch {
      return sanitized;
    }

    const candleDates = new Set(
      candles
        .filter(
          (candle) =>
            candle.tradingDate >= segment.startDate &&
            candle.tradingDate <= segment.endDate,
        )
        .map((candle) => candle.tradingDate),
    );
    const missingTradingDates = expectedDates.filter(
      (date) => !candleDates.has(date),
    );
    const actualEndDate = [...candleDates].sort().at(-1);
    if (
      actualEndDate === undefined ||
      missingTradingDates.length === 0 ||
      missingTradingDates.length > MAX_PROVIDER_LATEST_TAIL_DATES ||
      !missingTradingDates.every((date) => date > actualEndDate)
    ) {
      return sanitized;
    }

    return {
      ...sanitized,
      actualEndDate,
      missingTradingDates,
      reason: "provider-latest-available",
    };
  });
}
