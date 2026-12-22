import { assertSameOriginMutation, readBoundedJson, apiErrorResponse, DEFAULT_JSON_BODY_LIMIT } from "../../../../../lib/http";
import type { StrategyAdvanceInput } from "../../../../../lib/contracts/strategy";
import { advanceRun } from "../../../../../lib/strategy/strategy-service";
import { strategyFailure, strategyJson, withStrategyDatabase } from "../../../http";

export const runtime = "nodejs";
type Context = { params: Promise<{ runId: string }> };

export async function POST(request: Request, context: Context): Promise<Response> {
  try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
  let body: unknown;
  try { body = await readBoundedJson(request, DEFAULT_JSON_BODY_LIMIT); } catch (error) { return apiErrorResponse(error); }
  const params = await context.params;
  try { return strategyJson(withStrategyDatabase(database => advanceRun(database, params.runId, (body ?? {}) as StrategyAdvanceInput))); } catch (error) { return strategyFailure(error); }
}
