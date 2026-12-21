import { openSqliteDatabase } from "../../../../db/sqlite";
import type { MergeTradeDataInput } from "../../../lib/storage/sqlite-contracts";
import { getSqliteStore } from "../../../lib/storage/sqlite-store";
import { assertSameOriginMutation, readBoundedJson, LARGE_JSON_BODY_LIMIT, apiErrorResponse, mapLegacyDomainError } from "../../../lib/http";

export const runtime = "nodejs";

function response(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
function failure(code: "invalid-request" | "not-found" | "conflict" | "execution-identity-conflict" | "storage-unavailable", status: number) {
  return response({ error: { code, message: code.replaceAll("-", " ") } }, status);
}
function parseMerge(value: unknown): MergeTradeDataInput | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const { executions, instruments, importHistory, replaceExecutionIds, expectedReplacements } = value as Partial<MergeTradeDataInput>;
  if (!Array.isArray(executions) ||
      (instruments !== undefined && !Array.isArray(instruments)) ||
      (importHistory !== undefined && !Array.isArray(importHistory)) ||
      (expectedReplacements !== undefined && !Array.isArray(expectedReplacements)) ||
      (replaceExecutionIds !== undefined && (!Array.isArray(replaceExecutionIds) ||
        replaceExecutionIds.some(id => typeof id !== "string")))) return undefined;
  return { executions, instruments, importHistory, replaceExecutionIds, expectedReplacements };
}

export async function GET() {
  try {
    const store = getSqliteStore(openSqliteDatabase());
    return response({ executions: store.getExecutions(), importHistory: store.getImportHistory(), instruments: store.getInstruments() });
  } catch { return failure("storage-unavailable", 503); }
}
export async function PUT(request: Request) {
  try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
  let body: unknown;
  try { body = await readBoundedJson(request, LARGE_JSON_BODY_LIMIT); } catch (error) { return apiErrorResponse(error); }
  const input = parseMerge(body);
  if (!input) return failure("invalid-request", 400);
  try { return response(getSqliteStore(openSqliteDatabase()).mergeTradeData(input)); }
  catch (error) {
    console.error("Trade import merge failed:", error instanceof Error ? error.message : "unknown error");
    if (error instanceof Error && [
      "Execution replacement identity conflict",
      "Account correction replacement identity conflict",
      "Account correction identity conflict",
    ].includes(error.message)) return failure("execution-identity-conflict", 409);
    if (error instanceof Error && error.message === "Simulation context conflict") return failure("conflict", 409);
    const mapped = mapLegacyDomainError(error);
    if (mapped?.code === "not-found") return failure("not-found", 404);
    if (mapped?.code === "invalid-request") return failure("invalid-request", 400);
    return failure("storage-unavailable", 503);
  }
}
