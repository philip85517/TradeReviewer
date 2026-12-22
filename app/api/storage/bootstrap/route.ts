import { openSqliteDatabase } from "../../../../db/sqlite";
import { noStoreJson } from "../../../lib/http";
import { getSqliteStore } from "../../../lib/storage/sqlite-store";

export const runtime = "nodejs";

export async function GET(request?: Request) {
  try {
    return new Response(getSqliteStore(openSqliteDatabase()).getBootstrapJson(request ? new URL(request.url).searchParams.get("live") === "effective" : false), {
      headers: { "Cache-Control": "no-store", "Content-Type": "application/json" },
    });
  } catch {
    return noStoreJson(
      { error: { code: "database-unavailable", message: "Storage database is unavailable" } },
      503,
    );
  }
}
