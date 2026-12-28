import { assertSameOriginMutation, readBoundedJson, DEFAULT_JSON_BODY_LIMIT } from "../../../lib/http";
import { replay } from "../../../lib/strategy/replay-service";
import { strategyJson, strategyFailure, withStrategyDatabase } from "../http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    assertSameOriginMutation(request);
    const body = await readBoundedJson(request, DEFAULT_JSON_BODY_LIMIT);
    const format = request.headers.get("X-Strategy-Replay");
    return strategyJson(withStrategyDatabase((db) => replay(db, body, format)));
  } catch (e) {
    return strategyFailure(e);
  }
}
