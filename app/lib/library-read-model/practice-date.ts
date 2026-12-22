import type { DatabaseSync } from 'node:sqlite';
import { isIsoDate } from '../fx/contracts';
import type { Model } from './business-practice-builder';

export type PracticeDateScope = {
  runId: string;
  account: string;
  instrumentId: string;
};

/**
 * Read the date overlay while a projection capture is in progress.  Capture
 * is intentionally side-effect free; persistence is performed only after the
 * publish transaction has revalidated the pending-version fence.
 */
export function withPracticeDate(db: DatabaseSync, model: Model, scope: PracticeDateScope): Model {
  const id = model.row.key.practiceId;
  const sourceDate = model.row.practiceDate;
  const existing = db.prepare(`SELECT source_date, manual_date, stable_sequence, version
    FROM practice_dates WHERE practice_id=?`).get(id) as {
    source_date: string;
    manual_date: string | null;
    stable_sequence: number;
    version: number;
  } | undefined;
  if (!existing) {
    return { ...model, sourcePracticeDate: sourceDate, row: { ...model.row, sequence: 0, practiceDateSource: '来源文件名' } };
  }

  const previousDate = existing.manual_date ?? existing.source_date;
  const effectiveDate = existing.manual_date ?? sourceDate;
  let sequence = existing.stable_sequence;
  if (previousDate !== effectiveDate || sequence < 1) {
    sequence = (db.prepare(`SELECT COALESCE(MAX(stable_sequence),0)+1 AS n
      FROM practice_dates WHERE account=? AND instrument_id=?
        AND COALESCE(manual_date,source_date)=? AND practice_id<>?`).get(
      scope.account, scope.instrumentId, effectiveDate, id,
    ) as { n: number }).n;
  }
  return {
    ...model,
    sourcePracticeDate: sourceDate,
    row: {
      ...model.row,
      practiceDate: effectiveDate,
      practiceDateSource: existing.manual_date ? '人工更正' : '来源文件名',
      sequence,
    },
  };
}

/** Persist a read overlay after publish has acquired and validated BEGIN IMMEDIATE. */
export function materializePracticeDate(db: DatabaseSync, model: Model, scope: PracticeDateScope): Model {
  const id = model.row.key.practiceId;
  const existing = db.prepare(`SELECT source_date, manual_date, stable_sequence
    FROM practice_dates WHERE practice_id=?`).get(id) as {
    source_date: string; manual_date: string | null; stable_sequence: number;
  } | undefined;
  // The rendered row may already carry a manual overlay from capture.  Keep
  // the original source date in the overlay; publishing must never turn an
  // artificial date into the imported source date.
  const sourceDate = model.sourcePracticeDate ?? existing?.source_date ?? model.row.practiceDate;
  const effectiveDate = existing?.manual_date ?? sourceDate;
  const oldEffectiveDate = existing?.manual_date ?? existing?.source_date;
  let sequence = existing?.stable_sequence ?? 0;
  if (!existing || !sequence || oldEffectiveDate !== effectiveDate) {
    sequence = Number((db.prepare(`SELECT COALESCE(MAX(stable_sequence),0)+1 AS n
      FROM practice_dates WHERE account=? AND instrument_id=?
        AND COALESCE(manual_date,source_date)=? AND practice_id<>?`).get(
      scope.account, scope.instrumentId, effectiveDate, id,
    ) as { n: number }).n);
  }
  if (!existing) {
    db.prepare(`INSERT INTO practice_dates
      (practice_id,run_id,account,instrument_id,source_date,stable_sequence)
      VALUES (?,?,?,?,?,?)`).run(id, scope.runId, scope.account, scope.instrumentId, sourceDate, sequence);
  } else if (existing.source_date !== sourceDate || existing.stable_sequence !== sequence) {
    db.prepare(`UPDATE practice_dates SET source_date=?, stable_sequence=?, version=version+1,
      updated_at=current_timestamp WHERE practice_id=?`).run(sourceDate, sequence, id);
  }
  return { ...model, row: { ...model.row, practiceDate: effectiveDate, sequence, practiceDateSource: existing?.manual_date ? '人工更正' : '来源文件名' } };
}

type DateMutation = {
  practiceId: string;
  snapshotVersion: string;
  targetDate: string;
};

export function isPracticeDateMutation(value: unknown): value is DateMutation {
  if (!value || typeof value !== 'object') return false;
  const input = value as Partial<DateMutation>;
  return typeof input.practiceId === 'string' && input.practiceId.length > 0 &&
    typeof input.snapshotVersion === 'string' && input.snapshotVersion.length > 0 &&
    isIsoDate(input.targetDate);
}

/** Save an explicit manual date under the same projection snapshot fence used by capital edits. */
export function savePracticeDate(db: DatabaseSync, input: DateMutation): boolean {
  const row = db.prepare(`SELECT p.run_id,p.account,p.instrument_id,p.practice_date,
      d.manual_date,d.source_date,d.version
    FROM library_projection_practices p
    LEFT JOIN practice_dates d ON d.practice_id=p.practice_id
    JOIN library_projection_head h ON h.id=1
    WHERE p.practice_id=? AND h.instance||':'||h.generation=? AND h.initial_complete=1
      AND NOT EXISTS (SELECT 1 FROM library_projection_versions WHERE dirty=1)`).get(
    input.practiceId, input.snapshotVersion,
  ) as {
    run_id: string; account: string; instrument_id: string; practice_date: string;
    manual_date: string | null; source_date: string | null; version: number | null;
  } | undefined;
  if (!row) return false;
  const sourceDate = row.source_date ?? row.practice_date;
  const account = (() => { try { return JSON.parse(row.account) as string; } catch { return row.account; } })();
  if (row.manual_date === input.targetDate && row.source_date === sourceDate) return true;
  if (!row.version) {
    db.prepare(`INSERT INTO practice_dates
      (practice_id,run_id,account,instrument_id,source_date,manual_date,stable_sequence)
      VALUES (?,?,?,?,?,?,0)`).run(input.practiceId, row.run_id, account, row.instrument_id, sourceDate, input.targetDate);
  } else {
    const currentDate = row.manual_date ?? row.source_date ?? row.practice_date;
    const currentSequence = (db.prepare('SELECT stable_sequence FROM practice_dates WHERE practice_id=?').get(input.practiceId) as { stable_sequence: number }).stable_sequence;
    const nextSequence = currentDate === input.targetDate ? currentSequence : Number((db.prepare(`
      SELECT COALESCE(MAX(stable_sequence),0)+1 AS n FROM practice_dates
      WHERE account=? AND instrument_id=? AND COALESCE(manual_date,source_date)=? AND practice_id<>?`).get(
      account, row.instrument_id, input.targetDate, input.practiceId,
    ) as { n: number }).n);
    db.prepare(`UPDATE practice_dates SET manual_date=?,stable_sequence=?,version=version+1,updated_at=current_timestamp
      WHERE practice_id=? AND version=?`).run(input.targetDate, nextSequence, input.practiceId, row.version);
  }
  db.prepare(`INSERT INTO library_projection_versions(run_id,account,instrument_id,version,dirty)
    VALUES (?,?,?,1,1)
    ON CONFLICT(run_id,account,instrument_id) DO UPDATE SET version=version+1,dirty=1`).run(
    row.run_id, row.account, row.instrument_id,
  );
  return true;
}
