import { openSqliteDatabase } from "../../../../db/sqlite";
import { isChartSettings } from "../../../lib/storage/chart-settings-contract";
import { getSqliteStore } from "../../../lib/storage/sqlite-store";
import { assertSameOriginMutation, readBoundedJson, apiErrorResponse, DEFAULT_JSON_BODY_LIMIT } from "../../../lib/http";

export const runtime = "nodejs";
function response(body: unknown, status = 200) { return Response.json(body, { status, headers: { "Cache-Control": "no-store" } }); }
export async function GET() { try { return response(getSqliteStore(openSqliteDatabase()).getSettings()); } catch { return response({ error: { code: "storage-unavailable", message: "storage unavailable" } }, 503); } }
export async function PUT(request: Request) {
  try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
  let value: unknown;
  try { value = await readBoundedJson(request, DEFAULT_JSON_BODY_LIMIT); } catch (error) { return apiErrorResponse(error); }
  if (!isChartSettings(value)) return response({ error: { code: "invalid-request", message: "invalid request" } }, 400);
  // The bootstrap may also contain unrelated settings. Only persist chart fields.
  const { version, showGrid, showVolume, showExecutions, showAverageCost, colorScheme } = value;
  const chart = { version, showGrid, showVolume, showExecutions, showAverageCost, colorScheme };
  try {
    getSqliteStore(openSqliteDatabase()).putSettings(chart);
    return response(chart);
  } catch {
    return response({ error: { code: "storage-unavailable", message: "storage unavailable" } }, 503);
  }
}
