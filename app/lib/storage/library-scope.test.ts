import { captureRecallExecutionEvidence } from "../recall/retained-bundles";
import { RecallEvidenceIndex } from "../recall/evidence-index";
import { buildInstrumentTradeSummaries } from "../trades/instruments";
import { applyMonthlyHistoryEvidence, selectMonthlyEvidenceHistory } from "../import/statement-evidence";
import { createRecallDocument, retainRecallSnapshot } from "../recall/document";
import { saveRecallDocument } from "../recall/server-repository";
import { LIBRARY_ACCOUNT_DIRECTORY_SQL } from "../../../db/library-scope-schema";
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it, vi } from 'vitest';
import { openSqliteDatabase } from '../../../db/sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from './sqlite-store';
import { buildTradeEpisodes } from '../trades/episodes';
import { createEmptyEpisodeReviewRecord } from '../reviews/review-metrics';
import type { TradeExecution } from '../trades/types';
const dirs: string[] = [];
const handles: DatabaseSync[] = [];
afterEach(() => {
    for (const db of handles.splice(0).reverse()) { try { db.close(); } catch {} }
    for (const d of dirs.splice(0))
        rmSync(d, {
            recursive: true, force: true
        });
});
function fixture() {
    const d = mkdtempSync(join(process.env.TRADEREVIEW_TEST_RESOURCE_ROOT || tmpdir(), 'library-scope-'));
    dirs.push(d);
    const db = openSqliteDatabase(join(d, 'test.sqlite'));
    handles.push(db);
    return {
        db, store: new SqliteStore(db)
    };
}
const execution: TradeExecution = {
    id: 'e1', accountId: 'a', accountLabel: '主账户', instrument: {
        id: 'HK:700', market: 'HK', symbol: '00700', name: '腾讯', currency: 'HKD'
    }, side: 'buy', quantity: '10', price: '100', fee: '1', executedAt: '2026-01-02T03:00:00.000Z', source: {
        platform: 'futu', row: 1, tradeNature: 'live'
    }
};
it('reads the complete target history and related evidence/reviews without full bootstrap or review reads', () => {
    const { db, store } = fixture();
    const es = [execution, {
            ...execution, id: 'e2', side: 'sell' as const, executedAt: '2026-02-02T03:00:00.000Z'
        }, {
            ...execution, id: 'other-account', accountId: 'b', accountLabel: '另一账户'
        }, {
            ...execution, id: 'other-stock', instrument: {
                ...execution.instrument, id: 'HK:9988', symbol: '9988'
            }
        }];
    store.mergeExecutions(es);
    const episodes = buildTradeEpisodes(es), target = episodes.find(e => e.accountId === 'a' && e.instrument.id === 'HK:700')!;
    store.putReview(createEmptyEpisodeReviewRecord(target.id, 'HK:700'));
    const other = episodes.find(e => e.accountId === 'b')!;
    store.putReview(createEmptyEpisodeReviewRecord(other.id, 'HK:700'));
    const entry = {
        id: 'monthly', fileName: 'monthly.pdf', sourceLabel: '富途', importedAt: '2026-02-03T00:00:00Z', tradeCount: 0, instrumentCount: 2, excludedInstrumentCount: 0, excludedRecordCount: 0, duplicateTradeCount: 0, unresolvedInstrumentCount: 0, monthly: {
            documentId: 'monthly', accountId: 'a', templateIds: [], positions: [], reviewRequired: false, events: [{
                    id: 'ipo', accountId: 'a', market: 'HK', symbol: '00700', date: '2026-01-01', kind: 'ipo', quantity: '10', description: 'allocation', source: []
                }, {
                    id: 'cancel', accountId: 'a', market: 'HK', symbol: '00700', date: '2026-01-01', kind: 'corporate-action', ipoAction: 'ipo-cancellation', reversesEventId: 'ipo', quantity: '-10', description: 'cancel', source: []
                }]
        }
    };
    db.prepare('INSERT INTO import_batches(id,imported_at,reconciliation_json)VALUES(?,?,?)').run(entry.id, entry.importedAt, JSON.stringify(entry));
    const full = store.getBootstrap();
    vi.spyOn(store, 'getBootstrap').mockImplementation(() => {
        throw Error('full forbidden');
    });
    vi.spyOn(store, 'getReviews').mockImplementation(() => {
        throw Error('all reviews forbidden');
    });
    const result = store.getLibraryScope({
        accountId: 'a', instrumentId: 'HK:700'
    });
    expect(result.scope).toEqual({
        accountId: 'a', instrumentId: 'HK:700'
    });
    expect(result.bootstrap.executions).toEqual(full.executions.filter(e => e.accountId === 'a' && e.instrument.id === 'HK:700'));
    expect(result.bootstrap.importHistory).toEqual([entry]);
    expect(result.bootstrap.reviews).toEqual([full.reviews.find(r => r.episodeId === target.id)]);
    expect(result.bootstrap.instruments.map(i => i.id)).toEqual(['HK:700']);
    expect(result.accountDirectory.map(a => a.id)).toEqual(['a', 'b']);
    expect(result.revision).toMatch(/^[a-f0-9]{64}$/);
    expect(db.isTransaction).toBe(false);
    db.close();
});
it('rejects empty, noncanonical and nonexistent scopes rather than broadening a read', () => {
    const { db, store } = fixture();
    store.mergeExecutions([execution]);
    for (const scope of [{
            accountId: '', instrumentId: 'HK:700'
        }, {
            accountId: 'all', instrumentId: 'HK:700'
        }, {
            accountId: 'a', instrumentId: ''
        }, {
            accountId: 'a', instrumentId: 'HK:00700'
        }, {
            accountId: 'no-account', instrumentId: 'HK:700'
        }, {
            accountId: 'a', instrumentId: 'US:NOPE'
        }])
        expect(() => store.getLibraryScope(scope)).toThrow();
    expect(db.isTransaction).toBe(false);
    db.close();
});

it('keeps settings and trades in one read snapshot during a concurrent commit', () => {
  const { db, store } = fixture();
  store.mergeExecutions([execution]);
  store.putSettings({ scopeMarker: 'before' });
  const location = db.prepare('pragma database_list').get() as { file: string };
  const writer = new DatabaseSync(location.file);
  handles.push(writer);
  const readSettings = store.getSettings.bind(store);
  vi.spyOn(store, 'getSettings').mockImplementation(() => {
    writer.prepare("update app_settings set value_json=? where key='scopeMarker'").run(JSON.stringify('after'));
    return readSettings();
  });
  const result = store.getLibraryScope({ accountId: 'a', instrumentId: 'HK:700' });
  expect(result.bootstrap.settings.scopeMarker).toBe('before');
  expect(readSettings().scopeMarker).toBe('after');
  expect(db.isTransaction).toBe(false);
  writer.close();
  db.close();
});

it('uses the directory index while preserving mixed labels and trade natures', () => {
  const { db, store } = fixture();
  store.mergeExecutions([
    execution,
    { ...execution, id: 'simulation', accountLabel: '其他标签', source: { platform: 'tradingview', row: 2, tradeNature: 'simulation', simulationRunId: 'run', simulationTradeId: '2', simulationRole: 'entry', timePrecision: 'date-only', sourceTimezone: 'Asia/Shanghai' } },
    { ...execution, id: 'unknown', accountLabel: '未知来源', source: { platform: 'futu', row: 3 } },
  ]);
  const result = store.getLibraryScope({ accountId: 'a', instrumentId: 'HK:700' });
  expect(result.accountDirectory[0].natures.sort()).toEqual(['live', 'simulation', 'unknown']);
  const query = LIBRARY_ACCOUNT_DIRECTORY_SQL;
  const plan = db.prepare('explain query plan ' + query).all();
  expect(JSON.stringify(plan)).toMatch(/COVERING INDEX/);
  db.close();
});

it('returns only target Recall drafts and bridges the same formal completion as full reads', () => {
  const { db, store } = fixture();
  store.mergeExecutions([execution, { ...execution, id: 'other-recall', accountId: 'b' }]);
  const episodes = buildTradeEpisodes(store.getExecutions());
  for (const episode of episodes) {
    const document = createRecallDocument(episode, '2026-02-01T00:00:00.000Z');
    saveRecallDocument(db, { document, expectedRevision: 0 });
    // This read bridge consumes only the existing immutable completion marker.
    db.prepare('update recall_documents set finalized_json=? where episode_id=?')
      .run(JSON.stringify({ status: 'completed', completedAt: '2026-02-02T00:00:00.000Z' }), episode.id);
  }
  const full = store.getBootstrap();
  const result = store.getLibraryScope({ accountId: 'a', instrumentId: 'HK:700' });
  const id = episodes.find(e => e.accountId === 'a')!.id;
  expect(result.recallSummaries.map(s => s.episodeId)).toEqual([id]);
  expect(result.bootstrap.reviews).toEqual(full.reviews.filter(r => r.episodeId === id));
  expect(result.bootstrap.reviews[0].review.completed).toBe(true);
  db.close();
});

it('point-bridges a finalized Recall document with instrument identity', () => {
  const { db, store } = fixture();
  const exit = { ...execution, id: 'e2', side: 'sell' as const, executedAt: '2026-01-03T03:00:00.000Z' };
  store.mergeExecutions([execution, exit]);
  const episode = buildTradeEpisodes(store.getExecutions())[0]!;
  let document = createRecallDocument(episode, '2026-02-03T12:00:00.000Z');
  const snapshot = (id: string, decisionId: string, executionCursor: string) => ({
    id, decisionId, timeframe: '1D' as const, cursor: '2026-01-03T03:00:00.000Z', executionCursor,
    candles: [{ time: '2026-01-03T03:00:00.000Z', open: 100, high: 101, low: 99, close: 100, volume: 10 }],
    drawings: [], imageDataUrl: 'data:image/png;base64,AA==',
    createdAt: '2026-02-03T12:00:00.000Z', updatedAt: '2026-02-03T12:00:00.000Z',
  });
  for (const decision of document.decisions) document = retainRecallSnapshot(document, snapshot(`snapshot-${decision.id}`, decision.id, decision.executionIds[0] ?? 'e2'));
  document = retainRecallSnapshot(document, snapshot('snapshot-global', 'global', 'e2'));
  const draft = saveRecallDocument(db, { document, expectedRevision: 0 });
  const saved = saveRecallDocument(db, { document: draft.document, expectedRevision: draft.revision, finalize: true });
  expect(saved.document.status).toBe('completed');
  const full = store.getReviews().find(review => review.episodeId === episode.id);
  const point = store.getReview(episode.id);
  expect(point).toEqual(full);
  expect(point?.instrumentId).toBe('HK:700');
  db.close();
});

it('retains persisted reviews and Recall drafts for statement-generated effective episodes', () => {
  const { db, store } = fixture();
  store.mergeExecutions([{ ...execution, side: 'sell', executedAt: '2026-02-02T03:00:00.000Z' }]);
  const entry = {
    id: 'ipo-monthly', fileName: 'ipo.pdf', sourceLabel: '富途', importedAt: '2026-02-03T00:00:00Z',
    tradeCount: 0, instrumentCount: 1, excludedInstrumentCount: 0, excludedRecordCount: 0,
    duplicateTradeCount: 0, unresolvedInstrumentCount: 0,
    monthly: { documentId: 'ipo-monthly', accountId: 'a', templateIds: [], positions: [], reviewRequired: false,
      events: [{ id: 'ipo-allocation', accountId: 'a', market: 'HK', symbol: '00700', date: '2026-01-01',
        kind: 'ipo', quantity: '10', amount: '-900', currency: 'HKD', description: 'IPO allocation', source: [] }] },
  };
  db.prepare('insert into import_batches(id,imported_at,reconciliation_json) values(?,?,?)')
    .run(entry.id, entry.importedAt, JSON.stringify(entry));
  const full = store.getBootstrap();
  const effective = applyMonthlyHistoryEvidence(full.executions, selectMonthlyEvidenceHistory(full.importHistory));
  const episode = buildTradeEpisodes(effective)[0];
  expect(episode.id).not.toBe(buildTradeEpisodes(full.executions)[0].id);
  store.putReview(createEmptyEpisodeReviewRecord(episode.id, 'HK:700'));
  saveRecallDocument(db, { document: createRecallDocument(episode, '2026-02-03T12:00:00.000Z'), expectedRevision: 0 });
  const before = db.prepare('select review_json from reviews').all();
  const result = store.getLibraryScope({ accountId: 'a', instrumentId: 'HK:700' });
  expect(result.bootstrap.reviews).toEqual(store.getBootstrap().reviews);
  expect(result.bootstrap.reviews[0].review.completed).toBe(false);
  expect(result.recallSummaries.map(r => r.episodeId)).toEqual([episode.id]);
  const oracle = buildInstrumentTradeSummaries(effective).flatMap(s => buildTradeEpisodes(s.executions)).find(e => e.id === episode.id)!;
  expect(captureRecallExecutionEvidence(result.evidenceEpisodes[0])).toEqual(captureRecallExecutionEvidence(oracle));
  expect(result.bootstrap.recallEvidenceTokens).toEqual(full.recallEvidenceTokens?.filter(t => t.account === 'a' && t.instrument === 'HK:700'));
  expect(db.prepare('select review_json from reviews').all()).toEqual(before);
  db.close();
});

it('keeps historical FB review identity while existing display rules name Meta', () => {
  const { db, store } = fixture();
  const oldTrade = { ...execution, id: 'old-fb', executedAt: '2020-01-02T15:00:00.000Z', instrument: { id: 'US:FB', market: 'US', symbol: 'FB', name: 'Facebook', currency: 'USD' } };
  store.mergeExecutions([oldTrade]);
  const episode = buildTradeEpisodes(store.getExecutions())[0];
  store.putReview(createEmptyEpisodeReviewRecord(episode.id, 'US:FB'));
  const result = store.getLibraryScope({ accountId: 'a', instrumentId: 'US:FB' });
  expect(result.bootstrap.reviews).toEqual(store.getBootstrap().reviews);
  expect(result.bootstrap.reviews[0].episodeId).toBe(episode.id);
  expect(buildInstrumentTradeSummaries(result.bootstrap.executions)[0].instrument.name).toContain('historical FB');
  db.close();
});

it('binds scoped authoritative episodes and tokens to the full snapshot', () => {
  const { db, store } = fixture();
  try {
    store.mergeExecutions([execution, { ...execution, id: 'b', accountId: 'b' }]);
    const full = store.getBootstrap();
    const scoped = store.getLibraryScope({ accountId: 'a', instrumentId: 'HK:700' });
    expect(scoped.bootstrap.recallEvidenceTokens).toEqual(full.recallEvidenceTokens?.filter(t => t.account === 'a' && t.instrument === 'HK:700'));
    expect(scoped.effectiveExecutions.map(e => e.id)).toEqual(['e1']);
    expect(scoped.evidenceEpisodes.map(e => e.id)).toEqual(buildInstrumentTradeSummaries(full.executions).flatMap(s => buildTradeEpisodes(s.executions)).filter(e => e.accountId === 'a' && e.instrument.id === 'HK:700').map(e => e.id));
  } finally { db.close(); }
});

it('keeps bootstrap facts and tokens in the same snapshot during a concurrent write', () => {
  const { db, store } = fixture();
  let writer: DatabaseSync | undefined;
  try {
    store.mergeExecutions([execution]);
    const before = store.getBootstrap();
    writer = new DatabaseSync((db.prepare('pragma database_list').get() as { file: string }).file);
    handles.push(writer);
    const readExecutions = store.getExecutions.bind(store);
    vi.spyOn(store, 'getExecutions').mockImplementationOnce(() => {
      writer!.prepare('update executions set fee=? where id=?').run('9', 'e1');
      return readExecutions();
    });
    const captured = store.getBootstrap();
    expect(captured.executions[0].fee).toBe('1');
    expect(captured.recallEvidenceTokens).toEqual(before.recallEvidenceTokens);
    const after = store.getBootstrap();
    expect(after.executions[0].fee).toBe('9');
    expect(after.recallEvidenceTokens).not.toEqual(before.recallEvidenceTokens);
    const token = before.recallEvidenceTokens!.find(t => t.account === 'a' && t.instrument === 'HK:700')!;
    expect(new RecallEvidenceIndex(db).read(token, buildTradeEpisodes(before.executions)[0].id, token)).toMatchObject({ status: 'updating', reason: 'stale-facts' });
  } finally { writer?.close(); db.close(); }
});

it('uses global document replacement across accounts before deriving scoped capture', () => {
  const { db, store } = fixture();
  try {
    store.mergeExecutions([{ ...execution, side: 'sell' }, { ...execution, id: 'b-sell', accountId: 'b', side: 'sell' }]);
    const base = { fileName: 'm.pdf', sourceLabel: '富途', tradeCount: 0, instrumentCount: 1, excludedInstrumentCount: 0, excludedRecordCount: 0, duplicateTradeCount: 0, unresolvedInstrumentCount: 0 };
    const monthly = (accountId: string) => ({ documentId: 'shared', accountId, templateIds: [], positions: [], reviewRequired: false, events: [{ id: `ipo-${accountId}`, accountId, market: 'HK', symbol: '00700', date: '2026-01-01', kind: 'ipo', quantity: '10', amount: '-900', currency: 'HKD', description: 'allocation', source: [] }] });
    for (const entry of [{ ...base, id: 'old-a', importedAt: '2026-02-01T00:00:00Z', monthly: monthly('a') }, { ...base, id: 'new-b', importedAt: '2026-02-02T00:00:00Z', monthly: monthly('b') }])
      db.prepare('insert into import_batches(id,imported_at,reconciliation_json) values(?,?,?)').run(entry.id, entry.importedAt, JSON.stringify(entry));
    const full = store.getBootstrap();
    const effective = applyMonthlyHistoryEvidence(full.executions, selectMonthlyEvidenceHistory(full.importHistory));
    const oracle = buildInstrumentTradeSummaries(effective).flatMap(s => buildTradeEpisodes(s.executions)).filter(e => e.accountId === 'a' && e.instrument.id === 'HK:700');
    const result = store.getLibraryScope({ accountId: 'a', instrumentId: 'HK:700' });
    expect(result.bootstrap.importHistory.map(h => h.id)).toEqual(['old-a']);
    expect(result.evidenceEpisodes.map(captureRecallExecutionEvidence)).toEqual(oracle.map(captureRecallExecutionEvidence));
    expect(result.evidenceEpisodes.map(captureRecallExecutionEvidence)).not.toEqual(buildTradeEpisodes(applyMonthlyHistoryEvidence(result.bootstrap.executions, selectMonthlyEvidenceHistory(result.bootstrap.importHistory))).map(captureRecallExecutionEvidence));
  } finally { db.close(); }
});

it('reuses caller transaction and leaves rollback to the caller', () => {
  const { db, store } = fixture();
  try {
    store.mergeExecutions([execution]);
    db.exec('begin');
    store.getBootstrap();
    store.getLibraryScope({ accountId: 'a', instrumentId: 'HK:700' });
    expect(db.isTransaction).toBe(true);
    db.exec('rollback');
    expect(db.isTransaction).toBe(false);
  } finally { if (db.isTransaction) db.exec('rollback'); db.close(); }
});

it('rolls back an owned read transaction when a bootstrap read throws', () => {
  const { db, store } = fixture();
  try {
    vi.spyOn(store, 'getSettings').mockImplementationOnce(() => { throw new Error('read failed'); });
    expect(() => store.getBootstrap()).toThrow('read failed');
    expect(db.isTransaction).toBe(false);
    expect(store.getBootstrap().executions).toEqual([]);
  } finally { if (db.isTransaction) db.exec('rollback'); db.close(); }
});

it('isolates cross-account same-day source-order evidence by scope', () => {
  const { db, store } = fixture();
  try {
    const instrument = { id: 'CN-SH:512560', market: 'CN-SH', symbol: '512560', name: '512560', currency: 'CNY' };
    const fill = (id: string, accountId: string, row: number, order: number, side: 'buy' | 'sell'): TradeExecution => ({ id, accountId, accountLabel: accountId, instrument, side, executedAt: '2026-03-04T07:00:00Z', quantity: side === 'buy' ? '10' : '4', price: '1', fee: '0', source: { platform: 'china-merchants', fileFingerprint: 'shared-order', page: 11, row, sourceOrder: order, timePrecision: 'date-only' } });
    store.mergeExecutions([fill('buy-a', 'a', 522, 2, 'buy'), fill('sell-a', 'a', 558, 3, 'sell'), fill('buy-b', 'b', 600, 2, 'buy')]);
    const entry = { id: 'order', fileName: 'order.pdf', sourceLabel: '银行', importedAt: '2026-04-01T00:00:00Z', tradeCount: 0, instrumentCount: 1, excludedInstrumentCount: 0, excludedRecordCount: 0, duplicateTradeCount: 0, unresolvedInstrumentCount: 0, monthly: { documentId: 'china-merchants:shared-order', accountId: 'a', templateIds: [], reviewRequired: false, events: [], positions: [{ accountId: 'a', market: 'CN-SH', symbol: '512560', phase: 'closing', date: '2026-03-04', quantity: '10', source: [{ page: 11, row: 522, role: 'transaction-position' }] }] } };
    db.prepare('insert into import_batches(id,imported_at,reconciliation_json) values(?,?,?)').run(entry.id, entry.importedAt, JSON.stringify(entry));
    const full = store.getBootstrap();
    const original = applyMonthlyHistoryEvidence(full.executions, selectMonthlyEvidenceHistory(full.importHistory));
    const oracle = buildInstrumentTradeSummaries(original).flatMap(s => buildTradeEpisodes(s.executions)).filter(e => e.accountId === 'a' && e.instrument.id === instrument.id);
    const result = store.getLibraryScope({ accountId: 'a', instrumentId: instrument.id });
    expect(result.evidenceEpisodes.map(captureRecallExecutionEvidence)).toEqual(oracle.map(captureRecallExecutionEvidence));
    expect(result.effectiveExecutions.find(e => e.id === 'sell-a')?.source.openingPosition).toBeDefined();
    const narrowed = applyMonthlyHistoryEvidence(result.bootstrap.executions, selectMonthlyEvidenceHistory(result.bootstrap.importHistory));
    expect(narrowed.find(e => e.id === 'sell-a')?.source.openingPosition).toBeDefined();
  } finally { db.close(); }
});

it('returns a current token for a monthly-only scope without creating directory rows', () => {
  const { db, store } = fixture();
  const entry = { id: 'monthly-only', fileName: 'm.pdf', sourceLabel: 'broker', importedAt: '2026-02-01T00:00:00Z', tradeCount: 0, instrumentCount: 1, excludedInstrumentCount: 0, excludedRecordCount: 0, duplicateTradeCount: 0, unresolvedInstrumentCount: 0, monthly: { documentId: 'm', accountId: 'a', templateIds: [], reviewRequired: false, events: [], positions: [{ accountId: 'a', market: 'HK', symbol: '00700', phase: 'opening', date: '2026-01-01', quantity: '10', source: [] }] } };
  db.prepare('insert into import_batches(id,imported_at,reconciliation_json) values(?,?,?)').run(entry.id, entry.importedAt, JSON.stringify(entry));
  const index = new RecallEvidenceIndex(db), token = index.token({ account: 'a', instrument: 'HK:700' });
  const before = db.prepare('select (select count(*) from recall_evidence_scopes) as scopes, (select count(*) from recall_evidence_results) as results').get();
  const result = store.getLibraryScope({ accountId: 'a', instrumentId: 'HK:700' });
  expect(result.bootstrap.recallEvidenceTokens).toEqual([token]);
  expect(index.read(token, 'absent', token)).toMatchObject({ status: 'missing' });
  expect(db.prepare('select (select count(*) from recall_evidence_scopes) as scopes, (select count(*) from recall_evidence_results) as results').get()).toEqual(before);
});

it('constructs same-security cross-account IPO collisions before scope filtering', () => {
  const { store } = fixture();
  const instrument = { id: 'US:LI', market: 'US', symbol: 'LI', name: 'LI', currency: 'USD' };
  const event = (accountId: string, quantity: string) => ({ id: 'collision', documentId: 'ipo-doc', accountId, market: 'US', symbol: 'LI', date: '2025-01-01', kind: 'ipo' as const, quantity, amount: '-10', currency: 'USD', description: 'IPO allotment', displayTimePolicy: 'session-open' as const, source: [] });
  store.mergeExecutions(['a', 'b'].map((accountId, i) => ({ ...execution, id: accountId, accountId, instrument, executedAt: '2025-01-10T14:30:00Z', quantity: '100', price: '30', fee: '0', source: { platform: 'tiger', row: i + 1, positionEvents: i === 1 ? [event('b', '2'), event('a', '1')] : [] } })));
  const full = store.getBootstrap();
  const effective = applyMonthlyHistoryEvidence(full.executions, selectMonthlyEvidenceHistory(full.importHistory));
  const oracle = buildInstrumentTradeSummaries(effective).flatMap(s => buildTradeEpisodes(s.executions)).filter(e => e.accountId === 'a' && e.instrument.id === 'US:LI');
  const scoped = store.getLibraryScope({ accountId: 'a', instrumentId: 'US:LI' });
  expect(scoped.evidenceEpisodes.map(captureRecallExecutionEvidence)).toEqual(oracle.map(captureRecallExecutionEvidence));
  const accountFirst = buildTradeEpisodes(effective.filter(e => e.accountId === 'a'));
  expect(scoped.evidenceEpisodes.map(captureRecallExecutionEvidence)).not.toEqual(accountFirst.map(captureRecallExecutionEvidence));
});
