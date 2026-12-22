import { openExistingSqliteDatabase, withSqliteTransaction } from '../../../../db/sqlite';
import { apiErrorResponse, assertSameOriginMutation, readBoundedJson } from '../../../lib/http';
import { isPracticeDateMutation, savePracticeDate } from '../../../lib/library-read-model/practice-date';

export async function PUT(request: Request): Promise<Response> {
  try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return new Response(null, { status: 415 });
  const length = Number(request.headers.get('content-length'));
  if (!Number.isSafeInteger(length) || length < 1 || length > 8192) return new Response(null, { status: 413 });
  let input: unknown;
  try { input = await readBoundedJson(request, 8192); } catch (error) { return apiErrorResponse(error); }
  if (!isPracticeDateMutation(input)) return new Response(null, { status: 400 });
  try {
    const db = openExistingSqliteDatabase(false);
    try {
      const saved = withSqliteTransaction(db, () => savePracticeDate(db, input));
      return new Response(null, { status: saved ? 204 : 409 });
    } finally { db.close(); }
  } catch {
    return new Response(null, { status: 503 });
  }
}
