import { openSqliteDatabase } from "../../../db/sqlite";
import {
  readFxSnapshot,
} from "../../lib/fx/storage";
import { refreshFxSnapshot } from "../../lib/fx/service";
import { apiErrorResponse, noStoreJson } from "../../lib/http";
import { validateFxMutation } from "./http";

export const runtime = "nodejs";

export async function GET() {
  try {
    return noStoreJson({ snapshot: readFxSnapshot(openSqliteDatabase()) });
  } catch {
    return noStoreJson(
      { error: { code: "database-unavailable", message: "汇率快照存储不可用" } },
      503,
    );
  }
}

export async function POST(request?: Request) {
  if (request) {
    try {
      await validateFxMutation(request);
    } catch (error) {
      return apiErrorResponse(error);
    }
  }
  try {
    const result = await refreshFxSnapshot(openSqliteDatabase());
    return noStoreJson(result, result.status === "unavailable" ? 503 : 200);
  } catch {
    return noStoreJson(
      { error: { code: "database-unavailable", message: "汇率快照存储不可用" } },
      503,
    );
  }
}
