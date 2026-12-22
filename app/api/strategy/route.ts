import { assertSameOriginMutation, readBoundedJson, apiErrorResponse, DEFAULT_JSON_BODY_LIMIT } from "../../lib/http";
import type { StrategyDefinitionInput } from "../../lib/contracts/strategy";
import { createStrategy, listStrategies } from "../../lib/strategy/strategy-service";
import { strategyFailure, strategyJson, withStrategyDatabase } from "./http";

export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  try { return strategyJson(withStrategyDatabase(database => listStrategies(database))); } catch (error) { return strategyFailure(error); }
}

export async function POST(request: Request): Promise<Response> {
  try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
  let body: unknown;
  try { body = await readBoundedJson(request, DEFAULT_JSON_BODY_LIMIT); } catch (error) { return apiErrorResponse(error); }
  try { return strategyJson(withStrategyDatabase(database => createStrategy(database, body as StrategyDefinitionInput)), 201); } catch (error) { return strategyFailure(error); }
}
