import { describe, expect, it } from 'vitest';
import { createImmutableDailyCandles, isImmutableDailyCandles } from '../market/immutable-daily-candles';
import { buildCachedTradeLibraryEntries } from './trade-library-entry-cache';
import { buildTradeLibraryEntries } from '../trades/library';
import { createFullRecallEvidencePublication } from '../recall/evidence-publication';
import type { DailyCandleRecord } from '../market/contracts';
import type { TradeExecution } from '../trades/types';
const instrument={id:'US:AAA',symbol:'AAA',name:'AAA',market:'US',currency:'USD'} as const;
function execution(id:string):TradeExecution{return {id,instrument:{...instrument},accountId:'a',accountLabel:'A',source:{platform:'fixture',row:1},side:'buy',executedAt:'2025-01-02T14:30:00Z',quantity:'1',price:'10',fee:'0'};}
function candle(day:string,price='12'):DailyCandleRecord{return {instrumentId:instrument.id,tradingDate:day,open:price,high:price,low:price,close:price,volume:'1',currency:'USD',provider:'yahoo',providerSymbol:'AAA',adjustmentMode:'raw',fetchedAt:'now'};}
describe('owned daily selection',()=>{
 it('copies flat records, rejects unsupported input without getters or aliases',()=>{
  const source=[candle('2025-01-03')];const copy=createImmutableDailyCandles(source);
  expect(copy).not.toBe(source);expect(copy[0]).not.toBe(source[0]);expect(isImmutableDailyCandles(copy)).toBe(true);expect(Object.isFrozen(copy[0])).toBe(true);
  source[0].close='42';source.push(candle('2025-01-04'));expect(copy).toHaveLength(1);expect(copy[0].close).toBe('12');
  let calls=0;const bad=[candle('2025-01-03')];Object.defineProperty(bad[0],'extra',{enumerable:true,get(){calls++;return 1}});expect(createImmutableDailyCandles(bad)).toBe(bad);expect(calls).toBe(0);
  const hole=new Array<DailyCandleRecord>(1);expect(createImmutableDailyCandles(hole)).toBe(hole);
  const symbol=[candle('2025-01-03')];Object.defineProperty(symbol[0],Symbol('x'),{value:1});expect(createImmutableDailyCandles(symbol)).toBe(symbol);
  const nested=[candle('2025-01-03')];Object.defineProperty(nested[0],'extra',{value:{a:1}});expect(createImmutableDailyCandles(nested)).toBe(nested);
  const proxy=new Proxy([candle('2025-01-03')],{ownKeys(){throw Error('trap')}});expect(createImmutableDailyCandles(proxy)).toBe(proxy);
  const missing=[candle('2025-01-03')];delete (missing[0] as Partial<DailyCandleRecord>).close;expect(createImmutableDailyCandles(missing)).toBe(missing);
  const inherited=[Object.assign(Object.create({close:'12'}),candle('2025-01-03'))];delete inherited[0].close;expect(createImmutableDailyCandles(inherited)).toBe(inherited);
  const extras=[candle('2025-01-03')];Object.defineProperty(extras[0],'extra',{value:NaN,enumerable:false});Object.defineProperty(extras[0],'__proto__',{value:'plain',enumerable:true});const copied=createImmutableDailyCandles(extras);expect(isImmutableDailyCandles(copied)).toBe(true);expect(Object.getOwnPropertyDescriptor(copied[0],'extra')?.enumerable).toBe(false);expect(Number.isNaN(Object.getOwnPropertyDescriptor(copied[0],'extra')?.value)).toBe(true);expect(Object.getOwnPropertyDescriptor(copied[0],'__proto__')?.value).toBe('plain');

 });
 it('reprojects reviews and invalidates owned selection on new candles and currency',()=>{
  const pub=createFullRecallEvidencePublication({executions:[execution('a')],importHistory:[],tokens:[]});const original=[candle('2025-01-03')];const owned=createImmutableDailyCandles(original);const daily={[instrument.id]:owned};
  const first=buildCachedTradeLibraryEntries(undefined,pub.summaries,daily,{}, {},{},pub);
  const second=buildCachedTradeLibraryEntries(first.cache,pub.summaries,daily,{[instrument.id]:'ready'},{},{},pub);
  expect(second.entries).toEqual(buildTradeLibraryEntries(pub.summaries,daily,{[instrument.id]:'ready'},{},{}));
  expect(second.cache.byInstrument.get(instrument.id)?.market).toBe(first.cache.byInstrument.get(instrument.id)?.market);
  original[0].close='99';expect(second.entries[0].latestQuote?.price).toBe('12');
  const replacement=createImmutableDailyCandles([candle('2025-01-04','15')]);const nextDaily={[instrument.id]:replacement};
  const third=buildCachedTradeLibraryEntries(second.cache,pub.summaries,nextDaily,{}, {},{},pub);expect(third.entries).toEqual(buildTradeLibraryEntries(pub.summaries,nextDaily,{}, {},{}));expect(third.cache.byInstrument.get(instrument.id)?.market).not.toBe(second.cache.byInstrument.get(instrument.id)?.market);
  const other=pub.summaries.map(s=>({...s,instrument:{...s.instrument,currency:'CNY'}}));
  const fourth=buildCachedTradeLibraryEntries(third.cache,other,nextDaily,{}, {},{},pub);expect(fourth.entries).toEqual(buildTradeLibraryEntries(other,nextDaily,{}, {},{}));expect(fourth.cache.byInstrument.get(instrument.id)?.market).not.toBe(third.cache.byInstrument.get(instrument.id)?.market);
  const fallback=buildCachedTradeLibraryEntries(fourth.cache,other,nextDaily,{}, {},{},undefined);expect(fallback.entries).toEqual(buildTradeLibraryEntries(other,nextDaily,{}, {},{}));
  expect(buildCachedTradeLibraryEntries(fallback.cache,[],{},{}).entries).toEqual([]);
 });
});
