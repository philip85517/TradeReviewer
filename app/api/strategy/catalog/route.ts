import { assertSameOriginMutation, readBoundedJson, DEFAULT_JSON_BODY_LIMIT } from "../../../lib/http";
import { mutateCatalog, readCatalog } from "../../../lib/strategy/catalog-store";
import { strategyJson, strategyFailure, withStrategyDatabase } from "../http";
export const runtime = "nodejs";
export function GET() {
  try {
    return strategyJson(withStrategyDatabase(readCatalog));
  } catch (e) {
    return strategyFailure(e);
  }
}
export async function POST(request: Request) {
  try {
    assertSameOriginMutation(request);
    const body = (await readBoundedJson(request, DEFAULT_JSON_BODY_LIMIT)) as {
      revision?: unknown;
      command?: unknown;
    } | null;
    return strategyJson(withStrategyDatabase((db) => mutateCatalog(db, body?.revision, body?.command)));
  } catch (e) {
    return strategyFailure(e);
  }
}
