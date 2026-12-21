import type { DatabaseSync } from 'node:sqlite';
import Decimal from 'decimal.js';
import type { Model, Raw } from './business-practice-builder';

const supported = new Set(['USD', 'CNY', 'HKD', 'USDT']);
export function validCapital(amount: unknown): amount is string {
  return typeof amount === 'string' && amount.length <= 64 &&
    /^\d+(?:\.\d+)?$/.test(amount) && new Decimal(amount).gt(0);
}

// Simulation capital is independent of account cash and the room's reference
// allocation. Only the original settlement currency can supply a denominator.
export function withPracticeCapital(db: DatabaseSync, model: Model, rows: Raw[]): Model {
  const currency = rows[0]?.currency;
  if (!supported.has(currency) || rows.some(r => r.currency !== currency)) return model;
  const saved = db.prepare(`SELECT practice_id,amount,version FROM practice_capital
    WHERE currency=? AND practice_id IN ('',?) ORDER BY practice_id DESC LIMIT 1`)
    .get(currency, model.row.key.practiceId) as { practice_id: string; amount: string; version: number } | undefined;
  const amount = saved ? saved.amount : '100000';
  if (!validCapital(amount)) return model;
  const { net } = model.row;
  return {
    ...model,
    capital: {
      value: { state: 'known', value: { amount, currency } },
      origin: saved?.practice_id ? 'custom' : 'default',
      version: String(saved?.version ?? 0),
    },
    row: {
      ...model.row,
      returnRate: net.state === 'known' && net.value.currency === currency
        ? { state: 'known', value: new Decimal(net.value.amount).div(amount).toString() }
        : { state: 'unknown', reasonCode: 'unavailable', reason: '缺少完整练习净盈亏' },
    },
  };
}

type Mutation = {
  practiceId: string;
  snapshotVersion: string;
  currency: string;
  scope: 'custom' | 'default' | 'inherit';
  amount?: string;
};

export function isCapitalMutation(value: unknown): value is Mutation {
  if (!value || typeof value !== 'object') return false;
  const input = value as Partial<Mutation>;
  return typeof input.practiceId === 'string' && !!input.practiceId &&
    typeof input.snapshotVersion === 'string' && typeof input.currency === 'string' && supported.has(input.currency) &&
    (input.scope === 'inherit' ? input.amount === undefined :
      (input.scope === 'custom' || input.scope === 'default') && validCapital(input.amount));
}

// The caller holds BEGIN IMMEDIATE. Never apply a draft to a reimported
// practice, or let a second editor overwrite a pending recalculation.
export function savePracticeCapital(db: DatabaseSync, input: Mutation): boolean {
  const current = db.prepare(`SELECT 1 FROM library_projection_practices p
    JOIN library_projection_head h ON h.id=1
    WHERE p.practice_id=? AND json_extract(p.model_json,'$.capital.value.value.currency')=?
      AND h.instance||':'||h.generation=? AND h.initial_complete=1
      AND NOT EXISTS (SELECT 1 FROM library_projection_versions WHERE dirty=1)`)
    .get(input.practiceId, input.currency, input.snapshotVersion);
  if (!current) return false;
  if (input.scope === 'inherit') {
    db.prepare('DELETE FROM practice_capital WHERE practice_id=? AND currency=?')
      .run(input.practiceId, input.currency);
  } else {
    db.prepare(`INSERT INTO practice_capital(currency,practice_id,amount,version) VALUES (?,?,?,1)
      ON CONFLICT(currency,practice_id) DO UPDATE SET amount=excluded.amount,version=version+1
      WHERE amount<>excluded.amount`).run(input.currency, input.scope === 'default' ? '' : input.practiceId, input.amount!);
  }
  return true;
}
