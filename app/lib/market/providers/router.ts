import type {
  DailyCandleRequest,
  IntradayCandleRequest,
  IntradayProviderResult,
  MarketDataProvider,
  ProviderResult,
} from "../contracts";
import {
  readTigerOpenApiConfig,
  type TigerOpenApiConfig,
} from "../tiger-config";
import { expectedTradingDates } from "../calendar";
import { marketSessionClose } from "../sync-range";
import { marketTimeZone } from "../trading-date";
import { EastmoneyProvider } from "./eastmoney";
import {
  MarketDataProviderError,
  utcIsoToMarketLocal,
} from "./errors";
import { BaiduProvider } from "./baidu";
import { SinaUsProvider } from "./sina-us";
import { TencentProvider } from "./tencent";
import { TigerProvider } from "./tiger";
import { YahooProvider } from "./yahoo";
import { fetchDailyWithCoverage } from "./daily-fallback";

export type {
  IntradayCandleRequest,
  IntradayProviderResult,
} from "../contracts";

export type ProviderRouter = {
  fetchDaily(request: DailyCandleRequest): Promise<ProviderResult>;
  fetchIntraday(request: IntradayCandleRequest): Promise<IntradayProviderResult>;
};

const PROVIDER_ERROR_PRIORITY = [
  "source-rate-limited",
  "source-unavailable",
  "source-timeout",
  "source-forbidden",
  "provider-history-limit",
  "invalid-response",
  "no-data",
] as const;

type ProviderCandleResult = {
  provider: string;
  candles: readonly unknown[];
  warnings: readonly string[];
};

type ProviderRouterOptions = {
  signal?: AbortSignal;
  environment?: Readonly<Record<string, string | undefined>>;
  tigerConfig?: Pick<TigerOpenApiConfig, "configPath">;
  tigerProvider?: MarketDataProvider;
  /** Native historical source, supplied by the server composition root. */
  baostockProvider?: MarketDataProvider;
};

// The intraday endpoint has a 12 second request budget.  Keep a slow, but
// known-good source such as Yahoo useful while bounding the legacy sources
// that otherwise consume the whole route budget before fallback can run.
const INTRADAY_PROVIDER_TIMEOUTS_MS: Partial<Record<MarketDataProvider["id"], number>> = {
  tencent: 4_500,
  eastmoney: 1_500,
  sina: 2_500,
  baidu: 2_500,
  baostock: 5_000,
  tiger: 6_000,
  yahoo: 6_000,
};
const INTRADAY_ROUTE_BUDGET_MS = 11_000;

function intradayProviderTimeout(
  provider: MarketDataProvider,
  request: { market: string; interval?: string },
) {
  if (
    provider.id === "tencent" &&
    request.interval === "1h" &&
    (request.market === "CN-SH" || request.market === "CN-SZ")
  ) {
    return 3_000;
  }
  return INTRADAY_PROVIDER_TIMEOUTS_MS[provider.id] ?? 2_000;
}

function likelySparseHourlyResult(
  request: IntradayCandleRequest,
  result: IntradayProviderResult,
) {
  if (result.warnings.includes("provider-history-limit")) return true;
  if (request.interval !== "1h") return false;
  const start = Date.parse(request.startTime);
  const end = Date.parse(request.endTime);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return false;
  }
  const spanDays = (end - start) / (24 * 60 * 60 * 1000);
  return spanDays >= 3 && result.candles.length < Math.ceil(spanDays * 2);
}

const US_HOURLY_SESSION_START_MINUTE = 9 * 60 + 30;

function isUsHourlySessionStart(timestamp: string) {
  let local: string;
  try {
    if (!timestamp.endsWith(":00.000Z")) return false;
    local = utcIsoToMarketLocal(timestamp, marketTimeZone("US"));
    const date = local.slice(0, 10);
    if (expectedTradingDates("US", date, date).length === 0) return false;
    const close = marketSessionClose("US", date).time;
    const closeMinute = Number(close.slice(0, 2)) * 60 + Number(close.slice(3, 5));
    const minute = Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16));
    return (
      minute >= US_HOURLY_SESSION_START_MINUTE &&
      minute < closeMinute &&
      (minute - US_HOURLY_SESSION_START_MINUTE) % 60 === 0
    );
  } catch {
    return false;
  }
}

function rejectMisalignedEastmoneyUSHourly(
  provider: MarketDataProvider,
  request: IntradayCandleRequest,
  result: IntradayProviderResult,
) {
  if (
    provider.id !== "eastmoney" ||
    request.market !== "US" ||
    request.interval !== "1h"
  ) {
    return result;
  }
  if (result.candles.some((candle) => !isUsHourlySessionStart(candle.timestamp))) {
    throw new MarketDataProviderError(
      "invalid-response",
      "东方财富美股小时线包含常规交易时段外的时间点",
    );
  }
  return result;
}

export async function fetchWithProviderFallback<
  Request extends { market: string },
  Result extends ProviderCandleResult,
>(
  providers: MarketDataProvider[],
  request: Request,
  fetcher: typeof fetch,
  run: (
    provider: MarketDataProvider,
    request: Request,
    fetcher: typeof fetch,
    signal?: AbortSignal,
  ) => Promise<Result>,
  signal?: AbortSignal,
  shouldTryNext?: (result: Result, request: Request) => boolean,
) {
  const failures: string[] = [];
  const providerErrors: MarketDataProviderError[] = [];
  let bestPartial: Result | undefined;
  const routeDeadline = Date.now() + INTRADAY_ROUTE_BUDGET_MS;
  for (const provider of providers) {
    signal?.throwIfAborted();
    const remainingBudget = routeDeadline - Date.now();
    if (remainingBudget <= 0) break;
    if (!provider.supports(request.market as DailyCandleRequest["market"])) {
      continue;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onCallerAbort: (() => void) | undefined;
    try {
      const controller = new AbortController();
      const attempt = signal
        ? AbortSignal.any([controller.signal, signal])
        : controller.signal;
      // Provider adapters historically do not all pass their signal to
      // fetch(). Wrapping the fetcher here makes the per-source deadline
      // effective without changing the provider API, including for Yahoo's
      // two-host retry.
      const boundedFetch: typeof fetch = (input, init) => {
        attempt.throwIfAborted();
        return fetcher(input, {
          ...init,
          signal: init?.signal
            ? AbortSignal.any([init.signal, attempt])
            : attempt,
        });
      };
      const callerAbort = signal
        ? new Promise<never>((_, reject) => {
            onCallerAbort = () => reject(signal.reason);
            signal.addEventListener("abort", onCallerAbort, { once: true });
            if (signal.aborted) onCallerAbort();
          })
        : undefined;
      const result = await Promise.race([
        run(provider, request, boundedFetch, attempt),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort(new DOMException("source timeout", "TimeoutError"));
            reject(
              new MarketDataProviderError(
                "source-timeout",
                `${provider.id}响应超时`,
              ),
            );
          }, Math.min(intradayProviderTimeout(provider, request), remainingBudget));
        }),
        ...(callerAbort ? [callerAbort] : []),
      ]);
      signal?.throwIfAborted();
      if (result.candles.length === 0 || shouldTryNext?.(result, request)) {
        if (result.candles.length === 0) {
          const noDataError = new MarketDataProviderError(
            "no-data",
            `${provider.id}未返回该股票数据`,
          );
          throw noDataError;
        }
        if (!bestPartial || result.candles.length >= bestPartial.candles.length) {
          bestPartial = result;
        }
        // A sparse final source must not replace a fuller partial collected
        // earlier. It is retained as a candidate, then resolved after all
        // eligible sources have had their chance.
        continue;
      }
      if (bestPartial && result.candles.length < bestPartial.candles.length) {
        continue;
      }
      return result;
    } catch (error) {
      signal?.throwIfAborted();
      providerErrors.push(
        error instanceof MarketDataProviderError
          ? error
          : new MarketDataProviderError(
              "source-unavailable",
              `${provider.id}行情源连接失败`,
            ),
      );
      failures.push(
        `${provider.id}: ${error instanceof Error ? error.message : `${provider.id}失败`}`,
      );
    } finally {
      if (timer) clearTimeout(timer);
      if (signal && onCallerAbort) {
        signal.removeEventListener("abort", onCallerAbort);
      }
    }
  }
  if (bestPartial && bestPartial.candles.length > 0) return bestPartial;
  const selectedError = PROVIDER_ERROR_PRIORITY
    .map((code) => providerErrors.find((error) => error.code === code))
    .find((error) => error !== undefined);
  throw new MarketDataProviderError(
    selectedError?.code ?? "source-unavailable",
    failures.join("；") || "没有支持该市场的行情源",
    selectedError?.status,
  );
}

export function createProviderRouter(
  fetcher: typeof fetch = fetch,
  options: ProviderRouterOptions = {},
): ProviderRouter {
  const tigerConfig = options.tigerConfig ??
    readTigerOpenApiConfig(options.environment);
  const tigerProvider = tigerConfig
    ? (options.tigerProvider ?? new TigerProvider(tigerConfig))
    : undefined;
  const providers: MarketDataProvider[] = [
    new TencentProvider(),
    new EastmoneyProvider(),
    new YahooProvider(),
    new BaiduProvider(),
  ];
  const dailyProviders = tigerProvider
    ? [tigerProvider, ...providers]
    : providers;

  return {
    fetchDaily: (request) =>
      fetchDailyWithCoverage(dailyProviders, request, fetcher, options.signal),
    fetchIntraday: (request) =>
      fetchWithProviderFallback(
        request.interval === "1h"
          ? request.market === "CN-SH" || request.market === "CN-SZ"
            ? [
                new TencentProvider(),
                ...(options.baostockProvider ? [options.baostockProvider] : []),
                new EastmoneyProvider(),
                new YahooProvider(),
              ]
            : request.market === "US"
              ? [
                ...(tigerProvider ? [tigerProvider] : []),
                new TencentProvider(),
                new EastmoneyProvider(),
                new SinaUsProvider(),
                new YahooProvider(),
                new BaiduProvider(),
              ]
              : [
                ...(tigerProvider ? [tigerProvider] : []),
                new TencentProvider(),
                new EastmoneyProvider(),
                new YahooProvider(),
                new BaiduProvider(),
              ]
          : providers,
        request,
        fetcher,
        async (provider, nextRequest, boundedFetch, attempt) =>
          rejectMisalignedEastmoneyUSHourly(
            provider,
            nextRequest,
            await provider.fetchIntraday(nextRequest, boundedFetch, attempt),
          ),
        options.signal,
        (result, nextRequest) =>
          likelySparseHourlyResult(nextRequest, result),
      ),
  };
}
