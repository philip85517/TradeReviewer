import { statSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { openReadonlySqliteDatabase } from '../../../db/sqlite';
import { resolveRuntimeConfig } from '../../../scripts/runtime-config.mjs';
import { LibraryReadError, type PracticeQuery } from '../simulation-library/contracts';
import type { StatisticsSelection } from '../library-statistics';
import { BusinessProjectionUnavailable, createBusinessProjectionReadPort } from './business-projection-read-port';

type BusinessPort = ReturnType<typeof createBusinessProjectionReadPort>;
let cached: { path: string; dev: bigint; ino: bigint; db: DatabaseSync; port: BusinessPort } | undefined;
const contract = () => new LibraryReadError('contract', '请求参数无效', false);
function openPort(): BusinessPort {
  const path = resolveRuntimeConfig().databasePath;
  const file = statSync(path, { bigint: true, throwIfNoEntry: false });
  if (cached) {
    if (cached.path === path && file?.dev === cached.dev && file.ino === cached.ino) return cached.port;
    cached.db.close();
    cached = undefined;
  }
  if (!file) throw new BusinessProjectionUnavailable('initializing');
  const db = openReadonlySqliteDatabase(path);
  try {
    const tables = db.prepare("SELECT count(*) AS count FROM sqlite_master WHERE type='table' AND name IN ('library_projection_head','library_projection_versions','library_projection_practices','library_projection_pairs')").get() as {count:number};
    if (tables.count !== 4) throw new BusinessProjectionUnavailable('initializing');
    const port = createBusinessProjectionReadPort(db);
    cached = { path, dev: file.dev, ino: file.ino, db, port };
    return port;
  } catch (error) { db.close(); throw error; }
}
const statuses = { contract: 400, 'not-found': 404, 'version-expired': 409, forbidden: 403, network: 503 } as const;
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
export async function handleLibraryRead(request: Request, operation: string): Promise<Response> {
  if (!['options', 'practices', 'statistics', 'detail', 'pairs', 'replay'].includes(operation)) return json({ error: { code: 'not-found', message: '未找到', retryable: false } }, 404);
  try {
    const params = new URL(request.url).searchParams;
    const allowed: Record<string, string[]> = { options: ['mode','from','to'], practices: ['from','to','market','accountId','search','sort','pageIndex','pageSize'], statistics: ['from','to','market','accountId','search','sort','pageIndex','pageSize','metric','bucket','page'], detail: ['practiceId','revisionId','practiceVersion'], replay: ['practiceId','revisionId','practiceVersion','pairId','action','step'], pairs: ['practiceId','revisionId','practiceVersion','pageIndex','pageSize'] };
    for (const name of params.keys()) if (!allowed[operation].includes(name) && name !== 'snapshotVersion' || params.getAll(name).length !== 1) throw contract();
    const get = (name: string, empty = false) => { const v = params.get(name); if (v === null || (!empty && !v)) throw contract(); return v; };
    const integer = (name: string) => { const v = get(name); if (!/^[1-9]\d*$/.test(v) || !Number.isSafeInteger(Number(v))) throw contract(); return Number(v); };
    const snapshot = params.get('snapshotVersion'); if (snapshot === '') throw contract();
    const context = { signal: request.signal, ...(snapshot === null ? {} : { snapshotVersion: snapshot }) };
    const port = openPort();
    if (operation === 'options') { const mode = get('mode'); if (mode !== 'simulation') throw contract(); return json(await port.readOptions({mode,from:get('from',true),to:get('to',true)},context)); }
    if (operation === 'practices') { const sort = get('sort'); const pageSize = integer('pageSize'); if ((sort !== 'date-asc' && sort !== 'date-desc') || pageSize !== 6) throw contract(); const query: PracticeQuery = {from:get('from',true),to:get('to',true),market:get('market',true),accountId:get('accountId',true),search:get('search',true),sort,pageIndex:integer('pageIndex'),pageSize:6}; return json(await port.readPracticePage(query,context)); }
    if (operation === 'statistics') {
      const sort = get('sort'); const pageSize = integer('pageSize');
      if ((sort !== 'date-asc' && sort !== 'date-desc') || pageSize !== 6 || !port.readStatistics) throw contract();
      const bucket = get('bucket', true);
      if (bucket !== 'null' && !/^[0-4]$/.test(bucket)) throw contract();
      const metric = get('metric'); if (metric !== 'rate' && metric !== 'amount') throw contract();
      const query: PracticeQuery = {from:get('from',true),to:get('to',true),market:get('market',true),accountId:get('accountId',true),search:get('search',true),sort,pageIndex:integer('pageIndex'),pageSize:6};
      const selection: StatisticsSelection = { metric, bucket: bucket === 'null' ? null : Number(bucket), page: integer('page') };
      return json(await port.readStatistics(query, selection, context));
    }
    const practiceId = get('practiceId'); const revisionId = params.get('revisionId'); const practiceVersion = params.get('practiceVersion');
    if ((revisionId === null) !== (practiceVersion === null) || revisionId === '' || practiceVersion === '') throw contract();
    if (operation === 'replay') {
      const action = get('action');
      if (action !== 'start' && action !== 'bar' && action !== 'trade' && action !== 'restore') throw contract();
      const step = get('step') === '0' ? 0 : integer('step');
      if (!snapshot || !revisionId || !practiceVersion || (action === 'start' && step !== 0)) throw contract();
      const target = { practiceId, revisionId, practiceVersion, snapshotVersion: snapshot, pairId: get('pairId') };
      return json(await port.readPairReplay(target, action, step, context));
    }
    if (operation === 'detail') return json(await port.readPracticeDetail({practiceId,...(revisionId === null ? {} : {revisionId,practiceVersion:practiceVersion!})},context));
    if (revisionId === null || integer('pageSize') !== 6) throw contract();
    return json(await port.readPairPage({practiceId,revisionId,practiceVersion:practiceVersion!},{pageIndex:integer('pageIndex'),pageSize:6},context));
  } catch (error) {
    if (error instanceof BusinessProjectionUnavailable) {
      const messages = { initializing: '交易库正在准备结果，请稍后重试', updating: '交易库数据更新中，请稍后重试', failed: '交易库结果更新失败，请稍后重试' } as const;
      return json({error:{code:'network',message:messages[error.reason],retryable:true,availability:error.reason}},503);
    }
    if (error instanceof LibraryReadError) return json({error:{code:error.code,message: error.code === 'version-expired' ? '快照已过期' : error.code === 'not-found' ? '未找到' : error.code === 'forbidden' ? '无权访问' : error.code === 'network' ? '服务不可用' : '请求或数据无效',retryable:error.retryable}}, statuses[error.code]);
    return json({error:{code:'network',message:'服务不可用',retryable:true}},503);
  }
}
