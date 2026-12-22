import { assertSameOriginMutation, readBoundedJson, apiErrorResponse, DEFAULT_JSON_BODY_LIMIT } from "../../../../../lib/http";
import type { StrategyViewInput } from "../../../../../lib/contracts/strategy";
import { setRunView } from "../../../../../lib/strategy/strategy-service";
import { strategyFailure, strategyJson, withStrategyDatabase } from "../../../http";

export const runtime = "nodejs";
type Context = { params: Promise<{ runId: string }> };

export async function PUT(request: Request, context: Context): Promise<Response> {
  try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
  let body: unknown;
  try { body = await readBoundedJson(request, DEFAULT_JSON_BODY_LIMIT); } catch (error) { return apiErrorResponse(error); }
  const params = await context.params;
  try { return strategyJson(withStrategyDatabase(database => setRunView(database, params.runId, body as StrategyViewInput))); } catch (error) { return strategyFailure(error); }
}
