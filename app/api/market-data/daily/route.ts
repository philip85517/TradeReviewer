import { createProviderRouter } from "../../../lib/market/providers/router";
import { MarketDataProviderError } from "../../../lib/market/providers/errors";
import {
  InvalidMarketDataRequest,
  parseDailyCandleRequest,
} from "../../../lib/market/request-policy";
import type { ProviderRouter } from "../../../lib/market/providers/router";
import { ApiRateLimitError, apiErrorResponse, createSlidingWindowRateLimiter } from "../../../lib/http";
import { composeAbortSignals } from "../../../lib/instruments/abort-signal";

const CACHE_CONTROL =
  "public, max-age=21600, stale-while-revalidate=86400";
// Allow the bounded provider attempts to finish instead of cancelling fallback
// at exactly the Tiger subprocess timeout.
const REQUEST_TIMEOUT_MS = 55_000;

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: status === 200 ? { "Cache-Control": CACHE_CONTROL } : undefined,
  });
}

type RouterFactory = (providerFetch: typeof fetch, signal?: AbortSignal) => ProviderRouter;
const providerRateLimiter = createSlidingWindowRateLimiter({ allowLocalBatch: true });

export function createDailyGetForTest(
  createRouter: RouterFactory = (providerFetch, signal) => createProviderRouter(providerFetch, { signal }),
) {
  return async function GET(request: Request) {
    let dailyRequest;
    try {
      dailyRequest = parseDailyCandleRequest(new URL(request.url));
    } catch (error) {
      return json(
        {
          error: {
            code: "invalid-request",
            message:
              error instanceof InvalidMarketDataRequest
                ? error.message
                : "请求参数无效",
          },
        },
        400,
      );
    }

    if (providerRateLimiter.isLimited(request)) return apiErrorResponse(new ApiRateLimitError("请求过于频繁，请稍后再试"));

    let timeout: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const cancel = () => controller.abort(request.signal.reason);
    request.signal.addEventListener("abort", cancel, { once: true });
    if (request.signal.aborted) cancel();
    const providerFetch: typeof fetch = (input, init) =>
      fetch(input, { ...init, signal: composeAbortSignals(request.signal, controller.signal, init?.signal) });
    try {
      const result = await Promise.race([
        createRouter(providerFetch, composeAbortSignals(request.signal, controller.signal)).fetchDaily(dailyRequest),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => {
              controller.abort();
              reject(
                new MarketDataProviderError(
                  "source-timeout",
                  "行情源响应超时",
                ),
              );
            },
            REQUEST_TIMEOUT_MS,
          );
        }),
      ]);
      const response = json({
        ...result,
        request: dailyRequest,
        adjustmentMode: "raw",
      });
      if (result.warnings.includes("missing-sessions") || result.candles.length === 0) {
        response.headers.set("Cache-Control", "no-store");
      }
      return response;
    } catch (error) {
      const providerError =
        error instanceof MarketDataProviderError ? error : undefined;
      const status =
        providerError?.code === "source-rate-limited"
          ? 429
          : providerError?.code === "source-forbidden"
            ? 403
            : 502;
      return json(
        {
          error: {
            code: providerError?.code ?? "source-unavailable",
            message:
              error instanceof Error ? error.message : "行情源暂时不可用",
          },
        },
        status,
      );
    } finally {
      if (timeout) clearTimeout(timeout);
      request.signal.removeEventListener("abort", cancel);
    }
  };
}

export const GET = createDailyGetForTest();
