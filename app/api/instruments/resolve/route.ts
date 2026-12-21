import {
  InstrumentMetadataResolutionError,
  createMetadataRouter,
} from "../../../lib/instruments/providers/metadata-router";
import { InstrumentMetadataProviderError } from "../../../lib/instruments/providers/metadata-errors";
import {
  InvalidInstrumentLookup,
  parseInstrumentLookup,
} from "../../../lib/instruments/metadata-request-policy";
import { composeAbortSignals } from "../../../lib/instruments/abort-signal";
import { METADATA_REQUEST_TIMEOUT_MS } from "../../../lib/instruments/metadata-timeouts";
import { ApiRateLimitError, apiErrorResponse, createSlidingWindowRateLimiter } from "../../../lib/http";

const CACHE_CONTROL = "public, max-age=21600, stale-while-revalidate=86400";
const providerRateLimiter = createSlidingWindowRateLimiter();

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: status === 200 ? { "Cache-Control": CACHE_CONTROL } : undefined,
  });
}

function errorStatus(code: string) {
  switch (code) {
    case "no-data":
      return 404;
    case "source-rate-limited":
      return 429;
    case "source-forbidden":
      return 403;
    case "source-timeout":
      return 504;
    default:
      return 502;
  }
}

export async function GET(request: Request) {
  let lookup;
  try {
    lookup = parseInstrumentLookup(new URL(request.url));
  } catch (error) {
    return json(
      {
        error: {
          code: "invalid-request",
          message:
            error instanceof InvalidInstrumentLookup
              ? error.message
              : "证券查询参数无效",
        },
      },
      400,
    );
  }

  if (providerRateLimiter.isLimited(request)) return apiErrorResponse(new ApiRateLimitError("请求过于频繁，请稍后再试"));

  let removeAbortListener = () => {};
  const abortedResponse = () =>
    json(
      { error: { code: "aborted", message: "证券元数据请求已取消" } },
      499,
    );
  if (request.signal.aborted) return abortedResponse();

  const controller = new AbortController();
  const cancellation = new Promise<never>((_, reject) => {
    const onAbort = () => {
      controller.abort(request.signal.reason);
      reject(request.signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    request.signal.addEventListener("abort", onAbort, { once: true });
    removeAbortListener = () =>
      request.signal.removeEventListener("abort", onAbort);
    if (request.signal.aborted) onAbort();
  });
  const providerFetch: typeof fetch = (input, init) =>
    fetch(input, {
      ...init,
      signal: composeAbortSignals(controller.signal, init?.signal),
    });
  let timeout: ReturnType<typeof setTimeout> | undefined;

  try {
    const result = await Promise.race([
      createMetadataRouter(providerFetch).resolve(lookup, controller.signal),
      cancellation,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          const timeoutError = new InstrumentMetadataProviderError(
            "source-timeout",
            "证券元数据请求超时",
          );
          controller.abort(timeoutError);
          reject(timeoutError);
        }, METADATA_REQUEST_TIMEOUT_MS);
      }),
    ]);
    return json(result);
  } catch (error) {
    if (request.signal.aborted) return abortedResponse();
    if (error instanceof InstrumentMetadataResolutionError) {
      return json(
        {
          error: {
            code: error.code === "no-data" ? "unresolved" : error.code,
            message: error.message,
            attempts: error.failure.attempts,
          },
        },
        errorStatus(error.code),
      );
    }

    const providerError =
      error instanceof InstrumentMetadataProviderError ? error : undefined;
    return json(
      {
        error: {
          code: providerError?.code ?? "source-unavailable",
          message:
            providerError?.code === "source-timeout"
              ? "证券元数据请求超时"
              : "证券元数据暂时不可用",
          attempts: [],
        },
      },
      errorStatus(providerError?.code ?? "source-unavailable"),
    );
  } finally {
    removeAbortListener();
    if (timeout) clearTimeout(timeout);
  }
}
