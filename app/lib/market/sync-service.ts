import type {
  CoverageSegment,
  DailyCandleRequest,
  DailyCandleRecord,
  MarketDataProviderId,
  ProviderResult,
  SupportedMarket,
} from "./contracts";
import {
  planCoverageGaps,
  type DateRange,
} from "./coverage-planner";
import {
  CalendarOutOfRangeError,
  expectedTradingDates,
} from "./calendar";
import { coverageStatusForDateRange } from "./sync-status";
import {
  MAX_PROVIDER_LATEST_TAIL_DATES,
  normalizeProviderLatestTails,
  reconcileDailyCoverage,
} from "./coverage-tail";
import { validateProviderCandles } from "./validation";
import type { MarketDataSyncStatus } from "./sync-status";
import { canonicalInstrumentId } from "../instruments/display-name";
import type { MarketDataRepository } from "../storage/market-data-repository";
import type { SessionExclusion } from "./verified-nontrading";
import { isArchivedGap } from "./archived-gap";

export type SyncMarketDataOptions = {
  instrumentId: string;
  symbol: string;
  market: SupportedMarket;
  currency: string;
  required: DateRange;
  repository: Pick<MarketDataRepository,"getDailyCandles"|"getCoverage"|"getProviderSymbol"|"commitSyncResult">;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
  retryUnavailable?: boolean;
  excludeSession?: SessionExclusion;
};

type RouteResult = ProviderResult & {
  adjustmentMode: "raw";
  request: DailyCandleRequest;
};

class DailyRouteIdentityError extends Error {}

type DailySyncFailureCode =
  | MarketDataSyncStatus
  | "source-timeout"
  | "provider-history-limit"
  | "no-data";

export type MarketDataFailedRange = {
  /** Inclusive range that was sent to the market-data route. */
  start: string;
  end: string;
  code: string;
  message: string;
};

export type MarketDataSyncErrorDetail = {
  code: string;
  message: string;
  failedCount: number;
  failedRanges: MarketDataFailedRange[];
};

export class MarketDataSyncError extends Error {
  constructor(
    readonly code: DailySyncFailureCode,
    message: string,
    readonly failedRanges: MarketDataFailedRange[] = [],
  ) {
    super(message);
    this.name = "MarketDataSyncError";
  }
}

function isAbortError(error: unknown) {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function failureMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function failedRange(
  range: DateRange,
  code: string,
  message: string,
): MarketDataFailedRange {
  return {
    start: range.startDate,
    end: range.endDate,
    code,
    message,
  };
}

function failureDetail(
  failures: readonly MarketDataFailedRange[],
): MarketDataSyncErrorDetail | undefined {
  if (failures.length === 0) return undefined;
  const messages = [...new Set(failures.map((failure) => failure.message))];
  const message = failures.length === 1
    ? `${failures[0]!.message}（${failures[0]!.start} 至 ${failures[0]!.end}）`
    : `${failures.length} 个日线区间更新失败（${failures
        .map((failure) => `${failure.start} 至 ${failure.end}`)
        .join("、")}）：${messages.join("；")}`;
  return {
    code: failures[0]!.code,
    message,
    failedCount: failures.length,
    failedRanges: [...failures],
  };
}

function isHardFailure(code: string) {
  return !["provider-history-limit", "no-data"].includes(code);
}

function missingTradingDatesForRange(
  market: SupportedMarket,
  range: DateRange,
  excludeSession?: SessionExclusion,
) {
  try {
    return expectedTradingDates(market, range.startDate, range.endDate).filter(
      (date) => !excludeSession?.(date),
    );
  } catch (error) {
    if (error instanceof CalendarOutOfRangeError) return [];
    throw error;
  }
}

function failedCoverageSegment(
  market: SupportedMarket,
  range: DateRange,
  code: string,
  excludeSession?: SessionExclusion,
) {
  return {
    ...range,
    status: "partial" as const,
    fetchedAt: new Date().toISOString(),
    missingTradingDates: missingTradingDatesForRange(market, range, excludeSession),
    reason: code,
  };
}

function isDailyRouteIdentityError(error: unknown): boolean {
  return error instanceof DailyRouteIdentityError;
}

function isDailySyncFailureCode(value: unknown): value is DailySyncFailureCode {
  return (
    value === "source-rate-limited" ||
    value === "source-forbidden" ||
    value === "source-unavailable" ||
    value === "invalid-response" ||
    value === "source-timeout" ||
    value === "provider-history-limit" ||
    value === "no-data"
  );
}

function isProvider(value: unknown): value is MarketDataProviderId {
  return value === "tencent" || value === "eastmoney" || value === "yahoo" || value === "sina" || value === "baidu" || value === "tiger" || value === "baostock";
}

function shiftDate(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function nonTradingDateBridge(
  market: SupportedMarket,
  required: DateRange,
  excludeSession?: SessionExclusion,
) {
  let tradingDates: Set<string>;
  try {
    tradingDates = new Set(
      expectedTradingDates(market, required.startDate, required.endDate).filter(
        (date) => !excludeSession?.(date),
      ),
    );
  } catch (error) {
    if (error instanceof CalendarOutOfRangeError) return undefined;
    throw error;
  }
  return (leftEndDate: string, rightStartDate: string) => {
    for (
      let date = shiftDate(leftEndDate, 1);
      date < rightStartDate;
      date = shiftDate(date, 1)
    ) {
      if (tradingDates.has(date)) return false;
    }
    return true;
  };
}

function hasCoverageFailureInRange(
  coverage: Awaited<ReturnType<MarketDataRepository["getCoverage"]>>,
  required: DateRange,
) {
  return coverage.some(
    (segment) =>
      segment.status === "partial" &&
      segment.startDate <= required.endDate &&
      segment.endDate >= required.startDate &&
      segment.reason !== undefined &&
      segment.reason !== "provider-latest-available",
  );
}

function isArchivedDailySegment(segment: CoverageSegment) {
  if (
    segment.status !== "partial" ||
    segment.startDate !== segment.endDate ||
    segment.missingTradingDates.length !== 1 ||
    segment.missingTradingDates[0] !== segment.startDate ||
    !isArchivedGap(segment.archive) ||
    segment.archive.keys.length !== 1
  ) return false;
  return segment.archive.keys[0] === segment.startDate;
}

export function retainCoveragePart(
  segment: Awaited<
    ReturnType<MarketDataRepository["getCoverage"]>
  >[number],
  startDate: string,
  endDate: string,
) {
  const missingTradingDates = segment.missingTradingDates.filter(
    (date) => date >= startDate && date <= endDate,
  );
  const resolvedPartial =
    segment.status === "partial" &&
    (segment.reason === undefined ||
      segment.reason === "provider-latest-available") &&
    missingTradingDates.length === 0;
  return {
    ...segment,
    startDate,
    endDate,
    actualEndDate:
      segment.actualEndDate !== undefined &&
      segment.actualEndDate >= startDate &&
      segment.actualEndDate <= endDate
        ? segment.actualEndDate
        : undefined,
    status: resolvedPartial ? ("complete" as const) : segment.status,
    missingTradingDates,
    reason:
      resolvedPartial ||
      (segment.reason === "provider-latest-available" &&
        missingTradingDates.length === 0)
        ? undefined
        : segment.reason,
  };
}

export function preserveCoverageOutsideGap(
  coverage: Awaited<
    ReturnType<MarketDataRepository["getCoverage"]>
  >,
  gap: DateRange,
) {
  return coverage.flatMap((segment) => {
    if (
      segment.endDate < gap.startDate ||
      segment.startDate > gap.endDate
    ) {
      return [segment];
    }
    const retained = [];
    if (segment.startDate < gap.startDate) {
      retained.push(
        retainCoveragePart(
          segment,
          segment.startDate,
          shiftDate(gap.startDate, -1),
        ),
      );
    }
    if (segment.endDate > gap.endDate) {
      retained.push(
        retainCoveragePart(
          segment,
          shiftDate(gap.endDate, 1),
          segment.endDate,
        ),
      );
    }
    return retained;
  });
}

const MAX_SCALE_CHECK_GAP_DAYS = 14;

function isScaleOutlier(value: number, reference: number) {
  return value > reference * 3 || value < reference / 3;
}

async function hasYahooScaleOutlier(
  repository: Pick<MarketDataRepository, "getDailyCandles">,
  instrumentId: string,
  market: SupportedMarket,
  gap: DateRange,
  result: RouteResult,
) {
  if (
    result.provider !== "yahoo" ||
    Date.parse(`${gap.endDate}T00:00:00Z`) - Date.parse(`${gap.startDate}T00:00:00Z`) >
      MAX_SCALE_CHECK_GAP_DAYS * 24 * 60 * 60 * 1000
  ) {
    return false;
  }
  let before: string[];
  let after: string[];
  try {
    before = expectedTradingDates(
      market,
      shiftDate(gap.startDate, -(MAX_SCALE_CHECK_GAP_DAYS + 1)),
      shiftDate(gap.startDate, -1),
    );
    after = expectedTradingDates(
      market,
      shiftDate(gap.endDate, 1),
      shiftDate(gap.endDate, MAX_SCALE_CHECK_GAP_DAYS + 1),
    );
  } catch (error) {
    if (error instanceof CalendarOutOfRangeError) return false;
    throw error;
  }
  const leftDate = before.at(-1);
  const rightDate = after[0];
  if (!leftDate || !rightDate) return false;
  const [leftCandles, rightCandles] = await Promise.all([
    repository.getDailyCandles(instrumentId, leftDate, leftDate),
    repository.getDailyCandles(instrumentId, rightDate, rightDate),
  ]);
  const left = leftCandles.find(
    (candle) => candle.provider !== "yahoo" && candle.adjustmentMode === "raw",
  );
  const right = rightCandles.find(
    (candle) => candle.provider !== "yahoo" && candle.adjustmentMode === "raw",
  );
  if (!left || !right) return false;
  const leftClose = Number(left.close);
  const rightClose = Number(right.close);
  if (!Number.isFinite(leftClose) || !Number.isFinite(rightClose) || leftClose <= 0 || rightClose <= 0) {
    return false;
  }
  if (isScaleOutlier(leftClose, rightClose) || isScaleOutlier(rightClose, leftClose)) {
    return false;
  }
  const yahooCandles = result.candles.filter((candle) => {
    const source = result.candleSources?.[candle.tradingDate]?.provider ?? result.provider;
    return source === "yahoo";
  });
  const yahooCloses = yahooCandles.map((candle) => Number(candle.close));
  if (yahooCloses.some((close) => !Number.isFinite(close) || close <= 0)) return false;
  return yahooCloses.some(
    (close) =>
      isScaleOutlier(close, leftClose) &&
      isScaleOutlier(close, rightClose) &&
      ((close > leftClose && close > rightClose) ||
        (close < leftClose && close < rightClose)),
  );
}

function isKnownMissingGapOutsideCandleHistory(
  coverage: Awaited<ReturnType<MarketDataRepository["getCoverage"]>>,
  gap: DateRange,
  firstKnownDate: string | undefined,
  lastKnownDate: string | undefined,
) {
  const today = new Date().toISOString().slice(0, 10);
  const hasConfirmedNoDataAfterLastCandle =
    lastKnownDate !== undefined &&
    coverage.some(
      (segment) =>
        segment.reason === "no-data" &&
        segment.startDate > lastKnownDate &&
        segment.endDate < gap.startDate,
    );
  const outsideKnownHistory =
    (firstKnownDate !== undefined && gap.endDate < firstKnownDate) ||
    (lastKnownDate !== undefined &&
      hasConfirmedNoDataAfterLastCandle &&
      gap.startDate > lastKnownDate &&
      gap.endDate < today);
  if (!outsideKnownHistory) {
    return false;
  }
  return coverage.some(
    (segment) =>
      segment.status === "partial" &&
      segment.provider !== undefined &&
      segment.startDate <= gap.startDate &&
      segment.endDate >= gap.endDate &&
      segment.missingTradingDates.some(
        (date) => date >= gap.startDate && date <= gap.endDate,
      ),
  );
}

function parseRouteResult(
  value: unknown,
  range: DateRange,
  expected: Pick<
    SyncMarketDataOptions,
    "instrumentId" | "symbol" | "market"
  >,
): RouteResult {
  if (!value || typeof value !== "object") {
    throw new Error("行情接口响应无效");
  }
  const result = value as Partial<RouteResult>;
  if (
    !isProvider(result.provider) ||
    typeof result.providerSymbol !== "string" ||
    typeof result.fetchedAt !== "string" ||
    result.adjustmentMode !== "raw" ||
    !Array.isArray(result.candles) ||
    !Array.isArray(result.warnings)
  ) {
    throw new Error("行情接口响应无效");
  }
  if (
    !result.request ||
    (result.request.instrumentId !== expected.instrumentId &&
      result.request.instrumentId !==
        canonicalInstrumentId(expected.symbol, expected.market)) ||
      result.request.symbol !== expected.symbol ||
      result.request.market !== expected.market ||
      result.request.startDate !== range.startDate ||
      result.request.endDate !== range.endDate
  ) {
    throw new DailyRouteIdentityError("行情接口响应标的不匹配");
  }
  validateProviderCandles(
    result.candles,
    range.startDate,
    range.endDate,
  );
  return result as RouteResult;
}

export async function syncMarketData({
  instrumentId,
  symbol,
  market,
  currency,
  required,
  repository,
  fetcher = fetch,
  signal,
  retryUnavailable = false,
  excludeSession,
}: SyncMarketDataOptions) {
  const throwIfAborted = () => {
    if (signal?.aborted) {
      throw new DOMException("行情同步已被较新的请求取代", "AbortError");
    }
  };
  throwIfAborted();
  let coverage = await repository.getCoverage(instrumentId);
  const knownCandles = await repository.getDailyCandles(
    instrumentId,
    required.startDate,
    required.endDate,
  );
  const normalizedCoverage = normalizeProviderLatestTails(
    market,
    reconcileDailyCoverage(market, required, coverage, knownCandles, excludeSession),
    knownCandles,
    excludeSession,
  );
  const coverageWasNormalized =
    JSON.stringify(normalizedCoverage) !== JSON.stringify(coverage);
  if (coverageWasNormalized) {
    coverage = normalizedCoverage;
    await repository.commitSyncResult({
      instrumentId,
      candles: [],
      coverage,
    });
  }
  let firstKnownDate = knownCandles.reduce<string | undefined>(
    (first, candle) =>
      first === undefined || candle.tradingDate < first
        ? candle.tradingDate
        : first,
    undefined,
  );
  let lastKnownDate = knownCandles.reduce<string | undefined>(
    (last, candle) =>
      last === undefined || candle.tradingDate > last
        ? candle.tradingDate
        : last,
    undefined,
  );
  const planningCoverage = coverage.filter((segment) => {
    if (isArchivedDailySegment(segment)) return true;
    if (segment.status !== "partial") return true;
    const reason = segment.reason ?? "";
    // A source or response failure never proves that this date range is
    // covered. Leave it in the next automatic plan so a transient failure
    // cannot turn into a cache-only result that hides the error.
    if ([
      "source-unavailable",
      "source-rate-limited",
      "source-forbidden",
      "source-timeout",
      "invalid-response",
    ].includes(reason)) {
      return false;
    }
    if (
      retryUnavailable &&
      ["no-data", "provider-history-limit"].includes(reason)
    ) {
      // A provider history-limit response can still carry known candles. In
      // that case retain the segment so planCoverageGaps retries only its
      // named missing dates; with no named dates, retry the whole range.
      return segment.missingTradingDates.length > 0;
    }
    return true;
  });
  let skippedCalendarEmptyRange = false;
  let skippedExcludedRange = false;
  if (excludeSession && !hasCoverageFailureInRange(coverage, required)) {
    try {
      const expected = expectedTradingDates(
        market,
        required.startDate,
        required.endDate,
      );
      if (expected.length > 0 && expected.every(excludeSession)) {
        coverage = [
          ...preserveCoverageOutsideGap(coverage, required),
          {
            ...required,
            status: "complete" as const,
            fetchedAt: new Date().toISOString(),
            missingTradingDates: [],
          },
        ];
        skippedExcludedRange = true;
      }
    } catch (error) {
      if (!(error instanceof CalendarOutOfRangeError)) throw error;
    }
  }
  const planningCoverageWithArchives = planningCoverage.map((segment) =>
    isArchivedDailySegment(segment)
      ? { ...segment, status: "complete" as const, missingTradingDates: [] }
      : segment,
  );
  const gaps = planCoverageGaps(required, planningCoverageWithArchives, {
    retryLatestAvailable: true,
    ...(retryUnavailable
      ? { mergeAcrossNonTradingDates: nonTradingDateBridge(market, required, excludeSession) }
      : {}),
    ...(excludeSession ? { excludeSession, market } : {}),
  }).flatMap((gap) => {
    try {
      // A calendar-confirmed weekend/holiday has no daily bar to fetch and
      // must not become a fabricated partial or source failure. Unknown
      // calendar ranges remain eligible for a conservative provider request.
      if (
        expectedTradingDates(market, gap.startDate, gap.endDate).filter(
          (date) => !excludeSession?.(date),
        ).length > 0
      ) {
        return [gap];
      }
      coverage = [
        ...preserveCoverageOutsideGap(coverage, gap),
        {
          ...gap,
          status: "complete" as const,
          fetchedAt: new Date().toISOString(),
          missingTradingDates: [],
        },
      ];
      skippedCalendarEmptyRange = true;
      return [];
    } catch (error) {
      if (error instanceof CalendarOutOfRangeError) return [gap];
      throw error;
    }
  });

  if (skippedCalendarEmptyRange || skippedExcludedRange) {
    throwIfAborted();
    await repository.commitSyncResult({
      instrumentId,
      candles: [],
      coverage,
    });
  }

  if (gaps.length === 0) {
    return {
      source: "cache" as const,
      status: coverageStatusForDateRange(required, coverage),
      candles: await repository.getDailyCandles(
        instrumentId,
        required.startDate,
        required.endDate,
      ),
      requestedRanges: [],
    };
  }

  let dailySaved = false;
  const attemptedRanges: DateRange[] = [];
  const failures: MarketDataFailedRange[] = [];
  for (const gap of gaps) {
    throwIfAborted();
    if (
      !retryUnavailable &&
      isKnownMissingGapOutsideCandleHistory(
        coverage,
        gap,
        firstKnownDate,
        lastKnownDate,
      )
    ) {
      coverage = [
        ...preserveCoverageOutsideGap(coverage, gap),
        {
          ...gap,
          status: "partial",
          fetchedAt: new Date().toISOString(),
          missingTradingDates: [],
          reason: "no-data",
        },
      ];
      await repository.commitSyncResult({
        instrumentId,
        candles: [],
        coverage,
      });
      continue;
    }
    const query = new URLSearchParams({
      market,
      symbol,
      start: gap.startDate,
      end: gap.endDate,
    });
    attemptedRanges.push({ ...gap });
    let response: Response;
    try {
      response = await fetcher(`/api/market-data/daily?${query}`, {
        signal,
        ...(retryUnavailable ? { cache: "no-store" as const } : {}),
      });
    } catch (error) {
      throwIfAborted();
      if (isAbortError(error)) throw error;
      const code = "source-unavailable";
      const message = failureMessage(error, "行情请求失败");
      failures.push(failedRange(gap, code, message));
      coverage = [
        ...preserveCoverageOutsideGap(coverage, gap),
        failedCoverageSegment(market, gap, code, excludeSession),
      ];
      throwIfAborted();
      await repository.commitSyncResult({
        instrumentId,
        candles: [],
        coverage,
      });
      continue;
    }
    throwIfAborted();
    if (!response.ok) {
      let body:
        | { error?: { code?: unknown; message?: string } }
        | undefined;
      try {
        body = (await response.json()) as
          | { error?: { code?: unknown; message?: string } }
          | undefined;
      } catch (error) {
        if (isAbortError(error)) throw error;
      }
      const code = isDailySyncFailureCode(body?.error?.code)
        ? body.error.code
        : "source-unavailable";
      const message = body?.error?.message ?? "行情更新失败";
      failures.push(failedRange(gap, code, message));
      if (
        code === "provider-history-limit" ||
        code === "no-data"
      ) {
        const reason = code;
        const previousTail = coverage.find(segment =>
          segment.reason === "provider-latest-available" && segment.actualEndDate &&
          gap.startDate > segment.actualEndDate && gap.endDate <= segment.endDate);
        coverage = [
          ...preserveCoverageOutsideGap(coverage, gap),
          {
            ...gap,
            status: "partial",
            fetchedAt: new Date().toISOString(),
            missingTradingDates: previousTail
              ? expectedTradingDates(market, gap.startDate, gap.endDate).filter(
                  (date) => !excludeSession?.(date),
                ) : [],
            actualEndDate: previousTail?.actualEndDate,
            reason: previousTail ? "provider-latest-available" : reason,
          },
        ];
        throwIfAborted();
        await repository.commitSyncResult({
          instrumentId,
          candles: [],
          coverage,
        });
        continue;
      }
      coverage = [
        ...preserveCoverageOutsideGap(coverage, gap),
        failedCoverageSegment(market, gap, code, excludeSession),
      ];
      throwIfAborted();
      await repository.commitSyncResult({
        instrumentId,
        candles: [],
        coverage,
      });
      continue;
    }
    let result: RouteResult;
    try {
      result = parseRouteResult(await response.json(), gap, {
        instrumentId,
        symbol,
        market,
      });
    } catch (error) {
      throwIfAborted();
      if (isAbortError(error)) throw error;
      if (isDailyRouteIdentityError(error)) throw error;
      const code = "invalid-response";
      const message = failureMessage(error, "行情接口响应无效");
      failures.push(failedRange(gap, code, message));
      coverage = [
        ...preserveCoverageOutsideGap(coverage, gap),
        failedCoverageSegment(market, gap, code, excludeSession),
      ];
      throwIfAborted();
      await repository.commitSyncResult({
        instrumentId,
        candles: [],
        coverage,
      });
      continue;
    }
    if (await hasYahooScaleOutlier(repository, instrumentId, market, gap, result)) {
      const error = new Error("Yahoo 日线价格与缺口两侧原始行情尺度不一致");
      const code = "invalid-response";
      failures.push(failedRange(gap, code, error.message));
      coverage = [
        ...preserveCoverageOutsideGap(coverage, gap),
        failedCoverageSegment(market, gap, code, excludeSession),
      ];
      throwIfAborted();
      await repository.commitSyncResult({
        instrumentId,
        candles: [],
        coverage,
      });
      continue;
    }
    throwIfAborted();
    const candles: DailyCandleRecord[] = result.candles.map((candle) => ({
      instrumentId,
      tradingDate: candle.tradingDate,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      volume: candle.volume,
      currency,
      provider: result.candleSources?.[candle.tradingDate]?.provider ?? result.provider,
      providerSymbol: result.candleSources?.[candle.tradingDate]?.providerSymbol ?? result.providerSymbol,
      adjustmentMode: "raw",
      fetchedAt: result.candleSources?.[candle.tradingDate]?.fetchedAt ?? result.fetchedAt,
    }));
    for (const candle of candles) {
      if (firstKnownDate === undefined || candle.tradingDate < firstKnownDate) {
        firstKnownDate = candle.tradingDate;
      }
      if (lastKnownDate === undefined || candle.tradingDate > lastKnownDate) {
        lastKnownDate = candle.tradingDate;
      }
    }
    let missingTradingDates: string[] = [];
    let segmentStatus: "complete" | "partial" = "complete";
    let reason: string | undefined;
    let actualEndDate: string | undefined;
    if (result.warnings.includes("provider-history-limit")) {
      segmentStatus = "partial";
      reason = "provider-history-limit";
    }
    try {
      const returnedDates = new Set(
        result.candles.map((candle) => candle.tradingDate),
      );
      missingTradingDates = expectedTradingDates(
        market,
        gap.startDate,
        gap.endDate,
      ).filter(
        (date) => !excludeSession?.(date) && !returnedDates.has(date),
      );
      const isProviderLatestTail =
        missingTradingDates.length > 0 &&
        missingTradingDates.length <= MAX_PROVIDER_LATEST_TAIL_DATES &&
        lastKnownDate !== undefined &&
        missingTradingDates.every((date) => date > lastKnownDate!);
      if (missingTradingDates.length > 0) segmentStatus = "partial";
      if (isProviderLatestTail && reason === undefined) {
        reason = "provider-latest-available";
        actualEndDate = lastKnownDate;
      }
    } catch (error) {
      if (!(error instanceof CalendarOutOfRangeError)) throw error;
      segmentStatus = "partial";
      reason ??= "calendar-out-of-range";
    }
    coverage = [
      ...preserveCoverageOutsideGap(coverage, gap),
      {
        ...gap,
        status: segmentStatus,
        provider: result.provider,
        fetchedAt: result.fetchedAt,
        actualEndDate,
        missingTradingDates,
        reason,
      },
    ];
    throwIfAborted();
    await repository.commitSyncResult({
      instrumentId,
      candles,
      coverage,
      providerSymbol: {
        provider: result.provider,
        symbol: result.providerSymbol,
      },
    });
    if (candles.length > 0) dailySaved = true;
  }

  const candles = await repository.getDailyCandles(
    instrumentId,
    required.startDate,
    required.endDate,
  );
  const error = failureDetail(failures);
  if (
    error &&
    candles.length === 0 &&
    failures.some((failure) => isHardFailure(failure.code))
  ) {
    throw new MarketDataSyncError(
      error.code as DailySyncFailureCode,
      error.message,
      failures,
    );
  }
  return {
    source: "network" as const,
    ...(dailySaved ? { dailySaved: true as const } : {}),
    status: coverageStatusForDateRange(required, coverage),
    candles,
    requestedRanges: attemptedRanges,
    ...(error ? { error, failedRanges: error.failedRanges } : {}),
  };
}
