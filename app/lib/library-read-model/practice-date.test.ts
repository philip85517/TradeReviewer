import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { PRACTICE_DATE_V42 } from '../../../db/practice-date-schema';
import type { Model } from './business-practice-builder';
import { isPracticeDateMutation, materializePracticeDate, savePracticeDate, withPracticeDate } from './practice-date';

const model = (id: string, date: string): Model => ({
  row: {
    key: { practiceId: id, revisionId: `r-${id}`, practiceVersion: `v-${id}` },
    account: { id: 'acct', label: '模拟账户' }, instrument: { id: 'CN-SH:600000', symbol: '600000', name: '样本', market: 'CN-SH' },
    sequence: 1, practiceDate: date, practiceDateSource: '来源文件名', historicalFrom: date, historicalTo: date,
    importedAt: date, displayTimezone: 'Asia/Shanghai', executionCount: 2,
    pairCount: { state: 'known', value: 1 }, openQuantity: { state: 'known', value: '0' },
    net: { state: 'known', value: { amount: '1', currency: 'CNY' } }, returnRate: { state: 'unknown', reasonCode: 'missing-capital', reason: '缺少本金' },
  }, pairs: [], gross: { state: 'known', value: { amount: '1', currency: 'CNY' } }, fees: { state: 'known', value: { amount: '0', currency: 'CNY' } },
  openFees: { state: 'known', value: { amount: '0', currency: 'CNY' } }, source: `${id}.csv`,
});

describe('practice date overlay', () => {
  it('keeps existing same-day ordinals and allocates a moved practice at the destination tail', () => {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(`CREATE TABLE library_projection_practices (
        run_id TEXT, account TEXT, instrument_id TEXT, practice_id TEXT,
        practice_date TEXT, model_json TEXT
      ); ${PRACTICE_DATE_V42}`);
      const scope = { runId: 'run', account: 'acct', instrumentId: 'CN-SH:600000' };
      const first = materializePracticeDate(db, model('a', '2026-01-01'), scope);
      const second = materializePracticeDate(db, model('b', '2026-01-01'), { ...scope, runId: 'other-run' });
      expect(first.row.sequence).toBe(1);
      expect(second.row.sequence).toBe(2);
      db.prepare("UPDATE practice_dates SET manual_date='2026-01-02', version=version+1 WHERE practice_id='a'").run();
      const moved = materializePracticeDate(db, model('a', '2026-01-01'), scope);
      expect(moved.row.practiceDate).toBe('2026-01-02');
      expect(moved.row.sequence).toBe(1);
      expect((db.prepare("SELECT stable_sequence FROM practice_dates WHERE practice_id='b'").get() as { stable_sequence: number }).stable_sequence).toBe(2);
      expect(db.prepare("SELECT previous_date,next_date,previous_sequence,next_sequence FROM practice_date_history WHERE practice_id='a' ORDER BY version DESC LIMIT 1").get()).toMatchObject({ previous_date: '2026-01-01', next_date: '2026-01-02' });
      const beforeCapture = db.prepare("SELECT version FROM practice_dates WHERE practice_id='a'").get() as { version: number };
      withPracticeDate(db, { ...model('a', '2026-01-03'), sourcePracticeDate: '2026-01-03' }, scope);
      expect(db.prepare("SELECT version FROM practice_dates WHERE practice_id='a'").get()).toEqual(beforeCapture);
      const reimported = materializePracticeDate(db, { ...model('a', '2026-01-03'), sourcePracticeDate: '2026-01-03' }, scope);
      expect(reimported.row.practiceDate).toBe('2026-01-02');
      expect(db.prepare("SELECT source_date,manual_date FROM practice_dates WHERE practice_id='a'").get()).toEqual({ source_date: '2026-01-03', manual_date: '2026-01-02' });
    } finally { db.close(); }
  });

  it('backfills legacy projection ordinals across runs before allocating a new tail', () => {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(`CREATE TABLE library_projection_practices (
        run_id TEXT, account TEXT, instrument_id TEXT, practice_id TEXT,
        practice_date TEXT, model_json TEXT
      );
      INSERT INTO library_projection_practices VALUES
        ('run-a', '"acct"', 'CN-SH:600000', 'b', '2026-01-01', '{"row":{"sequence":2}}'),
        ('run-b', '"acct"', 'CN-SH:600000', 'a', '2026-01-01', '{"row":{"sequence":1}}');
      ${PRACTICE_DATE_V42}`);
      expect(db.prepare("SELECT practice_id,account,stable_sequence FROM practice_dates ORDER BY stable_sequence").all()).toEqual([
        { practice_id: 'a', account: 'acct', stable_sequence: 1 },
        { practice_id: 'b', account: 'acct', stable_sequence: 2 },
      ]);
      const next = materializePracticeDate(db, model('c', '2026-01-01'), { runId: 'run-c', account: 'acct', instrumentId: 'CN-SH:600000' });
      expect(next.row.sequence).toBe(3);
    } finally { db.close(); }
  });

  it('requires an exact projection snapshot for a manual correction', () => {
    expect(isPracticeDateMutation({ practiceId: 'a', snapshotVersion: 'i:1', targetDate: '2026-02-30' })).toBe(false);
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(`CREATE TABLE library_projection_practices (
        run_id TEXT, account TEXT, instrument_id TEXT, practice_id TEXT,
        practice_date TEXT, model_json TEXT
      ); ${PRACTICE_DATE_V42}
        CREATE TABLE library_projection_head (id INTEGER PRIMARY KEY, instance TEXT, generation INTEGER, initial_complete INTEGER);
        CREATE TABLE library_projection_versions (run_id TEXT, account TEXT, instrument_id TEXT, version INTEGER, dirty INTEGER, PRIMARY KEY(run_id,account,instrument_id));
        INSERT INTO library_projection_head VALUES (1,'i',1,1);
        INSERT INTO library_projection_practices VALUES ('run','acct','CN-SH:600000','a','2026-01-01','{}');
      `);
      const input = { practiceId: 'a', snapshotVersion: 'i:1', targetDate: '2026-01-02' };
      expect(savePracticeDate(db, input)).toBe(true);
      expect(savePracticeDate(db, { ...input, targetDate: '2026-01-03' })).toBe(false);
      expect(db.prepare("SELECT manual_date FROM practice_dates WHERE practice_id='a'").get()?.manual_date).toBe('2026-01-02');
    } finally { db.close(); }
  });
});
