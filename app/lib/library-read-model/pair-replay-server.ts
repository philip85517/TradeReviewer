import type { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { LibraryReadError } from '../simulation-library/contracts';
import { CalendarOutOfRangeError, expectedTradingDates } from '../market/calendar';
import type { DailyCandleRecord, SupportedMarket } from '../market/contracts';
import { marketTimeZone, marketTradingDate } from '../market/trading-date';
import { dailyRecordToChartCandle, type Candle } from '../market/types';
import type { TradeExecution } from '../trades/types';
import { buildBusinessPracticeModels, practiceTradeId, type Raw } from './business-practice-builder';
import type { ProjectionSummary } from './business-projection-store';
import type { PairReplayAction, PairReplayFrame, PairReplayTarget } from './pair-replay';

type Practice = { run_id: string; account: string; instrument_id: string; model: ProjectionSummary };
type Event = { at: number } & ({ kind: 'bar'; candle: Candle; missingSessions: number } | { kind: 'trade'; fill: TradeExecution });

function invalid(): never { throw new LibraryReadError('contract', '配对回放数据无效', false); }
function missing(): never { throw new LibraryReadError('not-found', '缺少配对或行情', false); }

// The read transaction already checked projection freshness and the full
// practice key. Reconcile just the selected pair with its two original fills.
function verifiedPair(db: DatabaseSync, practice: Practice, target: PairReplayTarget) {
  const { run_id, account, instrument_id, model } = practice;
  if (model.row.pairCount.state !== 'known') missing();
  const matches = db.prepare(`SELECT pair_json FROM library_projection_pairs
    WHERE run_id=? AND account=? AND instrument_id=? AND json_extract(pair_json, '$.pairId')=? LIMIT 2`)
    .all(run_id, account, instrument_id, target.pairId);
  if (!matches.length) missing();
  if (matches.length !== 1 || typeof matches[0].pair_json !== 'string') invalid();
  const stored = JSON.parse(matches[0].pair_json);
  if (!stored || !isDeepStrictEqual(stored.key, model.row.key) ||
      typeof stored.openedAt !== 'string' || typeof stored.closedAt !== 'string') invalid();
  const rows = db.prepare(`SELECT e.*,i.symbol,i.name,i.market FROM executions e JOIN instruments i ON i.id=e.instrument_id
    WHERE e.trade_nature='simulation' AND e.simulation_run_id=? AND e.account IS ? AND e.instrument_id=?
    AND e.executed_at IN (?,?) AND (json_extract(e.evidence_json, '$.source.sourceTradeId')=?
      OR json_extract(e.evidence_json, '$.source.simulationTradeId')=?)
    ORDER BY e.executed_at,e.id LIMIT 3`)
    .all(run_id, JSON.parse(account), instrument_id, stored.openedAt, stored.closedAt, target.pairId, target.pairId) as unknown as Raw[];
  if (rows.length !== 2) invalid();
  const [rebuilt] = buildBusinessPracticeModels(rows, []);
  if (!rebuilt) invalid();
  const { key, instrument, account: owner } = rebuilt.row;
  const pair = rebuilt.pairs[0];
  if (key.practiceId !== target.practiceId || !isDeepStrictEqual(instrument, model.row.instrument) ||
      owner.id !== model.row.account.id || model.source !== rebuilt.source || !pair ||
      !isDeepStrictEqual(stored, { ...pair, key: model.row.key }) ||
      pair.net.state !== 'known' || !Number.isFinite(Number(pair.net.value.amount))) invalid();

  const fills: TradeExecution[] = [];
  for (const row of rows) {
    const { source } = JSON.parse(row.evidence_json) as Pick<TradeExecution, 'source'>;
    if (practiceTradeId(source) !== target.pairId) continue;
    const { simulationRole, timePrecision, row: line } = source;
    if ((timePrecision !== 'date-only' && timePrecision !== 'second') || !Number.isSafeInteger(line) || line < 0 ||
        (timePrecision === 'second' && !/T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(row.executed_at)) ||
        (source.tradeNature !== undefined && source.tradeNature !== 'simulation') ||
        (source.tradingNature !== undefined && source.tradingNature !== 'simulated') ||
        (row.side !== 'buy' && row.side !== 'sell') || !row.currency ||
        ![row.quantity, row.price, row.fee].every(x => Number.isFinite(Number(x)))) invalid();
    const marketCalendarDate = marketTradingDate(row.executed_at, instrument.market);
    // Never spread stored evidence into a frame. Reports can encode the exit
    // and results of other trades, including on legacy entry records.
    fills.push({
      id: row.id, accountId: owner.id, accountLabel: owner.label,
      instrument: { ...instrument, currency: row.currency },
      side: row.side, quantity: row.quantity, price: row.price, fee: row.fee, executedAt: row.executed_at,
      source: { platform: 'tradingview', row: line, tradeNature: 'simulation', simulationRole,
        timePrecision, marketCalendarDate, sourceTradeId: target.pairId, simulationRunId: run_id },
    });
  }
  if (fills[0]?.source.simulationRole === 'exit') fills.reverse();
  if (fills.length !== 2 || fills[0].source.simulationRole !== 'entry' || fills[1].source.simulationRole !== 'exit') invalid();
  return { fills, net: pair.net };
}

function timeline(db: DatabaseSync, fills: TradeExecution[]) {
  const { market, id, currency } = fills[0].instrument;
  if (marketTimeZone(market) === 'UTC') invalid();
  const [from, to] = fills.map(fill => fill.source.marketCalendarDate!);
  const dates = expectedTradingDates(market as SupportedMarket, from, to);
  if (dates[0] !== from || dates.at(-1) !== to) missing();
  const select = `SELECT instrument_id AS instrumentId,date AS tradingDate,open,high,low,close,volume,currency
    FROM daily_candles WHERE instrument_id=? AND adjustment_mode='raw' AND date`;
  function candle(record: DailyCandleRecord) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(record.tradingDate) ||
        new Date(record.tradingDate).toISOString().slice(0, 10) !== record.tradingDate) invalid();
    const bar = dailyRecordToChartCandle(record);
    if (record.currency !== currency || ![bar.open, bar.high, bar.low, bar.close, bar.volume].every(Number.isFinite) ||
        bar.low <= 0 || bar.volume < 0 || bar.low > Math.min(bar.open, bar.close) ||
        bar.high < Math.max(bar.open, bar.close)) invalid();
    return bar;
  }
  const prior = db.prepare(select + '<? ORDER BY date DESC LIMIT 180').all(id, from) as unknown as DailyCandleRecord[];
  const records = db.prepare(select + ' BETWEEN ? AND ? ORDER BY date').all(id, from, to) as unknown as DailyCandleRecord[];
  if (records[0]?.tradingDate !== from || records.at(-1)?.tradingDate !== to) missing();
  // A gap does not establish a suspension. Never synthesize a bar, or
  // disclose any gap before playback has reached the following session.
  const sessions = new Map(dates.map((date, i) => [date, i]));
  const history = prior.reverse().map(candle);
  const bars = records.map(candle);
  const events: Event[] = bars.map((bar, i) => {
    const session = sessions.get(records[i].tradingDate);
    if (session === undefined) invalid();
    return { kind: 'bar', at: Date.parse(bar.knowledgeAt!), candle: bar, missingSessions: session - i };
  });
  const times = fills.map((fill, i) => fill.source.timePrecision === 'date-only'
    ? Date.parse(bars[i === 0 ? 0 : bars.length - 1].knowledgeAt!) : Date.parse(fill.executedAt));
  if (times[0] > times[1]) invalid();
  // Stable order on ties: completed candle, entry, exit. Date-only evidence
  // never implies knowledge at the midnight placeholder in executedAt.
  fills.forEach((fill, i) => events.push({ kind: 'trade', at: times[i], fill }));
  events.sort((a, b) => a.at - b.at);
  return { history, events };
}

export function pairReplayFrame(db: DatabaseSync, practice: Practice, target: PairReplayTarget,
    action: PairReplayAction, step: number): PairReplayFrame {
  try {
    const { fills, net } = verifiedPair(db, practice, target);
    const { history, events } = timeline(db, fills);
    if (!Number.isSafeInteger(step) || step < 0 || step > events.length || (action === 'start' && step !== 0)) invalid();
    if (action === 'bar' || action === 'trade') {
      const next = events.findIndex((event, i) => i >= step && event.kind === action);
      if (next < 0) invalid();
      step = next + 1;
    }
    const executions: TradeExecution[] = [];
    let missingSessions = 0;
    for (const event of events.slice(0, step)) {
      if (event.kind === 'bar') {
        history.push(event.candle);
        missingSessions = event.missingSessions;
      } else executions.push(event.fill);
    }
    return { target, step, missingSessions, candles: history, executions, net: executions.length === 2 ? net : null,
      canBar: events.slice(step).some(e => e.kind === 'bar'), canTrade: executions.length < 2 };
  } catch (error) {
    if (error instanceof CalendarOutOfRangeError) missing();
    if (error instanceof SyntaxError || error instanceof RangeError) invalid();
    throw error;
  }
}
