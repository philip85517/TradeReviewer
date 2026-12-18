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

const CACHE_CONTROL = "public, max-age=21600, stale-while-revalidate=86400";
const MAX_REQUESTS_PER_MINUTE = 30;
const requestsByClient = new Map<
  string,
  { windowStartedAt: number; acceptedRequests: number }
>();

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: status === 200 ? { "Cache-Control": CACHE_CONTROL } : undefined,
  });
}

function clientId(request: Request) {
  return (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "local"
  );
}

function isRateLimited(request: Request) {
  const key = clientId(request);
  const now = Date.now();
  const current = requestsByClient.get(key);
  if (
    !current ||
    now < current.windowStartedAt ||
    now - current.windowStartedAt >= 60_000
  ) {
    requestsByClient.set(key, {
      windowStartedAt: now,
      acceptedRequests: 1,
    });
  } else if (current.acceptedRequests >= MAX_REQUESTS_PER_MINUTE) {
    return true;
  } else {
    current.acceptedRequests += 1;
  }

  if (requestsByClient.size > 1_000) {
    const oldestKey = requestsByClient.keys().next().value;
    if (typeof oldestKey === "string") requestsByClient.delete(oldestKey);
  }
  return false;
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

  if (isRateLimited(request)) {
    return json(
      {
        error: {
          code: "rate-limited",
          message: "请求过于频繁，请稍后再试",
        },
      },
      429,
    );
  }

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
