import { resultSnapshot } from "../../../lib/strategy/replay-service";
import { strategyJson, strategyFailure, withStrategyDatabase } from "../http";

export const runtime = "nodejs";
export function GET(request: Request) {
  try {
    const id = new URL(request.url).searchParams.get("id") ?? "";
    return strategyJson(withStrategyDatabase((db) => resultSnapshot(db, id)));
  } catch (error) {
    return strategyFailure(error);
  }
}
