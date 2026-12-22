import { openSqliteDatabase } from "../../../../../db/sqlite";
import { noStoreJson } from "../../../../lib/http";
import { listRecallReviewSummaries } from "../../../../lib/recall/server-repository";

export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  try {
    return noStoreJson({ summaries: listRecallReviewSummaries(openSqliteDatabase()) });
  } catch {
    return noStoreJson(
      { error: { code: "storage-unavailable", message: "Recall summaries are unavailable" } },
      503,
    );
  }
}
