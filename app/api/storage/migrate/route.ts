import { openSqliteDatabase } from "../../../../db/sqlite";
import type { BrowserStatePayload } from "../../../lib/storage/sqlite-contracts";
import { getSqliteStore } from "../../../lib/storage/sqlite-store";
import { assertSameOriginMutation, readBoundedJson, apiErrorResponse, mapLegacyDomainError, LARGE_JSON_BODY_LIMIT } from "../../../lib/http";

export const runtime = "nodejs";

const COLLECTIONS = [
  "executions", "importHistory", "instruments", "reviews", "reviewStates",
  "tagSuggestions", "marketDataJobs", "dailyCandles", "marketCandles", "coverage",
  "intervalCoverage", "providerSymbols",
] as const;

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function invalidPayload(message = "Migration payload is invalid") {
  return json({ error: { code: "invalid-payload", message } }, 400);
}

function parsePayload(value: unknown): BrowserStatePayload | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const payload = value as Record<string, unknown>;
  if (
    payload.version !== 1
    || typeof payload.sourceClientId !== "string" || !payload.sourceClientId
    || typeof payload.sourceFingerprint !== "string" || !payload.sourceFingerprint
    || !payload.settings || typeof payload.settings !== "object" || Array.isArray(payload.settings)
    || COLLECTIONS.some((field) => !Array.isArray(payload[field]))
  ) {
    return undefined;
  }
  return payload as BrowserStatePayload;
}

export async function POST(request: Request) {
  try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
  let body: unknown;
  try {
    body = await readBoundedJson(request, LARGE_JSON_BODY_LIMIT);
  } catch (error) {
    return apiErrorResponse(error);
  }

  const payload = parsePayload(body);
  if (!payload) return invalidPayload();

  try {
    return json(getSqliteStore(openSqliteDatabase()).mergeBrowserState(payload));
  } catch (error) {
    if (mapLegacyDomainError(error)?.code === "invalid-request") return invalidPayload();
    return json(
      { error: { code: "database-unavailable", message: "Storage database is unavailable" } },
      503,
    );
  }
}
