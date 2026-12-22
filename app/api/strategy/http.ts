import { apiErrorResponse, ApiDomainError } from "../../lib/http";
import { openExistingSqliteDatabase } from "../../../db/sqlite";

export function strategyJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function strategyFailure(error: unknown): Response {
  if (error instanceof ApiDomainError) return apiErrorResponse(error);
  return strategyJson({ error: { code: "storage-unavailable", message: "策略存储暂时不可用" } }, 503);
}

export function withStrategyDatabase<T>(work: (database: ReturnType<typeof openExistingSqliteDatabase>) => T): T {
  const database = openExistingSqliteDatabase(false);
  try { return work(database); } finally { database.close(); }
}
