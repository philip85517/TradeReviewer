import { openSqliteDatabase } from "../../../../db/sqlite";
import { SqliteStore } from "../../../lib/storage/sqlite-store";

export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };
const revisionPattern = /^[0-9a-f]{64}$/;

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers });
}

/** Read the catalog, check its revision or load a single instrument or fill page.
 * A miss must never silently return a full bootstrap. */
export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const instrument = params.get("instrumentId");
  const fillPage = params.get("fillPage");
  const revision = params.get("revision");
  const check = params.get("checkRevision");
  const directory = params.size === 0;
  if (check !== null) {
    if (params.size !== 1 || !revisionPattern.test(check)) return reply({ error: "invalid-request" }, 400);
  } else if (fillPage !== null) {
    if (params.size !== 2 || !revision || !revisionPattern.test(revision) ||
        !/^[1-9]\d*$/.test(fillPage) || !Number.isSafeInteger(Number(fillPage))) {
      return reply({ error: "invalid-request" }, 400);
    }
  } else if (!directory && (params.size !== 2 || !instrument || instrument.trim() !== instrument ||
      instrument.length > 200 || [...instrument].some(char => char.charCodeAt(0) < 32) ||
      !revision || !revisionPattern.test(revision))) {
    return reply({ error: "invalid-request" }, 400);
  }
  try {
    const store = new SqliteStore(openSqliteDatabase());
    if (check !== null) {
      return store.matchesLiveDirectoryRevision(check)
        ? new Response(null, { status: 204, headers })
        : reply({ error: "unavailable" }, 409);
    }
    const result = directory ? store.getLiveDirectory()
      : fillPage !== null ? store.getLiveFillPage(Number(fillPage), revision!)
      : store.getLiveDetail(instrument!, revision!);
    return result === null ? reply({ error: "unavailable" }, 409) : reply(result);
  } catch {
    return reply({ error: "database-unavailable" }, 503);
  }
}
