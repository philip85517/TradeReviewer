import { assertSameOriginMutation, readBoundedJson, apiErrorResponse, DEFAULT_JSON_BODY_LIMIT } from "../../../lib/http";
import type { StrategyDefinitionInput } from "../../../lib/contracts/strategy";
import { deleteStrategy, getStrategy, updateStrategy } from "../../../lib/strategy/strategy-service";
import { strategyFailure, strategyJson, withStrategyDatabase } from "../http";

export const runtime = "nodejs";
type Context = { params: Promise<{ strategyId: string }> };

export async function GET(_request: Request, context: Context): Promise<Response> {
  const params = await context.params;
  try { return strategyJson(withStrategyDatabase(database => getStrategy(database, params.strategyId))); } catch (error) { return strategyFailure(error); }
}

export async function PUT(request: Request, context: Context): Promise<Response> {
  try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
  let body: unknown;
  try { body = await readBoundedJson(request, DEFAULT_JSON_BODY_LIMIT); } catch (error) { return apiErrorResponse(error); }
  const params = await context.params; const candidate = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  try { return strategyJson(withStrategyDatabase(database => updateStrategy(database, params.strategyId, (candidate.definition ?? candidate) as StrategyDefinitionInput, typeof candidate.expectedVersion === "number" ? candidate.expectedVersion : undefined))); } catch (error) { return strategyFailure(error); }
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
  const params = await context.params;
  try { withStrategyDatabase(database => deleteStrategy(database, params.strategyId)); return strategyJson({ ok: true }); } catch (error) { return strategyFailure(error); }
}
