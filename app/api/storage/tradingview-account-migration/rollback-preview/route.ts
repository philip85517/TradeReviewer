import { postRollbackPreview } from "../http";
import { apiErrorResponse, assertSameOriginMutation } from "../../../../lib/http";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
  return postRollbackPreview(request);
}
