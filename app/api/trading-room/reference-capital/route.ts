import { openSqliteDatabase } from "../../../../db/sqlite";
import { getSqliteStore } from "../../../lib/storage/sqlite-store";
import { ApiDomainError, assertSameOriginMutation, readBoundedJson, apiErrorResponse, DEFAULT_JSON_BODY_LIMIT } from "../../../lib/http";
import { deleteReferenceCapital, emptyReferenceCapitalState, normalizeReferenceCapitalState, normalizeReferenceCapitalDraft, REFERENCE_CAPITAL_SETTINGS_KEY, upsertReferenceCapital, validateReferenceCapitalDraft, validateReferenceCapitalState, type ReferenceCapitalState } from "../../../lib/principal/reference-capital-model";

export const runtime = "nodejs";
type Store = {
  getSettings: () => Record<string, unknown>;
  updateSetting: <T>(key: string, update: (current: unknown) => T) => T;
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const error = (code: string, message: string, status: number) => json({ error: { code, message } }, status);
class ReferenceCapitalOverlapError extends Error {
  readonly code = "overlap" as const;
}
const readState = (raw: unknown): ReferenceCapitalState => {
  const value = raw ?? emptyReferenceCapitalState();
  const problem = validateReferenceCapitalState(value);
  if (problem) throw new Error(problem);
  return normalizeReferenceCapitalState(value);
};
const read = (store: Store): ReferenceCapitalState => readState(store.getSettings()[REFERENCE_CAPITAL_SETTINGS_KEY]);

export function createReferenceCapitalHandlers(store: Store) {
  return {
    async GET(): Promise<Response> { try { return json(read(store)); } catch { return error("storage-unavailable", "参考资本暂时不可用", 503); } },
    async PUT(request: Request): Promise<Response> {
      try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
      let body: unknown; try { body = await readBoundedJson(request, DEFAULT_JSON_BODY_LIMIT); } catch (error) { return apiErrorResponse(error); }
      const draft = normalizeReferenceCapitalDraft(body); if (!draft) return error("invalid-request", "账户、币种、期间或金额无效", 400);
      try {
        const next = store.updateSetting(REFERENCE_CAPITAL_SETTINGS_KEY, current => {
          const state = readState(current);
          const conflict = validateReferenceCapitalDraft(state, draft, draft.id);
          if (conflict) throw new ReferenceCapitalOverlapError(conflict);
          return upsertReferenceCapital(state, draft);
        });
        return json(next);
      } catch (caught) {
        if (caught instanceof ReferenceCapitalOverlapError) return error("overlap", caught.message, 409);
        return error("storage-unavailable", "参考资本暂时不可用", 503);
      }
    },
    async DELETE(request: Request): Promise<Response> {
      try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
      let body: unknown; try { body = await readBoundedJson(request, DEFAULT_JSON_BODY_LIMIT); } catch (error) { return apiErrorResponse(error); }
      if (!body || typeof body !== "object" || typeof (body as Record<string, unknown>).id !== "string" || !(body as Record<string, unknown>).id) return error("invalid-request", "缺少参考资本记录 id", 400);
      try {
        const next = store.updateSetting(REFERENCE_CAPITAL_SETTINGS_KEY, current =>
          deleteReferenceCapital(readState(current), (body as Record<string, unknown>).id as string),
        );
        return json(next);
      } catch { return error("storage-unavailable", "参考资本暂时不可用", 503); }
    },
  };
}
const store = () => getSqliteStore(openSqliteDatabase());
export async function GET(request: Request) { void request; try { return await createReferenceCapitalHandlers(store()).GET(); } catch { return error("storage-unavailable", "参考资本暂时不可用", 503); } }
export async function PUT(request: Request) { try { assertSameOriginMutation(request); return await createReferenceCapitalHandlers(store()).PUT(request); } catch (caught) { if (caught instanceof ApiDomainError) return apiErrorResponse(caught); return error("storage-unavailable", "参考资本暂时不可用", 503); } }
export async function DELETE(request: Request) { try { assertSameOriginMutation(request); return await createReferenceCapitalHandlers(store()).DELETE(request); } catch (caught) { if (caught instanceof ApiDomainError) return apiErrorResponse(caught); return error("storage-unavailable", "参考资本暂时不可用", 503); } }
