import { openSqliteDatabase } from "../../../../db/sqlite";
import { isReviewSummaryNote, isReviewSummaryRevision } from "../../../lib/reviews/review-summary";
import { getSqliteStore } from "../../../lib/storage/sqlite-store";
import { assertSameOriginMutation, readBoundedJson, apiErrorResponse, DEFAULT_JSON_BODY_LIMIT } from "../../../lib/http";

export const runtime = "nodejs";

function response(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function error(
  code: "invalid-request" | "not-found" | "conflict" | "storage-unavailable",
  status: number,
) {
  return response(
    { error: { code, message: code.replaceAll("-", " ") } },
    status,
  );
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const scopeId = url.searchParams.get("scopeId");
  const rangeId = url.searchParams.get("rangeId");
  if (!scopeId?.trim() || !rangeId?.trim()) return error("invalid-request", 400);
  try {
    const note = getSqliteStore(openSqliteDatabase()).getReviewSummary(
      scopeId,
      rangeId,
    );
    return note ? response(note) : error("not-found", 404);
  } catch {
    return error("storage-unavailable", 503);
  }
}

export async function PUT(request: Request) {
  try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
  let body: unknown;
  try {
    body = await readBoundedJson(request, DEFAULT_JSON_BODY_LIMIT);
  } catch (error) {
    return apiErrorResponse(error);
  }
  if (!isReviewSummaryNote(body)) return error("invalid-request", 400);
  const base = request.headers.get("x-summary-base");
  if (base !== null && base !== "absent" && !isReviewSummaryRevision(base) && !Number.isFinite(Date.parse(base))) {
    return error("invalid-request", 400);
  }
  try {
    const store = getSqliteStore(openSqliteDatabase());
    const saved = base === null
      ? store.putReviewSummary(body)
      : store.putReviewSummary(body, base === "absent" ? "" : base);
    return saved
      ? response(saved)
      : error("conflict", 409);
  } catch (caught) {
    if (
      caught instanceof Error &&
      caught.message.startsWith("Invalid review summary")
    ) {
      return error("invalid-request", 400);
    }
    return error("storage-unavailable", 503);
  }
}
