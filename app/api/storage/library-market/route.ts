import { openSqliteDatabase } from "../../../../db/sqlite";
import { parseLibraryMarketRequest, readLibraryMarket } from "../../../lib/storage/library-market";
import { assertSameOriginMutation, readBoundedJson, apiErrorResponse, DEFAULT_JSON_BODY_LIMIT } from "../../../lib/http";

export const runtime = "nodejs";

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
  let value: unknown;
  try { value = await readBoundedJson(request, DEFAULT_JSON_BODY_LIMIT); } catch (error) { return apiErrorResponse(error); }
  const items = parseLibraryMarketRequest(value);
  if (!items) return json({ error: { code: "invalid-request", message: "Invalid market batch" } }, 400);
  try {
    return json({ items: readLibraryMarket(openSqliteDatabase(), items) });
  } catch {
    return json({ error: { code: "storage-unavailable", message: "Storage unavailable" } }, 503);
  }
}
