import { openSqliteDatabase } from "../../../../db/sqlite";
import { getSqliteStore } from "../../../lib/storage/sqlite-store";
import { assertSameOriginMutation, readBoundedJson, apiErrorResponse, mapLegacyDomainError, DEFAULT_JSON_BODY_LIMIT } from "../../../lib/http";
export const runtime = "nodejs";
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
export async function GET(request: Request) {
  const instrumentId = new URL(request.url).searchParams.get("instrumentId");
  if (!instrumentId) return reply({ error: { message: "缺少股票范围" } }, 400);
  try { return reply(getSqliteStore(openSqliteDatabase()).getTradeRevisions(instrumentId)); }
  catch { return reply({ error: { message: "无法读取修订记录" } }, 503); }
}
export async function POST(request: Request) {
  try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
  let input;
  try { input = await readBoundedJson(request, DEFAULT_JSON_BODY_LIMIT); } catch (error) { return apiErrorResponse(error); }
  try {
    const store = getSqliteStore(openSqliteDatabase());
    return reply(new URL(request.url).searchParams.get("result") === "changes" ? store.reviseTradesDelta(input) : store.reviseTrades(input));
  }
  catch (error) {
    const mapped = mapLegacyDomainError(error);
    if (mapped?.code === "conflict") return reply({ error: { message: "记录已变化，请重新打开数据检查核对后再提交。" } }, 409);
    if (mapped?.code === "invalid-request") return reply({ error: { message: "股票、账户或成交字段无效，请检查输入。" } }, 400);
    return reply({ error: { message: "修订未保存，请重试；原记录未改变。" } }, 503);
  }
}
