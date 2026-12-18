import 'server-only';
import type { DatabaseSync } from 'node:sqlite';
import type { RecallEvidenceRow, RecallEvidenceScope, RecallEvidenceSummary, RecallEvidenceToken } from './evidence-contracts';

type Head = { instance: string; rule: string; version: number };
function scopeValid(scope: RecallEvidenceScope): void {
  if (!scope || typeof scope.account !== 'string' || typeof scope.instrument !== 'string' || !scope.instrument.trim()) throw new TypeError('Invalid evidence scope');
}
function tokenValid(token: RecallEvidenceToken): void {
  scopeValid(token);
  if (typeof token.instance !== 'string' || !token.instance || typeof token.rule !== 'string' || !token.rule || !Number.isSafeInteger(token.version) || token.version < 1) throw new TypeError('Invalid evidence token');
}
function same(a: RecallEvidenceToken, b: RecallEvidenceToken): boolean {
  return a.instance === b.instance && a.rule === b.rule && a.version === b.version && a.account === b.account && a.instrument === b.instrument;
}
const nextPendingSql = `with next as (
  select h.instance,h.rule,h.facts_version as version,s.account,s.instrument
  from recall_evidence_head h cross join recall_evidence_scopes s
  where h.id=1 and (s.version<>h.facts_version or s.status='dirty')
    and exists (select 1 from recall_evidence_scopes c where c.account=? and c.instrument=? and (c.version<>h.facts_version or c.status='dirty'))
    and (s.account,s.instrument)>(?,?)
  order by s.account,s.instrument limit 1
 ), first as (
  select h.instance,h.rule,h.facts_version as version,s.account,s.instrument
  from recall_evidence_head h cross join recall_evidence_scopes s
  where h.id=1 and (s.version<>h.facts_version or s.status='dirty')
  order by s.account,s.instrument limit 1
 )
 select * from next union all select * from first where not exists (select 1 from next) limit 1`;
export class RecallEvidenceIndex {
  private nextPendingStatement?: ReturnType<DatabaseSync['prepare']>;
  private headStatement?: ReturnType<DatabaseSync['prepare']>;
  private scopeStatement?: ReturnType<DatabaseSync['prepare']>;
  private deleteStatement?: ReturnType<DatabaseSync['prepare']>;
  private insertStatement?: ReturnType<DatabaseSync['prepare']>;
  private readyStatement?: ReturnType<DatabaseSync['prepare']>;
  constructor(private readonly database: DatabaseSync) {}
  private head(): Head {
    const head = (this.headStatement ??= this.database.prepare('select instance,rule,facts_version as version from recall_evidence_head where id=1')).get() as unknown as Head | undefined;
    if (!head) throw new Error('Evidence head missing');
    return head;
  }
  token(scope: RecallEvidenceScope): RecallEvidenceToken { scopeValid(scope); return { ...this.head(), account: scope.account, instrument: scope.instrument }; }
  tokens(): RecallEvidenceToken[] {
    return this.database.prepare('select h.instance,h.rule,h.facts_version as version,s.account,s.instrument from recall_evidence_head h cross join recall_evidence_scopes s where h.id=1 order by s.account,s.instrument').all() as unknown as RecallEvidenceToken[];
  }
  // Callback must synchronously materialize reads on this connection; an existing
  // transaction must be an established read snapshot, with no uncommitted writes.
  capture<T>(readFacts: () => T & (T extends PromiseLike<unknown> ? never : unknown)): { head: Head; facts: T } {
    const own = !this.database.isTransaction;
    if (own) this.database.exec('begin');
    try {
      const head = this.head();
      const facts = readFacts();
      if (facts !== null && (typeof facts === 'object' || typeof facts === 'function') && typeof (facts as { then?: unknown }).then === 'function') throw new TypeError('Evidence capture requires synchronous materialized facts');
      if (own) this.database.exec('commit');
      return { head, facts };
    }
    catch (error) { if (own && this.database.isTransaction) this.database.exec('rollback'); throw error; }
  }
  private write<T>(fn: () => T): T {
    if (this.database.isTransaction) throw new Error('Evidence write requires an independent transaction');
    this.database.exec('begin immediate');
    try { const result = fn(); this.database.exec('commit'); return result; }
    catch (error) { if (this.database.isTransaction) this.database.exec('rollback'); throw error; }
  }
  publish(token: RecallEvidenceToken, rows: readonly RecallEvidenceRow[]): boolean {
    tokenValid(token);
    return this.write(() => {
      if (!same(this.token(token), token)) return false;
      if (!(this.scopeStatement ??= this.database.prepare('select 1 from recall_evidence_scopes where account=? and instrument=?')).get(token.account, token.instrument)) return false;
      (this.deleteStatement ??= this.database.prepare('delete from recall_evidence_results where account=? and instrument=?')).run(token.account, token.instrument);
      const insert = (this.insertStatement ??= this.database.prepare('insert into recall_evidence_results values(?,?,?,?,?,?,?,?)'));
      for (const row of rows) insert.run(token.account,token.instrument,row.episodeId,row.digest,row.executionCount,token.instance,token.rule,token.version);
      (this.readyStatement ??= this.database.prepare("update recall_evidence_scopes set version=?,status='ready',error=null where account=? and instrument=?")).run(token.version,token.account,token.instrument);
      return true;
    });
  }
  read(scope: RecallEvidenceScope, episodeId: string, expectedToken: RecallEvidenceToken): RecallEvidenceSummary {
    scopeValid(scope); tokenValid(expectedToken);
    if (typeof episodeId !== 'string' || !episodeId) throw new TypeError('Invalid episode ID');
    const row = this.database.prepare(`select h.instance,h.rule,h.facts_version as version,s.version as scopeVersion,s.status,s.error,r.digest,r.execution_count as executionCount from recall_evidence_head h left join recall_evidence_scopes s on s.account=? and s.instrument=? left join recall_evidence_results r on r.account=s.account and r.instrument=s.instrument and r.episode_id=? and r.instance=h.instance and r.rule=h.rule and r.version=h.facts_version where h.id=1`).get(scope.account,scope.instrument,episodeId) as unknown as {instance:string;rule:string;version:number;scopeVersion:number|null;status:string|null;error:string|null;digest:string|null;executionCount:number|null} | undefined;
    if (!row) throw new Error('Evidence head missing');
    const token = { instance:row.instance,rule:row.rule,version:row.version,account:scope.account,instrument:scope.instrument };
    if (!same(token,expectedToken)) return {status:'updating',token,reason:'stale-facts'};
    if (row.status === null) return {status:'missing',token,reason:'scope-missing'};
    if (row.scopeVersion !== row.version || row.status === 'dirty') return {status:'updating',token,reason:'preparing'};
    if (row.status === 'failed') return {status:'failed',token,reason:row.error ?? 'failed'};
    if (row.digest === null) return {status:'missing',token,reason:'episode-missing'};
    return {status:'ready',token,episodeId,digest:row.digest,executionCount:row.executionCount!};
  }
  fail(token: RecallEvidenceToken, error: string): boolean {
    tokenValid(token); if (typeof error !== 'string') throw new TypeError('Invalid error');
    return this.write(() => {
      if (!same(this.token(token),token)) return false;
      return Number(this.database.prepare("update recall_evidence_scopes set version=?,status='failed',error=? where account=? and instrument=? and not (version=? and status='ready')").run(token.version,error.slice(0,512),token.account,token.instrument,token.version).changes) === 1;
    });
  }
  retry(scope: RecallEvidenceScope, expectedToken: RecallEvidenceToken): boolean {
    scopeValid(scope); tokenValid(expectedToken);
    return this.write(() => {
      if (!same(this.token(scope),expectedToken)) return false;
      return Number(this.database.prepare("update recall_evidence_scopes set status='dirty',error=null where account=? and instrument=? and version=? and status='failed'").run(scope.account,scope.instrument,expectedToken.version).changes) === 1;
    });
  }
  pendingCount(): number {
    const row = this.database.prepare("select count(*) as count from recall_evidence_head h cross join recall_evidence_scopes s where h.id=1 and (s.version<>h.facts_version or s.status='dirty')").get() as { count: number };
    return row.count;
  }
  nextPending(cursor?: RecallEvidenceScope): RecallEvidenceToken | undefined {
    const account = cursor?.account ?? null, instrument = cursor?.instrument ?? null;
    return (this.nextPendingStatement ??= this.database.prepare(nextPendingSql)).get(account,instrument,account,instrument) as unknown as RecallEvidenceToken | undefined;
  }
  pending(): RecallEvidenceToken[] {
    return this.database.prepare("select h.instance,h.rule,h.facts_version as version,s.account,s.instrument from recall_evidence_head h cross join recall_evidence_scopes s where h.id=1 and (s.version<>h.facts_version or s.status='dirty') order by s.account,s.instrument").all() as unknown as RecallEvidenceToken[];
  }
}
