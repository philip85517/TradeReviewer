import { openSqliteDatabase } from "../../../../db/sqlite";
import { liveIndexRevision, liveIndexStatus, requestLiveIndex } from "../../../lib/storage/live-index-store";
import { assertSameOriginMutation, readBoundedJson, apiErrorResponse } from "../../../lib/http";

export const runtime = "nodejs";

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function GET(request: Request) {
  try {
    const db = openSqliteDatabase();
    return reply(new URL(request.url).searchParams.get("revision") === "1"
      ? { revision: liveIndexRevision(db) } : liveIndexStatus(db));
  } catch {
    return reply({ error: "database-unavailable" }, 503);
  }
}

export async function POST(request: Request) {
  try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return reply({ error: "invalid-content-type" }, 415);
  try {
    const body = await readBoundedJson(request, 128);
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length > 0)
      return reply({ error: "invalid-request" }, 400);
  } catch (error) {
    return apiErrorResponse(error);
  }
  try {
    return reply(requestLiveIndex(openSqliteDatabase()));
  } catch {
    return reply({ error: "database-unavailable" }, 503);
  }
}
