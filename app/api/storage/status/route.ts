import { openSqliteDatabase } from "../../../../db/sqlite";
import { noStoreJson } from "../../../lib/http";
import { getSqliteStore } from "../../../lib/storage/sqlite-store";

export const runtime = "nodejs";

const STORAGE_DATABASE_LABEL = "tradereview.sqlite";

export async function GET() {
  try {
    const status = getSqliteStore(openSqliteDatabase()).getStatus();
    return noStoreJson({ ...status, databasePath: STORAGE_DATABASE_LABEL });
  } catch {
    return noStoreJson(
      { error: { code: "database-unavailable", message: "Storage database is unavailable" } },
      503,
    );
  }
}
