import { openSqliteDatabase } from "../../../../db/sqlite";
import { noStoreJson } from "../../../lib/http";
import { SqliteStore } from "../../../lib/storage/sqlite-store";
import type { LiveFillPageOptions } from "../../../lib/storage/live-index-store";

export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };
const revisionPattern = /^[0-9a-f]{64}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value: string) {
  if (!datePattern.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function reply(body: unknown, status = 200) {
  return noStoreJson(body, status);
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
  const fillQuery = fillPage !== null;
  const descending = params.get("descending");
  const from = params.get("from");
  const to = params.get("to");
  const fillParamsValid = fillQuery && [...params.keys()].every(key =>
    ["fillPage", "revision", "descending", "from", "to"].includes(key)) &&
    ["fillPage", "revision", "descending", "from", "to"].every(key => params.getAll(key).length <= 1) &&
    (descending === null || descending === "1") &&
    (from === null || validDate(from)) && (to === null || validDate(to)) &&
    (from === null || to === null || from <= to);
  if (check !== null) {
    if (params.size !== 1 || !revisionPattern.test(check)) return reply({ error: "invalid-request" }, 400);
  } else if (fillPage !== null) {
    if (!fillParamsValid || !revision || !revisionPattern.test(revision) ||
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
    const fillOptions: LiveFillPageOptions | undefined = fillQuery && (descending !== null || from !== null || to !== null)
      ? { descending: descending === "1", ...(from !== null ? { from } : {}), ...(to !== null ? { to } : {}) }
      : undefined;
    const result = directory ? store.getLiveDirectory()
      : fillPage !== null ? store.getLiveFillPage(Number(fillPage), revision!, fillOptions)
      : store.getLiveDetail(instrument!, revision!);
    return result === null ? reply({ error: "unavailable" }, 409) : reply(result);
  } catch {
    return reply({ error: "database-unavailable" }, 503);
  }
}
