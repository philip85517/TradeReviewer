import { openSqliteDatabase } from "../../../../db/sqlite";
import { liveIndexRevision, liveIndexStatus, requestLiveIndex } from "../../../lib/storage/live-index-store";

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
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if ((origin !== null && origin !== new URL(request.url).origin) || (site && site !== "same-origin"))
    return reply({ error: "origin-mismatch" }, 403);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return reply({ error: "invalid-content-type" }, 415);
  const limit = 128;
  if (Number(request.headers.get("content-length")) > limit) return reply({ error: "too-large" }, 413);
  const reader = request.body?.getReader();
  if (!reader) return reply({ error: "invalid-request" }, 400);
  try {
    let body = "", size = 0;
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return reply({ error: "too-large" }, 413);
      }
      body += decoder.decode(next.value);
    }
    if (!/^[ \r\n\t]*\{[ \r\n\t]*\}[ \r\n\t]*$/.test(body)) return reply({ error: "invalid-request" }, 400);
  } catch {
    return reply({ error: "invalid-request" }, 400);
  } finally { reader.releaseLock(); }
  try {
    return reply(requestLiveIndex(openSqliteDatabase()));
  } catch {
    return reply({ error: "database-unavailable" }, 503);
  }
}
