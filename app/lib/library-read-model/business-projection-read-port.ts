import { readFxSnapshot } from '../fx/storage';
import type { DatabaseSync } from 'node:sqlite';
import { pairReplayFrame } from './pair-replay-server';
import type { PairReplayAction, PairReplayFrame, PairReplayTarget } from './pair-replay';
import Decimal from 'decimal.js';
import { LibraryReadError, type LibraryReadPort, type ReadContext, type PracticeQuery, type PracticeKey, type PairPage } from '../simulation-library/contracts';
import { buildStatistics, type StatisticsSample, type StatisticsSelection } from '../library-statistics';
import type { ProjectionSummary } from './business-projection-store';
import { summarizePracticeAmounts } from './practice-amounts';
import {
  businessProjectionSnapshotVersion,
  isSupportedBusinessProjectionRuleVersion,
} from './business-projection-rules';

export class BusinessProjectionUnavailable extends LibraryReadError {
  constructor(public readonly reason: 'initializing' | 'updating' | 'failed') { super('network', `交易库结果不可用: ${reason}`, true); }
}
const known = <T>(value: T) => ({ state: 'known' as const, value });
const unknown = (reasonCode = 'unavailable', reason = '缺少可靠数据') => ({ state: 'unknown' as const, reasonCode, reason });
const money = (amount: Decimal.Value, currency = 'CNY') => known({ amount: new Decimal(amount).toString(), currency });
const invalid = (): never => { throw new LibraryReadError('contract', '请求或数据无效', false); };
const expired = (): never => { throw new LibraryReadError('version-expired', '快照已过期', false); };
const requiredText = (value: string | null) => value || invalid();
const validateStatisticsSelection = (selection: StatisticsSelection) => {
  if ((selection.metric !== 'rate' && selection.metric !== 'amount') ||
      (selection.bucket !== null && (!Number.isSafeInteger(selection.bucket) || selection.bucket < 0 || selection.bucket > 4)) ||
      !Number.isSafeInteger(selection.page) || selection.page < 1) invalid();
};
const validateDates = (from: string, to: string) => {
  const valid = (v: string) => !v || (/^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v);
  if (!valid(from) || !valid(to) || !!from !== !!to || (from && to && from > to)) invalid();
};
type Thin = { run_id: string; account: string; instrument_id: string; practice_id: string; practice_date: string; market: string; label: string | null; net_amount: string | null; net_currency: string | null };
type StatisticsThin = Thin & { model_json: string };
const conditions = `(?='' OR practice_date>=?) AND (?='' OR practice_date<=?) AND (?='all' OR market=?) AND (?='all' OR account=?) AND (?='' OR instr(search,?)>0)`;
const params = (q: PracticeQuery) => [q.from, q.from, q.to, q.to, q.market, q.market, q.accountId, JSON.stringify(q.accountId), q.search.trim().toLowerCase(), q.search.trim().toLowerCase()];
const order = (a: Thin, b: Thin) => JSON.parse(a.account).localeCompare(JSON.parse(b.account)) || a.instrument_id.localeCompare(b.instrument_id) || a.practice_date.localeCompare(b.practice_date) || a.practice_id.localeCompare(b.practice_id);
type BusinessPort = LibraryReadPort & {
  readPairReplay(key: PairReplayTarget, action: PairReplayAction, step: number, context: ReadContext): Promise<PairReplayFrame>;
};
export function createBusinessProjectionReadPort(db: DatabaseSync): BusinessPort {
  function read<T>(c: ReadContext, fn: (token: string) => T): T {
    c.signal.throwIfAborted(); db.exec('BEGIN');
    try {
      const h = db.prepare('SELECT instance,rule_version,generation,initial_complete,last_error FROM library_projection_head WHERE id=1').get() as { instance: string; rule_version: number; generation: number; initial_complete: number; last_error: string | null } | undefined;
      if (!h || !isSupportedBusinessProjectionRuleVersion(h.rule_version)) throw new BusinessProjectionUnavailable('initializing');
      const dirty = !!db.prepare('SELECT 1 FROM library_projection_versions WHERE dirty=1 LIMIT 1').get();
      if (h!.last_error && dirty) throw new BusinessProjectionUnavailable('failed');
      if (!h!.initial_complete) throw new BusinessProjectionUnavailable('initializing');
      if (dirty) throw new BusinessProjectionUnavailable('updating');
      const token = businessProjectionSnapshotVersion(h);
      if (c.snapshotVersion && c.snapshotVersion !== token) expired();
      const result = fn(token); c.signal.throwIfAborted(); db.exec('COMMIT'); return result;
    } catch (e) { if (db.isTransaction) db.exec('ROLLBACK'); throw e; }
  }
  const thinSelect = `SELECT run_id,account,instrument_id,practice_id,practice_date,market,json_extract(model_json,'$.row.account.label') AS label,net_amount,net_currency FROM library_projection_practices`;
  function validateAccounts(rows: Thin[]) { if (rows.some(r => typeof JSON.parse(r.account) !== 'string')) invalid(); }
  function target(key: { practiceId: string } & Partial<Omit<PracticeKey, 'practiceId'>>) {
    const r = db.prepare('SELECT run_id,account,instrument_id,model_json FROM library_projection_practices WHERE practice_id=?').get(key.practiceId) as { run_id: string; account: string; instrument_id: string; model_json: string } | undefined;
    if (!r) throw new LibraryReadError('not-found', '未找到', false);
    let model: ProjectionSummary;
    try {
      if (typeof JSON.parse(r.account) !== 'string') return invalid();
      model = JSON.parse(r.model_json) as ProjectionSummary;
    } catch { return invalid(); }
    if (model?.row?.key?.practiceId !== key.practiceId || !model.row.pairCount) invalid();
    if ((key.revisionId && key.revisionId !== model.row.key.revisionId) || (key.practiceVersion && key.practiceVersion !== model.row.key.practiceVersion)) expired();
    return { ...r, model };
  }
  function pairs(r: ReturnType<typeof target>, index: number, token: string): PairPage {
    if (!Number.isSafeInteger(index) || index < 1) invalid();
    const args = [r.run_id, r.account, r.instrument_id] as const;
    const totalCount = (db.prepare('SELECT count(*) AS n FROM library_projection_pairs WHERE run_id=? AND account=? AND instrument_id=?').get(...args) as { n: number }).n;
    const pageCount = Math.max(1, Math.ceil(totalCount / 6)), pageIndex = Math.min(index, pageCount);
    const rows = (db.prepare('SELECT pair_json FROM library_projection_pairs WHERE run_id=? AND account=? AND instrument_id=? ORDER BY ordinal LIMIT 6 OFFSET ?').all(...args, (pageIndex - 1) * 6) as { pair_json: string }[]).map(x => JSON.parse(x.pair_json));
    const open = r.model.row.openQuantity;
    const completeness = r.model.row.pairCount.state !== 'known'
      ? unknown('unsupported', '成交配对不完整')
      : open.state === 'known' && !new Decimal(open.value).isZero()
        ? known('partial' as const)
        : known('complete' as const);
    return { key: r.model.row.key, snapshotVersion: token, pageIndex, pageCount, totalCount, rows, completeness };
  }
  function statisticsSamples(rows: StatisticsThin[]): { samples: StatisticsSample[]; open: number } {
    let open = 0;
    const samples = rows.map(r => {
      let model: ProjectionSummary;
      try { model = JSON.parse(r.model_json) as ProjectionSummary; } catch { return invalid(); }
      const row = model.row;
      const practiceId = requiredText(row.key?.practiceId ?? null);
      const revisionId = requiredText(row.key?.revisionId ?? null);
      const practiceVersion = requiredText(row.key?.practiceVersion ?? null);
      const instrumentName = requiredText(row.instrument?.name ?? null);
      const instrumentSymbol = requiredText(row.instrument?.symbol ?? null);
      const accountId = requiredText(row.account?.id ?? null);
      // The list aggregates the scalar projection. Never let drill-down silently
      // show a distinct key, account or result from that same snapshot.
      if (r.practice_id !== practiceId || JSON.parse(r.account) !== accountId ||
          (row.net.state === 'known' ? !row.net.value ||
            r.net_amount !== row.net.value.amount || r.net_currency !== row.net.value.currency
            : r.net_amount !== null || r.net_currency !== null)) invalid();
      const currency = r.net_currency ?? (model.fees?.state === 'known' ? model.fees.value.currency : null) ?? '';
      let rate: string | null = null;
      if (row.returnRate.state === 'known' && row.returnRate.value !== null) {
        try { rate = new Decimal(row.returnRate.value).mul(100).toString(); } catch { rate = null; }
      }
      if (row.openQuantity.state === 'known' && row.openQuantity.value !== null) {
        try { if (!new Decimal(row.openQuantity.value).isZero()) open += 1; } catch { /* malformed open quantity stays unknown */ }
      }
      return {
        id: practiceId,
        name: instrumentName,
        symbol: instrumentSymbol,
        date: r.practice_date,
        net: r.net_amount,
        currency,
        rate,
        practiceKey: { practiceId, revisionId, practiceVersion },
        instrumentId: r.instrument_id,
        account: accountId,
        fee: model.fees?.state === 'known' && model.fees.value.currency === currency ? model.fees.value.amount : null,
      };
    });
    return { samples, open };
  }
  return {
    async readOptions(input, c) {
      validateDates(input.from, input.to); return read(c, token => {
        const rows = db.prepare(thinSelect).all() as Thin[]; validateAccounts(rows); rows.sort(order);
        const dates = rows.map(r => r.practice_date).sort(), markets = [...new Set(rows.map(r => r.market))], accounts = new Map<string, { id: string; label: string }>();
        for (const r of rows) { const id = JSON.parse(r.account) as string; accounts.set(id, { id, label: r.label as string }); }
        const excluded = db.prepare(`SELECT count(*) FILTER (WHERE reason='account') AS account,
          count(*) FILTER (WHERE reason='date') AS date FROM library_projection_issues`).get() as { account: number; date: number };
        return { snapshotVersion: token, ...(excluded.account || excluded.date ? { excluded } : {}), defaultScope: { from: dates[0] ?? '', to: dates.at(-1) ?? '', market: 'all', accountId: 'all', search: '' }, markets: markets.map(id => ({ id, label: ({ 'CN-SH': '沪市', 'CN-SZ': '深市' } as Record<string, string>)[id] ?? id })), accounts: [...accounts.values()] };
      });
    },
    async readPracticePage(q, c) {
      validateDates(q.from, q.to); return read(c, token => {
        if (q.pageSize !== 6 || !Number.isSafeInteger(q.pageIndex) || q.pageIndex < 1) invalid();
        const matching = db.prepare(`${thinSelect} WHERE account='null' OR (${conditions})`).all(...params(q)) as Thin[];
        validateAccounts(matching);
        matching.sort(order); matching.sort((a, b) => (q.sort === 'date-asc' ? 1 : -1) * a.practice_date.localeCompare(b.practice_date));
        const totalCount = matching.length, pageCount = Math.max(1, Math.ceil(totalCount / 6)), pageIndex = Math.min(q.pageIndex, pageCount);
        const ids = matching.slice((pageIndex - 1) * 6, pageIndex * 6).map(r => r.practice_id);
        const models = db.prepare(`SELECT practice_id, model_json FROM library_projection_practices
          WHERE practice_id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(ids)) as { practice_id: string; model_json: string }[];
        const byId = new Map(models.map(model => [model.practice_id, model.model_json]));
        const rows = ids.map(id => (JSON.parse(byId.get(id)!) as ProjectionSummary).row);
        return { query: { ...q, search: q.search.trim(), pageIndex }, rows, pageCount, totalCount, ...summarizePracticeAmounts(matching, readFxSnapshot(db)), snapshotVersion: token };
      });
    },
    async readStatistics(q, selection, c) {
      validateDates(q.from, q.to);
      validateStatisticsSelection(selection);
      return read(c, token => {
        if (q.pageSize !== 6 || !Number.isSafeInteger(q.pageIndex) || q.pageIndex < 1 || (q.sort !== 'date-asc' && q.sort !== 'date-desc')) invalid();
        if (db.prepare("SELECT 1 FROM library_projection_practices WHERE account='null' LIMIT 1").get()) invalid();
        const matching = db.prepare(`SELECT run_id,account,instrument_id,practice_id,practice_date,market,
          NULL AS label,net_amount,net_currency,model_json
          FROM library_projection_practices WHERE ${conditions}
          ORDER BY practice_date ${q.sort === 'date-asc' ? 'ASC' : 'DESC'}, account, instrument_id, practice_id`).all(...params(q)) as StatisticsThin[];
        matching.sort(order); matching.sort((a, b) => (q.sort === 'date-asc' ? 1 : -1) * a.practice_date.localeCompare(b.practice_date));
        const { samples, open } = statisticsSamples(matching);
        return { ...buildStatistics(samples, 'simulation', selection, { from: q.from, to: q.to }, open), snapshotVersion: token };
      });
    },
    async readPracticeDetail(key, c) {
      return read(c, token => {
        const r = target(key), m = r.model;
        const currency = m.row.net.state === 'known' ? m.row.net.value.currency : m.gross.state === 'known' ? m.gross.value.currency : 'CNY';
        const zero = m.row.pairCount.state === 'known' ? money('0', currency) : unknown();
        const openFees = m.openFees ?? zero;
        const totalFees = m.fees.state === 'known' && openFees.state === 'known'
          ? money(new Decimal(m.fees.value.amount).plus(openFees.value.amount), currency)
          : unknown('unsupported', '费用数据不完整');
        const closedNet = m.gross.state === 'known' && m.fees.state === 'known'
          ? money(new Decimal(m.gross.value.amount).minus(m.fees.value.amount), currency)
          : unknown('unsupported', '成交配对不完整');
        const open = m.row.openQuantity.state === 'known' && !new Decimal(m.row.openQuantity.value).isZero();
        const unrealizedGross = open
          ? (m.unrealizedGross ?? unknown('missing-end-price', '存在未平仓持仓，缺少期末行情'))
          : (m.unrealizedGross ?? zero);
        const endValuation = open
          ? (m.endValuation ?? unknown('missing-end-price', '存在未平仓持仓，缺少期末行情'))
          : (m.endValuation ?? unknown('no-open-position', '无未平仓持仓，无需估值'));
        return { practice: m.row, snapshotVersion: token, source: { name: m.source, format: 'TradingView CSV' }, financial: { realizedGross: m.gross, unrealizedGross, totalFees, practiceNet: m.row.net, closedNet, closedFees: m.fees, retainedOpenFees: open ? openFees : zero, returnRate: m.row.returnRate }, capital: m.capital ?? { value: unknown('missing-capital', '缺少本金'), origin: 'default' as const, version: 'unknown' }, endValuation, pairs: pairs(r, 1, token), actions: [{ id: 'edit-date', label: '更正练习日期', available: true, reasonCode: '', reason: '' }, { id: 'save-capital', label: '保存资本', available: m.capital?.value.state === 'known', reasonCode: m.capital?.value.state === 'known' ? '' : 'read-only', reason: m.capital?.value.state === 'known' ? '' : '当前阶段尚未接入保存' }, ...(m.row.pairCount.state === 'known' && m.row.pairCount.value > 0 ? [] : [{ id: 'replay', label: '回放', available: false, reasonCode: 'unsupported', reason: '没有完整成交配对' }])] };
      });
    },
    async readPairReplay(key, action, step, c) {
      return read(c, token => {
        if (key.snapshotVersion !== token) expired();
        return pairReplayFrame(db, target(key), key, action, step);
      });
    },
    async readPairPage(key, p, c) { return read(c, token => { if (p.pageSize !== 6) invalid(); return pairs(target(key), p.pageIndex, token); }); },
  };
}
