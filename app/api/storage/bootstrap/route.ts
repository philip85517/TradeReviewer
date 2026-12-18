import { openSqliteDatabase } from "../../../../db/sqlite";
import { getSqliteStore } from "../../../lib/storage/sqlite-store";

export const runtime = "nodejs";

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET(request?: Request) {
  try {
    return new Response(getSqliteStore(openSqliteDatabase()).getBootstrapJson(request ? new URL(request.url).searchParams.get("live") === "effective" : false), {
      headers: { "Cache-Control": "no-store", "Content-Type": "application/json" },
    });
  } catch {
    return json(
      { error: { code: "database-unavailable", message: "Storage database is unavailable" } },
      503,
    );
  }
}
