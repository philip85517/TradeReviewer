import { MarketDataProviderError } from "../../../lib/market/providers/errors";
import { createProviderRouter } from "../../../lib/market/providers/router";
import { BaoStockProvider } from "../../../lib/market/providers/baostock";
import {
  InvalidMarketDataRequest,
  parseIntradayCandleRequest,
} from "../../../lib/market/request-policy";
import type { ProviderRouter } from "../../../lib/market/providers/router";
import { ApiRateLimitError, apiErrorResponse, createSlidingWindowRateLimiter } from "../../../lib/http";
import { composeAbortSignals } from "../../../lib/instruments/abort-signal";

const CACHE_CONTROL = "public, max-age=1800, stale-while-revalidate=3600";
const REQUEST_TIMEOUT_MS = 12_000;

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: status === 200 ? { "Cache-Control": CACHE_CONTROL } : undefined,
  });
}

type RouterFactory = (providerFetch: typeof fetch, signal: AbortSignal) => ProviderRouter;
const providerRateLimiter = createSlidingWindowRateLimiter({ allowLocalBatch: true });

export function createIntradayGetForTest(
  createRouter: RouterFactory = (providerFetch, signal) => createProviderRouter(
    providerFetch,
    { baostockProvider: new BaoStockProvider({ signal }), signal },
  ),
) {
  return async function GET(request: Request) {
    let intradayRequest;
    try {
      intradayRequest = parseIntradayCandleRequest(new URL(request.url));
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
        createRouter(providerFetch, composeAbortSignals(request.signal, controller.signal)!).fetchIntraday(intradayRequest),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => {
            controller.abort();
            reject(
              new MarketDataProviderError("source-timeout", "行情源响应超时"),
            );
          }, REQUEST_TIMEOUT_MS);
        }),
      ]);
      return json({
        ...result,
        request: intradayRequest,
        adjustmentMode: "raw",
      });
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

export const GET = createIntradayGetForTest();
