import { assertSameOriginMutation, readBoundedJson, DEFAULT_JSON_BODY_LIMIT } from "../../../lib/http";
import { writeExperiment, listExperiments } from "../../../lib/strategy/experiment-service";
import { strategyJson, strategyFailure, withStrategyDatabase } from "../http";
export const runtime = "nodejs";
export function GET(request?: Request) {
  try {
    const items = withStrategyDatabase(listExperiments);
    const id = request && new URL(request.url).searchParams.get("result");
    if (id) return strategyJson(items.find((item) => item.draft.id === id && item.status === "完成") ?? null);
    // A background list refresh must never carry balances beyond the selected view.
    return strategyJson(
      items.map((item) => ({
        ...item,
        runs: item.runs.map(({ id, date, revision }) => ({ id, date, revision })),
      })),
    );
  } catch (e) {
    return strategyFailure(e);
  }
}
export async function POST(request: Request) {
  try {
    assertSameOriginMutation(request);
    const body = await readBoundedJson(request, DEFAULT_JSON_BODY_LIMIT);
    return strategyJson(withStrategyDatabase((db) => writeExperiment(db, body)));
  } catch (e) {
    return strategyFailure(e);
  }
}
