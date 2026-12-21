import { createReplaySnapshot } from "../replay/replay-engine";
import { describe, expect, it, vi } from 'vitest';
import { parseBrokerStatement } from './dispatcher';
import { buildTradeEpisodes } from '../trades/episodes';
import { mergeExecutions } from '../storage/import-library';
import { replayPositionAtPrice } from '../replay/position-ledger';
import {
 TRADINGVIEW_CANONICAL_ACCOUNT_ID,
 TRADINGVIEW_CANONICAL_ACCOUNT_LABEL,
} from '../trades/tradingview-account-identity';
import type { StatementInput } from './contracts';
import { parseTradingViewCsv } from './tradingview';

import { header, row, csv, fileFor } from './__fixtures__/tradingview';

vi.mock("xlsx", () => {
 throw new Error("xlsx must not load while parsing TradingView CSV");
});

function legacyInput(fileFingerprint = 'legacy-fingerprint', fileName = '回放交易_SSE_600330.csv'): StatementInput {
 return {
  fileName,
  bytes: new TextEncoder().encode(csv),
  fileFingerprint,
 };
}

describe('TradingView CSV import through the dispatcher', () => {
  it('parses CSV without loading the workbook dependency', async () => {
    const result = await parseBrokerStatement(fileFor());
    expect(result.blocked).toBe(false);
    expect(result.records).toHaveLength(2);
  });

  it('imports paired date-only trades and charges the pair fee once at exit', async () => {
    const result = await parseBrokerStatement(fileFor());
    expect(result.broker).toBe('tradingview');
    expect(result.blocked).toBe(false);
    expect(result.records.map(r=>r.side)).toEqual(['buy','sell']);
    expect(result.records.map(r=>r.fee)).toEqual(['0','0.6']);
    expect(result.records[0].source).toMatchObject({ tradeNature:'simulation', timePrecision:'date-only', sourceTimezone:'Asia/Shanghai' });
    expect(result.records[0].executedAt).toBe('2021-02-18T16:00:00.000Z');
    expect(replayPositionAtPrice({ executions:result.records, markPrice:'11' }).netPnl).toBe('99.4');
  });
  it.each([
    'SSE_123456.csv',
    'SSE_123456_20990229.csv',
    'SSE_123456_2099-02-29.csv',
    'SSE_123456_2099-01-15_20990115.csv',
    'SSE_123456_20990115_20990116.csv',
    'SSE_123456_209901150.csv',
    '20990115/SSE_123456.csv',
  ])('requires one valid practice date in %s before preview', async name => {
    const parsed = await parseBrokerStatement(fileFor(csv, name));
    expect(parsed).toMatchObject({
      blocked: true, records: [], candidates: [],
      diagnostics: [{
        severity: 'error', code: 'tradingview-invalid-practice-date',
        message: expect.stringMatching(/文件名.*重试/),
      }],
    });
  });
  it('checks the filename before instrument selection and again when a context is supplied', async () => {
    const context = { market: 'CN-SZ' as const, symbol: '123456' };
    for (const tradingViewContext of [undefined, context]) {
      const parsed = await parseBrokerStatement(fileFor(csv, 'renamed.csv'), { tradingViewContext });
      expect(parsed.blocked).toBe(true);
      expect(parsed.diagnostics[0].code).toBe('tradingview-invalid-practice-date');
    }
    const retry = await parseBrokerStatement(fileFor(csv, 'renamed_20960229.csv'));
    expect(retry.diagnostics[0].code).toBe('tradingview-missing-instrument-context');
  });
  it('retains identical entry portions for separate partial exits and supports shorts', async () => {
    const text = [header,row(1,'空头出场','2021-03-01','9'),row(1,'空头进场','2021-02-19','10'),row(2,'空头出场','2021-03-02','8'),row(2,'空头进场','2021-02-19','10')].join('\n');
    const {records} = await parseBrokerStatement(fileFor(text));
    expect(mergeExecutions([],records)).toHaveLength(4);
    const episodes=buildTradeEpisodes(records);
    expect(episodes).toHaveLength(1);
    expect(episodes[0]).toMatchObject({direction:'short',openingQuantity:'200',remainingQuantity:'0',status:'closed'});
  });
  it('deduplicates renamed reimports, groups canonical runs, and preserves legacy run isolation', async () => {
    const a=await parseBrokerStatement(fileFor());
    expect(a.records).toHaveLength(2);
    const renamed=await parseBrokerStatement(fileFor(csv, 'renamed_' + fileFor().name));
    expect(renamed.records).toHaveLength(2);
    const other=await parseBrokerStatement(fileFor(csv.replaceAll('signal, quoted','other run')));
    const real=a.records.map(r=>({...r,id:'real:'+r.id,source:{platform:'futu',row:r.source.row},accountId:a.records[0].accountId}));
    const legacyRuns = [
      ...a.records.map(r=>({...r,id:`legacy-a:${r.id}`,accountId:'legacy-tradingview-account',accountLabel:'旧模拟账户'})),
      ...other.records.map(r=>({...r,id:`legacy-b:${r.id}`,accountId:'legacy-tradingview-account',accountLabel:'旧模拟账户'})),
    ];
    expect(mergeExecutions(a.records,renamed.records)).toHaveLength(2);
    expect(mergeExecutions(a.records,other.records)).toHaveLength(4);
    const episodes=buildTradeEpisodes([...a.records,...other.records,...real,...legacyRuns]);
    const canonical=episodes.find(episode=>episode.accountId===TRADINGVIEW_CANONICAL_ACCOUNT_ID && episode.tradeNature==='simulation');
    expect(canonical?.executions.map(execution=>execution.source.simulationRunId)).toContain(a.records[0].source.simulationRunId);
    expect(canonical?.executions.map(execution=>execution.source.simulationRunId)).toContain(other.records[0].source.simulationRunId);
    const legacy=episodes.filter(episode=>episode.accountId==='legacy-tradingview-account' && episode.tradeNature==='simulation');
    expect(legacy).toHaveLength(2);
    expect(new Set(legacy.map(episode=>episode.simulationRunId)).size).toBe(2);
    expect(episodes.filter(episode=>episode.accountId===TRADINGVIEW_CANONICAL_ACCOUNT_ID && episode.tradeNature!=='simulation')).toHaveLength(1);
    expect(episodes).toHaveLength(4);
  });
  it('accepts an unmatched entry without losing valid pairs', async () => {
    const parsed=await parseBrokerStatement(fileFor(csv+'\n'+row(2,'多头进场','2021-02-20','10')));
    expect(parsed.blocked).toBe(false);
    expect(parsed.records).toHaveLength(3);
    expect(parsed.records.find(record => record.source.sourceTradeId === '2')).toMatchObject({ side: 'buy', quantity: '100' });
    expect(parsed.diagnostics.some(d=>d.severity==='warning' && d.message.includes('2'))).toBe(true);
    expect(parsed.exclusions).toEqual([]);
  });
  it('rejects conflicting pair fees and reverse dates', async () => {
    const parsed=await parseBrokerStatement(fileFor(csv.replace('2021-03-01','2020-03-01')));
    expect(parsed.blocked).toBe(true);
    expect(parsed.records).toHaveLength(0);
    const badFee=await parseBrokerStatement(fileFor(csv.replace('0.60','3.00')));
    expect(badFee.blocked).toBe(true);
  });
});

describe('TradingView CSV parser account identity', () => {
 it('uses one canonical account while preserving source identity and reimport evidence', () => {
  const first = parseTradingViewCsv(legacyInput());
  const repeated = parseTradingViewCsv(legacyInput());
  const otherSource = parseTradingViewCsv(legacyInput('other-fingerprint', '回放交易_SSE_600330_other.csv'));

  expect(first.records).toHaveLength(2);
  expect(new Set(first.records.map(record => record.accountId))).toEqual(new Set([TRADINGVIEW_CANONICAL_ACCOUNT_ID]));
  expect(new Set(first.records.map(record => record.accountLabel))).toEqual(new Set([TRADINGVIEW_CANONICAL_ACCOUNT_LABEL]));
  expect(first.records).toEqual(repeated.records);
  expect(first.records.map(record => record.source.simulationRunId)).toEqual([
   'legacy-fingerprint:CN-SH:600330',
   'legacy-fingerprint:CN-SH:600330',
  ]);
  expect(first.records.map(record => record.id)).toEqual([
   'tradingview:legacy-fingerprint:CN-SH:600330:1:entry',
   'tradingview:legacy-fingerprint:CN-SH:600330:1:exit',
  ]);
  expect(first.records.map(record => ({
   side: record.side,
   executedAt: record.executedAt,
   quantity: record.quantity,
   price: record.price,
   fee: record.fee,
   source: record.source,
  }))).toEqual(repeated.records.map(record => ({
   side: record.side,
   executedAt: record.executedAt,
   quantity: record.quantity,
   price: record.price,
   fee: record.fee,
   source: record.source,
  })));
  expect(new Set(otherSource.records.map(record => record.source.simulationRunId))).toEqual(new Set(['other-fingerprint:CN-SH:600330']));
  expect(mergeExecutions(first.records, otherSource.records)).toHaveLength(4);
 });
});

it('hides pair report results and exit fees before exit is revealed', async()=>{
 const {records}=await parseBrokerStatement(fileFor());
 const snapshot=createReplaySnapshot({candles:[],executions:records,cursor:'2021-02-20T07:00:00.000Z'});
 expect(snapshot.executions).toHaveLength(1);
 expect(snapshot.executions[0].source.sourceReport).toBeUndefined();
 expect(snapshot.position.fees).toBe('0');
 expect(snapshot.position.realizedPnl).toBe('0');
});

it('rejects ambiguous same-day transitions while accepting one same-day pair', async()=>{
 const text=[header,row(1,'多头进场','2021-02-19','10'),row(1,'多头出场','2021-02-19','11')].join('\n');
 const parsed=await parseBrokerStatement(fileFor(text));
 expect(parsed.records.map(r=>r.side)).toEqual(['buy','sell']);
 const ambiguous=await parseBrokerStatement(fileFor(text+'\n'+row(2,'多头进场','2021-02-19','11')+'\n'+row(2,'多头出场','2021-02-20','12')));
 expect(ambiguous.blocked).toBe(true);
 expect(ambiguous.records).toHaveLength(0);
});

it('preserves Shenzhen identity from filename and manual confirmation on renamed files', async () => {
 const inferred = await parseBrokerStatement(fileFor(csv, '回放交易_SZSE_300857_2026-09-13.csv'));
 const manual = await parseBrokerStatement(fileFor(csv, 'renamed_20990115.csv'), { tradingViewContext: { market: 'CN-SZ', symbol: '300857' } });
 for (const parsed of [inferred, manual]) {
  expect(parsed.blocked).toBe(false);
  expect(parsed.records).toHaveLength(2);
  expect(parsed.records[0].instrument).toMatchObject({id:'CN-SZ:300857',market:'CN-SZ',symbol:'300857'});
  expect(parsed.candidates[0]).toMatchObject({market:'CN-SZ',symbol:'300857'});
  expect(parsed.records[0].source.simulationRunId).toContain(':CN-SZ:300857');
 }
 expect(mergeExecutions(inferred.records, manual.records)).toHaveLength(2);
});

it('orders a same-day pair by its entry and exit roles when the CSV lists exit first', async()=>{
 const text=[header,row(1,'多头出场','2021-02-19','11'),row(1,'多头进场','2021-02-19','10')].join('\n');
 const parsed=await parseBrokerStatement(fileFor(text));
 expect(parsed.records.map(r=>r.side)).toEqual(['buy','sell']);
 expect(buildTradeEpisodes(parsed.records)[0]).toMatchObject({direction:'long',status:'closed'});
});
