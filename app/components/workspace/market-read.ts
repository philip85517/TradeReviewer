import type { DailyMarketDataRead } from "../../lib/storage/market-data-repository";
import { noEligibleHours } from "../../lib/storage/market-job-contract";
import { verifiedSessionExclusion } from "../../lib/market/verified-nontrading";
import type { LiveDirectoryBootstrap } from "../../lib/storage/sqlite-contracts";
import { createImmutableDailyCandles } from "../../lib/market/immutable-daily-candles";
import { checkedHoldingQuotes, type MarketProjection } from "../../lib/market/library-market-client";
import type {
  CoverageSegment,
  DailyCandleRecord,
  IntervalCoverageSegment,
  MarketCandleRecord,
  NativeIntradayInterval,
  SupportedMarket,
} from "../../lib/market/contracts";
import type { IntradayTimeRange } from "../../lib/market/intraday-sync-service";
import { buildIntradaySyncRanges } from "../../lib/market/intraday-sync-ranges";
import { normalizeProviderLatestTails, reconcileDailyCoverage } from "../../lib/market/coverage-tail";
import {
  coverageStatusForDateRange,
  coverageStatusForTimeRanges,
  marketDataStatusLabel,
  type MarketDataSyncStatus,
} from "../../lib/market/sync-status";
import { requiredMarketDataRange } from "../../lib/market/sync-range";
import type { MarketReadIssue } from "../../lib/market/types";
import { CalendarOutOfRangeError } from "../../lib/market/calendar";
import { statementReplayBounds } from "../../lib/market/statement-range";
import { clipVerifiedListingDailyRange, clipVerifiedListingIntradayRange } from "../../lib/market/verified-listing-window";
import type {
  HomeMarketReadPriority,
  HomeMarketReadScheduler,
} from "../../lib/market/home-market-read-scheduler";
import { StorageHttpError } from "../../lib/storage/sqlite-http-client";
import type { MarketDataRepository } from "../../lib/storage/market-data-repository";
import type {
  MarketDataErrorDetail,
  MarketDataJob,
} from "../../lib/storage/market-data-jobs";
import type { InstrumentTradeSummary } from "../../lib/trades/instruments";
import { buildTradeEpisodes } from "../../lib/trades/episodes";
import type { TradeEpisode } from "../../lib/trades/types";

const SUPPORTED_MARKETS = new Set<SupportedMarket>([
  "US",
  "HK",
  "CN-SH",
  "CN-SZ",
]);
export type InstrumentMarketState = {
  /** A local read failed. A saved provider error is not a read failure. */
  dailyReadFailed?: boolean;
  dailyReadIssue?: MarketReadIssue;
  intradayReadIssue?: MarketReadIssue;
  daily: DailyCandleRecord[];
  intraday: MarketCandleRecord[];
  intradayInterval: NativeIntradayInterval;
  dailyStatus: MarketDataSyncStatus;
  intradayStatus: MarketDataSyncStatus;
  intradayCoverage: IntervalCoverageSegment[];
  retainedIntradayAfterEmptyRead?: boolean;
  dailyCoverage: CoverageSegment[];
  dailyMessage?: string;
  intradayMessage?: string;
  dailyError?: MarketDataErrorDetail;
  intradayError?: MarketDataErrorDetail;
};

export function displaySavedMarketDataStatus(status: MarketDataSyncStatus) {
  return status === "syncing" ? "not-requested" as const : status;
}

// A partial segment can record only gaps. Use the matching interval's
// failure for display once a projection or a full read confirms zero bars.
export function marketIntervalDisplayStatuses(
  state: InstrumentMarketState | undefined,
  job: MarketDataJob | undefined,
  quote?: MarketProjection,
) {
  const daily = state?.dailyStatus ?? "not-requested";
  const intraday = state?.intradayStatus ?? "not-requested";
  const emptyDaily = quote ? !quote.hasDaily : state?.daily.length === 0 && state.dailyCoverage.length > 0;
  const emptyHourly = state?.intradayInterval === "1h" && !state.intraday.length && state.intradayCoverage.length > 0;
  const dailyJob = daily === "partial" && emptyDaily ? job?.intervals.find(item => item.interval === "1D") : undefined;
  const hourlyJob = intraday === "partial" && emptyHourly ? job?.intervals.find(item => item.interval === "1h") : undefined;
  return {
    daily: dailyJob && isHardMarketDataFailure(dailyJob.status) ? dailyJob.status : daily,
    intraday: hourlyJob && isHardMarketDataFailure(hourlyJob.status) ? hourlyJob.status : intraday,
  };
}

// A saved job can supply a status even when this range has no coverage.
// Qualify the text only, keeping the business statuses used by notifications.
export function liveLibraryMarketLabel(
  state: InstrumentMarketState | undefined,
  quote: MarketProjection | undefined,
  dailyRead: boolean,
  job: MarketDataJob | undefined,
) {
  const { daily, intraday: hourly } = marketIntervalDisplayStatuses(state, job, quote);
  let dailyLabel: string = marketDataStatusLabel(daily);
  let hourlyLabel: string = marketDataStatusLabel(hourly);
  if (daily === "complete" || daily === "ready") {
    const verified = dailyRead
      ? daily === "complete" && Boolean(state?.dailyCoverage.length)
      : quote?.hasCoverage && quote.dailyStatus === "complete";
    if (!verified) dailyLabel = dailyRead || quote ? "覆盖未确认" : "正在核对行情";
  }
  if (hourly === "not-requested" && noEligibleHours(job?.intervals.find(item => item.interval === "1h"))) {
    hourlyLabel = "不适用（无正盘时段）";
  }
  const hourlyComplete = hourly === "complete" || hourly === "ready";
  if (state?.intradayInterval === "15m" &&
      (hourlyComplete || hourly === "partial" || hourly === "stale" || hourly === "latest-available")) {
    hourlyLabel = "覆盖未确认";
  } else if (hourlyComplete) {
    if (state?.retainedIntradayAfterEmptyRead) hourlyLabel = "覆盖未确认";
    else if (!state?.intradayCoverage.length) hourlyLabel = "上次同步完整";
    else if (hourly !== "complete" || !state.intradayCoverage.every(segment => segment.interval === "1h")) {
      hourlyLabel = "覆盖未确认";
    }
  }
  return `日线：${dailyLabel}；1H：${hourlyLabel}`;
}

export function isUnfinishedMarketDataJob(job: MarketDataJob | undefined) {
  return Boolean(
    job &&
      (job.status === "syncing" ||
        job.status === "not-requested" ||
        job.intervals.some(
          (interval) =>
            interval.status === "syncing" ||
            (interval.status === "not-requested" && !noEligibleHours(interval)),
        )),
  );
}

export function emptyMarketState(
  jobOrStatus: MarketDataJob | MarketDataSyncStatus = "not-requested",
): InstrumentMarketState {
  const job = typeof jobOrStatus === "string" ? undefined : jobOrStatus;
  const dailyJob = job?.intervals.find((item) => item.interval === "1D");
  const intradayJob = job?.intervals.find((item) => item.interval === "1h");
  return {
    daily: [],
    intraday: [],
    intradayInterval: "1h",
    dailyStatus:
      displaySavedMarketDataStatus(dailyJob?.status ??
        (typeof jobOrStatus === "string" ? jobOrStatus : job?.status ?? "not-requested")),
    intradayStatus: displaySavedMarketDataStatus(intradayJob?.status ?? "not-requested"),
    intradayCoverage: [],
    dailyCoverage: [],
    dailyMessage: dailyJob?.status === "syncing"
      ? "上次日线更新未结束，可重新尝试"
      : dailyJob?.message ?? job?.message,
    intradayMessage: intradayJob?.status === "syncing"
      ? "上次 1 小时更新未结束，可重新尝试"
      : intradayJob?.message,
    dailyError: dailyJob?.error ?? job?.error,
    intradayError: intradayJob?.error,
  };
}

export function marketReadFailure(
  error: unknown,
  fallbackCode: string,
  fallbackMessage: string,
): MarketDataErrorDetail {
  if (error instanceof CalendarOutOfRangeError) {
    return { code: "calendar-out-of-range", message: error.message };
  }
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return { code: "read-timeout", message: "本地行情读取超过 10 秒预算" };
  }
  if (error instanceof Error && error.message) {
    return { code: fallbackCode, message: error.message };
  }
  return { code: fallbackCode, message: fallbackMessage };
}

export function failedMarketRead(previous: InstrumentMarketState, intraday: boolean, error: unknown): InstrumentMarketState {
  const denied = error instanceof StorageHttpError && (error.status === 401 || error.status === 403);
  const issue: MarketReadIssue = error instanceof CalendarOutOfRangeError ? "calendar" : denied ? "denied" : "failed";
  const failure = marketReadFailure(
    error instanceof CalendarOutOfRangeError || error instanceof DOMException ? error : undefined,
    "storage-error",
    denied ? "无权读取本地行情" : intraday ? "无法读取本地分时缓存" : "无法读取本地日线缓存",
  );
  const retained = intraday ? previous.intraday.length || previous.intradayCoverage.length : previous.daily.length;
  const message = retained ? `${failure.message}，已保留原有行情` : failure.message;
  return intraday
    ? { ...previous, intradayReadIssue: issue, intradayStatus: "storage-error", intradayMessage: message, intradayError: failure }
    : { ...previous, dailyReadIssue: issue, dailyReadFailed: true, dailyStatus: "storage-error", dailyMessage: message, dailyError: failure };
}

export function isAbortError(error: unknown) {
  return (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError");
}

export function applyPersistedMarketDataJob(
  state: InstrumentMarketState,
  job: MarketDataJob | undefined,
  dailyPresent?: boolean,
): InstrumentMarketState {
  if (!job) return state;
  const dailyJob = job.intervals.find((item) => item.interval === "1D");
  const intradayJob = job.intervals.find((item) => item.interval === "1h");
  const hasDailyData = dailyPresent ?? (state.daily.length > 0 || state.dailyCoverage.length > 0);
  const hasIntradayData =
    state.intraday.length > 0 || state.intradayCoverage.length > 0;
  return {
    ...state,
    dailyStatus:
      state.dailyStatus === "not-requested" && dailyJob
        ? dailyJob.status === "syncing" ? "not-requested" : dailyJob.status
        : state.dailyStatus,
    intradayStatus:
      state.intradayStatus === "not-requested" && intradayJob
        ? intradayJob.status === "syncing" ? "not-requested" : intradayJob.status
        : state.intradayStatus,
    dailyMessage: state.dailyStatus === "complete"
      ? "日线覆盖已完整"
      : state.dailyMessage ??
        (dailyJob?.status === "syncing"
          ? "上次日线更新未结束，可重新尝试"
          : dailyJob?.message ?? job.message),
    intradayMessage: state.intradayMessage ?? intradayJob?.message,
    dailyError: state.dailyStatus === "complete" ? undefined : state.dailyError ?? dailyJob?.error ?? job.error,
    intradayError: state.intradayError ?? intradayJob?.error,
    ...(hasDailyData || hasIntradayData ? {} : {
      dailyStatus: displaySavedMarketDataStatus(dailyJob?.status ?? job.status),
    }),
  };
}

export function supportedMarket(value: string) {
  const normalized = value.toUpperCase() as SupportedMarket;
  return SUPPORTED_MARKETS.has(normalized) ? normalized : undefined;
}

export type MarketHistorySource = InstrumentTradeSummary | LiveDirectoryBootstrap["liveDirectory"]["instruments"][number];

export function initialHoldingBatch(page: LiveDirectoryBootstrap, now: Date) {
  const quotes = page.initialHoldingQuotes;
  if (!Array.isArray(quotes) || !quotes.length || quotes.length > 8) return;
  try {
    const holdings = page.liveDirectory.instruments.filter(item => item.open === true);
    if (holdings.length !== quotes.length) return;
    const requests = holdings.map(({ instrument: { id, market, currency }, firstAt, lastAt }) => {
      const exchange = supportedMarket(market);
      if (!exchange) throw Error("Unsupported holding market");
      return { id, market, currency, ...requiredMarketDataRange(firstAt, lastAt, { open: true, market: exchange, now }) };
    });
    return checkedHoldingQuotes(requests, quotes);
  } catch {
    // A missing calendar or malformed optional quote cannot invalidate the directory.
    return;
  }
}

export function marketRanges(summary: MarketHistorySource, openHint?: boolean) {
  const market = supportedMarket(summary.instrument.market);
  const bounds = "executions" in summary ? statementReplayBounds(summary, openHint) : summary;
  const daily = clipVerifiedListingDailyRange(summary.instrument, requiredMarketDataRange(
    bounds.firstAt,
    bounds.lastAt,
    {
      open: bounds.open,
      market,
    },
  ));
  return {
    daily,
    intraday: clipVerifiedListingIntradayRange(summary.instrument, {
      startTime: `${daily.startDate}T00:00:00.000Z`,
      endTime: `${daily.endDate}T23:59:59.999Z`,
    } satisfies IntradayTimeRange),
  };
}

export function sortedEpisodes(summary: InstrumentTradeSummary | undefined) {
  return summary
    ? buildTradeEpisodes(summary.executions).sort((left, right) =>
        right.startedAt.localeCompare(left.startedAt),
      )
    : [];
}

export async function readInstrumentMarketState(
  summary: MarketHistorySource,
  repository: MarketDataRepository,
  options: {
    includeIntraday?: boolean;
    inventoryRead?: (item: { id: string; startDate: string; endDate: string }) => Promise<DailyMarketDataRead>;
    includeDaily?: boolean;
    rawEpisodes?: TradeEpisode[];
    openHint?: boolean;
    signal?: AbortSignal;
    scheduler?: HomeMarketReadScheduler;
    priority?: HomeMarketReadPriority;
  } = {},
): Promise<InstrumentMarketState> {
  const ranges = marketRanges(summary, options.openHint);
  const market = supportedMarket(summary.instrument.market);
  const scheduleRead = <T,>(
    key: string,
    task: (signal?: AbortSignal) => Promise<T>,
    signal = options.signal,
  ) => options.scheduler
    ? options.scheduler.read(key, (readSignal) => task(readSignal), signal, options.priority)
    : task(signal);
  const dailyKey = [
    "daily",
    summary.instrument.id,
    ranges.daily.startDate,
    ranges.daily.endDate,
  ].join(":");
  const dailyCandlesKey = `${dailyKey}:candles`;
  const dailyCoverageKey = `${dailyKey}:coverage`;
  const readDaily = async (signal?: AbortSignal): Promise<InstrumentMarketState> => {
    const dailyResult = options.inventoryRead
      ? await options.inventoryRead({ id: summary.instrument.id, startDate: ranges.daily.startDate, endDate: ranges.daily.endDate })
      : repository.getDailyMarketData
      ? await scheduleRead(
          dailyKey,
          (readSignal) => repository.getDailyMarketData!(
            summary.instrument.id,
            ranges.daily.startDate,
            ranges.daily.endDate,
            readSignal,
          ),
          signal,
        )
      : await Promise.all([
          scheduleRead(
            dailyCandlesKey,
            (readSignal) => repository.getDailyCandles(
              summary.instrument.id,
              ranges.daily.startDate,
              ranges.daily.endDate,
              readSignal,
            ),
            signal,
          ),
          scheduleRead(
            dailyCoverageKey,
            (readSignal) => repository.getCoverage(summary.instrument.id, readSignal),
            signal,
          ),
        ]).then(([candles, coverage]) => ({ candles, coverage }));
    const { candles: daily, coverage: dailyCoverage } = dailyResult;
    if (signal?.aborted) throw signal.reason ?? new DOMException("行情读取已取消", "AbortError");
    const exclude = verifiedSessionExclusion(summary.instrument, ranges.daily);
    const normalizedDailyCoverage = market
      ? normalizeProviderLatestTails(market, reconcileDailyCoverage(market, ranges.daily, dailyCoverage, daily, exclude), daily, exclude)
      : dailyCoverage;
    return {
      ...emptyMarketState(),
      daily: createImmutableDailyCandles(daily),
      dailyStatus: coverageStatusForDateRange(
        ranges.daily,
        normalizedDailyCoverage,
      ),
      dailyCoverage: normalizedDailyCoverage,
    };
  };
  const readIntraday = async (signal?: AbortSignal): Promise<InstrumentMarketState> => {
    if (!("executions" in summary)) throw Error("分时行情需要完整成交");
    const intradayRanges = market
      ? buildIntradaySyncRanges(options.rawEpisodes ? [...options.rawEpisodes].sort((left, right) => right.startedAt.localeCompare(left.startedAt)) : sortedEpisodes(summary), market)
      : [ranges.intraday];
    const readInterval = async (
      interval: NativeIntradayInterval,
    ): Promise<{ candles: MarketCandleRecord[]; coverage: IntervalCoverageSegment[] }> => {
      // No eligible regular-market window is a real result for a verified
      // prelisting episode. Do not widen it back to ranges.intraday and do
      // not trigger a misleading 15m fallback request.
      if (intradayRanges.length === 0) return { candles: [], coverage: [] };
      // Keep one historical envelope read for chart context even when the
      // eligible plan contains disjoint episode windows.
      const startTime = intradayRanges.reduce(
        (earliest, range) => range.startTime < earliest ? range.startTime : earliest,
        intradayRanges[0]!.startTime,
      );
      const endTime = intradayRanges.reduce(
        (latest, range) => range.endTime > latest ? range.endTime : latest,
        intradayRanges[0]!.endTime,
      );
      const intervalKey = [
        "intraday",
        summary.instrument.id,
        interval,
        startTime,
        endTime,
      ].join(":");
      if (repository.getIntervalMarketData) {
        return scheduleRead(
          intervalKey,
          (readSignal) => repository.getIntervalMarketData!(
            summary.instrument.id,
            interval,
            startTime,
            endTime,
            readSignal,
          ),
          signal,
        );
      }
      const [candles, coverage] = await Promise.all([
        scheduleRead(
          `${intervalKey}:candles`,
          (readSignal) => repository.getCandles(
            summary.instrument.id,
            interval,
            startTime,
            endTime,
            readSignal,
          ),
          signal,
        ),
        scheduleRead(
          `${intervalKey}:coverage`,
          (readSignal) => repository.getIntervalCoverage(summary.instrument.id, interval, readSignal),
          signal,
        ),
      ]);
      return { candles, coverage };
    };
    const hourly = await readInterval("1h");
    const useHourly = hourly.candles.length > 0 || hourly.coverage.length > 0;
    const selected = useHourly ? hourly : await readInterval("15m");
    if (signal?.aborted) throw signal.reason ?? new DOMException("行情读取已取消", "AbortError");
    return {
      ...emptyMarketState(),
      intraday: selected.candles,
      intradayInterval: useHourly ? "1h" : "15m",
      intradayStatus: coverageStatusForTimeRanges(
        intradayRanges,
        selected.coverage,
      ),
      intradayCoverage: selected.coverage,
      ...(intradayRanges.length === 0
        ? { intradayMessage: "1 小时行情无可核实的正盘时段（未请求）" }
        : {}),
    };
  };

  const daily = options.includeDaily === false
    ? emptyMarketState()
    : await readDaily(options.signal);
  if (!options.includeIntraday) return daily;
  const intraday = await readIntraday(options.signal);
  return {
    ...daily,
    intraday: intraday.intraday,
    intradayInterval: intraday.intradayInterval,
    intradayStatus: intraday.intradayStatus,
    intradayCoverage: intraday.intradayCoverage,
    intradayMessage: intraday.intradayMessage,
    intradayError: intraday.intradayError,
  };
}

export function isHardMarketDataFailure(status: unknown) {
  return (
    status === "source-rate-limited" ||
    status === "source-forbidden" ||
    status === "source-unavailable" ||
    status === "invalid-response" ||
    status === "storage-error" ||
    status === "error" ||
    status === "needs-provider"
  );
}
