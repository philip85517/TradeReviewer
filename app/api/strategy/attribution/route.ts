import "server-only";

import { readStrategyAttribution } from "../../../lib/strategy/strategy-attribution-service";
import { strategyFailure, strategyJson, withStrategyDatabase } from "../http";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const strategy = params.get("strategyId");
    const version = params.get("strategyVersionId");
    const currency = params.get("currency")?.toUpperCase();
    const response = withStrategyDatabase(database => readStrategyAttribution(database, { strategy, version, currency }));
    return strategyJson(response);
  } catch (error) {
    return strategyFailure(error);
  }
}
