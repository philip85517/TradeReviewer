import { openExistingSqliteDatabase } from '../../../../db/sqlite';
import { RecallEvidenceIndex } from '../../../lib/recall/evidence-index';
import type { RecallEvidenceScope, RecallEvidenceToken } from '../../../lib/recall/evidence-contracts';
import { assertSameOriginMutation, readBoundedJson, apiErrorResponse, DEFAULT_JSON_BODY_LIMIT } from '../../../lib/http';

export const runtime = 'nodejs';
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const invalid = () => json({ error: { code: 'invalid-evidence-request', message: 'Invalid evidence request' } }, 400);
function valid(scope: RecallEvidenceScope, token: RecallEvidenceToken): boolean {
  return !!scope && !!token && typeof scope.account === 'string' && scope.account.length <= 500 && typeof scope.instrument === 'string' && !!scope.instrument.trim() && scope.instrument.length <= 200 && token.account === scope.account && token.instrument === scope.instrument && typeof token.instance === 'string' && !!token.instance && token.instance.length <= 500 && typeof token.rule === 'string' && !!token.rule && token.rule.length <= 500 && Number.isSafeInteger(token.version) && token.version >= 1;
}
export async function GET(request: Request) {
  const p = new URL(request.url).searchParams;
  const keys = ['account', 'instrument', 'instance', 'rule', 'version', 'episodeId'];
  if (keys.some(key => p.getAll(key).length !== 1) || [...p.keys()].some(key => !keys.includes(key))) return invalid();
  const version = p.get('version')!;
  const scope = { account: p.get('account')!, instrument: p.get('instrument')! };
  const token = { ...scope, instance: p.get('instance')!, rule: p.get('rule')!, version: Number(version) };
  const episodeId = p.get('episodeId')!;
  if (!/^[1-9]\d*$/.test(version) || !valid(scope, token) || !episodeId || episodeId.length > 500) return invalid();
  const largestReady = { status:'ready', token, episodeId, digest:'a'.repeat(64), executionCount:Number.MAX_SAFE_INTEGER };
  if (Buffer.byteLength(JSON.stringify(largestReady), 'utf8') >= 2048) return invalid();
  try {
    const db = openExistingSqliteDatabase(true);
    try {
      const result = new RecallEvidenceIndex(db).read(scope, episodeId, token);
      if (result.status === 'ready' && Buffer.byteLength(JSON.stringify(result), 'utf8') >= 2048) throw new Error('Evidence exceeds response limit');
      return json(result);
    } finally { db.close(); }
  }
  catch { return json({ error: { code: 'database-unavailable', message: 'Storage database is unavailable' } }, 503); }
}
export async function POST(request: Request) {
  try { assertSameOriginMutation(request); } catch (error) { return apiErrorResponse(error); }
  let body: { scope: RecallEvidenceScope; expectedToken: RecallEvidenceToken };
  try { body = await readBoundedJson(request, DEFAULT_JSON_BODY_LIMIT); } catch (error) { return apiErrorResponse(error); }
  if (!body || !valid(body.scope, body.expectedToken)) return invalid();
  try {
    const db = openExistingSqliteDatabase(false);
    try { return json({ retried: new RecallEvidenceIndex(db).retry(body.scope, body.expectedToken) }); }
    finally { db.close(); }
  }
  catch { return json({ error: { code: 'database-unavailable', message: 'Storage database is unavailable' } }, 503); }
}
