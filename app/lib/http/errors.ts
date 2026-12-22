export type ApiErrorCode =
  | "invalid-request"
  | "forbidden"
  | "not-found"
  | "conflict"
  | "payload-too-large"
  | "rate-limited"
  | "service-unavailable"
  | "aborted";

/** A transport-safe error that can be mapped without inspecting its message. */
export class ApiDomainError extends Error {
  readonly name = "ApiDomainError";

  constructor(
    readonly code: ApiErrorCode,
    readonly status: 400 | 403 | 404 | 409 | 413 | 429 | 499 | 503,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export class ApiBadRequestError extends ApiDomainError {
  constructor(message = "Invalid request", options?: ErrorOptions) {
    super("invalid-request", 400, message, options);
  }
}

export class ApiForbiddenError extends ApiDomainError {
  constructor(message = "Cross-origin mutation is not allowed", options?: ErrorOptions) {
    super("forbidden", 403, message, options);
  }
}

export class ApiNotFoundError extends ApiDomainError {
  constructor(message = "Not found", options?: ErrorOptions) {
    super("not-found", 404, message, options);
  }
}

export class ApiConflictError extends ApiDomainError {
  constructor(message = "Conflict", options?: ErrorOptions) {
    super("conflict", 409, message, options);
  }
}

export class ApiPayloadTooLargeError extends ApiDomainError {
  constructor(message = "Request body is too large", options?: ErrorOptions) {
    super("payload-too-large", 413, message, options);
  }
}

export class ApiRateLimitError extends ApiDomainError {
  constructor(message = "Too many requests", options?: ErrorOptions) {
    super("rate-limited", 429, message, options);
  }
}

export class ApiAbortedError extends ApiDomainError {
  constructor(message = "Request was aborted", options?: ErrorOptions) {
    super("aborted", 499, message, options);
  }
}

export class ApiServiceUnavailableError extends ApiDomainError {
  constructor(message = "Service unavailable", options?: ErrorOptions) {
    super("service-unavailable", 503, message, options);
  }
}

/** Build a JSON response for read paths without allowing an intermediate cache. */
export function noStoreJson(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/** Keep legacy domain failures behind one mapping boundary during migration. */
export function mapLegacyDomainError(error: unknown): ApiDomainError | undefined {
  if (error instanceof ApiDomainError) return error;
  if (!(error instanceof Error)) return undefined;
  if (error.message.startsWith("Unknown instrument:")) return new ApiNotFoundError(error.message, { cause: error });
  if (error.message.startsWith("Invalid ") || error.message.includes("证券元数据结果无效")) return new ApiBadRequestError(error.message, { cause: error });
  if (/conflict/i.test(error.message)) return new ApiConflictError(error.message, { cause: error });
  return undefined;
}

export function apiErrorResponse(error: unknown, fallback: ApiDomainError = new ApiServiceUnavailableError()): Response {
  const mapped = mapLegacyDomainError(error) ?? fallback;
  return Response.json(
    { error: { code: mapped.code, message: mapped.message } },
    { status: mapped.status, headers: { "Cache-Control": "no-store" } },
  );
}
