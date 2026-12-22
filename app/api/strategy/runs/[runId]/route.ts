import { getRunProjection } from "../../../../lib/strategy/strategy-service";
import { strategyFailure, strategyJson, withStrategyDatabase } from "../../http";

export const runtime = "nodejs";
type Context = { params: Promise<{ runId: string }> };

export async function GET(request: Request, context: Context): Promise<Response> {
  const params = await context.params;
  try { return strategyJson(withStrategyDatabase(database => getRunProjection(database, params.runId, new URL(request.url).searchParams.get("viewDate") ?? undefined))); } catch (error) { return strategyFailure(error); }
}
