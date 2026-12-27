import type { CoverageSegment, SupportedMarket } from "./contracts";
import { CalendarOutOfRangeError, expectedTradingDates } from "./calendar";
import type { SessionExclusion } from "./verified-nontrading";

export type DateRange = {
  startDate: string;
  endDate: string;
};

export type CoverageGapPlanOptions = {
  /** Retry a provider-latest tail during an explicit user-triggered update. */
  retryLatestAvailable?: boolean;
  /**
   * Allow named gaps to join across dates only when the caller has proved
   * every intervening date is a non-trading date.
   */
  mergeAcrossNonTradingDates?: (leftEndDate: string, rightStartDate: string) => boolean;
  /** Dates confirmed to have no trading session for this instrument. */
  excludeSession?: SessionExclusion;
  /** Market calendar used to recognize a wholly excluded natural-date gap. */
  market?: SupportedMarket;
};

function shiftDate(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function isWeekday(date: string) {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day !== 0 && day !== 6;
}

function mergeCoverageRanges(
  coverage: CoverageSegment[],
  statuses: CoverageSegment["status"][],
) {
  const sorted = coverage
    .filter((segment) => statuses.includes(segment.status))
    .map(({ startDate, endDate }) => ({ startDate, endDate }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const merged: DateRange[] = [];
  for (const segment of sorted) {
    const previous = merged.at(-1);
    if (
      previous &&
      segment.startDate <= shiftDate(previous.endDate, 1)
    ) {
      if (segment.endDate > previous.endDate) {
        previous.endDate = segment.endDate;
      }
    } else {
      merged.push({ ...segment });
    }
  }
  return merged;
}

export function planCoverageGaps(
  required: DateRange,
  coverage: CoverageSegment[],
  options: CoverageGapPlanOptions = {},
) {
  let gaps: DateRange[] = [{ ...required }];

  for (const cached of mergeCoverageRanges(coverage, ["complete", "partial"])) {
    gaps = gaps.flatMap((gap) => {
      if (
        cached.endDate < gap.startDate ||
        cached.startDate > gap.endDate
      ) {
        return [gap];
      }
      const remaining: DateRange[] = [];
      if (cached.startDate > gap.startDate) {
        remaining.push({
          startDate: gap.startDate,
          endDate: shiftDate(cached.startDate, -1),
        });
      }
      if (cached.endDate < gap.endDate) {
        remaining.push({
          startDate: shiftDate(cached.endDate, 1),
          endDate: gap.endDate,
        });
      }
      return remaining;
    });
  }

  const completeCoverage = mergeCoverageRanges(coverage, ["complete"]);
  const namedMissingDates = coverage
    .filter((segment) => segment.status === "partial")
    .filter(
      (segment) =>
        options.retryLatestAvailable !== false ||
        segment.reason !== "provider-latest-available",
    )
    .flatMap((segment) => segment.missingTradingDates)
    .filter(
      (date) =>
        date >= required.startDate &&
        date <= required.endDate &&
        !options.excludeSession?.(date) &&
        !completeCoverage.some(
          (segment) =>
            date >= segment.startDate && date <= segment.endDate,
        ),
    )
    .map((date) => ({ startDate: date, endDate: date }));

  const mergedGaps: DateRange[] = [];
  for (const gap of [...gaps, ...namedMissingDates].sort((a, b) =>
    a.startDate.localeCompare(b.startDate),
  )) {
    const previous = mergedGaps.at(-1);
    const adjacent = previous && gap.startDate <= shiftDate(previous.endDate, 1);
    const bridgedByCalendar = previous &&
      gap.startDate <= shiftDate(previous.endDate, 500) &&
      options.mergeAcrossNonTradingDates?.(previous.endDate, gap.startDate);
    if (previous && (adjacent || bridgedByCalendar)) {
      if (gap.endDate > previous.endDate) previous.endDate = gap.endDate;
    } else {
      mergedGaps.push({ ...gap });
    }
  }

  return mergedGaps.flatMap((gap) => {
    if (options.excludeSession && options.market) {
      try {
        const expected = expectedTradingDates(
          options.market,
          gap.startDate,
          gap.endDate,
        );
        if (expected.length > 0 && expected.every(options.excludeSession)) {
          return [];
        }
      } catch (error) {
        if (!(error instanceof CalendarOutOfRangeError)) throw error;
      }
    }
    if (options.excludeSession && !options.market) {
      const weekdays: string[] = [];
      for (
        let date = gap.startDate;
        date <= gap.endDate;
        date = shiftDate(date, 1)
      ) {
        if (isWeekday(date)) weekdays.push(date);
      }
      if (weekdays.length > 0 && weekdays.every(options.excludeSession)) {
        return [];
      }
    }
    const chunks: DateRange[] = [];
    let startDate = gap.startDate;
    while (startDate <= gap.endDate) {
      const endDate = [
        shiftDate(startDate, 499),
        gap.endDate,
      ].sort()[0];
      chunks.push({ startDate, endDate });
      startDate = shiftDate(endDate, 1);
    }
    return chunks;
  });
}
