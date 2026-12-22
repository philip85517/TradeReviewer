import { assertSameOriginMutation, readBoundedJson, apiErrorResponse, DEFAULT_JSON_BODY_LIMIT } from "../../../../lib/http";
import type { StrategyRunInput } from "../../../../lib/contracts/strategy";
import { createRun, listRuns } from "../../../../lib/strategy/strategy-service";
import { strategyFailure, strategyJson, withStrategyDatabase } from "../../http";

export const runtime = "nodejs";
type Context = { params: Promise<{ strategyId: string }> };

export async function GET(_request: Request, context: Context): Promise<Response> {
  const params = await context.params;
  try { return strategyJson(withStrategyDatabase(database => listRuns(database, params.strategyId))); } catch (error) { return strategyFailure(error); }
}

export async function POST(request: Request, context: Context): Promise<Response> {
  try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
  let body: unknown;
  try { body = await readBoundedJson(request, DEFAULT_JSON_BODY_LIMIT); } catch (error) { return apiErrorResponse(error); }
  const params = await context.params;
  try { return strategyJson(withStrategyDatabase(database => createRun(database, params.strategyId, (body ?? {}) as StrategyRunInput)), 201); } catch (error) { return strategyFailure(error); }
}
