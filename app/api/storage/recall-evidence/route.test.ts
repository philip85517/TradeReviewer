import { it, expect } from 'vitest';
import { rmSync, mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { initializeSqlite } from '../../../../db/sqlite';
import { SqliteStore } from '../../../lib/storage/sqlite-store';
import { RecallEvidenceIndex } from '../../../lib/recall/evidence-index';
import { createRecallEvidenceProducer } from '../../../lib/recall/evidence-producer';
import { buildInstrumentTradeSummaries } from '../../../lib/trades/instruments';
import { buildTradeEpisodes } from '../../../lib/trades/episodes';
import { captureRecallExecutionEvidence } from '../../../lib/recall/retained-bundles';
import { createSqliteHttpClient } from '../../../lib/storage/sqlite-http-client';
import { GET, POST } from './route';

it('serves indexed evidence and retries only failed matching tokens', async () => {
 const root = process.env.TRADEREVIEW_TEST_RESOURCE_ROOT || tmpdir();
 const outer = mkdtempSync(join(root, 'route-caller-'));
 try {
  const sentinel = join(outer,'sentinel');
  for (const suffix of ['', '-wal', '-shm']) writeFileSync(sentinel+suffix,'untouched');
  const ambient = process.env.TRADEREVIEW_DB_PATH;
  try {
   process.env.TRADEREVIEW_DB_PATH = sentinel;
   const owned = mkdtempSync(join(root, 'route-'));
   let db: DatabaseSync | undefined;
   try {
    const path = join(owned, 'test.sqlite');
    const previous = process.env.TRADEREVIEW_DB_PATH;
    try {
     process.env.TRADEREVIEW_DB_PATH = path;
     db = new DatabaseSync(path); initializeSqlite(db);
  const store = new SqliteStore(db), index = new RecallEvidenceIndex(db);
  const instrument = {id:'US:A',symbol:'A',name:'A',market:'US' as const,currency:'USD' as const};
  const buy = {id:'buy',accountId:'',accountLabel:'',instrument,side:'buy' as const,executedAt:'2025-01-02T10:00:00Z',quantity:'10',price:'10',fee:'0',source:{platform:'broker',row:1}};
  store.mergeExecutions([buy]);
  const scope = {account:'',instrument:'US:A'}, token = index.token(scope);
  db.prepare("insert into recall_evidence_scopes(account,instrument,version,status) values(?,?,0,'dirty')").run('', 'legacy/raw');
  const legacy = {account:'',instrument:'legacy/raw'}, legacyToken = index.token(legacy);
  const episode = buildInstrumentTradeSummaries(store.getExecutions()).flatMap(s => buildTradeEpisodes(s.executions))[0];
  const fetcher = async (input: string, init?: RequestInit) => { const req = new Request(`http://localhost${input}`,init); return init?.method === 'POST' ? POST(req) : GET(req); };
  const client = createSqliteHttpClient(fetcher);
  expect((await client.getRecallEvidence(legacy,'e',legacyToken)).status).toBe('updating');
  const longToken = {...token, account:'界'.repeat(480)};
  const envelope = (episodeId:string) => Buffer.byteLength(JSON.stringify({status:'ready',token:longToken,episodeId,digest:'a'.repeat(64),executionCount:Number.MAX_SAFE_INTEGER}));
  let n=1; while(envelope('\\'.repeat(n+1))<2048) n++;
  const boundary = (count:number) => new Request(`http://localhost/api/storage/recall-evidence?${new URLSearchParams({...longToken,version:String(longToken.version),episodeId:'\\'.repeat(count)})}`);
  expect((await GET(boundary(n))).status).toBe(200);
  expect((await GET(boundary(n+1))).status).toBe(400);
  const tooLong = new URLSearchParams({...legacyToken,version:String(legacyToken.version),episodeId:'e'.repeat(501)});
  expect((await GET(new Request(`http://localhost/api/storage/recall-evidence?${tooLong}`))).status).toBe(400);
  db.prepare('delete from recall_evidence_scopes where instrument=?').run('legacy/raw');
  expect((await client.getRecallEvidence(scope, episode.id, token)).status).toBe('updating');
  expect(index.fail(token, 'oops')).toBe(true);
  expect((await client.getRecallEvidence(scope, episode.id, token)).status).toBe('failed');
  expect(await client.retryRecallEvidence(scope,token)).toEqual({retried:true});
  expect(createRecallEvidenceProducer(db).runOnce().result).toBe('published');
  const ready = await client.getRecallEvidence(scope,episode.id,token);
  expect(ready).toMatchObject({status:'ready',digest:captureRecallExecutionEvidence(episode).digest});
  expect(JSON.stringify(ready).length).toBeLessThan(2048);
  expect(await client.retryRecallEvidence(scope,token)).toEqual({retried:false});
  expect((await client.getRecallEvidence(scope,episode.id,{...token,version:token.version+1})).status).toBe('updating');
  await expect(client.getRecallEvidence({...scope,account:'other'},episode.id,token)).rejects.toThrow();
  const response = await GET(new Request('http://localhost/api/storage/recall-evidence?account=&account=&instrument=X'));
  expect(response.status).toBe(400); expect(response.headers.get('cache-control')).toBe('no-store');
  expect((await GET(new Request('http://localhost/api/storage/recall-evidence?account=&instrument=X&instance=i&rule=r&version=0&episodeId=e'))).status).toBe(400);
  expect((await POST(new Request('http://localhost/api/storage/recall-evidence',{method:'POST',body:'{}'}))).status).toBe(400);
  const oldPath = process.env.TRADEREVIEW_DB_PATH;
  try {
   process.env.TRADEREVIEW_DB_PATH = '/dev/null/unavailable.sqlite';
   const params = new URLSearchParams({...token,version:String(token.version),episodeId:episode.id});
   expect((await GET(new Request(`http://localhost/api/storage/recall-evidence?${params}`))).status).toBe(503);
  } finally { process.env.TRADEREVIEW_DB_PATH = oldPath; }
    } finally {
     try { db?.close(); } finally { if (previous === undefined) delete process.env.TRADEREVIEW_DB_PATH; else process.env.TRADEREVIEW_DB_PATH = previous; }
    }
   } finally { if (!db?.isOpen) rmSync(owned,{recursive:true,force:true}); }
   expect(process.env.TRADEREVIEW_DB_PATH).toBe(sentinel);
   for (const suffix of ['', '-wal', '-shm']) expect(readFileSync(sentinel+suffix,'utf8')).toBe('untouched');
  } finally { if (ambient === undefined) delete process.env.TRADEREVIEW_DB_PATH; else process.env.TRADEREVIEW_DB_PATH = ambient; }
 } finally { rmSync(outer,{recursive:true,force:true}); }
});

it('leaves missing and old databases and caller-owned sentinels untouched', async () => {
 const root = process.env.TRADEREVIEW_TEST_RESOURCE_ROOT || tmpdir();
 const owned = mkdtempSync(join(root, 'route-safety-'));
 let oldDb: DatabaseSync | undefined;
 const previous = process.env.TRADEREVIEW_DB_PATH;
 try {
 const sentinel = join(owned,'sentinel'); for (const suffix of ['', '-wal', '-shm']) writeFileSync(sentinel+suffix,'untouched');
 process.env.TRADEREVIEW_DB_PATH = sentinel;
 const params = new URLSearchParams({account:'',instrument:'X',instance:'i',rule:'r',version:'1',episodeId:'e'});
 const url = `http://localhost/api/storage/recall-evidence?${params}`;
 const post = () => POST(new Request(url,{method:'POST',body:JSON.stringify({scope:{account:'',instrument:'X'},expectedToken:{account:'',instrument:'X',instance:'i',rule:'r',version:1}})}));
  const missing=join(owned,'missing.sqlite'); process.env.TRADEREVIEW_DB_PATH=missing;
  expect((await GET(new Request(url))).status).toBe(503); expect((await post()).status).toBe(503); expect(existsSync(missing)).toBe(false);
  const old=join(owned,'old.sqlite'); oldDb=new DatabaseSync(old); try { oldDb.exec('create table old(x)'); } finally { oldDb.close(); }
  const before=readFileSync(old); process.env.TRADEREVIEW_DB_PATH=old;
  expect((await GET(new Request(url))).status).toBe(503); expect((await post()).status).toBe(503); expect(readFileSync(old)).toEqual(before);
  process.env.TRADEREVIEW_DB_PATH = sentinel;
  for (const suffix of ['', '-wal', '-shm']) expect(readFileSync(sentinel+suffix,'utf8')).toBe('untouched');
 } finally { if(previous===undefined) delete process.env.TRADEREVIEW_DB_PATH; else process.env.TRADEREVIEW_DB_PATH=previous; if (!oldDb?.isOpen) rmSync(owned,{recursive:true,force:true}); }
});
