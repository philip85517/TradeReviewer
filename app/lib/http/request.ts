import {
  ApiAbortedError,
  ApiBadRequestError,
  ApiDomainError,
  ApiForbiddenError,
  ApiPayloadTooLargeError,
} from "./errors";

export const DEFAULT_JSON_BODY_LIMIT = 256 * 1024;
export const LARGE_JSON_BODY_LIMIT = 32 * 1024 * 1024;

/** Throws a typed 403 before a mutation can touch storage. */
export function assertSameOriginMutation(request: Request): void {
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(request.url).origin) {
    throw new ApiForbiddenError();
  }
  const site = request.headers.get("sec-fetch-site")?.toLowerCase();
  if (site !== undefined && site !== "same-origin") {
    throw new ApiForbiddenError();
  }
}

/** Read a JSON request body with a streaming UTF-8 byte limit. */
export async function readBoundedJson<T = unknown>(request: Request, maxBytes = DEFAULT_JSON_BODY_LIMIT): Promise<T> {
  return readBody(request, maxBytes, true) as Promise<T>;
}

/** Validate a mutation's origin before consuming its bounded JSON body. */
export async function readSameOriginJson<T = unknown>(request: Request): Promise<T> {
  assertSameOriginMutation(request);
  return readBoundedJson<T>(request);
}

/** Bound even ignored payloads on operations that accept an empty POST. */
export async function drainMutationBody(request: Request): Promise<void> {
  await readBody(request, DEFAULT_JSON_BODY_LIMIT, false);
}

async function readBody(request: Request, maxBytes: number, parseJson: boolean): Promise<unknown> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    const length = Number(declaredLength);
    if (Number.isFinite(length) && length > maxBytes) throw new ApiPayloadTooLargeError();
  }
  if (!request.body && !parseJson) return;
  if (!request.body) throw new ApiBadRequestError("Request body must be valid JSON");
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let text = "";
  let size = 0;
  const cancelReader = () => { void reader.cancel().catch(() => {}); };
  request.signal.addEventListener("abort", cancelReader, { once: true });
  try {
    if (request.signal.aborted) throw new ApiAbortedError();
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (error) {
        if (request.signal.aborted) throw new ApiAbortedError("Request was aborted", { cause: error });
        throw new ApiBadRequestError("Request body could not be read", { cause: error });
      }
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxBytes) {
        cancelReader();
        throw new ApiPayloadTooLargeError();
      }
      if (!parseJson) continue;
      try {
        text += decoder.decode(chunk.value, { stream: true });
      } catch (error) {
        throw new ApiBadRequestError("Request body must be valid UTF-8", { cause: error });
      }
    }
    try {
      if (request.signal.aborted) throw new ApiAbortedError();
      if (!parseJson) return;
      text += decoder.decode();
      return JSON.parse(text);
    } catch (error) {
      if (error instanceof ApiDomainError) throw error;
      throw new ApiBadRequestError("Request body must be valid JSON", { cause: error });
    }
  } finally {
    request.signal.removeEventListener("abort", cancelReader);
    reader.releaseLock();
  }
}
